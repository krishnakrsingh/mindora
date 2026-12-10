import { readFileSync } from 'node:fs';
import { initSchema } from './db';
import { migrateLegacyState } from './migration';

// Usage: npm run db:migrate -- path/to/mindora_v1_state.json
// The legacy file is never modified. A verifiable scrubbed copy is written to data/backups.
const inputPath = process.argv[2];
if (!inputPath) {
  console.error('Usage: npm run db:migrate -- <mindora_v1_state.json>');
  process.exitCode = 1;
} else {
  initSchema();
  try {
    const raw = JSON.parse(readFileSync(inputPath, 'utf8')) as unknown;
    const report = migrateLegacyState(raw);
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } catch (error) {
    console.error('Migration failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

