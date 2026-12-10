import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Each test file gets an isolated SQLite database. Environment must be set before
// importing server/db.ts, so tests call `setupTestDb()` before dynamic imports.
export function setupTestDb(): { dir:string; cleanup:()=>void } {
  const dir = mkdtempSync(path.join(tmpdir(), 'mindora-test-'));
  process.env.MINDORA_DATA_DIR = dir;
  process.env.MINDORA_DB_PATH = path.join(dir, 'test.sqlite');
  process.env.MINDORA_WORKSPACE_ID = '';
  return { dir, cleanup:()=>rmSync(dir,{recursive:true,force:true}) };
}
