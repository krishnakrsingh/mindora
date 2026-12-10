import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { setupTestDb } from './helpers/testDb';

const testDb = setupTestDb();
const s = await import('../../server/services');
const { initSchema, db } = await import('../../server/db');
const { getWorkspaceGraph } = await import('../../server/graphService');
initSchema();

describe('Knowledge graph and canvas integrity', () => {
  let workspaceId = '';
  beforeEach(() => { workspaceId = s.createWorkspace({ name: `Graph ${randomUUID()}` }).id; });
  afterAll(() => { db.close(); testDb.cleanup(); });

  it('represents real page, hierarchy, wikilink, tag, database, record, relation, and canvas relationships', () => {
    const a = s.createPage({ workspaceId, title: 'Alpha', content: '[[Beta]] #science' });
    const b = s.createPage({ workspaceId, title: 'Beta', content: '[[Alpha]]', parentId: a.id });
    const database = s.createDatabase(workspaceId, 'Research');
    const relation = s.createProperty(database.id, { name: 'Related', type: 'relation', config: { targetDatabaseId: database.id, multiple: true } });
    const r1 = s.createRecord(database.id, 'R1'); const r2 = s.createRecord(database.id, 'R2');
    s.setRelationTargets(r1.id, relation.id, [r2.id]);
    const canvas = s.createCanvas(workspaceId, 'Map');
    s.saveCanvas(canvas.id, { nodes: [{ id: 'c1', boardId: canvas.id, type: 'page', title: 'Alpha node', x: 0, y: 0, width: 200, height: 100, pageId: a.id }, { id: 'c2', boardId: canvas.id, type: 'sticky', title: 'Idea', x: 250, y: 0, width: 200, height: 100 }], edges: [{ id: 'ce', boardId: canvas.id, fromId: 'c1', toId: 'c2' }] });
    const graph = getWorkspaceGraph(workspaceId, { pages: s.listPages(workspaceId, true), databases: s.listDatabases(workspaceId), canvases: s.listCanvases(workspaceId) });
    const ids = new Set(graph.nodes.map((n) => n.id));
    expect(ids.has(a.id)).toBe(true);
    expect(ids.has(b.id)).toBe(true);
    expect(ids.has(database.id)).toBe(true);
    expect(graph.nodes.some((n) => n.type === 'tag' && n.title === 'science')).toBe(true);
    expect(graph.links.some((l) => l.type === 'wikilink' && l.source === a.id && l.target === b.id)).toBe(true);
    expect(graph.links.some((l) => l.type === 'hierarchy' && l.source === a.id && l.target === b.id)).toBe(true);
    expect(graph.links.some((l) => l.type === 'relation')).toBe(true);
    expect(graph.links.filter((l) => l.type === 'wikilink')).toHaveLength(2);
    const keySet = new Set(graph.links.map((l) => `${l.source}->${l.target}:${l.type}:${l.label ?? ''}`));
    expect(keySet.size).toBe(graph.links.length);
    const local = getWorkspaceGraph(workspaceId, { pageId: a.id, depth: 1, pages: s.listPages(workspaceId, true), databases: s.listDatabases(workspaceId), canvases: s.listCanvases(workspaceId) });
    expect(local.nodes.some((n) => n.id === a.id)).toBe(true);
  });

  it('persists canvas nodes, edges, viewport, geometry, and rejects dangling edges; reopens exactly', () => {
    const canvas = s.createCanvas(workspaceId, 'Canvas');
    s.saveCanvas(canvas.id, { nodes: [{ id: 'n1', boardId: canvas.id, type: 'card', title: 'One', x: 11, y: 22, width: 210, height: 110 }, { id: 'n2', boardId: canvas.id, type: 'card', title: 'Two', x: 300, y: 40, width: 200, height: 100 }], edges: [{ id: 'e1', boardId: canvas.id, fromId: 'n1', toId: 'n2', label: 'depends', type: 'straight' }], viewport: { x: -20, y: 13, zoom: 0.8 } });
    const reopened = s.getCanvas(canvas.id);
    expect(reopened.nodes[0]).toMatchObject({ x: 11, y: 22, width: 210 });
    expect(reopened.viewport).toEqual({ x: -20, y: 13, zoom: 0.8 });
    expect(reopened.edges[0]).toMatchObject({ fromId: 'n1', toId: 'n2', label: 'depends' });
    expect(() => s.saveCanvas(canvas.id, { nodes: reopened.nodes, edges: [{ id: 'bad', boardId: canvas.id, fromId: 'n1', toId: 'missing' }] })).toThrow(/missing node/);
    expect(() => s.saveCanvas(canvas.id, { nodes: [{ ...reopened.nodes[0], width: -10 }], edges: [] })).toThrow(/geometry/);
  });
});
