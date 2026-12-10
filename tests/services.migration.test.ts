import { afterAll, describe, expect, it } from 'vitest';
import { setupTestDb } from './helpers/testDb';

const testDb = setupTestDb();
const s = await import('../../server/services');
const { initSchema, db, all } = await import('../../server/db');
const { migrateLegacyState, scrubLegacySecrets } = await import('../../server/migration');
initSchema();

const legacyState = {
  activeWorkspaceId: 'ws-legacy',
  workspaces: [{ id: 'ws-legacy', name: 'Legacy Workspace', icon: '🧠', createdAt: 100, updatedAt: 200 }],
  pages: [
    { id: 'page-parent', workspaceId: 'ws-legacy', title: 'Parent Note', content: '# Parent\nlinks [[Child Note]] #legacy', tags: ['legacy'], isFavorite: true, parentId: null, createdAt: 101, updatedAt: 201 },
    { id: 'page-child', workspaceId: 'ws-legacy', title: 'Child Note', content: '# Child\ncontent', tags: ['child'], parentId: 'page-parent', createdAt: 102, updatedAt: 202 },
  ],
  databases: [{ id: 'db-legacy', workspaceId: 'ws-legacy', title: 'Legacy Base', properties: [{ id: 'prop-status', name: 'Status', type: 'status', options: [{ id: 'o1', name: 'Done', color: '#0f0' }] }, { id: 'prop-formula', name: 'Calc', type: 'formula', formulaExpression: '1 + 1' }], views: [{ id: 'view-board', name: 'Board', type: 'board', groupByProperty: 'prop-status' }], activeViewId: 'view-board', createdAt: 103, updatedAt: 203 }],
  records: [{ id: 'rec-legacy', databaseId: 'db-legacy', title: 'Legacy Record', properties: { 'prop-status': 'o1' }, pageId: 'page-child', createdAt: 104, updatedAt: 204 }],
  canvases: [{ id: 'canvas-legacy', workspaceId: 'ws-legacy', title: 'Legacy Canvas', nodes: [{ id: 'node-a', boardId: 'canvas-legacy', type: 'page', title: 'Child', pageId: 'page-child', x: 1, y: 2, width: 200, height: 100 }, { id: 'node-b', boardId: 'canvas-legacy', type: 'sticky', title: 'Sticky', content: 'idea', x: 300, y: 2, width: 200, height: 100 }], edges: [{ id: 'edge-ab', boardId: 'canvas-legacy', fromId: 'node-a', toId: 'node-b', label: 'has' }], createdAt: 105, updatedAt: 205 }],
  conversations: [{ id: 'conv-legacy', workspaceId: 'ws-legacy', title: 'Legacy Chat', messages: [{ id: 'msg-1', role: 'user', content: 'hello', timestamp: 106 }], createdAt: 106, updatedAt: 107 }],
  aiSettings: { provider: 'gemini', apiKey: 'SHOULD_NOT_SURVIVE', model: 'gemini-2.5-flash', temperature: 0.5 },
};

describe('Verified legacy mindora_v1_state migration', () => {
  afterAll(() => { db.close(); testDb.cleanup(); });

  it('preserves IDs, hierarchy, database schema, records, canvases, conversations, and scrubs secrets', () => {
    const report = migrateLegacyState(legacyState);
    expect(report.ok).toBe(true);
    expect(report.secretsScrubbed).toBe(true);
    expect(report.verification.missingPages).toEqual([]);
    expect(report.verification.missingDatabases).toEqual([]);
    expect(report.verification.missingRecords).toEqual([]);
    expect(report.verification.missingCanvases).toEqual([]);
    expect(report.backupPath).toBeTruthy();
    expect(s.getPage('page-parent').title).toBe('Parent Note');
    expect(s.getPage('page-child').parentId).toBe('page-parent');
    expect(s.getBacklinks(s.getPage('page-child').id).some((l) => l.id === 'page-parent')).toBe(true);
    const database = s.getDatabase('db-legacy');
    expect(database.properties.some((p) => p.type === 'formula')).toBe(true);
    expect(database.views.some((v) => v.id === 'view-board' && v.config?.groupByProperty === 'prop-status')).toBe(true);
    expect(database.activeViewId).toBe('view-board');
    expect(s.getRecord('rec-legacy').pageId).toBe('page-child');
    const canvas = s.getCanvas('canvas-legacy');
    expect(canvas.nodes).toHaveLength(2);
    expect(canvas.edges).toHaveLength(1);
    expect(s.getConversation('conv-legacy').messages).toHaveLength(1);
    expect(all('SELECT * FROM settings').map((row) => JSON.stringify(row)).join(' ')).not.toContain('SHOULD_NOT_SURVIVE');
  });

  it('is idempotent and never duplicates migrated data', () => {
    const pagesBefore = s.listPages('ws-legacy', true).length;
    const second = migrateLegacyState(legacyState);
    expect(second.alreadyMigrated).toBe(true);
    expect(s.listPages('ws-legacy', true)).toHaveLength(pagesBefore);
  });

  it('recursively scrubs credentials in arbitrary legacy JSON', () => {
    const scrubbed = scrubLegacyStub();
    expect(JSON.stringify(scrubbed)).not.toContain('secret');
  });
  function scrubLegacyStub() { return scrubLegacySecrets({ apiKey: 'secret', nested: { token: 'secret', keep: 'value' }, list: [{ password: 'secret' }] }); }
});
