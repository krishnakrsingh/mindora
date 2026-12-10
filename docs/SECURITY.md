# Mindora Security Model

## Trust boundaries

- The local API is trusted by the browser UI but validates every request body.
- The MCP server may be driven by an external AI client. Its arguments are untrusted and workspace-scoped.
- Imported Markdown, ZIPs, backups, CSV, and AI provider output are untrusted.
- Retrieved workspace content is untrusted when placed in an AI prompt.

## Network exposure

The server binds to `127.0.0.1` unless `HOST` is explicitly changed. Mutating cross-origin requests are rejected based on the `Origin` header. Do not expose the server to a network without an authenticated reverse proxy and TLS.

## HTTP headers

The API/static server sets:

- Content-Security-Policy: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`
- X-Content-Type-Options: nosniff
- X-Frame-Options: DENY
- Referrer-Policy: no-referrer
- Cross-Origin-Resource-Policy: same-origin

No remote fonts or scripts are required.

## Credentials

- API keys live in server session memory or provider environment variables.
- They are never written to SQLite, workspace JSON, backups, exported Markdown, or logs.
- The client receives only `keyConfigured` booleans.
- Base64 encoding is not encryption and is not used to persist keys.
- Legacy `mindora_v1_state` credentials are scrubbed recursively before migration and before the recovery backup is written.

### Historical exposure

The original prototype committed a Google API key to Git history. It must be treated as compromised:

1. Revoke/rotate it at the provider.
2. Remove hard-coded copies.
3. With authorization, rewrite history using `git filter-repo` or BFG and coordinate any force-push.
4. Reclone affected checkouts.
5. Run `node scripts/secret-scan.mjs` in CI.

Mindora does not rewrite a shared remote automatically.

## Input validation

- Zod schemas validate HTTP payloads and MCP tool arguments.
- Services validate entity existence, workspace ownership, types, values, parent cycles, relation targets, and canvas geometry.
- SQL uses prepared statements with bound parameters.
- JSON from storage/imports is parsed defensively.

## Rendering

- Markdown rendering uses `rehype-sanitize` with an explicit schema.
- Mermaid uses `securityLevel: 'strict'` and the resulting SVG is sanitized with DOMPurify (scripts, event handlers, iframes, objects, and foreignObject are forbidden).
- No application feature uses `dangerouslySetInnerHTML` for user Markdown.
- Formula evaluation is a custom AST interpreter with allowlisted functions and no JavaScript execution.

## Files and paths

- Obsidian import rejects absolute paths, drive paths, `..` traversal, and oversized archives (100 MB compressed, 250 MB expanded).
- Attachment file names are sanitized; storage names are random UUIDs.
- Attachment storage paths are resolved and checked to stay inside `data/attachments/`.
- Attachment types are allowlisted and limited to 50 MB.
- ZIP entries are read in memory and validated before writing.

## AI context

- Keys are never placed in URL query strings.
- The UI indicates local vs cloud providers and context scope.
- Documents are sent to a provider only when the user sends an AI request using that provider.
- `localOnly` context forces the local Ollama adapter.
- Retrieved content is explicitly separated from instructions and labeled untrusted.

## MCP permissions

- Tools are scoped to one workspace (`MINDORA_WORKSPACE_ID` or the active workspace).
- Cross-workspace IDs are rejected.
- Destructive delete requires `confirm: true`.
- Inputs are validated with Zod; partial updates never null omitted fields.
- The process uses the same filesystem permissions as the user running it.

## Known residual risks

- A compromised local machine or malicious browser extension can read data.
- Session keys are accessible to code running in the server process.
- Attachments may contain malicious content; the UI only supports safe embedding types, but downloaded files should be treated as untrusted.
- SQLite backups contain all workspace data and must be protected like the original.
- AI providers receive the prompt and retrieved excerpts when used.
