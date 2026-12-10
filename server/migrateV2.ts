import { createHash } from 'node:crypto';
import { copyFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import type { MigrationReport } from '../src/shared/objectTypes';
import { all, BACKUPS_DIR, DB_PATH, db, json, newId, one, parseJson, run, timestamp, transaction } from './db';
import {
  addAlias, ensureBuiltinTypes, manualTags, rebuildBodyLinks, rebuildObjectChunks, reindexObject, syncObjectTags,
} from './objectCore';

type Row = Record<string, unknown>;
interface MapEntry { targetKind: string; targetId: string; status: string }
export interface V2MigrationResult {
  ok: boolean;
  alreadyMigrated: boolean;
  report: MigrationReport;
  backupPath?: string;
}

const sha256 = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : value === undefined || value === null ? fallback : String(value));
const num = (value: unknown, fallback = 0): number => { const n = Number(value); return Number.isFinite(n) ? n : fallback; };
const mapKey = (kind: string, id: string): string => `${kind}\u0000${id}`;
const mapCache = new Map<string, MapEntry>();

function mapping(kind: string, id: string): MapEntry | undefined {
  const key = mapKey(kind, id);
  if (mapCache.has(key)) return mapCache.get(key);
  const row = one<{ target_kind: string; target_id: string; status: string }>('SELECT target_kind,target_id,status FROM legacy_id_map WHERE legacy_kind=? AND legacy_id=?', kind, id);
  if (!row) return undefined;
  const entry = { targetKind: row.target_kind, targetId: row.target_id, status: row.status };
  mapCache.set(key, entry);
  return entry;
}

function putMapping(kind: string, id: string, targetKind: string, targetId: string, status = 'preserved', note?: string, meta?: unknown): MapEntry {
  const key = mapKey(kind, id);
  run('INSERT OR IGNORE INTO legacy_id_map(legacy_kind,legacy_id,target_kind,target_id,status,note,legacy_meta_json,created_at) VALUES (?,?,?,?,?,?,?,?)',
    kind, id, targetKind, targetId, status, note ?? null, meta === undefined ? null : json(meta), timestamp());
  const row = one<{ target_kind: string; target_id: string; status: string }>('SELECT target_kind,target_id,status FROM legacy_id_map WHERE legacy_kind=? AND legacy_id=?', kind, id)!;
  const entry = { targetKind: row.target_kind, targetId: row.target_id, status: row.status };
  mapCache.set(key, entry);
  return entry;
}

function objectExists(id: string): boolean { return Boolean(one('SELECT id FROM objects WHERE id=?', id)); }
function chooseObjectId(preferred: string, prefix: string): string { return preferred && !objectExists(preferred) ? preferred : newId(prefix); }
function chooseSimpleId(table: string, preferred: string, prefix: string): string {
  return preferred && !one(`SELECT id FROM ${table} WHERE id=?`, preferred) ? preferred : newId(prefix);
}

function legacySummary(): unknown {
  const tables = ['workspaces', 'pages', 'databases', 'properties', 'database_views', 'records', 'record_values', 'record_relations', 'canvases', 'canvas_nodes', 'canvas_edges', 'conversations', 'messages', 'attachments', 'tags', 'page_tags', 'page_revisions', 'wikilinks'];
  return tables.map((table) => {
    try { const row = one<{ n: number; m: number }>(`SELECT COUNT(*) n,COALESCE(MAX(rowid),0) m FROM ${table}`); return [table, row?.n ?? 0, row?.m ?? 0]; } catch { return [table, 0, 0]; }
  });
}

function createConsistentBackup(): string | undefined {
  if (DB_PATH === ':memory:') return undefined;
  const file = path.join(BACKUPS_DIR, `pre-v2-${new Date().toISOString().replace(/[:.]/g, '-')}-${newId('backup').slice(-8)}.sqlite`);
  try {
    dbExec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  } catch {
    try { copyFileSync(DB_PATH, file); } catch { return undefined; }
  }
  return existsSync(file) ? file : undefined;
}
function dbExec(sql: string): void { db.exec(sql); }

function mapPropertyKind(type: string): string | null {
  if (type === 'title') return null;
  const allowed = new Set(['text','rich-text','number','checkbox','select','multi-select','status','date','url','email','phone','relation','formula','rollup']);
  return allowed.has(type) ? type : 'text';
}

function remapPropertyId(propertyId: string, sourceDatabaseId: string | undefined, propertyMaps: Map<string, string>, uniquePropertyMap: Map<string, string>): string | undefined {
  if (sourceDatabaseId) { const direct = propertyMaps.get(`${sourceDatabaseId}:${propertyId}`); if (direct) return direct; }
  return uniquePropertyMap.get(propertyId);
}

function remapViewConfig(value: unknown, sourceDatabaseId: string, propertyMaps: Map<string, string>, uniquePropertyMap: Map<string, string>): unknown {
  if (Array.isArray(value)) return value.map((entry) => remapViewConfig(entry, sourceDatabaseId, propertyMaps, uniquePropertyMap));
  if (!value || typeof value !== 'object') return value;
  const output: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (typeof child === 'string' && /property|groupby|date|sort|filter/i.test(key)) {
      output[key] = remapPropertyId(child, sourceDatabaseId, propertyMaps, uniquePropertyMap) || child;
    } else if (Array.isArray(child) && /property|visible|order/i.test(key)) {
      output[key] = child.map((entry) => typeof entry === 'string' ? remapPropertyId(entry, sourceDatabaseId, propertyMaps, uniquePropertyMap) || entry : remapViewConfig(entry, sourceDatabaseId, propertyMaps, uniquePropertyMap));
    } else if (key === 'columnWidths' && child && typeof child === 'object') {
      output[key] = Object.fromEntries(Object.entries(child as Record<string, unknown>).map(([propId, width]) => [remapPropertyId(propId, sourceDatabaseId, propertyMaps, uniquePropertyMap) || propId, width]));
    } else if (key === 'rollupConfig' && child && typeof child === 'object') {
      const rollup = { ...(child as Record<string, unknown>) };
      for (const rollupKey of ['relationPropertyId', 'targetPropertyId']) if (typeof rollup[rollupKey] === 'string') rollup[rollupKey] = remapPropertyId(rollup[rollupKey] as string, sourceDatabaseId, propertyMaps, uniquePropertyMap) || rollup[rollupKey];
      output[key] = rollup;
    } else {
      output[key] = remapViewConfig(child, sourceDatabaseId, propertyMaps, uniquePropertyMap);
    }
  }
  return output;
}

function normaliseOption(propertyId: string, raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const property = one<{ config_json: string }>('SELECT config_json FROM object_properties WHERE id=?', propertyId);
  if (!property) return null;
  const config = parseJson<Record<string, unknown>>(property.config_json, {});
  const options = Array.isArray(config.options) ? config.options as { id: string; name: string; color?: string }[] : [];
  const text = str(raw);
  const found = options.find((option) => option.id === text || option.name.toLowerCase() === text.toLowerCase());
  if (found) return found.id;
  const option = { id: `opt-${newId('option').slice(-12)}`, name: text, color: '#64748b' };
  options.push(option);
  run('UPDATE object_properties SET config_json=?,updated_at=? WHERE id=?', json({ ...config, options }), timestamp(), propertyId);
  return option.id;
}

function typedColumns(kind: string, value: unknown): { text: string | null; number: number | null; date: string | null; bool: number | null } {
  if (value === null || value === undefined) return { text: null, number: null, date: null, bool: null };
  if (kind === 'number' && typeof value === 'number' && Number.isFinite(value)) return { text: null, number: value, date: null, bool: null };
  if (kind === 'checkbox' && typeof value === 'boolean') return { text: null, number: null, date: null, bool: value ? 1 : 0 };
  if (kind === 'date' && typeof value === 'string') return { text: null, number: null, date: value, bool: null };
  return { text: typeof value === 'string' ? value : JSON.stringify(value), number: null, date: null, bool: null };
}

export function migrateToObjectModel(options: { workspaceIds?: string[]; force?: boolean } = {}): V2MigrationResult {
  const fingerprint = sha256(JSON.stringify(legacySummary()));
  const previous = one<{ id: string; status: string; stats_json: string; reconciliation_json: string; backup_path: string | null; started_at: number; finished_at: number | null }>(
    'SELECT * FROM migration_reports WHERE source_fingerprint=? ORDER BY started_at DESC LIMIT 1', fingerprint,
  );
  if (previous?.status === 'completed' && !options.force) {
    const report: MigrationReport = { id: previous.id, sourceFingerprint: fingerprint, startedAt: previous.started_at, finishedAt: previous.finished_at, status: 'already-migrated', stats: parseJson(previous.stats_json, {}), reconciliation: parseJson(previous.reconciliation_json, { ambiguousMerges: [], warnings: [], conflicts: [] }), backupPath: previous.backup_path };
    return { ok: true, alreadyMigrated: true, report, backupPath: previous.backup_path || undefined };
  }

  const backupPath = createConsistentBackup();
  const reportId = newId('migration');
  const startedAt = timestamp();
  run('INSERT INTO migration_reports(id,source_fingerprint,started_at,status,stats_json,reconciliation_json,backup_path) VALUES (?,?,?,?,?,?,?)', reportId, fingerprint, startedAt, 'running', '{}', '{}', backupPath ?? null);

  const stats: Record<string, number> = {};
  const bump = (key: string, amount = 1): void => { stats[key] = (stats[key] || 0) + amount; };
  const reconciliation: MigrationReport['reconciliation'] = { ambiguousMerges: [], warnings: [], conflicts: [] };
  const warn = (message: string): void => { if (reconciliation.warnings.length < 200) reconciliation.warnings.push(message); };
  const conflict = (kind: string, id: string, detail: string): void => { if (reconciliation.conflicts.length < 500) reconciliation.conflicts.push({ legacyKind: kind, legacyId: id, detail }); };

  let fatal: string | undefined;
  try {
    transaction(() => {
      const workspaceRows = all<Row>('SELECT * FROM workspaces');
      const workspaceIds = new Set<string>();
      for (const row of workspaceRows) workspaceIds.add(str(row.id));
      for (const table of ['pages', 'databases', 'canvases']) for (const row of all<Row>(`SELECT workspace_id FROM ${table}`)) if (row.workspace_id) workspaceIds.add(str(row.workspace_id));
      const selected = options.workspaceIds ? [...workspaceIds].filter((id) => options.workspaceIds!.includes(id)) : [...workspaceIds];
      for (const workspaceId of selected) {
        if (!one('SELECT id FROM workspaces WHERE id=?', workspaceId)) {
          run('INSERT INTO workspaces(id,name,description,icon,created_at,updated_at,revision) VALUES (?,?,?,?,?,?,1)', workspaceId, 'Migrated workspace', 'Created by the v2 object migration', '🧠', timestamp(), timestamp());
          warn(`Created a workspace row for legacy workspace ${workspaceId}`);
        }
        ensureBuiltinTypes(workspaceId);
      }

      const dbTypeMap = new Map<string, string>();
      const dbObjectMap = new Map<string, string>();
      const propertyMaps = new Map<string, string>();
      const uniquePropertyMap = new Map<string, string>();
      const legacyPropertyById = new Map<string, Row[]>();
      const pageObjectMap = new Map<string, string>();
      const recordObjectMap = new Map<string, string>();
      const recordDatabaseMap = new Map<string, string>();
      const canvasObjectMap = new Map<string, string>();
      const canvasViewMap = new Map<string, string>();
      const canvasNodeMap = new Map<string, string>();

      const databases = all<Row>('SELECT * FROM databases ORDER BY created_at,id').filter((row) => selected.includes(str(row.workspace_id)));
      // Pre-allocate type and collection object IDs.
      for (const database of databases) {
        const databaseId = str(database.id);
        const workspaceId = str(database.workspace_id);
        const typeMap = mapping('database_type', databaseId);
        const typeId = typeMap ? typeMap.targetId : (() => {
          let candidate = `type-${databaseId}`;
          if (one('SELECT id FROM object_types WHERE id=?', candidate)) candidate = newId('type');
          run('INSERT INTO object_types(id,workspace_id,name,icon,color,is_builtin,created_at,updated_at) VALUES (?,?,?,?,?,0,?,?)', candidate, workspaceId, str(database.title, 'Collection type'), str(database.icon, '◈'), '#64748b', num(database.created_at, timestamp()), num(database.updated_at, timestamp()));
          putMapping('database_type', databaseId, 'type', candidate, 'preserved');
          return candidate;
        })();
        dbTypeMap.set(databaseId, typeId);
        const objectMap = mapping('database', databaseId);
        const objectId = objectMap ? objectMap.targetId : (() => {
          const candidate = chooseObjectId(databaseId, 'collection');
          const collectionType = one<{ id: string }>('SELECT id FROM object_types WHERE workspace_id=? AND name=? LIMIT 1', workspaceId, 'Collection');
          if (!collectionType) throw new Error('Collection type missing');
          run('INSERT INTO objects(id,workspace_id,type_id,title,body_md,icon,parent_id,created_at,updated_at,revision,metadata_json) VALUES (?,?,?,?,?,?,?,?,?,1,?)',
            candidate, workspaceId, collectionType.id, str(database.title, 'Collection'), str(database.description, ''), str(database.icon, '▤'), null, num(database.created_at, timestamp()), num(database.updated_at, timestamp()), json({ legacyDatabaseId: databaseId }));
          run('INSERT OR IGNORE INTO object_collections(object_id,subject_type_id,created_at,updated_at) VALUES (?,?,?,?)', candidate, typeId, timestamp(), timestamp());
          putMapping('database', databaseId, 'object', candidate, 'preserved');
          return candidate;
        })();
        dbObjectMap.set(databaseId, objectId);
        const properties = all<Row>('SELECT * FROM properties WHERE database_id=? ORDER BY sort_order,created_at', databaseId);
        for (const property of properties) {
          const propertyId = str(property.id);
          if (!legacyPropertyById.has(propertyId)) legacyPropertyById.set(propertyId, []);
          legacyPropertyById.get(propertyId)!.push(property);
          if (str(property.type) === 'title') {
            putMapping('property', `${databaseId}:${propertyId}`, 'system', 'object.title', 'preserved', 'Title is object.title in v2');
            continue;
          }
          const existing = mapping('property', `${databaseId}:${propertyId}`);
          let target = existing?.targetId;
          if (!target) {
            target = !one('SELECT id FROM object_properties WHERE id=?', propertyId) ? propertyId : newId('prop');
            putMapping('property', `${databaseId}:${propertyId}`, 'property', target, 'preserved');
          }
          propertyMaps.set(`${databaseId}:${propertyId}`, target);
          const currentUnique = uniquePropertyMap.get(propertyId);
          if (currentUnique === undefined && !uniquePropertyMap.has(propertyId)) uniquePropertyMap.set(propertyId, target);
          else if (currentUnique !== target) uniquePropertyMap.delete(propertyId);
        }
      }

      // Page objects.
      const pages = all<Row>('SELECT * FROM pages ORDER BY created_at,id').filter((row) => selected.includes(str(row.workspace_id)));
      for (const page of pages) {
        const pageId = str(page.id);
        const workspaceId = str(page.workspace_id);
        const existingMap = mapping('page', pageId);
        if (existingMap) { pageObjectMap.set(pageId, existingMap.targetId); continue; }
        const candidate = chooseObjectId(pageId, 'page');
        const pageType = one<{ id: string }>('SELECT id FROM object_types WHERE workspace_id=? AND name=? LIMIT 1', workspaceId, 'Page');
        if (!pageType) throw new Error('Page type missing');
        const metadata = { legacyPageId: pageId, legacyCoverImage: page.cover_image ? str(page.cover_image) : undefined };
        run('INSERT INTO objects(id,workspace_id,type_id,title,body_md,icon,parent_id,created_at,updated_at,archived_at,revision,is_favorite,metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
          candidate, workspaceId, pageType.id, str(page.title, 'Untitled'), str(page.content, ''), str(page.icon, '📄'), null, num(page.created_at, timestamp()), num(page.updated_at, timestamp()), page.archived_at ? num(page.archived_at) : null, num(page.revision, 1), page.is_favorite ? 1 : 0, json(metadata));
        addAlias(candidate, str(page.title, 'Untitled'), 'legacy-title');
        putMapping('page', pageId, 'object', candidate, candidate === pageId ? 'preserved' : 'remapped', candidate === pageId ? undefined : 'Object ID collision', { createdAt: page.created_at, updatedAt: page.updated_at, title: page.title });
        pageObjectMap.set(pageId, candidate);
        bump('pages');
      }
      for (const page of pages) {
        const pageId = str(page.id); const objectId = pageObjectMap.get(pageId); if (!objectId) continue;
        const parentId = str(page.parent_id);
        if (parentId && pageObjectMap.has(parentId)) run('UPDATE objects SET parent_id=? WHERE id=?', pageObjectMap.get(parentId), objectId);
      }

      // Record merge decisions are made before record objects are inserted.
      const records = all<Row>('SELECT * FROM records ORDER BY created_at,id').filter((row) => {
        const database = one<Row>('SELECT workspace_id FROM databases WHERE id=?', str(row.database_id));
        return database && selected.includes(str(database.workspace_id));
      });
      const recordsByPage = new Map<string, Row[]>();
      for (const record of records) { const pageId = str(record.page_id); if (pageId && pageObjectMap.has(pageId)) { if (!recordsByPage.has(pageId)) recordsByPage.set(pageId, []); recordsByPage.get(pageId)!.push(record); } }
      const mergeDecisions = new Map<string, { merge: boolean; pageId: string; records: Row[]; reason?: string }>();
      for (const [pageId, group] of recordsByPage) {
        const page = pages.find((entry) => str(entry.id) === pageId);
        const databaseIds = [...new Set(group.map((record) => str(record.database_id)))];
        if (group.length === 1) mergeDecisions.set(str(group[0].id), { merge: true, pageId, records: group });
        else {
          for (const record of group) mergeDecisions.set(str(record.id), { merge: false, pageId, records: group, reason: 'multiple records reference one page' });
          reconciliation.ambiguousMerges.push({ pageId, pageTitle: str(page?.title, 'Untitled'), recordIds: group.map((record) => str(record.id)), databaseIds, reason: 'multiple records reference one page; none were auto-merged' });
        }
      }

      // Collection objects, properties, views.
      for (const database of databases) {
        const databaseId = str(database.id); const workspaceId = str(database.workspace_id); const typeId = dbTypeMap.get(databaseId)!; const collectionObjectId = dbObjectMap.get(databaseId)!;
        const properties = all<Row>('SELECT * FROM properties WHERE database_id=? ORDER BY sort_order,created_at', databaseId);
        for (const property of properties) {
          const legacyId = `${databaseId}:${str(property.id)}`; const target = propertyMaps.get(legacyId);
          if (!target) continue;
          if (one('SELECT id FROM object_properties WHERE id=?', target)) continue;
          const kind = mapPropertyKind(str(property.type));
          if (!kind) continue;
          const config = parseJson<Record<string, unknown>>(property.config_json, {});
          if (config.targetDatabaseId) { const targetType = dbTypeMap.get(str(config.targetDatabaseId)); if (targetType) config.targetTypeId = targetType; delete config.targetDatabaseId; }
          if (config.inversePropertyId) { const inverse = remapPropertyId(str(config.inversePropertyId), databaseId, propertyMaps, uniquePropertyMap); if (inverse) config.inversePropertyId = inverse; }
          if (config.rollupConfig && typeof config.rollupConfig === 'object') {
            const rollup = { ...(config.rollupConfig as Record<string, unknown>) };
            for (const key of ['relationPropertyId', 'targetPropertyId']) if (typeof rollup[key] === 'string') { const mapped = remapPropertyId(rollup[key] as string, databaseId, propertyMaps, uniquePropertyMap); if (mapped) rollup[key] = mapped; }
            config.rollupConfig = rollup;
          }
          run('INSERT INTO object_properties(id,type_id,name,kind,config_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)', target, typeId, str(property.name, 'Property'), kind, json(config), num(property.sort_order), num(property.created_at, timestamp()), num(property.updated_at, timestamp()));
          bump('properties');
        }
        const views = all<Row>('SELECT * FROM database_views WHERE database_id=? ORDER BY position,created_at', databaseId);
        const activeViewId = str(database.active_view_id);
        for (const view of views) {
          const legacyViewId = str(view.id);
          const existing = mapping('view', `${databaseId}:${legacyViewId}`);
          if (existing) continue;
          const targetViewId = chooseSimpleId('object_views', legacyViewId, 'view');
          const config = remapViewConfig(parseJson<Record<string, unknown>>(view.config_json, {}), databaseId, propertyMaps, uniquePropertyMap) as Record<string, unknown>;
          const kind = str(view.type, 'table');
          const position = legacyViewId === activeViewId ? -1 : num(view.position);
          run('INSERT INTO object_views(id,workspace_id,host_object_id,name,kind,subject_type_id,query_json,config_json,position,revision,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,1,?,?)',
            targetViewId, workspaceId, collectionObjectId, str(view.name, 'View'), ['table','board','list','gallery','calendar','timeline'].includes(kind) ? kind : 'table', null, '{}', json(config), position, num(view.created_at, timestamp()), num(view.updated_at, timestamp()));
          putMapping('view', `${databaseId}:${legacyViewId}`, 'view', targetViewId, targetViewId === legacyViewId ? 'preserved' : 'remapped');
          bump('views');
        }
      }

      // Record objects and merged values.
      const recordValues = all<Row>('SELECT * FROM record_values');
      for (const record of records) {
        const recordId = str(record.id); const databaseId = str(record.database_id); const typeId = dbTypeMap.get(databaseId); if (!typeId) continue; recordDatabaseMap.set(recordId, databaseId);
        const existingMap = mapping('record', recordId);
        const decision = mergeDecisions.get(recordId);
        if (existingMap) { recordObjectMap.set(recordId, existingMap.targetId); continue; }
        let objectId: string;
        if (decision?.merge) {
          objectId = pageObjectMap.get(decision.pageId)!;
          const page = pages.find((entry) => str(entry.id) === decision.pageId)!;
          run(`UPDATE objects SET type_id=?, title=CASE WHEN trim(title)='' THEN ? ELSE title END, body_md=CASE WHEN trim(body_md)='' THEN ? ELSE body_md END,
               icon=COALESCE(icon,?), parent_id=COALESCE(parent_id,?), created_at=MIN(created_at,?), updated_at=MAX(updated_at,?), revision=revision+1 WHERE id=?`,
            typeId, str(record.title, 'Untitled'), str(page.content, ''), str(page.icon, '◈'), null, num(record.created_at, timestamp()), num(record.updated_at, timestamp()), objectId);
          addAlias(objectId, str(record.title, 'Untitled'), 'legacy-record-title');
          putMapping('record', recordId, 'object', objectId, 'merged', 'Record merged into its unambiguous page object', { pageId: decision.pageId, databaseId, createdAt: record.created_at, updatedAt: record.updated_at, title: record.title });
          bump('mergedRecords');
        } else {
          const candidate = chooseObjectId(recordId, 'record');
          const metadata = { legacyRecordId: recordId, legacyPageId: record.page_id ?? undefined, databaseId };
          run('INSERT INTO objects(id,workspace_id,type_id,title,body_md,icon,parent_id,created_at,updated_at,revision,metadata_json) VALUES (?,?,?,?,?,?,?,?,?,1,?)',
            candidate, str(record.workspace_id, (one<Row>('SELECT workspace_id FROM databases WHERE id=?', databaseId)?.workspace_id as string) || ''), typeId, str(record.title, 'New Item'), '', '◇', null, num(record.created_at, timestamp()), num(record.updated_at, timestamp()), json(metadata));
          addAlias(candidate, str(record.title, 'New Item'), 'legacy-title');
          const status = decision?.merge === false ? 'conflict' : 'preserved';
          if (decision?.merge === false) conflict('record', recordId, decision.reason || 'ambiguous page merge');
          putMapping('record', recordId, 'object', candidate, status, decision?.reason, { pageId: record.page_id ?? null, databaseId, createdAt: record.created_at, updatedAt: record.updated_at, title: record.title });
          objectId = candidate;
          bump('records');
        }
        recordObjectMap.set(recordId, objectId);
        // Values
        const values = recordValues.filter((value) => str(value.record_id) === recordId);
        for (const value of values) {
          const legacyPropertyId = str(value.property_id); const propertyId = propertyMaps.get(`${databaseId}:${legacyPropertyId}`); if (!propertyId) { const titleMapping = mapping('property', `${databaseId}:${legacyPropertyId}`); if (!titleMapping) conflict('record_value', `${recordId}:${legacyPropertyId}`, 'No property mapping'); continue; }
          const property = one<{ kind: string }>('SELECT kind FROM object_properties WHERE id=?', propertyId); if (!property || property.kind === 'formula' || property.kind === 'rollup') continue;
          let parsed = parseJson<unknown>(value.value_json, null);
          if (property.kind === 'select' || property.kind === 'status') parsed = normaliseOption(propertyId, parsed);
          else if (property.kind === 'multi-select') parsed = Array.isArray(parsed) ? parsed.map((entry) => normaliseOption(propertyId, entry)).filter((entry) => entry !== null) : [];
          else if (property.kind === 'number') { const n = Number(parsed); if (Number.isFinite(n)) parsed = n; else warn(`Invalid number preserved as raw value for record ${recordId}`); }
          else if (property.kind === 'checkbox') { if (typeof parsed === 'string') parsed = /^(true|1|yes|checked)$/i.test(parsed); if (typeof parsed !== 'boolean') { warn(`Invalid checkbox preserved as raw value for record ${recordId}`); } }
          const columns = typedColumns(property.kind, parsed);
          run(`INSERT INTO object_property_values(object_id,property_id,value_json,value_text,value_number,value_date,value_bool,updated_at) VALUES (?,?,?,?,?,?,?,?)
               ON CONFLICT(object_id,property_id) DO UPDATE SET value_json=excluded.value_json,value_text=excluded.value_text,value_number=excluded.value_number,value_date=excluded.value_date,value_bool=excluded.value_bool,updated_at=excluded.updated_at`,
            objectId, propertyId, json(parsed), columns.text, columns.number, columns.date, columns.bool, num(value.updated_at, timestamp()));
          bump('recordValues');
        }
      }

      // Relations after all record objects exist.
      for (const relation of all<Row>('SELECT * FROM record_relations')) {
        const sourceObject = recordObjectMap.get(str(relation.source_record_id)); const targetObject = recordObjectMap.get(str(relation.target_record_id));
        const databaseId = recordDatabaseMap.get(str(relation.source_record_id)); const propertyId = databaseId ? propertyMaps.get(`${databaseId}:${str(relation.property_id)}`) : undefined;
        if (!sourceObject || !targetObject || !propertyId) { conflict('record_relation', `${str(relation.source_record_id)}:${str(relation.property_id)}:${str(relation.target_record_id)}`, 'Source, target, or property could not be mapped'); bump('skippedRelations'); continue; }
        run('INSERT OR IGNORE INTO object_links(id,from_object_id,to_object_id,property_id,kind,created_at) VALUES (?,?,?,?,?,?)', newId('link'), sourceObject, targetObject, propertyId, 'relation', num(relation.created_at, timestamp()));
        bump('relations');
      }

      // Canvases become collection objects hosting canvas views.
      for (const canvas of all<Row>('SELECT * FROM canvases').filter((row) => selected.includes(str(row.workspace_id)))) {
        const canvasId = str(canvas.id); const workspaceId = str(canvas.workspace_id);
        let collectionObjectId = canvasObjectMap.get(canvasId);
        if (!collectionObjectId) {
          const existing = mapping('canvas', canvasId); collectionObjectId = existing?.targetId;
          if (!collectionObjectId) {
            collectionObjectId = chooseObjectId(canvasId, 'canvas');
            const collectionType = one<{ id: string }>('SELECT id FROM object_types WHERE workspace_id=? AND name=? LIMIT 1', workspaceId, 'Collection');
            if (!collectionType) throw new Error('Collection type missing');
            run('INSERT INTO objects(id,workspace_id,type_id,title,body_md,icon,parent_id,created_at,updated_at,revision,metadata_json) VALUES (?,?,?,?,?,?,?,?,?,1,?)', collectionObjectId, workspaceId, collectionType.id, str(canvas.title, 'Canvas'), '', '▦', null, num(canvas.created_at, timestamp()), num(canvas.updated_at, timestamp()), json({ legacyCanvasId: canvasId }));
            run('INSERT OR IGNORE INTO object_collections(object_id,subject_type_id,created_at,updated_at) VALUES (?,NULL,?,?)', collectionObjectId, timestamp(), timestamp());
            putMapping('canvas', canvasId, 'object', collectionObjectId, collectionObjectId === canvasId ? 'preserved' : 'remapped');
          }
          canvasObjectMap.set(canvasId, collectionObjectId);
        }
        let viewId = canvasViewMap.get(canvasId);
        if (!viewId) {
          const existing = mapping('canvas_view', canvasId); viewId = existing?.targetId;
          if (!viewId) {
            const preferred = `${canvasId}-view`; viewId = chooseSimpleId('object_views', preferred, 'view');
            run('INSERT INTO object_views(id,workspace_id,host_object_id,name,kind,subject_type_id,query_json,config_json,position,revision,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,1,?,?)', viewId, workspaceId, collectionObjectId, `${str(canvas.title, 'Canvas')} canvas`, 'canvas', null, '{}', json({ viewport: parseJson(canvas.viewport_json, { x: 0, y: 0, zoom: 1 }) }), 0, num(canvas.created_at, timestamp()), num(canvas.updated_at, timestamp()));
            putMapping('canvas_view', canvasId, 'view', viewId, 'preserved');
          }
          canvasViewMap.set(canvasId, viewId);
        }
        const nodes = all<Row>('SELECT * FROM canvas_nodes WHERE board_id=?', canvasId);
        for (const node of nodes) {
          const nodeId = str(node.id); if (canvasNodeMap.has(nodeId)) continue;
          const existing = mapping('canvas_node', nodeId); if (existing) { canvasNodeMap.set(nodeId, existing.targetId); continue; }
          let kind: 'object' | 'attachment' | 'frame' | 'text' = 'text'; let objectId: string | null = null; let attachmentId: string | null = null;
          const pageId = str(node.page_id); const databaseId = str(node.database_id); const recordId = str(node.record_id); const attachment = str(node.attachment_id);
          if (pageId && pageObjectMap.has(pageId)) { kind = 'object'; objectId = pageObjectMap.get(pageId)!; }
          else if (databaseId && dbObjectMap.has(databaseId)) { kind = 'object'; objectId = dbObjectMap.get(databaseId)!; }
          else if (recordId && recordObjectMap.has(recordId)) { kind = 'object'; objectId = recordObjectMap.get(recordId)!; }
          else if (attachment && one('SELECT id FROM attachments WHERE id=?', attachment)) { kind = 'attachment'; attachmentId = attachment; }
          else if (str(node.type) === 'group') kind = 'frame';
          const style = { ...parseJson<Record<string, unknown>>(node.style_json, {}), color: node.color ?? null, legacyType: node.type, legacyTitle: node.title, parentId: parseJson<Record<string, unknown>>(node.style_json, {}).parentId ?? null };
          const itemId = chooseSimpleId('object_view_items', nodeId, 'item');
          run('INSERT INTO object_view_items(id,view_id,kind,object_id,attachment_id,title,content,x,y,width,height,style_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            itemId, viewId, kind, objectId, attachmentId, str(node.title), str(node.content), num(node.x), num(node.y), Math.max(1, num(node.width, 240)), Math.max(1, num(node.height, 120)), json(style), 0, num(node.created_at, timestamp()), num(node.updated_at, timestamp()));
          canvasNodeMap.set(nodeId, itemId);
          putMapping('canvas_node', nodeId, 'view_item', itemId, itemId === nodeId ? 'preserved' : 'remapped');
          bump('canvasNodes');
        }
        for (const edge of all<Row>('SELECT * FROM canvas_edges WHERE board_id=?', canvasId)) {
          const edgeId = str(edge.id); if (mapping('canvas_edge', edgeId)) continue;
          const from = canvasNodeMap.get(str(edge.from_id)); const to = canvasNodeMap.get(str(edge.to_id));
          if (!from || !to) { putMapping('canvas_edge', edgeId, 'skipped', 'dangling-edge', 'skipped', 'Canvas edge endpoint missing', { fromId: edge.from_id, toId: edge.to_id }); conflict('canvas_edge', edgeId, 'Endpoint missing'); continue; }
          const targetEdgeId = chooseSimpleId('object_view_edges', edgeId, 'edge');
          run('INSERT INTO object_view_edges(id,view_id,from_item_id,to_item_id,label,style_json,created_at) VALUES (?,?,?,?,?,?,?)', targetEdgeId, viewId, from, to, edge.label ?? null, json({ ...parseJson(edge.style_json, {}), legacyType: edge.type, markerEnd: edge.marker_end, markerStart: edge.marker_start }), num(edge.created_at, timestamp()));
          putMapping('canvas_edge', edgeId, 'view_edge', targetEdgeId, targetEdgeId === edgeId ? 'preserved' : 'remapped');
          bump('canvasEdges');
        }
        bump('canvases');
      }

      // Tags and page-tag associations.
      for (const tag of all<Row>('SELECT * FROM tags')) putMapping('tag', str(tag.id), 'tag', str(tag.id), 'preserved');
      for (const pageTag of all<Row>('SELECT * FROM page_tags')) {
        const objectId = pageObjectMap.get(str(pageTag.page_id)); if (!objectId) continue;
        const tagId = mapping('tag', str(pageTag.tag_id))?.targetId || str(pageTag.tag_id);
        run('INSERT OR IGNORE INTO object_tags(object_id,tag_id,source,created_at) VALUES (?,?,?,?)', objectId, tagId, str(pageTag.source, 'manual'), num(pageTag.created_at, timestamp()));
      }
      for (const object of all<{ id: string }>('SELECT id FROM objects WHERE workspace_id IN (' + selected.map(() => '?').join(',') + ')', ...selected)) {
        syncObjectTags(object.id, manualTags(object.id), true);
      }

      // Revisions.
      for (const revision of all<Row>('SELECT * FROM page_revisions')) {
        const objectId = pageObjectMap.get(str(revision.page_id)); if (!objectId) { conflict('revision', str(revision.id), 'Page not migrated'); putMapping('revision', str(revision.id), 'skipped', 'missing-page', 'skipped'); continue; }
        const existing = mapping('revision', str(revision.id)); if (existing) continue;
        const targetRevisionId = chooseSimpleId('object_revisions', str(revision.id), 'revision');
        const snapshot = { object: { title: str(revision.title), bodyMd: str(revision.content) }, values: [], relations: [], tags: [] };
        run('INSERT OR IGNORE INTO object_revisions(id,object_id,revision_number,snapshot_json,label,created_at) VALUES (?,?,?,?,?,?)', targetRevisionId, objectId, num(revision.revision_number, 1), json(snapshot), revision.label ? str(revision.label) : 'Legacy revision', num(revision.created_at, timestamp()));
        putMapping('revision', str(revision.id), 'object_revision', targetRevisionId, targetRevisionId === str(revision.id) ? 'preserved' : 'remapped');
        bump('revisions');
      }

      // Attachments keep their rows and files; object ownership is bridged.
      for (const attachment of all<Row>('SELECT * FROM attachments')) {
        putMapping('attachment', str(attachment.id), 'attachment', str(attachment.id), 'preserved');
        const objectId = pageObjectMap.get(str(attachment.page_id));
        if (objectId) run('UPDATE attachments SET object_id=? WHERE id=?', objectId, str(attachment.id));
      }

      // Conversations and messages keep their tables; citations are remapped.
      for (const conversation of all<Row>('SELECT * FROM conversations')) putMapping('conversation', str(conversation.id), 'conversation', str(conversation.id), 'preserved');
      for (const message of all<Row>('SELECT * FROM messages')) {
        putMapping('message', str(message.id), 'message', str(message.id), 'preserved');
        const citations = parseJson<unknown[]>(message.citations_json, []);
        const remapped = remapCitations(citations, pageObjectMap, recordObjectMap, dbObjectMap, canvasObjectMap);
        const metadata = parseJson<Record<string, unknown>>(message.metadata_json, {});
        remapMetadata(metadata, pageObjectMap, recordObjectMap, dbObjectMap, canvasObjectMap);
        run('UPDATE messages SET citations_json=?,metadata_json=? WHERE id=?', json(remapped), json(metadata), str(message.id));
      }
      for (const usage of all<Row>('SELECT * FROM ai_usage')) putMapping('ai_usage', str(usage.id), 'ai_usage', str(usage.id), 'preserved');

      // Persist legacy graph positions into a default graph view's layout.
      const graphPositions = parseJson<Record<string, { x: number; y: number }>>(one<{ value_json: string }>('SELECT value_json FROM settings WHERE key=?', 'graph.positions')?.value_json, {});
      if (Object.keys(graphPositions).length) {
        for (const workspaceId of selected) {
          let viewId = mapping('graph_view', workspaceId)?.targetId;
          if (!viewId) {
            viewId = chooseSimpleId('object_views', `graph-${workspaceId}`, 'view');
            run('INSERT INTO object_views(id,workspace_id,host_object_id,name,kind,subject_type_id,query_json,config_json,position,revision,created_at,updated_at) VALUES (?,?,NULL,?,?,NULL,?,?,?,1,?,?)', viewId, workspaceId, 'Workspace graph', 'graph', '{}', '{}', 0, timestamp(), timestamp());
            putMapping('graph_view', workspaceId, 'view', viewId, 'preserved');
          }
          for (const [legacyNodeId, position] of Object.entries(graphPositions)) {
            if (mapping('graph_node', `${workspaceId}:${legacyNodeId}`)) continue;
            const objectId = findObjectIdByLegacyId(legacyNodeId);
            if (!objectId) continue;
            const itemId = newId('item');
            run('INSERT INTO object_view_items(id,view_id,kind,object_id,x,y,width,height,style_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', itemId, viewId, 'object', objectId, position.x, position.y, 180, 60, json({ graphPosition: true }), 0, timestamp(), timestamp());
            putMapping('graph_node', `${workspaceId}:${legacyNodeId}`, 'view_item', itemId, 'preserved');
          }
        }
      }

      // Rebuild all Markdown-derived links, chunks, and search rows from canonical objects.
      for (const object of all<{ id: string }>('SELECT id FROM objects WHERE workspace_id IN (' + selected.map(() => '?').join(',') + ')', ...selected)) {
        rebuildBodyLinks(object.id); rebuildObjectChunks(object.id); reindexObject(object.id); bump('objectsReindexed');
      }

      // Verification before commit.
      const verification = verifyMigration(selected);
      stats.missingMappings = verification.missingMappings.length;
      stats.missingTargets = verification.missingTargets.length;
      stats.unresolvedLinks = verification.unresolvedLinks.length;
      stats.objects = num(one<{ n: number }>('SELECT COUNT(*) n FROM objects WHERE workspace_id IN (' + selected.map(() => '?').join(',') + ')', ...selected)?.n);
      stats.links = num(one<{ n: number }>('SELECT COUNT(*) n FROM object_links l JOIN objects o ON o.id=l.from_object_id WHERE o.workspace_id IN (' + selected.map(() => '?').join(',') + ')', ...selected)?.n);
      if (verification.missingMappings.length || verification.missingTargets.length || verification.unresolvedLinks.length) {
        fatal = `Migration verification failed: ${verification.missingMappings.length} missing mappings, ${verification.missingTargets.length} missing targets, ${verification.unresolvedLinks.length} unresolved links`;
        throw new Error(fatal);
      }
      stats.verificationPassed = 1;
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!fatal) fatal = message;
    reconciliation.warnings.unshift(`Migration failed: ${message}`);
    run('UPDATE migration_reports SET finished_at=?,status=?,stats_json=?,reconciliation_json=? WHERE id=?', timestamp(), 'failed', json(stats), json(reconciliation), reportId);
    return { ok: false, alreadyMigrated: false, report: { id: reportId, sourceFingerprint: fingerprint, startedAt, finishedAt: timestamp(), status: 'failed', stats, reconciliation, backupPath }, backupPath };
  }

  run('UPDATE migration_reports SET finished_at=?,status=?,stats_json=?,reconciliation_json=? WHERE id=?', timestamp(), 'completed', json(stats), json(reconciliation), reportId);
  return { ok: true, alreadyMigrated: false, report: { id: reportId, sourceFingerprint: fingerprint, startedAt, finishedAt: timestamp(), status: 'completed', stats, reconciliation, backupPath }, backupPath };
}

function remapCitations(citations: unknown[], pageMap: Map<string, string>, recordMap: Map<string, string>, databaseMap: Map<string, string>, canvasMap: Map<string, string>): unknown[] {
  return citations.map((entry) => {
    if (!entry || typeof entry !== 'object') return entry;
    const citation = { ...(entry as Record<string, unknown>) };
    const pageId = str(citation.pageId);
    const mapped = pageMap.get(pageId) || recordMap.get(pageId) || databaseMap.get(pageId) || canvasMap.get(pageId);
    if (mapped) citation.pageId = mapped;
    return citation;
  });
}
function remapMetadata(metadata: Record<string, unknown>, pageMap: Map<string, string>, recordMap: Map<string, string>, databaseMap: Map<string, string>, canvasMap: Map<string, string>): void {
  const scope = metadata.contextScope;
  if (scope && typeof scope === 'object') {
    const scopeObject = scope as Record<string, unknown>;
    if (Array.isArray(scopeObject.pageIds)) scopeObject.pageIds = scopeObject.pageIds.map((id) => pageMap.get(str(id)) || recordMap.get(str(id)) || databaseMap.get(str(id)) || canvasMap.get(str(id)) || str(id));
  }
  for (const key of ['pageId', 'objectId']) if (typeof metadata[key] === 'string') metadata[key] = pageMap.get(metadata[key] as string) || recordMap.get(metadata[key] as string) || databaseMap.get(metadata[key] as string) || canvasMap.get(metadata[key] as string) || metadata[key];
}
function findObjectIdByLegacyId(legacyId: string): string | undefined {
  const row = one<{ target_id: string }>('SELECT target_id FROM legacy_id_map WHERE legacy_id=? AND target_kind=? LIMIT 1', legacyId, 'object');
  return row?.target_id;
}

function verifyMigration(workspaceIds: string[]): { missingMappings: string[]; missingTargets: string[]; unresolvedLinks: string[] } {
  const missingMappings: string[] = [];
  const core: { kind: string; ids: string[] }[] = [
    { kind: 'page', ids: all<{ id: string }>('SELECT id FROM pages').map((row) => row.id) },
    { kind: 'record', ids: all<{ id: string }>('SELECT id FROM records').map((row) => row.id) },
    { kind: 'database', ids: all<{ id: string }>('SELECT id FROM databases').map((row) => row.id) },
    { kind: 'canvas', ids: all<{ id: string }>('SELECT id FROM canvases').map((row) => row.id) },
    { kind: 'canvas_node', ids: all<{ id: string }>('SELECT id FROM canvas_nodes').map((row) => row.id) },
    { kind: 'canvas_edge', ids: all<{ id: string }>('SELECT id FROM canvas_edges').map((row) => row.id) },
    { kind: 'conversation', ids: all<{ id: string }>('SELECT id FROM conversations').map((row) => row.id) },
    { kind: 'message', ids: all<{ id: string }>('SELECT id FROM messages').map((row) => row.id) },
    { kind: 'attachment', ids: all<{ id: string }>('SELECT id FROM attachments').map((row) => row.id) },
    { kind: 'tag', ids: all<{ id: string }>('SELECT id FROM tags').map((row) => row.id) },
    { kind: 'revision', ids: all<{ id: string }>('SELECT id FROM page_revisions').map((row) => row.id) },
  ];
  for (const group of core) for (const id of group.ids) if (!mapping(group.kind, id)) missingMappings.push(`${group.kind}:${id}`);
  for (const row of all<{ database_id: string; id: string }>('SELECT database_id,id FROM properties')) if (!mapping('property', `${row.database_id}:${row.id}`)) missingMappings.push(`property:${row.database_id}:${row.id}`);
  for (const row of all<{ database_id: string; id: string }>('SELECT database_id,id FROM database_views')) if (!mapping('view', `${row.database_id}:${row.id}`)) missingMappings.push(`view:${row.database_id}:${row.id}`);

  const targetTables: Record<string, string> = { object: 'objects', property: 'object_properties', view: 'object_views', attachment: 'attachments', tag: 'tags', conversation: 'conversations', message: 'messages', object_revision: 'object_revisions', view_item: 'object_view_items', view_edge: 'object_view_edges', type: 'object_types', ai_usage: 'ai_usage' };
  const missingTargets: string[] = [];
  for (const row of all<{ legacy_kind: string; legacy_id: string; target_kind: string; target_id: string }>('SELECT legacy_kind,legacy_id,target_kind,target_id FROM legacy_id_map')) {
    const table = targetTables[row.target_kind]; if (!table) continue;
    if (!one(`SELECT id FROM ${table} WHERE id=?`, row.target_id)) missingTargets.push(`${row.legacy_kind}:${row.legacy_id} -> ${row.target_kind}:${row.target_id}`);
  }
  const unresolvedLinks = workspaceIds.length === 0 ? [] : all<{ id: string; to_object_id: string }>(`SELECT l.id,l.to_object_id FROM object_links l JOIN objects o ON o.id=l.from_object_id WHERE o.workspace_id IN (${workspaceIds.map(() => '?').join(',')}) AND l.to_object_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM objects t WHERE t.id=l.to_object_id)`, ...workspaceIds).map((row) => `${row.id} -> ${row.to_object_id}`);
  return { missingMappings, missingTargets, unresolvedLinks };
}

