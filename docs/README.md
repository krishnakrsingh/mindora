# Documentation

Everything about Mindora, in plain language first, technical detail second.

## Start here

| Document | What it tells you |
|---|---|
| [Desktop installation guide](./DESKTOP_INSTALLATION.md) | How to install Mindora on Windows, where your data lives, how to update, back up, and uninstall safely. Start here if you just want to use the app. |
| [User guide](../README.md#first-steps) | Your first 10 minutes: capture a note, write, link, organize, and back up. |

## Going deeper

| Document | What it covers |
|---|---|
| [Desktop architecture](./DESKTOP_ARCHITECTURE.md) | How the desktop app works: the native shell, the bundled local backend, security, and data locations. |
| [Architecture](./ARCHITECTURE.md) | How the whole application is built (screens, server, database) for developers. |
| [Data model](./DATA_MODEL.md) | What an "object" is in Mindora and how notes, types, collections, views, and links relate. |
| [Migration guide](./MIGRATION.md) | Moving data from older Mindora versions and browsers without losing anything. |
| [Security](./SECURITY.md) | How Mindora protects your local data and what it never sends anywhere. |
| [AI architecture](./AI_ARCHITECTURE.md) | How search and AI answers work, and how citations are produced. |
| [Build log](./MINDORA_BUILD_LOG.md) | A running engineering log of how Mindora was built, release by release. |
| [Product architecture review](./PRODUCT_ARCHITECTURE_REVIEW.md) | The design decisions behind the object-centric model. |

## Reference guides

| Document | What it covers |
|---|---|
| [MCP guide](./MINDORA_MCP_GUIDE.md) | Connecting external AI tools (Claude Desktop, Cursor, agents) to your workspace. |
| [Mermaid guide](./MINDORA_MERMAID_GUIDE.md) | Writing diagrams inside your notes. |
| [Rollup guide](./MINDORA_ROLLUP_GUIDE.md) | Rolling up values from linked records in collections. |
| [Testing](./TESTING.md) | How Mindora is tested (for contributors). |

## Project map

| Folder | What's inside (plain English) |
|---|---|
| `installer/` | The Windows installer (`Mindora-Setup.exe`) — download, double-click, done. |
| `docs/` | All documentation (this folder). |
| `src/` | The app screens you see and click. |
| `server/` | The local backend that stores everything in SQLite. |
| `src-tauri/` | The desktop shell that opens the app window and starts the backend. |
| `tests/` | Automated checks that the app behaves correctly. |
| `scripts/` | Helper tools for building and releasing. |
| `public/` | Images and icons shown by the app. |
| `config/` | Build and tool settings, all in one folder. |
| `.github/` | Automation for building installers and checking code quality. |
