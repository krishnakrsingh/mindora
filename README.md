<p align="center">
  <img src="public/logo.png" width="84" alt="Mindora logo">
</p>

<h1 align="center">Mindora</h1>

<p align="center"><strong>Local-first knowledge workspace.</strong> One object, many lenses.</p>

<p align="center">
  Notes, databases, graph, canvas and AI — in one private app on your own computer.<br>
  No account. No cloud. Your data stays yours.
</p>

<p align="center">
  <a href="https://github.com/krishnakrsingh/mindora/releases/download/v2.0.0/Mindora-Setup.exe"><b>Download for Windows</b></a>
  ·
  <a href="installer/Mindora-Setup.exe">Installer in this repo</a>
  ·
  <a href="docs/DESKTOP_INSTALLATION.md">Install guide</a>
  ·
  <a href="docs/README.md">All documentation</a>
</p>

<p align="center">
  <img src="docs/assets/readme/object.png" alt="Mindora — writing a note with properties, outline and backlinks" width="100%">
</p>

---

## Why Mindora

Most tools make you choose up front: is this a document, a database row, or a card on a board? Mindora doesn't. Every note, record and collection is **one object with one identity** — write it once, then see it as a page, a table row, a graph node, a calendar entry, or a canvas card. Edit it anywhere; it's updated everywhere.

- **Document-first** — writing is the default; structure comes later, only if you want it.
- **Local-first** — everything lives in a SQLite database on your machine. Works offline.
- **Deletable views, safe objects** — deleting a view or collection never deletes the objects in it.

## Features

| | |
|---|---|
| **Write** | Rich editor + Markdown, autosave with history, slash commands, math, diagrams, attachments |
| **Organize** | Library tree, tags, pinning, archive — plus types with custom properties (status, dates, relations, formulas) |
| **Collections** | Table, Board, List, Gallery, Calendar, Timeline, Graph and Canvas views over the same objects |
| **Connect** | Wikilinks with automatic backlinks, graph view, canvas with real object references |
| **Find** | Instant search across titles, content, properties and tags; `Ctrl+K` command palette |
| **AI (optional)** | Ask your workspace questions with cited answers — local Ollama or cloud providers |
| **Automate** | Built-in MCP server so Claude Desktop, Cursor and other tools can work with your notes |
| **Yours** | Checksummed backups, Markdown vault export, Obsidian import, one-click restore |

## Get started

**Windows:** download `Mindora-Setup.exe` (above), run it, launch Mindora from the Start menu. Nothing else to install.

**First minutes:**

1. Type in the Home capture box → **Capture** — that's your first note.
2. Write with `/` for blocks, `[[` to link other notes, `#tag` to tag.
3. Make a **Collection** (`+ New` → Collection), add records, switch between Table / Board / Graph / Canvas tabs.
4. Click any row to preview it without leaving the page.
5. Back up anytime from the top-bar archive icon (**Vault & backup**).

Shortcuts: `Ctrl+K` palette · `Ctrl+N` new page · `Ctrl+S` save · typing `/` blocks · `[[` links · `Esc` close.

## For developers

Browser development (needs Node.js 24+):

```bash
npm install
npm run dev        # http://localhost:5173
```

Desktop development & builds:

```bash
npm run desktop:prepare   # pinned Node runtime for the desktop shell
npm run desktop:dev       # run the desktop app
npm run desktop:build     # build installers
```

**How it fits together:** a React frontend talks to one local Node backend (Express + SQLite). The desktop app is a thin Tauri shell that starts that same backend with a bundled Node runtime — same app, same database, whether you run it in a window or a browser. Details: [Architecture](docs/ARCHITECTURE.md) · [Data model](docs/DATA_MODEL.md) · [Desktop architecture](docs/DESKTOP_ARCHITECTURE.md).

## Documentation

- [Installation guide](docs/DESKTOP_INSTALLATION.md) — installing, updating, backing up, uninstalling
- [Documentation index](docs/README.md) — everything, organized
- [MCP guide](docs/MINDORA_MCP_GUIDE.md) — connecting external AI tools
- [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) · [Migration](docs/MIGRATION.md)

---

Mindora is local-first software: your notes are files on your disk, in a database you can back up, copy, and take anywhere. Third-party licenses: [docs/legal/THIRD_PARTY_NOTICES.md](docs/legal/THIRD_PARTY_NOTICES.md).
