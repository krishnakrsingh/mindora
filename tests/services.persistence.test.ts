import { beforeEach, afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { setupTestDb } from './helpers/testDb';

const testDb = setupTestDb();
const s = await import('../../server/services');
const { initSchema, db } = await import('../../server/db');
initSchema();

function workspace(){ return s.createWorkspace({ name: `Test ${randomUUID()}` }); }

describe('SQLite services persistence and integrity', () => {
  let workspaceId = '';
  beforeEach(() => { workspaceId = workspace().id; });
  afterAll(() => { db.close(); testDb.cleanup(); });

  it('creates, reads, updates, versions, and deletes pages transactionally', () => {
    const page = s.createPage({ workspaceId, title: 'Original', content: 'content #tag1' });
    expect(page.tags).toContain('tag1');
    const updated = s.updatePage(page.id, { title: 'Renamed', content: 'new content', tags: ['manual'] }, page.revision);
    expect(updated.title).toBe('Renamed');
    expect(updated.revision).toBe(page.revision + 1);
    expect(updated.tags).toContain('manual');
    expect(() => s.updatePage(page.id, { title: 'Stale' }, page.revision)).toThrow(/Revision conflict/);
    const revisions = s.listRevisions(page.id);
    expect(revisions.length).toBeGreaterThanOrEqual(2);
    const originalRevision = revisions.find((r) => r.title === 'Original');
    expect(originalRevision).toBeDefined();
    s.restoreRevision(page.id, originalRevision!.id);
    expect(s.getPage(page.id).title).toBe('Original');
    s.deletePage(page.id);
    expect(() => s.getPage(page.id)).toThrow(/not found/);
  });

  it('never erases content or title on a partial update', () => {
    const page = s.createPage({ workspaceId, title: 'Keep title', content: 'Keep content' });
    s.updatePage(page.id, { title: 'New title' });
    expect(s.getPage(page.id).content).toBe('Keep content');
    s.updatePage(page.id, { content: 'New content' });
    expect(s.getPage(page.id).title).toBe('New title');
  });

  it('rejects invalid parent cycles and supports nested trees', () => {
    const parent = s.createPage({ workspaceId, title: 'Parent' });
    const child = s.createPage({ workspaceId, title: 'Child', parentId: parent.id });
    const grandchild = s.createPage({ workspaceId, title: 'Grandchild', parentId: child.id });
    expect(s.getPage(grandchild.id).parentId).toBe(child.id);
    expect(() => s.updatePage(parent.id, { parentId: grandchild.id })).toThrow(/cycle/);
    expect(() => s.updatePage(child.id, { parentId: child.id })).toThrow(/contain itself/);
  });

  it('scopes pages to their workspace and rejects cross-workspace parents', () => {
    const workspaceA = workspace();
    const workspaceB = workspace();
    const pageA = s.createPage({ workspaceId: workspaceA.id, title: 'A' });
    s.createPage({ workspaceId: workspaceB.id, title: 'B' });
    expect(s.listPages(workspaceA.id).map((page: { id:string }) => page.id)).toContain(pageA.id);
    expect(s.listPages(workspaceB.id).map((page: { id:string }) => page.id)).not.toContain(pageA.id);
    expect(() => s.updatePage(pageA.id, { parentId: s.listPages(workspaceB.id)[0].id })).toThrow(/another workspace/);
  });

  it('tracks manual tags and content hashtags without stale re-addition', () => {
    const page = s.createPage({ workspaceId, title: 'Tags', content: 'hello #contenttag' });
    expect(page.tags).toContain('contenttag');
    const removed = s.updatePage(page.id, { tags: [] });
    expect(removed.tags).toEqual([]);
    const manual = s.updatePage(page.id, { tags: ['manualtag'] });
    expect(manual.tags.sort()).toEqual(['manualtag']);
    const edited = s.updatePage(page.id, { content: 'changed #contenttag' });
    expect(edited.tags).toContain('contenttag');
    expect(edited.tags).toContain('manualtag');
    s.renameTag(workspaceId, 'manualtag', 'renamedtag');
    expect(s.getPage(page.id).tags).toContain('renamedtag');
    s.deleteTag(workspaceId, 'renamedtag');
    expect(s.getPage(page.id).tags).not.toContain('renamedtag');
  });

  it('renames incoming wikilinks and backlinks without regex injection', () => {
    const target = s.createPage({ workspaceId, title: 'C++ Notes' });
    const source = s.createPage({ workspaceId, title: 'Source', content: 'See [[C++ Notes#Section|alias]] and [[C++ Notes]].' });
    expect(s.getBacklinks(target.id)).toHaveLength(2);
    s.updatePage(target.id, { title: 'Renamed C++' });
    const sourceContent = s.getPage(source.id).content;
    expect(sourceContent).toContain('[[Renamed C++#Section|alias]]');
    expect(sourceContent).toContain('[[Renamed C++]]');
    expect(s.getBacklinks(target.id)).toHaveLength(2);
  });

});
