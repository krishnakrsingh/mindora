import type {
  CollectionRecord, PropertyDefinition, TypeDefinition, ViewConfig, ViewDefinition, ViewEdge, ViewItem, ViewQuery,
} from '../src/shared/objectTypes';
import { all, json, newId, one, parseJson, run, timestamp, transaction } from './db';
import { ConflictError, NotFoundError, ValidationError } from './services';
import {
  createObject, deleteObject, ensureBuiltinTypes, getObject, objectFromRow, ObjectRow, PropertyRow,
} from './objectCore';

interface TypeRow { id: string; workspace_id: string; name: string; icon: string | null; color: string | null; body_template_md: string | null; is_builtin: number; created_at: number; updated_at: number }
interface CollectionRow { object_id: string; subject_type_id: string | null; created_at: number; updated_at: number }
interface ViewRow { id: string; workspace_id: string; host_object_id: string | null; name: string; kind: ViewDefinition['kind']; subject_type_id: string | null; query_json: string; config_json: string; position: number; revision: number; created_at: number; updated_at: number }
interface ViewItemRow { id: string; view_id: string; kind: ViewItem['kind']; object_id: string | null; attachment_id: string | null; title: string | null; content: string | null; x: number | null; y: number | null; width: number | null; height: number | null; style_json: string; sort_order: number; created_at: number; updated_at: number }
interface ViewEdgeRow { id: string; view_id: string; from_item_id: string; to_item_id: string; label: string | null; style_json: string; created_at: number }

const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : value === undefined || value === null ? fallback : String(value));
const num = (value: unknown, fallback = 0): number => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : fallback; };

function typeFromRow(row: TypeRow): TypeDefinition {
  return { id: row.id, workspaceId: row.workspace_id, name: row.name, icon: row.icon, color: row.color, bodyTemplateMd: row.body_template_md, isBuiltin: row.is_builtin === 1, createdAt: row.created_at, updatedAt: row.updated_at };
}
function propertyFromRow(row: PropertyRow): PropertyDefinition {
  return { id: row.id, typeId: row.type_id, name: row.name, kind: row.kind as PropertyDefinition['kind'], config: parseJson(row.config_json, {}), sortOrder: row.sort_order, createdAt: row.created_at, updatedAt: row.updated_at };
}
function viewFromRow(row: ViewRow): ViewDefinition {
  return { id: row.id, workspaceId: row.workspace_id, hostObjectId: row.host_object_id, name: row.name, kind: row.kind, subjectTypeId: row.subject_type_id, query: parseJson(row.query_json, {}), config: parseJson(row.config_json, {}), position: row.position, revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at };
}
function viewItemFromRow(row: ViewItemRow): ViewItem {
  return { id: row.id, viewId: row.view_id, kind: row.kind, objectId: row.object_id, attachmentId: row.attachment_id, title: row.title, content: row.content, x: row.x, y: row.y, width: row.width, height: row.height, style: parseJson(row.style_json, {}), sortOrder: row.sort_order, createdAt: row.created_at, updatedAt: row.updated_at };
}
function viewEdgeFromRow(row: ViewEdgeRow): ViewEdge {
  return { id: row.id, viewId: row.view_id, fromItemId: row.from_item_id, toItemId: row.to_item_id, label: row.label, style: parseJson(row.style_json, {}), createdAt: row.created_at };
}
function assertWorkspace(workspaceId: string): void { if (!one('SELECT id FROM workspaces WHERE id=?', workspaceId)) throw new NotFoundError('Workspace not found'); }

// ---------------- Types ----------------

export function listTypes(workspaceId: string): TypeDefinition[] {
  assertWorkspace(workspaceId);
  return all<TypeRow>('SELECT * FROM object_types WHERE workspace_id=? ORDER BY is_builtin DESC,name COLLATE NOCASE', workspaceId).map(typeFromRow);
}
export function getType(id: string): TypeDefinition {
  const row = one<TypeRow>('SELECT * FROM object_types WHERE id=?', id);
  if (!row) throw new NotFoundError('Type not found');
  return { ...typeFromRow(row), properties: listProperties(id) };
}
export function createType(workspaceId: string, input: { name: string; icon?: string; color?: string; bodyTemplateMd?: string; id?: string }): TypeDefinition {
  assertWorkspace(workspaceId);
  const name = input.name.trim(); if (!name) throw new ValidationError('Type name is required');
  if (one('SELECT id FROM object_types WHERE workspace_id=? AND lower(name)=lower(?)', workspaceId, name)) throw new ConflictError('A type with that name already exists');
  const id = input.id || newId('type');
  run('INSERT INTO object_types(id,workspace_id,name,icon,color,body_template_md,is_builtin,created_at,updated_at) VALUES (?,?,?,?,?,?,0,?,?)', id, workspaceId, name, input.icon ?? '◈', input.color ?? '#64748b', input.bodyTemplateMd ?? null, timestamp(), timestamp());
  return getType(id);
}
export function updateType(id: string, patch: { name?: string; icon?: string | null; color?: string | null; bodyTemplateMd?: string | null }): TypeDefinition {
  const current = getType(id);
  const name = patch.name === undefined ? current.name : patch.name.trim();
  if (!name) throw new ValidationError('Type name cannot be empty');
  const conflict = one<{ id: string }>('SELECT id FROM object_types WHERE workspace_id=? AND lower(name)=lower(?) AND id<>?', current.workspaceId, name, id);
  if (conflict) throw new ConflictError('A type with that name already exists');
  run('UPDATE object_types SET name=?,icon=?,color=?,body_template_md=?,updated_at=? WHERE id=?', name, patch.icon === undefined ? current.icon ?? null : patch.icon, patch.color === undefined ? current.color ?? null : patch.color, patch.bodyTemplateMd === undefined ? current.bodyTemplateMd ?? null : patch.bodyTemplateMd, timestamp(), id);
  return getType(id);
}
export function deleteType(id: string): void {
  const type = getType(id);
  const objectCount = num(one<{ n: number }>('SELECT COUNT(*) n FROM objects WHERE type_id=?', id)?.n);
  if (objectCount > 0) throw new ValidationError(`Cannot delete type: ${objectCount} object(s) still use it`);
  const subjectCount = num(one<{ n: number }>('SELECT COUNT(*) n FROM object_collections WHERE subject_type_id=?', id)?.n);
  if (subjectCount > 0) throw new ValidationError('Cannot delete type: a collection uses it as its subject type');
  const viewCount = num(one<{ n: number }>('SELECT COUNT(*) n FROM object_views WHERE subject_type_id=?', id)?.n);
  if (viewCount > 0) throw new ValidationError('Cannot delete type: a view uses it as its subject type');
  if (type.isBuiltin && type.name === 'Page') throw new ValidationError('The built-in Page type cannot be deleted');
  run('DELETE FROM object_types WHERE id=?', id);
}

// ---------------- Properties ----------------

export function listProperties(typeId: string): PropertyDefinition[] {
  getTypeRow(typeId);
  return all<PropertyRow>('SELECT * FROM object_properties WHERE type_id=? ORDER BY sort_order,created_at', typeId).map(propertyFromRow);
}
function getTypeRow(id: string): TypeRow { const row = one<TypeRow>('SELECT * FROM object_types WHERE id=?', id); if (!row) throw new NotFoundError('Type not found'); return row; }
export function getProperty(id: string): PropertyDefinition { const row = one<PropertyRow>('SELECT * FROM object_properties WHERE id=?', id); if (!row) throw new NotFoundError('Property not found'); return propertyFromRow(row); }

export function createProperty(typeId: string, input: { name: string; kind: PropertyDefinition['kind']; config?: Record<string, unknown>; id?: string; sortOrder?: number }): PropertyDefinition {
  const type = getTypeRow(typeId);
  const name = input.name.trim(); if (!name) throw new ValidationError('Property name is required');
  if (one('SELECT id FROM object_properties WHERE type_id=? AND lower(name)=lower(?)', typeId, name)) throw new ConflictError('A property with that name already exists');
  const id = input.id || newId('prop');
  if (one('SELECT id FROM object_properties WHERE id=?', id)) throw new ConflictError('Property ID already exists');
  const config: Record<string, unknown> = { ...(input.config || {}) };
  if (['select', 'multi-select', 'status'].includes(input.kind)) {
    if (!Array.isArray(config.options)) config.options = [];
    const options = config.options as { id?: string; name?: string; color?: string }[];
    config.options = options.map((option, index) => ({ id: option.id || `opt-${index + 1}`, name: option.name || `Option ${index + 1}`, color: option.color || '#64748b' }));
  }
  if (input.kind === 'relation') {
    const target = str(config.targetTypeId, '');
    if (target) { const targetType = getTypeRow(target); if (targetType.workspace_id !== type.workspace_id) throw new ValidationError('Relation target type belongs to another workspace'); }
    if (typeof config.inversePropertyId === 'string') {
      const inverse = one<PropertyRow>('SELECT * FROM object_properties WHERE id=?', config.inversePropertyId);
      if (!inverse || inverse.kind !== 'relation') throw new ValidationError('Inverse property must be a relation in this workspace');
    }
  }
  const order = input.sortOrder ?? num(one<{ n: number }>('SELECT COUNT(*) n FROM object_properties WHERE type_id=?', typeId)?.n);
  run('INSERT INTO object_properties(id,type_id,name,kind,config_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)', id, typeId, name, input.kind, json(config), order, timestamp(), timestamp());
  return getProperty(id);
}

export function updateProperty(id: string, patch: { name?: string; config?: Record<string, unknown>; kind?: PropertyDefinition['kind']; sortOrder?: number }): PropertyDefinition {
  const current = getProperty(id);
  const nextKind = patch.kind ?? current.kind;
  if (nextKind !== current.kind) {
    const hasValues = one('SELECT object_id FROM object_property_values WHERE property_id=? LIMIT 1', id);
    const hasLinks = one('SELECT id FROM object_links WHERE property_id=? LIMIT 1', id);
    if (hasValues || hasLinks) throw new ValidationError('Cannot change a property kind while data exists; create a new property and migrate explicitly');
  }
  const name = patch.name === undefined ? current.name : patch.name.trim();
  if (!name) throw new ValidationError('Property name cannot be empty');
  if (name !== current.name && one('SELECT id FROM object_properties WHERE type_id=? AND lower(name)=lower(?) AND id<>?', current.typeId, name, id)) throw new ConflictError('A property with that name already exists');
  const config = { ...current.config, ...(patch.config || {}) };
  if (['select', 'multi-select', 'status'].includes(nextKind) && patch.config?.options !== undefined) {
    const oldOptions = (current.config.options || []) as { id: string; name: string; color: string }[];
    const nextOptions = (config.options || []) as { id: string; name: string; color: string }[];
    const removed = new Set(oldOptions.map((option) => option.id).filter((optionId) => !nextOptions.some((option) => option.id === optionId)));
    if (removed.size) {
      const rows = all<{ value_json: string }>('SELECT value_json FROM object_property_values WHERE property_id=?', id);
      const used = rows.some((row) => {
        const value = parseJson<unknown>(row.value_json, null);
        return Array.isArray(value) ? value.some((entry) => removed.has(String(entry))) : removed.has(String(value));
      });
      if (used) throw new ValidationError('Cannot remove select options that are still used by objects');
    }
  }
  if (nextKind === 'relation' && typeof config.targetTypeId === 'string') {
    const target = getTypeRow(config.targetTypeId);
    if (target.workspace_id !== getType(current.typeId).workspaceId) throw new ValidationError('Relation target type belongs to another workspace');
  }
  run('UPDATE object_properties SET name=?,kind=?,config_json=?,sort_order=?,updated_at=? WHERE id=?', name, nextKind, json(config), patch.sortOrder ?? current.sortOrder, timestamp(), id);
  if (name !== current.name) {
    const formulas = all<PropertyRow>('SELECT * FROM object_properties WHERE type_id=? AND kind=?', current.typeId, 'formula');
    for (const formula of formulas) {
      const formulaConfig = parseJson<Record<string, unknown>>(formula.config_json, {});
      const expression = str(formulaConfig.expression);
      if (!expression) continue;
      const escaped = current.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const nextExpression = expression.replace(new RegExp(`prop\\(\\s*["']${escaped}["']\\s*\\)`, 'gi'), `prop(${JSON.stringify(name)})`);
      if (nextExpression !== expression) run('UPDATE object_properties SET config_json=?,updated_at=? WHERE id=?', json({ ...formulaConfig, expression: nextExpression }), timestamp(), formula.id);
    }
  }
  return getProperty(id);
}

export function deleteProperty(id: string): void {
  const property = getProperty(id);
  const inverseDependencies = all<PropertyRow>('SELECT * FROM object_properties WHERE type_id=? AND id<>?', property.typeId, id).filter((row) => {
    const config = parseJson<Record<string, unknown>>(row.config_json, {});
    const rollup = parseJson<Record<string, unknown>>(config.rollupConfig, {});
    return config.inversePropertyId === id || rollup.relationPropertyId === id || rollup.targetPropertyId === id || config.relationPropertyId === id || config.targetPropertyId === id;
  });
  if (inverseDependencies.length) throw new ValidationError(`Cannot delete property: ${inverseDependencies.map((row) => row.name).join(', ')} depend(s) on it`);
  transaction(() => {
    cleanupViewReferences(id);
    run('DELETE FROM object_properties WHERE id=?', id);
  });
}

function cleanupViewReferences(propertyId: string): void {
  const views = all<ViewRow>('SELECT * FROM object_views');
  for (const view of views) {
    const query = parseJson<Record<string, unknown>>(view.query_json, {});
    const config = parseJson<Record<string, unknown>>(view.config_json, {});
    let changed = false;
    if (Array.isArray(query.filters)) { const next = (query.filters as Record<string, unknown>[]).filter((filter) => filter.propertyId !== propertyId); if (next.length !== query.filters.length) { query.filters = next; changed = true; } }
    if (Array.isArray(query.sorts)) { const next = (query.sorts as Record<string, unknown>[]).filter((sort) => sort.propertyId !== propertyId); if (next.length !== query.sorts.length) { query.sorts = next; changed = true; } }
    if (query.groupBy === propertyId) { delete query.groupBy; changed = true; }
    if (Array.isArray(config.visibleProperties)) { const next = (config.visibleProperties as string[]).filter((entry) => entry !== propertyId); if (next.length !== (config.visibleProperties as string[]).length) { config.visibleProperties = next; changed = true; } }
    if (Array.isArray(config.propertyOrder)) { const next = (config.propertyOrder as string[]).filter((entry) => entry !== propertyId); if (next.length !== (config.propertyOrder as string[]).length) { config.propertyOrder = next; changed = true; } }
    if (config.groupByProperty === propertyId) { delete config.groupByProperty; changed = true; }
    if (config.dateProperty === propertyId) { delete config.dateProperty; changed = true; }
    if (config.columnWidths && typeof config.columnWidths === 'object') { const widths = { ...(config.columnWidths as Record<string, number>) }; if (propertyId in widths) { delete widths[propertyId]; config.columnWidths = widths; changed = true; } }
    if (changed) run('UPDATE object_views SET query_json=?,config_json=?,updated_at=? WHERE id=?', json(query), json(config), timestamp(), view.id);
  }
}

// ---------------- Collections ----------------

export function createCollectionObject(input: { workspaceId: string; title: string; subjectTypeId?: string | null; icon?: string; description?: string; id?: string; createDefaultViews?: boolean }): { objectId: string; collection: CollectionRecord } {
  assertWorkspace(input.workspaceId);
  ensureBuiltinTypes(input.workspaceId);
  const collectionType = one<{ id: string }>('SELECT id FROM object_types WHERE workspace_id=? AND name=? LIMIT 1', input.workspaceId, 'Collection');
  if (!collectionType) throw new ValidationError('Collection type is missing');
  if (input.subjectTypeId) getType(input.subjectTypeId);
  let objectId = '';
  transaction(() => {
    const object = createObject({ id: input.id, workspaceId: input.workspaceId, typeId: collectionType.id, title: input.title, bodyMd: input.description || '', icon: input.icon || '▤' });
    objectId = object.id;
    run('INSERT INTO object_collections(object_id,subject_type_id,created_at,updated_at) VALUES (?,?,?,?)', objectId, input.subjectTypeId ?? null, timestamp(), timestamp());
    if (input.createDefaultViews !== false) {
      for (const kind of ['table', 'board', 'list', 'gallery', 'calendar', 'timeline', 'graph', 'canvas'] as const) {
        createView(objectId, { name: kind === 'graph' ? 'Relations' : kind === 'canvas' ? 'Canvas' : `${kind[0].toUpperCase()}${kind.slice(1)}`, kind });
      }
    }
  });
  const collection = one<CollectionRow>('SELECT * FROM object_collections WHERE object_id=?', objectId)!;
  return { objectId, collection: { objectId: collection.object_id, subjectTypeId: collection.subject_type_id, createdAt: collection.created_at, updatedAt: collection.updated_at } };
}

export function listCollections(workspaceId: string): { id: string; title: string; icon?: string | null; subjectTypeId?: string | null; viewCount: number; updatedAt: number }[] {
  assertWorkspace(workspaceId);
  return all<{ id: string; title: string; icon: string | null; subject_type_id: string | null; updated_at: number; view_count: number }>(
    `SELECT o.id,o.title,o.icon,c.subject_type_id,o.updated_at,(SELECT COUNT(*) FROM object_views v WHERE v.host_object_id=o.id) view_count
     FROM objects o JOIN object_collections c ON c.object_id=o.id WHERE o.workspace_id=? ORDER BY o.updated_at DESC`, workspaceId,
  ).map((row) => ({ id: row.id, title: row.title, icon: row.icon, subjectTypeId: row.subject_type_id, viewCount: row.view_count, updatedAt: row.updated_at }));
}

export function getCollection(id: string): { object: ReturnType<typeof getObject>; subjectTypeId?: string | null; subjectType?: TypeDefinition | null; views: ViewDefinition[] } {
  const object = getObject(id);
  const row = one<CollectionRow>('SELECT * FROM object_collections WHERE object_id=?', id);
  if (!row) throw new NotFoundError('Collection not found');
  return { object, subjectTypeId: row.subject_type_id, subjectType: row.subject_type_id ? getType(row.subject_type_id) : null, views: listViews(id) };
}

export function updateCollection(id: string, patch: { title?: string; description?: string; icon?: string; subjectTypeId?: string | null }): ReturnType<typeof getCollection> {
  const current = getCollection(id);
  if (patch.subjectTypeId !== undefined && patch.subjectTypeId) {
    const type = getType(patch.subjectTypeId);
    if (type.workspaceId !== current.object.workspaceId) throw new ValidationError('Subject type belongs to another workspace');
  }
  transaction(() => {
    run('UPDATE object_collections SET subject_type_id=?,updated_at=? WHERE object_id=?', patch.subjectTypeId === undefined ? current.subjectTypeId ?? null : patch.subjectTypeId, timestamp(), id);
    if (patch.title !== undefined || patch.description !== undefined || patch.icon !== undefined) {
      const body = patch.description === undefined ? current.object.bodyMd : patch.description;
      run('UPDATE objects SET title=?,body_md=?,icon=?,updated_at=?,revision=revision+1 WHERE id=?', patch.title ?? current.object.title, body, patch.icon ?? current.object.icon ?? null, timestamp(), id);
    }
  });
  return getCollection(id);
}

export function deleteCollection(id: string): void {
  const collection = getCollection(id);
  // Views cascade; member objects are never owned by the collection.
  deleteObject(collection.object.id);
}

// ---------------- Views ----------------

export function createView(hostObjectId: string | null, input: { workspaceId?: string; name: string; kind: ViewDefinition['kind']; subjectTypeId?: string | null; query?: ViewQuery; config?: ViewConfig; id?: string; position?: number }): ViewDefinition {
  let workspaceId = input.workspaceId || '';
  let subjectTypeId = input.subjectTypeId ?? null;
  if (hostObjectId) {
    const host = getObject(hostObjectId);
    workspaceId = host.workspaceId;
    const collection = one<CollectionRow>('SELECT * FROM object_collections WHERE object_id=?', hostObjectId);
    if (subjectTypeId === null && collection?.subject_type_id) subjectTypeId = collection.subject_type_id;
  }
  if (!workspaceId) throw new ValidationError('workspaceId is required for a workspace-level view');
  assertWorkspace(workspaceId);
  if (subjectTypeId) {
    const type = getType(subjectTypeId);
    if (type.workspaceId !== workspaceId) throw new ValidationError('View subject type belongs to another workspace');
  }
  const id = input.id || newId('view');
  if (one('SELECT id FROM object_views WHERE id=?', id)) throw new ConflictError('View ID already exists');
  const position = input.position ?? num(one<{ n: number }>('SELECT COUNT(*) n FROM object_views WHERE host_object_id IS ?', hostObjectId)?.n);
  const now = timestamp();
  run('INSERT INTO object_views(id,workspace_id,host_object_id,name,kind,subject_type_id,query_json,config_json,position,revision,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,1,?,?)',
    id, workspaceId, hostObjectId, input.name.trim() || 'View', input.kind, subjectTypeId, json(input.query || {}), json(input.config || {}), position, now, now);
  return getView(id);
}

export function getView(id: string): ViewDefinition {
  const row = one<ViewRow>('SELECT * FROM object_views WHERE id=?', id);
  if (!row) throw new NotFoundError('View not found');
  return viewFromRow(row);
}
export function listViews(hostObjectId: string): ViewDefinition[] {
  getObject(hostObjectId);
  return all<ViewRow>('SELECT * FROM object_views WHERE host_object_id=? ORDER BY position,created_at', hostObjectId).map(viewFromRow);
}
export function viewsForType(workspaceId: string, typeId: string): ViewDefinition[] {
  assertWorkspace(workspaceId);
  return all<ViewRow>(`SELECT DISTINCT v.* FROM object_views v LEFT JOIN object_collections c ON c.object_id=v.host_object_id WHERE v.workspace_id=? AND (v.subject_type_id=? OR c.subject_type_id=?) ORDER BY v.position,v.created_at`, workspaceId, typeId, typeId).map(viewFromRow);
}
export function viewsContainingObject(objectId: string): ViewDefinition[] {
  getObject(objectId);
  return all<ViewRow>(`SELECT DISTINCT v.* FROM object_views v JOIN object_view_items i ON i.view_id=v.id WHERE i.object_id=? ORDER BY v.position,v.created_at`, objectId).map(viewFromRow);
}
export function listAllViews(workspaceId: string, kind?: ViewDefinition['kind']): ViewDefinition[] {
  assertWorkspace(workspaceId);
  return (kind ? all<ViewRow>('SELECT * FROM object_views WHERE workspace_id=? AND kind=? ORDER BY position,created_at', workspaceId, kind) : all<ViewRow>('SELECT * FROM object_views WHERE workspace_id=? ORDER BY position,created_at', workspaceId)).map(viewFromRow);
}
export function ensureWorkspaceGraphView(workspaceId: string): ViewDefinition {
  assertWorkspace(workspaceId);
  const existing = one<ViewRow>('SELECT * FROM object_views WHERE workspace_id=? AND host_object_id IS NULL AND kind=? ORDER BY position,created_at LIMIT 1', workspaceId, 'graph');
  if (existing) return viewFromRow(existing);
  return createView(null, { workspaceId, name: 'Workspace graph', kind: 'graph' });
}
export function getGraphPositions(viewId: string): Record<string, { x: number; y: number }> {
  getView(viewId);
  const rows = all<{ object_id: string; x: number; y: number }>('SELECT object_id,x,y FROM object_view_items WHERE view_id=? AND kind=? AND object_id IS NOT NULL AND x IS NOT NULL AND y IS NOT NULL', viewId, 'object');
  return Object.fromEntries(rows.map((row) => [row.object_id, { x: row.x, y: row.y }]));
}
export function saveGraphPositions(viewId: string, positions: Record<string, { x: number; y: number }>): void {
  const view = getView(viewId);
  transaction(() => {
    const existing = all<{ id: string; object_id: string }>('SELECT id,object_id FROM object_view_items WHERE view_id=? AND kind=?', viewId, 'object');
    const byObject = new Map(existing.map((row) => [row.object_id, row.id]));
    const keep = new Set(Object.keys(positions));
    for (const row of existing) if (!keep.has(row.object_id)) run('DELETE FROM object_view_items WHERE id=?', row.id);
    for (const [objectId, position] of Object.entries(positions)) {
      const object = one<{ workspace_id: string }>('SELECT workspace_id FROM objects WHERE id=?', objectId);
      if (!object || object.workspace_id !== view.workspaceId) throw new ValidationError('Graph position references an object outside this workspace');
      const itemId = byObject.get(objectId) || newId('item');
      run(`INSERT INTO object_view_items(id,view_id,kind,object_id,x,y,width,height,style_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET x=excluded.x,y=excluded.y,updated_at=excluded.updated_at`, itemId, viewId, 'object', objectId, position.x, position.y, 180, 60, json({ graphPosition: true }), 0, timestamp(), timestamp());
    }
    run('UPDATE object_views SET revision=revision+1,updated_at=? WHERE id=?', timestamp(), viewId);
  });
}
export function listWorkspaceViews(workspaceId: string, kind?: ViewDefinition['kind']): ViewDefinition[] {
  assertWorkspace(workspaceId);
  return (kind
    ? all<ViewRow>('SELECT * FROM object_views WHERE workspace_id=? AND host_object_id IS NULL AND kind=? ORDER BY position,created_at', workspaceId, kind)
    : all<ViewRow>('SELECT * FROM object_views WHERE workspace_id=? AND host_object_id IS NULL ORDER BY position,created_at', workspaceId)).map(viewFromRow);
}
export function updateView(id: string, patch: Partial<Pick<ViewDefinition, 'name' | 'kind' | 'query' | 'config' | 'position' | 'subjectTypeId'>>, expectedRevision?: number): ViewDefinition {
  const current = getView(id);
  if (expectedRevision !== undefined && expectedRevision !== current.revision) throw new ConflictError(`Revision conflict: current view revision is ${current.revision}`);
  if (patch.subjectTypeId !== undefined && patch.subjectTypeId) {
    const type = getType(patch.subjectTypeId);
    if (type.workspaceId !== current.workspaceId) throw new ValidationError('Subject type belongs to another workspace');
  }
  run('UPDATE object_views SET name=?,kind=?,subject_type_id=?,query_json=?,config_json=?,position=?,revision=revision+1,updated_at=? WHERE id=?',
    patch.name ?? current.name, patch.kind ?? current.kind, patch.subjectTypeId === undefined ? current.subjectTypeId ?? null : patch.subjectTypeId,
    json({ ...current.query, ...(patch.query || {}) }), json({ ...current.config, ...(patch.config || {}) }), patch.position ?? current.position, timestamp(), id);
  return getView(id);
}
export function deleteView(id: string): void {
  getView(id);
  run('DELETE FROM object_views WHERE id=?', id);
}
export function duplicateView(id: string): ViewDefinition {
  const current = getView(id);
  return createView(current.hostObjectId ?? null, { workspaceId: current.workspaceId, name: `${current.name} (Copy)`, kind: current.kind, subjectTypeId: current.subjectTypeId, query: current.query, config: current.config });
}

export interface ViewQueryResult { view: ViewDefinition; objects: ReturnType<typeof getObject>[]; total: number; limit: number; offset: number; hasMore: boolean }
export function queryView(id: string, overrides: ViewQuery = {}): ViewQueryResult {
  const view = getView(id);
  const collection = view.hostObjectId ? one<CollectionRow>('SELECT * FROM object_collections WHERE object_id=?', view.hostObjectId) : undefined;
  const subjectTypeId = str(overrides.subjectTypeId, '') || view.subjectTypeId || collection?.subject_type_id || '';
  const query: ViewQuery = { ...view.query, ...overrides };
  const clauses = ['o.workspace_id=?'];
  const params: unknown[] = [view.workspaceId];
  if (subjectTypeId) { clauses.push('o.type_id=?'); params.push(subjectTypeId); }
  if (query.includeArchived !== true) clauses.push('o.archived_at IS NULL');
  const search = str(query.search, '').trim();
  if (search) { clauses.push('(o.title LIKE ? OR o.body_md LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }
  const filters = Array.isArray(query.filters) ? query.filters : [];
  for (const filter of filters) {
    const propertyId = str(filter.propertyId, '');
    if (!propertyId) continue;
    const property = one<PropertyRow>('SELECT * FROM object_properties WHERE id=?', propertyId);
    if (!property) throw new ValidationError(`Filter references an unknown property: ${propertyId}`);
    if (property.kind === 'relation') {
      if (filter.operator === 'is_empty') { clauses.push('NOT EXISTS (SELECT 1 FROM object_links l WHERE l.from_object_id=o.id AND l.property_id=?)'); params.push(propertyId); }
      else if (filter.operator === 'not_empty') { clauses.push('EXISTS (SELECT 1 FROM object_links l WHERE l.from_object_id=o.id AND l.property_id=?)'); params.push(propertyId); }
      else { const targets = Array.isArray(filter.value) ? filter.value.map(String) : filter.value ? [String(filter.value)] : []; if (targets.length) { clauses.push(`EXISTS (SELECT 1 FROM object_links l WHERE l.from_object_id=o.id AND l.property_id=? AND l.to_object_id IN (${targets.map(() => '?').join(',')}))`); params.push(propertyId, ...targets); } }
      continue;
    }
    const value = filter.value;
    const jsonValue = JSON.stringify(value);
    const op = filter.operator;
    const prefix = 'EXISTS (SELECT 1 FROM object_property_values v WHERE v.object_id=o.id AND v.property_id=? AND ';
    if (op === 'is_empty') { clauses.push(prefix + "(v.value_json IS NULL OR v.value_json='null' OR v.value_json='\"\"' OR v.value_json='[]'))"); params.push(propertyId); }
    else if (op === 'not_empty') { clauses.push(prefix + "(v.value_json IS NOT NULL AND v.value_json NOT IN ('null','\"\"','[]')))"); params.push(propertyId); }
    else if (op === 'checked') { clauses.push(prefix + 'v.value_bool=1)'); params.push(propertyId); }
    else if (op === 'unchecked') { clauses.push(prefix + '(v.value_bool=0 OR v.value_bool IS NULL))'); params.push(propertyId); }
    else if (op === 'contains') { clauses.push(prefix + '(v.value_text LIKE ? OR v.value_json LIKE ?))'); params.push(propertyId, `%${str(value)}%`, `%${str(value)}%`); }
    else if (op === 'equals') { clauses.push(prefix + '(v.value_json=? OR v.value_text=? OR v.value_number=? OR v.value_date=?))'); params.push(propertyId, jsonValue, str(value), Number.isFinite(Number(value)) ? Number(value) : -1, str(value)); }
    else if (op === 'not_equals') { clauses.push('NOT ' + prefix + '(v.value_json=? OR v.value_text=?))'); params.push(propertyId, jsonValue, str(value)); }
    else if (op === 'greater_than') { clauses.push(prefix + '(v.value_number > ? OR v.value_date > ? OR v.value_text > ?))'); params.push(propertyId, Number(value), str(value), str(value)); }
    else if (op === 'less_than') { clauses.push(prefix + '(v.value_number < ? OR v.value_date < ? OR v.value_text < ?))'); params.push(propertyId, Number(value), str(value), str(value)); }
    else throw new ValidationError(`Unsupported filter operator: ${op}`);
  }
  const where = clauses.join(' AND ');
  const total = num(one<{ n: number }>(`SELECT COUNT(*) n FROM objects o WHERE ${where}`, ...params)?.n);
  const sorts = Array.isArray(query.sorts) ? query.sorts : [];
  const orderParts: string[] = [];
  const orderParams: unknown[] = [];
  for (const sort of sorts) {
    if (!sort.propertyId) continue;
    const property = one<PropertyRow>('SELECT * FROM object_properties WHERE id=?', sort.propertyId);
    if (!property) throw new ValidationError(`Sort references an unknown property: ${sort.propertyId}`);
    const direction = sort.direction === 'asc' ? 'ASC' : 'DESC';
    if (property.kind === 'relation') {
      orderParts.push(`(SELECT COUNT(*) FROM object_links l WHERE l.from_object_id=o.id AND l.property_id=?) ${direction}`);
      orderParams.push(property.id);
    } else {
      orderParts.push(`(SELECT COALESCE(v.value_number,v.value_date,v.value_text,v.value_json) FROM object_property_values v WHERE v.object_id=o.id AND v.property_id=?) ${direction}`);
      orderParams.push(property.id);
    }
  }
  orderParts.push('o.updated_at DESC', 'o.id ASC');
  const limit = Math.max(1, Math.min(500, num(query.limit, 100)));
  const offset = Math.max(0, num(query.offset, 0));
  const rows = all<ObjectRow>(`SELECT o.*,t.name type_name,t.icon type_icon FROM objects o JOIN object_types t ON t.id=o.type_id WHERE ${where} ORDER BY ${orderParts.join(', ')} LIMIT ? OFFSET ?`, ...params, ...orderParams, limit, offset);
  return { view, objects: rows.map(objectFromRow), total, limit, offset, hasMore: offset + rows.length < total };
}

// ---------------- Persisted visual layout ----------------

export function listViewItems(viewId: string): ViewItem[] {
  getView(viewId);
  return all<ViewItemRow>('SELECT * FROM object_view_items WHERE view_id=? ORDER BY sort_order,created_at', viewId).map(viewItemFromRow);
}
export function listViewEdges(viewId: string): ViewEdge[] {
  getView(viewId);
  return all<ViewEdgeRow>('SELECT * FROM object_view_edges WHERE view_id=? ORDER BY created_at', viewId).map(viewEdgeFromRow);
}

export function saveViewLayout(viewId: string, input: { items: ViewItem[]; edges?: ViewEdge[]; viewport?: { x: number; y: number; zoom: number }; expectedRevision?: number }): { view: ViewDefinition; items: ViewItem[]; edges: ViewEdge[] } {
  const view = getView(viewId);
  if (input.expectedRevision !== undefined && input.expectedRevision !== view.revision) throw new ConflictError(`Revision conflict: current view revision is ${view.revision}`);
  transaction(() => {
    run('DELETE FROM object_view_edges WHERE view_id=?', viewId);
    run('DELETE FROM object_view_items WHERE view_id=?', viewId);
    const now = timestamp();
    const itemIds = new Set<string>();
    input.items.forEach((item, index) => {
      const itemId = item.id || newId('item');
      if (itemIds.has(itemId)) throw new ValidationError('Duplicate view item ID');
      itemIds.add(itemId);
      if (item.kind === 'object') {
        const object = one<{ workspace_id: string }>('SELECT workspace_id FROM objects WHERE id=?', item.objectId || '');
        if (!object || object.workspace_id !== view.workspaceId) throw new ValidationError('View item object is missing or in another workspace');
      }
      if (item.kind === 'attachment') {
        const attachment = one<{ workspace_id: string }>('SELECT workspace_id FROM attachments WHERE id=?', item.attachmentId || '');
        if (!attachment || attachment.workspace_id !== view.workspaceId) throw new ValidationError('View item attachment is missing or in another workspace');
      }
      run('INSERT INTO object_view_items(id,view_id,kind,object_id,attachment_id,title,content,x,y,width,height,style_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        itemId, viewId, item.kind, item.kind === 'object' ? item.objectId ?? null : null, item.kind === 'attachment' ? item.attachmentId ?? null : null, item.title ?? null, item.content ?? null, item.x ?? null, item.y ?? null, item.width ?? null, item.height ?? null, json(item.style || {}), item.sortOrder ?? index, item.createdAt || now, now);
    });
    for (const edge of input.edges || []) {
      if (!itemIds.has(edge.fromItemId) || !itemIds.has(edge.toItemId)) throw new ValidationError('View edge references a missing item');
      run('INSERT INTO object_view_edges(id,view_id,from_item_id,to_item_id,label,style_json,created_at) VALUES (?,?,?,?,?,?,?)', edge.id || newId('edge'), viewId, edge.fromItemId, edge.toItemId, edge.label ?? null, json(edge.style || {}), now);
    }
    const config = input.viewport ? { ...view.config, viewport: input.viewport } : view.config;
    run('UPDATE object_views SET config_json=?,revision=revision+1,updated_at=? WHERE id=?', json(config), now, viewId);
  });
  return { view: getView(viewId), items: listViewItems(viewId), edges: listViewEdges(viewId) };
}

export function addViewItem(viewId: string, item: Omit<ViewItem, 'id' | 'viewId' | 'createdAt' | 'updatedAt' | 'sortOrder'>): ViewItem {
  const current = listViewItems(viewId);
  const saved = saveViewLayout(viewId, { items: [...current, { ...item, id: newId('item'), viewId, sortOrder: current.length, createdAt: timestamp(), updatedAt: timestamp() }], edges: listViewEdges(viewId), expectedRevision: getView(viewId).revision });
  return saved.items[saved.items.length - 1];
}

export function deleteViewItem(viewId: string, itemId: string): void {
  const view = getView(viewId);
  const items = listViewItems(viewId).filter((item) => item.id !== itemId);
  const edges = listViewEdges(viewId).filter((edge) => edge.fromItemId !== itemId && edge.toItemId !== itemId);
  saveViewLayout(viewId, { items, edges, expectedRevision: view.revision });
}

// ---------------- Invariants / diagnostics ----------------

export function checkObjectModelIntegrity(workspaceId: string): { ok: boolean; problems: string[] } {
  assertWorkspace(workspaceId);
  const problems: string[] = [];
  for (const row of all<{ id: string }>('SELECT id FROM objects WHERE workspace_id=?', workspaceId)) {
    const object = one<ObjectRow>('SELECT * FROM objects WHERE id=?', row.id)!;
    if (!one('SELECT id FROM object_types WHERE id=?', object.type_id)) problems.push(`Object ${object.id} has a missing type`);
    if (object.parent_id && !one('SELECT id FROM objects WHERE id=?', object.parent_id)) problems.push(`Object ${object.id} has a missing parent`);
  }
  for (const row of all<{ property_id: string; object_id: string }>('SELECT v.property_id,v.object_id FROM object_property_values v JOIN objects o ON o.id=v.object_id WHERE o.workspace_id=?', workspaceId)) {
    if (!one('SELECT id FROM object_properties WHERE id=?', row.property_id)) problems.push(`Value for object ${row.object_id} references a missing property`);
  }
  for (const row of all<{ id: string; from_object_id: string; to_object_id: string | null; property_id: string | null }>('SELECT l.* FROM object_links l JOIN objects o ON o.id=l.from_object_id WHERE o.workspace_id=?', workspaceId)) {
    if (!one('SELECT id FROM objects WHERE id=?', row.from_object_id)) problems.push(`Link ${row.id} has a missing source`);
    if (row.to_object_id && !one('SELECT id FROM objects WHERE id=?', row.to_object_id)) problems.push(`Link ${row.id} has a missing target`);
    if (row.property_id && !one('SELECT id FROM object_properties WHERE id=?', row.property_id)) problems.push(`Link ${row.id} has a missing property`);
  }
  for (const row of all<{ id: string; object_id: string }>('SELECT id,object_id FROM object_view_items WHERE kind=?', 'object')) {
    if (!one('SELECT id FROM objects WHERE id=?', row.object_id)) problems.push(`View item ${row.id} references a missing object`);
  }
  return { ok: problems.length === 0, problems };
}
