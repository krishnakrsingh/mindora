# Mindora Desktop Architecture

Mindora Desktop packages the existing Mindora V2 product — object-centric, document-first, local-first; React frontend, Express/`node:sqlite` backend, MCP SDK server — as an installable native application:

```text
Tauri 2 shell (Rust, thin) ──spawns/supervises──> Bundled Node.js runtime (pinned, official binary)
        │                                                     │ runs dist-server/index.js
        └── System WebView ──loopback HTTP + session token──> Express API ──> SQLite (OS app-data dir)
React app (compiled assets bundled by Tauri)                  └── MCP: packaged mcp-server.js (stdio)
```

Rust owns only the desktop lifecycle. Node owns all application services and database access. No business logic was rewritten in Rust, and there is no second backend.

## Rust shell responsibilities (`src-tauri/src/lib.rs`)

- Native window (1440×900 default, 900×600 minimum, resizable/maximizable), native application menu (Mindora/Edit/View with predefined edit roles, Settings, Open Data Folder, About, Reload, Quit), correct title/icon, no devtools in release builds (`devtools: false`, no `devtools` cargo feature).
- Single-instance enforcement (`tauri-plugin-single-instance`): a second launch focuses the existing window and exits; there is only ever one backend per data directory.
- Window-state persistence (`tauri-plugin-window-state`).
- Native dialogs (`tauri-plugin-dialog`) for About and the Settings “Import existing database” picker; the renderer's own file inputs continue to work inside the WebView.
- Sidecar supervision (below) and four restricted commands: `backend_connection`, `restart_backend`, `mcp_config`, `import_existing_database`, plus `open_data_folder` and `app_version`. The capability file (`src-tauri/capabilities/default.json`) grants the renderer **no shell execution and no filesystem access** — only `core:default`, event listen, dialog open/save/message, and window-state. A compromised WebView cannot spawn processes or read arbitrary files through Tauri.

## Node sidecar lifecycle

`start_backend` (spawned on a thread at launch so the window never blocks):

1. Resolves the **local** application-data directory (`app_local_data_dir` — `%LOCALAPPDATA%\com.mindora.desktop` on Windows; a roaming profile is never used for the database) and creates `database/ attachments/ backups/ logs/ recovery/ configuration/`.
2. First-run legacy import: if `database/mindora.sqlite` does not exist, copies (never moves/deletes) an existing Mindora database found via `MINDORA_LEGACY_DB`, `MINDORA_LEGACY_DATA_DIR`, or the development layout (`<cwd>/data/mindora.sqlite`, `<exe>/data/mindora.sqlite`), including `-wal`/`-shm` sidecars.
3. Generates a 256-bit per-launch session token with the OS CSPRNG (`getrandom` crate). The token is passed to the backend through the process **environment** (`MINDORA_SESSION_TOKEN`), never argv, never persisted.
4. Launches the bundled Node executable (`bundle.externalBin`, target-triple name in `src-tauri/binaries/`, prepared by `scripts/prepare-node-runtime.mjs`) running the bundled `dist-server/index.js`, with `MINDORA_DESKTOP=1`, `MINDORA_DATA_DIR`, and `MINDORA_DB_PATH` set. On Windows the child is created with `CREATE_NO_WINDOW` so no console window flashes.
5. Readiness protocol: the backend binds an **ephemeral loopback port** (`127.0.0.1:0` in desktop mode) and, after workspace init and migrations complete, writes exactly one structured line to stdout:
   `{"type":"ready","protocol":1,"host":"127.0.0.1","port":43827}`. All other backend logging goes to stderr, which the shell appends to `logs/backend.log`. Stdout is reserved for this handshake.
6. The shell then verifies `GET /api/health` with the session token (bounded retries, 20 s deadline) before exposing the connection.
7. `backend_connection` returns `{ baseUrl, sessionToken }` to the renderer; the frontend keeps both in memory only (`src/services/http.ts`) and attaches `x-mindora-token` on every API call through the central client (the AI streaming fetch, vault downloads, and CSV export included). Attachment media loads use the token as a `mindora_token` query parameter on loopback GETs only, because `<img>` cannot send headers.
8. Crash detection: stdout EOF after readiness clears the connection and emits `backend-down`; the app shows a recovery banner with **Restart backend**. Restart spawns a fresh backend/token/port and the frontend re-reads the connection.
9. Shutdown: window close triggers `POST /api/desktop/shutdown` (authenticated), the backend closes HTTP and SQLite and exits (bounded 3 s), then the shell kills the child only as a fallback. Verified: no orphaned Node processes after close.

Startup failure/timeout surfaces through the same banner path instead of a blank window, and the frontend polls `backend_connection` for up to 30 s during first render.

## Backend desktop mode (`server/index.ts`)

Active only when `MINDORA_DESKTOP=1`:

- Binds `127.0.0.1` on an ephemeral port (never `0.0.0.0`, never a fixed port).
- Every `/api/*` request requires the per-launch token (constant-time comparison via SHA-256 + `timingSafeEqual`); missing/wrong token → 401. The sole exception is loopback GET media (attachments) presenting the token as a query parameter.
- Host validation (loopback allowlist) and cross-origin mutation rejection are retained; Tauri WebView origins (`tauri.localhost`) are additionally allowed, and CORS headers are emitted only for allowlisted loopback/Tauri origins (preflight handled without a token).
- `POST /api/desktop/shutdown` performs graceful HTTP + SQLite close.
- The structured ready line is printed only after `ensureWorkspace()` and `migrateToObjectModel()` complete.

In browser/web mode none of this activates: no token is required, port/host come from `PORT`/`HOST`, and `npm run dev` (Vite + Express) is unchanged.

## Runtime packaging

- **Pinned runtime**: Node **v24.24.0** (current 24.x LTS at packaging time; bump `MINDORA_NODE_VERSION` deliberately after checking nodejs.org for newer 24.x security releases).
- `scripts/prepare-node-runtime.mjs` downloads the official archive for the exact target triple, verifies it against the official `SHASUMS256.txt`, extracts only `node[.exe]`, sanity-checks `--version` and `node:sqlite` availability when the target matches the host, and installs `src-tauri/binaries/mindora-node-<target-triple>[.exe]` (git-ignored). Re-runs are cached under `.cache/node-runtime/`.
- **Backend bundle**: `config/tsup.config.ts` produces single-file ESM bundles (`dist-server/index.js`, `dist-server/mcp-server.js`) with all npm dependencies inlined (`noExternal`), a `createRequire` banner for bundled CJS deps, and Node builtins external — including `node:sqlite`, which is dynamically imported in `server/db.ts` so bundlers preserve the `node:` specifier. The packaged app therefore needs no `node_modules` and no user-installed Node. `npm start` uses the same bundles.
- **Tauri bundling**: `bundle.externalBin: ["binaries/mindora-node"]` (Tauri places `mindora-node[.exe]` beside the app executable; the shell resolves both the plain and triple-suffixed names, and strips `\\?\` verbatim prefixes that otherwise make Node exit silently on Windows). `bundle.resources` maps `dist-server/{index,mcp-server}.js` into the install directory.
- The shell resolves the Node binary and server entry from, in order: env overrides (`MINDORA_NODE_PATH`, `MINDORA_SERVER_ENTRY`), the executable directory, the resource directory, then the development layout (`src-tauri/binaries/`, `./dist-server/`).

## Persistent data

```text
%LOCALAPPDATA%\com.mindora.desktop\        (macOS: ~/Library/Application Support/com.mindora.desktop, Linux: ~/.local/share/com.mindora.desktop)
├── database\mindora.sqlite               (MINDORA_DB_PATH)
├── attachments\  backups\  recovery\  logs\  configuration\
└── EBWebView\                            (WebView2 profile, managed by Tauri/Chromium)
```

The database is never stored in the install directory, resources, `src`, temp, or the process working directory. NSIS uninstall removes only program files; the data directory survives uninstall/reinstall (verified). Removing data is an explicit user action (delete the folder; see the installation guide).

Existing-data migration paths, in order: automatic first-run copy (above), Settings → *Import existing database…* (native picker; the current desktop DB is first backed up to `recovery/pre-import-*.sqlite`, the source file is never modified, the backend restarts on the imported DB), full v3 backup restore inside the app, and the legacy browser-state migration, which cannot read Chrome's localStorage from WebView2 — browser users export a complete backup (or Markdown vault) from the web build and restore/import it in the desktop app.

## MCP desktop integration

External MCP clients launch the **packaged** server with the **bundled** Node runtime — no separate Node installation, same database, stdout strictly protocol-only:

```json
{
  "mcpServers": {
    "mindora": {
      "command": "<install-dir>\\mindora-node.exe",
      "args": ["<install-dir>\\dist-server\\mcp-server.js"],
      "env": {
        "MINDORA_DATA_DIR": "<local app data>",
        "MINDORA_DB_PATH": "<local app data>\\database\\mindora.sqlite"
      }
    }
  }
}
```

Settings → *Copy MCP config* generates this for the actual install. The MCP process runs the existing SDK stdio server, opens the same SQLite file (WAL + busy timeout coordinate with the app backend), and its startup migration is fingerprint-idempotent, so concurrent launches do not re-migrate. Verified end-to-end with a real MCP client over stdio against the installed layout: initialize, `tools/list` (19 tools), create/search notes, and the created object present in the desktop database.

## AI & credentials

Ollama stays external (default `http://127.0.0.1:11434`, configurable/validated in Settings); no model is bundled. Cloud providers use the existing server-side adapters. API keys remain **session-only** (server memory or provider environment variables), exactly as in the web build: they are never written to workspace JSON, backups, logs, or — new in desktop — to disk by the shell. Native OS credential storage (Windows Credential Manager / Keychain / Secret Service) is the documented future upgrade path; until it is integrated, keys are intentionally re-entered per launch rather than persisted in plaintext. Mindora is fully usable with no AI configured.

## Security model

- Strict CSP (`default-src 'self'`; connect/img restricted to loopback http; no remote scripts, no `unsafe-eval`).
- Least-privilege Tauri capabilities (above); no shell/fs plugin permissions for the renderer.
- Loopback-only, ephemeral-port backend with per-launch bearer token, Host allowlist, origin validation for mutations, and CORS only for allowlisted origins.
- Token in environment (not argv), memory-only in the renderer, absent from localStorage, logs, backups, and URLs (except loopback media GETs).
- Existing backend hardening retained (input validation, path-traversal protections, attachment allowlists, security headers, secret scrubbing).
- No updater is configured: upgrades are manual installers over the preserved data directory. There are no placeholder update URLs and no signing keys in the repository. If the Tauri updater is adopted later, artifact signing keys must live only in CI secrets.

## Frontend integration

- `src/services/http.ts` is the single API client. Desktop bootstrap (`initDesktopConnection`, awaited in `main.tsx`) dynamic-imports `@tauri-apps/api/core` only inside a Tauri WebView, polls `backend_connection`, and thereafter prefixes every request with the sidecar base URL and token header. AI streaming, downloads, and CSV export go through the same helpers (`apiFetch`, `downloadViaApi`).
- Attachment URLs stored in Markdown remain relative/portable (`/api/...`); `toDisplayAssets`/`toStorageAssets` convert at the editor boundary in desktop mode, and `resolveAssetUrl` handles read-mode images and file links.
- Browser development is untouched: `npm run dev` still runs Vite (5173, `/api` proxy to 3001) + Express with no token and no Tauri.

## Performance (measured on the reference Windows machine)

- Cold start: window titled at ~0.31 s, backend ready at ~0.73 s after launch.
- Idle CPU: ~0.3% of one core over a 5 s sample (no polling loops; one WebView, one Node process).
- Idle memory: shell ≈ 6 MB private, Node backend ≈ 32 MB private; the WebView2 process family (browser, GPU, network, storage, renderer) sums to ≈ 420 MB private (≈ 470 MB working set total across 8 processes), dominated by the Chromium renderer (≈ 329 MB private / 142 MB WS). This exceeds the aspirational <250 MB private-bytes target — reported as-is; the renderer commit is Chromium/V8 heap behavior on the home screen, not application-owned buffers. Heavy views (editor, graph, canvas, AI, settings) remain lazy-loaded behind the existing bundle budget (initial JS ≈ 319 KiB).

## Development & packaging

```bash
npm run desktop:prepare   # pinned Node runtime -> src-tauri/binaries/
npm run desktop:dev       # prepare + tauri dev (Vite on 5173 + sidecar backend)
npm run desktop:build     # prepare + tauri build (all bundles for the host)
npm run desktop:build:windows
npx tauri build --target x86_64-pc-windows-msvc --bundles nsis
```

`beforeDevCommand` runs `npm run build:server && npm run dev:web`; `beforeBuildCommand` runs `npm run build`. CI (`.github/workflows/desktop.yml`) builds Windows x64 (NSIS), macOS ARM64/x64 (DMG), and Linux x64/ARM64 (deb + AppImage) on native runners with per-target runtime preparation. Signing/notarization secrets are consumed from CI secrets only when present; unsigned artifacts must not be presented as trusted.

## Updates

App binaries, bundled resources, and user data are fully separated. Installing a newer setup over an existing installation replaces only program files; the database, attachments, backups, and logs in the local app-data directory are untouched, and schema migrations run idempotently at backend startup. Uninstall likewise leaves data in place.

## Troubleshooting

- **Backend never becomes ready**: check `<data>/logs/backend.log`; use Settings → *Restart backend*.
- **Two Mindora windows**: single-instance focuses the existing window instead — by design.
- **MCP client cannot connect**: re-copy the config from Settings (paths change if the install moves); confirm the install directory still contains `mindora-node[.exe]` and `dist-server\mcp-server.js`.
- **Port conflicts**: desktop mode always uses an ephemeral port, so conflicts with dev servers (3001/5173) cannot occur; dev and desktop can even run side by side on different data directories (`MINDORA_DATA_DIR`).
