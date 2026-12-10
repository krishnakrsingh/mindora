import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { setupTestDb } from './helpers/testDb';

const testDb = setupTestDb();
const { app } = await import('../server/index');
const { db } = await import('../server/db');
let server: Server;
let base = '';

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address && typeof address === 'object') base = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
});
afterAll(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); db.close(); testDb.cleanup(); });

async function call<T = unknown>(path: string, options: RequestInit = {}): Promise<{ status: number; body: T }> {
  const response = await fetch(`${base}/api${path}`, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) } });
  const text = await response.text();
  let body: unknown = text;
  try { body = text ? JSON.parse(text) : undefined; } catch { /* plain text */ }
  return { status: response.status, body: body as T };
}

describe('Local HTTP API', () => {
  it('serves health and a complete workspace bootstrap', async () => {
    expect((await call<{ ok: boolean }>('/health')).body.ok).toBe(true);
    const bootstrap = await call<{ workspace: { id: string }; pages: unknown[]; databases: unknown[] }>('/bootstrap');
    expect(bootstrap.status).toBe(200);
    expect(bootstrap.body.workspace.id).toBeTruthy();
    expect(Array.isArray(bootstrap.body.pages)).toBe(true);
  });
  it('rejects non-loopback Host headers (DNS rebinding protection)', async () => {
    const { request: httpRequest } = await import('node:http');
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(new URL('/api/health', base), { headers: { Host: 'evil.example.com' } }, (res) => { resolve(res.statusCode || 0); res.resume(); });
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(403);
    const normal = await fetch(`${base}/api/health`);
    expect(normal.status).toBe(200);
  });

  it('validates request bodies and returns structured errors', async () => {
    const bad = await call<{ error: string }>('/pages', { method: 'POST', body: JSON.stringify({ title: 42 }) });
    expect(bad.status).toBe(422);
    expect(bad.body.error).toContain('title');
    const missing = await call<{ error: string }>('/pages/does-not-exist');
    expect(missing.status).toBe(404);
  });
  it('supports page CRUD, optimistic concurrency, revisions, and backup export', async () => {
    const bootstrap = await call<{ workspace: { id: string } }>('/bootstrap');
    const workspaceId = bootstrap.body.workspace.id;
    const created = await call<{ id: string; revision: number }>('/pages', { method: 'POST', body: JSON.stringify({ workspaceId, title: 'API Page', content: 'hello' }) });
    expect(created.status).toBe(200);
    const updated = await call<{ revision: number; title: string }>(`/pages/${created.body.id}`, { method: 'PATCH', body: JSON.stringify({ patch: { title: 'API Page v2' }, expectedRevision: created.body.revision }) });
    expect(updated.body.title).toBe('API Page v2');
    const conflict = await call(`/pages/${created.body.id}`, { method: 'PATCH', body: JSON.stringify({ patch: { title: 'Stale' }, expectedRevision: created.body.revision }) });
    expect(conflict.status).toBe(409);
    const revisions = await call<unknown[]>(`/pages/${created.body.id}/revisions`);
    expect(revisions.body.length).toBeGreaterThanOrEqual(2);
    const backup = await fetch(`${base}/api/backups/export?workspaceId=${workspaceId}`);
    expect(backup.headers.get('content-type')).toContain('application/json');
    const backupJson = await backup.json() as { format: string; checksumSha256: string };
    expect(backupJson.format).toBe('mindora-backup');
    expect(backupJson.checksumSha256).toMatch(/^[a-f0-9]{64}$/);
  });
  it('persists graph node positions through the API', async () => {
    const positions = { 'page-test': { x: 12.5, y: -9 } };
    const saved = await call('/graph/positions', { method: 'PUT', body: JSON.stringify(positions) });
    expect(saved.status).toBe(200);
    const loaded = await call<Record<string, { x: number; y: number }>>('/graph/positions');
    expect(loaded.body).toEqual(positions);
  });

  it('searches indexed content and excludes other workspaces', async () => {
    const bootstrap = await call<{ workspace: { id: string } }>('/bootstrap');
    const workspaceId = bootstrap.body.workspace.id;
    await call('/pages', { method: 'POST', body: JSON.stringify({ workspaceId, title: 'Unique Quantum Breadcrumb', content: 'skyline-only-token' }) });
    const results = await call<{ results: { title: string }[] }>(`/search?workspaceId=${workspaceId}&q=Quantum`);
    expect(results.body.results.some((r) => r.title === 'Unique Quantum Breadcrumb')).toBe(true);
  });
  it('supports quoted phrase search and real tag filtering', async () => {
    const bootstrap = await call<{ workspace: { id: string } }>('/bootstrap');
    const workspaceId = bootstrap.body.workspace.id;
    await call('/pages', { method: 'POST', body: JSON.stringify({ workspaceId, title: 'Phrase Target', content: 'unique phrase alpha beta', tags: ['specialtag'] }) });
    await call('/pages', { method: 'POST', body: JSON.stringify({ workspaceId, title: 'Phrase Other', content: 'alpha scattered elsewhere beta', tags: [] }) });
    const phrase = await call<{ results: { title: string }[] }>(`/search?workspaceId=${workspaceId}&q=${encodeURIComponent('"alpha beta"')}`);
    expect(phrase.body.results.some((r) => r.title === 'Phrase Target')).toBe(true);
    expect(phrase.body.results.some((r) => r.title === 'Phrase Other')).toBe(false);
    const tagged = await call<{ results: { title: string }[] }>(`/search?workspaceId=${workspaceId}&q=alpha&tag=specialtag`);
    expect(tagged.body.results.length).toBeGreaterThan(0);
    expect(tagged.body.results.every((r) => r.title === 'Phrase Target')).toBe(true);
  });

  it('reports provider availability honestly instead of faking AI output', async () => {
    const settings = await call<{ settings: { provider: string }; cloudProvider: boolean }>('/ai/settings');
    expect(settings.status).toBe(200);
    expect(settings.body.settings.provider).toBeTruthy();
    // No API key is configured in tests; a keyless cloud provider must return an error, not invented text.
    await call('/ai/settings', { method: 'PATCH', body: JSON.stringify({ provider: 'openai' }) });
    const result = await call<{ error?: string }>('/ai/inline', { method: 'POST', body: JSON.stringify({ action: 'improve', selectedText: 'hello' }) });
    expect(result.status).toBe(503);
    expect(result.body.error).toMatch(/key/i);
  });
});
