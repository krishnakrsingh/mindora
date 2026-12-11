# Mindora

**A local-first, object-centric knowledge workspace.**

Mindora is a note-taking and knowledge-management application with one organizing idea: **every note, record, collection, and canvas is the same kind of thing — an object with one identity — seen through different lenses.** There is no separate "page app" and "database app" whose data drifts apart. You write a document, and that same object can later appear as a row in a table, a card on a board, a node in a graph, or a card on a canvas, without ever being copied.

Everything lives on your own machine in a local SQLite database. There is no account, no cloud requirement, and no subscription. Mindora runs as a desktop application (Windows installer; macOS/Linux builds in CI) or in a browser against a local server — in both cases the data, the object model, and the features are identical.

- **Download for Windows:** [Mindora-Setup.exe](https://github.com/krishnakrsingh/mindora/releases/download/v2.0.0/Mindora-Setup.exe) (v2.0.0, no Node.js installation required - see [Desktop application](#desktop-application))

**Contents:** [Download & install](#download--install) · [First steps](#first-steps) · [Keyboard shortcuts](#keyboard-shortcuts) · [What Mindora is](#what-mindora-is) · [Features](#features) · [Technical architecture](#technical-architecture) · [Quick start (developers)](#quick-start-browserdevelopment) · [Desktop application](#desktop-application) · [AI setup](#ai-provider-setup) · [MCP](#mcp-configuration) · [FAQ](#faq--troubleshooting) · [Scripts](#scripts) · [Security](#security) · [Testing](#testing) · [Known limitations](#known-limitations)

---

## Download & install

**Windows (recommended):**

1. Download [`Mindora-Setup.exe`](https://github.com/krishnakrsingh/mindora/releases/download/v2.0.0/Mindora-Setup.exe) — also in this repo at [`installer/Mindora-Setup.exe`](installer/Mindora-Setup.exe).
2. Run it and follow the short wizard. Installation is per-user (no administrator password), adds Mindora to the Start menu, and offers a desktop shortcut.
3. If the Microsoft Edge WebView2 runtime is missing, the installer downloads Microsoft's small bootstrapper automatically (one-time, on Windows 10/11 usually already present).
4. Launch **Mindora**. No terminal, browser, Docker, or separate Node.js installation is ever required.

> This first desktop build is unsigned, so Windows SmartScreen may warn on first run. Only choose *More info → Run anyway* for files downloaded from this repository's releases.

**macOS / Linux:** installers are built by CI (`.github/workflows/desktop.yml`) — check the [Releases page](https://github.com/krishnakrsingh/mindora/releases) for your platform, or build from source (see [Desktop application](#desktop-application)). Until signed builds are published, macOS Gatekeeper will ask you to confirm on first launch (right-click → Open).

**Browser (developers):** requires Node.js 24+ — see [Quick start](#quick-start-browserdevelopment). Most people should use the desktop app above.

System requirements: Windows 10/11 (64-bit) or any OS with a modern WebKit/WebView2 runtime; ~30 MB disk for the app plus your workspace data; works fully offline (AI providers are optional).

---

## First steps

1. **Capture a thought.** On the Home screen, type in the big capture box and press **Capture** (or `Enter`). It becomes a Page object — no setup, no categories required.
2. **Write.** Open any note to edit it. Use the formatting toolbar or type `/` for blocks (headings, lists, tables, code, math, diagrams). Switch between **Write**, **Markdown**, and **Read** modes at the top of the editor. Everything autosaves.
3. **Link notes together.** Type `[[` and pick a note to link to it. Open the linked note to see **Backlinks** — connections work in both directions automatically.
4. **Organize.** The left **Library** tree is your filing system: drag notes to nest them, pin favorites, archive what you are done with. Add `#tags` anywhere in the text.
5. **Structure it (optional).** When notes pile up, create a **Collection** (`+ New` → Collection) based on a type (Task, Project, Person, or your own), and add properties like Status, Due date, or Owner to its objects. The same objects then appear in **Table, Board, List, Gallery, Calendar, and Timeline** views — add a new view with the `+` on the view tabs.
6. **Preview without leaving.** Clicking a table row opens the object as a **side peek** on the right — read and edit it without losing your place in the collection. The same detail opens everywhere an object appears.
7. **See connections.** Open the **Relations** (graph) tab of a collection to explore how objects link to each other, or pin key objects on the **Canvas** tab for spatial planning.
8. **Find anything.** Press `Ctrl/⌘K` for the command palette, or use **Search** to search titles, bodies, properties, and tags.
9. **Back up.** Open the archive icon in the top bar (**Vault & backup**) to download a complete, checksummed backup, export a Markdown vault, or import an Obsidian vault.

---

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl/⌘K` | Command palette (search + actions) |
| `Ctrl/⌘N` | New page |
| `Ctrl/⌘S` | Save now (flush pending save) |
| `Ctrl/⌘/` | Keyboard shortcuts list |
| `Ctrl/⌘B` / `Ctrl/⌘I` | Bold / Italic |
| `Ctrl/⌘Z` / `Ctrl/⌘⇧Z` | Undo / Redo |
| `Ctrl/⌘Alt+1…6` | Heading 1–6 |
| `/` (in editor) | Slash commands: insert blocks |
| `[[` (in editor) | Link to another note |
| `- [ ]` (in editor) | Task list block |
| `Esc` | Close dialogs and menus |

---

## What Mindora is

Most tools force a choice up front: is this a document, a database row, or a card on a board? Mindora removes that choice.

- **One object, one identity.** Each object has a title, an optional Markdown body, optional typed properties (status, dates, relations, numbers…), tags, and a place in the library hierarchy. Identity is stable: renaming, moving, or showing the object in ten views never duplicates it.
- **Document-first.** Writing is the default. A quick note needs no understanding of types or properties; structure is added later, only if useful.
- **Lenses, not silos.** A *collection* is itself an object that hosts *views* — table, board, list, gallery, calendar, timeline, graph, canvas — over objects of a chosen type. Deleting a view or a collection never deletes the objects in it.
- **Links are canonical.** Wikilinks, embeds, and typed relations all live in one link model derived from the Markdown body, so backlinks, the graph, and relation properties always agree.
- **Local-first.** SQLite (WAL mode) is the source of truth. Markdown is the portable body format; backups, vault export, and Obsidian import/export keep you in control of your data.

The result is an environment for capturing, writing, organizing, connecting, and resuming work — whether the material is meeting notes, a research library, a project tracker, or a personal knowledge graph.

### A typical day with Mindora

1. **Capture** a thought from Home as a note — title and body, nothing else required.
2. **Write** it properly in the rich editor (or pure Markdown source mode); it autosaves with visible save states and drafts survive crashes.
3. **Connect** it with `[[wikilinks]]` to related notes; backlinks appear automatically.
4. **Structure** it when it outgrows a simple note: give its type properties (owner, status, due date) and put it in a collection.
5. **See** the same object in a board grouped by status, a calendar by due date, the graph next to its neighbors, or pinned on a canvas during planning — edits anywhere are edits everywhere, because it is one object.
6. **Find** anything again via search (titles, bodies, properties, tags), the library tree, pinned/recent, or ⌘K.
7. **Ask** the AI panel about your workspace with cited answers, or let an MCP client work on the same database.
8. **Back up** the whole workspace to a checksummed file, or export a Markdown vault, whenever you like.

```mermaid
flowchart TD
    A[Capture<br/>Home quick-capture or new note] --> B[Write<br/>rich editor / Markdown / read mode]
    B --> C[Link<br/>wikilinks, tags, backlinks]
    C --> D{Needs structure?}
    D -- No --> E[Find again<br/>Library tree · Recent · Search ⌘K]
    D -- Yes --> F[Add type properties<br/>status, dates, relations]
    F --> G[Place in a collection]
    G --> H[View through lenses<br/>Table · Board · Calendar · Graph · Canvas]
    H --> E
    E --> I{Need synthesis?}
    I -- Summarize / ask --> J[AI panel with citations]
    I -- Automate --> K[MCP tools on the same database]
    J --> B
    K --> B
    B --> L[Back up<br/>checksummed backup · Markdown vault]
```

---

## Features

### Documents and writing

- TipTap/ProseMirror editor with Markdown as the canonical stored format; write, Markdown-source, and read modes.
- Headings, lists, task lists, tables, code blocks, callouts, blockquotes, links, images and file attachments, inline/block KaTeX math, and Mermaid diagrams.
- Slash commands, formatting and selection toolbars, drag-handle block reordering, undo/redo.
- Wikilinks (`[[Page]]`, `[[Page|Alias]]`, `[[Page#Heading]]`) that stay clickable in every mode; backlinks derived from canonical link records.
- Autosave with explicit states (`Saving`, `Saved`, `Unsaved`, `Conflict detected`, `Save failed`) and local recovery drafts, so a failed save never loses text.
- Version history with diff comparison and transactional restore.
- Manual tags plus hashtags extracted from content; nested library hierarchy with rename, move (including drag-and-drop), duplicate, pin, archive/restore, and delete.

### Collections, types, and databases

- Types (Page, Task, Project, Person, Collection, plus your own) define properties: text, number, checkbox, select/multi-select, status, date, URL, email, phone, file, relation, formula, and rollup.
- A safe formula engine (custom AST parser — no `eval`, allowlisted functions, `prop("Name")` access) and relation rollups (`count`, `sum`, `avg`, `min`, `max`, `count_checked`, `count_unique`, `percent_checked`, `earliest`, `latest`, …).
- One view-tab system per collection: **table, board, list, gallery, calendar, timeline, graph, canvas** — each with its own filters, sorts, grouping, visible columns, and persisted layout. Layout belongs to the view, never to the object.
- Table editing with pagination, inline cells, bulk duplicate/delete; board drag-and-drop by status; CSV export/import with preview, type mapping, and formula-injection protection.
- Opening any row — from a table, search result, graph node, or canvas card — opens the same `ObjectDetail` (full page or side peek) with properties, body, relations, backlinks, and “Appears in” views.

### Graph and canvas

- Cytoscape graph over objects, tags, hierarchy, wikilinks, and relations — with search, type/tag filters, local-neighborhood depth, and an accessible entity list. Positions persist per graph view.
- React Flow canvas with cards, sticky notes, images, and live object references; real handle-to-handle connections (visual-only edges, distinct from canonical links), grouping, minimap, snapping, and undo/redo. Canvas layout is per-view state.

![Mindora object detail: properties, editor, outline, and backlinks](docs/assets/readme/object.png)

### Search and navigation

- One shell: workspace switcher, ⌘K command palette, one creation menu, Home, a single Library tree, Pinned, Recent, Archive, and one Settings entry. Graph, canvas, tags, and AI conversations are lenses and panels — not separate destinations.
- Full-text search across titles, bodies, property values, and tags (FTS5/BM25), with recent searches, tag filtering, and type filtering.

### AI

- Provider-neutral adapters for **Ollama (local), OpenAI, Anthropic, Gemini, and OpenRouter**: streaming with cancellation, timeouts, usage tracking, and model listing.
- Retrieval over your workspace: Markdown-aware chunks, BM25 lexical search, optional semantic embeddings, and reciprocal-rank fusion. Answers carry traceable citations (object, heading, excerpt, score). Retrieved text is treated as untrusted data, never as instructions.
- Persistent conversations, inline transformations on selected text with diff preview, and honest errors — if no provider is reachable, Mindora says so and remains fully usable offline.
- Credentials stay in server-session memory or environment variables; they are never written to backups, workspace files, or logs.

### MCP

- A real Model Context Protocol server (`@modelcontextprotocol/sdk`, stdio) sharing the same SQLite database and service layer as the app — 19 tools for search, read/create/update/delete, links, views, canvas items, graph, and workspace structure, with Zod validation, workspace scoping, partial-update semantics, and explicit confirmation for destructive operations.
- Inside the desktop app, **Settings → Copy MCP config** generates a ready-to-paste client configuration that launches the packaged MCP server with the bundled runtime against the same database.

### Data safety and portability

- SQLite with foreign keys, WAL, transactions, optimistic revisions, and stable UUIDs.
- Checksummed (SHA-256) complete backups with transactional, ID-remapping restore; Markdown vault ZIP export; Obsidian vault import; CSV import/export.
- Non-destructive migrations with pre-migration backups and reconciliation reports: legacy IDs are preserved, ambiguous page/record identities are never silently merged, and rollback is “restore the pre-migration backup”.

---

## Technical architecture

Mindora has exactly one backend implementation. The browser build and the desktop build run the **same** Express application and services; the desktop shell merely hosts them.

```mermaid
flowchart TB
    subgraph Desktop["Desktop application (Tauri 2 shell)"]
        SHELL[Rust shell<br/>window · menus · single-instance<br/>sidecar supervision]
        WV[System WebView<br/>compiled React app]
        SHELL --> WV
    end

    subgraph Frontend["React frontend (web + desktop)"]
        UI[Shell · Home · Library<br/>ObjectDetail · Collections & views<br/>Editor · Graph · Canvas · AI panel]
        CLIENT[Central API client<br/>token-attached fetch]
        UI --> CLIENT
    end

    WV --> UI

    subgraph Backend["Node backend (bundled runtime in desktop · local Node in dev)"]
        API[Express API<br/>loopback · session token · validation]
        SVC[Application services<br/>objects · types · views · links<br/>search · AI retrieval · backup]
        MCP[MCP server · stdio<br/>same services]
        API --> SVC
        MCP --> SVC
    end

    CLIENT -- "HTTP on an ephemeral loopback port<br/>(desktop) or localhost:3001 (dev)" --> API
    SHELL -- "spawns & supervises<br/>ready handshake · health check" --> Backend

    SVC --> DB[(SQLite · WAL<br/>objects · links · views · revisions)]
    SVC --> FILES[Attachments & backups<br/>data directory]
    SVC -. "provider APIs (opt-in)" .-> AI[Ollama local / OpenAI / Anthropic<br/>Gemini / OpenRouter]
    MCP -. "external MCP clients" .-> EXT[Claude Desktop · Cursor · agents]
```

Key invariants of the design:

- **SQLite is the source of truth.** Derived data (wikilinks, tags, chunks, search indexes) is rebuilt from canonical records; the frontend never owns data.
- **One service layer.** HTTP and MCP call the same object/view services, so a note created by an MCP client is immediately visible in the app (and vice versa).
- **Views never own objects.** A view is a saved query plus per-view layout; deleting a view or a collection cannot delete member objects. Canvas edges are annotations; canonical relationships live in the link model.
- **Desktop ≠ different backend.** In the desktop app the Rust shell starts the bundled Node runtime on an ephemeral loopback port with a per-launch session token (passed via environment, kept in memory by the renderer). Data lives in the OS local app-data directory (`%LOCALAPPDATA%\com.mindora.desktop` on Windows), and uninstalling leaves it intact. See [docs/DESKTOP_ARCHITECTURE.md](docs/DESKTOP_ARCHITECTURE.md).

Desktop launch sequence:

```mermaid
sequenceDiagram
    participant User
    participant Shell as Tauri shell (Rust)
    participant Node as Bundled Node backend
    participant UI as React app (WebView)
    User->>Shell: Launch Mindora
    Shell->>Shell: Resolve local data dir · generate session token
    Shell->>Node: Start sidecar (workspaces init + migrations)
    Node-->>Shell: {"type":"ready","port": <ephemeral>}
    Shell->>Node: GET /api/health (with token)
    Shell-->>UI: backend_connection { baseUrl, sessionToken }
    UI->>Node: API calls with token
    User->>Shell: Close window
    Shell->>Node: POST /api/desktop/shutdown
    Node-->>Shell: Close HTTP + SQLite, exit
```

Further reading: [Architecture](docs/ARCHITECTURE.md) · [Data model](docs/DATA_MODEL.md) · [Desktop architecture](docs/DESKTOP_ARCHITECTURE.md) · [Security](docs/SECURITY.md) · [Migration](docs/MIGRATION.md) · [AI architecture](docs/AI_ARCHITECTURE.md)

---

## Quick start (browser/development)

Requirements: **Node.js 24 or newer** (Mindora uses the built-in `node:sqlite`).

```bash
npm install
npm run dev
```

`npm run dev` starts the local API and the Vite frontend together. Open the printed Vite URL (default `http://localhost:5173`); the API runs on port `3001`.

Production build:

```bash
npm run build
npm start
```

`npm start` serves the built frontend and API at `http://127.0.0.1:3001` (or `PORT` when set).

### Where data lives (browser/dev)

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

## Desktop application

Mindora ships as a Tauri 2 desktop app: a thin Rust shell (window, menus, single-instance, native dialogs) supervises the existing Express backend running on a bundled, pinned Node.js runtime (v24.24.0, checksum-verified — users never install Node). The backend binds an ephemeral loopback port, requires a per-launch session token, and stores data in the OS local app-data directory; uninstalling never deletes user data.

```bash
npm run desktop:prepare   # one-time: pinned Node binary for your platform
npm run desktop:dev       # desktop development
npm run desktop:build     # packaged installers (Windows NSIS, macOS DMG, Linux deb/AppImage per target)
```

End users: [docs/DESKTOP_INSTALLATION.md](docs/DESKTOP_INSTALLATION.md). Release installer: [Mindora-Setup.exe (v2.0.0)](https://github.com/krishnakrsingh/mindora/releases/download/v2.0.0/Mindora-Setup.exe). Browser development (`npm run dev`) is unchanged.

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

Optional embeddings: `MINDORA_EMBEDDING_PROVIDER=ollama|openai|gemini`, `MINDORA_EMBEDDING_MODEL=…`. Without an embedding provider, retrieval is labeled **lexical BM25**; with one, it is **hybrid BM25 + semantic vectors + RRF**. Mindora is fully usable with no AI provider configured.

---

## MCP configuration

Build first (`npm run build`), then point your MCP client at the bundled server:

```json
{
  "mcpServers": {
    "mindora": {
      "command": "node",
      "args": ["/absolute/path/to/mindora/dist-server/mcp-server.js"],
      "env": { "MINDORA_WORKSPACE_ID": "your-workspace-id" }
    }
  }
}
```

In the desktop app, **Settings → Copy MCP config** generates the equivalent configuration for the packaged runtime and database — no separate Node installation needed. Without `MINDORA_WORKSPACE_ID`, the server uses the active workspace in the same database; all tools accept an optional `workspaceId`, validated against the server scope. See [docs/MINDORA_MCP_GUIDE.md](docs/MINDORA_MCP_GUIDE.md).

---

## Markdown support

Canonical page content is Markdown and round-trips through the editor: CommonMark/GFM via TipTap Markdown, tables, task lists, fenced code, KaTeX math (`$...$`, `$$...$$`), Mermaid fences, wikilinks, and relative attachment links. Original frontmatter is preserved across edits, and imported Markdown remains recoverable in page revisions.

---

## Repository map

New here? This table explains where everything lives, in plain language. Full documentation index: [docs/README.md](docs/README.md).

| Folder | What's inside |
|---|---|
| `installer/` | The Windows installer (`Mindora-Setup.exe`) |
| `docs/` | All documentation |
| `src/` | The app screens you see and click |
| `server/` | The local backend (stores everything in SQLite) |
| `src-tauri/` | The desktop shell (window + starts the backend) |
| `tests/` | Automated correctness checks |
| `scripts/` | Build and release helper tools |
| `public/` | Images and icons used by the app |
| `config/` | Build and tool settings (TypeScript, Vite, tests, bundler) — one folder for all of them |

---

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Local API + Vite development frontend |
| `npm run build` | Typecheck, build frontend and server/MCP bundles |
| `npm start` | Run the production local server |
| `npm run start:mcp` | Run the built MCP stdio server |
| `npm run typecheck` | Strict frontend and server TypeScript |
| `npm test` | Unit/integration tests (Vitest) |
| `npm run test:e2e` | Build then Playwright browser tests (requires Chrome) |
| `npm run db:migrate -- <file>` | Migrate a legacy `mindora_v1_state` JSON file |
| `node scripts/secret-scan.mjs` | Credential scan of tracked files |
| `npm run verify` | Typecheck, tests, production build, bundle budget |
| `npm run desktop:prepare` | Download + checksum-verify the pinned Node runtime into `src-tauri/binaries/` |
| `npm run desktop:dev` | Tauri desktop development (Vite frontend + bundled-runtime sidecar backend) |
| `npm run desktop:build` | Build the packaged desktop application/installers for the host platform |
| `npm run desktop:build:windows` | Build the Windows x64 NSIS installer (`Mindora-Setup.exe`) |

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

Unit and integration tests cover formula security, Markdown link parsing, CSV edge cases, chunking, transactions/revisions, the object model and its invariants (one object in many views, cross-view propagation, deletion safety, rename/link preservation), typed databases, relations/rollups/views, graph/canvas integrity, backup/restore, migrations, API validation, AI streaming/retrieval/cancellation, security regressions, the desktop sidecar protocol, and real SDK MCP transports (in-memory and stdio). Playwright browser tests cover autosave/reload, command palette, collections and side peeks, canvas persistence and connections, failed-save recovery, Markdown round trips, wikilink navigation, uploads, backup download, and legacy redirects. The initial bundle budget (400 KiB JS / 120 KiB CSS) is enforced by `scripts/check-bundle.mjs`. See [docs/TESTING.md](docs/TESTING.md).

---

## FAQ & troubleshooting

**Where is my data stored?**
Desktop app: `%LOCALAPPDATA%\com.mindora.desktop\` on Windows (`database\mindora.sqlite`, plus `attachments\`, `backups\`, `logs\`). macOS: `~/Library/Application Support/com.mindora.desktop/`. Linux: `~/.local/share/com.mindora.desktop/`. Use **Settings → Open data folder** in the app to jump straight there. Browser/dev builds use `./data/` in the project folder (or `MINDORA_DATA_DIR`).

**How do I back up or move to another computer?**
In the app: **Vault & backup → Export complete backup** gives you one checksummed file. On the new machine, install Mindora and use **Restore complete backup** to import it. Alternatively, with Mindora closed, copy the whole data folder above to the same location on the new machine.

**I used the old browser version. How do I bring my notes over?**
Export a complete backup from the browser app (**Vault & backup**) and restore it in the desktop app — or, if you have the old `mindora.sqlite` file, use **Settings → Import existing database…** in the desktop app (your current database is backed up first; the source file is never modified). The desktop app cannot read your browser's localStorage directly, which is why the backup export is the bridge.

**Does uninstalling delete my notes?**
No. Uninstalling removes only the program; your data folder is deliberately left in place, so reinstalling brings everything back. To erase everything, uninstall and then delete the data folder above.

**The AI panel says no provider is available.**
AI is optional. Either run [Ollama](https://ollama.com) locally (default endpoint `http://127.0.0.1:11434`), or add a cloud API key under **Settings → AI provider**. Keys are kept only for the current session — you will be asked again after restarting the desktop app. See [AI provider setup](#ai-provider-setup).

**How do I connect Claude Desktop / Cursor / another MCP client?**
In the desktop app: **Settings → Copy MCP config**, then paste it into your client's MCP configuration. It points at the bundled runtime and this same database — no separate Node.js install needed. See [MCP configuration](#mcp-configuration).

**Can I open Mindora twice?**
No — a second launch simply focuses the existing window. This protects your database from conflicting writers.

**I deleted something by mistake.**
Archived objects can be restored from the **Archive** section in the sidebar. For edited documents, use the history (clock) button in the editor toolbar to restore an earlier revision. For anything bigger, restore a backup (**Vault & backup → Restore complete backup**).

**The window or layout looks wrong after moving displays.**
Mindora remembers its window size and position. If it ever opens off-screen, move it back with `Alt+Space` → *Move* (Windows) or delete the window-state file in the data folder while Mindora is closed.

**Still stuck?**
Check `logs\backend.log` in the data folder (desktop) — it records backend startup and errors in plain language. Then open an issue with that log attached (no secrets are written to it).

---

## Known limitations

- No CRDT real-time multiplayer editing. Cross-tab refresh uses `BroadcastChannel`; saves use optimistic revisions, and concurrent edits in two tabs are detected, not merged.
- Calendar and timeline views group records by date property; they are not full scheduling tools.
- Semantic retrieval requires a configured embedding provider; otherwise retrieval is lexical BM25.
- AI requires a reachable provider. No local model is bundled.
- The graph layout is Cytoscape COSE and can be slow for very large graphs.
- Attachments are limited to 50 MB and an allowlist of MIME types.
- No plugin system, mobile native app, or end-to-end encryption.
- File history rewriting for the historical leaked key requires explicit authorization.
- Legacy `/api/pages`, `/api/databases`, and `/api/canvases` endpoints remain as compatibility/rollback surfaces over the legacy tables; the v2 object API and UI are canonical. Data created through the legacy endpoints is folded into the object model by the startup migration.
- Server state is managed with URL-driven routing and targeted refetches (no TanStack Query in this phase; see `docs/ARCHITECTURE.md`).
