# Migrating from `mindora_v1_state`

## What is preserved

- Original page, database, record, canvas, and conversation IDs when they do not conflict.
- Page hierarchy (`parentId`).
- Page content, titles, icons, favorites, timestamps.
- Manual tags plus recoverable hashtags.
- Database properties, select options, views, active view, and supported property types.
- Typed record values and relations when their targets exist.
- Canvas nodes, edges, viewport, and geometry.
- Conversations and messages.

Unsupported or malformed legacy cells are reported as warnings instead of silently discarded where recovery is possible.

## Automatic browser migration

When the app starts and `localStorage.mindora_v1_state` exists:

1. Credential-like fields are recursively scrubbed in memory.
2. The scrubbed state is posted to `/api/migration/legacy`.
3. The server writes a verifiable scrubbed recovery copy to `data/backups/`.
4. Entities are migrated transactionally with verification (missing IDs are reported).
5. Only after verification does the browser replace the legacy key with `mindora_v1_state_verified_backup` and remove the original key.
6. On failure, the original browser state is left intact and the UI reports the failure.

## Manual migration

```bash
npm run db:migrate -- path/to/mindora_v1_state.json
```

The input file is never modified. A report includes counts, missing IDs, checksum match, warnings, and the recovery backup path.

## Idempotency

The SHA-256 of the scrubbed source is recorded in settings. Running the same migration again returns `alreadyMigrated: true` and does not duplicate data.

## ID conflicts

If an ID already exists (for example, importing an old backup into a populated workspace), the migrator preserves the existing row and reports/skips the duplicate rather than overwriting it. Backups restored through the backup system remap conflicting IDs and their relationships.

## V1 → V2 object-model migration

On server (and MCP) startup, `migrateToObjectModel()` (`server/migrateV2.ts`) runs non-destructively after schema init:

1. A consistent pre-migration SQLite backup is written to `data/backups/` (`pre-v2-*.sqlite`).
2. The migration is fingerprinted from legacy table counts/rowids and is idempotent: re-running with the same fingerprint reports `already-migrated`. Legacy tables are never dropped or mutated.
3. Every legacy ID (page, record, database, canvas, canvas view, property, …) is recorded in `legacy_id_map`. A page and record merge into one object **only** when exactly one record references the page; when several records reference one page they stay separate typed objects and are listed in `reconciliation.ambiguousMerges` — conflicting data is never silently discarded.
4. Legacy canvas boards become Collection objects hosting canvas views; canvas nodes become `object_view_items` and legacy canvas edges become visual-only `object_view_edges`. Graph positions migrate into a workspace graph view's items.
5. Verification (mapping/target/link counts) must pass before the report is marked completed. The browser legacy import (`/api/migration/legacy`) re-runs this migration afterwards so imported pages appear in the v2 Library.

Rollback: stop the server, restore the `pre-v2-*.sqlite` backup over `data/mindora.sqlite`, and restart — legacy tables/APIs are untouched by the migration, so the app serves the pre-v2 data exactly. Verified by drill: seeded legacy data (2 pages, 1 merged record, 1 canvas) migrated with `verificationPassed: 1`, and restoring the pre-v2 backup reproduced the original legacy counts with no object rows.

## Verification

Before relying on migrated data:

- Check `verification.missingPages`, `missingDatabases`, `missingRecords`, and `missingCanvases` are empty.
- Check the checksum matches.
- Open representative pages, databases, canvases, and conversations.
- Export a complete backup from the migrated workspace.
- Keep the original legacy file until satisfied.
