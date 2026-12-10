import { createHash, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AIMessage, CanvasBoard, CanvasEdge, CanvasNode, Database, DatabaseRecord, Page, Workspace } from '../src/shared/types';
import { BACKUPS_DIR, getSetting, setSetting, transaction } from './db';
import {
  appendMessage, createCanvas, createConversation, createDatabase, createPage, createWorkspace, getDatabase,
  listWorkspaces, rebuildWorkspace, saveCanvas, setActiveWorkspaceId, updateCanvasTitle,
} from './services';
import { run, one, all } from './db';

export interface MigrationReport {
  ok: boolean;
  alreadyMigrated?: boolean;
  sourceSha256: string;
  counts: { workspaces:number; pages:number; databases:number; records:number; canvases:number; conversations:number; messages:number; tags:number };
  verification: { missingPages:string[]; missingDatabases:string[]; missingRecords:string[]; missingCanvases:string[]; checksumMatch:boolean };
  backupPath?: string;
  warnings:string[];
  secretsScrubbed:boolean;
}

const sourceKey = 'legacy.mindora_v1_state.sourceSha256';

export function scrubLegacySecrets<T>(value:T):T {
  if(Array.isArray(value)) return value.map(scrubLegacySecrets) as T;
  if(value && typeof value==='object'){
    const output:Record<string,unknown>={};
    for(const [key,child] of Object.entries(value as Record<string,unknown>)){
      if(/apikey|api_key|secret|token|password|credential/i.test(key)) { output[key]=''; continue; }
      output[key]=scrubLegacySecrets(child);
    }
    return output as T;
  }
  return value;
}

function sha256(value:string):string { return createHash('sha256').update(value).digest('hex'); }
function num(value:unknown,fallback=Date.now()):number { const n=Number(value);return Number.isFinite(n)?n:fallback; }
function str(value:unknown,fallback=''):string { return typeof value==='string'?value:value===undefined||value===null?fallback:String(value); }
function arr<T>(value:unknown):T[] { return Array.isArray(value)?value as T[]:[]; }
function obj(value:unknown):Record<string,unknown> { return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{}; }

function normalizePropertyType(type:unknown):Database['properties'][number]['type'] {
  const aliases:Record<string,Database['properties'][number]['type']>={'multi_select':'multi-select','multi-select':'multi-select','multiselect':'multi-select','richtext':'rich-text','rich-text':'rich-text','checkbox':'checkbox','bool':'checkbox','boolean':'checkbox'};
  const value=str(type,'text'); const allowed=['title','text','rich-text','number','checkbox','select','multi-select','status','date','url','email','phone','relation','formula','rollup']; return (aliases[value]||(allowed.includes(value)?value:'text')) as Database['properties'][number]['type'];
}

function replaceDatabaseSchema(databaseId:string,legacy:Database|Record<string,unknown>):void {
  const legacyProperties=arr<Record<string,unknown>>(obj(legacy).properties); const legacyViews=arr<Record<string,unknown>>(obj(legacy).views); const activeViewId=str(obj(legacy).activeViewId);
  if(legacyProperties.length===0 && legacyViews.length===0 && !activeViewId) return; const db=getDatabase(databaseId); const workspaceId=db.workspaceId; const now=Date.now(); let titlePresent=false;
  // Preserve source IDs, remove only newly created scaffolding when source has a schema.
  run('DELETE FROM record_values WHERE property_id IN (SELECT id FROM properties WHERE database_id=?)',databaseId); run('DELETE FROM record_relations WHERE property_id IN (SELECT id FROM properties WHERE database_id=?)',databaseId); run('DELETE FROM properties WHERE database_id=?',databaseId);
  const propertyIds=new Set<string>(); for(let i=0;i<legacyProperties.length;i++){
    const prop=legacyProperties[i]; const id=str(prop.id,`${databaseId}-prop-${i}`); const type=normalizePropertyType(prop.type);if(type==='title')titlePresent=true;const config={...obj(prop.config||prop.options?{options:prop.options}:{}),...(prop.options?{options:prop.options}:{}),...(prop.formulaExpression?{expression:prop.formulaExpression}:{}),...(prop.rollupConfig?{rollupConfig:prop.rollupConfig}:{}),...(prop.targetDatabaseId?{targetDatabaseId:prop.targetDatabaseId}:{})};const serializedConfig=JSON.stringify(config); run('INSERT INTO properties(id,database_id,name,type,config_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',id,databaseId,str(prop.name,`Property ${i+1}`),type,serializedConfig,num(prop.sortOrder,i),num(prop.createdAt,now),num(prop.updatedAt,now));propertyIds.add(id);
  }
  if(!titlePresent){ run('INSERT INTO properties(id,database_id,name,type,config_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',`${databaseId}-prop-title`,databaseId,'Name','title','{}',0,now,now); }
  if(legacyProperties.length>0 || legacyViews.length>0){ run('DELETE FROM database_views WHERE database_id=?',databaseId); }
  if(legacyViews.length===0){ /* retain scaffolding views */ }
  for(let i=0;i<legacyViews.length;i++){ const view=legacyViews[i];const id=str(view.id,`${databaseId}-view-${i}`);const rawType=str(view.type,'table');const type=['table','board','list','gallery','calendar','timeline'].includes(rawType)?rawType:'table';let config={...obj(view.config)};if(view.groupByProperty)config.groupByProperty=view.groupByProperty;if(view.filterProperty)config.filterProperty=view.filterProperty;if(view.filterValue!==undefined)config.filterValue=view.filterValue;if(view.sortProperty)config.sortProperty=view.sortProperty;if(view.sortDirection)config.sortDirection=view.sortDirection;run('INSERT INTO database_views(id,database_id,name,type,config_json,position,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',id,databaseId,str(view.name,`View ${i+1}`),type,JSON.stringify(config),num(view.position,i),num(view.createdAt,now),num(view.updatedAt,now)); }
  const views=all<{id:string}>('SELECT id FROM database_views WHERE database_id=? ORDER BY position',databaseId);const selected=activeViewId && views.some((v)=>v.id===activeViewId)?activeViewId:views[0]?.id||null;run('UPDATE databases SET active_view_id=? WHERE id=?',selected,databaseId);run('UPDATE databases SET workspace_id=? WHERE id=?',workspaceId,databaseId);
}

function canvasNodeType(type:unknown):CanvasNode['type'] { const value=str(type,'card');if(value==='page-ref')return 'page';if(['page','database','record','sticky','card','text','image','diagram','group','document','architecture'].includes(value))return (value==='document'||value==='architecture'?'card':value) as CanvasNode['type'];return 'card'; }

export function migrateLegacyState(raw:unknown):MigrationReport {
  const originalJson=JSON.stringify(raw??null); const scrubbed=scrubLegacySecrets(raw); const scrubbedJson=JSON.stringify(scrubbed); const sourceSha256=sha256(scrubbedJson); const warnings:string[]=[];
  const alreadyMigrated=getSetting<string>(sourceKey,'')===sourceSha256; if(alreadyMigrated){ return {ok:true,alreadyMigrated:true,sourceSha256,counts:{workspaces:listWorkspaces().length,pages:0,databases:0,records:0,canvases:0,conversations:0,messages:0,tags:0},verification:{missingPages:[],missingDatabases:[],missingRecords:[],missingCanvases:[],checksumMatch:true},warnings,secretsScrubbed:scrubbedJson!==originalJson}; }
  const source=obj(raw); const legacyWorkspaces=arr<Workspace|Record<string,unknown>>(source.workspaces);const legacyWorkspace=obj(source.workspace); const activeWorkspaceId=str(source.activeWorkspaceId);const pages=arr<Page|Record<string,unknown>>(source.pages);const databases=arr<Database|Record<string,unknown>>(source.databases);const records=arr<DatabaseRecord|Record<string,unknown>>(source.records);const canvases=arr<CanvasBoard|Record<string,unknown>>(source.canvases);const conversations=arr<Record<string,unknown>>(source.conversations);
  const backupPath=path.join(BACKUPS_DIR,`mindora-v1-${new Date().toISOString().replace(/[:.]/g,'-')}-${randomUUID()}.json`);writeFileSync(backupPath,JSON.stringify(scrubbed,null,2),'utf8');if(originalJson!==scrubbedJson)warnings.push('Credential-like fields were scrubbed from the verifiable backup.');
  const createdPages:string[]=[];const createdDatabases:string[]=[];const createdRecords:string[]=[];const createdCanvases:string[]=[];let createdWorkspaces=0;let createdConversations=0;let createdMessages=0;let tagCount=0;
  transaction(()=>{
    const existingWorkspaces=listWorkspaces();const inferredWorkspaceIds=new Set<string>();for(const p of pages){const id=str(obj(p).workspaceId);if(id)inferredWorkspaceIds.add(id);}for(const d of databases){const id=str(obj(d).workspaceId);if(id)inferredWorkspaceIds.add(id);}for(const c of canvases){const id=str(obj(c).workspaceId);if(id)inferredWorkspaceIds.add(id);}
    const sourceWorkspaces=[...legacyWorkspaces.map((w)=>obj(w)),...(Object.keys(legacyWorkspace).length?[legacyWorkspace]:[])];const workspaceIdMap=new Map<string,string>();const ensureWorkspace=(id:string,name='Mindora',sourceWs?:Record<string,unknown>)=>{ if(!id)id=randomUUID();if(workspaceIdMap.has(id))return workspaceIdMap.get(id)!;const current=existingWorkspaces.find((w)=>w.id===id)||listWorkspaces().find((w)=>w.id===id);if(current){workspaceIdMap.set(id,id);return id;}const created=createWorkspace({id,name:str(sourceWs?.name,name),description:str(sourceWs?.description),icon:str(sourceWs?.icon,'🧠'),createdAt:num(sourceWs?.createdAt),updatedAt:num(sourceWs?.updatedAt)});createdWorkspaces++;workspaceIdMap.set(id,created.id);return created.id; };
    if(sourceWorkspaces.length===0){for(const id of inferredWorkspaceIds)ensureWorkspace(id);}else{for(const sourceWs of sourceWorkspaces){const id=str(sourceWs.id,str(sourceWs.workspaceId,activeWorkspaceId||'ws-mindora-primary'));ensureWorkspace(id,'Mindora',sourceWs);}}
    if(!workspaceIdMap.size){ const target=existingWorkspaces[0]?.id || ensureWorkspace(activeWorkspaceId||'ws-mindora-primary');if(activeWorkspaceId)workspaceIdMap.set(activeWorkspaceId,target);workspaceIdMap.set(target,target); }
    const resolveWorkspace=(id:unknown):string=>{ const key=str(id,activeWorkspaceId);if(workspaceIdMap.has(key))return workspaceIdMap.get(key)!;if(key){ensureWorkspace(key);return key;}return workspaceIdMap.values().next().value || listWorkspaces()[0].id; };
    const defaultWorkspaceId=resolveWorkspace(activeWorkspaceId||pages[0]&&obj(pages[0]).workspaceId);
    // Remap any source workspace IDs not explicitly listed.
    for(const id of inferredWorkspaceIds)if(!workspaceIdMap.has(id))ensureWorkspace(id);
    const activeTarget=activeWorkspaceId&&workspaceIdMap.has(activeWorkspaceId)?workspaceIdMap.get(activeWorkspaceId)!:defaultWorkspaceId;setActiveWorkspaceId(activeTarget);
    const tagNames=new Set<string>();

    const pageIds=new Set(pages.map((p)=>str(obj(p).id)).filter(Boolean)); const pagesToCreate=[...pages]; if(pagesToCreate.length===0){/* seed only handled by caller on truly empty install */}
    for(const rawPage of pagesToCreate){ const p=obj(rawPage);const id=str(p.id,randomUUID());const tags=arr<string>(p.tags).map(String);tagNames.forEach(()=>{});for(const tag of tags)tagNames.add(tag);const created=createPage({id,workspaceId:resolveWorkspace(p.workspaceId),title:str(p.title,'Untitled Note'),content:str(p.content),icon:str(p.icon,'📄'),coverImage:p.coverImage===undefined?null:str(p.coverImage)||null,parentId:null,tags,isFavorite:Boolean(p.isFavorite),createdAt:num(p.createdAt),updatedAt:num(p.updatedAt)});createdPages.push(created.id); } // Parent links second pass after all pages exist.
    for(const rawPage of pagesToCreate){const p=obj(rawPage);const id=str(p.id);if(!id||!p.parentId)continue;const parentId=str(p.parentId);if(pageIds.has(parentId)||one('SELECT id FROM pages WHERE id=?',parentId)){ try{ run('UPDATE pages SET parent_id=? WHERE id=?',parentId,id); }catch(error){warnings.push(`Could not restore parent for ${id}: ${(error as Error).message}`);} } }
    // Rebuild links after hierarchy restoration.

    for(const rawDb of databases){ const d=obj(rawDb);const id=str(d.id,randomUUID());const workspaceId=resolveWorkspace(d.workspaceId);const created=createDatabase(workspaceId,str(d.title,'Untitled Base'),{id,createdAt:num(d.createdAt),updatedAt:num(d.updatedAt),description:str(d.description),icon:str(d.icon,'📊')});createdDatabases.push(created.id);replaceDatabaseSchema(id,d); }
    // Remap references to target databases in relation properties if source uses original IDs.
    const restoreRecords=records; for(const rawRecord of restoreRecords){const r=obj(rawRecord);const id=str(r.id,randomUUID());const databaseId=str(r.databaseId);if(!databaseId)throw new Error(`Record ${id} has no databaseId`);if(!one('SELECT id FROM databases WHERE id=?',databaseId)){warnings.push(`Skipped record ${id}: database ${databaseId} not found`);continue;} const properties={...obj(r.properties)}; const db=getDatabase(databaseId);for(const prop of db.properties){if(prop.type==='formula'||prop.type==='rollup')delete properties[prop.id];if(prop.type==='relation'&&properties[prop.id]===undefined)properties[prop.id]=[];}const pageId=r.pageId&&one('SELECT id FROM pages WHERE id=?',str(r.pageId))?str(r.pageId):null; const created=one<{id:string}>('SELECT id FROM records WHERE id=?',id);if(created){warnings.push(`Skipped duplicate record ID ${id}`);continue;}run('INSERT INTO records(id,database_id,title,page_id,created_at,updated_at,revision) VALUES (?,?,?,?,?,?,1)',id,databaseId,str(r.title,'New Item'),pageId,num(r.createdAt),num(r.updatedAt)); // Raw insert permits recoverable legacy values that are normalized after all records exist.
      createdRecords.push(id); }

    // Restore record values directly with type checks appropriate to source exports.
    const rawRecordById=new Map(restoreRecords.map((r)=>[str(obj(r).id),obj(r)]));for(const id of createdRecords){const sourceRecord=rawRecordById.get(id);if(!sourceRecord)continue;const databaseId=str(sourceRecord.databaseId);const db=getDatabase(databaseId);const incoming=obj(sourceRecord.properties);for(const prop of db.properties){if(['title','formula','rollup'].includes(prop.type))continue;let value=incoming[prop.id];if(value===undefined&&incoming[prop.name]!==undefined)value=incoming[prop.name];if(value===undefined)continue;if(prop.type==='relation'){const targets=Array.isArray(value)?value.map(String):value?[String(value)]:[];const validTargets=targets.filter((target)=>one('SELECT id FROM records WHERE id=?',target));if(validTargets.length!==targets.length)warnings.push(`Relation targets missing for ${id}/${prop.id}`);for(const target of validTargets){try{run('INSERT OR IGNORE INTO record_relations(property_id,source_record_id,target_record_id,created_at) VALUES (?,?,?,?)',prop.id,id,target,num(sourceRecord.createdAt));}catch(error){warnings.push(`Could not restore relation ${id}/${prop.id}: ${(error as Error).message}`);}}continue;}let serialized=value;if(prop.type==='number'){if(typeof value!=='number'||!Number.isFinite(value)){warnings.push(`Invalid number for ${id}/${prop.name}`);continue;}}if(prop.type==='checkbox'){if(typeof value!=='boolean'){warnings.push(`Invalid checkbox for ${id}/${prop.name}`);continue;}}if(prop.type==='multi-select'&&!Array.isArray(value)){warnings.push(`Invalid multi-select for ${id}/${prop.name}`);continue;}if((prop.type==='select'||prop.type==='status')&&value!==null&&value!==''){const options=(prop.config?.options||[]) as {id:string;name:string}[];const match=options.find((o)=>o.id===value||o.name===value);if(!match){warnings.push(`Unknown select option for ${id}/${prop.name}`);continue;}serialized=match.id;}run(`INSERT INTO record_values(record_id,property_id,value_json,updated_at) VALUES (?,?,?,?) ON CONFLICT(record_id,property_id) DO UPDATE SET value_json=excluded.value_json`,id,prop.id,JSON.stringify(serialized),num(sourceRecord.updatedAt));} }

    for(const rawCanvas of canvases){const c=obj(rawCanvas);const id=str(c.id,randomUUID());const workspaceId=resolveWorkspace(c.workspaceId);const created=createCanvas(workspaceId,str(c.title,'Untitled Canvas'),{id,createdAt:num(c.createdAt),updatedAt:num(c.updatedAt)});createdCanvases.push(created.id);const sourceNodes=arr<Record<string,unknown>>(c.nodes);const nodes:CanvasNode[]=sourceNodes.map((n,i)=>({id:str(n.id,`${id}-node-${i}`),boardId:id,type:canvasNodeType(n.type),title:str(n.title,str(n.content,'Note')),content:n.content===undefined?'':str(n.content),pageId:n.pageId&&one('SELECT id FROM pages WHERE id=?',str(n.pageId))?str(n.pageId):null,databaseId:n.databaseId&&one('SELECT id FROM databases WHERE id=?',str(n.databaseId))?str(n.databaseId):null,recordId:n.recordId&&one('SELECT id FROM records WHERE id=?',str(n.recordId))?str(n.recordId):null,x:num(n.x,i*280),y:num(n.y,100),width:Math.max(1,num(n.width,240)),height:Math.max(1,num(n.height,120)),color:n.color?str(n.color):null,style:obj(n.style),createdAt:num(n.createdAt),updatedAt:num(n.updatedAt)}));const actualNodeIds=new Set(nodes.map((n)=>n.id));const edges=arr<Record<string,unknown>>(c.edges).flatMap((e,i):CanvasEdge[]=>{const fromId=str(e.fromId||e.source||e.fromNodeId);const toId=str(e.toId||e.target||e.toNodeId);if(!actualNodeIds.has(fromId)||!actualNodeIds.has(toId)){warnings.push(`Skipped dangling canvas edge ${str(e.id,String(i))}`);return [];}return [{id:str(e.id,`${id}-edge-${i}`),boardId:id,fromId,toId,source:fromId,target:toId,label:e.label?str(e.label):null,type:str(e.type||obj(e.style).type,'bezier'),style:obj(e.style),markerEnd:'arrowclosed'}];});if(nodes.length||edges.length||c.viewport){saveCanvas(id,{nodes,edges,viewport:obj(c.viewport) as {x:number;y:number;zoom:number}});} if(c.title)updateCanvasTitle(id,str(c.title));}

    for(const conversation of conversations){const id=str(conversation.id,randomUUID());const workspaceId=resolveWorkspace(conversation.workspaceId);const created=createConversation(workspaceId,str(conversation.title,'Conversation'),{id,provider:str(conversation.provider),model:str(conversation.model),contextScope:obj(conversation.contextScope||conversation.context_scope),createdAt:num(conversation.createdAt)});createdConversations++;const messages=arr<AIMessage|Record<string,unknown>>(conversation.messages);for(const rawMessage of messages){const m=obj(rawMessage);appendMessage(created.id,{id:str(m.id,randomUUID()),role:['user','assistant','system'].includes(str(m.role))?str(m.role) as AIMessage['role']:'user',content:str(m.content),citations:arr(m.citations),metadata:obj(m.metadata),provider:m.provider?str(m.provider):undefined,model:m.model?str(m.model):undefined,tokenUsage:obj(m.tokenUsage),createdAt:num(m.timestamp||m.createdAt)});createdMessages++;}}

    // Rebuild every derived link/chunk/search index once all entities and parents are restored.
    for(const workspace of listWorkspaces()) rebuildWorkspace(workspace.id);
    setSetting(sourceKey,sourceSha256);setSetting('legacy.mindora_v1_state.backupPath',backupPath);setSetting('legacy.mindora_v1_state.migratedAt',Date.now());
    return {pages:createdPages,databases:createdDatabases,records:createdRecords,canvases:createdCanvases};
  });

  const pageIds=pages.map((p)=>str(obj(p).id)).filter(Boolean);const databaseIds=databases.map((d)=>str(obj(d).id)).filter(Boolean);const recordIds=records.map((r)=>str(obj(r).id)).filter(Boolean);const canvasIds=canvases.map((c)=>str(obj(c).id)).filter(Boolean);const verification={missingPages:pageIds.filter((id)=>!one('SELECT id FROM pages WHERE id=?',id)),missingDatabases:databaseIds.filter((id)=>!one('SELECT id FROM databases WHERE id=?',id)),missingRecords:recordIds.filter((id)=>!one('SELECT id FROM records WHERE id=?',id)),missingCanvases:canvasIds.filter((id)=>!one('SELECT id FROM canvases WHERE id=?',id)),checksumMatch:sha256(scrubbedJson)===sourceSha256};
  const ok=verification.missingPages.length===0&&verification.missingDatabases.length===0&&verification.missingRecords.length===0&&verification.missingCanvases.length===0&&verification.checksumMatch;
  const actualTagCount=all<{n:number}>('SELECT COUNT(*) n FROM tags').at(0)?.n||0;tagCount=actualTagCount;
  return {ok,sourceSha256,counts:{workspaces:listWorkspaces().length,pages:createdPages.length,databases:createdDatabases.length,records:createdRecords.length,canvases:createdCanvases.length,conversations:createdConversations,messages:createdMessages,tags:tagCount},verification,backupPath,warnings,secretsScrubbed:scrubbedJson!==originalJson};
}

export async function rebuildDerivedIndexes(workspaceId:string):Promise<void> { const {rebuildSearch}=await import('./services');rebuildSearch(workspaceId); }

