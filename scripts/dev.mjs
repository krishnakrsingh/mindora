#!/usr/bin/env node
// Runs the local API and the Vite frontend together for development.
import { spawn } from 'node:child_process';
import path from 'node:path';

const children = [
  spawn(process.execPath, [path.join('node_modules', 'tsx', 'dist', 'cli.mjs'), 'watch', 'server/index.ts'], { stdio: 'inherit', env: { ...process.env, PORT: process.env.PORT || '3001' } }),
  spawn(process.execPath, [path.join('node_modules', 'vite', 'bin', 'vite.js'), '--config', 'config/vite.config.ts'], { stdio: 'inherit', env: process.env }),
];
let stopping = false;
const stop = (code = 0) => {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  setTimeout(() => process.exit(code), 100);
};
for (const child of children) {
  child.on('exit', (code) => { if (!stopping) stop(code ?? 0); });
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
