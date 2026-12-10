import { afterAll, describe, expect, it } from 'vitest';
import path from 'node:path';
import { setupTestDb } from './helpers/testDb';

const testDb = setupTestDb();
const { initSchema, db } = await import('../server/db');
const { getObject } = await import('../server/objectCore');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
initSchema();

async function connectStdio() {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', path.join(process.cwd(), 'server', 'mcp-server.ts')],
    env: { ...process.env, MINDORA_DATA_DIR: testDb.dir, MINDORA_DB_PATH: process.env.MINDORA_DB_PATH!, MINDORA_WORKSPACE_ID: '' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'mindora-stdio-test', version: '1.0.0' });
  await client.connect(transport);
  return client;
}
function textOf(result: { content: { type: string; text?: string }[] }): string { return result.content.filter((c) => c.type === 'text').map((c) => c.text || '').join('\n'); }

describe('MCP stdio transport with the built SDK server', () => {
  afterAll(() => { db.close(); testDb.cleanup(); });
  it('initializes over stdin/stdout and shares SQLite with the application', async () => {
    const client = await connectStdio();
    const tools = await client.listTools();
    expect(tools.tools.some((tool) => tool.name === 'mindora_create_note')).toBe(true);
    const created = await client.callTool({ name: 'mindora_create_note', arguments: { title: 'From stdio', content: 'stdio content' } });
    const createdPage = JSON.parse(textOf(created as never)) as { id: string };
    expect(getObject(createdPage.id).title).toBe('From stdio');
    const updated = await client.callTool({ name: 'mindora_update_note', arguments: { id: createdPage.id, title: 'Partial stdio' } });
    expect(updated.isError).toBeFalsy();
    expect(getObject(createdPage.id).bodyMd).toBe('stdio content');
    await client.close();
  }, 30_000);
});
