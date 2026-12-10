# Mindora Data Model

Canonical persistence is SQLite (`server/db.ts`). The TypeScript contracts used by the UI and services are in `src/shared/types.ts`.

## Entity overview

```mermaid
erDiagram
  WORKSPACES ||--o{ PAGES : contains
  WORKSPACES ||--o{ DATABASES : contains
  WORKSPACES ||--o{ CANVASES : contains
  WORKSPACES ||--o{ CONVERSATIONS : contains
  WORKSPACES ||--o{ ATTACHMENTS : contains

  PAGES ||--o{ PAGE_REVISIONS : versions
  PAGES ||--o{ PAGE_TAGS : tagged
  TAGS ||--o{ PAGE_TAGS : associates
  PAGES ||--o{ WIKILINKS : source
  PAGES ||--o{ CHUNKS : indexed

  DATABASES ||--o{ PROPERTIES : defines
  DATABASES ||--o{ RECORDS : stores
  DATABASES ||--o{ DATABASE_VIEWS : presents
  PROPERTIES ||--o{ RECORD_VALUES : values
  RECORDS ||--o{ RECORD_VALUES : values
  PROPERTIES ||--o{ RECORD_RELATIONS : relation
  RECORDS ||--o{ RECORD_RELATIONS : source

  CANVASES ||--o{ CANVAS_NODES : places
  CANVASES ||--o{ CANVAS_EDGES : connects

  CONVERSATIONS ||--o{ MESSAGES : contains
  CHUNKS ||--o| EMBEDDINGS : embeds
```

## Core entities

### Workspace

`id`, `name`, `description`, `icon`, timestamps, `revision`.

### Page

`id`, `workspace_id`, `title`, `content` (canonical Markdown), `icon`, `cover_image`, `parent_id`, `is_favorite`, `archived_at`, timestamps, `revision`.

Pages form a nested tree. Stored content includes any YAML frontmatter from imports so no data is lost when the rich editor edits the body.

### Page revision

`id`, `page_id`, `revision_number`, `title`, `content`, `label`, `created_at`.

Every page update snapshots the resulting state. Restore writes a new revision rather than deleting history.

### Tag and page tag

Tags are workspace-scoped and normalized case-insensitively. `page_tags` is a many-to-many join. Tags come from explicit user associations and from document hashtags parsed outside code fences, URLs, and wikilinks.

### Wikilink

`source_page_id`, `target_page_id` (nullable for dangling links), `target_title`, `target_heading`, `alias`, `raw_target`, `kind` (`wikilink` or `embed`).

## Databases

### Database

`id`, `workspace_id`, `title`, `description`, `icon`, `active_view_id`, timestamps, `revision`.

### Property

`id`, `database_id`, `name`, `type`, `config_json`, `sort_order`, timestamps.

Types: `title`, `text`, `rich-text`, `number`, `checkbox`, `select`, `multi-select`, `status`, `date`, `url`, `email`, `phone`, `relation`, `formula`, `rollup`.

Configuration includes select options, formula expressions, relation target/inverse settings, and rollup configuration.

### Record

`id`, `database_id`, `title`, `page_id`, timestamps, `revision`.

Typed values are stored in `record_values` as validated JSON. Relation edges are stored in `record_relations`.

### Database view

`id`, `database_id`, `name`, `type`, `config_json`, `position`, timestamps.

Types: `table`, `board`, `list`, `gallery`, `calendar`, `timeline`.

Configuration: filters, sorts, grouping property, visible properties, property order, column widths, date property, page size.

## Canvas

### Canvas

`id`, `workspace_id`, `title`, `viewport_json`, timestamps, `revision`.

### Canvas node

`id`, `board_id`, `type`, `title`, `content`, optional `page_id`, `database_id`, `record_id`, `attachment_id`, geometry (`x`, `y`, `width`, `height`), color, style JSON, timestamps.

### Canvas edge

`id`, `board_id`, `from_id`, `to_id`, `label`, `type`, style JSON, markers, `created_at`.

Foreign keys prevent edges from referencing missing nodes.

## AI

### Chunk

`id`, `page_id`, `workspace_id`, `chunk_index`, `heading`, `content`, `content_hash`, timestamps.

### Embedding

`chunk_id`, `provider`, `model`, `dimensions`, `vector_json`, `content_hash`, `created_at`.

Cached embeddings are invalidated when the chunk content hash or embedding model changes. Unchanged chunks retain their IDs and vectors across page edits.

### Conversation and message

Conversations are workspace-scoped with provider/model/context metadata. Messages store role, content, citations JSON, metadata JSON, provider, model, token usage, and timestamps.

### AI usage

Provider, model, input/output/total tokens, workspace, and optional conversation.

## V2 object model (canonical)

Legacy tables above remain for compatibility/rollback. The canonical model is:

- `objects` — one identity per object: workspace, type, title, Markdown body, icon, parent, favorite/archive flags, revision. Types are defined per workspace (`object_types`, with builtin Page/Project/Task/Person/Collection) and carry `object_properties` definitions; typed values live in `object_property_values` (with numeric/date/boolean shadow columns for filtering).
- `object_links` — the one canonical relationship model for wikilinks, embeds, and typed relations, preserving raw target, alias, heading, and source positions. Body edits rebuild body links transactionally; backlinks are derived from this table.
- `object_collections` — a collection is an object; it names an optional subject type but never owns member objects.
- `object_views` — named representations (`table|board|list|gallery|calendar|timeline|graph|canvas`) with a query (filters/sorts/group/search) separate from persisted layout. `object_view_items`/`object_view_edges` store per-view placements, graph positions, and visual-only canvas annotations — layout never lives on the object. Deleting a view or collection cascades only to view rows, never to member objects.
- `object_tags`/`object_aliases` — tags span all objects; aliases (including former titles) keep old wikilinks resolving after renames.
- `object_revisions`, `object_chunks`, `object_embeddings`, `object_search_fts` — history and retrieval indexes rebuilt from canonical objects.
- `legacy_id_map` + `migration_reports` — every legacy page/record/database/canvas/view ID maps to its v2 target (preserved, merged, remapped, or conflict-reported); the HTTP API resolves legacy IDs and titles to the canonical object.

Invariants (enforced in services, covered by `tests/v2.invariants.test.ts`): one object may appear in many views/collections with a single ID; edits propagate to every lens; view/collection deletion preserves objects; renames preserve link resolution; canvas/graph layout is independent per view; Markdown body and canonical links stay synchronized.

## Supporting tables

- `attachments` — validated file metadata and SHA-256 checksum; bytes live under `data/attachments/`.
- `settings` — workspace JSON and provider configuration, never API secrets.
- `schema_migrations` — applied migration versions.
- `backup_metadata` — reserved for backup bookkeeping.
- `search_fts`, `chunks_fts` — FTS5 indexes.

## Invariants

- All IDs are UUID-based.
- Every record references an existing parent.
- Checkbox values are Boolean; numbers are finite numbers; dates parse; URLs use http/https/mailto; email addresses validate; relation targets exist in the target database.
- Omitted fields in a partial update are unchanged.
- Derived indexes can be rebuilt from canonical rows.
