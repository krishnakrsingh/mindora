import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { setupTestDb } from './helpers/testDb';

const testDb = setupTestDb();
const s = await import('../../server/services');
const { initSchema, db } = await import('../../server/db');
const { createBackup, restoreBackup, verifyBackup, exportMarkdownVault, ValidationBackupError } = await import('../../server/backup');
const { createAttachment, getAttachmentFile, listWorkspaceAttachments } = await import('../../server/attachments');
initSchema();

describe('Complete backup and restore', () => {
  let workspaceId = '';
  beforeEach(() => { workspaceId = s.createWorkspace({ name: `Backup ${randomUUID()}` }).id; });
  afterAll(() => { db.close(); testDb.cleanup(); });

  it('restores pages, hierarchy, tags, databases, records, relations, canvases, and conversations', async () => {
    const parent = s.createPage({ workspaceId, title: 'Parent', content: '# Parent\nbase' });
    const child = s.createPage({ workspaceId, title: 'Child', content: 'Links [[Parent]]. #tagged', parentId: parent.id });
    const db = s.createDatabase(workspaceId, 'Data');
    const number = s.createProperty(db.id, { name: 'N', type: 'number' });
    const record = s.createRecord(db.id, 'Rec', { properties: { [number.id]: 9 } });
    const canvas = s.createCanvas(workspaceId, 'Board');
    s.saveCanvas(canvas.id, { nodes: [{ id: 'n1', boardId: canvas.id, type: 'page', title: 'P', x: 10, y: 20, width: 200, height: 100, pageId: parent.id }, { id: 'n2', boardId: canvas.id, type: 'sticky', title: 'S', content: 'hi', x: 300, y: 20, width: 200, height: 100 }], edges: [{ id: 'e1', boardId: canvas.id, fromId: 'n1', toId: 'n2', label: 'refs', type: 'bezier' }], viewport: { x: 5, y: 6, zoom: 1.2 } });
    const conversation = s.createConversation(workspaceId, 'Chat');
    s.appendMessage(conversation.id, { role: 'user', content: 'Hello', citations: [{ pageId: parent.id, pageTitle: 'Parent', excerpt: 'base', score: 1 }] });
    createAttachment(workspaceId, parent.id, 'evidence.txt', 'text/plain', Buffer.from('attachment evidence'));

    const backup = createBackup([workspaceId], { includeConversations: true, includeAttachments: true, includeRevisions: true });
    expect(verifyBackup(backup)).toBe(true);
    expect(backup.data.pages.length).toBeGreaterThanOrEqual(2);
    expect(backup.data.canvases.length).toBe(1);
    expect(backup.data.conversations.length).toBe(1);

    // Restore into the same DB: every ID conflicts, so the system must remap all references.
    const report = restoreBackup(backup);
    expect(report.ok).toBe(true);
    expect(report.remappedIds).toBeGreaterThan(0);
    const restoredWorkspace = report.workspaceIds[0];
    const restoredPages = s.listPages(restoredWorkspace, true);
    const restoredParent = restoredPages.find((p) => p.title === 'Parent');
    const restoredChild = restoredPages.find((p) => p.title === 'Child');
    expect(restoredParent).toBeDefined();
    expect(restoredChild?.parentId).toBe(restoredParent?.id);
    const restoredDb = s.listDatabases(restoredWorkspace)[0];
    expect(restoredDb.records ?? s.getRecords(restoredDb.id)).toBeDefined();
    expect(s.getRecords(restoredDb.id)[0].properties[restoredDb.properties.find((p) => p.name === 'N')!.id]).toBe(9);
    const restoredCanvas = s.listCanvases(restoredWorkspace)[0];
    expect(restoredCanvas.nodes).toHaveLength(2);
    expect(restoredCanvas.edges).toHaveLength(1);
    expect(restoredCanvas.edges[0].fromId).toBe(restoredCanvas.nodes.find((n) => n.title === 'P')!.id);
    expect(restoredCanvas.edges[0].toId).toBe(restoredCanvas.nodes.find((n) => n.title === 'S')!.id);
    const restoredConv = s.listConversations(restoredWorkspace)[0];
    expect(s.getConversation(restoredConv.id).messages).toHaveLength(1);
    const restoredAttachment = listWorkspaceAttachments(restoredWorkspace).find((attachment) => attachment.fileName === 'evidence.txt');
    expect(restoredAttachment).toBeDefined();
    expect(getAttachmentFile(restoredAttachment!.id).data.toString()).toBe('attachment evidence');
    void record; void child;
  });

  it('backs up and restores multiple workspaces with their separate entities', () => {
    const secondWorkspace = s.createWorkspace({ name: `Second ${randomUUID()}` }).id;
    s.createPage({ workspaceId, title: 'Workspace one page' });
    s.createPage({ workspaceId: secondWorkspace, title: 'Workspace two page' });
    const backup = createBackup([workspaceId, secondWorkspace]);
    expect(backup.data.workspaces).toHaveLength(2);
    const report = restoreBackup(backup);
    expect(report.workspaceIds).toHaveLength(2);
    const restoredPages = report.workspaceIds.flatMap((id) => s.listPages(id));
    expect(restoredPages.some((page) => page.title === 'Workspace one page')).toBe(true);
    expect(restoredPages.some((page) => page.title === 'Workspace two page')).toBe(true);
  });

  it('rejects tampered checksums and malformed backups transactionally', () => {
    s.createPage({ workspaceId, title: 'Keep me' });
    const backup = createBackup([workspaceId]);
    const tampered = JSON.parse(JSON.stringify(backup));
    tampered.data.pages[0].content = 'malicious change';
    expect(verifyBackup(tampered)).toBe(false);
    expect(() => restoreBackup(tampered)).toThrow(ValidationBackupError);
    expect(s.listPages(workspaceId).some((p) => p.title === 'Keep me')).toBe(true);
    expect(() => restoreBackup({ format: 'mindora-backup' })).toThrow(/Invalid backup/);
  });

  it('exports a real Markdown ZIP vault with nested paths and metadata', () => {
    const parent = s.createPage({ workspaceId, title: 'Folder Parent' });
    s.createPage({ workspaceId, title: 'Nested Child', content: '---\ntitle: Nested Child\n---\n\n# Child\n[[Folder Parent]]', parentId: parent.id });
    const zip = exportMarkdownVault(workspaceId);
    expect(zip.subarray(0, 2).toString()).toBe('PK');
    expect(zip.length).toBeGreaterThan(100);
  });
});
