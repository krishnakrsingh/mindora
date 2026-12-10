export const OBJECT_SCHEMA_VERSION = 2;

// v2 object kernel. Legacy tables remain intact for compatibility adapters and
// rollback; no legacy table is dropped here.
export const OBJECT_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS object_types (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  icon TEXT,
  color TEXT,
  body_template_md TEXT,
  is_builtin INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS object_types_workspace_idx ON object_types(workspace_id);

CREATE TABLE IF NOT EXISTS objects (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  type_id TEXT NOT NULL REFERENCES object_types(id) ON DELETE RESTRICT,
  title TEXT NOT NULL DEFAULT '',
  body_md TEXT NOT NULL DEFAULT '',
  icon TEXT,
  cover_attachment_id TEXT,
  parent_id TEXT REFERENCES objects(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER,
  revision INTEGER NOT NULL DEFAULT 1,
  is_favorite INTEGER NOT NULL DEFAULT 0 CHECK(is_favorite IN (0,1)),
  metadata_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS objects_workspace_idx ON objects(workspace_id);
CREATE INDEX IF NOT EXISTS objects_type_idx ON objects(workspace_id, type_id);
CREATE INDEX IF NOT EXISTS objects_parent_idx ON objects(parent_id);
CREATE INDEX IF NOT EXISTS objects_workspace_updated_idx ON objects(workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS objects_workspace_archived_idx ON objects(workspace_id, archived_at, updated_at DESC);

CREATE TABLE IF NOT EXISTS object_properties (
  id TEXT PRIMARY KEY,
  type_id TEXT NOT NULL REFERENCES object_types(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS object_properties_type_idx ON object_properties(type_id, sort_order);

CREATE TABLE IF NOT EXISTS object_property_values (
  object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  property_id TEXT NOT NULL REFERENCES object_properties(id) ON DELETE CASCADE,
  value_json TEXT NOT NULL,
  value_text TEXT,
  value_number REAL,
  value_date TEXT,
  value_bool INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(object_id, property_id)
);
CREATE INDEX IF NOT EXISTS object_values_property_number_idx ON object_property_values(property_id, value_number);
CREATE INDEX IF NOT EXISTS object_values_property_date_idx ON object_property_values(property_id, value_date);
CREATE INDEX IF NOT EXISTS object_values_property_text_idx ON object_property_values(property_id, value_text);

CREATE TABLE IF NOT EXISTS object_links (
  id TEXT PRIMARY KEY,
  from_object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  to_object_id TEXT REFERENCES objects(id) ON DELETE SET NULL,
  property_id TEXT REFERENCES object_properties(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('reference','embed','relation')),
  raw_target TEXT,
  target_heading TEXT,
  alias TEXT,
  source_start INTEGER,
  source_end INTEGER,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS object_links_relation_unique
  ON object_links(property_id, from_object_id, to_object_id)
  WHERE property_id IS NOT NULL AND to_object_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS object_links_from_idx ON object_links(from_object_id);
CREATE INDEX IF NOT EXISTS object_links_to_idx ON object_links(to_object_id);
CREATE INDEX IF NOT EXISTS object_links_property_idx ON object_links(property_id, from_object_id);

CREATE TABLE IF NOT EXISTS object_collections (
  object_id TEXT PRIMARY KEY REFERENCES objects(id) ON DELETE CASCADE,
  subject_type_id TEXT REFERENCES object_types(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS object_views (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  host_object_id TEXT REFERENCES objects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('table','board','list','gallery','calendar','timeline','graph','canvas')),
  subject_type_id TEXT REFERENCES object_types(id) ON DELETE SET NULL,
  query_json TEXT NOT NULL DEFAULT '{}',
  config_json TEXT NOT NULL DEFAULT '{}',
  position INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS object_views_host_idx ON object_views(host_object_id, position);
CREATE INDEX IF NOT EXISTS object_views_workspace_idx ON object_views(workspace_id, kind);

CREATE TABLE IF NOT EXISTS object_view_items (
  id TEXT PRIMARY KEY,
  view_id TEXT NOT NULL REFERENCES object_views(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('object','attachment','frame','text')),
  object_id TEXT REFERENCES objects(id) ON DELETE CASCADE,
  attachment_id TEXT REFERENCES attachments(id) ON DELETE CASCADE,
  title TEXT,
  content TEXT,
  x REAL,
  y REAL,
  width REAL,
  height REAL,
  style_json TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (
    (kind='object' AND object_id IS NOT NULL AND attachment_id IS NULL) OR
    (kind='attachment' AND attachment_id IS NOT NULL AND object_id IS NULL) OR
    (kind IN ('frame','text') AND object_id IS NULL AND attachment_id IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS object_view_items_view_idx ON object_view_items(view_id, sort_order);
CREATE INDEX IF NOT EXISTS object_view_items_object_idx ON object_view_items(object_id);

CREATE TABLE IF NOT EXISTS object_view_edges (
  id TEXT PRIMARY KEY,
  view_id TEXT NOT NULL REFERENCES object_views(id) ON DELETE CASCADE,
  from_item_id TEXT NOT NULL REFERENCES object_view_items(id) ON DELETE CASCADE,
  to_item_id TEXT NOT NULL REFERENCES object_view_items(id) ON DELETE CASCADE,
  label TEXT,
  style_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS object_view_edges_view_idx ON object_view_edges(view_id);

CREATE TABLE IF NOT EXISTS object_tags (
  object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'manual',
  created_at INTEGER NOT NULL,
  PRIMARY KEY(object_id, tag_id)
);
CREATE INDEX IF NOT EXISTS object_tags_tag_idx ON object_tags(tag_id, object_id);

CREATE TABLE IF NOT EXISTS object_aliases (
  object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  normalized TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'title',
  created_at INTEGER NOT NULL,
  PRIMARY KEY(object_id, normalized)
);
CREATE INDEX IF NOT EXISTS object_aliases_normalized_idx ON object_aliases(normalized);

CREATE TABLE IF NOT EXISTS object_revisions (
  id TEXT PRIMARY KEY,
  object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,
  label TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE(object_id, revision_number)
);
CREATE INDEX IF NOT EXISTS object_revisions_object_idx ON object_revisions(object_id, revision_number DESC);

CREATE TABLE IF NOT EXISTS legacy_id_map (
  legacy_kind TEXT NOT NULL,
  legacy_id TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  status TEXT NOT NULL,
  note TEXT,
  legacy_meta_json TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(legacy_kind, legacy_id)
);
CREATE INDEX IF NOT EXISTS legacy_id_map_target_idx ON legacy_id_map(target_kind, target_id);

CREATE TABLE IF NOT EXISTS migration_reports (
  id TEXT PRIMARY KEY,
  source_fingerprint TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL,
  stats_json TEXT NOT NULL DEFAULT '{}',
  reconciliation_json TEXT NOT NULL DEFAULT '{}',
  backup_path TEXT
);

CREATE TABLE IF NOT EXISTS object_chunks (
  id TEXT PRIMARY KEY,
  object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  heading TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(object_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS object_chunks_workspace_idx ON object_chunks(workspace_id);
CREATE INDEX IF NOT EXISTS object_chunks_object_idx ON object_chunks(object_id);

CREATE TABLE IF NOT EXISTS object_embeddings (
  chunk_id TEXT PRIMARY KEY REFERENCES object_chunks(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  dimensions INTEGER NOT NULL,
  vector_json TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS object_search_fts USING fts5(
  object_id UNINDEXED,
  workspace_id UNINDEXED,
  title,
  body,
  property_text,
  tags,
  tokenize='unicode61'
);

CREATE VIRTUAL TABLE IF NOT EXISTS object_chunks_fts USING fts5(
  chunk_id UNINDEXED,
  object_id UNINDEXED,
  workspace_id UNINDEXED,
  title,
  heading,
  content,
  tokenize='unicode61'
);
`;
