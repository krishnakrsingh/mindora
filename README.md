<p align="center">
  <img src="docs/assets/readme/hero.svg" alt="Mindora — one object, many lenses" width="100%">
</p>

<p align="center">
  <a href="https://github.com/krishnakrsingh/mindora/releases/download/v2.0.0/Mindora-Setup.exe"><img alt="Download Mindora for Windows" src="https://img.shields.io/badge/Download-Windows%20installer%20(27.9%20MB)-2857d9?style=for-the-badge"></a>
</p>

<p align="center">
  <strong>A local-first, AI-native knowledge workspace.</strong><br>
  Write it once in Markdown. See it as a page, a table row, a graph node, and a canvas card — always the same object.
</p>

<p align="center">
  <a href="#quick-start"><img alt="Quick start" src="https://img.shields.io/badge/Quick%20start-2857d9?style=for-the-badge"></a>
  <a href="#desktop-application"><img alt="Desktop app" src="https://img.shields.io/badge/Desktop%20app-Tauri%202-4f46e5?style=for-the-badge"></a>
  <a href="https://krishnakrsingh.github.io/mindora/mockups/mindora-concept.html"><img alt="Interactive concept" src="https://img.shields.io/badge/Interactive%20concept-play%20the%20mockup-167a55?style=for-the-badge"></a>
  <img alt="Node 24" src="https://img.shields.io/badge/Node-24%20LTS-339933?style=for-the-badge">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-local--first-003b57?style=for-the-badge">
</p>

---

### 🎬 Watch it work

<p align="center">
  <img src="docs/assets/readme/demo.gif" alt="Mindora demo: editing a document, then opening a collection record in the side peek" width="860">
</p>

<p align="center"><em>Edit live in Markdown with autosave — then open the very same object from a collection table, in place.</em></p>

### 🖼️ Tour

<table>
  <tr>
    <td width="50%">
      <strong>Home — capture without friction</strong><br>
      <img src="docs/assets/readme/home.png" alt="Mindora home with quick capture, library tree, and recent objects">
    </td>
    <td width="50%">
      <strong>Object — one reusable detail everywhere</strong><br>
      <img src="docs/assets/readme/object.png" alt="Object detail with properties, editor, outline, and backlinks">
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Collection + side peek — every lens, one identity</strong><br>
      <img src="docs/assets/readme/collection-peek.png" alt="Collection table with the shared object detail open as a side peek">
    </td>
    <td width="50%">
      <strong>Graph — real canonical links</strong><br>
      <img src="docs/assets/readme/graph.png" alt="Workspace graph of objects, tags, and canonical links">
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/assets/readme/mobile-home.png" alt="Mindora home on a phone" width="300">
</p>

### 🎮 Play with the interactive concept

The pre-build design concept — **Home, Object, Collection, Graph, Canvas, AI panel, and Side peek** as switchable, clickable screens — is playable live at **[krishnakrsingh.github.io/mindora/mockups/mindora-concept.html](https://krishnakrsingh.github.io/mindora/mockups/mindora-concept.html)** (source: [`docs/mockups/mindora-concept.html`](docs/mockups/mindora-concept.html), also runnable offline by opening the file in any browser). Tabs switch screens, the theme toggle flips light/dark, and the side-peek demo opens from the collection. No server needed.

> The shipped app (screenshots above) implements that concept for real: same editorial shell, same one-object model, now with the full editor, databases, graph, canvas, AI, and MCP behind it.

---

**A local-first, AI-native knowledge workspace.**

Mindora is an **object-centric, document-first, local-first knowledge workspace**: one object has one identity and many representations (“ONE OBJECT. MANY LENSES”). Pages, records, collections, and canvas boards are lenses over objects — a collection is itself an object hosting views (table, board, graph, canvas…), and deleting a view or collection never deletes member objects. Your workspace lives in a local SQLite database; the application server binds to loopback by default.

This README describes the **current implementation**, not aspirations. Features listed as limitations are genuinely not implemented.

---

## Quick start

Requirements: **Node.js 24 or newer** (Mindora uses the built-in `node:sqlite`).

```bash
npm install
npm run dev
```

`npm run dev` starts the local API and Vite frontend together. Open the printed Vite URL (default `http://localhost:5173`). The API runs on port `3001`.

### Production build

```bash
npm run build
npm start
```

`npm start` serves the built frontend and API at `http://127.0.0.1:3001` (or `PORT` when set).

### Where data lives

- SQLite database: `data/mindora.sqlite` (WAL mode)
- Attachments: `data/attachments/`
- Migration backups: `data/backups/`

Set `MINDORA_DATA_DIR` to override the data directory, or `MINDORA_DB_PATH` for the database file.

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3001` | Local API/production server port |
| `HOST` | `127.0.0.1` | Server bind address; loopback by default |
| `MINDORA_DATA_DIR` | `./data` | SQLite, attachments, migration backups |
| `MINDORA_DB_PATH` | `<data>/mindora.sqlite` | Explicit database path |
| `MINDORA_ALLOWED_HOSTS` | loopback only | Comma-separated hostnames for a deliberate reverse proxy |
| `MINDORA_WORKSPACE_ID` | active workspace | MCP workspace scope |
| `MINDORA_ALLOW_REMOTE_OLLAMA` | unset | `1` permits non-local Ollama endpoints |
| `MINDORA_OLLAMA_URL` | `http://127.0.0.1:11434` | Local-only AI endpoint |
| `MINDORA_EMBEDDING_PROVIDER` | unset | `ollama`, `openai`, or `gemini` |
| `MINDORA_EMBEDDING_MODEL` | provider default | Embedding model name |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`/`GOOGLE_API_KEY`, `OPENROUTER_API_KEY` | unset | Server-side provider credentials |

---

## What is implemented

### Object workspace

- One shell: one workspace switcher, one search/command entry (⌘K), one creation menu, Home, a single Library tree (nested objects with expansion, drag-and-drop movement, pin/archive/delete), Pinned, Recent, Archive, and one Settings entry. Graph, Canvas, Tags, and AI Conversations are lenses/panels, not top-level destinations.
- Canonical routes: `/object/:id` (document detail, or the collection workspace when the object is a collection, with `?view=` and `?peek=` side-peek state in the URL), `/view/:viewId` (standalone workspace views, including the default graph), `/search`, and legacy redirects `/page/…`, `/database/…`, `/canvas/…`, `/graph`.
- One reusable `ObjectDetail` for full pages, database rows, search results, and side peeks anywhere an object is opened. Titles, legacy IDs, and wikilink targets all resolve to the one canonical object ID.
- Collections are first-class objects with one view-tab system; graph and canvas are view kinds hosted by collections (or workspace-level views), with layout persisted per view — never on the object.
- Every object has an optional Markdown body plus optional typed properties; simple notes never require understanding types.

### Documents

- TipTap/ProseMirror rich-text editor with Markdown as the canonical stored format.
- Headings H1–H6, bold, italic, underline, strikethrough, inline code, code blocks with language selection, bulleted/numbered/nested lists, task lists, blockquotes, dividers, tables, links, images, file attachments, callouts, inline/block KaTeX equations, and Mermaid diagrams.
- Slash commands at the cursor with keyboard navigation.
- Formatting toolbar, selection toolbar, drag-handle block reordering, undo/redo.
- Write, Markdown source, and Read modes.
- Wikilinks (`[[Page]]`, `[[Page|Alias]]`, `[[Page#Heading]]`) stored as Markdown, clickable in the editor and reading view.
- Backlinks derived from real link records.
- Nested page hierarchy, breadcrumbs, drag-and-drop movement, rename, duplicate, archive/restore, delete.
- Version history with diff comparison and transactional restore.
- Revision-aware autosave with visible `Saving`, `Saved`, `Unsaved`, `Conflict detected`, `Save failed`, and `Recovering` states. Failed content is kept as a local recovery draft.
- Manual tags plus Unicode hashtags extracted from document content (code fences, URLs, and wikilinks are excluded).

### Databases

- Typed properties: title, text, rich text, number, checkbox, select, multi-select, status, date, URL, email, phone, relation, formula, rollup.
- Safe formula engine: custom AST parser, no `new Function`/`eval`, allowlisted functions, property access through `prop("Name")`, no globals or prototype access.
- Relations between records with validation, optional bidirectional inverse synchronization, and relation-based rollups (`count`, `sum`, `avg`, `min`, `max`, `count_checked`, `count_unchecked`, `count_unique`, `percent_checked`, `earliest`, `latest`).
- Persisted views: table, board, list, gallery, calendar, timeline.
- Per-view filters, sorts, grouping, visible properties, property order, column widths, date property, and page size.
- Board drag-and-drop grouped by the selected status/select property.
- Table pagination, inline editing, row selection, bulk duplicate/delete.
- Records are objects of the collection's subject type; opening a row shows the shared `ObjectDetail` (full page or side peek) with typed editing, relation picker, body, backlinks, and “Appears in” views.
- CSV export and import with preview, inferred/explicit type mapping, duplicate strategy, embedded newlines/quoted fields, and spreadsheet formula-injection protection.

### Graph

- Cytoscape graph of pages, databases, records, canvases, tags, hierarchy, wikilinks, relations, and canvas references.
- Zoom, pan, drag, selection, hover, search, type/tag filters, local neighborhood depth, active-page highlighting.
- Stable layout with persisted positions.
- Accessible entity list as a non-visual alternative.

### Canvas

- React Flow/XYFlow infinite canvas with pan, zoom, minimap, controls, grid, snapping, multi-select, grouping.
- Node types: cards, sticky notes, text, images, page references, database/record references, diagrams, groups.
- Real connections via node handles, directional markers, straight/bezier/smooth-step/step edges, editable labels, styles, and deletion.
- Node resizing, movement, copy/paste, duplicate, delete, undo/redo, keyboard shortcuts.
- Persistence batches completed gestures rather than every mousemove; viewport is restored.

### AI

- Provider-neutral server adapters for **Ollama, OpenAI, Anthropic, Gemini, and OpenRouter** with streaming, cancellation, timeouts, errors, retries where safe, token usage, and model listing.
- Credentials stay in server session memory or provider environment variables. They are never stored in workspace JSON, backups, or logs. Keys are not placed in URL query strings.
- Markdown-aware chunks, SQLite FTS5 BM25 lexical retrieval, optional semantic embeddings (Ollama/OpenAI/Gemini) with a persistent cached vector index, and Reciprocal Rank Fusion.
- Prompt-injection separation: retrieved document text is labeled untrusted data, never system instructions.
- Traceable citations containing page ID, title, chunk ID, heading, excerpt, and score.
- Persistent conversations with list, rename, delete, message editing, regeneration, streaming, cancellation, provider/model metadata, and usage records.
- Inline AI transformations on selected text with diff preview and accept-replace, insert, or reject.
- Honest failure behavior: unavailable providers return an error. There is no fake AI fallback.

### MCP

- Real Model Context Protocol server built on `@modelcontextprotocol/sdk` with **stdio** transport.
- Shares the same SQLite database and services as the application.
- Tools for search, read/create/update/delete notes, list pages, backlinks, tags, graph, workspace structure, database queries, and record create/update.
- Zod input validation, partial-update semantics, structured tool errors, destructive-action confirmation, workspace scoping, and idempotent create IDs.
- Built executable: `dist-server/mcp-server.js` (`mindora-mcp` bin).

### Data safety

- SQLite schema with foreign keys, WAL, constraints, indexes, transactions, optimistic revisions, and stable UUIDs.
- Verified legacy `mindora_v1_state` migration with preserved IDs, hierarchy, databases, records, canvases, conversations, checksum verification, and a scrubbed recovery copy.
- Non-destructive v1→v2 object-model migration (`server/migrateV2.ts`): consistent pre-migration backup, fingerprint idempotency, every legacy ID preserved in `legacy_id_map`, page/record merged only when unambiguous (ambiguous cases kept as separate objects and reported in the reconciliation), verification before commit. Rollback = restore the pre-v2 backup; legacy tables and APIs remain as compatibility surfaces.
- V3 object backups (SHA-256 checksummed, transactional restore with ID remapping) alongside the earlier v2 format.
- Complete JSON backups with SHA-256 checksums: all workspaces (or selected), pages, revisions, tags, links, attachments, databases, properties, views, records, relations, canvases, conversations, messages, usage, metadata.
- Full transactional restore with ID/reference remapping, duplicate handling, checksum validation, and attachment restoration.
- Markdown vault export as a ZIP with nested folders, frontmatter, tags, hierarchy metadata, and attachments.
- Obsidian ZIP/folder import with nested folders, frontmatter, tags, wikilinks, embeds, and allowlisted attachments.

---

## Architecture

```text
React 19 + TypeScript + Vite + TipTap + React Flow + Cytoscape
                    │
                    ▼
        Local HTTP API (Express, loopback)
                    │
                    ▼
     Application services (transactions, validation)
                    │
                    ▼
         SQLite (node:sqlite, WAL, FK)
                    ▲
                    │
     MCP stdio server (official SDK)
```

The frontend never owns canonical data. SQLite is the source of truth. The MCP process and the app server use the same database file.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DATA_MODEL.md](docs/DATA_MODEL.md), [docs/AI_ARCHITECTURE.md](docs/AI_ARCHITECTURE.md), [docs/SECURITY.md](docs/SECURITY.md), and [docs/MIGRATION.md](docs/MIGRATION.md).

---

## AI provider setup

Open **Settings** in the app or use the AI panel.

| Provider | Setup |
|---|---|
| Ollama | Run Ollama locally (`ollama serve`) and pull a chat model such as `llama3.2`. Default endpoint: `http://127.0.0.1:11434`. Remote endpoints require `MINDORA_ALLOW_REMOTE_OLLAMA=1`. |
| OpenAI | Enter an API key for the server session, or set `OPENAI_API_KEY`. |
| Anthropic | Enter a key or set `ANTHROPIC_API_KEY`. |
| Gemini | Enter a key or set `GEMINI_API_KEY` / `GOOGLE_API_KEY`. |
| OpenRouter | Enter a key or set `OPENROUTER_API_KEY`. |

Optional embedding configuration:

```bash
MINDORA_EMBEDDING_PROVIDER=ollama   # ollama | openai | gemini
MINDORA_EMBEDDING_MODEL=nomic-embed-text
```

Without an embedding provider, retrieval is correctly labeled **lexical BM25**. With one, it uses **hybrid BM25 + semantic vectors + RRF**.

---

## MCP configuration

Build first:

```bash
npm run build
```

Example client configuration:

```json
{
  "mcpServers": {
    "mindora": {
      "command": "node",
      "args": ["C:/absolute/path/to/mindora/dist-server/mcp-server.js"],
      "env": {
        "MINDORA_WORKSPACE_ID": "your-workspace-id"
      }
    }
  }
}
```

Without `MINDORA_WORKSPACE_ID`, the server uses the active workspace stored in the same database. All tools accept an optional `workspaceId`, validated against the server scope.

See [docs/MINDORA_MCP_GUIDE.md](docs/MINDORA_MCP_GUIDE.md).

---

## Markdown support

Canonical page content is Markdown and round-trips through the editor. Supported syntax includes CommonMark/GFM constructs handled by TipTap Markdown, tables, task lists, fenced code, KaTeX math (`$...$`, `$$...$$`), Mermaid code fences, wikilinks, and relative attachment links.

Original frontmatter is preserved when a document is edited through the editor. Imported Markdown remains recoverable in page revisions.

---

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Local API + Vite development frontend |
| `npm run build` | Typecheck, build frontend and MCP/server bundles |
| `npm start` | Run the production local server |
| `npm run start:mcp` | Run the built MCP stdio server |
| `npm run typecheck` | Strict frontend and server TypeScript |
| `npm test` | Unit/integration tests (Vitest) |
| `npm run test:e2e` | Build then Playwright browser tests (requires Chrome) |
| `npm run db:migrate -- <file>` | Migrate a legacy `mindora_v1_state` JSON file |
| `node scripts/secret-scan.mjs` | Credential scan of tracked/untracked files |
| `npm run verify` | Typecheck, tests, and production build |
| `npm run desktop:prepare` | Download + checksum-verify the pinned Node runtime into `src-tauri/binaries/` |
| `npm run desktop:dev` | Tauri desktop development (Vite frontend + bundled-runtime sidecar backend) |
| `npm run desktop:build` | Build the packaged desktop application/installers for the host platform |
| `npm run desktop:build:windows` | Build the Windows x64 NSIS installer (`Mindora-Setup.exe`) |

## Desktop application

Mindora ships as a Tauri 2 desktop app: a thin Rust shell (window, menus, single-instance, native dialogs) supervises the existing Express backend running on a bundled, pinned Node.js runtime (v24.24.0, checksum-verified — users never install Node). The backend binds an ephemeral loopback port, requires a per-launch session token, and stores data in the OS local app-data directory (`%LOCALAPPDATA%\com.mindora.desktop` on Windows); uninstalling never deletes user data. The packaged MCP server uses the same bundled runtime and database (Settings → *Copy MCP config*).

```bash
npm run desktop:prepare   # one-time: pinned Node binary for your platform
npm run desktop:dev       # desktop development
npm run desktop:build     # packaged installers (Windows NSIS, macOS DMG, Linux deb/AppImage per target)
```

See [docs/DESKTOP_ARCHITECTURE.md](docs/DESKTOP_ARCHITECTURE.md) for the shell/sidecar/security model and [docs/DESKTOP_INSTALLATION.md](docs/DESKTOP_INSTALLATION.md) for the end-user installation guide. Browser development (`npm run dev`) is unchanged.

---

## Security

- CSP, frame denial, no-sniff, same-origin resource policy.
- Loopback binding by default; cross-origin mutating requests are rejected.
- DOMPurify-sanitized Mermaid output; `rehype-sanitize` for Markdown; no unsafe HTML.
- Zod validation at API boundaries and typed services.
- Path traversal prevention for imports and attachments.
- Allowlisted attachment MIME types and a 50 MB limit.
- Secret scanning and credential scrubbing in migration.
- No hard-coded credentials in current source.

**Historical note:** an API key existed in this repository's Git history in the original prototype. It must be treated as compromised: revoke it with the provider and, with authorization, rewrite the remote history. Mindora does not force-push or rewrite a shared remote automatically.

---

## Testing

- Unit and integration tests cover formula security, Markdown link parsing, CSV edge cases, chunking, transactions/revisions, typed databases, relations/rollups/views, graph/canvas integrity, complete backup/restore, migration, API validation, AI streaming/retrieval/cancellation/prompt-injection separation, security regressions, and real SDK MCP transports (in-memory and stdio).
- Playwright browser tests cover document autosave/reload, command palette, database creation, dark mode/settings, canvas persistence and connections, failed-save recovery, legacy browser migration, Markdown round trips, wikilink navigation, image uploads, and backup download.
- Lighthouse on the production home screen: Accessibility 1.0, Best Practices 1.0, SEO 1.0.
- Initial bundle budget: 400 KiB JS / 120 KiB CSS, enforced by `scripts/check-bundle.mjs`.

See [TESTING.md](TESTING.md).

---

## Known limitations

- No CRDT real-time multiplayer editing. Cross-tab refresh uses `BroadcastChannel`; page saves use optimistic revisions, and canvas saves use revisions. Concurrent edits in two tabs are detected, not merged.
- Calendar and timeline views group records by date property; they are not full scheduling tools.
- Semantic retrieval requires a configured embedding provider. Otherwise retrieval is lexical BM25.
- AI requires a reachable provider. No local model is bundled.
- The graph layout is Cytoscape COSE and can be slow for very large graphs.
- Attachments are limited to 50 MB and an allowlist of MIME types.
- No plugin system, mobile native app, or end-to-end encryption.
- File history rewriting for the historical leaked key requires explicit authorization.
- Legacy `/api/pages`, `/api/databases`, and `/api/canvases` endpoints remain as compatibility/rollback surfaces over the legacy tables; the v2 object API and UI are canonical. Data created through the legacy endpoints is folded into the object model by the startup migration.
- Server state is managed with URL-driven routing and targeted refetches (no TanStack Query in this phase; see `docs/ARCHITECTURE.md`).
