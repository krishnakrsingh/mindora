# Testing

## Commands

```bash
npm run typecheck
npm test
npm run test:e2e   # builds, then runs Playwright against the production server
npm run verify     # typecheck + unit/integration + build
```

## Unit and integration tests (Vitest)

Tests use isolated temporary SQLite databases (`tests/helpers/testDb.ts`) and never touch `data/`.

Coverage:

| Area | File |
|---|---|
| Safe formula AST and attack rejection | `tests/formula.test.ts` |
| Wikilink/tag/frontmatter parsing and rename | `tests/markdownLinks.test.ts` |
| CSV RFC edge cases and injection guard | `tests/csv.test.ts` |
| Markdown-aware chunking | `tests/chunking.test.ts` |
| SQLite CRUD, revisions, conflicts, hierarchy, workspace scoping, rename | `tests/services.persistence.test.ts` |
| Typed properties, formulas, relations, rollups, views, CSV round trip | `tests/services.databases.test.ts` |
| Graph relationships and canvas persistence/integrity | `tests/services.graph-canvas.test.ts` |
| Complete backup, restore with remapping, attachments, multiple workspaces, Markdown vault | `tests/services.backup.test.ts` |
| Legacy migration, hierarchy, schema, idempotency, secret scrub | `tests/services.migration.test.ts` |
| HTTP API validation, CRUD, conflicts, search, backup, honest AI errors | `tests/api.test.ts` |
| Provider streaming, persistence, citations, injection separation, failures, cancellation, RRF, model listing | `tests/ai.test.ts` |
| MCP SDK client over protocol transport, partial updates, errors, workspace scope | `tests.mcp.test.ts` |
| MCP stdio child process sharing SQLite with the app | `tests/mcp.stdio.test.ts` |
| XSS sanitization, path traversal, attachment names, credential scrub | `tests/security.test.ts` |

The pre-rehaul tests for deleted modules were superseded by these files.

## Browser tests (Playwright)

`tests/e2e/app.spec.ts` runs against the production build using installed Chrome:

- Document creation, autosave, and reload persistence.
- Command palette via keyboard and database creation.
- Dark mode and settings.
- Canvas node persistence.
- Recovery from a simulated failed save.
- One-time legacy browser migration with a scrubbed recovery copy.
- Markdown round trip (frontmatter, code, tables, math, wikilinks).
- Wikilink navigation in write and read modes.
- Image attachment upload and reload.
- Real canvas connection creation and persistence.
- Canvas grouping and ungrouping of child nodes.
- Complete backup download.

`tests/e2e/start-server.mjs` gives each run a temporary data directory and a dedicated port.

## Secret scanning

```bash
node scripts/secret-scan.mjs
```

Scans tracked and untracked non-ignored files for Google, OpenAI, Anthropic, GitHub, AWS, Slack, and private-key patterns. It reports redacted locations and never prints full credentials.

## CI

`.github/workflows/ci.yml` runs on Ubuntu and Windows with Node 24: install, secret scan, typecheck, tests, build.
