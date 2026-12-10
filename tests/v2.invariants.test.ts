import { afterAll, describe, expect, it } from 'vitest';
import { setupTestDb } from './helpers/testDb';

const testDb = setupTestDb();
const s = await import('../server/services');
const { initSchema, db } = await import('../server/db');
const core = await import('../server/objectCore');
const views = await import('../server/viewService');
initSchema();

const workspaceId = () => s.getActiveWorkspaceId();

describe('v2 object invariants', () => {
  afterAll(() => { db.close(); testDb.cleanup(); });

  it('one object appears in multiple views with one canonical identity and edits propagate', () => {
    const ws = s.createWorkspace({ name: 'Invariant Views' }).id;
    const type = views.createType(ws, { name: 'Task' });
    const statusProp = views.createProperty(type.id, { name: 'Status', kind: 'select', config: { options: [{ id: 'todo', name: 'Todo', color: '#94a3b8' }, { id: 'done', name: 'Done', color: '#22c55e' }] } });
    const collection = views.createCollectionObject({ workspaceId: ws, title: 'Tasks', subjectTypeId: type.id });
    const task = core.createObject({ workspaceId: ws, typeId: type.id, title: 'Ship invariant', bodyMd: 'body', properties: { [statusProp.id]: 'todo' } });
    const coll = views.getCollection(collection.objectId);
    // Same object id is returned by both the table and board lenses.
    const table = coll.views.find((v) => v.kind === 'table')!;
    const board = coll.views.find((v) => v.kind === 'board')!;
    expect(table).toBeDefined(); expect(board).toBeDefined();
    expect(views.queryView(table.id).objects.map((o) => o.id)).toContain(task.id);
    expect(views.queryView(board.id).objects.map((o) => o.id)).toContain(task.id);
    // Edit through the canonical service; both views observe the same object.
    core.updateObject(task.id, { title: 'Ship invariant v2', properties: { [statusProp.id]: 'done' } });
    expect(views.queryView(table.id).objects.find((o) => o.id === task.id)?.title).toBe('Ship invariant v2');
    expect(core.getObject(task.id).properties?.[statusProp.id]).toBe('done');
    expect(views.queryView(board.id).objects.find((o) => o.id === task.id)?.properties?.[statusProp.id]).toBe('done');
  });

  it('deleting a view or a collection never deletes member objects', () => {
    const ws = s.createWorkspace({ name: 'Invariant Deletion' }).id;
    const type = views.createType(ws, { name: 'Note-ish' });
    const collection = views.createCollectionObject({ workspaceId: ws, title: 'Keepers', subjectTypeId: type.id, createDefaultViews: false });
    const view = views.createView(collection.objectId, { name: 'Table', kind: 'table' });
    const member = core.createObject({ workspaceId: ws, typeId: type.id, title: 'Survivor' });
    views.deleteView(view.id);
    expect(() => core.getObject(member.id)).not.toThrow();
    views.deleteCollection(collection.objectId);
    expect(core.getObject(member.id).title).toBe('Survivor');
    expect(() => core.getObject(collection.objectId)).toThrow();
  });

  it('renaming preserves wikilink resolution and backlinks stay canonical', () => {
    const ws = s.createWorkspace({ name: 'Invariant Links' }).id;
    const target = core.createObject({ workspaceId: ws, title: 'Original Name', bodyMd: 'target body' });
    const source = core.createObject({ workspaceId: ws, title: 'Source Note', bodyMd: 'See [[Original Name]] and [[Original Name|alias text]].' });
    expect(core.backlinksForObject(target.id)).toHaveLength(2);
    core.updateObject(target.id, { title: 'Renamed Target' });
    // Title alias history keeps the old wikilink resolving to the same object id.
    const resolved = core.resolveObjectReference(ws, 'Original Name');
    expect(resolved?.id).toBe(target.id);
    expect(core.resolveObjectReference(ws, 'Renamed Target')?.id).toBe(target.id);
    expect(core.backlinksForObject(target.id).every((b) => b.id === source.id)).toBe(true);
    // Editing the body rebuilds canonical links (no stale edge to the old source text).
    core.updateObject(source.id, { bodyMd: 'No links here now.' });
    expect(core.backlinksForObject(target.id)).toHaveLength(0);
    expect(core.linksForObject(source.id)).toHaveLength(0);
  });

  it('canvas/graph layout is view-only and independent between views', () => {
    const ws = s.createWorkspace({ name: 'Invariant Layout' }).id;
    const page = core.createObject({ workspaceId: ws, title: 'Placed Object' });
    const collection = views.createCollectionObject({ workspaceId: ws, title: 'Canvas Host', createDefaultViews: false });
    const canvasA = views.createView(collection.objectId, { name: 'Canvas A', kind: 'canvas' });
    const canvasB = views.createView(collection.objectId, { name: 'Canvas B', kind: 'canvas' });
    const item = (viewId: string, x: number) => ({ id: `item-${viewId}`, viewId, kind: 'object' as const, objectId: page.id, title: page.title, x, y: x, width: 200, height: 100, style: {}, sortOrder: 0, createdAt: Date.now(), updatedAt: Date.now() });
    views.saveViewLayout(canvasA.id, { items: [item(canvasA.id, 10)] });
    views.saveViewLayout(canvasB.id, { items: [item(canvasB.id, 999)] });
    expect(views.listViewItems(canvasA.id)[0].x).toBe(10);
    expect(views.listViewItems(canvasB.id)[0].x).toBe(999);
    // The object itself carries no layout and is untouched by either canvas.
    expect(core.getObject(page.id).title).toBe('Placed Object');
    views.saveGraphPositions(canvasA.id, { [page.id]: { x: 42, y: 24 } });
    expect(views.listViewItems(canvasB.id)[0].x).toBe(999);
  });

  it('search finds canonical objects by body, title, and tag', () => {
    const ws = workspaceId();
    void ws;
    const marker = `zebra-invariant-${Date.now()}`;
    const obj = core.createObject({ workspaceId: s.createWorkspace({ name: 'Invariant Search' }).id, title: `Searchable ${marker}`, bodyMd: `contains ${marker} phrase`, tags: ['findme'] });
    const byBody = core.searchObjects(obj.workspaceId, marker);
    expect(byBody.map((r) => r.id)).toContain(obj.id);
    const byTag = core.searchObjects(obj.workspaceId, 'findme');
    expect(byTag.map((r) => r.id)).toContain(obj.id);
  });
});
