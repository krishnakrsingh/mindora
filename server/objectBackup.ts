import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { all, ATTACHMENTS_DIR, json, one, parseJson, run, setSetting, timestamp, transaction } from './db';
import { rebuildBodyLinks, rebuildObjectChunks, reindexObject } from './objectCore';

type Row = Record<string, unknown>;
const rowSchema = z.record(z.string(), z.unknown());
const backupSchema = z.object({
  format: z.literal('mindora-backup'), version: z.literal(3), schemaVersion: z.number().int().positive(), createdAt: z.number(),
  checksumSha256: z.string().regex(/^[a-f0-9]{64}$/i),
  data: z.object({
    metadata: rowSchema,
    workspaces: z.array(rowSchema), types: z.array(rowSchema), objects: z.array(rowSchema), properties: z.array(rowSchema),
    values: z.array(rowSchema), links: z.array(rowSchema), collections: z.array(rowSchema), views: z.array(rowSchema),
    items: z.array(rowSchema), edges: z.array(rowSchema), tags: z.array(rowSchema), objectTags: z.array(rowSchema),
    attachments: z.array(rowSchema), aliases: z.array(rowSchema), revisions: z.array(rowSchema),
    conversations: z.array(rowSchema), messages: z.array(rowSchema), aiUsage: z.array(rowSchema),
    settings: z.array(rowSchema), legacyMap: z.array(rowSchema),
  }),
});
export type ObjectBackup = z.infer<typeof backupSchema>;
export interface ObjectRestoreReport { ok: boolean; workspaceIds: string[]; remappedIds: number; counts: Record<string, number>; warnings: string[] }

const sha256 = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : value === undefined || value === null ? fallback : String(value));
const num = (value: unknown, fallback = 0): number => { const n = Number(value); return Number.isFinite(n) ? n : fallback; };
function rows(table: string, where: string, params: unknown[]): Row[] { return all<Row>(`SELECT * FROM ${table}${where ? ` WHERE ${where}` : ''}`, ...params); }
function ids(rowsIn: Row[]): string[] { return rowsIn.map((row) => str(row.id)); }
function placeholders(values: unknown[]): string { return values.map(() => '?').join(','); }

export function checksumObjectData(data: unknown): string { return sha256(JSON.stringify(data)); }

export function createObjectBackup(workspaceIds: string[] | null = null): ObjectBackup {
  const workspaces = workspaceIds === null ? rows('workspaces', '', []) : workspaceIds.length ? rows('workspaces', `id IN (${placeholders(workspaceIds)})`, workspaceIds) : [];
  const selectedWorkspaceIds = ids(workspaces);
  const w = selectedWorkspaceIds;
  const objects = w.length ? rows('objects', `workspace_id IN (${placeholders(w)})`, w) : [];
  const objectIds = ids(objects);
  const types = w.length ? rows('object_types', `workspace_id IN (${placeholders(w)})`, w) : [];
  const typeIds = ids(types);
  const properties = typeIds.length ? rows('object_properties', `type_id IN (${placeholders(typeIds)})`, typeIds) : [];
  const propertyIds = ids(properties);
  const values = objectIds.length ? rows('object_property_values', `object_id IN (${placeholders(objectIds)})`, objectIds) : [];
  const links = objectIds.length ? rows('object_links', `from_object_id IN (${placeholders(objectIds)})`, objectIds) : [];
  const collections = objectIds.length ? rows('object_collections', `object_id IN (${placeholders(objectIds)})`, objectIds) : [];
  const views = w.length ? rows('object_views', `workspace_id IN (${placeholders(w)})`, w) : [];
  const viewIds = ids(views);
  const items = viewIds.length ? rows('object_view_items', `view_id IN (${placeholders(viewIds)})`, viewIds) : [];
  const edges = viewIds.length ? rows('object_view_edges', `view_id IN (${placeholders(viewIds)})`, viewIds) : [];
  const tags = w.length ? rows('tags', `workspace_id IN (${placeholders(w)})`, w) : [];
  const objectTags = objectIds.length ? rows('object_tags', `object_id IN (${placeholders(objectIds)})`, objectIds) : [];
  const attachmentRows = w.length ? rows('attachments', `workspace_id IN (${placeholders(w)})`, w) : [];
  const attachments: Row[] = [];
  for (const row of attachmentRows) {
    const storageName = str(row.storage_name);
    const filePath = path.resolve(ATTACHMENTS_DIR, storageName);
    if (!filePath.startsWith(path.resolve(ATTACHMENTS_DIR) + path.sep) || !existsSync(filePath)) continue;
    const bytes = readFileSync(filePath);
    attachments.push({ ...row, storage_name: undefined, dataBase64: bytes.toString('base64'), checksumSha256: sha256(bytes) });
  }
  const aliases = objectIds.length ? rows('object_aliases', `object_id IN (${placeholders(objectIds)})`, objectIds) : [];
  const revisions = objectIds.length ? rows('object_revisions', `object_id IN (${placeholders(objectIds)})`, objectIds) : [];
  const conversations = w.length ? rows('conversations', `workspace_id IN (${placeholders(w)})`, w) : [];
  const conversationIds = ids(conversations);
  const messages = conversationIds.length ? rows('messages', `conversation_id IN (${placeholders(conversationIds)})`, conversationIds) : [];
  const aiUsage = w.length ? rows('ai_usage', `workspace_id IN (${placeholders(w)})`, w) : [];
  const settings = all<Row>('SELECT * FROM settings WHERE key NOT IN (?,?) ORDER BY key', 'activeWorkspaceId', 'graph.positions');
  const targetIds = new Set<string>([...w, ...objectIds, ...typeIds, ...propertyIds, ...viewIds, ...ids(items), ...ids(edges), ...ids(tags), ...ids(attachments), ...ids(conversations), ...ids(messages), ...ids(revisions)]);
  const legacyMap = all<Row>('SELECT * FROM legacy_id_map').filter((row) => targetIds.has(str(row.target_id)));
  const data: ObjectBackup['data'] = { metadata: { app: 'Mindora', sourceVersion: '2.0.0', workspaceCount: w.length, objectCount: objectIds.length, collectionCount: collections.length, viewCount: viewIds.length }, workspaces, types, objects, properties, values, links, collections, views, items, edges, tags, objectTags, attachments, aliases, revisions, conversations, messages, aiUsage, settings, legacyMap };
  return { format: 'mindora-backup', version: 3, schemaVersion: 2, createdAt: timestamp(), checksumSha256: checksumObjectData(data), data };
}

export function verifyObjectBackup(input: unknown): boolean {
  const parsed = backupSchema.safeParse(input);
  return parsed.success && parsed.data.checksumSha256 === checksumObjectData(parsed.data.data);
}

interface Maps { workspace: Map<string,string>; type: Map<string,string>; object: Map<string,string>; property: Map<string,string>; view: Map<string,string>; item: Map<string,string>; edge: Map<string,string>; attachment: Map<string,string>; tag: Map<string,string>; conversation: Map<string,string>; message: Map<string,string>; revision: Map<string,string> }
function newMaps(): Maps { return { workspace: new Map(), type: new Map(), object: new Map(), property: new Map(), view: new Map(), item: new Map(), edge: new Map(), attachment: new Map(), tag: new Map(), conversation: new Map(), message: new Map(), revision: new Map() }; }
type MapName = keyof Maps;
function existingIds(table: string): Set<string> { return new Set(all<{ id: string }>(`SELECT id FROM ${table}`).map((row) => row.id)); }
function reserve(maps: Maps, name: MapName, sourceId: unknown, prefix: string, existing: Set<string>, remapped: Set<string>): string {
  const key = str(sourceId, randomUUID());
  if (maps[name].has(key)) return maps[name].get(key)!;
  let target = !existing.has(key) ? key : `${prefix}-${randomUUID()}`;
  while (existing.has(target)) target = `${prefix}-${randomUUID()}`;
  maps[name].set(key, target); existing.add(target); if (target !== key) remapped.add(`${name}:${key}`);
  return target;
}

function remapPropertyConfig(configValue: unknown, maps: Maps): Row {
  const config = { ...(configValue && typeof configValue === 'object' ? configValue as Row : {}) };
  for (const key of ['inversePropertyId']) if (typeof config[key] === 'string') config[key] = maps.property.get(config[key] as string) || config[key];
  if (typeof config.targetTypeId === 'string') config.targetTypeId = maps.type.get(config.targetTypeId) || config.targetTypeId;
  if (config.rollupConfig && typeof config.rollupConfig === 'object') {
    const rollup = { ...(config.rollupConfig as Row) };
    for (const key of ['relationPropertyId', 'targetPropertyId']) if (typeof rollup[key] === 'string') rollup[key] = maps.property.get(rollup[key] as string) || rollup[key];
    config.rollupConfig = rollup;
  }
  return config;
}
function remapViewConfig(configValue: unknown, maps: Maps): Row {
  const config = { ...(configValue && typeof configValue === 'object' ? configValue as Row : {}) };
  const remapValue = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(remapValue);
    if (!value || typeof value !== 'object') return value;
    const output: Row = {};
    for (const [key, child] of Object.entries(value as Row)) {
      if (typeof child === 'string' && /property|groupby|date|sort|filter/i.test(key)) output[key] = maps.property.get(child) || maps.type.get(child) || child;
      else if (Array.isArray(child) && /property|visible|order/i.test(key)) output[key] = child.map((entry) => typeof entry === 'string' ? maps.property.get(entry) || entry : remapValue(entry));
      else if (key === 'columnWidths' && child && typeof child === 'object') output[key] = Object.fromEntries(Object.entries(child as Row).map(([id, width]) => [maps.property.get(id) || id, width]));
      else if (key === 'rollupConfig' && child && typeof child === 'object') output[key] = remapPropertyConfig({ rollupConfig: child }, maps).rollupConfig;
      else output[key] = remapValue(child);
    }
    return output;
  };
  return remapValue(config) as Row;
}
function remapSnapshot(snapshotValue: unknown, maps: Maps): Row {
  const snapshot = { ...(snapshotValue && typeof snapshotValue === 'object' ? snapshotValue as Row : {}) };
  if (Array.isArray(snapshot.values)) snapshot.values = (snapshot.values as Row[]).map((value) => ({ ...value, propertyId: maps.property.get(str(value.propertyId)) || value.propertyId }));
  if (Array.isArray(snapshot.relations)) snapshot.relations = (snapshot.relations as Row[]).map((relation) => ({ ...relation, property_id: maps.property.get(str(relation.property_id)) || relation.property_id, to_object_id: maps.object.get(str(relation.to_object_id)) || relation.to_object_id }));
  return snapshot;
}
function remapCitations(citationsValue: unknown, maps: Maps): unknown[] {
  return Array.isArray(citationsValue) ? citationsValue.map((entry) => {
    if (!entry || typeof entry !== 'object') return entry;
    const citation = { ...(entry as Row) };
    if (typeof citation.pageId === 'string') citation.pageId = maps.object.get(citation.pageId) || citation.pageId;
    return citation;
  }) : [];
}
function remapMetadata(metadataValue: unknown, maps: Maps): Row {
  const metadata = { ...(metadataValue && typeof metadataValue === 'object' ? metadataValue as Row : {}) };
  if (metadata.contextScope && typeof metadata.contextScope === 'object') {
    const scope = { ...(metadata.contextScope as Row) };
    if (Array.isArray(scope.pageIds)) scope.pageIds = scope.pageIds.map((id) => maps.object.get(str(id)) || str(id));
    metadata.contextScope = scope;
  }
  for (const key of ['pageId', 'objectId']) if (typeof metadata[key] === 'string') metadata[key] = maps.object.get(metadata[key] as string) || metadata[key];
  return metadata;
}

export function restoreObjectBackup(input: unknown): ObjectRestoreReport {
  const parsed = backupSchema.safeParse(input);
  if (!parsed.success) throw Object.assign(new Error(`Invalid v3 backup: ${parsed.error.issues.slice(0, 8).map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`), { name: 'ValidationBackupError' });
  const backup = parsed.data;
  if (backup.checksumSha256 !== checksumObjectData(backup.data)) throw Object.assign(new Error('SHA-256 checksum mismatch; backup is corrupted or tampered'), { name: 'ValidationBackupError' });
  const maps = newMaps();
  const remapped = new Set<string>();
  const existing = { workspace: existingIds('workspaces'), type: existingIds('object_types'), object: existingIds('objects'), property: existingIds('object_properties'), view: existingIds('object_views'), item: existingIds('object_view_items'), edge: existingIds('object_view_edges'), attachment: existingIds('attachments'), tag: existingIds('tags'), conversation: existingIds('conversations'), message: existingIds('messages'), revision: existingIds('object_revisions') };
  const data = backup.data;
  const counts: Record<string, number> = { workspaces: 0, objects: 0, types: 0, properties: 0, views: 0, items: 0, edges: 0, attachments: 0, links: 0, conversations: 0, messages: 0 };
  const warnings: string[] = [];
  for (const row of data.workspaces) reserve(maps, 'workspace', row.id, 'workspace', existing.workspace, remapped);
  for (const row of data.types) reserve(maps, 'type', row.id, 'type', existing.type, remapped);
  for (const row of data.objects) reserve(maps, 'object', row.id, 'object', existing.object, remapped);
  for (const row of data.properties) reserve(maps, 'property', row.id, 'prop', existing.property, remapped);
  for (const row of data.views) reserve(maps, 'view', row.id, 'view', existing.view, remapped);
  for (const row of data.items) reserve(maps, 'item', row.id, 'item', existing.item, remapped);
  for (const row of data.edges) reserve(maps, 'edge', row.id, 'edge', existing.edge, remapped);
  for (const row of data.attachments) reserve(maps, 'attachment', row.id, 'attachment', existing.attachment, remapped);
  for (const row of data.tags) reserve(maps, 'tag', row.id, 'tag', existing.tag, remapped);
  for (const row of data.conversations) reserve(maps, 'conversation', row.id, 'conversation', existing.conversation, remapped);
  for (const row of data.messages) reserve(maps, 'message', row.id, 'message', existing.message, remapped);
  for (const row of data.revisions) reserve(maps, 'revision', row.id, 'revision', existing.revision, remapped);

  const workspaceIds: string[] = [];
  transaction(() => {
    for (const row of data.workspaces) {
      const id = maps.workspace.get(str(row.id))!;
      run('INSERT INTO workspaces(id,name,description,icon,created_at,updated_at,revision) VALUES (?,?,?,?,?,?,?)', id, str(row.name, 'Restored workspace'), row.description ? str(row.description) : null, row.icon ? str(row.icon) : '🧠', num(row.created_at, timestamp()), num(row.updated_at, timestamp()), num(row.revision, 1));
      workspaceIds.push(id); counts.workspaces++;
    }
    // Attachments are restored before objects so cover/reference IDs already exist.
    for (const row of data.attachments) {
      const id = maps.attachment.get(str(row.id))!;
      const bytes = Buffer.from(str(row.dataBase64), 'base64');
      if (!bytes.length) { warnings.push(`Attachment ${str(row.id)} had no data`); continue; }
      const expected = str(row.checksumSha256);
      if (expected && sha256(bytes) !== expected) throw new Error(`Attachment checksum mismatch for ${str(row.file_name)}`);
      const ext = path.extname(str(row.file_name)).toLowerCase().replace(/[^.a-z0-9]/g, '');
      const storageName = `${randomUUID()}${ext}`;
      const target = path.resolve(ATTACHMENTS_DIR, storageName);
      if (!target.startsWith(path.resolve(ATTACHMENTS_DIR) + path.sep)) throw new Error('Unsafe attachment path');
      writeFileSync(target, bytes, { flag: 'wx' });
      const workspaceId = maps.workspace.get(str(row.workspace_id)) || workspaceIds[0];
      run('INSERT INTO attachments(id,workspace_id,page_id,object_id,file_name,mime_type,size,storage_name,checksum_sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', id, workspaceId, null, null, str(row.file_name, 'attachment'), str(row.mime_type, 'application/octet-stream'), num(row.size, bytes.length), storageName, sha256(bytes), num(row.created_at, timestamp()));
      counts.attachments++;
    }
    for (const row of data.types) {
      const id = maps.type.get(str(row.id))!;
      run('INSERT INTO object_types(id,workspace_id,name,icon,color,body_template_md,is_builtin,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)', id, maps.workspace.get(str(row.workspace_id)) || workspaceIds[0], str(row.name, 'Type'), row.icon ? str(row.icon) : null, row.color ? str(row.color) : null, row.body_template_md ? str(row.body_template_md) : null, num(row.is_builtin), num(row.created_at, timestamp()), num(row.updated_at, timestamp()));
      counts.types++;
    }
    for (const row of data.objects) {
      const id = maps.object.get(str(row.id))!;
      const cover = row.cover_attachment_id ? maps.attachment.get(str(row.cover_attachment_id)) || null : null;
      run('INSERT INTO objects(id,workspace_id,type_id,title,body_md,icon,cover_attachment_id,parent_id,created_at,updated_at,archived_at,revision,is_favorite,metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', id, maps.workspace.get(str(row.workspace_id)) || workspaceIds[0], maps.type.get(str(row.type_id)) || [...maps.type.values()][0], str(row.title, 'Untitled'), str(row.body_md), row.icon ? str(row.icon) : null, cover, null, num(row.created_at, timestamp()), num(row.updated_at, timestamp()), row.archived_at ? num(row.archived_at) : null, num(row.revision, 1), num(row.is_favorite), str(row.metadata_json, '{}'));
      counts.objects++;
    }
    for (const row of data.objects) { const id = maps.object.get(str(row.id))!; const parent = row.parent_id ? maps.object.get(str(row.parent_id)) : undefined; if (parent) run('UPDATE objects SET parent_id=? WHERE id=?', parent, id); }
    for (const row of data.collections) run('INSERT INTO object_collections(object_id,subject_type_id,created_at,updated_at) VALUES (?,?,?,?)', maps.object.get(str(row.object_id)), row.subject_type_id ? maps.type.get(str(row.subject_type_id)) || null : null, num(row.created_at, timestamp()), num(row.updated_at, timestamp()));
    for (const row of data.properties) {
      const id = maps.property.get(str(row.id))!;
      run('INSERT INTO object_properties(id,type_id,name,kind,config_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)', id, maps.type.get(str(row.type_id)) || [...maps.type.values()][0], str(row.name, 'Property'), str(row.kind, 'text'), json(remapPropertyConfig(parseJson(row.config_json, {}), maps)), num(row.sort_order), num(row.created_at, timestamp()), num(row.updated_at, timestamp()));
      counts.properties++;
    }
    for (const row of data.values) {
      const objectId = maps.object.get(str(row.object_id)); const propertyId = maps.property.get(str(row.property_id)); if (!objectId || !propertyId) continue;
      run('INSERT INTO object_property_values(object_id,property_id,value_json,value_text,value_number,value_date,value_bool,updated_at) VALUES (?,?,?,?,?,?,?,?)', objectId, propertyId, str(row.value_json, 'null'), row.value_text === null || row.value_text === undefined ? null : str(row.value_text), row.value_number === null || row.value_number === undefined ? null : num(row.value_number), row.value_date === null || row.value_date === undefined ? null : str(row.value_date), row.value_bool === null || row.value_bool === undefined ? null : num(row.value_bool), num(row.updated_at, timestamp()));
    }
    for (const row of data.views) {
      const id = maps.view.get(str(row.id))!;
      run('INSERT INTO object_views(id,workspace_id,host_object_id,name,kind,subject_type_id,query_json,config_json,position,revision,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', id, maps.workspace.get(str(row.workspace_id)) || workspaceIds[0], row.host_object_id ? maps.object.get(str(row.host_object_id)) || null : null, str(row.name, 'View'), str(row.kind, 'table'), row.subject_type_id ? maps.type.get(str(row.subject_type_id)) || null : null, json(remapViewConfig(parseJson(row.query_json, {}), maps)), json(remapViewConfig(parseJson(row.config_json, {}), maps)), num(row.position), num(row.revision, 1), num(row.created_at, timestamp()), num(row.updated_at, timestamp()));
      counts.views++;
    }
    for (const row of data.items) {
      const id = maps.item.get(str(row.id))!; const viewId = maps.view.get(str(row.view_id)); if (!viewId) continue;
      const objectId = row.object_id ? maps.object.get(str(row.object_id)) || null : null; const attachmentId = row.attachment_id ? maps.attachment.get(str(row.attachment_id)) || null : null;
      const style = { ...(parseJson<Row>(row.style_json, {})) };
      if (typeof style.parentId === 'string') style.parentId = maps.item.get(style.parentId) || style.parentId;
      run('INSERT INTO object_view_items(id,view_id,kind,object_id,attachment_id,title,content,x,y,width,height,style_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', id, viewId, str(row.kind, 'object'), objectId, attachmentId, row.title ? str(row.title) : null, row.content ? str(row.content) : null, row.x === null ? null : num(row.x), row.y === null ? null : num(row.y), row.width === null ? null : num(row.width), row.height === null ? null : num(row.height), json(style), num(row.sort_order), num(row.created_at, timestamp()), num(row.updated_at, timestamp()));
      counts.items++;
    }
    for (const row of data.edges) {
      const id = maps.edge.get(str(row.id))!; const viewId = maps.view.get(str(row.view_id)); const from = maps.item.get(str(row.from_item_id)); const to = maps.item.get(str(row.to_item_id));
      if (!viewId || !from || !to) { warnings.push(`Skipped view edge ${str(row.id)} with a missing endpoint`); continue; }
      run('INSERT INTO object_view_edges(id,view_id,from_item_id,to_item_id,label,style_json,created_at) VALUES (?,?,?,?,?,?,?)', id, viewId, from, to, row.label ? str(row.label) : null, json(parseJson(row.style_json, {})), num(row.created_at, timestamp()));
      counts.edges++;
    }
    for (const row of data.links) {
      const from = maps.object.get(str(row.from_object_id)); if (!from) continue;
      const to = row.to_object_id ? maps.object.get(str(row.to_object_id)) || null : null;
      const property = row.property_id ? maps.property.get(str(row.property_id)) || null : null;
      if (row.to_object_id && !to) warnings.push(`Link ${str(row.id)} target was not restored`);
      if (row.property_id && !property) warnings.push(`Link ${str(row.id)} property was not restored`);
      run('INSERT INTO object_links(id,from_object_id,to_object_id,property_id,kind,raw_target,target_heading,alias,source_start,source_end,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', randomUUID(), from, to, property, str(row.kind, 'reference'), row.raw_target ? str(row.raw_target) : null, row.target_heading ? str(row.target_heading) : null, row.alias ? str(row.alias) : null, row.source_start === null || row.source_start === undefined ? null : num(row.source_start), row.source_end === null || row.source_end === undefined ? null : num(row.source_end), num(row.created_at, timestamp()));
      counts.links++;
    }
    for (const row of data.tags) run('INSERT OR IGNORE INTO tags(id,workspace_id,name,normalized,created_at) VALUES (?,?,?,?,?)', maps.tag.get(str(row.id))!, maps.workspace.get(str(row.workspace_id)) || workspaceIds[0], str(row.name, 'tag'), str(row.normalized, str(row.name, 'tag').toLowerCase()), num(row.created_at, timestamp()));
    for (const row of data.objectTags) { const objectId = maps.object.get(str(row.object_id)); const tagId = maps.tag.get(str(row.tag_id)); if (objectId && tagId) run('INSERT OR IGNORE INTO object_tags(object_id,tag_id,source,created_at) VALUES (?,?,?,?)', objectId, tagId, str(row.source, 'manual'), num(row.created_at, timestamp())); }
    for (const row of data.aliases) { const objectId = maps.object.get(str(row.object_id)); if (objectId) run('INSERT OR IGNORE INTO object_aliases(object_id,alias,normalized,source,created_at) VALUES (?,?,?,?,?)', objectId, str(row.alias), str(row.normalized, str(row.alias).toLowerCase()), str(row.source, 'title'), num(row.created_at, timestamp())); }
    for (const row of data.revisions) {
      const id = maps.revision.get(str(row.id))!; const objectId = maps.object.get(str(row.object_id)); if (!objectId) continue;
      run('INSERT OR IGNORE INTO object_revisions(id,object_id,revision_number,snapshot_json,label,created_at) VALUES (?,?,?,?,?,?)', id, objectId, num(row.revision_number, 1), json(remapSnapshot(parseJson(row.snapshot_json, {}), maps)), row.label ? str(row.label) : null, num(row.created_at, timestamp()));
    }
    for (const row of data.conversations) { const id = maps.conversation.get(str(row.id))!; run('INSERT INTO conversations(id,workspace_id,title,provider,model,context_scope_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)', id, maps.workspace.get(str(row.workspace_id)) || workspaceIds[0], str(row.title, 'Conversation'), row.provider ? str(row.provider) : null, row.model ? str(row.model) : null, json(remapMetadata({ contextScope: parseJson(row.context_scope_json, {}) }, maps).contextScope), num(row.created_at, timestamp()), num(row.updated_at, timestamp())); counts.conversations++; }
    for (const row of data.messages) { const id = maps.message.get(str(row.id))!; const conversationId = maps.conversation.get(str(row.conversation_id)); if (!conversationId) continue; run('INSERT INTO messages(id,conversation_id,role,content,citations_json,metadata_json,provider,model,token_usage_json,created_at,edited_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', id, conversationId, str(row.role, 'user'), str(row.content), json(remapCitations(parseJson(row.citations_json, []), maps)), json(remapMetadata(parseJson(row.metadata_json, {}), maps)), row.provider ? str(row.provider) : null, row.model ? str(row.model) : null, str(row.token_usage_json, '{}'), num(row.created_at, timestamp()), row.edited_at ? num(row.edited_at) : null); counts.messages++; }
    for (const row of data.aiUsage) { const workspaceId = maps.workspace.get(str(row.workspace_id)) || workspaceIds[0]; const conversationId = row.conversation_id ? maps.conversation.get(str(row.conversation_id)) || null : null; run('INSERT OR IGNORE INTO ai_usage(id,workspace_id,conversation_id,provider,model,input_tokens,output_tokens,total_tokens,created_at) VALUES (?,?,?,?,?,?,?,?,?)', str(row.id, randomUUID()), workspaceId, conversationId, str(row.provider, 'local'), str(row.model, 'unknown'), row.input_tokens === null ? null : num(row.input_tokens), row.output_tokens === null ? null : num(row.output_tokens), row.total_tokens === null ? null : num(row.total_tokens), num(row.created_at, timestamp())); }
    for (const row of data.legacyMap) { const target = maps.object.get(str(row.target_id)) || maps.view.get(str(row.target_id)) || maps.property.get(str(row.target_id)) || maps.attachment.get(str(row.target_id)) || maps.tag.get(str(row.target_id)) || maps.conversation.get(str(row.target_id)) || maps.message.get(str(row.target_id)) || maps.revision.get(str(row.target_id)) || str(row.target_id); run('INSERT OR IGNORE INTO legacy_id_map(legacy_kind,legacy_id,target_kind,target_id,status,note,legacy_meta_json,created_at) VALUES (?,?,?,?,?,?,?,?)', str(row.legacy_kind), str(row.legacy_id), str(row.target_kind), target, str(row.status, 'preserved'), row.note ? str(row.note) : null, row.legacy_meta_json ? str(row.legacy_meta_json) : null, num(row.created_at, timestamp())); }
    for (const row of data.settings) run('INSERT OR IGNORE INTO settings(key,value_json,updated_at) VALUES (?,?,?)', str(row.key), str(row.value_json, '{}'), num(row.updated_at, timestamp()));
    // Attachment ownership is updated after object IDs exist.
    for (const row of data.attachments) { const id = maps.attachment.get(str(row.id))!; const objectId = row.object_id ? maps.object.get(str(row.object_id)) || null : null; if (objectId) run('UPDATE attachments SET object_id=? WHERE id=?', objectId, id); }
    for (const object of all<{ id: string }>('SELECT id FROM objects WHERE workspace_id IN (' + workspaceIds.map(() => '?').join(',') + ')', ...workspaceIds)) {
      rebuildBodyLinks(object.id); rebuildObjectChunks(object.id); reindexObject(object.id);
    }
    if (workspaceIds[0]) setSetting('activeWorkspaceId', workspaceIds[0]);
  });
  return { ok: true, workspaceIds, remappedIds: remapped.size, counts, warnings };
}

export function readObjectBackupFile(fileName: string): unknown { return JSON.parse(readFileSync(fileName, 'utf8')); }
export function objectBackupName(): string { return `mindora-v3-backup-${new Date().toISOString().slice(0, 10)}.json`; }
void one;
