# Mindora Engineering Log

## v2 Rehaul

**Date:** 2026-12-10  
**Runtime verified:** Node.js 26.14.0, Windows, Chrome

The previous build log is archived at `docs/archive/MINDORA_BUILD_LOG.md` and describes the original prototype, not the current application.

### What changed

- Replaced browser `localStorage` as canonical storage with SQLite (`node:sqlite`, WAL, foreign keys, transactions, migrations, indexes, revisions).
- Replaced the custom textarea/line renderer with TipTap/ProseMirror plus Markdown round-tripping, math, tables, tasks, code highlighting, callouts, Mermaid, images, attachments, slash commands, drag handles, source/read modes, and version history.
- Replaced `new Function` formula evaluation with a safe AST interpreter.
- Rebuilt the database subsystem with typed properties, relations, rollups, persisted views, filters, sorts, grouping, calendar, timeline, pagination, column management, record inspector, and CSV preview/import.
- Replaced the stale-closure canvas with React Flow/XYFlow, real handles, connections, edge editing, resizing, copy/paste, undo/redo, grouping, and batched persistence.
- Replaced the canvas-based graph with Cytoscape, real entity relationships, filters, accessible list, live refresh, and persisted positions.
- Replaced the fake AI fallback and MCP shell with real streaming provider adapters and an official SDK MCP stdio server sharing SQLite.
- Rebuilt backup/restore, Obsidian import, Markdown vault export, attachments, search (FTS5), retrieval (BM25, optional embeddings, RRF), and UI.
- Removed the historical hard-coded credential check; legacy secrets are scrubbed before migration and backup.

### Verification (commands actually run)

| Gate | Result |
|---|---|
| `npm run typecheck` (strict; unused checks enabled) | Pass |
| `npm test` (Vitest) | 14 files, 66 tests passed |
| `npm run build` (frontend + server + MCP bundles) | Pass |
| Initial bundle budget | 306.7 KiB JS / 58.6 KiB CSS (budget 400/120) |
| `npm run test:e2e` (Playwright, real Chrome) | 12 tests passed |
| Lighthouse (home, production build) | Accessibility 1.0, Best Practices 1.0, SEO 1.0 |
| `npm audit` | 0 vulnerabilities |
| `node scripts/secret-scan.mjs` | Clean |

### Environment notes

- `node:sqlite` is built into Node; the server requires Node 24+.
- The production server binds to `127.0.0.1` by default.
- AI tests use a local HTTP test double for the Ollama wire protocol; production code contains no fake provider responses.
- E2E runs against `dist/` with a temporary data directory and installed Chrome.

### Known limitations

See the limitations section in `README.md`. No feature is listed as complete unless it is implemented and covered by tests.

---

## V2 object-workspace rebuild (2026-12-10)

Completed the object-centric rebuild on top of the verified v2 backend (object core, view service, migration, v3 backups, `/api/v2/*`, MCP object tools):

- **Shell rewired** (`src/App.tsx`): one sidebar (workspace switcher, search entry, creation menu, Home, one Library tree with drag-and-drop, Pinned/Recent/Archive, one Settings), one topbar search/AI/backup/appearance/settings, contextual AI panel with `initialPrompt`, legacy browser migration retained.
- **Routes**: `/object/:id` (document detail or collection workspace, `?view=`/`?peek=` in URL), `/view/:viewId`, `/search`, plus `/page`, `/database`, `/canvas`, `/graph` legacy redirects. `GET /api/v2/objects/:id` resolves titles and legacy IDs to the canonical object; the client normalizes the URL to the canonical ID.
- **One `ObjectDetail`** for full pages, rows, search results, and side peeks; collections are objects with one view-tab system (table/board/list/gallery/calendar/timeline/graph/canvas) and per-view persisted layout.
- **Styles** for the v2 shell/home/object/collection/peek layouts added to `src/styles/index.css` (responsive to mobile).
- **Fixes found by tests**: `defaultTypeId` now ensures builtin types on fresh workspaces instead of throwing; MCP search returns canonical `citations` alongside `results`; MCP tests assert through the canonical object service; the legacy browser-migration endpoint re-runs the object migration so imported pages land in the Library.
- **Verification**: `npm run typecheck` clean; **73 Vitest tests pass** (16 files, including new `tests/v2.invariants.test.ts` — multi-view identity, cross-view propagation, view/collection deletion safety, rename/link preservation, canvas layout independence); **14 Playwright E2E tests pass** rewritten for v2 workflows (capture, side peek, canvas connection, legacy redirects, migration); production build within budget (initial JS 318.5 KiB / CSS 77.2 KiB); `npm audit` 0 vulnerabilities; secret scan clean.
- **Migration/rollback drill** on copied databases: seeded legacy data migrated with verification (`missingMappings/missingTargets/unresolvedLinks: 0`, unambiguous record→page merge recorded), second run reported `already-migrated`, and restoring the pre-v2 backup reproduced exact legacy counts (rollback path verified). Copy of the live `data/` database also migrated idempotently with a pre-migration backup.
- **Production startup check**: built server on a fresh data dir answered `/api/health`, `/api/v2/bootstrap`, and the SPA shell (HTTP 200).
- TanStack Query was **not** adopted this phase; URL-driven state plus targeted refetch/invalidation through `v2Api` is the documented pattern (see `docs/ARCHITECTURE.md`).

---

## Desktop distribution: Tauri 2 + bundled Node sidecar (2026-12-11)

The existing V2 backend/frontend were packaged — not rewritten — as an installable desktop product:

- **Tauri 2 shell** (`src-tauri/`): thin Rust host (window/menu lifecycle, single-instance, window-state, native dialogs, least-privilege capabilities — no shell/fs permissions for the renderer) supervising the backend as a managed child process. Rust unit tests cover the ready-handshake parser, HTTP status parsing, and token generation.
- **Backend desktop mode** (`server/index.ts`): ephemeral loopback port, one structured `{"type":"ready","protocol":1,...}` stdout line after migrations, per-launch session token (env-passed, constant-time check, 401 without it), Tauri-origin CORS, attachment-media token exception, authenticated graceful-shutdown endpoint. Covered by `tests/desktop.test.ts` (real spawned server: ready line, 401/200, preflight, evil-origin 403, exit 0). Browser mode unchanged.
- **Bundled runtime**: `scripts/prepare-node-runtime.mjs` downloads pinned Node **v24.24.0**, verifies SHA-256 against official `SHASUMS256.txt`, sanity-checks `node:sqlite`, installs `mindora-node-<triple>` for `bundle.externalBin`. `tsup.config.ts` now emits fully inlined single-file server+MCP bundles (`createRequire` banner for CJS deps) so the sidecar needs no `node_modules`.
- **Frontend**: central client (`src/services/http.ts`) boots via the restricted `backend_connection` command in Tauri (in-memory token only), with the AI stream, vault downloads, and CSV export routed through it; attachment URLs convert display↔storage so Markdown stays portable. Settings gained a desktop section: copy MCP config, restart backend, import existing database (backup-first), open data folder. App shows a backend-down recovery banner.
- **Data**: `%LOCALAPPDATA%\com.mindora.desktop\{database,attachments,backups,logs,recovery,configuration}` (local, non-roaming). First-run legacy-DB copy + Settings import; uninstall preserves data.
- **Installer built and exercised for real**: `Mindora-Setup.exe` (NSIS, per-user, WebView2 downloadBootstrapper, 26.6 MiB) silently installed, launched from the install dir with **no** system Node involvement, window titled “Mindora”, sidecar child of the shell, backend ready on an ephemeral port, all capabilities intact (same embedded React build). Verified: graceful close with **no orphaned Node process**, uninstall → data intact → reinstall → relaunch restores workspace, single-instance enforcement, packaged MCP over stdio (19 tools, create/search with citations, object present in the desktop DB and persistent across relaunch).
- **Performance measured** (reference machine): cold start — window 0.31 s, backend ready 0.73 s; idle CPU ≈0.3% of one core; idle memory — shell ≈6 MB + Node ≈32 MB private, WebView2 family ≈420 MB private (renderer ≈329 MB private/142 MB WS; total ≈460 MB private across 8 processes) — above the <250 MB private-bytes aim, dominated by Chromium renderer commit, reported without adjustment.
- **Bugs found & fixed by testing the packaged artifact**: `\\?\`-prefixed entry paths made Node exit silently (paths normalized in the shell); stdin-EOF shutdown fired instantly under a null stdin (removed; HTTP shutdown is the graceful path).
- **Cross-platform**: CI workflow (`.github/workflows/desktop.yml`) builds Windows x64/macOS ARM64+x64/Linux x64+ARM64 on native runners with per-target runtime preparation; only the Windows target was built and installed/tested in this environment — macOS/Linux are configured, not yet verified. No updater is configured (manual installer upgrades; data preserved by construction); no signing keys in the repo. Docs: `docs/DESKTOP_ARCHITECTURE.md`, `docs/DESKTOP_INSTALLATION.md`.

