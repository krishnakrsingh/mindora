import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, unlinkSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import type { Attachment } from '../src/shared/types';
import { ATTACHMENTS_DIR, all, newId, one, run, timestamp } from './db';
import { NotFoundError, ValidationError, getPage } from './services';

export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'image/png','image/jpeg','image/gif','image/webp','image/avif','image/bmp',
  'application/pdf','text/plain','text/markdown','text/csv','application/json',
  'audio/mpeg','audio/wav','audio/ogg','video/mp4','video/webm',
]);
const SAFE_EXTENSIONS = new Set(['png','jpg','jpeg','gif','webp','avif','bmp','pdf','txt','md','markdown','csv','json','mp3','wav','ogg','mp4','webm']);

interface AttachmentRow { id:string;workspace_id:string;page_id:string|null;file_name:string;mime_type:string;size:number;storage_name:string;checksum_sha256:string;created_at:number }

export function sanitizeFileName(value:string):string { const base=path.basename(value.replace(/\0/g,'')).replace(/[<>:"/\\|?*\x00-\x1F]/g,'_').trim(); return (base || 'attachment').slice(0,240); }
export function safeMimeType(value:string|undefined,fileName:string):string { const mime=(value||'').toLowerCase().split(';')[0].trim();if(ALLOWED_MIME_TYPES.has(mime))return mime;const ext=(fileName.split('.').pop()||'').toLowerCase();const inferred:Record<string,string>={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',avif:'image/avif',bmp:'image/bmp',pdf:'application/pdf',txt:'text/plain',md:'text/markdown',markdown:'text/markdown',csv:'text/csv',json:'application/json',mp3:'audio/mpeg',wav:'audio/wav',ogg:'audio/ogg',mp4:'video/mp4',webm:'video/webm'};if(inferred[ext]&&(!mime||mime==='application/octet-stream'))return inferred[ext];throw new ValidationError(`Unsupported attachment type${mime?`: ${mime}`:''}`); }

function attachmentFromRow(row:AttachmentRow):Attachment { return {id:row.id,workspaceId:row.workspace_id,pageId:row.page_id,fileName:row.file_name,mimeType:row.mime_type,size:row.size,createdAt:row.created_at,url:`/api/attachments/${row.id}`}; }
function safeStoragePath(storageName:string):string { if(path.basename(storageName)!==storageName||storageName.includes('..'))throw new ValidationError('Unsafe attachment storage name');const root=path.resolve(ATTACHMENTS_DIR);const target=path.resolve(root,storageName);if(!target.startsWith(root+path.sep))throw new ValidationError('Attachment path escapes storage directory');return target; }

export function createAttachment(workspaceId:string,pageId:string|null|undefined,fileName:string,mimeType:string|undefined,data:Buffer,objectId?:string|null):Attachment {
  if(data.length===0)throw new ValidationError('Attachment is empty');if(data.length>MAX_ATTACHMENT_BYTES)throw new ValidationError('Attachment exceeds 50 MB limit');const cleanName=sanitizeFileName(fileName);const ext=(cleanName.split('.').pop()||'').toLowerCase();if(ext && !SAFE_EXTENSIONS.has(ext))throw new ValidationError('Attachment file extension is not allowed');const normalizedMime=safeMimeType(mimeType,cleanName);if(pageId){const page=getPage(pageId);if(page.workspaceId!==workspaceId)throw new ValidationError('Attachment page belongs to another workspace');}if(objectId){const object=one<{workspace_id:string}>('SELECT workspace_id FROM objects WHERE id=?',objectId);if(!object||object.workspace_id!==workspaceId)throw new ValidationError('Attachment object belongs to another workspace');}const id=newId('attachment');const randomExt=ext && SAFE_EXTENSIONS.has(ext)?`.${ext}`:'';const storageName=`${randomUUID()}${randomExt}`;const target=safeStoragePath(storageName);writeFileSync(target,data,{flag:'wx'});try{run('INSERT INTO attachments(id,workspace_id,page_id,object_id,file_name,mime_type,size,storage_name,checksum_sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',id,workspaceId,pageId??null,objectId??null,cleanName,normalizedMime,data.length,storageName,createHash('sha256').update(data).digest('hex'),timestamp());}catch(error){try{unlinkSync(target);}catch{/* noop */}throw error;}return attachmentFromRow(one<AttachmentRow>('SELECT * FROM attachments WHERE id=?',id)!);
}

export function getAttachment(id:string):Attachment { const row=one<AttachmentRow>('SELECT * FROM attachments WHERE id=?',id);if(!row)throw new NotFoundError('Attachment not found');return attachmentFromRow(row); }
export function getAttachmentFile(id:string):{attachment:Attachment;data:Buffer;mimeType:string;fileName:string} { const row=one<AttachmentRow>('SELECT * FROM attachments WHERE id=?',id);if(!row)throw new NotFoundError('Attachment not found');const target=safeStoragePath(row.storage_name);if(!existsSync(target))throw new NotFoundError('Attachment file is missing');return {attachment:attachmentFromRow(row),data:readFileSync(target),mimeType:row.mime_type,fileName:row.file_name}; }
export function listAttachments(workspaceId:string,pageId?:string,objectId?:string):Attachment[] { const rows=objectId?all<AttachmentRow>('SELECT * FROM attachments WHERE workspace_id=? AND object_id=? ORDER BY created_at DESC',workspaceId,objectId):pageId?all<AttachmentRow>('SELECT * FROM attachments WHERE workspace_id=? AND page_id=? ORDER BY created_at DESC',workspaceId,pageId):all<AttachmentRow>('SELECT * FROM attachments WHERE workspace_id=? ORDER BY created_at DESC',workspaceId);return rows.map(attachmentFromRow); }
export function listWorkspaceAttachments(workspaceId:string):Attachment[] { return listAttachments(workspaceId); }
export function deleteAttachment(id:string):void { const row=one<AttachmentRow>('SELECT * FROM attachments WHERE id=?',id);if(!row)throw new NotFoundError('Attachment not found');run('DELETE FROM attachments WHERE id=?',id);try{unlinkSync(safeStoragePath(row.storage_name));}catch{/* DB is canonical; orphaned file cleanup can retry */} }
export function listAttachmentStorageNames(workspaceId:string):string[] { return all<{storage_name:string}>('SELECT storage_name FROM attachments WHERE workspace_id=?',workspaceId).map((row)=>row.storage_name); }
export function removeStoredAttachmentFiles(storageNames:string[]):void { for(const name of storageNames){try{unlinkSync(safeStoragePath(name));}catch{/* file may already be absent */}} }
export function readAttachmentStorageName(row:AttachmentRow):Buffer { return readFileSync(safeStoragePath(row.storage_name)); }

