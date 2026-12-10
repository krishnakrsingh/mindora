import { createHash } from 'node:crypto';
import type {
  ObjectEntity, LinkRecord, ObjectGraphData, ObjectGraphLink, ObjectGraphNode, ObjectRevision, ObjectTreeNode,
} from '../src/shared/objectTypes';
import type { DatabaseProperty, DatabaseRecord } from '../src/shared/types';
import { chunkMarkdown } from '../src/shared/chunking';
import { evaluateFormulaExpression } from '../src/shared/formula';
import {
  extractHashtags, normalizeTag, normalizeTitle, renameWikilinks, scanWikilinks, splitWikilink,
} from '../src/shared/markdownLinks';
import { all, json, newId, one, parseJson, run, timestamp, transaction } from './db';
import { ConflictError, NotFoundError, ValidationError } from './services';

export interface ObjectRow {
  id: string; workspace_id: string; type_id: string; title: string; body_md: string; icon: string | null;
  cover_attachment_id: string | null; parent_id: string | null; created_at: number; updated_at: number;
  archived_at: number | null; revision: number; is_favorite: number; metadata_json: string; type_name?: string; type_icon?: string | null;
}
export interface PropertyRow {
  id: string; type_id: string; name: string; kind: string; config_json: string; sort_order: number;
  created_at: number; updated_at: number;
}
interface ValueRow { object_id: string; property_id: string; value_json: string; updated_at: number }

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
const placeholders = (values: unknown[]): string => values.map(() => '?').join(',');
const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : value === undefined || value === null ? fallback : String(value));
const num = (value: unknown, fallback = 0): number => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : fallback; };
const bool = (value: unknown): boolean => value === true || value === 1 || value === '1';

function assertWorkspace(workspaceId: string): void {
  if (!one('SELECT id FROM workspaces WHERE id=?', workspaceId)) throw new NotFoundError('Workspace not found');
}
function assertObject(id: string): ObjectRow {
  const row = one<ObjectRow>('SELECT * FROM objects WHERE id=?', id);
  if (!row) throw new NotFoundError('Object not found');
  return row;
}
function propertyRows(typeId: string): PropertyRow[] {
  return all<PropertyRow>('SELECT * FROM object_properties WHERE type_id=? ORDER BY sort_order,created_at', typeId);
}
function tagNames(objectId: string): string[] {
  return all<{ name: string }>('SELECT t.name FROM tags t JOIN object_tags ot ON ot.tag_id=t.id WHERE ot.object_id=? ORDER BY t.normalized', objectId).map((row) => row.name);
}
function rawValues(objectId: string): ValueRow[] {
  return all<ValueRow>('SELECT * FROM object_property_values WHERE object_id=?', objectId);
}
function relationTargets(objectId: string, propertyId?: string): string[] {
  const rows = propertyId
    ? all<{ to_object_id: string }>('SELECT to_object_id FROM object_links WHERE from_object_id=? AND property_id=? AND to_object_id IS NOT NULL ORDER BY created_at,rowid', objectId, propertyId)
    : all<{ to_object_id: string }>('SELECT to_object_id FROM object_links WHERE from_object_id=? AND property_id IS NOT NULL AND to_object_id IS NOT NULL ORDER BY created_at,rowid', objectId);
  return rows.map((row) => row.to_object_id);
}

function propertyKindToLegacy(kind: string): DatabaseProperty['type'] {
  if (kind === 'relation' || kind === 'formula' || kind === 'rollup') return kind;
  if (kind === 'checkbox') return 'checkbox';
  if (kind === 'number') return 'number';
  if (kind === 'date') return 'date';
  if (kind === 'multi-select') return 'multi-select';
  if (kind === 'select' || kind === 'status') return 'select';
  if (kind === 'url') return 'url';
  if (kind === 'email') return 'email';
  return 'text';
}

function aggregateRollup(values: unknown[], fn: string): unknown {
  const nonEmpty = values.filter((value) => value !== null && value !== undefined && value !== '');
  if (fn === 'count') return nonEmpty.length;
  if (fn === 'count_unique') return new Set(nonEmpty.map((value) => JSON.stringify(value))).size;
  if (fn === 'count_checked') return values.filter((value) => value === true).length;
  if (fn === 'count_unchecked') return values.filter((value) => value !== true).length;
  if (fn === 'percent_checked') return values.length === 0 ? 0 : Math.round((values.filter((value) => value === true).length / values.length) * 100);
  if (fn === 'earliest' || fn === 'latest') {
    const dates = nonEmpty.map((value) => new Date(String(value)).getTime()).filter((value) => Number.isFinite(value));
    if (dates.length === 0) return null;
    return new Date(fn === 'earliest' ? Math.min(...dates) : Math.max(...dates)).toISOString();
  }
  const numbers = nonEmpty.map((value) => (typeof value === 'number' ? value : Number(value))).filter((value) => Number.isFinite(value));
  if (numbers.length === 0) return 0;
  if (fn === 'sum') return Math.round(numbers.reduce((sum, value) => sum + value, 0) * 100) / 100;
  if (fn === 'avg') return Math.round((numbers.reduce((sum, value) => sum + value, 0) / numbers.length) * 100) / 100;
  if (fn === 'min') return Math.min(...numbers);
  if (fn === 'max') return Math.max(...numbers);
  return 0;
}

function computedPropertyMap(row: ObjectRow): Record<string, unknown> {
  const properties = propertyRows(row.type_id);
  const values = new Map(rawValues(row.id).map((value) => [value.property_id, parseJson<unknown>(value.value_json, null)]));
  const result: Record<string, unknown> = {};
  const recordProperties: Record<string, unknown> = {};
  for (const property of properties) {
    if (property.kind === 'relation') {
      const targets = relationTargets(row.id, property.id);
      result[property.id] = targets;
      recordProperties[property.id] = targets;
    } else {
      const value = values.get(property.id) ?? null;
      result[property.id] = value;
      recordProperties[property.id] = value;
    }
  }
  const legacyProperties: DatabaseProperty[] = properties.map((property) => ({
    id: property.id, name: property.name, type: propertyKindToLegacy(property.kind), config: parseJson(property.config_json, {}),
  }));
  const record: DatabaseRecord = {
    id: row.id, databaseId: row.type_id, title: row.title, properties: recordProperties,
    createdAt: row.created_at, updatedAt: row.updated_at, revision: row.revision,
  };
  for (const property of properties.filter((entry) => entry.kind === 'formula')) {
    const config = parseJson<Record<string, unknown>>(property.config_json, {});
    const expression = str(config.expression, '');
    const evaluated = evaluateFormulaExpression(expression, record, legacyProperties);
    result[property.id] = typeof evaluated === 'object' && evaluated !== null && 'error' in evaluated ? `Err: ${evaluated.error}` : evaluated;
  }
  for (const property of properties.filter((entry) => entry.kind === 'rollup')) {
    const config = parseJson<Record<string, unknown>>(property.config_json, {});
    const relationPropertyId = str(config.relationPropertyId, '');
    const targetPropertyId = str(config.targetPropertyId, '');
    const fn = str(config.function, 'count');
    const targets = relationPropertyId ? relationTargets(row.id, relationPropertyId) : [];
    const values = targets.map((targetId) => {
      const target = one<ObjectRow>('SELECT * FROM objects WHERE id=?', targetId);
      if (!target) return null;
      if (targetPropertyId === 'title') return target.title;
      const stored = one<ValueRow>('SELECT * FROM object_property_values WHERE object_id=? AND property_id=?', targetId, targetPropertyId);
      return stored ? parseJson<unknown>(stored.value_json, null) : null;
    });
    result[property.id] = aggregateRollup(values, fn);
  }
  return result;
}

export function objectFromRow(row: ObjectRow): ObjectEntity {
  const collection = one<{ object_id: string }>('SELECT object_id FROM object_collections WHERE object_id=?', row.id);
  return {
    id: row.id, workspaceId: row.workspace_id, typeId: row.type_id, typeName: row.type_name || 'Page', typeIcon: row.type_icon ?? null,
    title: row.title, bodyMd: row.body_md, icon: row.icon, coverAttachmentId: row.cover_attachment_id,
    parentId: row.parent_id, createdAt: row.created_at, updatedAt: row.updated_at, archivedAt: row.archived_at,
    revision: row.revision, tags: tagNames(row.id), properties: computedPropertyMap(row), isCollection: Boolean(collection), metadata: parseJson(row.metadata_json, {}),
  };
}

export function getObject(id: string): ObjectEntity {
  const row = one<ObjectRow>(`SELECT o.*,t.name type_name,t.icon type_icon FROM objects o JOIN object_types t ON t.id=o.type_id WHERE o.id=?`, id);
  if (!row) throw new NotFoundError('Object not found');
  return objectFromRow(row);
}
export function getObjectRaw(id: string): ObjectRow { return assertObject(id); }
export function objectExists(id: string): boolean { return Boolean(one('SELECT id FROM objects WHERE id=?', id)); }

export function listObjects(workspaceId: string, options: { typeId?: string; parentId?: string | null; includeArchived?: boolean; limit?: number; offset?: number; query?: string } = {}): ObjectEntity[] {
  assertWorkspace(workspaceId);
  const clauses = ['o.workspace_id=?'];
  const params: unknown[] = [workspaceId];
  if (options.typeId) { clauses.push('o.type_id=?'); params.push(options.typeId); }
  if (options.parentId !== undefined) { clauses.push(options.parentId === null ? 'o.parent_id IS NULL' : 'o.parent_id=?'); if (options.parentId !== null) params.push(options.parentId); }
  if (!options.includeArchived) clauses.push('o.archived_at IS NULL');
  if (options.query?.trim()) { clauses.push('(o.title LIKE ? OR o.body_md LIKE ?)'); const like = `%${options.query.trim()}%`; params.push(like, like); }
  const limit = Math.max(1, Math.min(500, options.limit || 100));
  const offset = Math.max(0, options.offset || 0);
  const rows = all<ObjectRow>(`SELECT o.*,t.name type_name,t.icon type_icon FROM objects o JOIN object_types t ON t.id=o.type_id WHERE ${clauses.join(' AND ')} ORDER BY o.updated_at DESC,o.id LIMIT ? OFFSET ?`, ...params, limit, offset);
  return rows.map(objectFromRow);
}

export function getObjectTree(workspaceId: string, includeArchived = false): ObjectTreeNode[] {
  assertWorkspace(workspaceId);
  const rows = all<ObjectRow & { type_name: string; collection: number }>(
    `SELECT o.*,t.name type_name,(SELECT COUNT(*) FROM object_collections c WHERE c.object_id=o.id) collection
     FROM objects o JOIN object_types t ON t.id=o.type_id
     WHERE o.workspace_id=? ${includeArchived ? '' : 'AND o.archived_at IS NULL'} ORDER BY o.title COLLATE NOCASE`,
    workspaceId,
  );
  const map = new Map<string, ObjectTreeNode>();
  for (const row of rows) map.set(row.id, { id: row.id, title: row.title, icon: row.icon, typeId: row.type_id, typeName: row.type_name, parentId: row.parent_id, archivedAt: row.archived_at, isCollection: row.collection > 0, children: [] });
  const roots: ObjectTreeNode[] = [];
  for (const node of map.values()) {
    const parent = node.parentId ? map.get(node.parentId) : undefined;
    if (parent) parent.children.push(node); else roots.push(node);
  }
  return roots;
}

export interface CreateObjectInput {
  workspaceId: string; typeId?: string; title?: string; bodyMd?: string; icon?: string | null; coverAttachmentId?: string | null;
  parentId?: string | null; properties?: Record<string, unknown>; tags?: string[]; isFavorite?: boolean; id?: string; createdAt?: number; updatedAt?: number;
}

export function defaultTypeId(workspaceId: string): string {
  const findPage = () => one<{ id: string }>('SELECT id FROM object_types WHERE workspace_id=? AND name=? ORDER BY is_builtin DESC,created_at LIMIT 1', workspaceId, 'Page');
  const existing = findPage();
  if (existing) return existing.id;
  ensureBuiltinTypes(workspaceId);
  const created = findPage();
  if (created) return created.id;
  throw new ValidationError('No Page type exists in this workspace');
}

function assertType(typeId: string, workspaceId: string): void {
  const type = one<{ workspace_id: string }>('SELECT workspace_id FROM object_types WHERE id=?', typeId);
  if (!type) throw new ValidationError('Object type not found');
  if (type.workspace_id !== workspaceId) throw new ValidationError('Object type belongs to another workspace');
}

export function createObject(input: CreateObjectInput): ObjectEntity {
  assertWorkspace(input.workspaceId);
  const typeId = input.typeId || defaultTypeId(input.workspaceId);
  assertType(typeId, input.workspaceId);
  if (input.parentId) {
    const parent = assertObject(input.parentId);
    if (parent.workspace_id !== input.workspaceId) throw new ValidationError('Parent belongs to another workspace');
  }
  const id = input.id || newId('object');
  if (objectExists(id)) throw new ConflictError('Object ID already exists');
  const now = input.createdAt || timestamp();
  const title = (input.title || 'Untitled').trim() || 'Untitled';
  transaction(() => {
    run('INSERT INTO objects(id,workspace_id,type_id,title,body_md,icon,cover_attachment_id,parent_id,created_at,updated_at,revision,is_favorite) VALUES (?,?,?,?,?,?,?,?,?,?,1,?)',
      id, input.workspaceId, typeId, title, input.bodyMd || '', input.icon ?? '📄', input.coverAttachmentId ?? null, input.parentId ?? null, now, input.updatedAt || now, input.isFavorite ? 1 : 0);
    addAlias(id, title, 'title');
    syncObjectTags(id, input.tags || [], true);
    applyPropertyInputs(id, typeId, input.properties || {});
    rebuildBodyLinks(id);
    rebuildObjectChunks(id);
    reindexObject(id);
    snapshotObject(id, 'Created');
  });
  return getObject(id);
}

export type ObjectPatch = Partial<Pick<ObjectEntity, 'title' | 'bodyMd' | 'icon' | 'coverAttachmentId' | 'parentId' | 'archivedAt' | 'isFavorite'>> & { tags?: string[]; properties?: Record<string, unknown> };

export function updateObject(id: string, patch: ObjectPatch, expectedRevision?: number, revisionLabel?: string): ObjectEntity {
  let result: ObjectEntity | undefined;
  transaction(() => {
    const existing = assertObject(id);
    if (expectedRevision !== undefined && existing.revision !== expectedRevision) throw new ConflictError(`Revision conflict: expected ${expectedRevision}, current ${existing.revision}`);
    if (patch.parentId !== undefined) {
      if (patch.parentId) {
        const parent = assertObject(patch.parentId);
        if (parent.workspace_id !== existing.workspace_id) throw new ValidationError('Parent belongs to another workspace');
        if (patch.parentId === id) throw new ValidationError('An object cannot contain itself');
        let cursor = parent.parent_id; const seen = new Set<string>(); let steps = 0;
        while (cursor && steps++ < 10_000) { if (cursor === id) throw new ValidationError('Moving would create a hierarchy cycle'); if (seen.has(cursor)) break; seen.add(cursor); cursor = one<{ parent_id: string | null }>('SELECT parent_id FROM objects WHERE id=?', cursor)?.parent_id ?? null; }
      }
    }
    const nextTitle = patch.title === undefined ? existing.title : (patch.title.trim() || existing.title);
    const titleChanged = nextTitle !== existing.title;
    const contentChanged = patch.bodyMd !== undefined;
    const changedSources: { id: string; revision: number }[] = [];
    if (titleChanged) {
      addAlias(id, existing.title, 'previous-title');
      const sources = all<{ id: string; body_md: string; revision: number }>('SELECT id,body_md,revision FROM objects WHERE workspace_id=? AND id<>?', existing.workspace_id, id);
      for (const source of sources) {
        const renamed = renameWikilinks(source.body_md, [existing.title], nextTitle);
        if (renamed.changed) {
          run('UPDATE objects SET body_md=?,updated_at=?,revision=revision+1 WHERE id=?', renamed.markdown, timestamp(), source.id);
          changedSources.push({ id: source.id, revision: source.revision });
        }
      }
      addAlias(id, nextTitle, 'title');
    }
    run(`UPDATE objects SET title=?,body_md=?,icon=?,cover_attachment_id=?,parent_id=?,archived_at=?,is_favorite=?,updated_at=?,revision=revision+1 WHERE id=?`,
      nextTitle,
      patch.bodyMd === undefined ? existing.body_md : patch.bodyMd,
      patch.icon === undefined ? existing.icon : patch.icon,
      patch.coverAttachmentId === undefined ? existing.cover_attachment_id : patch.coverAttachmentId,
      patch.parentId === undefined ? existing.parent_id : patch.parentId,
      patch.archivedAt === undefined ? existing.archived_at : patch.archivedAt,
      patch.isFavorite === undefined ? existing.is_favorite : patch.isFavorite ? 1 : 0,
      timestamp(), id);
    if (patch.tags !== undefined || contentChanged) {
      const manual = patch.tags !== undefined ? patch.tags : manualTags(id);
      syncObjectTags(id, manual, contentChanged);
    }
    if (patch.properties) applyPropertyInputs(id, existing.type_id, patch.properties);
    for (const source of changedSources) {
      snapshotObject(source.id, 'Reference renamed');
      rebuildBodyLinks(source.id); rebuildObjectChunks(source.id); reindexObject(source.id);
    }
    rebuildBodyLinks(id); rebuildObjectChunks(id); reindexObject(id);
    snapshotObject(id, revisionLabel || 'Updated');
    result = getObject(id);
  });
  return result!;
}

export function deleteObject(id: string): void {
  const existing = assertObject(id);
  transaction(() => {
    run('UPDATE objects SET parent_id=NULL WHERE parent_id=?', id);
    run('DELETE FROM object_search_fts WHERE object_id=?', id);
    run('DELETE FROM object_chunks_fts WHERE object_id=?', id);
    run('DELETE FROM objects WHERE id=?', id);
    run('DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM page_tags) AND id NOT IN (SELECT tag_id FROM object_tags)');
    void existing;
  });
}

export function duplicateObject(id: string): ObjectEntity {
  const source = getObject(id);
  const properties: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source.properties || {})) {
    const property = one<PropertyRow>('SELECT * FROM object_properties WHERE id=?', key);
    if (property && property.kind !== 'formula' && property.kind !== 'rollup') properties[key] = value;
  }
  return createObject({
    workspaceId: source.workspaceId, typeId: source.typeId, title: `${source.title} (Copy)`, bodyMd: source.bodyMd,
    icon: source.icon, parentId: source.parentId, properties, tags: source.tags,
  });
}

export function archiveObject(id: string, archived = true): ObjectEntity {
  return updateObject(id, { archivedAt: archived ? timestamp() : null }, undefined, archived ? 'Archived' : 'Restored');
}

export function moveObject(id: string, parentId: string | null): ObjectEntity {
  return updateObject(id, { parentId });
}

// ---------------- Types and properties ----------------

export function ensureBuiltinTypes(workspaceId: string): void {
  assertWorkspace(workspaceId);
  const builtins: { name: string; icon: string; color: string }[] = [
    { name: 'Page', icon: '📄', color: '#64748b' },
    { name: 'Project', icon: '◈', color: '#2857d9' },
    { name: 'Task', icon: '✓', color: '#167a55' },
    { name: 'Person', icon: '○', color: '#8b5cf6' },
    { name: 'Collection', icon: '▤', color: '#0f766e' },
  ];
  for (const builtin of builtins) {
    const existing = one<{ id: string }>('SELECT id FROM object_types WHERE workspace_id=? AND name=?', workspaceId, builtin.name);
    if (!existing) run('INSERT INTO object_types(id,workspace_id,name,icon,color,is_builtin,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)', newId('type'), workspaceId, builtin.name, builtin.icon, builtin.color, timestamp(), timestamp());
  }
}

export function addAlias(objectId: string, alias: string, source = 'title'): void {
  const normalized = normalizeTitle(alias);
  if (!normalized) return;
  run('INSERT OR IGNORE INTO object_aliases(object_id,alias,normalized,source,created_at) VALUES (?,?,?,?,?)', objectId, alias.trim(), normalized, source, timestamp());
}

export function resolveObjectReference(workspaceId: string, name: string): ObjectEntity | undefined {
  const normalized = normalizeTitle(name.replace(/\.md$/i, ''));
  if (!normalized) return undefined;
  const direct = all<ObjectRow>(`SELECT o.*,t.name type_name,t.icon type_icon FROM objects o JOIN object_types t ON t.id=o.type_id WHERE o.workspace_id=? AND lower(trim(o.title))=? ORDER BY o.updated_at DESC`, workspaceId, normalized);
  if (direct.length === 1) return objectFromRow(direct[0]);
  if (direct.length > 1) return undefined;
  const aliased = all<ObjectRow>(`SELECT o.*,t.name type_name,t.icon type_icon FROM objects o JOIN object_types t ON t.id=o.type_id JOIN object_aliases a ON a.object_id=o.id WHERE o.workspace_id=? AND a.normalized=? ORDER BY o.updated_at DESC`, workspaceId, normalized);
  return aliased.length === 1 ? objectFromRow(aliased[0]) : undefined;
}
export function referenceCandidates(workspaceId: string, name: string): { id: string; title: string }[] {
  const normalized = normalizeTitle(name);
  return all<{ id: string; title: string }>(`SELECT DISTINCT o.id,o.title FROM objects o LEFT JOIN object_aliases a ON a.object_id=o.id WHERE o.workspace_id=? AND (lower(trim(o.title)) LIKE ? OR a.normalized LIKE ?) ORDER BY o.title LIMIT 20`, workspaceId, `%${normalized}%`, `%${normalized}%`);
}

// ---------------- Property values ----------------

function findProperty(typeId: string, key: string): PropertyRow | undefined {
  return one<PropertyRow>('SELECT * FROM object_properties WHERE type_id=? AND (id=? OR lower(name)=lower(?))', typeId, key, key);
}
function optionFor(property: PropertyRow, value: unknown): string | null {
  const options = parseJson<{ id: string; name: string }[]>(parseJson<Record<string, unknown>>(property.config_json, {}).options, []);
  if (value === null || value === '' || value === undefined) return null;
  const match = options.find((option) => option.id === value || option.name.toLowerCase() === String(value).toLowerCase());
  if (!match) throw new ValidationError(`Unknown option "${String(value)}" for ${property.name}`);
  return match.id;
}
export function normalizePropertyValue(property: PropertyRow, value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null || value === '') return property.kind === 'multi-select' ? [] : null;
  switch (property.kind) {
    case 'number': { const parsed = typeof value === 'number' ? value : Number(value); if (!Number.isFinite(parsed)) throw new ValidationError(`${property.name} must be a number`); return parsed; }
    case 'checkbox': if (typeof value !== 'boolean') throw new ValidationError(`${property.name} must be a Boolean`); return value;
    case 'select': case 'status': return optionFor(property, value);
    case 'multi-select': { if (!Array.isArray(value)) throw new ValidationError(`${property.name} must be an array`); return value.map((entry) => optionFor(property, entry)).filter((entry): entry is string => Boolean(entry)); }
    case 'date': { if (typeof value !== 'string') throw new ValidationError(`${property.name} must be a date string`); if (value && Number.isNaN(new Date(value).getTime())) throw new ValidationError(`${property.name} is not a valid date`); return value; }
    case 'url': { const text = str(value); if (text) { let parsed: URL; try { parsed = new URL(text); } catch { throw new ValidationError('URL is not valid'); } if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) throw new ValidationError('Only http, https, and mailto URLs are allowed'); } return text; }
    case 'email': { const text = str(value); if (text && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) throw new ValidationError('Email is not valid'); return text; }
    case 'file': { if (!Array.isArray(value)) throw new ValidationError(`${property.name} must be an array of attachment IDs`); return value.map(String); }
    case 'text': case 'rich-text': case 'phone': return str(value);
    case 'formula': case 'rollup': case 'relation': throw new ValidationError(`${property.name} is read-only or relational`);
    default: return value;
  }
}
function typedColumns(property: PropertyRow, value: unknown): { text: string | null; number: number | null; date: string | null; boolean: number | null } {
  if (value === null || value === undefined) return { text: null, number: null, date: null, boolean: null };
  if (property.kind === 'number') return { text: null, number: Number(value), date: null, boolean: null };
  if (property.kind === 'date') return { text: null, number: null, date: String(value), boolean: null };
  if (property.kind === 'checkbox') return { text: null, number: null, date: null, boolean: value === true ? 1 : 0 };
  return { text: typeof value === 'string' ? value : JSON.stringify(value), number: null, date: null, boolean: null };
}
export function setPropertyValue(objectId: string, propertyId: string, value: unknown): void {
  const property = one<PropertyRow>('SELECT * FROM object_properties WHERE id=?', propertyId);
  if (!property) throw new ValidationError('Property not found');
  if (property.kind === 'relation') { setRelation(objectId, propertyId, Array.isArray(value) ? value.map(String) : []); return; }
  const normalized = normalizePropertyValue(property, value);
  const columns = typedColumns(property, normalized);
  run(`INSERT INTO object_property_values(object_id,property_id,value_json,value_text,value_number,value_date,value_bool,updated_at)
       VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(object_id,property_id) DO UPDATE SET value_json=excluded.value_json,value_text=excluded.value_text,value_number=excluded.value_number,value_date=excluded.value_date,value_bool=excluded.value_bool,updated_at=excluded.updated_at`,
    objectId, propertyId, json(normalized), columns.text, columns.number, columns.date, columns.boolean, timestamp());
}
function applyPropertyInputs(objectId: string, typeId: string, values: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(values)) {
    const property = findProperty(typeId, key);
    if (!property) throw new ValidationError(`Unknown property "${key}"`);
    setPropertyValue(objectId, property.id, value);
  }
}

// ---------------- Relations and links ----------------

export function setRelation(objectId: string, propertyId: string, targetIds: string[]): void {
  const source = assertObject(objectId);
  const property = one<PropertyRow>('SELECT * FROM object_properties WHERE id=?', propertyId);
  if (!property) throw new ValidationError('Relation property not found');
  if (property.kind !== 'relation') throw new ValidationError('Property is not a relation');
  const config = parseJson<Record<string, unknown>>(property.config_json, {});
  const unique = [...new Set(targetIds)];
  if (config.multiple === false && unique.length > 1) throw new ValidationError('This relation accepts only one target');
  const targetTypeId = str(config.targetTypeId, '');
  for (const targetId of unique) {
    const target = assertObject(targetId);
    if (target.workspace_id !== source.workspace_id) throw new ValidationError('Relation target belongs to another workspace');
    if (targetTypeId && target.type_id !== targetTypeId) throw new ValidationError('Relation target has the wrong type');
  }
  const previous = new Set(relationTargets(objectId, propertyId));
  const next = new Set(unique);
  run('DELETE FROM object_links WHERE property_id=? AND from_object_id=?', propertyId, objectId);
  for (const targetId of unique) run('INSERT OR IGNORE INTO object_links(id,from_object_id,to_object_id,property_id,kind,created_at) VALUES (?,?,?,?,?,?)', newId('link'), objectId, targetId, propertyId, 'relation', timestamp());
  const inverseId = str(config.inversePropertyId, '');
  const bidirectional = config.bidirectional === true && inverseId;
  if (bidirectional) {
    for (const removed of previous) if (!next.has(removed)) run('DELETE FROM object_links WHERE property_id=? AND from_object_id=? AND to_object_id=?', inverseId, removed, objectId);
    for (const added of unique) if (!previous.has(added)) run('INSERT OR IGNORE INTO object_links(id,from_object_id,to_object_id,property_id,kind,created_at) VALUES (?,?,?,?,?,?)', newId('link'), added, objectId, inverseId, 'relation', timestamp());
  }
}

export function rebuildBodyLinks(objectId: string): void {
  const object = assertObject(objectId);
  run('DELETE FROM object_links WHERE from_object_id=? AND property_id IS NULL', objectId);
  const now = timestamp();
  for (const link of scanWikilinks(object.body_md)) {
    const split = splitWikilink(link.rawTarget);
    if (!split.pageName) continue;
    const target = resolveObjectReference(object.workspace_id, split.pageName);
    run('INSERT INTO object_links(id,from_object_id,to_object_id,property_id,kind,raw_target,target_heading,alias,source_start,source_end,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      newId('link'), objectId, target?.id ?? null, null, link.embed ? 'embed' : 'reference', link.rawTarget, split.heading ?? null, split.alias ?? null, link.start, link.end, now);
  }
}

export function linksForObject(objectId: string): LinkRecord[] {
  const rows = all<{ id: string; from_object_id: string; to_object_id: string | null; property_id: string | null; kind: LinkRecord['kind']; raw_target: string | null; target_heading: string | null; alias: string | null; source_start: number | null; source_end: number | null; created_at: number; target_title: string | null; property_name: string | null }>(
    `SELECT l.*,t.title target_title,p.name property_name FROM object_links l LEFT JOIN objects t ON t.id=l.to_object_id LEFT JOIN object_properties p ON p.id=l.property_id WHERE l.from_object_id=? ORDER BY l.created_at,l.rowid`, objectId,
  );
  return rows.map((row) => ({ id: row.id, fromObjectId: row.from_object_id, toObjectId: row.to_object_id, propertyId: row.property_id, kind: row.kind, rawTarget: row.raw_target, targetHeading: row.target_heading, alias: row.alias, sourceStart: row.source_start, sourceEnd: row.source_end, createdAt: row.created_at, targetTitle: row.target_title || undefined, propertyName: row.property_name || undefined }));
}

export function backlinksForObject(objectId: string): { id: string; title: string; excerpt: string; heading?: string; alias?: string; sourceStart?: number | null }[] {
  assertObject(objectId);
  const rows = all<{ source_id: string; title: string; body_md: string; heading: string | null; alias: string | null; source_start: number | null; raw_target: string | null }>(
    `SELECT l.from_object_id source_id,o.title,o.body_md,l.target_heading heading,l.alias,l.source_start,l.raw_target FROM object_links l JOIN objects o ON o.id=l.from_object_id WHERE l.to_object_id=? ORDER BY o.updated_at DESC`, objectId,
  );
  return rows.map((row) => {
    const index = row.source_start ?? (row.raw_target ? row.body_md.toLowerCase().indexOf(row.raw_target.toLowerCase()) : -1);
    const start = Math.max(0, index - 50);
    const end = Math.min(row.body_md.length, (index < 0 ? 0 : index + (row.raw_target?.length || 0)) + 80);
    return { id: row.source_id, title: row.title, excerpt: row.body_md.slice(start, end).replace(/\n/g, ' '), heading: row.heading ?? undefined, alias: row.alias ?? undefined, sourceStart: row.source_start };
  });
}

export function deleteLink(id: string): void {
  const link = one<{ property_id: string | null; from_object_id: string; to_object_id: string | null }>('SELECT property_id,from_object_id,to_object_id FROM object_links WHERE id=?', id);
  if (!link) throw new NotFoundError('Link not found');
  run('DELETE FROM object_links WHERE id=?', id);
  if (link.property_id) {
    const property = one<PropertyRow>('SELECT * FROM object_properties WHERE id=?', link.property_id);
    const config = property ? parseJson<Record<string, unknown>>(property.config_json, {}) : {};
    if (config.bidirectional === true && typeof config.inversePropertyId === 'string' && link.to_object_id) {
      run('DELETE FROM object_links WHERE property_id=? AND from_object_id=? AND to_object_id=?', config.inversePropertyId, link.to_object_id, link.from_object_id);
    }
  }
}

// ---------------- Tags ----------------

export function manualTags(objectId: string): string[] {
  return all<{ name: string }>(`SELECT t.name FROM tags t JOIN object_tags ot ON ot.tag_id=t.id WHERE ot.object_id=? AND ot.source='manual'`, objectId).map((row) => row.name);
}
export function syncObjectTags(objectId: string, manual: string[], includeContentTags: boolean): void {
  const object = assertObject(objectId);
  const manualSet = [...new Set(manual.map(normalizeTag).filter(Boolean))];
  const contentSet = includeContentTags ? new Set(extractHashtags(object.body_md).map(normalizeTag)) : new Set<string>();
  const allTags = new Set([...manualSet, ...contentSet]);
  run('DELETE FROM object_tags WHERE object_id=?', objectId);
  for (const raw of allTags) {
    const name = raw.trim().replace(/\s+/g, ' '); if (!name) continue;
    const normalized = name.toLowerCase();
    let tag = one<{ id: string }>('SELECT id FROM tags WHERE workspace_id=? AND normalized=?', object.workspace_id, normalized);
    if (!tag) { const tagId = newId('tag'); run('INSERT INTO tags(id,workspace_id,name,normalized,created_at) VALUES (?,?,?,?,?)', tagId, object.workspace_id, name, normalized, timestamp()); tag = { id: tagId }; }
    run('INSERT OR IGNORE INTO object_tags(object_id,tag_id,source,created_at) VALUES (?,?,?,?)', objectId, tag.id, manualSet.includes(raw) ? 'manual' : 'content', timestamp());
  }
  run('DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM page_tags) AND id NOT IN (SELECT tag_id FROM object_tags)');
}
export function renameTag(workspaceId: string, oldName: string, newName: string): void {
  const oldNormalized = normalizeTag(oldName); const next = normalizeTag(newName); if (!next) throw new ValidationError('New tag name is required');
  transaction(() => {
    const tag = one<{ id: string }>('SELECT id FROM tags WHERE workspace_id=? AND normalized=?', workspaceId, oldNormalized);
    if (!tag) return;
    const conflict = one<{ id: string }>('SELECT id FROM tags WHERE workspace_id=? AND normalized=?', workspaceId, next);
    if (conflict && conflict.id !== tag.id) {
      run('INSERT OR IGNORE INTO object_tags(object_id,tag_id,source,created_at) SELECT object_id,?,source,created_at FROM object_tags WHERE tag_id=?', conflict.id, tag.id);
      run('INSERT OR IGNORE INTO page_tags(page_id,tag_id,source,created_at) SELECT page_id,?,source,created_at FROM page_tags WHERE tag_id=?', conflict.id, tag.id);
      run('DELETE FROM object_tags WHERE tag_id=?', tag.id); run('DELETE FROM page_tags WHERE tag_id=?', tag.id); run('DELETE FROM tags WHERE id=?', tag.id);
    } else {
      run('UPDATE tags SET name=?,normalized=? WHERE id=?', next, next, tag.id);
    }
  });
}

// ---------------- Revisions ----------------

export function snapshotObject(objectId: string, label?: string): void {
  const object = getObject(objectId);
  const values = rawValues(objectId).map((value) => ({ propertyId: value.property_id, value: parseJson(value.value_json, null) }));
  const relations = all<{ property_id: string; to_object_id: string }>('SELECT property_id,to_object_id FROM object_links WHERE from_object_id=? AND property_id IS NOT NULL AND to_object_id IS NOT NULL', objectId);
  const snapshot = { object: { id: object.id, typeId: object.typeId, title: object.title, bodyMd: object.bodyMd, icon: object.icon, parentId: object.parentId, coverAttachmentId: object.coverAttachmentId }, values, relations, tags: manualTags(objectId) };
  run('INSERT OR IGNORE INTO object_revisions(id,object_id,revision_number,snapshot_json,label,created_at) VALUES (?,?,?,?,?,?)', newId('revision'), objectId, object.revision, json(snapshot), label ?? null, timestamp());
}
export function listObjectRevisions(objectId: string): ObjectRevision[] {
  assertObject(objectId);
  return all<{ id: string; object_id: string; revision_number: number; snapshot_json: string; label: string | null; created_at: number }>('SELECT * FROM object_revisions WHERE object_id=? ORDER BY revision_number DESC', objectId)
    .map((row) => ({ id: row.id, objectId: row.object_id, revisionNumber: row.revision_number, snapshot: parseJson(row.snapshot_json, {}), label: row.label, createdAt: row.created_at }));
}
export function restoreObjectRevision(objectId: string, revisionId: string): ObjectEntity {
  const revision = one<{ snapshot_json: string }>('SELECT snapshot_json FROM object_revisions WHERE id=? AND object_id=?', revisionId, objectId);
  if (!revision) throw new NotFoundError('Revision not found');
  const snapshot = parseJson<{ object: { title: string; bodyMd: string; icon?: string | null; parentId?: string | null; coverAttachmentId?: string | null }; values: { propertyId: string; value: unknown }[]; relations: { property_id: string; to_object_id: string }[]; tags: string[] }>(revision.snapshot_json, { object: { title: '', bodyMd: '' }, values: [], relations: [], tags: [] });
  transaction(() => {
    run('UPDATE objects SET title=?,body_md=?,icon=?,parent_id=?,cover_attachment_id=?,updated_at=?,revision=revision+1 WHERE id=?', snapshot.object.title, snapshot.object.bodyMd, snapshot.object.icon ?? null, snapshot.object.parentId ?? null, snapshot.object.coverAttachmentId ?? null, timestamp(), objectId);
    run('DELETE FROM object_property_values WHERE object_id=?', objectId);
    for (const value of snapshot.values) {
      const property = one<PropertyRow>('SELECT * FROM object_properties WHERE id=?', value.propertyId);
      if (!property || property.kind === 'relation' || property.kind === 'formula' || property.kind === 'rollup') continue;
      const columns = typedColumns(property, value.value);
      run('INSERT INTO object_property_values(object_id,property_id,value_json,value_text,value_number,value_date,value_bool,updated_at) VALUES (?,?,?,?,?,?,?,?)', objectId, property.id, json(value.value), columns.text, columns.number, columns.date, columns.boolean, timestamp());
    }
    run('DELETE FROM object_links WHERE from_object_id=? AND property_id IS NOT NULL', objectId);
    for (const relation of snapshot.relations) {
      if (!one('SELECT id FROM object_properties WHERE id=?', relation.property_id)) continue;
      if (one('SELECT id FROM objects WHERE id=?', relation.to_object_id)) run('INSERT OR IGNORE INTO object_links(id,from_object_id,to_object_id,property_id,kind,created_at) VALUES (?,?,?,?,?,?)', newId('link'), objectId, relation.to_object_id, relation.property_id, 'relation', timestamp());
    }
    syncObjectTags(objectId, snapshot.tags, true);
    rebuildBodyLinks(objectId); rebuildObjectChunks(objectId); reindexObject(objectId); snapshotObject(objectId, 'Restored revision');
  });
  return getObject(objectId);
}

// ---------------- Search and chunks ----------------

function propertyDigest(objectId: string, typeId: string): string {
  const parts: string[] = [];
  const values = new Map(rawValues(objectId).map((value) => [value.property_id, value.value_json]));
  for (const property of propertyRows(typeId)) {
    const value = values.get(property.id);
    if (value !== undefined) parts.push(`${property.name}: ${value}`);
    if (property.kind === 'relation') {
      const targets = relationTargets(objectId, property.id).map((id) => one<{ title: string }>('SELECT title FROM objects WHERE id=?', id)?.title).filter(Boolean);
      if (targets.length) parts.push(`${property.name}: ${targets.join(', ')}`);
    }
  }
  return parts.join(' ');
}

export function reindexObject(objectId: string): void {
  const object = assertObject(objectId);
  const tags = tagNames(objectId).join(' ');
  run('DELETE FROM object_search_fts WHERE object_id=?', objectId);
  run('INSERT INTO object_search_fts(object_id,workspace_id,title,body,property_text,tags) VALUES (?,?,?,?,?,?)', objectId, object.workspace_id, object.title, object.body_md, propertyDigest(objectId, object.type_id), tags);
}

export function rebuildObjectChunks(objectId: string): void {
  const object = assertObject(objectId);
  const digest = propertyDigest(objectId, object.type_id);
  const markdown = `# ${object.title}\n\n${object.body_md}${digest ? `\n\n## Properties\n\n${digest}` : ''}`;
  const chunks = chunkMarkdown(markdown, object.title);
  const existing = all<{ id: string; chunk_index: number; heading: string; content_hash: string }>('SELECT id,chunk_index,heading,content_hash FROM object_chunks WHERE object_id=? ORDER BY chunk_index', objectId);
  const kept = new Set<string>();
  const now = timestamp();
  for (const chunk of chunks) {
    const hash = sha256(chunk.content);
    const old = existing.find((row) => row.chunk_index === chunk.chunkIndex);
    if (old && old.content_hash === hash && old.heading === chunk.heading) {
      kept.add(old.id);
      run('UPDATE object_chunks_fts SET title=?,heading=?,content=? WHERE chunk_id=?', object.title, chunk.heading, chunk.content, old.id);
      continue;
    }
    if (old) { run('DELETE FROM object_chunks_fts WHERE chunk_id=?', old.id); run('DELETE FROM object_chunks WHERE id=?', old.id); }
    const id = newId('chunk');
    run('INSERT INTO object_chunks(id,object_id,workspace_id,chunk_index,heading,content,content_hash,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)', id, objectId, object.workspace_id, chunk.chunkIndex, chunk.heading, chunk.content, hash, now, now);
    run('INSERT INTO object_chunks_fts(chunk_id,object_id,workspace_id,title,heading,content) VALUES (?,?,?,?,?,?)', id, objectId, object.workspace_id, object.title, chunk.heading, chunk.content);
  }
  for (const row of existing) if (!kept.has(row.id) && !chunks.some((chunk) => chunk.chunkIndex === row.chunk_index)) { run('DELETE FROM object_chunks_fts WHERE chunk_id=?', row.id); run('DELETE FROM object_chunks WHERE id=?', row.id); }
}

export function searchObjects(workspaceId: string, query: string, options: { typeId?: string; tag?: string; limit?: number } = {}): { id: string; title: string; typeId: string; typeName: string; excerpt: string; score: number }[] {
  assertWorkspace(workspaceId);
  const trimmed = query.trim();
  const limit = Math.max(1, Math.min(100, options.limit || 30));
  if (!trimmed) return [];
  const phrases = [...trimmed.matchAll(/"([^"]+)"/g)].map((match) => `"${match[1].replace(/"/g, '""')}"`);
  const tokens = trimmed.replace(/"[^"]*"/g, ' ').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 12);
  const ftsQuery = [...phrases, ...tokens.map((token) => `"${token.replace(/"/g, '""')}"*`)].join(' OR ');
  let rows: { object_id: string; title: string; score: number }[] = [];
  if (ftsQuery) {
    try {
      rows = all(`SELECT object_id,title,bm25(object_search_fts) score FROM object_search_fts WHERE object_search_fts MATCH ? AND workspace_id=? ORDER BY score LIMIT ?`, ftsQuery, workspaceId, limit * 3);
    } catch { rows = []; }
  }
  if (rows.length === 0) {
    rows = all(`SELECT object_id,title,0 score FROM object_search_fts WHERE workspace_id=? AND (title LIKE ? OR body LIKE ? OR property_text LIKE ?) LIMIT ?`, workspaceId, `%${trimmed}%`, `%${trimmed}%`, `%${trimmed}%`, limit * 3);
  }
  const results = [];
  for (const row of rows) {
    const object = one<ObjectRow>(`SELECT o.*,t.name type_name,t.icon type_icon FROM objects o JOIN object_types t ON t.id=o.type_id WHERE o.id=?`, row.object_id);
    if (!object) continue;
    if (options.typeId && object.type_id !== options.typeId) continue;
    if (options.tag && !tagNames(object.id).some((tag) => normalizeTag(tag) === normalizeTag(options.tag!))) continue;
    const index = object.body_md.toLowerCase().indexOf(tokens[0] || trimmed.toLowerCase());
    const start = Math.max(0, index - 60);
    results.push({ id: object.id, title: object.title, typeId: object.type_id, typeName: object.type_name || 'Page', excerpt: object.body_md.slice(start, start + 220).replace(/\s+/g, ' ').trim(), score: -row.score });
    if (results.length >= limit) break;
  }
  return results;
}

// ---------------- Graph ----------------

export function buildObjectGraph(workspaceId: string, options: { focusId?: string; depth?: number; typeId?: string; tag?: string; query?: string } = {}): ObjectGraphData {
  assertWorkspace(workspaceId);
  const objects = all<ObjectRow>(`SELECT o.*,t.name type_name,t.icon type_icon FROM objects o JOIN object_types t ON t.id=o.type_id WHERE o.workspace_id=? AND o.archived_at IS NULL`, workspaceId);
  const nodes = new Map<string, ObjectGraphNode>();
  const links = new Map<string, ObjectGraphLink>();
  for (const object of objects) {
    const isCollection = Boolean(one('SELECT object_id FROM object_collections WHERE object_id=?', object.id));
    nodes.set(object.id, { id: object.id, title: object.title, type: isCollection ? 'database' : 'page', degree: 0, tags: tagNames(object.id), excerpt: object.body_md.slice(0, 180).replace(/\s+/g, ' ') });
  }
  for (const object of objects) {
    if (object.parent_id && nodes.has(object.parent_id)) {
      const key = `${object.parent_id}->${object.id}:hierarchy`;
      links.set(key, { id: key, source: object.parent_id, target: object.id, type: 'hierarchy', label: 'contains' });
    }
    for (const tag of tagNames(object.id)) {
      const tagId = `tag:${normalizeTag(tag)}`;
      if (!nodes.has(tagId)) nodes.set(tagId, { id: tagId, title: tag, type: 'tag', degree: 0 });
      const key = `${object.id}->${tagId}:tag`;
      links.set(key, { id: key, source: object.id, target: tagId, type: 'tag', label: 'tagged' });
    }
  }
  const linkRows = all<{ id: string; from_object_id: string; to_object_id: string | null; kind: string; property_id: string | null; property_name: string | null; target_heading: string | null; alias: string | null }>(
    `SELECT l.*,p.name property_name FROM object_links l LEFT JOIN object_properties p ON p.id=l.property_id WHERE l.from_object_id IN (SELECT id FROM objects WHERE workspace_id=?)`, workspaceId,
  );
  for (const link of linkRows) {
    if (!link.to_object_id || !nodes.has(link.from_object_id) || !nodes.has(link.to_object_id)) continue;
    const key = `${link.from_object_id}->${link.to_object_id}:${link.kind}:${link.property_id || ''}`;
    links.set(key, { id: key, source: link.from_object_id, target: link.to_object_id, type: link.kind === 'relation' ? 'relation' : 'wikilink', label: link.property_name || link.alias || link.target_heading || undefined });
  }
  for (const link of links.values()) { const source = nodes.get(link.source); const target = nodes.get(link.target); if (source) source.degree++; if (target) target.degree++; }
  let outputNodes = [...nodes.values()];
  let outputLinks = [...links.values()];
  if (options.focusId && nodes.has(options.focusId)) {
    const depth = Math.max(0, Math.min(5, options.depth ?? 1));
    const allowed = new Set([options.focusId]);
    for (let step = 0; step < depth; step++) for (const link of outputLinks) { if (allowed.has(link.source)) allowed.add(link.target); if (allowed.has(link.target)) allowed.add(link.source); }
    outputNodes = outputNodes.filter((node) => allowed.has(node.id));
    outputLinks = outputLinks.filter((link) => allowed.has(link.source) && allowed.has(link.target));
  }
  if (options.typeId) outputNodes = outputNodes.filter((node) => node.id.startsWith('tag:') || one('SELECT id FROM objects WHERE id=? AND type_id=?', node.id, options.typeId));
  if (options.tag) { const wanted = normalizeTag(options.tag); outputNodes = outputNodes.filter((node) => node.tags?.some((tag) => normalizeTag(tag) === wanted) || node.title.toLowerCase() === wanted); }
  if (options.query) { const q = options.query.toLowerCase(); outputNodes = outputNodes.filter((node) => node.title.toLowerCase().includes(q) || node.excerpt?.toLowerCase().includes(q)); }
  const allowed = new Set(outputNodes.map((node) => node.id));
  outputLinks = outputLinks.filter((link) => allowed.has(link.source) && allowed.has(link.target));
  return { nodes: outputNodes, links: outputLinks };
}

// ---------------- Misc ----------------

export function listWorkspaceTags(workspaceId: string): { name: string; normalized: string; objectCount: number }[] {
  return all('SELECT t.name,t.normalized,COUNT(ot.object_id) objectCount FROM tags t LEFT JOIN object_tags ot ON ot.tag_id=t.id WHERE t.workspace_id=? GROUP BY t.id ORDER BY t.normalized', workspaceId);
}
export function listReferenceCandidates(workspaceId: string, query = ''): { id: string; title: string; typeName: string }[] {
  const q = `%${query.trim()}%`;
  return all<{ id: string; title: string; typeName: string }>(`SELECT o.id,o.title,t.name typeName FROM objects o JOIN object_types t ON t.id=o.type_id WHERE o.workspace_id=? AND o.archived_at IS NULL AND (o.title LIKE ? OR ?='%%') ORDER BY o.updated_at DESC LIMIT 50`, workspaceId, q, q);
}
export function objectCounts(workspaceId: string): Record<string, number> {
  return {
    objects: num(one<{ n: number }>('SELECT COUNT(*) n FROM objects WHERE workspace_id=?', workspaceId)?.n),
    collections: num(one<{ n: number }>('SELECT COUNT(*) n FROM object_collections c JOIN objects o ON o.id=c.object_id WHERE o.workspace_id=?', workspaceId)?.n),
    links: num(one<{ n: number }>('SELECT COUNT(*) n FROM object_links l JOIN objects o ON o.id=l.from_object_id WHERE o.workspace_id=?', workspaceId)?.n),
    views: num(one<{ n: number }>('SELECT COUNT(*) n FROM object_views WHERE workspace_id=?', workspaceId)?.n),
    tags: num(one<{ n: number }>('SELECT COUNT(*) n FROM tags WHERE workspace_id=?', workspaceId)?.n),
  };
}
export { bool, num, placeholders, str };


