import { spawn } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { setupTestDb } from './helpers/testDb';

const testDb = setupTestDb();
const TOKEN = 'desktop-test-token-' + 'x'.repeat(32);

interface ReadyLine { type: string; protocol: number; host: string; port: number }

async function startDesktopServer(): Promise<{ ready: ReadyLine; stop: () => Promise<number>; stderr: () => string }> {
  const child = spawn(process.execPath, ['--import', 'tsx', path.join(process.cwd(), 'server', 'index.ts')], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      MINDORA_DATA_DIR: testDb.dir,
      MINDORA_DB_PATH: process.env.MINDORA_DB_PATH!,
      MINDORA_DESKTOP: '1',
      MINDORA_SESSION_TOKEN: TOKEN,
      PORT: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  child.stderr.on('data', (d: Buffer) => { err += d.toString(); });
  const exited = new Promise<number>((resolve) => child.on('exit', (code) => resolve(code ?? -1)));
  const ready: ReadyLine = await new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ready line; stderr=${err}`)), 30_000);
    child.stdout.on('data', (d: Buffer) => {
      buffer += d.toString();
      const newline = buffer.indexOf('\n');
      if (newline >= 0) {
        clearTimeout(timer);
        try { resolve(JSON.parse(buffer.slice(0, newline)) as ReadyLine); } catch (error) { reject(error); }
      }
    });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited early (${code}); stderr=${err}`)); });
  });
  return { ready, stop: () => exited, stderr: () => err };
}

describe('desktop sidecar protocol', () => {
  it('binds an ephemeral loopback port, requires the session token, allows Tauri CORS, and shuts down gracefully', async () => {
    const { ready, stop } = await startDesktopServer();
    try {
      expect(ready.type).toBe('ready');
      expect(ready.protocol).toBe(1);
      expect(ready.host).toBe('127.0.0.1');
      expect(ready.port).toBeGreaterThan(0);
      const base = `http://127.0.0.1:${ready.port}`;

      const unauthenticated = await fetch(`${base}/api/health`);
      expect(unauthenticated.status).toBe(401);

      const authenticated = await fetch(`${base}/api/health`, { headers: { 'x-mindora-token': TOKEN } });
      expect(authenticated.status).toBe(200);
      expect(((await authenticated.json()) as { ok: boolean }).ok).toBe(true);

      const wrongToken = await fetch(`${base}/api/health`, { headers: { 'x-mindora-token': 'wrong' } });
      expect(wrongToken.status).toBe(401);

      const preflight = await fetch(`${base}/api/v2/bootstrap`, {
        method: 'OPTIONS',
        headers: { Origin: 'http://tauri.localhost', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-mindora-token' },
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBe('http://tauri.localhost');

      const evilOriginPost = await fetch(`${base}/api/v2/objects`, {
        method: 'POST',
        headers: { 'x-mindora-token': TOKEN, 'Content-Type': 'application/json', Origin: 'https://evil.example' },
        body: JSON.stringify({ workspaceId: 'whatever', title: 'x' }),
      });
      expect(evilOriginPost.status).toBe(403);

      const bootstrap = await fetch(`${base}/api/v2/bootstrap`, { headers: { 'x-mindora-token': TOKEN, Origin: 'http://tauri.localhost' } });
      expect(bootstrap.status).toBe(200);

      const shutdown = await fetch(`${base}/api/desktop/shutdown`, { method: 'POST', headers: { 'x-mindora-token': TOKEN } });
      expect(shutdown.status).toBe(200);
      await expect(stop()).resolves.toBe(0);
    } finally {
      testDb.cleanup();
    }
  }, 60_000);
});
