import express, { type NextFunction, type Request, type Response } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { db, getSetting, initSchema, setSetting } from './db';
import * as s from './services';
import { createAttachment, deleteAttachment, getAttachmentFile, listAttachments, listAttachmentStorageNames, removeStoredAttachmentFiles, MAX_ATTACHMENT_BYTES } from './attachments';
import { createBackup, exportMarkdownVault, restoreBackup, verifyBackup } from './backup';
import { migrateLegacyState, scrubLegacySecrets } from './migration';
import { importObsidianEntries, importObsidianZip } from './obsidian';
import { exportDatabaseCSV, importDatabaseCSV } from './csvDatabase';
import {
  chatWithWorkspace, clearSessionKey, getAISettings, hasSessionKey, listProviderModels, runInlineAI,
  secretsStatus, setSessionKey, testProviderConnection, updateAISettings,
} from './ai';
import { createConversation } from './services';
import { registerObjectRoutes } from './objectRoutes';
import { migrateToObjectModel } from './migrateV2';
import type { BaseViewConfig, CanvasEdge, CanvasNode, PropertyType } from '../src/shared/types';

initSchema();

const app=express();app.disable('x-powered-by');
function hostnameOf(value:string):string { try{return new URL(`http://${value}`).hostname.toLowerCase().replace(/^\[|\]$/g,'');}catch{return '';} }
const allowedHosts=new Set(['localhost','127.0.0.1','::1',...(process.env.MINDORA_ALLOWED_HOSTS||'').split(',').map((host)=>hostnameOf(host.trim())).filter(Boolean)]);
// ---------- Desktop mode (Tauri sidecar) ----------
// When launched by the desktop shell, the backend binds an ephemeral loopback
// port, confirms readiness with one structured stdout line, and requires a
// per-launch session token on every API request. In browser/web mode none of
// this activates and the previous developer workflow is unchanged.
export const DESKTOP_MODE = process.env.MINDORA_DESKTOP === '1';
const SESSION_TOKEN = process.env.MINDORA_SESSION_TOKEN || '';
function tokenMatches(candidate: string): boolean {
  if (!SESSION_TOKEN || !candidate) return false;
  const a = createHash('sha256').update(candidate).digest();
  const b = createHash('sha256').update(SESSION_TOKEN).digest();
  return timingSafeEqual(a, b);
}
function isAllowedOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return ['localhost', '127.0.0.1', '::1', 'tauri.localhost'].includes(url.hostname);
  } catch { return false; }
}
app.use((req,res,next)=>{
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Mindora-Token, X-Request-Id');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
  }
  next();
});
app.use((req,res,next)=>{const host=hostnameOf(req.headers.host||'');if(host&&!allowedHosts.has(host))return res.status(403).json({error:'Host not allowed'});next();});
app.use((req,res,next)=>{
  if (!SESSION_TOKEN || !req.path.startsWith('/api/')) { next(); return; }
  const headerToken = String(req.headers['x-mindora-token'] || '');
  if (tokenMatches(headerToken)) { next(); return; }
  // <img>/link loads cannot send headers; media GETs may present the per-launch
  // token as a query parameter. Loopback-only and GET-only.
  const isMediaGet = req.method === 'GET' && /^\/api\/(v2\/)?attachments\/[^/]+$/.test(req.path);
  if (isMediaGet && tokenMatches(String(req.query.mindora_token || ''))) { next(); return; }
  res.status(401).json({ error: 'Unauthorized', code: 'UnauthorizedError' });
});
app.use(express.json({limit:'10mb'}));app.use(express.urlencoded({extended:false,limit:'1mb'}));app.use((req,res,next)=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cross-Origin-Resource-Policy','same-origin');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");if(req.method!=='GET'&&req.method!=='HEAD'&&req.method!=='OPTIONS'){const origin=req.headers.origin;if(origin){try{const url=new URL(origin);if(url.hostname!=='127.0.0.1'&&url.hostname!=='localhost'&&url.hostname!=='::1'&&url.hostname!=='tauri.localhost')return res.status(403).json({error:'Cross-origin request rejected'});}catch{return res.status(403).json({error:'Invalid origin'});}}}next();});

// ---------- Shared schemas ----------
const idSchema=z.string().min(1).max(300);const titleSchema=z.string().max(1000);const pagePatchSchema=z.object({title:titleSchema.optional(),content:z.string().max(2_000_000).optional(),icon:z.string().max(32).nullable().optional(),coverImage:z.string().max(2048).nullable().optional(),parentId:idSchema.nullable().optional(),tags:z.array(z.string().max(100)).max(500).optional(),isFavorite:z.boolean().optional(),archivedAt:z.number().nullable().optional()});const propertyTypeSchema=z.enum(['title','text','rich-text','number','checkbox','select','multi-select','status','date','url','email','phone','relation','formula','rollup']);const viewTypeSchema=z.enum(['table','board','list','gallery','calendar','timeline']);const viewConfigSchema=z.record(z.string(),z.unknown());
function param(req:Request,name:string):string { const value=req.params[name];return Array.isArray(value)?String(value[0]||''):String(value||''); }
function body<T>(schema:z.ZodType<T>,value:unknown):T { const parsed=schema.safeParse(value);if(!parsed.success)throw new s.ValidationError(parsed.error.issues.map((i)=>`${i.path.join('.')}: ${i.message}`).join('; '));return parsed.data; }
function asyncRoute(fn:(req:Request,res:Response)=>Promise<unknown>|unknown){return async(req:Request,res:Response,next:NextFunction)=>{try{const result=await fn(req,res);if(!res.headersSent)res.json(result);}catch(error){next(error);}};}
function queryWorkspace(req:Request):string { const id=req.query.workspaceId?String(req.query.workspaceId):s.getActiveWorkspaceId();s.getWorkspace(id);return id; }

// ---------- Workspace / home ----------
app.get('/api/health',(_req,res)=>{res.json({ok:true,database:'sqlite',schemaVersion:1});});
app.post('/api/desktop/shutdown',(_req,res)=>{res.json({ok:true});setTimeout(()=>gracefulShutdown(),25);});
app.get('/api/bootstrap',asyncRoute((req)=>{const workspaceId=queryWorkspace(req);const workspace=s.getWorkspace(workspaceId);return {workspace,workspaces:s.listWorkspaces(),activeWorkspaceId:workspaceId,pages:s.listPages(workspaceId,true),databases:s.listDatabases(workspaceId),canvases:s.listCanvases(workspaceId),tags:s.listTags(workspaceId),conversations:s.listConversations(workspaceId),recent:s.listPages(workspaceId).slice(0,12),favorites:s.listPages(workspaceId).filter((p)=>p.isFavorite),attachments:listAttachments(workspaceId)};}));
app.get('/api/workspaces',asyncRoute(()=>({workspaces:s.listWorkspaces(),activeWorkspaceId:s.getActiveWorkspaceId()})));app.post('/api/workspaces',asyncRoute((req)=>{const input=body(z.object({name:z.string().min(1).max(200),description:z.string().max(2000).optional(),icon:z.string().max(32).optional()}),req.body);return s.createWorkspace(input);}));app.patch('/api/workspaces/:id',asyncRoute((req)=>s.updateWorkspace(param(req,'id'),body(z.object({name:z.string().min(1).max(200).optional(),description:z.string().max(2000).nullable().optional(),icon:z.string().max(32).nullable().optional()}),req.body))));app.delete('/api/workspaces/:id',asyncRoute((req)=>{const workspaces=s.listWorkspaces();if(workspaces.length===1)throw new s.ValidationError('Cannot delete the only workspace');const storageFiles=listAttachmentStorageNames(param(req,'id'));s.deleteWorkspace(param(req,'id'));removeStoredAttachmentFiles(storageFiles);const active=s.listWorkspaces()[0];if(active)s.setActiveWorkspaceId(active.id);return {ok:true};}));app.post('/api/workspaces/:id/switch',asyncRoute((req)=>{s.setActiveWorkspaceId(param(req,'id'));return {activeWorkspaceId:param(req,'id'),workspace:s.getWorkspace(param(req,'id'))};}));

// ---------- Pages ----------
app.get('/api/pages',asyncRoute((req)=>s.listPages(queryWorkspace(req),req.query.includeArchived==='true')));app.post('/api/pages',asyncRoute((req)=>{const input=body(z.object({workspaceId:idSchema.optional(),title:titleSchema.optional(),content:z.string().max(2_000_000).optional(),icon:z.string().max(32).nullable().optional(),parentId:idSchema.nullable().optional(),tags:z.array(z.string()).optional(),isFavorite:z.boolean().optional()}),req.body);return s.createPage({workspaceId:input.workspaceId||s.getActiveWorkspaceId(),title:input.title,content:input.content,icon:input.icon,parentId:input.parentId,tags:input.tags,isFavorite:input.isFavorite});}));app.get('/api/pages/:id',asyncRoute((req)=>{const page=s.getPage(param(req,'id'));return page;}));app.patch('/api/pages/:id',asyncRoute((req)=>{const input=body(z.object({patch:pagePatchSchema,expectedRevision:z.number().int().positive().optional(),revisionLabel:z.string().max(200).optional()}),req.body);return s.updatePage(param(req,'id'),input.patch as s.PagePatch,input.expectedRevision,input.revisionLabel);}));app.delete('/api/pages/:id',asyncRoute((req)=>{s.deletePage(param(req,'id'));return {ok:true};}));app.post('/api/pages/:id/duplicate',asyncRoute((req)=>s.duplicatePage(param(req,'id'))));app.post('/api/pages/:id/archive',asyncRoute((req)=>s.archivePage(param(req,'id'),req.body?.archived!==false)));app.post('/api/pages/:id/favorite',asyncRoute((req)=>s.setPageFavorite(param(req,'id'),Boolean(req.body?.value))));app.get('/api/pages/:id/backlinks',asyncRoute((req)=>s.getBacklinks(param(req,'id'))));app.get('/api/pages/:id/revisions',asyncRoute((req)=>s.listRevisions(param(req,'id'))));app.post('/api/pages/:id/revisions/:revisionId/restore',asyncRoute((req)=>s.restoreRevision(param(req,'id'),param(req,'revisionId'))));app.post('/api/pages/:id/move',asyncRoute((req)=>{const parentId=body(z.object({parentId:idSchema.nullable()}),req.body).parentId;return s.updatePage(param(req,'id'),{parentId});}));
app.post('/api/pages/:id/attachments',express.raw({type:()=>true,limit:MAX_ATTACHMENT_BYTES}),asyncRoute((req,res)=>{const page=s.getPage(param(req,'id'));const data=Buffer.isBuffer(req.body)?req.body:Buffer.alloc(0);const attachment=createAttachment(page.workspaceId,page.id,String(req.query.fileName||'attachment'),String(req.query.mimeType||req.headers['content-type']||'application/octet-stream'),data);res.status(201);return attachment;}));

// Tags
app.get('/api/tags',asyncRoute((req)=>s.listTags(queryWorkspace(req))));app.post('/api/tags/rename',asyncRoute((req)=>{const input=body(z.object({workspaceId:idSchema,oldName:z.string(),newName:z.string()}),req.body);s.renameTag(input.workspaceId,input.oldName,input.newName);return {ok:true};}));app.delete('/api/tags/:name',asyncRoute((req)=>{s.deleteTag(queryWorkspace(req),param(req,'name'));return {ok:true};}));

// ---------- Databases ----------
app.get('/api/databases',asyncRoute((req)=>s.listDatabases(queryWorkspace(req))));app.post('/api/databases',asyncRoute((req)=>{const input=body(z.object({workspaceId:idSchema.optional(),title:z.string().max(500).optional(),description:z.string().max(2000).optional(),icon:z.string().max(32).optional()}),req.body);return s.createDatabase(input.workspaceId||s.getActiveWorkspaceId(),input.title,input);}));app.get('/api/databases/:id',asyncRoute((req)=>{const db=s.getDatabase(param(req,'id'));return {...db,records:s.getRecords(db.id)};}));app.patch('/api/databases/:id',asyncRoute((req)=>s.updateDatabase(param(req,'id'),body(z.object({title:z.string().min(1).max(500).optional(),description:z.string().max(2000).nullable().optional(),icon:z.string().max(32).nullable().optional(),activeViewId:idSchema.optional()}),req.body))));app.delete('/api/databases/:id',asyncRoute((req)=>{s.deleteDatabase(param(req,'id'));return {ok:true};}));
app.post('/api/databases/:id/properties',asyncRoute((req)=>{const input=body(z.object({name:z.string().min(1).max(200),type:propertyTypeSchema,config:z.record(z.string(),z.unknown()).optional(),formulaExpression:z.string().max(10_000).optional(),rollupConfig:z.unknown().optional(),targetDatabaseId:idSchema.optional()}),req.body);return s.createProperty(param(req,'id'),input as {name:string;type:PropertyType;config?:Record<string,unknown>});}));app.patch('/api/properties/:id',asyncRoute((req)=>s.updateProperty(param(req,'id'),body(z.object({name:z.string().min(1).max(200).optional(),type:propertyTypeSchema.optional(),config:z.record(z.string(),z.unknown()).optional(),sortOrder:z.number().int().optional()}),req.body))));app.delete('/api/properties/:id',asyncRoute((req)=>{s.deleteProperty(param(req,'id'));return {ok:true};}));
app.get('/api/databases/:id/records',asyncRoute((req)=>s.getRecords(param(req,'id'))));app.post('/api/databases/:id/records',asyncRoute((req)=>{const input=body(z.object({title:z.string().max(500).optional(),properties:z.record(z.string(),z.unknown()).optional(),pageId:idSchema.nullable().optional()}),req.body);return s.createRecord(param(req,'id'),input.title,input);}));app.get('/api/records/:id',asyncRoute((req)=>s.getRecord(param(req,'id'))));app.patch('/api/records/:id',asyncRoute((req)=>{const input=body(z.object({title:z.string().max(500).optional(),properties:z.record(z.string(),z.unknown()).optional(),pageId:idSchema.nullable().optional(),expectedRevision:z.number().int().positive().optional(),replaceProperties:z.boolean().optional()}),req.body);return s.updateRecord(param(req,'id'),input);}));app.delete('/api/records/:id',asyncRoute((req)=>{s.deleteRecord(param(req,'id'));return {ok:true};}));app.post('/api/records/:id/duplicate',asyncRoute((req)=>s.duplicateRecord(param(req,'id'))));app.patch('/api/records/:id/cells/:propertyId',asyncRoute((req)=>{const input=body(z.object({value:z.unknown(),expectedRevision:z.number().int().positive().optional()}),req.body);return s.updateCell(param(req,'id'),param(req,'propertyId'),input.value,input.expectedRevision);}));app.post('/api/records/:id/relations/:propertyId',asyncRoute((req)=>{const input=body(z.object({targetIds:z.array(idSchema).max(500)}),req.body);return s.createRelation(param(req,'id'),param(req,'propertyId'),input.targetIds);}));app.get('/api/properties/:id/relation-candidates',asyncRoute((req)=>s.listRelationCandidates(param(req,'id'),String(req.query.query||''))));
app.post('/api/databases/:id/views',asyncRoute((req)=>{const input=body(z.object({name:z.string().min(1).max(200),type:viewTypeSchema,config:viewConfigSchema.optional()}),req.body);return s.createView(param(req,'id'),{...input,config:input.config as BaseViewConfig});}));app.patch('/api/views/:id',asyncRoute((req)=>s.updateView(param(req,'id'),body(z.object({name:z.string().min(1).max(200).optional(),type:viewTypeSchema.optional(),config:viewConfigSchema.optional(),position:z.number().int().optional()}),req.body) as {config?:BaseViewConfig})));app.delete('/api/views/:id',asyncRoute((req)=>{s.deleteView(param(req,'id'));return {ok:true};}));app.post('/api/views/:id/duplicate',asyncRoute((req)=>s.duplicateView(param(req,'id'))));app.post('/api/databases/:id/active-view',asyncRoute((req)=>{const viewId=body(z.object({viewId:idSchema}),req.body).viewId;return s.updateDatabase(param(req,'id'),{activeViewId:viewId});}));
app.get('/api/databases/:id/export-csv',asyncRoute((req,res)=>{const csv=exportDatabaseCSV(param(req,'id'));res.setHeader('Content-Type','text/csv; charset=utf-8');res.setHeader('Content-Disposition',`attachment; filename="database-${param(req,'id')}.csv"`);res.send(csv);}));app.post('/api/databases/:id/import-csv',express.text({type:()=>true,limit:'50mb'}),asyncRoute((req)=>{const payload=typeof req.body==='string'?{csv:req.body}:body(z.object({csv:z.string().min(1).max(50_000_000),typeMap:z.record(z.string(),propertyTypeSchema).optional(),duplicate:z.enum(['create','skip','update']).optional(),titleHeader:z.string().max(500).optional()}),req.body);return importDatabaseCSV(param(req,'id'),payload.csv,{typeMap:payload.typeMap as Record<string,PropertyType>|undefined,duplicate:payload.duplicate,titleHeader:payload.titleHeader});}));

// ---------- Canvases ----------
app.get('/api/canvases',asyncRoute((req)=>s.listCanvases(queryWorkspace(req))));app.post('/api/canvases',asyncRoute((req)=>{const input=body(z.object({workspaceId:idSchema.optional(),title:z.string().max(500).optional()}),req.body);return s.createCanvas(input.workspaceId||s.getActiveWorkspaceId(),input.title);}));app.get('/api/canvases/:id',asyncRoute((req)=>s.getCanvas(param(req,'id'))));app.patch('/api/canvases/:id',asyncRoute((req)=>s.updateCanvasTitle(param(req,'id'),body(z.object({title:z.string().min(1).max(500)}),req.body).title)));app.delete('/api/canvases/:id',asyncRoute((req)=>{s.deleteCanvas(param(req,'id'));return {ok:true};}));app.put('/api/canvases/:id/save',asyncRoute((req)=>{const input=body(z.object({nodes:z.array(z.record(z.string(),z.unknown())).max(5000).optional(),edges:z.array(z.record(z.string(),z.unknown())).max(10_000).optional(),viewport:z.object({x:z.number(),y:z.number(),zoom:z.number()}).optional(),title:z.string().optional(),expectedRevision:z.number().int().positive().optional()}),req.body);return s.saveCanvas(param(req,'id'),{...input,nodes:input.nodes as unknown as CanvasNode[]|undefined,edges:input.edges as unknown as CanvasEdge[]|undefined});}));app.post('/api/canvases/:id/nodes',asyncRoute((req)=>s.addCanvasNode(param(req,'id'),req.body)));app.delete('/api/canvases/:id/nodes/:nodeId',asyncRoute((req)=>s.deleteCanvasNode(param(req,'id'),param(req,'nodeId'))));app.post('/api/canvases/:id/edges',asyncRoute((req)=>s.addCanvasEdge(param(req,'id'),req.body)));app.delete('/api/canvases/:id/edges/:edgeId',asyncRoute((req)=>s.deleteCanvasEdge(param(req,'id'),param(req,'edgeId'))));

// ---------- Attachments ----------
app.get('/api/attachments',asyncRoute((req)=>listAttachments(queryWorkspace(req),req.query.pageId?String(req.query.pageId):undefined)));app.post('/api/attachments',express.raw({type:()=>true,limit:MAX_ATTACHMENT_BYTES}),asyncRoute((req,res)=>{const workspaceId=queryWorkspace(req);const pageId=req.query.pageId?String(req.query.pageId):null;const attachment=createAttachment(workspaceId,pageId,String(req.query.fileName||'attachment'),String(req.query.mimeType||req.headers['content-type']||'application/octet-stream'),Buffer.isBuffer(req.body)?req.body:Buffer.alloc(0));res.status(201);return attachment;}));app.get('/api/attachments/:id',asyncRoute((req,res)=>{const file=getAttachmentFile(param(req,'id'));res.setHeader('Content-Type',file.mimeType);res.setHeader('Content-Disposition',`${file.mimeType.startsWith('image/')||file.mimeType==='application/pdf'?'inline':'attachment'}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);res.setHeader('Cache-Control','private, max-age=31536000, immutable');res.send(file.data);}));app.delete('/api/attachments/:id',asyncRoute((req)=>{deleteAttachment(param(req,'id'));return {ok:true};}));

// ---------- Search / graph ----------
app.get('/api/search',asyncRoute((req)=>{const query=String(req.query.q||req.query.query||'');return {results:s.searchWorkspace(queryWorkspace(req),query,{type:req.query.type?String(req.query.type):undefined,tag:req.query.tag?String(req.query.tag):undefined,limit:req.query.limit?Number(req.query.limit):30}),suggestions:s.searchSuggestions(queryWorkspace(req),query)};}));app.get('/api/graph/positions',asyncRoute(()=>getSetting<Record<string,{x:number;y:number}>>('graph.positions',{})));app.put('/api/graph/positions',asyncRoute((req)=>{const positions=body(z.record(z.string().max(300),z.object({x:z.number(),y:z.number()})),req.body);setSetting('graph.positions',positions);return {ok:true};}));app.get('/api/graph',asyncRoute(async(req)=>{const workspaceId=queryWorkspace(req);const pages=s.listPages(workspaceId,true);const databases=s.listDatabases(workspaceId);const canvases=s.listCanvases(workspaceId);const {getWorkspaceGraph}=await import('./graphService');return getWorkspaceGraph(workspaceId,{pageId:req.query.pageId?String(req.query.pageId):undefined,depth:req.query.depth?Number(req.query.depth):0,type:req.query.type?String(req.query.type):undefined,tag:req.query.tag?String(req.query.tag):undefined,query:req.query.query?String(req.query.query):undefined,pages,databases,canvases});}));

// ---------- Backup, export, import, migration ----------
app.get('/api/backups/export',asyncRoute((req,res)=>{const workspaceIds=req.query.workspaceIds?String(req.query.workspaceIds).split(',').filter(Boolean):req.query.workspaceId?[String(req.query.workspaceId)]:null;const backup=createBackup(workspaceIds,{includeConversations:req.query.conversations!=='false',includeAttachments:req.query.attachments!=='false',includeRevisions:req.query.revisions!=='false'});res.setHeader('Content-Type','application/json');res.setHeader('Content-Disposition',`attachment; filename="mindora-backup-${new Date().toISOString().slice(0,10)}.json"`);res.send(JSON.stringify(backup,null,2));}));app.post('/api/backups/verify',asyncRoute((req)=>({valid:verifyBackup(req.body)})));app.post('/api/backups/restore',asyncRoute((req)=>restoreBackup(req.body)));app.get('/api/backups/markdown-vault/:workspaceId',asyncRoute((req,res)=>{const workspace=s.getWorkspace(param(req,'id'));const zip=exportMarkdownVault(param(req,'id'));res.setHeader('Content-Type','application/zip');res.setHeader('Content-Disposition',`attachment; filename="${workspace.name.replace(/[^a-z0-9]+/gi,'-')}-vault.zip"`);res.send(zip);}));app.post('/api/import/obsidian-zip',express.raw({type:()=>true,limit:'100mb'}),asyncRoute((req)=>{const workspaceId=queryWorkspace(req);return importObsidianZip(workspaceId,Buffer.isBuffer(req.body)?req.body:Buffer.alloc(0));}));app.post('/api/import/obsidian-files',asyncRoute((req)=>{const input=body(z.object({workspaceId:idSchema.optional(),files:z.array(z.object({path:z.string().max(1000),content:z.string().optional(),contentBase64:z.string().optional(),mimeType:z.string().optional()})).max(10_000)}),req.body);return importObsidianEntries(input.workspaceId||s.getActiveWorkspaceId(),input.files);}));app.post('/api/import/markdown',asyncRoute((req)=>{const input=body(z.object({workspaceId:idSchema.optional(),files:z.array(z.object({name:z.string(),content:z.string()})).max(1000)}),req.body);return importObsidianEntries(input.workspaceId||s.getActiveWorkspaceId(),input.files.map((f)=>({path:f.name.endsWith('.md')?f.name:`${f.name}.md`,content:f.content})));}));
app.post('/api/migration/legacy',asyncRoute((req)=>{const raw=req.body?.data&&req.body?.source==='mindora_v1_state'?req.body.data:req.body;const scrubbed=scrubLegacySecrets(raw);const report=migrateLegacyState(scrubbed);for(const workspace of s.listWorkspaces())s.rebuildWorkspace(workspace.id);migrateToObjectModel();return report;}));app.get('/api/migration/status',asyncRoute(()=>({legacyKey:'mindora_v1_state',backupKey:'mindora_v1_state_backup','migrated':s.listPages(s.getActiveWorkspaceId(),true).length>0})));app.post('/api/export/markdown',asyncRoute(()=>{const workspaceId=s.getActiveWorkspaceId();const pages=s.listPages(workspaceId);return {files:pages.map((page)=>({name:`${page.title.replace(/[^a-z0-9]+/gi,'-').toLowerCase()||'untitled'}.md`,content:page.content})),message:'Use /api/backups/markdown-vault/:workspaceId for a complete Markdown ZIP vault.'};}));

// ---------- AI ----------
app.get('/api/ai/settings',asyncRoute(()=>({settings:getAISettings(),keyConfigured:secretsStatus(),cloudProvider:getAISettings().cloud,localOnly:!getAISettings().cloud})));app.patch('/api/ai/settings',asyncRoute((req)=>{const input=body(z.object({provider:z.enum(['ollama','openai','anthropic','gemini','openrouter']).optional(),model:z.string().max(300).optional(),temperature:z.number().min(0).max(2).optional(),baseUrl:z.string().max(2048).optional(),apiKey:z.string().max(20_000).optional()}),req.body);return {settings:updateAISettings(input)};}));app.post('/api/ai/key',asyncRoute((req)=>{const input=body(z.object({provider:z.enum(['ollama','openai','anthropic','gemini','openrouter']),apiKey:z.string().max(20_000)}),req.body);setSessionKey(input.provider,input.apiKey);return {ok:true,configured:hasSessionKey(input.provider)};}));app.delete('/api/ai/key/:provider',asyncRoute((req)=>{const provider=param(req,'provider') as 'ollama'|'openai'|'anthropic'|'gemini'|'openrouter';clearSessionKey(provider);return {ok:true};}));app.get('/api/ai/models',asyncRoute(async(req)=>{const provider=(req.query.provider?String(req.query.provider):getAISettings().provider) as 'ollama'|'openai'|'anthropic'|'gemini'|'openrouter';return {models:await listProviderModels(provider)};}));app.post('/api/ai/test',asyncRoute((req)=>testProviderConnection(req.body?.provider||getAISettings().provider)));
app.get('/api/ai/conversations',asyncRoute((req)=>s.listConversations(queryWorkspace(req))));app.post('/api/ai/conversations',asyncRoute((req)=>{const input=body(z.object({workspaceId:idSchema.optional(),title:z.string().max(500).optional(),contextScope:z.record(z.string(),z.unknown()).optional()}),req.body);return createConversation(input.workspaceId||s.getActiveWorkspaceId(),input.title||'New conversation',{contextScope:input.contextScope});}));app.get('/api/ai/conversations/:id',asyncRoute((req)=>s.getConversation(param(req,'id'))));app.patch('/api/ai/conversations/:id',asyncRoute((req)=>{const input=body(z.object({title:z.string().min(1).max(500)}),req.body);return s.renameConversation(param(req,'id'),input.title);}));app.delete('/api/ai/conversations/:id',asyncRoute((req)=>{s.deleteConversation(param(req,'id'));return {ok:true};}));app.patch('/api/ai/messages/:id',asyncRoute((req)=>s.editMessage(param(req,'id'),body(z.object({content:z.string().max(500_000)}),req.body).content)));
const chatBody=z.object({content:z.string().min(1).max(500_000),contextScope:z.record(z.string(),z.unknown()).optional(),regenerate:z.boolean().optional()});app.post('/api/ai/conversations/:id/chat',asyncRoute((req)=>{const input=body(chatBody,req.body);const controller=new AbortController();return chatWithWorkspace(param(req,'id'),input.content,{contextScope:input.contextScope as {pageIds?:string[];databaseIds?:string[];tags?:string[];localOnly?:boolean},regenerate:input.regenerate,signal:controller.signal});}));app.post('/api/ai/conversations/:id/regenerate',asyncRoute(async(req)=>{const conversation=s.getConversation(param(req,'id'));const lastUser=[...conversation.messages].reverse().find((m)=>m.role==='user');if(!lastUser)throw new s.ValidationError('No user message to regenerate');return chatWithWorkspace(param(req,'id'),lastUser.content,{regenerate:true});}));
const cancellations=new Map<string,AbortController>();app.post('/api/ai/conversations/:id/chat/stream',asyncRoute(async(req,res)=>{const input=body(chatBody,req.body);const requestId=String(req.headers['x-request-id']||`request-${Date.now()}-${Math.random()}`);const controller=new AbortController();cancellations.set(requestId,controller);res.status(200);res.setHeader('Content-Type','text/event-stream; charset=utf-8');res.setHeader('Cache-Control','no-cache, no-transform');res.setHeader('Connection','keep-alive');res.setHeader('X-Accel-Buffering','no');res.flushHeaders();const send=(event:string,data:unknown)=>{if(!res.writableEnded)res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);};send('start',{requestId});req.on('close',()=>{/* response close is normal after completion; explicit cancel endpoint aborts */});try{const result=await chatWithWorkspace(param(req,'id'),input.content,{contextScope:input.contextScope as {pageIds?:string[];databaseIds?:string[];tags?:string[];localOnly?:boolean},regenerate:input.regenerate,signal:controller.signal,onToken:(token)=>send('token',{token})});send('citations',result.message.citations||[]);send('metadata',{provider:result.message.provider,model:result.message.model,retrievalMode:result.message.metadata?.retrievalMode,cloud:result.message.metadata?.cloud});send('done',{message:result.message});}catch(error){send('error',{message:error instanceof Error?error.message:'AI request failed'});}finally{cancellations.delete(requestId);res.end();}}));app.post('/api/ai/cancel/:requestId',asyncRoute((req)=>{const controller=cancellations.get(param(req,'requestId'));controller?.abort();cancellations.delete(param(req,'requestId'));return {ok:true,cancelled:Boolean(controller)};}));
app.post('/api/ai/inline',asyncRoute((req)=>{const input=body(z.object({action:z.string().max(100),selectedText:z.string().min(1).max(50_000),instruction:z.string().max(10_000).optional(),documentContext:z.string().max(20_000).optional(),language:z.string().max(100).optional()}),req.body);return runInlineAI(input.action as 'improve',input.selectedText,input);}));

registerObjectRoutes(app);

// ---------- Errors / production ----------
app.use((error:unknown,_req:Request,res:Response,_next:NextFunction)=>{void _next;const err=error as Error&{status?:number;name?:string};const status=err.name==='ConflictError'||err.name==='ConflictBackupError'?409:err.name==='NotFoundError'?404:err.name==='ValidationError'||err.name==='ValidationBackupError'||err.name==='ZodError'?422:err.name==='AIProviderError'||err.name==='AIUnavailableError'?503:err.status||500;if(status>=500)console.error('Request failed:',err.message);res.status(status).json({error:err.message||'Internal server error',code:err.name||'Error'});});
const distDir=path.resolve(process.cwd(),'dist');if(existsSync(distDir)){app.use(express.static(distDir));app.get(/^(?!\/api\/).*/,(_req,res)=>res.sendFile(path.join(distDir,'index.html')));}

export { app };

let httpServer: Server | undefined;
let shuttingDown = false;
export function gracefulShutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  const finish = () => { try { db.close(); } catch { /* already closed */ } process.exit(0); };
  const force = setTimeout(finish, 3000);
  force.unref?.();
  if (httpServer) {
    httpServer.close(() => { clearTimeout(force); finish(); });
    // Drop idle keep-alive sockets so close() can complete promptly.
    (httpServer as Server & { closeIdleConnections?: () => void }).closeIdleConnections?.();
  } else { clearTimeout(force); finish(); }
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const desktop = process.env.MINDORA_DESKTOP === '1';
  const requestedPort = process.env.PORT ? Number(process.env.PORT) : (desktop ? 0 : 3001);
  const host = desktop ? '127.0.0.1' : (process.env.HOST || '127.0.0.1');
  httpServer = app.listen(requestedPort, host, () => {
    s.ensureWorkspace();
    migrateToObjectModel();
    for (const workspace of s.listWorkspaces()) if (!s.searchIndexLooksComplete(workspace.id)) s.rebuildWorkspace(workspace.id);
    const address = httpServer?.address();
    const boundPort = address && typeof address === 'object' ? address.port : requestedPort;
    if (desktop) {
      // Startup handshake: exactly one structured line on stdout. All other
      // diagnostics go to stderr / the log file, never stdout.
      process.stdout.write(`${JSON.stringify({ type: 'ready', protocol: 1, host: '127.0.0.1', port: boundPort })}\n`);
    } else {
      console.log(`Mindora listening on http://${host}:${boundPort}`);
    }
  });
  process.on('SIGTERM', gracefulShutdown);
  process.on('SIGINT', gracefulShutdown);
  // No stdin-EOF shutdown: under the Tauri supervisor stdin is a null/pipe
  // handle whose EOF must not be mistaken for an exit request. The shell
  // uses POST /api/desktop/shutdown (then kill as fallback) instead.
}





