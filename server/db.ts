// The specifier is assembled at runtime so bundlers preserve the required
// `node:` protocol. `node:sqlite` is a Node built-in, not the third-party
// `sqlite` package; stripping the protocol during bundling would break startup.
function sqliteSpecifier(): string {
  return `node:${'sqlite'}`;
}
const { DatabaseSync } = (await import(sqliteSpecifier())) as typeof import('node:sqlite');
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { OBJECT_SCHEMA_SQL, OBJECT_SCHEMA_VERSION } from './objectSchema';

export const DATA_DIR = process.env.MINDORA_DATA_DIR
  ? path.resolve(process.env.MINDORA_DATA_DIR)
  : path.join(process.cwd(), 'data');
export const ATTACHMENTS_DIR = path.join(DATA_DIR, 'attachments');
export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
export const DB_PATH = process.env.MINDORA_DB_PATH || path.join(DATA_DIR, 'mindora.sqlite');

mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(ATTACHMENTS_DIR, { recursive: true });
mkdirSync(BACKUPS_DIR, { recursive: true });
mkdirSync(path.dirname(path.resolve(DB_PATH)), { recursive: true });

export const db = new DatabaseSync(DB_PATH, { timeout: 10_000 });
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 10000;
`);

export const SCHEMA_VERSION = 1;
export const newId = (prefix = ''): string => `${prefix}${prefix ? '-' : ''}${randomUUID()}`;
export const timestamp = (): number => Date.now();
export const json = <T>(value: T): string => JSON.stringify(value ?? null);
export const parseJson = <T>(value: unknown, fallback: T): T => {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value !== 'string') return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL CHECK(length(trim(name)) > 0),
      description TEXT,
      icon TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS pages (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'Untitled',
      content TEXT NOT NULL DEFAULT '',
      icon TEXT,
      cover_image TEXT,
      parent_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      is_favorite INTEGER NOT NULL DEFAULT 0 CHECK(is_favorite IN (0,1)),
      archived_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS pages_workspace_idx ON pages(workspace_id);
    CREATE INDEX IF NOT EXISTS pages_parent_idx ON pages(parent_id);
    CREATE INDEX IF NOT EXISTS pages_workspace_updated_idx ON pages(workspace_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS pages_workspace_title_idx ON pages(workspace_id, title);

    CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      normalized TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(workspace_id, normalized)
    );
    CREATE TABLE IF NOT EXISTS page_tags (
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      source TEXT NOT NULL DEFAULT 'manual',
      created_at INTEGER NOT NULL,
      PRIMARY KEY(page_id, tag_id)
    );
    CREATE INDEX IF NOT EXISTS page_tags_tag_idx ON page_tags(tag_id);

    CREATE TABLE IF NOT EXISTS wikilinks (
      id TEXT PRIMARY KEY,
      source_page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      target_page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      target_title TEXT NOT NULL,
      target_heading TEXT,
      alias TEXT,
      raw_target TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'wikilink',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS wikilinks_source_idx ON wikilinks(source_page_id);
    CREATE INDEX IF NOT EXISTS wikilinks_target_idx ON wikilinks(target_page_id);
    CREATE INDEX IF NOT EXISTS wikilinks_target_title_idx ON wikilinks(lower(target_title));

    CREATE TABLE IF NOT EXISTS page_revisions (
      id TEXT PRIMARY KEY,
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      revision_number INTEGER NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      label TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS revisions_page_idx ON page_revisions(page_id, revision_number DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS revisions_page_number_idx ON page_revisions(page_id, revision_number);

    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      storage_name TEXT NOT NULL UNIQUE,
      checksum_sha256 TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS attachments_workspace_idx ON attachments(workspace_id);
    CREATE INDEX IF NOT EXISTS attachments_page_idx ON attachments(page_id);

    CREATE TABLE IF NOT EXISTS databases (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'Untitled Base',
      description TEXT,
      icon TEXT,
      active_view_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS databases_workspace_idx ON databases(workspace_id);

    CREATE TABLE IF NOT EXISTS properties (
      id TEXT PRIMARY KEY,
      database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      config_json TEXT NOT NULL DEFAULT '{}',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS properties_database_idx ON properties(database_id, sort_order);

    CREATE TABLE IF NOT EXISTS records (
      id TEXT PRIMARY KEY,
      database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'New Item',
      page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS records_database_idx ON records(database_id);
    CREATE INDEX IF NOT EXISTS records_database_updated_idx ON records(database_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS record_values (
      record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      value_json TEXT NOT NULL DEFAULT 'null',
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(record_id, property_id)
    );
    CREATE INDEX IF NOT EXISTS record_values_property_idx ON record_values(property_id);

    CREATE TABLE IF NOT EXISTS record_relations (
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      source_record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
      target_record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(property_id, source_record_id, target_record_id)
    );
    CREATE INDEX IF NOT EXISTS relations_source_idx ON record_relations(source_record_id);
    CREATE INDEX IF NOT EXISTS relations_target_idx ON record_relations(target_record_id);
    CREATE INDEX IF NOT EXISTS relations_property_idx ON record_relations(property_id);

    CREATE TABLE IF NOT EXISTS database_views (
      id TEXT PRIMARY KEY,
      database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      config_json TEXT NOT NULL DEFAULT '{}',
      position INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS views_database_idx ON database_views(database_id, position);

    CREATE TABLE IF NOT EXISTS canvases (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'Untitled Canvas',
      viewport_json TEXT NOT NULL DEFAULT '{"x":0,"y":0,"zoom":1}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS canvases_workspace_idx ON canvases(workspace_id);

    CREATE TABLE IF NOT EXISTS canvas_nodes (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      content TEXT,
      page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      database_id TEXT REFERENCES databases(id) ON DELETE SET NULL,
      record_id TEXT REFERENCES records(id) ON DELETE SET NULL,
      attachment_id TEXT REFERENCES attachments(id) ON DELETE SET NULL,
      x REAL NOT NULL DEFAULT 0,
      y REAL NOT NULL DEFAULT 0,
      width REAL NOT NULL DEFAULT 240 CHECK(width > 0),
      height REAL NOT NULL DEFAULT 120 CHECK(height > 0),
      color TEXT,
      style_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS canvas_nodes_board_idx ON canvas_nodes(board_id);

    CREATE TABLE IF NOT EXISTS canvas_edges (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      from_id TEXT NOT NULL REFERENCES canvas_nodes(id) ON DELETE CASCADE,
      to_id TEXT NOT NULL REFERENCES canvas_nodes(id) ON DELETE CASCADE,
      label TEXT,
      type TEXT NOT NULL DEFAULT 'bezier',
      style_json TEXT NOT NULL DEFAULT '{}',
      marker_end TEXT DEFAULT 'arrowclosed',
      marker_start TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS canvas_edges_board_idx ON canvas_edges(board_id);

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'New conversation',
      provider TEXT,
      model TEXT,
      context_scope_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS conversations_workspace_idx ON conversations(workspace_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('user','assistant','system')),
      content TEXT NOT NULL,
      citations_json TEXT NOT NULL DEFAULT '[]',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      provider TEXT,
      model TEXT,
      token_usage_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      edited_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages(conversation_id, created_at);

    CREATE TABLE IF NOT EXISTS ai_usage (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      input_tokens INTEGER,
      output_tokens INTEGER,
      total_tokens INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chunks (
      id TEXT PRIMARY KEY,
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      chunk_index INTEGER NOT NULL,
      heading TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(page_id, chunk_index)
    );
    CREATE INDEX IF NOT EXISTS chunks_workspace_idx ON chunks(workspace_id);
    CREATE INDEX IF NOT EXISTS chunks_page_idx ON chunks(page_id);

    CREATE TABLE IF NOT EXISTS embeddings (
      chunk_id TEXT PRIMARY KEY REFERENCES chunks(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      dimensions INTEGER NOT NULL,
      vector_json TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS backup_metadata (
      id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      kind TEXT NOT NULL,
      checksum_sha256 TEXT NOT NULL,
      workspace_ids_json TEXT NOT NULL,
      file_name TEXT
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
      entity_type UNINDEXED,
      entity_id UNINDEXED,
      workspace_id UNINDEXED,
      title,
      content,
      tokenize='unicode61'
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
      chunk_id UNINDEXED,
      page_id UNINDEXED,
      workspace_id UNINDEXED,
      title,
      heading,
      content,
      tokenize='unicode61'
    );
  `);

  db.prepare(`
    INSERT OR IGNORE INTO schema_migrations(version,name,applied_at) VALUES (?,?,?)
  `).run(SCHEMA_VERSION, 'initial sqlite rehaul', timestamp());

  // v2 object kernel runs alongside the legacy tables. Nothing is dropped:
  // compatibility adapters and rollback remain possible.
  db.exec(OBJECT_SCHEMA_SQL);
  ensureColumn('attachments', 'object_id', 'TEXT REFERENCES objects(id) ON DELETE SET NULL');
  db.exec('CREATE INDEX IF NOT EXISTS attachments_object_idx ON attachments(object_id)');
  db.prepare(`
    INSERT OR IGNORE INTO schema_migrations(version,name,applied_at) VALUES (?,?,?)
  `).run(OBJECT_SCHEMA_VERSION, 'object kernel v2', timestamp());
}

function ensureColumn(table: string, column: string, definition: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!columns.some((entry) => entry.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

let transactionDepth = 0;

export function transaction<T>(fn: () => T): T {
  if (transactionDepth > 0) {
    const savepoint = `mindora_sp_${transactionDepth}`;
    transactionDepth++;
    db.exec(`SAVEPOINT ${savepoint}`);
    try {
      const result = fn();
      db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      transactionDepth--;
      return result;
    } catch (error) {
      try { db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`); db.exec(`RELEASE SAVEPOINT ${savepoint}`); } catch { /* outer transaction will roll back */ }
      transactionDepth--;
      throw error;
    }
  }

  db.exec('BEGIN IMMEDIATE'); transactionDepth++;
  try {
    const result = fn();
    db.exec('COMMIT'); transactionDepth--;
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* transaction already rolled back */ }
    transactionDepth = 0;
    throw error;
  }
}

export function all<T>(sql: string, ...params: unknown[]): T[] {
  return db.prepare(sql).all(...(params as never[])) as unknown as T[];
}

export function one<T>(sql: string, ...params: unknown[]): T | undefined {
  return db.prepare(sql).get(...(params as never[])) as unknown as T | undefined;
}

export function run(sql: string, ...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint } {
  return db.prepare(sql).run(...(params as never[]));
}

export function getSetting<T>(key: string, fallback: T): T {
  const row = one<{ value_json: string }>('SELECT value_json FROM settings WHERE key = ?', key);
  return row ? parseJson<T>(row.value_json, fallback) : fallback;
}

export function setSetting(key: string, value: unknown): void {
  run(
    `INSERT INTO settings(key,value_json,updated_at) VALUES (?,?,?)
     ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`,
    key,
    json(value),
    timestamp()
  );
}
