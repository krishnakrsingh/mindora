import AdmZip from 'adm-zip';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { all, ATTACHMENTS_DIR } from './db';
import { createAttachment } from './attachments';
import { createObject, manualTags, objectFromRow, ObjectRow, rebuildBodyLinks, syncObjectTags, updateObject } from './objectCore';
import { getWorkspace } from './services';
import { listTypes } from './viewService';
import { stripFrontmatter } from '../src/shared/markdownLinks';

export interface ObjectImportEntry { path: string; content?: string; dataBase64?: string; mimeType?: string }
export interface ObjectImportReport { createdObjects: number; updatedObjects: number; createdAttachments: number; createdFolders: number; skippedFiles: string[]; errors: { path: string; message: string }[]; warnings: string[] }
const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : value === undefined || value === null ? fallback : String(value));

function safeSegment(value: string): string { return value.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').replace(/\.\./g, '_').trim() || 'Untitled'; }
function safeRelativePath(value: string): string {
  const normalized = value.replace(/\\/g, '/').replace(/\0/g, '');
  if (!normalized || normalized.startsWith('/') || normalized.includes('://') || /^[a-zA-Z]:/.test(normalized)) throw new Error('Unsafe vault path');
  const parts = normalized.split('/').filter((part) => part && part !== '.');
  if (parts.some((part) => part === '..')) throw new Error('Path traversal in vault entry');
  return parts.join('/');
}
function uniquePath(used: Set<string>, desired: string): string {
  let candidate = desired; let index = 2;
  while (used.has(candidate.toLowerCase())) { const ext = path.posix.extname(desired); candidate = desired.slice(0, desired.length - ext.length) + `-${index++}` + ext; }
  used.add(candidate.toLowerCase()); return candidate;
}

export function exportObjectMarkdownVault(workspaceId: string): Buffer {
  const workspace = getWorkspace(workspaceId);
  const objects = all<ObjectRow>(`SELECT o.*,t.name type_name,t.icon type_icon FROM objects o JOIN object_types t ON t.id=o.type_id WHERE o.workspace_id=? ORDER BY o.created_at,o.id`, workspaceId).map(objectFromRow);
  const byId = new Map(objects.map((object) => [object.id, object]));
  const attachmentRows = all<{ id: string; file_name: string; mime_type: string; storage_name: string }>('SELECT id,file_name,mime_type,storage_name FROM attachments WHERE workspace_id=?', workspaceId);
  const attachmentNameById = new Map<string, string>();
  const usedAttachmentNames = new Set<string>();
  for (const row of attachmentRows) attachmentNameById.set(row.id, uniquePath(usedAttachmentNames, `attachments/${safeSegment(row.file_name)}`));
  const zip = new AdmZip();
  const usedPaths = new Set<string>();
  const objectPath = (object: typeof objects[number]): string => {
    const segments: string[] = []; let cursor: typeof objects[number] | undefined = object; const seen = new Set<string>(); let depth = 0;
    while (cursor && !seen.has(cursor.id) && depth++ < 100) { seen.add(cursor.id); segments.unshift(safeSegment(cursor.title || 'Untitled')); cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined; }
    if (object.archivedAt) segments.unshift('_archive');
    return uniquePath(usedPaths, `${segments.join('/')}.md`);
  };
  const manifestObjects = [];
  for (const object of objects) {
    let body = object.bodyMd;
    body = body.replace(/(?:!)?\[\[([^\]]+\.(?:png|jpe?g|gif|webp|avif|bmp|pdf|txt|csv|json|mp3|wav|ogg|mp4|webm))\]\]/gi, (match, name: string) => {
      const attachment = attachmentRows.find((row) => row.file_name.toLowerCase() === name.toLowerCase());
      if (!attachment) return match;
      const target = attachmentNameById.get(attachment.id)!;
      return match.startsWith('!') ? `![${name}](${target})` : `[${name}](${target})`;
    });
    for (const [id, attachmentPath] of attachmentNameById) {
      body = body.replaceAll(`/api/v2/attachments/${id}`, attachmentPath).replaceAll(`/api/attachments/${id}`, attachmentPath);
    }
    const tags = (object.tags || []).map((tag) => JSON.stringify(tag)).join(', ');
    const frontmatter = [`title: ${JSON.stringify(object.title)}`, `mindora_id: ${object.id}`, `mindora_type: ${JSON.stringify(object.typeName || 'Page')}`, `created: ${new Date(object.createdAt).toISOString()}`, `updated: ${new Date(object.updatedAt).toISOString()}`, `archived: ${Boolean(object.archivedAt)}`, `tags: [${tags}]`, `parent_id: ${object.parentId ? JSON.stringify(object.parentId) : 'null'}`].join('\n');
    zip.addFile(objectPath(object), Buffer.from(`---\n${frontmatter}\n---\n\n${body}`, 'utf8'));
    manifestObjects.push({ id: object.id, title: object.title, typeId: object.typeId, typeName: object.typeName, parentId: object.parentId, archivedAt: object.archivedAt, tags: object.tags, properties: object.properties });
  }
  for (const row of attachmentRows) {
    try { zip.addFile(attachmentNameById.get(row.id)!, readFileSync(path.resolve(ATTACHMENTS_DIR, row.storage_name))); }
    catch (error) { zip.addFile(`attachments/ERRORS/${safeSegment(row.file_name)}.txt`, Buffer.from(error instanceof Error ? error.message : String(error))); }
  }
  zip.addFile('mindora-manifest.json', Buffer.from(JSON.stringify({ format: 'mindora-markdown-vault', version: 2, workspaceId, workspaceName: workspace.name, exportedAt: new Date().toISOString(), objects: manifestObjects, attachments: attachmentRows.map((row) => ({ id: row.id, fileName: row.file_name, path: attachmentNameById.get(row.id) })) }, null, 2)));
  return zip.toBuffer();
}

export function importObjectVaultEntries(workspaceId: string, inputEntries: ObjectImportEntry[]): ObjectImportReport {
  const report: ObjectImportReport = { createdObjects: 0, updatedObjects: 0, createdAttachments: 0, createdFolders: 0, skippedFiles: [], errors: [], warnings: [] };
  const entries = inputEntries.map((entry) => ({ ...entry, path: safeRelativePath(entry.path) }));
  const types = listTypes(workspaceId);
  const typeByName = new Map(types.map((type) => [type.name.toLowerCase(), type]));
  const pageType = typeByName.get('page') || types[0];
  if (!pageType) throw new Error('No Page type exists');
  const folderIds = new Map<string, string>();
  const attachmentByName = new Map<string, string>();
  const manifestEntry = entries.find((entry) => entry.path.toLowerCase() === 'mindora-manifest.json' && entry.content);
  const manifest = manifestEntry ? JSON.parse(manifestEntry.content!) as { objects?: { id: string; title: string; typeName?: string; parentId?: string | null; tags?: string[]; properties?: Record<string, unknown> }[] } : null;
  const manifestById = new Map((manifest?.objects || []).map((object) => [object.id, object]));
  function ensureFolder(folder: string): string | null {
    if (!folder) return null;
    if (folderIds.has(folder)) return folderIds.get(folder)!;
    const parent = ensureFolder(folder.split('/').slice(0, -1).join('/'));
    const title = folder.split('/').pop() || 'Folder';
    const existing = all<{ id: string }>('SELECT id FROM objects WHERE workspace_id=? AND lower(title)=lower(?) AND archived_at IS NULL LIMIT 1', workspaceId, title)[0];
    if (existing) { folderIds.set(folder, existing.id); return existing.id; }
    const created = createObject({ workspaceId, typeId: pageType.id, title, bodyMd: `# ${title}\n`, parentId: parent, icon: '📁' });
    folderIds.set(folder, created.id); report.createdFolders++; return created.id;
  }
  const binaryEntries = entries.filter((entry) => !/\.(md|markdown)$/i.test(entry.path));
  for (const entry of binaryEntries) {
    try {
      if (entry.dataBase64 === undefined && entry.content === undefined) throw new Error('Attachment content missing');
      const data = entry.dataBase64 !== undefined ? Buffer.from(entry.dataBase64, 'base64') : Buffer.from(entry.content || '', 'base64');
      if (!data.length) throw new Error('Attachment is empty');
      const attachment = createAttachment(workspaceId, null, path.posix.basename(entry.path), entry.mimeType, data, null);
      attachmentByName.set(entry.path.toLowerCase(), attachment.id); attachmentByName.set(path.posix.basename(entry.path).toLowerCase(), attachment.id);
      report.createdAttachments++;
    } catch (error) { report.errors.push({ path: entry.path, message: error instanceof Error ? error.message : String(error) }); }
  }
  const markdownEntries = entries.filter((entry) => /\.(md|markdown)$/i.test(entry.path));
  for (const entry of markdownEntries) {
    try {
      const raw = entry.content !== undefined ? entry.content : entry.dataBase64 ? Buffer.from(entry.dataBase64, 'base64').toString('utf8') : '';
      const split = stripFrontmatter(raw);
      const frontmatter = split.data;
      const manifestObject = typeof frontmatter.mindora_id === 'string' ? manifestById.get(frontmatter.mindora_id) : undefined;
      const title = manifestObject?.title || (typeof frontmatter.title === 'string' ? frontmatter.title : '') || path.posix.basename(entry.path, path.posix.extname(entry.path));
      const type = manifestObject?.typeName ? typeByName.get(manifestObject.typeName.toLowerCase()) || pageType : frontmatter.mindora_type ? typeByName.get(str(frontmatter.mindora_type).toLowerCase()) || pageType : pageType;
      const folder = path.posix.dirname(entry.path);
      const parentId = manifestObject?.parentId ? manifestObject.parentId : folder === '.' ? null : ensureFolder(folder);
      let body = split.body.replace(/(!?)\[\[([^\]]+)\]\]/g, (match, bang: string, name: string) => {
        const attachmentId = attachmentByName.get(name.trim().toLowerCase());
        if (!attachmentId) return match;
        return bang ? `![${name}](/api/v2/attachments/${attachmentId})` : `[${name}](/api/v2/attachments/${attachmentId})`;
      });
      const tags = [...new Set([...(Array.isArray(frontmatter.tags) ? frontmatter.tags : typeof frontmatter.tags === 'string' ? frontmatter.tags.split(',').map((tag) => tag.trim()).filter(Boolean) : []), ...(manifestObject?.tags || [])].map((tag) => tag.replace(/^#/, '').toLowerCase()))];
      const typePropertyKinds = new Map(all<{ id: string; kind: string }>('SELECT id,kind FROM object_properties WHERE type_id=?', type.id).map((property) => [property.id, property.kind]));
      const writableProperties = Object.fromEntries(Object.entries(manifestObject?.properties || {}).filter(([key]) => { const kind = typePropertyKinds.get(key); return kind !== undefined && kind !== 'formula' && kind !== 'rollup'; }));
      const requestedId = typeof frontmatter.mindora_id === 'string' ? frontmatter.mindora_id : manifestObject?.id;
      let existing = requestedId ? all<{ id: string; workspace_id: string }>('SELECT id,workspace_id FROM objects WHERE id=?', requestedId)[0] : undefined;
      if (existing && existing.workspace_id !== workspaceId) existing = undefined;
      if (existing) {
        updateObject(existing.id, { title, bodyMd: body, parentId, tags, properties: writableProperties }, undefined, 'Vault import');
        report.updatedObjects++;
      } else {
        createObject({ workspaceId, typeId: type.id, title, bodyMd: body, parentId, tags, properties: writableProperties, id: requestedId });
        report.createdObjects++;
      }
    } catch (error) { report.errors.push({ path: entry.path, message: error instanceof Error ? error.message : String(error) }); }
  }
  for (const object of all<{ id: string }>('SELECT id FROM objects WHERE workspace_id=?', workspaceId)) { rebuildBodyLinks(object.id); syncObjectTags(object.id, manualTags(object.id), true); }
  return report;
}

export function importObjectVaultZip(workspaceId: string, zipData: Buffer): ObjectImportReport {
  const zip = new AdmZip(zipData);
  const entries: ObjectImportEntry[] = [];
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    const source = safeRelativePath(entry.entryName);
    const data = entry.getData();
    if (/\.(md|markdown|txt)$/i.test(source)) entries.push({ path: source, content: data.toString('utf8') });
    else entries.push({ path: source, dataBase64: data.toString('base64') });
  }
  return importObjectVaultEntries(workspaceId, entries);
}


