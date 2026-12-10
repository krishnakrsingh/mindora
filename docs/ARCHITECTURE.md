# Mindora Architecture

## Overview

Mindora is a local-first knowledge workspace with three runtime pieces:

1. **React frontend** (`src/`) rendered by Vite.
2. **Local HTTP API** (`server/index.ts`, Express) bound to loopback by default.
3. **SQLite database** (`server/db.ts`, Node's built-in `node:sqlite`) in WAL mode.

A fourth process, the **MCP stdio server** (`server/mcp-server.ts`), uses the official Model Context Protocol SDK and shares the same SQLite database and service layer.

```text
Browser UI ──HTTP──► Express API ──► Service layer ──► SQLite
                                                   ▲
MCP client ──stdio──► MCP SDK server ───────────────┘
```

## Design principles

- SQLite is the source of truth; the frontend never owns canonical data.
- Every mutation validates input, checks references and revisions, runs in a transaction, then commits. Failed writes roll back.
- External input (HTTP, MCP, imports, backups, Markdown, AI output) is validated before storage.
- Derived data (wikilinks, tags, chunks, FTS index) is rebuilt from canonical records.
- Secrets never enter workspace state, backups, exported Markdown, or logs.
- The server is loopback-first. Remote exposure is an explicit operator decision.

## Frontend

Key areas:

- `src/App.tsx` — application shell, React Router routes, workspace state, cross-tab synchronization.
- `src/routes/` — URL-driven object/view/search destinations: `ObjectPage` (`/object/:id`, with `?view=`/`?peek=`), `ViewHost` (`/view/:viewId`), `SearchPage`, and `LegacyRedirects` for `/page`, `/database`, `/canvas`, `/graph`.
- `src/components/layout/Sidebar.tsx` — the one shell sidebar: workspace switcher, search entry, creation menu, Home, one Library tree, Pinned/Recent/Archive, one Settings entry.
- `src/components/home/HomeView.tsx` — document-first capture home over canonical objects.
- `src/components/object/ObjectDetail.tsx` — the one reusable object detail (full page and side peek) used by pages, rows, search, canvas cards, and graph nodes.
- `src/components/collection/CollectionWorkspace.tsx` — collection objects with one view-tab system over the table/board/graph/canvas lenses.
- `src/components/editor/` — TipTap/ProseMirror editor, Markdown rendering, diffs.
- `src/components/bases/` — database views, records, properties, relations.
- `src/components/graph/` — Cytoscape graph explorer.
- `src/components/canvas/` — React Flow canvas.
- `src/components/ai/` — streaming AI assistant, context scope, citations.
- `src/services/v2Api.ts` — typed client for `/api/v2/*`; `src/services/api.ts` is a legacy compatibility adapter mapping old page/database/canvas calls onto v2 objects/collections/views.

Server-state note: the app intentionally does **not** use TanStack Query in this phase. Navigation and peek/view state are URL-driven, shell data loads through one bootstrap query, and components invalidate by refetching after mutations (`onDataChanged`/`refreshKey` plus a `BroadcastChannel` for cross-tab updates). This keeps every lens consistent without a second cache owner; a query-cache library can be introduced later behind the same `v2Api` client if profiling shows refetch cost matters.

Heavy views are lazy-loaded, keeping the initial JavaScript bundle near 300 KB (about 96 KB gzip) instead of bundling the editor, graph, canvas, and Mermaid up front.

## Backend

- `server/db.ts` — schema, migrations, transactions, settings, SQL helpers.
- `server/services.ts` — workspace, page, revision, tag, wikilink, database, record, view, canvas, conversation, search services.
- `server/ai.ts` — provider adapters, streaming, retrieval, embeddings, RAG, inline transforms.
- `server/backup.ts` — checksummed backup and transactional restore, Markdown vault export.
- `server/migration.ts` — legacy `mindora_v1_state` migration.
- `server/obsidian.ts` — Obsidian ZIP/folder import.
- `server/csvDatabase.ts` — database CSV import/export.
- `server/graphService.ts` — graph construction from real entities and links.
- `server/objectSchema.ts` — v2 schema: objects, types, properties/values, canonical links, collections, views/items/edges, tags, aliases, revisions, chunks/embeddings, legacy ID map, migration reports.
- `server/objectCore.ts` — canonical object service: CRUD, hierarchy/cycle checks, aliases, tags, typed values (including formulas/rollups), relations, Markdown body-link rebuild with source positions, revisions, chunk/search indexing, graph projection.
- `server/viewService.ts` — types/properties, collection objects, views and their query compiler, persisted per-view layout/items/edges and graph positions.
- `server/objectRoutes.ts` — the `/api/v2/*` HTTP API (objects, types, collections, views, search, graph, attachments, v3 backups, import/export). `GET /api/v2/objects/:id` resolves titles and legacy IDs to the canonical object.
- `server/migrateV2.ts` — non-destructive legacy→object migration with pre-migration backup, fingerprint idempotency, unambiguous-only page/record merge, reconciliation reporting, and verification.
- `server/objectBackup.ts` — v3 object backups (SHA-256, transactional restore with ID remapping).
- `server/objectPortability.ts` / `server/objectCsv.ts` — Markdown vault export, Obsidian import, and CSV import/export for the object model.
- `server/index.ts` — HTTP routes, validation, CSP, static production serving. Legacy `/api/pages`, `/api/databases`, `/api/canvases` routes remain as compatibility surfaces over the legacy tables.

## Persistence and concurrency

- IDs are UUID-based (`crypto.randomUUID`).
- Mutable entities carry a `revision` integer.
- Page edits accept `expectedRevision`; conflicting writes return HTTP 409 instead of overwriting.
- Canvas saves also use revisions.
- Database record cell updates pass the record revision.
- SQLite foreign keys enforce entity integrity (for example, deleting a page nulls references from records and canvas nodes and cascades its revisions/chunks).
- WAL mode allows the app and MCP server to access the database concurrently with a busy timeout.

## Derived indexes

- `wikilinks` stores parsed source/target links with heading and alias data.
- `page_tags` and `tags` store canonical tag associations.
- `chunks` stores heading-aware Markdown chunks.
- `search_fts` and `chunks_fts` are FTS5 indexes used for workspace and retrieval search.
- Renaming a page rewrites incoming wikilinks transactionally.
- Deleting a page cleans references and rebuilds the derived indexes.

## Error model

API errors are JSON `{ error, code }` with HTTP status:

- 404 for missing entities.
- 409 for revision/ID conflicts.
- 422 for validation errors.
- 503 for unavailable AI providers.
- 500 for unexpected server errors.

MCP errors are returned as tool results with `isError: true` and a readable message.

## Deployment

`npm run build` produces:

- `dist/` static frontend.
- `dist-server/index.js` local API/static server.
- `dist-server/mcp-server.js` stdio MCP executable.

`npm start` runs the production server. `npm run start:mcp` runs the MCP server.
