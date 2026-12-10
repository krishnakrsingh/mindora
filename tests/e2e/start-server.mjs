import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dataDir = mkdtempSync(path.join(tmpdir(), 'mindora-e2e-'));
const child = spawn(process.execPath, ['dist-server/index.js'], {
  cwd: process.cwd(),
  env: { ...process.env, MINDORA_DATA_DIR: dataDir, PORT: '4174', HOST: '127.0.0.1' },
  stdio: 'inherit',
});
const stop = () => { if (!child.killed) child.kill(); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
child.on('exit', (code) => process.exit(code ?? 0));
