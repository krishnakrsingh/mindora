import { createHash } from 'node:crypto';
import type {
  AIConversation, AIMessage, BaseView, BaseViewConfig, BaseViewType, CanvasBoard, CanvasEdge, CanvasNode,
  Database, DatabaseProperty, DatabaseRecord, Page, PropertyType, Revision, SelectOption, Workspace,
} from '../src/shared/types';
import { extractHashtags, normalizeTag, normalizeTitle, renameWikilinks, scanWikilinks, splitWikilink } from '../src/shared/markdownLinks';
import { evaluateFormulaExpression } from '../src/shared/formula';
import { chunkMarkdown } from '../src/shared/chunking';
import { all, getSetting, json, newId, one, parseJson, run, setSetting, timestamp, transaction } from './db';

export class NotFoundError extends Error { constructor(message: string) { super(message); this.name = 'NotFoundError'; } }
export class ValidationError extends Error { constructor(message: string) { super(message); this.name = 'ValidationError'; } }
export class ConflictError extends Error { constructor(message: string) { super(message); this.name = 'ConflictError'; } }

const PAGE_PATCH_KEYS = new Set(['title','content','icon','coverImage','parentId','tags','isFavorite','archivedAt']);
const PROPERTY_TYPES = new Set<PropertyType>([
  'title','text','rich-text','number','checkbox','select','multi-select','status','date','url','email','phone','relation','formula','rollup',
]);
const VIEW_TYPES = new Set<BaseViewType>(['table','board','list','gallery','calendar','timeline']);
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const cleanTitle = (value: unknown, fallback = 'Untitled') => {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string') throw new ValidationError('Title must be a string');
  return value.trim() || fallback;
};
const asString = (value: unknown, name: string, maxLength = 2_000_000) => {
  if (typeof value !== 'string') throw new ValidationError(`${name} must be a string`);
  if (value.length > maxLength) throw new ValidationError(`${name} is too large`);
  return value;
};

interface PageRow {
  id: string; workspace_id: string; title: string; content: string; icon: string | null; cover_image: string | null;
  parent_id: string | null; is_favorite: number; archived_at: number | null; created_at: number; updated_at: number; revision: number;
}
function pageTags(pageId: string): string[] {
  return all<{ name: string }>(
    `SELECT t.name FROM tags t JOIN page_tags pt ON pt.tag_id=t.id WHERE pt.page_id=? ORDER BY t.normalized`,
    pageId
  ).map((r) => r.name);
}
function pageFromRow(row: PageRow): Page {
  return {
    id: row.id, workspaceId: row.workspace_id, title: row.title, content: row.content, icon: row.icon,
    coverImage: row.cover_image, parentId: row.parent_id, tags: pageTags(row.id), isFavorite: row.is_favorite === 1,
    archivedAt: row.archived_at, createdAt: row.created_at, updatedAt: row.updated_at, revision: row.revision,
  };
}

interface WorkspaceRow { id:string; name:string; description:string|null; icon:string|null; created_at:number; updated_at:number; revision:number }
function workspaceFromRow(row: WorkspaceRow): Workspace {
  return { id:row.id,name:row.name,description:row.description,icon:row.icon,createdAt:row.created_at,updatedAt:row.updated_at,revision:row.revision };
}

export function listWorkspaces(): Workspace[] { return all<WorkspaceRow>('SELECT * FROM workspaces ORDER BY name').map(workspaceFromRow); }
export function getWorkspace(id: string): Workspace { const row=one<WorkspaceRow>('SELECT * FROM workspaces WHERE id=?',id); if(!row) throw new NotFoundError('Workspace not found'); return workspaceFromRow(row); }
export function createWorkspace(input: { id?: string; name: string; description?: string; icon?: string; createdAt?: number; updatedAt?: number }): Workspace {
  const id=input.id || newId('workspace'); const now=input.createdAt || timestamp();
  run('INSERT INTO workspaces(id,name,description,icon,created_at,updated_at,revision) VALUES (?,?,?,?,?,?,1)',
    id,cleanTitle(input.name,'Workspace'),input.description ?? null,input.icon ?? '🧠',now,input.updatedAt || now);
  return getWorkspace(id);
}
export function updateWorkspace(id:string, patch: Partial<Pick<Workspace,'name'|'description'|'icon'>>): Workspace {
  const current=getWorkspace(id); const nextName=patch.name===undefined?current.name:cleanTitle(patch.name,current.name);
  run('UPDATE workspaces SET name=?,description=?,icon=?,updated_at=?,revision=revision+1 WHERE id=?',
    nextName,patch.description===undefined?current.description??null:patch.description,patch.icon===undefined?current.icon??null:patch.icon,timestamp(),id);
  return getWorkspace(id);
}
export function deleteWorkspace(id:string): void { run('DELETE FROM workspaces WHERE id=?',id); }
export function getActiveWorkspaceId(): string {
  const active=getSetting<string>('activeWorkspaceId','');
  if(active && one('SELECT id FROM workspaces WHERE id=?',active)) return active;
  const first=one<{id:string}>('SELECT id FROM workspaces ORDER BY created_at LIMIT 1');
  if(!first){ const ws=createWorkspace({name:'Mindora'}); setSetting('activeWorkspaceId',ws.id); return ws.id; }
  setSetting('activeWorkspaceId',first.id); return first.id;
}
export function setActiveWorkspaceId(id:string): void { getWorkspace(id); setSetting('activeWorkspaceId',id); }
export function ensureWorkspace(): Workspace { return getWorkspace(getActiveWorkspaceId()); }

// ---------------- Pages, links, tags, revisions ----------------

export function getPage(id:string): Page { const row=one<PageRow>('SELECT * FROM pages WHERE id=?',id); if(!row) throw new NotFoundError('Page not found'); return pageFromRow(row); }
export function listPages(workspaceId:string, includeArchived=false): Page[] {
  return all<PageRow>(`SELECT * FROM pages WHERE workspace_id=? ${includeArchived?'':'AND archived_at IS NULL'} ORDER BY updated_at DESC`,workspaceId).map(pageFromRow);
}
export function getPageByTitle(workspaceId:string,title:string): Page | undefined {
  return listPages(workspaceId,true).find((p)=>normalizeTitle(p.title)===normalizeTitle(title) || normalizeTitle(p.title.replace(/\.md$/i,''))===normalizeTitle(title.replace(/\.md$/i,'')));
}
export function findPageByTitle(workspaceId:string,name:string): Page | undefined {
  const cleaned=name.trim().replace(/\.md$/i,''); if(!cleaned) return undefined;
  const pages=listPages(workspaceId,true);
  const normalized=normalizeTitle(cleaned); const base=normalizeTitle(cleaned.split('/').pop() || cleaned);
  return pages.find((p)=>normalizeTitle(p.title)===normalized) || pages.find((p)=>normalizeTitle(p.title)===base) || pages.find((p)=>normalizeTitle(p.title.replace(/\.md$/i,''))===base);
}
export function listRootPages(workspaceId:string): Page[] { return listPages(workspaceId).filter((p)=>!p.parentId); }

function assertParent(workspaceId:string,parentId:string|null|undefined,pageId?:string): void {
  if(!parentId) return;
  const parent=one<PageRow>('SELECT * FROM pages WHERE id=?',parentId); if(!parent) throw new ValidationError('Parent page not found');
  if(parent.workspace_id!==workspaceId) throw new ValidationError('Parent page belongs to another workspace');
  if(pageId && parentId===pageId) throw new ValidationError('A page cannot contain itself');
  if(pageId){
    let cursor=parent.parent_id; const seen=new Set<string>(); let steps=0;
    while(cursor && steps++<10000){ if(cursor===pageId) throw new ValidationError('Moving a page would create a cycle'); if(seen.has(cursor)) break; seen.add(cursor); const p=one<PageRow>('SELECT * FROM pages WHERE id=?',cursor); cursor=p?.parent_id || null; }
  }
}

function setPageTags(pageId:string,tags:string[],includeContentTags=true): void {
  // Manual associations and live document hashtags are tracked separately.
  // Explicit tag edits are authoritative, so removing a chip is not undone by
  // content that has not changed. A later content edit may re-extract its hashtag.
  const page=getPage(pageId);
  const workspaceId=page.workspaceId;
  const manual=[...new Set(tags.map(normalizeTag).filter(Boolean))];
  const contentTags=includeContentTags?new Set(extractHashtags(page.content).map(normalizeTag)):new Set<string>();
  const normalized=new Set([...manual,...contentTags]);
  run('DELETE FROM page_tags WHERE page_id=?',pageId);
  for(const raw of normalized){
    const name=raw.trim().replace(/\s+/g,' '); if(!name) continue; const normalizedName=name.toLowerCase(); const existing=one<{id:string}>('SELECT id FROM tags WHERE workspace_id=? AND normalized=?',workspaceId,normalizedName);
    const tagId=existing?.id || newId('tag'); if(!existing) run('INSERT INTO tags(id,workspace_id,name,normalized,created_at) VALUES (?,?,?,?,?)',tagId,workspaceId,name,normalizedName,timestamp());
    run('INSERT OR IGNORE INTO page_tags(page_id,tag_id,source,created_at) VALUES (?,?,?,?)',pageId,tagId,manual.includes(raw)?'manual':'content',timestamp());
  }
  run(`DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM page_tags)`);
}
function manualPageTags(pageId:string):string[] { return all<{name:string}>(`SELECT t.name FROM page_tags pt JOIN tags t ON t.id=pt.tag_id WHERE pt.page_id=? AND pt.source='manual'`,pageId).map((row)=>row.name); }

function rebuildPageSearch(pageId:string): void {
  const page=getPage(pageId); run('DELETE FROM search_fts WHERE entity_type=\'page\' AND entity_id=?',pageId);
  run('INSERT INTO search_fts(entity_type,entity_id,workspace_id,title,content) VALUES (\'page\',?,?,?,?)',
    page.id,page.workspaceId,page.title,`${page.content}\n${page.tags.join(' ')}`);
}

function rebuildPageChunks(pageId:string): void {
  const page=getPage(pageId); const chunks=chunkMarkdown(page.content,page.title); const now=timestamp();
  const existing=all<{id:string;chunk_index:number;heading:string;content_hash:string}>('SELECT id,chunk_index,heading,content_hash FROM chunks WHERE page_id=? ORDER BY chunk_index',pageId);
  const kept=new Set<string>();
  for(const chunk of chunks){
    const hash=sha256(chunk.content); const old=existing.find((row)=>row.chunk_index===chunk.chunkIndex);
    if(old && old.content_hash===hash && old.heading===chunk.heading){
      // Preserve chunk IDs and their embeddings when content is unchanged.
      kept.add(old.id);
      run('UPDATE chunks_fts SET title=?,heading=?,content=? WHERE chunk_id=?',page.title,chunk.heading,chunk.content,old.id);
      run('UPDATE chunks SET updated_at=? WHERE id=?',now,old.id);
      continue;
    }
    if(old){ run('DELETE FROM chunks_fts WHERE chunk_id=?',old.id); run('DELETE FROM chunks WHERE id=?',old.id); }
    const id=newId('chunk');
    run('INSERT INTO chunks(id,page_id,workspace_id,chunk_index,heading,content,content_hash,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',id,page.id,page.workspaceId,chunk.chunkIndex,chunk.heading,chunk.content,hash,now,now);
    run('INSERT INTO chunks_fts(chunk_id,page_id,workspace_id,title,heading,content) VALUES (?,?,?,?,?,?)',id,page.id,page.workspaceId,page.title,chunk.heading,chunk.content);
  }
  for(const row of existing){ if(!kept.has(row.id) && !chunks.some((chunk)=>chunk.chunkIndex===row.chunk_index)){ run('DELETE FROM chunks_fts WHERE chunk_id=?',row.id); run('DELETE FROM chunks WHERE id=?',row.id); } }
}

function rebuildPageLinks(pageId:string): void {
  const page=getPage(pageId); run('DELETE FROM wikilinks WHERE source_page_id=?',pageId); const now=timestamp();
  for(const link of scanWikilinks(page.content)){
    if(!link.pageName) continue; const split=splitWikilink(link.rawTarget); const target=findPageByTitle(page.workspaceId,split.pageName);
    run(`INSERT INTO wikilinks(id,source_page_id,target_page_id,target_title,target_heading,alias,raw_target,kind,created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
      newId('link'),page.id,target?.id??null,split.pageName,split.heading??null,split.alias??null,link.rawTarget,link.embed?'embed':'wikilink',now);
  }
  rebuildPageSearch(pageId); rebuildPageChunks(pageId);
}

export function rebuildSearch(workspaceId:string): void {
  for(const page of listPages(workspaceId,true)) rebuildPageSearch(page.id);
  run('DELETE FROM search_fts WHERE entity_type=\'database\' AND workspace_id=?',workspaceId);
  for(const db of listDatabases(workspaceId)) run('INSERT INTO search_fts(entity_type,entity_id,workspace_id,title,content) VALUES (\'database\',?,?,?,?)',db.id,workspaceId,db.title,db.description||'');
  run('DELETE FROM search_fts WHERE entity_type=\'record\' AND workspace_id=?',workspaceId);
  for(const db of listDatabases(workspaceId)) for(const rec of getRecords(db.id)) run('INSERT INTO search_fts(entity_type,entity_id,workspace_id,title,content) VALUES (\'record\',?,?,?,?)',rec.id,workspaceId,rec.title,Object.values(rec.properties).map((v)=>typeof v==='string'?v:JSON.stringify(v)).join(' '));
  run('DELETE FROM search_fts WHERE entity_type=\'canvas\' AND workspace_id=?',workspaceId);
  for(const canvas of listCanvases(workspaceId)) run('INSERT INTO search_fts(entity_type,entity_id,workspace_id,title,content) VALUES (\'canvas\',?,?,?,?)',canvas.id,workspaceId,canvas.title,canvas.nodes.map((n)=>`${n.title} ${n.content||''}`).join(' '));
}

function rebuildAllLinks(workspaceId:string): void { for(const page of listPages(workspaceId,true)) rebuildPageLinks(page.id); }
export function rebuildWorkspace(workspaceId:string):void { rebuildAllLinks(workspaceId); rebuildSearch(workspaceId); }
export function searchIndexLooksComplete(workspaceId:string):boolean {
  const counts:{pages:number;pageFts:number;databases:number;databaseFts:number;records:number;recordFts:number;canvases:number;canvasFts:number;chunkPages:number;contentPages:number}={
    pages:Number(one<{n:number}>('SELECT count(*) n FROM pages WHERE workspace_id=?',workspaceId)?.n||0),
    pageFts:Number(one<{n:number}>('SELECT count(*) n FROM search_fts WHERE workspace_id=? AND entity_type=\'page\'',workspaceId)?.n||0),
    databases:Number(one<{n:number}>('SELECT count(*) n FROM databases WHERE workspace_id=?',workspaceId)?.n||0),
    databaseFts:Number(one<{n:number}>('SELECT count(*) n FROM search_fts WHERE workspace_id=? AND entity_type=\'database\'',workspaceId)?.n||0),
    records:Number(one<{n:number}>('SELECT count(*) n FROM records r JOIN databases d ON d.id=r.database_id WHERE d.workspace_id=?',workspaceId)?.n||0),
    recordFts:Number(one<{n:number}>('SELECT count(*) n FROM search_fts WHERE workspace_id=? AND entity_type=\'record\'',workspaceId)?.n||0),
    canvases:Number(one<{n:number}>('SELECT count(*) n FROM canvases WHERE workspace_id=?',workspaceId)?.n||0),
    canvasFts:Number(one<{n:number}>('SELECT count(*) n FROM search_fts WHERE workspace_id=? AND entity_type=\'canvas\'',workspaceId)?.n||0),
    chunkPages:Number(one<{n:number}>('SELECT count(DISTINCT page_id) n FROM chunks WHERE workspace_id=?',workspaceId)?.n||0),
    contentPages:Number(one<{n:number}>('SELECT count(*) n FROM pages WHERE workspace_id=? AND length(trim(content))>0',workspaceId)?.n||0),
  };
  return counts.pages===counts.pageFts&&counts.databases===counts.databaseFts&&counts.records===counts.recordFts&&counts.canvases===counts.canvasFts&&counts.chunkPages>=counts.contentPages;
}
function resolveDanglingLinks(workspaceId:string,page:Page):void {
  run(`UPDATE wikilinks SET target_page_id=? WHERE target_page_id IS NULL AND source_page_id IN (SELECT id FROM pages WHERE workspace_id=?) AND (lower(target_title)=lower(?) OR lower(target_title) LIKE '%/' || lower(?))`,page.id,workspaceId,page.title,page.title);
}
function reindexDatabase(id:string):void { const database=getDatabase(id);run('DELETE FROM search_fts WHERE entity_type=\'database\' AND entity_id=?',id);run('INSERT INTO search_fts(entity_type,entity_id,workspace_id,title,content) VALUES (\'database\',?,?,?,?)',id,database.workspaceId,database.title,database.description||''); }
function reindexCanvas(id:string):void { const canvas=getCanvas(id);run('DELETE FROM search_fts WHERE entity_type=\'canvas\' AND entity_id=?',id);run('INSERT INTO search_fts(entity_type,entity_id,workspace_id,title,content) VALUES (\'canvas\',?,?,?,?)',id,canvas.workspaceId,canvas.title,canvas.nodes.map((node)=>`${node.title} ${node.content||''}`).join(' ')); }

function snapshotRevision(pageId:string,revisionNumber:number,label?:string): void {
  const page=getPage(pageId); run('INSERT OR REPLACE INTO page_revisions(id,page_id,revision_number,title,content,label,created_at) VALUES (?,?,?,?,?,?,?)',
    newId('revision'),pageId,revisionNumber,page.title,page.content,label??null,timestamp());
}

export function createPage(input: Partial<Page> & { title?: string; content?: string; workspaceId:string; id?:string; createdAt?:number; updatedAt?:number }): Page {
  const workspaceId=input.workspaceId; getWorkspace(workspaceId); const title=cleanTitle(input.title,'Untitled Note'); const content=input.content===undefined?'':asString(input.content,'Content');
  const id=input.id || newId('page'); if(one('SELECT id FROM pages WHERE id=?',id)) throw new ConflictError('Page ID already exists');
  assertParent(workspaceId,input.parentId); const now=input.createdAt || timestamp(); const updatedAt=input.updatedAt || now;
  transaction(()=>{
    run(`INSERT INTO pages(id,workspace_id,title,content,icon,cover_image,parent_id,is_favorite,created_at,updated_at,revision) VALUES (?,?,?,?,?,?,?,?,?,?,1)`,
      id,workspaceId,title,content,input.icon??'📄',input.coverImage??null,input.parentId??null,input.isFavorite?1:0,now,updatedAt);
    setPageTags(id,(input.tags||[]).map(String)); snapshotRevision(id,1,'Created');
    resolveDanglingLinks(workspaceId,getPage(id)); rebuildPageLinks(id);
  }); return getPage(id);
}

export type PagePatch = Partial<Pick<Page,'title'|'content'|'icon'|'coverImage'|'parentId'|'tags'|'isFavorite'|'archivedAt'>>;
export function updatePage(id:string, patch:PagePatch, expectedRevision?:number, revisionLabel?:string): Page {
  for(const key of Object.keys(patch)) if(!PAGE_PATCH_KEYS.has(key)) throw new ValidationError(`Unsupported page field "${key}"`);
  let result: Page;
  transaction(()=>{
    const existing=getPage(id); if(expectedRevision!==undefined && existing.revision!==expectedRevision) throw new ConflictError(`Revision conflict: expected ${expectedRevision}, current ${existing.revision}`);
    const nextTitle=patch.title===undefined?existing.title:cleanTitle(patch.title,existing.title); const titleChanged=nextTitle!==existing.title;
    const nextContent=patch.content===undefined?existing.content:asString(patch.content,'Content'); const nextParent=patch.parentId===undefined?existing.parentId:patch.parentId;
    assertParent(existing.workspaceId,nextParent,id); const nextRevision=existing.revision+1; const now=timestamp();
    let effectiveContent=nextContent; let effectiveTitle=nextTitle;
    // Capture current DB values; rename incoming links in source documents transactionally.
    const changedSources:{id:string;revision:number}[]=[];
    if(titleChanged){
      const incoming=all<{id:string;content:string;revision:number}>('SELECT id,content,revision FROM pages WHERE workspace_id=? AND id<>?',existing.workspaceId,id);
      for(const source of incoming){ const renamed=renameWikilinks(source.content,[existing.title,existing.title.replace(/\.md$/i,'')],nextTitle); if(renamed.changed){ run('UPDATE pages SET content=?,updated_at=?,revision=revision+1 WHERE id=?',renamed.markdown,now,source.id); changedSources.push({id:source.id,revision:source.revision}); } }
    }
    run(`UPDATE pages SET title=?,content=?,icon=?,cover_image=?,parent_id=?,is_favorite=?,archived_at=?,updated_at=?,revision=? WHERE id=?`, 
      effectiveTitle,effectiveContent,patch.icon===undefined?existing.icon:patch.icon,patch.coverImage===undefined?existing.coverImage:patch.coverImage,nextParent,
      patch.isFavorite===undefined?(existing.isFavorite?1:0):(patch.isFavorite?1:0),patch.archivedAt===undefined?existing.archivedAt:patch.archivedAt,now,nextRevision,id);
    if(patch.tags!==undefined||patch.content!==undefined){
      if(patch.tags!==undefined&&!Array.isArray(patch.tags)) throw new ValidationError('tags must be an array');
      const manual=patch.tags!==undefined?patch.tags.map(String):manualPageTags(id);
      setPageTags(id,manual,patch.content!==undefined);
    }
    snapshotRevision(id,nextRevision,revisionLabel);
    for(const changed of changedSources){ snapshotRevision(changed.id,changed.revision+1,'Wikilink target renamed'); rebuildPageLinks(changed.id); }
    rebuildPageLinks(id); result=getPage(id);
  }); return result!;
}

export function deletePage(id:string): void {
  getPage(id); transaction(()=>{
    run('DELETE FROM search_fts WHERE entity_type=\'page\' AND entity_id=?',id); run('DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM chunks WHERE page_id=?)',id);
    run('UPDATE pages SET parent_id=NULL WHERE parent_id=?',id);
    run('DELETE FROM pages WHERE id=?',id); run('DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM page_tags)');
  });
}
export function duplicatePage(id:string): Page {
  const page=getPage(id); return createPage({workspaceId:page.workspaceId,title:`${page.title} (Copy)`,content:page.content,icon:page.icon??undefined,parentId:page.parentId,tags:page.tags,isFavorite:false});
}
export function setPageFavorite(id:string,value:boolean): Page { return updatePage(id,{isFavorite:value}); }
export function archivePage(id:string,archived=true): Page { return updatePage(id,{archivedAt:archived?timestamp():null}); }

export function listRevisions(pageId:string): Revision[] {
  if(!one('SELECT id FROM pages WHERE id=?',pageId)) throw new NotFoundError('Page not found');
  return all<{id:string;page_id:string;revision_number:number;title:string;content:string;label:string|null;created_at:number}>('SELECT * FROM page_revisions WHERE page_id=? ORDER BY revision_number DESC',pageId)
    .map((r)=>({id:r.id,pageId:r.page_id,revisionNumber:r.revision_number,title:r.title,content:r.content,createdAt:r.created_at,label:r.label}));
}
export function restoreRevision(pageId:string,revisionId:string): Page {
  const revision=one<{title:string;content:string}>('SELECT title,content FROM page_revisions WHERE id=? AND page_id=?',revisionId,pageId); if(!revision) throw new NotFoundError('Revision not found');
  return updatePage(pageId,{title:revision.title,content:revision.content},undefined,'Restored previous version');
}
export function renameTag(workspaceId:string,oldName:string,newName:string): void {
  const oldNormalized=normalizeTag(oldName); const newTag=normalizeTag(newName); if(!newTag) throw new ValidationError('New tag name is required');
  transaction(()=>{
    const tag=one<{id:string}>('SELECT id FROM tags WHERE workspace_id=? AND normalized=?',workspaceId,oldNormalized); if(!tag) return;
    const conflict=one<{id:string}>('SELECT id FROM tags WHERE workspace_id=? AND normalized=?',workspaceId,newTag);
    if(conflict && conflict.id!==tag.id){ run('INSERT OR IGNORE INTO page_tags(page_id,tag_id,source,created_at) SELECT page_id,?,source,created_at FROM page_tags WHERE tag_id=?',conflict.id,tag.id); run('DELETE FROM page_tags WHERE tag_id=?',tag.id); run('DELETE FROM tags WHERE id=?',tag.id); }
    else run('UPDATE tags SET name=?,normalized=? WHERE id=?',newTag,newTag,tag.id);
  });
}
export function deleteTag(workspaceId:string,name:string): void { run('DELETE FROM tags WHERE workspace_id=? AND normalized=?',workspaceId,normalizeTag(name)); }
export function listTags(workspaceId:string): { name:string; normalized:string; pageCount:number }[] { return all('SELECT t.name,t.normalized,COUNT(pt.page_id) pageCount FROM tags t LEFT JOIN page_tags pt ON pt.tag_id=t.id WHERE t.workspace_id=? GROUP BY t.id ORDER BY t.normalized',workspaceId) as never; }
export function getBacklinks(pageId:string): { id:string;title:string;excerpt:string;heading?:string;alias?:string }[] {
  getPage(pageId);
  const incoming=all<{source_page_id:string;target_heading:string|null;alias:string|null;raw_target:string}>(
    'SELECT source_page_id,target_heading,alias,raw_target FROM wikilinks WHERE target_page_id=?',pageId
  );
  return incoming.map((link)=>{
    const source=getPage(link.source_page_id); const raw=link.raw_target; const index=source.content.toLowerCase().indexOf(raw.toLowerCase());
    const start=Math.max(0,index-50); const end=Math.min(source.content.length,(index<0?0:index+raw.length)+80);
    return {id:source.id,title:source.title,excerpt:source.content.slice(start,end).replace(/\n/g,' '),heading:link.target_heading??undefined,alias:link.alias??undefined};
  });
}

// ---------------- Databases ----------------

interface PropertyRow { id:string;database_id:string;name:string;type:string;config_json:string;sort_order:number;created_at:number;updated_at:number }
interface DatabaseRow { id:string;workspace_id:string;title:string;description:string|null;icon:string|null;active_view_id:string|null;created_at:number;updated_at:number;revision:number }
interface ViewRow { id:string;database_id:string;name:string;type:string;config_json:string;position:number;created_at:number;updated_at:number }
interface RecordRow { id:string;database_id:string;title:string;page_id:string|null;created_at:number;updated_at:number;revision:number }

function propertyConfig(row:PropertyRow):Record<string,unknown> { return parseJson<Record<string,unknown>>(row.config_json,{}); }
function propertyFromRow(row:PropertyRow):DatabaseProperty { const config=propertyConfig(row); return { id:row.id,databaseId:row.database_id,name:row.name,type:row.type as PropertyType,config,formulaExpression:config.expression as string|undefined || config.formulaExpression as string|undefined,rollupConfig:config.rollupConfig as DatabaseProperty['rollupConfig'],targetDatabaseId:config.targetDatabaseId as string|undefined,sortOrder:row.sort_order,createdAt:row.created_at,updatedAt:row.updated_at }; }
function viewFromRow(row:ViewRow):BaseView { const config=parseJson<BaseViewConfig>(row.config_json,{}); return { id:row.id,databaseId:row.database_id,name:row.name,type:row.type as BaseViewType,config,position:row.position,createdAt:row.created_at,updatedAt:row.updated_at,groupByProperty:config.groupByProperty,filterProperty:config.filterProperty as string|undefined,filterValue:config.filterValue as string|undefined,sortProperty:config.sortProperty as string|undefined,sortDirection:config.sortDirection as 'asc'|'desc'|undefined }; }
function getProperty(id:string):PropertyRow { const row=one<PropertyRow>('SELECT * FROM properties WHERE id=?',id); if(!row) throw new NotFoundError('Property not found'); return row; }

export function listDatabases(workspaceId:string):Database[] { return all<DatabaseRow>('SELECT * FROM databases WHERE workspace_id=? ORDER BY updated_at DESC',workspaceId).map((row)=>getDatabase(row.id)); }
export function getDatabase(id:string):Database {
  const row=one<DatabaseRow>('SELECT * FROM databases WHERE id=?',id); if(!row) throw new NotFoundError('Database not found');
  const properties=all<PropertyRow>('SELECT * FROM properties WHERE database_id=? ORDER BY sort_order,created_at',id).map(propertyFromRow);
  const views=all<ViewRow>('SELECT * FROM database_views WHERE database_id=? ORDER BY position,created_at',id).map(viewFromRow);
  return {id:row.id,workspaceId:row.workspace_id,title:row.title,description:row.description,icon:row.icon,properties,views,activeViewId:row.active_view_id||views[0]?.id||'',createdAt:row.created_at,updatedAt:row.updated_at,revision:row.revision};
}

export function createDatabase(workspaceId:string,title='Untitled Base',opts:{id?:string;createdAt?:number;updatedAt?:number;description?:string;icon?:string}={}):Database {
  getWorkspace(workspaceId); const id=opts.id||newId('database'); if(one('SELECT id FROM databases WHERE id=?',id)) throw new ConflictError('Database ID already exists'); const now=opts.createdAt||timestamp();
  const statusOptions=[{id:'opt-not-started',name:'Not Started',color:'#94a3b8'},{id:'opt-in-progress',name:'In Progress',color:'#38bdf8'},{id:'opt-done',name:'Done',color:'#4ade80'}];
  transaction(()=>{
    run('INSERT INTO databases(id,workspace_id,title,description,icon,created_at,updated_at,revision) VALUES (?,?,?,?,?,?,?,1)',id,workspaceId,cleanTitle(title,'Untitled Base'),opts.description??null,opts.icon??'📊',now,opts.updatedAt||now);
    run('INSERT INTO properties(id,database_id,name,type,config_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',`${id}-prop-title`,id,'Name','title','{}',0,now,now);
    run('INSERT INTO properties(id,database_id,name,type,config_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',`${id}-prop-status`,id,'Status','status',json({options:statusOptions}),1,now,now);
    createViewRows(id,now); reindexDatabase(id);
  }); return getDatabase(id);
}

function createViewRows(databaseId:string,now=timestamp()):void {
  const specs:{name:string;type:BaseViewType;config?:BaseViewConfig}[]=[{name:'Table View',type:'table'},{name:'Board View',type:'board',config:{groupByProperty:`${databaseId}-prop-status`}},{name:'Gallery View',type:'gallery'},{name:'List View',type:'list'},{name:'Calendar View',type:'calendar'},{name:'Timeline View',type:'timeline'}];
  let firstId=''; specs.forEach((spec,index)=>{ const id=newId('view'); if(!firstId)firstId=id; run('INSERT INTO database_views(id,database_id,name,type,config_json,position,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',id,databaseId,spec.name,spec.type,json(spec.config||{}),index,now,now); }); run('UPDATE databases SET active_view_id=? WHERE id=?',firstId,databaseId);
}

export function updateDatabase(id:string,patch:Partial<Pick<Database,'title'|'description'|'icon'|'activeViewId'>>):Database {
  const current=getDatabase(id); if(patch.activeViewId){ const view=one('SELECT id FROM database_views WHERE id=? AND database_id=?',patch.activeViewId,id); if(!view) throw new ValidationError('Active view does not belong to database'); }
  run('UPDATE databases SET title=?,description=?,icon=?,active_view_id=?,updated_at=?,revision=revision+1 WHERE id=?',patch.title===undefined?current.title:cleanTitle(patch.title,current.title),patch.description===undefined?current.description??null:patch.description,patch.icon===undefined?current.icon??null:patch.icon,patch.activeViewId??current.activeViewId,timestamp(),id); reindexDatabase(id); return getDatabase(id);
}
export function deleteDatabase(id:string):void { getDatabase(id); run('DELETE FROM search_fts WHERE entity_type=\'database\' AND entity_id=?',id); run('DELETE FROM search_fts WHERE entity_type=\'record\' AND entity_id IN (SELECT id FROM records WHERE database_id=?)',id); run('DELETE FROM databases WHERE id=?',id); }

export function createProperty(databaseId:string,input:{name:string;type:PropertyType;config?:Record<string,unknown>;id?:string;formulaExpression?:string;rollupConfig?:unknown;targetDatabaseId?:string}):DatabaseProperty {
  getDatabase(databaseId); if(!PROPERTY_TYPES.has(input.type)) throw new ValidationError('Unsupported property type'); const id=input.id||newId('prop'); if(one('SELECT id FROM properties WHERE id=?',id)) throw new ConflictError('Property ID already exists');
  const config:Record<string,unknown>={...(input.config||{}),...(input.formulaExpression?{expression:input.formulaExpression}:{}),...(input.rollupConfig?{rollupConfig:input.rollupConfig}:{}),...(input.targetDatabaseId?{targetDatabaseId:input.targetDatabaseId}:{})};
  if((input.type==='select'||input.type==='multi-select'||input.type==='status') && !Array.isArray(config.options)) config.options=[];
  if(input.type==='relation' && typeof config.targetDatabaseId==='string') getDatabase(config.targetDatabaseId);
  const now=timestamp(); const order=all('SELECT id FROM properties WHERE database_id=?',databaseId).length;
  run('INSERT INTO properties(id,database_id,name,type,config_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',id,databaseId,cleanTitle(input.name,'Property'),input.type,json(config),order,now,now); run('UPDATE databases SET updated_at=?,revision=revision+1 WHERE id=?',now,databaseId); return propertyFromRow(getProperty(id));
}
export function updateProperty(id:string,patch:{name?:string;config?:Record<string,unknown>;type?:PropertyType;sortOrder?:number}):DatabaseProperty {
  const current=getProperty(id); const config={...propertyConfig(current),...(patch.config||{})}; const type=patch.type||current.type as PropertyType; if(!PROPERTY_TYPES.has(type))throw new ValidationError('Unsupported property type'); const now=timestamp();
  run('UPDATE properties SET name=?,type=?,config_json=?,sort_order=?,updated_at=? WHERE id=?',patch.name===undefined?current.name:cleanTitle(patch.name,current.name),type,json(config),patch.sortOrder??current.sort_order,now,id); return propertyFromRow(getProperty(id));
}
export function deleteProperty(id:string):void { const property=getProperty(id); if(property.type==='title')throw new ValidationError('Title property cannot be deleted'); run('DELETE FROM properties WHERE id=?',id); }

function normalizeDate(value:unknown,name:string):string { if(typeof value!=='string')throw new ValidationError(`${name} must be a date string`); if(!value) return value; const d=new Date(value); if(Number.isNaN(d.getTime()))throw new ValidationError(`${name} is not a valid date`); return value; }
function normalizeUrl(value:unknown):string { if(typeof value!=='string')throw new ValidationError('URL must be a string'); if(!value)return value; let parsed:URL; try{parsed=new URL(value);}catch{throw new ValidationError('URL is not valid');} if(parsed.protocol!=='http:'&&parsed.protocol!=='https:'&&parsed.protocol!=='mailto:')throw new ValidationError('Only http, https, and mailto URLs are allowed'); return value; }
function findOption(property:PropertyRow,value:unknown):SelectOption | undefined { const options=(propertyConfig(property).options||[]) as SelectOption[]; if(typeof value!=='string')return undefined; return options.find((o)=>o.id===value||o.name.toLowerCase()===value.toLowerCase()); }
function normalizeSelect(property:PropertyRow,value:unknown):string|null {
  if(value===null||value===''||value===undefined)return null; const option=findOption(property,value); if(!option)throw new ValidationError(`Unknown option for ${property.name}`); return option.id;
}
function normalizeValue(property:PropertyRow,value:unknown):unknown {
  const type=property.type; if(value===undefined)return null; if(type==='title'||type==='formula'||type==='rollup'||type==='relation')throw new ValidationError(`${type} property cannot be set directly`);
  if(value===null || value==='') return type==='multi-select'?[]:value;
  switch(type){
    case 'text': case 'rich-text': return asString(value,property.name,500_000);
    case 'number': if(typeof value!=='number'||!Number.isFinite(value))throw new ValidationError(`${property.name} must be a finite number`); return value;
    case 'checkbox': if(typeof value!=='boolean')throw new ValidationError(`${property.name} must be a Boolean`); return value;
    case 'select': case 'status': return normalizeSelect(property,value);
    case 'multi-select': { if(!Array.isArray(value))throw new ValidationError(`${property.name} must be an array`); return value.map((v)=>normalizeSelect(property,v)).filter((v):v is string=>v!==null); }
    case 'date': return normalizeDate(value,property.name);
    case 'url': return normalizeUrl(value);
    case 'email': { const email=asString(value,property.name,320); if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new ValidationError('Email address is not valid'); return email; }
    case 'phone': return asString(value,property.name,100);
    default: return value;
  }
}

function rawValue(recordId:string,propertyId:string):unknown { const row=one<{value_json:string}>('SELECT value_json FROM record_values WHERE record_id=? AND property_id=?',recordId,propertyId); return row?parseJson(row.value_json,null):null; }
function relationIds(propertyId:string,recordId:string):string[] { return all<{target_record_id:string}>('SELECT target_record_id FROM record_relations WHERE property_id=? AND source_record_id=? ORDER BY created_at, rowid',propertyId,recordId).map((r)=>r.target_record_id); }

export function getRecord(id:string):DatabaseRecord { const rec=getRecordRaw(id); return rec; }
function getRecordRaw(id:string):DatabaseRecord {
  const row=one<RecordRow>('SELECT * FROM records WHERE id=?',id); if(!row)throw new NotFoundError('Record not found'); const db=getDatabase(row.database_id); const properties:Record<string,unknown>={};
  const formulaInputs:Record<string,unknown>={}; for(const prop of db.properties){ if(prop.type==='title')continue; if(prop.type==='relation')properties[prop.id]=relationIds(prop.id,id); else if(prop.type==='formula'||prop.type==='rollup')properties[prop.id]=null; else properties[prop.id]=rawValue(id,prop.id); formulaInputs[prop.id]=properties[prop.id]; }
  const base:DatabaseRecord={id:row.id,databaseId:row.database_id,title:row.title,properties,pageId:row.page_id,createdAt:row.created_at,updatedAt:row.updated_at,revision:row.revision};
  // Two passes allow formulas to read ordinary + relation properties and rollups read related records.
  for(const prop of db.properties.filter((p)=>p.type==='formula')){
    const expression=String(prop.formulaExpression || prop.config?.expression || prop.config?.formulaExpression || ''); const result=evaluateFormulaExpression(expression,base,db.properties); properties[prop.id]=typeof result==='object'&&result!==null&&'error'in result?`Err: ${result.error}`:result; formulaInputs[prop.id]=properties[prop.id];
  }
  for(const prop of db.properties.filter((p)=>p.type==='rollup')) properties[prop.id]=computeRollup(base,prop,db.properties);
  return base;
}

function computeRollup(record:DatabaseRecord,property:DatabaseProperty,properties:DatabaseProperty[]):unknown {
  const config=property.rollupConfig || property.config?.rollupConfig || {} as NonNullable<DatabaseProperty['rollupConfig']>;
  const relationPropertyId=(config.relationPropertyId || property.config?.relationPropertyId || '') as string; const targetPropertyId=(config.targetPropertyId || property.config?.targetPropertyId || '') as string; const fn=(config.function || property.config?.function || 'count') as string;
  const relationProperty=properties.find((p)=>p.id===relationPropertyId); if(!relationProperty||relationProperty.type!=='relation') return 0; const targetIds=relationIds(relationPropertyId,record.id); const targetDatabaseId=(relationProperty.targetDatabaseId || relationProperty.config?.targetDatabaseId || relationProperty.config?.targetDatabaseId || '') as string;
  let targetProperty=properties.find((p)=>p.id===targetPropertyId); if(!targetProperty && targetDatabaseId){ try{targetProperty=getDatabase(targetDatabaseId).properties.find((p)=>p.id===targetPropertyId);}catch{/* unknown target */} }
  let targets:DatabaseRecord[]=[]; for(const id of targetIds){ try{targets.push(getRecordRaw(id));}catch{/* relation integrity */} }
  if(fn==='count')return targets.length; if(fn==='count_unique')return new Set(targets.map((r)=>targetPropertyId==='title'?r.title:r.properties[targetPropertyId] ?? '')).size;
  if(fn==='count_checked')return targets.filter((r)=>r.properties[targetPropertyId]===true).length; if(fn==='count_unchecked')return targets.filter((r)=>r.properties[targetPropertyId]!==true).length;
  if(fn==='percent_checked')return targets.length===0?0:Math.round(targets.filter((r)=>r.properties[targetPropertyId]===true).length/targets.length*100);
  const values=targets.map((r)=>targetPropertyId==='title'?r.title:r.properties[targetPropertyId]); const nonEmpty=values.filter((v)=>v!==null&&v!==undefined&&v!=='');
  if(fn==='earliest'||fn==='latest'){ const dates=nonEmpty.map((v)=>new Date(String(v)).getTime()).filter((n)=>Number.isFinite(n)); if(dates.length===0)return null; return new Date(fn==='earliest'?Math.min(...dates):Math.max(...dates)).toISOString(); }
  const numbers=nonEmpty.map((v)=>typeof v==='number'?v:typeof v==='string'&&v.trim()&&Number.isFinite(Number(v))?Number(v):null).filter((v):v is number=>v!==null); if(numbers.length===0)return 0;
  if(fn==='sum')return Math.round(numbers.reduce((a,b)=>a+b,0)*100)/100; if(fn==='avg')return Math.round(numbers.reduce((a,b)=>a+b,0)/numbers.length*100)/100; if(fn==='min')return Math.min(...numbers); if(fn==='max')return Math.max(...numbers); return 0;
}

export function getRecords(databaseId:string):DatabaseRecord[] { return all<{id:string}>('SELECT id FROM records WHERE database_id=? ORDER BY created_at,id',databaseId).map((r)=>getRecordRaw(r.id)); }

export function createRecord(databaseId:string,title='New Item',input:{id?:string;properties?:Record<string,unknown>;pageId?:string|null;createdAt?:number;updatedAt?:number;content?:string;relations?:Record<string,string[]>}={}):DatabaseRecord {
  const db=getDatabase(databaseId); const id=input.id||newId('record'); if(one('SELECT id FROM records WHERE id=?',id))throw new ConflictError('Record ID already exists'); const now=input.createdAt||timestamp(); const clean=cleanTitle(title,'New Item');
  transaction(()=>{
    run('INSERT INTO records(id,database_id,title,page_id,created_at,updated_at,revision) VALUES (?,?,?,?,?,?,1)',id,databaseId,clean,input.pageId??null,now,input.updatedAt||now);
    if(input.pageId) assertPageLink(input.pageId,db.workspaceId);
    applyRecordProperties(id,input.properties||{},input.relations||{});
    run('UPDATE records SET updated_at=? WHERE id=?',now,id);
    reindexRecord(id);
  }); return getRecordRaw(id);
}

function assertPageLink(pageId:string,workspaceId:string):void { const page=one<{workspace_id:string}>('SELECT workspace_id FROM pages WHERE id=?',pageId); if(!page)throw new ValidationError('Linked page not found'); if(page.workspace_id!==workspaceId)throw new ValidationError('Linked page belongs to another workspace'); }

function applyRecordProperties(recordId:string,incoming:Record<string,unknown>,relations:Record<string,string[]>={}):void {
  const record=getRecordRaw(recordId); const db=getDatabase(record.databaseId); const known=new Set(db.properties.map((p)=>p.id)); const titleProperty=db.properties.find((p)=>p.type==='title'); const titleAlias=titleProperty?.name;
  for(const [key,value] of Object.entries(incoming)){
    if(key==='title'||key==='Title'||key===titleAlias){ run('UPDATE records SET title=? WHERE id=?',cleanTitle(value,record.title),recordId); continue; }
    const prop=db.properties.find((p)=>p.id===key || p.name===key); if(!prop)throw new ValidationError(`Unknown property "${key}"`); if(prop.type==='relation'){ setRelation(recordId,prop.id,(value as string[])||relations[prop.id]||[]); continue; } const normalized=normalizeValue(getProperty(prop.id),value); run(`INSERT INTO record_values(record_id,property_id,value_json,updated_at) VALUES (?,?,?,?) ON CONFLICT(record_id,property_id) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`,recordId,prop.id,json(normalized),timestamp());
  }
  for(const [propertyId,targets] of Object.entries(relations)){ if(!known.has(propertyId))throw new ValidationError(`Unknown relation property "${propertyId}"`); setRelation(recordId,propertyId,targets); }
}

export function updateRecord(id:string,patch:{title?:string;properties?:Record<string,unknown>;pageId?:string|null;expectedRevision?:number;replaceProperties?:boolean}):DatabaseRecord {
  const current=getRecordRaw(id); if(patch.expectedRevision!==undefined&&patch.expectedRevision!==current.revision)throw new ConflictError(`Revision conflict: current revision is ${current.revision}`); const db=getDatabase(current.databaseId);
  transaction(()=>{
    if(patch.title!==undefined)run('UPDATE records SET title=? WHERE id=?',cleanTitle(patch.title,current.title),id); if(patch.pageId!==undefined){ if(patch.pageId)assertPageLink(patch.pageId,db.workspaceId); run('UPDATE records SET page_id=? WHERE id=?',patch.pageId,id); }
    if(patch.properties){ if(patch.replaceProperties){ run('DELETE FROM record_values WHERE record_id=?',id); run('DELETE FROM record_relations WHERE source_record_id=?',id); } applyRecordProperties(id,patch.properties); }
    run('UPDATE records SET updated_at=?,revision=revision+1 WHERE id=?',timestamp(),id);
  }); reindexRecord(id); return getRecordRaw(id);
}
export function updateCell(recordId:string,propertyId:string,value:unknown,expectedRevision?:number):DatabaseRecord { const prop=getProperty(propertyId); const key=prop.type==='title'?'title':propertyId; return updateRecord(recordId,{properties:{[key]:value},expectedRevision}); }
export function deleteRecord(id:string):void { getRecordRaw(id); run('DELETE FROM search_fts WHERE entity_type=\'record\' AND entity_id=?',id); run('DELETE FROM records WHERE id=?',id); }
export function duplicateRecord(id:string):DatabaseRecord { const rec=getRecordRaw(id); return createRecord(rec.databaseId,`${rec.title} (Copy)`,{properties:rec.properties,pageId:rec.pageId??null}); }

function setRelation(sourceRecordId:string,propertyId:string,targetIds:string[]):void {
  const source=getRecordRaw(sourceRecordId); const property=getProperty(propertyId); if(property.type!=='relation')throw new ValidationError('Property is not a relation'); if(!Array.isArray(targetIds)||!targetIds.every((id)=>typeof id==='string'))throw new ValidationError('Relation value must be an array of record IDs'); const config=propertyConfig(property); const unique=[...new Set(targetIds)]; if(!config.multiple && unique.length>1)throw new ValidationError('Relation accepts only one target'); const targetDatabaseId=String(config.targetDatabaseId || source.databaseId); const previous=relationIds(propertyId,sourceRecordId); const previousSet=new Set(previous); const nextSet=new Set(unique);
  for(const targetId of unique){ const target=one<{database_id:string}>('SELECT database_id FROM records WHERE id=?',targetId); if(!target)throw new ValidationError(`Relation target ${targetId} not found`); if(target.database_id!==targetDatabaseId)throw new ValidationError('Relation target belongs to wrong database'); }
  run('DELETE FROM record_relations WHERE property_id=? AND source_record_id=?',propertyId,sourceRecordId); for(const targetId of unique)run('INSERT INTO record_relations(property_id,source_record_id,target_record_id,created_at) VALUES (?,?,?,?)',propertyId,sourceRecordId,targetId,timestamp());
  // Optional real inverse relation synchronization.
  if(config.bidirectional && typeof config.inversePropertyId==='string'){
    const inversePropertyId=config.inversePropertyId; const inverse=one<PropertyRow>('SELECT * FROM properties WHERE id=? AND type=\'relation\'',inversePropertyId); if(inverse){ for(const removed of previous.filter((x)=>!nextSet.has(x)))run('DELETE FROM record_relations WHERE property_id=? AND source_record_id=? AND target_record_id=?',inversePropertyId,removed,sourceRecordId); for(const added of unique.filter((x)=>!previousSet.has(x)))run('INSERT OR IGNORE INTO record_relations(property_id,source_record_id,target_record_id,created_at) VALUES (?,?,?,?)',inversePropertyId,added,sourceRecordId,timestamp()); }
  }
}
export function listRelationCandidates(propertyId:string,query=''):DatabaseRecord[] { const property=getProperty(propertyId); const config=propertyConfig(property); const dbId=String(config.targetDatabaseId || property.database_id); const q=query.toLowerCase(); return getRecords(dbId).filter((r)=>!q||r.title.toLowerCase().includes(q)||Object.values(r.properties).some((v)=>String(v).toLowerCase().includes(q))); }
export function createRelation(sourceRecordId:string,propertyId:string,targetIds:string[]):DatabaseRecord { return updateRecord(sourceRecordId,{properties:{[propertyId]:targetIds}}); }
export function setRelationTargets(sourceRecordId:string,propertyId:string,targetIds:string[]):DatabaseRecord {
  getRecordRaw(sourceRecordId);
  transaction(() => {
    setRelation(sourceRecordId, propertyId, targetIds);
    run('UPDATE records SET updated_at=?, revision=revision+1 WHERE id=?', timestamp(), sourceRecordId);
  });
  return getRecordRaw(sourceRecordId);
}

// Views ----------------
export function createView(databaseId:string,input:{name:string;type:BaseViewType;config?:BaseViewConfig;id?:string}):BaseView {
  getDatabase(databaseId); if(!VIEW_TYPES.has(input.type))throw new ValidationError('Unsupported view type'); const id=input.id||newId('view'); if(one('SELECT id FROM database_views WHERE id=?',id))throw new ConflictError('View ID already exists'); const now=timestamp(); const count=all('SELECT id FROM database_views WHERE database_id=?',databaseId).length; run('INSERT INTO database_views(id,database_id,name,type,config_json,position,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',id,databaseId,cleanTitle(input.name,'View'),input.type,json(input.config||{}),count,now,now); return viewFromRow(one<ViewRow>('SELECT * FROM database_views WHERE id=?',id)!);
}
export function updateView(id:string,patch:{name?:string;config?:BaseViewConfig;type?:BaseViewType;position?:number}):BaseView { const current=one<ViewRow>('SELECT * FROM database_views WHERE id=?',id);if(!current)throw new NotFoundError('View not found');const existing=viewFromRow(current);const type=patch.type||existing.type;if(!VIEW_TYPES.has(type))throw new ValidationError('Unsupported view type');const config={...(existing.config||{}),...(patch.config||{})};run('UPDATE database_views SET name=?,type=?,config_json=?,position=?,updated_at=? WHERE id=?',patch.name===undefined?existing.name:cleanTitle(patch.name,existing.name),type,json(config),patch.position??current.position,timestamp(),id);return viewFromRow(one<ViewRow>('SELECT * FROM database_views WHERE id=?',id)!); }
export function duplicateView(id:string):BaseView { const view=one<ViewRow>('SELECT * FROM database_views WHERE id=?',id);if(!view)throw new NotFoundError('View not found');const existing=viewFromRow(view);return createView(existing.databaseId!,{name:`${existing.name} (Copy)`,type:existing.type,config:existing.config}); }
export function deleteView(id:string):void { const view=one<ViewRow>('SELECT * FROM database_views WHERE id=?',id);if(!view)throw new NotFoundError('View not found'); const db=getDatabase(view.database_id);if(view.id===db.activeViewId){const other=db.views.find((v)=>v.id!==id);if(other)run('UPDATE databases SET active_view_id=? WHERE id=?',other.id,view.database_id);}run('DELETE FROM database_views WHERE id=?',id); }

function reindexRecord(recordId:string):void { const rec=getRecordRaw(recordId); const db=getDatabase(rec.databaseId); run('DELETE FROM search_fts WHERE entity_type=\'record\' AND entity_id=?',recordId); const content=Object.values(rec.properties).map((v)=>typeof v==='string'?v:JSON.stringify(v)).join(' '); run('INSERT INTO search_fts(entity_type,entity_id,workspace_id,title,content) VALUES (\'record\',?,?,?,?)',recordId,db.workspaceId,rec.title,content); }

// ---------------- Canvas ----------------
interface CanvasRow { id:string;workspace_id:string;title:string;viewport_json:string;created_at:number;updated_at:number;revision:number }
interface CanvasNodeRow { id:string;board_id:string;type:string;title:string;content:string|null;page_id:string|null;database_id:string|null;record_id:string|null;attachment_id:string|null;x:number;y:number;width:number;height:number;color:string|null;style_json:string;created_at:number;updated_at:number }
interface CanvasEdgeRow { id:string;board_id:string;from_id:string;to_id:string;label:string|null;type:string;style_json:string;marker_end:string|null;marker_start:string|null }

function canvasNodeFromRow(row:CanvasNodeRow):CanvasNode { const style=parseJson<Record<string,unknown>>(row.style_json,{});const parentId=typeof style.parentId==='string'?style.parentId:null;return {id:row.id,boardId:row.board_id,type:row.type as CanvasNode['type'],title:row.title,content:row.content,pageId:row.page_id,databaseId:row.database_id,recordId:row.record_id,attachmentId:row.attachment_id,parentId,x:row.x,y:row.y,width:row.width,height:row.height,color:row.color,style,createdAt:row.created_at,updatedAt:row.updated_at}; }
function canvasEdgeFromRow(row:CanvasEdgeRow):CanvasEdge { return {id:row.id,boardId:row.board_id,fromId:row.from_id,toId:row.to_id,source:row.from_id,target:row.to_id,label:row.label,type:row.type,style:parseJson(row.style_json,{}),markerEnd:row.marker_end??undefined,markerStart:row.marker_start??undefined}; }
export function listCanvases(workspaceId:string):CanvasBoard[] { return all<{id:string}>('SELECT id FROM canvases WHERE workspace_id=? ORDER BY updated_at DESC',workspaceId).map((r)=>getCanvas(r.id)); }
export function getCanvas(id:string):CanvasBoard { const row=one<CanvasRow>('SELECT * FROM canvases WHERE id=?',id);if(!row)throw new NotFoundError('Canvas not found');return {id:row.id,workspaceId:row.workspace_id,title:row.title,nodes:all<CanvasNodeRow>('SELECT * FROM canvas_nodes WHERE board_id=?',id).map(canvasNodeFromRow),edges:all<CanvasEdgeRow>('SELECT * FROM canvas_edges WHERE board_id=?',id).map(canvasEdgeFromRow),viewport:parseJson(row.viewport_json,{x:0,y:0,zoom:1}),createdAt:row.created_at,updatedAt:row.updated_at,revision:row.revision}; }
export function createCanvas(workspaceId:string,title='Untitled Canvas',opts:{id?:string;createdAt?:number;updatedAt?:number}={}):CanvasBoard { getWorkspace(workspaceId);const id=opts.id||newId('canvas');if(one('SELECT id FROM canvases WHERE id=?',id))throw new ConflictError('Canvas ID already exists');const now=opts.createdAt||timestamp();run('INSERT INTO canvases(id,workspace_id,title,created_at,updated_at,revision) VALUES (?,?,?,?,?,1)',id,workspaceId,cleanTitle(title,'Untitled Canvas'),now,opts.updatedAt||now);reindexCanvas(id);return getCanvas(id); }
export function updateCanvasTitle(id:string,title:string):CanvasBoard { run('UPDATE canvases SET title=?,updated_at=?,revision=revision+1 WHERE id=?',cleanTitle(title,'Untitled Canvas'),timestamp(),id);reindexCanvas(id);return getCanvas(id); }
export function deleteCanvas(id:string):void { getCanvas(id);run('DELETE FROM search_fts WHERE entity_type=\'canvas\' AND entity_id=?',id);run('DELETE FROM canvases WHERE id=?',id); }

export function saveCanvas(id:string,input:{nodes?:CanvasNode[];edges?:CanvasEdge[];viewport?:{x:number;y:number;zoom:number};title?:string;expectedRevision?:number}):CanvasBoard {
  const current=getCanvas(id);if(input.expectedRevision!==undefined&&input.expectedRevision!==current.revision)throw new ConflictError(`Revision conflict: current revision is ${current.revision}`);const nodes=input.nodes||current.nodes;const edges=input.edges||current.edges;const nodeIds=new Set(nodes.map((n)=>n.id));const workspaceId=current.workspaceId;const boardId=id;const now=timestamp();
  transaction(()=>{
    if(input.title!==undefined)run('UPDATE canvases SET title=? WHERE id=?',cleanTitle(input.title,current.title),id);
    if(input.nodes!==undefined){ run('DELETE FROM canvas_edges WHERE board_id=?',id);run('DELETE FROM canvas_nodes WHERE board_id=?',id); for(const node of nodes){ const type=(node.type as string)==='page-ref'?'page':node.type; const pageId=node.pageId||null;const databaseId=node.databaseId||null;const recordId=node.recordId||null;const attachmentId=node.attachmentId||null;if(pageId)assertPageLink(pageId,workspaceId);if(databaseId){const db=getDatabase(databaseId);if(db.workspaceId!==workspaceId)throw new ValidationError('Canvas database belongs to another workspace');}if(recordId){const rec=getRecordRaw(recordId);if(getDatabase(rec.databaseId).workspaceId!==workspaceId)throw new ValidationError('Canvas record belongs to another workspace');}if(!Number.isFinite(node.x)||!Number.isFinite(node.y)||!Number.isFinite(node.width)||!Number.isFinite(node.height)||node.width<=0||node.height<=0)throw new ValidationError('Invalid canvas node geometry'); run(`INSERT INTO canvas_nodes(id,board_id,type,title,content,page_id,database_id,record_id,attachment_id,x,y,width,height,color,style_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,node.id||newId('node'),boardId,type,node.title||'',node.content??null,pageId,databaseId,recordId,attachmentId,node.x,node.y,node.width,node.height,node.color??null,json({...(node.style||{}),...(node.parentId!==undefined?{parentId:node.parentId}:{})}),node.createdAt||now,node.updatedAt||now); } }
    if(input.edges!==undefined){ run('DELETE FROM canvas_edges WHERE board_id=?',id); for(const edge of edges){ const from=edge.fromId || edge.source || '';const to=edge.toId || edge.target || '';if(!from||!to||!nodeIds.has(from)||!nodeIds.has(to)){ const existingFrom=one('SELECT id FROM canvas_nodes WHERE id=? AND board_id=?',from,id);const existingTo=one('SELECT id FROM canvas_nodes WHERE id=? AND board_id=?',to,id);if(!existingFrom||!existingTo)throw new ValidationError('Canvas edge references a missing node'); } run('INSERT INTO canvas_edges(id,board_id,from_id,to_id,label,type,style_json,marker_end,marker_start,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',edge.id||newId('edge'),id,from,to,edge.label??null,typeof edge.type==='string'?edge.type:'bezier',json(edge.style||{}),edge.markerEnd??'arrowclosed',edge.markerStart??null,now); } }
    run('UPDATE canvases SET viewport_json=?,updated_at=?,revision=revision+1 WHERE id=?',json(input.viewport||current.viewport||{x:0,y:0,zoom:1}),now,id);
  });reindexCanvas(id);return getCanvas(id);
}

export function addCanvasNode(boardId:string,node:Partial<CanvasNode>&{type:CanvasNode['type'];x:number;y:number}):CanvasNode { const canvas=getCanvas(boardId);const id=node.id||newId('node');const saved=saveCanvas(boardId,{nodes:[...canvas.nodes,{id,boardId,title:node.title||'',content:node.content??'',width:node.width||240,height:node.height||120,...node,x:node.x,y:node.y}],edges:canvas.edges});return saved.nodes.find((n)=>n.id===id)!; }
export function deleteCanvasNode(boardId:string,nodeId:string):CanvasBoard { const canvas=getCanvas(boardId);return saveCanvas(boardId,{nodes:canvas.nodes.filter((n)=>n.id!==nodeId),edges:canvas.edges.filter((e)=>(e.fromId||e.source)!==nodeId&&(e.toId||e.target)!==nodeId)}); }
export function addCanvasEdge(boardId:string,edge:Omit<CanvasEdge,'id'|'boardId'>&{id?:string}):CanvasEdge { const canvas=getCanvas(boardId);const id=edge.id||newId('edge');const saved=saveCanvas(boardId,{nodes:canvas.nodes,edges:[...canvas.edges,{...edge,id,boardId}]});return saved.edges.find((e)=>e.id===id)!; }
export function deleteCanvasEdge(boardId:string,edgeId:string):CanvasBoard { const canvas=getCanvas(boardId);return saveCanvas(boardId,{nodes:canvas.nodes,edges:canvas.edges.filter((e)=>e.id!==edgeId)}); }

// ---------------- AI conversations ----------------
interface ConversationRow { id:string;workspace_id:string;title:string;provider:string|null;model:string|null;context_scope_json:string;created_at:number;updated_at:number }
interface MessageRow { id:string;conversation_id:string;role:'user'|'assistant'|'system';content:string;citations_json:string;metadata_json:string;provider:string|null;model:string|null;token_usage_json:string;created_at:number;edited_at:number|null }
function conversationFromRow(row:ConversationRow,messages:AIMessage[]=[]):AIConversation { return {id:row.id,workspaceId:row.workspace_id,title:row.title,messages,createdAt:row.created_at,updatedAt:row.updated_at,provider:row.provider??undefined,model:row.model??undefined,contextScope:parseJson(row.context_scope_json,{})}; }
function messageFromRow(row:MessageRow):AIMessage { return {id:row.id,role:row.role,content:row.content,citations:parseJson(row.citations_json,[]),metadata:parseJson(row.metadata_json,{}),provider:row.provider??undefined,model:row.model??undefined,tokenUsage:parseJson(row.token_usage_json,{}),timestamp:row.created_at,createdAt:row.created_at}; }
export function listConversations(workspaceId:string):AIConversation[] { return all<ConversationRow>('SELECT * FROM conversations WHERE workspace_id=? ORDER BY updated_at DESC',workspaceId).map((r)=>conversationFromRow(r)); }
export function getConversation(id:string):AIConversation { const row=one<ConversationRow>('SELECT * FROM conversations WHERE id=?',id);if(!row)throw new NotFoundError('Conversation not found');return conversationFromRow(row,all<MessageRow>('SELECT * FROM messages WHERE conversation_id=? ORDER BY created_at,rowid',id).map(messageFromRow)); }
export function createConversation(workspaceId:string,title='New conversation',opts:{id?:string;provider?:string;model?:string;contextScope?:unknown;createdAt?:number}={}):AIConversation { getWorkspace(workspaceId);const id=opts.id||newId('conversation');const now=opts.createdAt||timestamp();run('INSERT INTO conversations(id,workspace_id,title,provider,model,context_scope_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',id,workspaceId,cleanTitle(title,'New conversation'),opts.provider??null,opts.model??null,json(opts.contextScope||{}),now,now);return getConversation(id); }
export function renameConversation(id:string,title:string):AIConversation { run('UPDATE conversations SET title=?,updated_at=? WHERE id=?',cleanTitle(title,'Conversation'),timestamp(),id);return getConversation(id); }
export function deleteConversation(id:string):void { run('DELETE FROM conversations WHERE id=?',id); }
export function appendMessage(conversationId:string,input:{id?:string;role:'user'|'assistant'|'system';content:string;citations?:unknown[];metadata?:unknown;provider?:string;model?:string;tokenUsage?:unknown;createdAt?:number}):AIMessage { const id=input.id||newId('message');const now=input.createdAt||timestamp();run('INSERT INTO messages(id,conversation_id,role,content,citations_json,metadata_json,provider,model,token_usage_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',id,conversationId,input.role,input.content,json(input.citations||[]),json(input.metadata||{}),input.provider??null,input.model??null,json(input.tokenUsage||{}),now);run('UPDATE conversations SET updated_at=? WHERE id=?',now,conversationId);return messageFromRow(one<MessageRow>('SELECT * FROM messages WHERE id=?',id)!); }
export function editMessage(id:string,content:string):AIMessage { run('UPDATE messages SET content=?,edited_at=? WHERE id=?',asString(content,'Content'),timestamp(),id);const row=one<MessageRow>('SELECT * FROM messages WHERE id=?',id);if(!row)throw new NotFoundError('Message not found');return messageFromRow(row); }

// ---------------- Search ----------------
export function searchWorkspace(workspaceId:string,query:string,opts:{type?:string;tag?:string;limit?:number}={}):{id:string;entityId:string;entityType:string;title:string;excerpt:string;score:number;href:string;databaseId?:string}[] {
  const trimmed=query.trim();if(!trimmed)return [];const limit=Math.min(100,Math.max(1,opts.limit||30));
  // Support quoted phrase terms alongside prefix terms.
  const phrases=[...trimmed.matchAll(/"([^"]+)"/g)].map((match)=>`"${match[1].replace(/"/g,'""')}"`);
  const remaining=trimmed.replace(/"[^"]*"/g,' ');
  const tokens=remaining.toLowerCase().split(/\s+/).filter(Boolean).slice(0,12);
  const ftsQuery=[...phrases,...tokens.map((token)=>`"${token.replace(/"/g,'""')}"*`)].join(' OR ');
  if(!ftsQuery)return [];
  let rows:{entity_type:string;entity_id:string;title:string;content:string;score:number}[]=[];
  try { rows=all(`SELECT entity_type,entity_id,title,content,bm25(search_fts) score FROM search_fts WHERE search_fts MATCH ? AND workspace_id=? ${opts.type?'AND entity_type=?':''} ORDER BY score LIMIT ?`,...(opts.type?[ftsQuery,workspaceId,opts.type,limit]:[ftsQuery,workspaceId,limit])); } catch { rows=[]; }
  if(rows.length===0){ const like=`%${trimmed.replace(/[%_]/g,' ')}%`;rows=all(`SELECT entity_type,entity_id,title,content,0 score FROM search_fts WHERE workspace_id=? AND (title LIKE ? OR content LIKE ?) LIMIT ?`,workspaceId,like,like,limit); }
  if(opts.tag){ const taggedPages=new Set(all<{page_id:string}>(`SELECT pt.page_id FROM page_tags pt JOIN tags t ON t.id=pt.tag_id WHERE t.normalized=?`,normalizeTag(opts.tag)).map((row)=>row.page_id)); rows=rows.filter((row)=>row.entity_type==='page'&&taggedPages.has(row.entity_id)); }
  return rows.map((r)=>{
    const databaseId=r.entity_type==='record'?one<{database_id:string}>('SELECT database_id FROM records WHERE id=?',r.entity_id)?.database_id:undefined;
    return {id:r.entity_id,entityId:r.entity_id,entityType:r.entity_type,title:r.title,excerpt:r.content.slice(0,240),score:-r.score,databaseId,href:r.entity_type==='page'?`/page/${r.entity_id}`:r.entity_type==='database'?`/database/${r.entity_id}`:r.entity_type==='canvas'?`/canvas/${r.entity_id}`:r.entity_type==='record'&&databaseId?`/database/${databaseId}?record=${r.entity_id}`:`/search?q=${encodeURIComponent(trimmed)}`};
  });
}
export function searchSuggestions(workspaceId:string,query:string):string[] { const pages=listPages(workspaceId).filter((p)=>p.title.toLowerCase().includes(query.toLowerCase())).slice(0,8).map((p)=>p.title); const tags=listTags(workspaceId).filter((t)=>t.normalized.includes(query.toLowerCase())).slice(0,4).map((t)=>`#${t.name}`); return [...pages,...tags]; }

export function getLegacySnapshot():unknown { return null; }
export function verifyForeignKeys():unknown[] { return all<unknown>('PRAGMA foreign_key_check'); }
export function databaseChecksum():string { return sha256(json(all('SELECT * FROM pages ORDER BY id'))); }



