# Mindora MCP Integration Guide

Mindora exposes a real **Model Context Protocol** server built with the official `@modelcontextprotocol/sdk`. It runs over **stdio** and shares Mindora's SQLite database and service layer, so changes are visible to the application and vice versa.

## Build and run

```bash
npm install
npm run build
npm run start:mcp
```

The executable is `dist-server/mcp-server.js` (also exposed as the `mindora-mcp` bin when the package is linked/installed).

## Client configuration

Example for Claude Desktop, Claude Code, Cursor, or another MCP client:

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

If `MINDORA_WORKSPACE_ID` is omitted, the server uses the active workspace stored in the shared database. Tools accept an optional `workspaceId`, which must match the server scope.

## Tools

| Tool | Purpose |
|---|---|
| `mindora_search_notes` | Hybrid lexical/semantic retrieval with citations; optional page/tag scope. |
| `mindora_read_note` | Read a page by title or ID with metadata, tags, hierarchy, revision. |
| `mindora_create_note` | Create a Markdown note; optional ID makes it idempotent. |
| `mindora_update_note` | True partial update of title, content, tags, icon, parent, favorite, or revision check. |
| `mindora_list_pages` | List pages, optionally by parent or query. |
| `mindora_delete_note` | Delete with required `confirm: true`; children are reparented and references cleaned. |
| `mindora_get_backlinks` | Incoming wikilinks with aliases, headings, and excerpts. |
| `mindora_search_tags` | Canonical tags with association counts. |
| `mindora_get_graph` | Real graph of pages, tags, databases, records, relations, hierarchy, wikilinks, and canvas references. |
| `mindora_get_workspace_structure` | Workspace, page hierarchy, databases/properties/views, canvases. |
| `mindora_query_database` | Query records with typed properties, formulas, rollups, relations, pagination. |
| `mindora_create_database_record` | Create a typed record. |
| `mindora_update_database_record` | Partial typed update with revision check. |
| `mindora_create_record` / `mindora_update_record` | Aliases for the two record tools. |
| `mindora_search_objects` | Search canonical objects (title/body/properties/tags) with citations. |
| `mindora_link_objects` | Set relation-property targets between objects. |
| `mindora_get_view` | View definition plus query results, or canvas items/edges for canvas views. |
| `mindora_canvas_items` | Canvas view items and visual-only annotation edges. |

Since the v2 object model, “notes”, “pages”, and “records” are all objects: the legacy tool names above operate on canonical objects (a created note is immediately visible in the app's Library, search, graph, and MCP reads), and search tools return `results` plus canonical `citations` (`id`, title, type, excerpt, score).

## Guarantees

- **No field erasure:** omitting `title` or `content` leaves it unchanged.
- **Validation:** every argument is checked with Zod and by the service layer.
- **Workspace isolation:** IDs from another workspace are rejected.
- **Destructive protection:** deletion requires explicit confirmation.
- **Shared persistence:** the MCP process opens the same database file.
- **Idempotency:** create calls with an existing `id` return the existing entity.
- **Cancellation:** the SDK request signal is forwarded to retrieval/embedding work.

## Tested transport

`tests/mcp.stdio.test.ts` launches the actual server as a child process over stdin/stdout using the official `StdioClientTransport`, calls tools, and verifies the application process sees the same SQLite writes. `tests/mcp.test.ts` covers the SDK in-memory transport and protocol negotiation.

## Troubleshooting

- Use an absolute path to `dist-server/mcp-server.js`.
- Run `npm run build` after source changes.
- Ensure the MCP client's environment can access the same `MINDORA_DATA_DIR`/database as the app.
- Check the client's MCP logs for stderr from the server.
- Keep Node.js 24 or newer.
