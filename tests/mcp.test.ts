import { afterAll, describe, expect, it } from 'vitest';
import { setupTestDb } from './helpers/testDb';

const testDb = setupTestDb();
process.env.MINDORA_WORKSPACE_ID = '';
const s = await import('../server/services');
const { createObject, getObject } = await import('../server/objectCore');
const { initSchema, db } = await import('../server/db');
const { createMCPServer } = await import('../server/mcp-server');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
initSchema();

async function connectClient() {
  const server = createMCPServer();
  const client = new Client({ name: 'mindora-test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, server };
}
function textOf(result: { content: { type: string; text?: string }[]; isError?: boolean }): string {
  return result.content.filter((c) => c.type === 'text').map((c) => c.text || '').join('\n');
}

describe('MCP SDK server over a real protocol transport', () => {
  afterAll(async () => { db.close(); testDb.cleanup(); });
  it('performs initialization negotiation and lists tools with input schemas', async () => {
    const { client, server } = await connectClient();
    const tools = await client.listTools();
    expect(tools.tools.length).toBeGreaterThanOrEqual(10);
    const names = tools.tools.map((t) => t.name);
    for (const required of ['mindora_search_notes', 'mindora_read_note', 'mindora_create_note', 'mindora_update_note', 'mindora_delete_note', 'mindora_query_database', 'mindora_get_graph']) expect(names).toContain(required);
    expect(tools.tools.find((t) => t.name === 'mindora_update_note')?.inputSchema.properties).toHaveProperty('content');
    await client.close(); await server.close();
  });
  it('does true partial updates without erasing title or content', async () => {
    const { client, server } = await connectClient();
    const created = await client.callTool({ name: 'mindora_create_note', arguments: { title: 'MCP Note', content: 'original content' } });
    const pageId = (JSON.parse(textOf(created as never)) as { id: string }).id;
    const titleOnly = await client.callTool({ name: 'mindora_update_note', arguments: { id: pageId, title: 'MCP Renamed' } });
    expect(titleOnly.isError).toBeFalsy();
    expect(getObject(pageId).bodyMd).toBe('original content');
    const contentOnly = await client.callTool({ name: 'mindora_update_note', arguments: { id: pageId, content: 'new body' } });
    expect(contentOnly.isError).toBeFalsy();
    expect(getObject(pageId).title).toBe('MCP Renamed');
    expect(getObject(pageId).bodyMd).toBe('new body');
    await client.close(); await server.close();
  });
  it('returns structured tool errors for invalid arguments and requires destructive confirmation', async () => {
    const { client, server } = await connectClient();
    const page = createObject({ workspaceId: s.getActiveWorkspaceId(), title: 'Protected' });
    const unconfirmed = await client.callTool({ name: 'mindora_delete_note', arguments: { id: page.id } });
    expect(unconfirmed.isError).toBe(true);
    expect(() => getObject(page.id)).not.toThrow();
    const confirmed = await client.callTool({ name: 'mindora_delete_note', arguments: { id: page.id, confirm: true } });
    expect(confirmed.isError).toBeFalsy();
    expect(() => getObject(page.id)).toThrow();
    const missing = await client.callTool({ name: 'mindora_read_note', arguments: { titleOrId: 'does-not-exist-anywhere' } });
    expect(missing.isError).toBe(true);
    const otherWorkspace = s.createWorkspace({ name: 'MCP other scope' });
    const scopedPage = createObject({ workspaceId: s.getActiveWorkspaceId(), title: 'Scoped page' });
    const outOfScope = await client.callTool({ name: 'mindora_read_note', arguments: { titleOrId: scopedPage.id, workspaceId: otherWorkspace.id } });
    expect(outOfScope.isError).toBe(true);
    await client.close(); await server.close();
  });
  it('shares the same SQLite data as the app services and searches with citations', async () => {
    const { client, server } = await connectClient();
    createObject({ workspaceId: s.getActiveWorkspaceId(), title: 'Shared Retrieval', bodyMd: '# Vector retrieval\nHybrid knowledge retrieval content.' });
    const search = await client.callTool({ name: 'mindora_search_notes', arguments: { query: 'retrieval' } });
    expect(search.isError).toBeFalsy();
    expect(textOf(search as never)).toContain('citations');
    const structure = await client.callTool({ name: 'mindora_get_workspace_structure', arguments: {} });
    expect(textOf(structure as never)).toContain('Shared Retrieval');
    await client.close(); await server.close();
  });
});
