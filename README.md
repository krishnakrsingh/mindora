<p align="center">
  <img src="public/logo.png" width="84" alt="Mindora logo">
</p>

<h1 align="center">Mindora</h1>

<p align="center"><strong>Local-first knowledge workspace for Windows.</strong> One object, many lenses.</p>

<p align="center">
  <a href="https://github.com/krishnakrsingh/mindora/releases/latest"><img src="https://img.shields.io/badge/Release-Windows%20Installer-blue?style=flat-square" alt="Windows Installer"></a>
  <img src="https://img.shields.io/badge/Stack-Tauri%20%7C%20React%20%7C%20SQLite-181717?style=flat-square" alt="Tech Stack">
  <img src="https://img.shields.io/badge/License-MIT-green?style=flat-square" alt="MIT License">
</p>

<p align="center">
  Notes, databases, graph, canvas, and optional AI — stored in SQLite on your machine.<br>
  No account. No cloud. Your data stays yours.
</p>

<p align="center">
  <a href="https://github.com/krishnakrsingh/mindora/releases/latest"><b>Download latest release</b></a> ·
  <a href="docs/DESKTOP_INSTALLATION.md">Install guide</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/MINDORA_MCP_GUIDE.md">MCP guide</a>
</p>

<p align="center">
  <img src="docs/assets/readme/object.png" alt="Mindora — writing a note with properties, outline and backlinks" width="100%">
</p>

---

## Why Mindora

Most tools force you to decide up front whether something is a doc, a database row, or a board card. In Mindora, every note and record is **one object with one identity** — view and edit it as a page, table row, board card, calendar entry, graph node, or canvas item. Changes sync everywhere instantly.

| Capability | Details |
| :--- | :--- |
| **Write** | Rich editor + Markdown, autosave with history, slash commands, math, diagrams, attachments |
| **Organize** | Library tree, tags, pinning, archive, custom property schemas (status, dates, relations, formulas) |
| **Views** | Table, Board, List, Gallery, Calendar, Timeline, Graph, and Canvas over the same objects |
| **Connect & Find** | `[[` wikilinks with automatic backlinks, instant search, `Ctrl+K` command palette |
| **AI (Optional)** | Cited Q&A over your workspace via local Ollama or bring-your-own cloud provider |
| **MCP Server** | Built-in Model Context Protocol server for Claude Desktop, Cursor & other AI tools |
| **Portable** | Checksummed local backups, Markdown vault export, Obsidian import, one-click restore |

---

## Architecture

A React/TypeScript frontend talks to a local Node backend (Express + SQLite). The desktop app wraps that same backend in a thin Tauri shell with a bundled Node runtime — identical app and database whether run as a Windows executable or in a browser.

- [Architecture](docs/ARCHITECTURE.md) · [Data model](docs/DATA_MODEL.md) · [Desktop architecture](docs/DESKTOP_ARCHITECTURE.md)
- [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) · [Migration](docs/MIGRATION.md)

---

## Quick Start

### End Users (Windows)
Download **`Mindora-Setup.exe`** from [Releases](https://github.com/krishnakrsingh/mindora/releases/latest) and run the installer.

### Developers (Node.js 24+)
```bash
git clone https://github.com/krishnakrsingh/mindora
cd mindora
npm install
npm run dev              # Web app at http://localhost:5173
```

Desktop build:
```bash
npm run desktop:prepare  # Prepare pinned Node runtime
npm run desktop:dev      # Launch Tauri desktop window
npm run desktop:build    # Build installer
```

---

## License

[MIT](LICENSE) · Third-party notices: [docs/legal/THIRD_PARTY_NOTICES.md](docs/legal/THIRD_PARTY_NOTICES.md) · [krishnakr.com](https://krishnakr.com)
