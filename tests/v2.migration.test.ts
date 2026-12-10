import { afterAll, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { setupTestDb } from './helpers/testDb';

const testDb = setupTestDb();
const s = await import('../server/services');
const { initSchema, db, one, setSetting } = await import('../server/db');
const { migrateToObjectModel } = await import('../server/migrateV2');
const { getObject, listObjects, objectCounts } = await import('../server/objectCore');
const { createObjectBackup, restoreObjectBackup, verifyObjectBackup } = await import('../server/objectBackup');
const { getCollection, listViewItems, listViewEdges } = await import('../server/viewService');
const { createAttachment, getAttachment } = await import('../server/attachments');
initSchema();

describe('v2 object migration', () => {
  afterAll(() => { db.close(); testDb.cleanup(); });

  it('migrates legacy data non-destructively, merges unambiguous identities, and reports ambiguity', () => {
    const workspaceId = s.createWorkspace({ name: 'Migration Workspace' }).id;
    const pageA = s.createPage({ workspaceId, title: 'Alpha Page', content: '# Alpha\nLinks [[Beta Page]]. #beta', tags: ['alpha'] });
    const pageB = s.createPage({ workspaceId, title: 'Beta Page', content: '# Beta\nAmbiguous target.' });
    const db1 = s.createDatabase(workspaceId, 'Projects');
    const db2 = s.createDatabase(workspaceId, 'People');
    const numberProp = s.createProperty(db1.id, { name: 'Points', type: 'number' });
    const relationProp = s.createProperty(db1.id, { name: 'Related', type: 'relation', config: { targetDatabaseId: db1.id, multiple: true } });
    const formulaProp = s.createProperty(db1.id, { name: 'Double points', type: 'formula', formulaExpression: 'prop("Points") * 2' });
    const recordR1 = s.createRecord(db1.id, 'Alpha Record', { properties: { [numberProp.id]: 5 }, pageId: pageA.id });
    const recordR2 = s.createRecord(db1.id, 'Beta Record', { pageId: pageB.id });
    const recordR3 = s.createRecord(db2.id, 'Second Beta Record', { pageId: pageB.id });
    s.setRelationTargets(recordR1.id, relationProp.id, [recordR2.id]);
    void formulaProp;
    const canvas = s.createCanvas(workspaceId, 'Migration Canvas');
    s.saveCanvas(canvas.id, {
      nodes: [
        { id: 'm-node-page', boardId: canvas.id, type: 'page', title: 'Alpha card', pageId: pageA.id, x: 10, y: 20, width: 200, height: 100 },
        { id: 'm-node-record', boardId: canvas.id, type: 'record', title: 'Beta record', recordId: recordR2.id, x: 300, y: 20, width: 200, height: 100 },
        { id: 'm-node-sticky', boardId: canvas.id, type: 'sticky', title: 'Note', content: 'Keep me', x: 300, y: 200, width: 180, height: 100 },
      ],
      edges: [{ id: 'm-edge', boardId: canvas.id, fromId: 'm-node-page', toId: 'm-node-record', label: 'related visually' }],
      viewport: { x: 5, y: 6, zoom: 1.1 },
    });
    const conversation = s.createConversation(workspaceId, 'Migration chat');
    s.appendMessage(conversation.id, { role: 'user', content: 'About alpha', citations: [{ pageId: pageA.id, pageTitle: pageA.title, excerpt: 'Alpha', score: 1 }] });
    createAttachment(workspaceId, pageA.id, 'evidence.txt', 'text/plain', Buffer.from('evidence'));
    setSetting('graph.positions', { [pageA.id]: { x: 111, y: 222 } });

    const first = migrateToObjectModel();
    expect(first.ok).toBe(true);
    expect(first.alreadyMigrated).toBe(false);
    expect(first.backupPath && existsSync(first.backupPath)).toBe(true);
    expect(first.report.reconciliation.ambiguousMerges).toHaveLength(1);
    expect(first.report.reconciliation.ambiguousMerges[0].pageId).toBe(pageB.id);
    expect(first.report.reconciliation.ambiguousMerges[0].recordIds.sort()).toEqual([recordR2.id, recordR3.id].sort());
    expect(first.report.stats.verificationPassed).toBe(1);

    const map = (kind: string, id: string) => one<{ target_kind: string; target_id: string; status: string }>('SELECT target_kind,target_id,status FROM legacy_id_map WHERE legacy_kind=? AND legacy_id=?', kind, id);
    expect(map('page', pageA.id)?.target_id).toBe(pageA.id);
    expect(map('record', recordR1.id)?.target_id).toBe(pageA.id);
    expect(map('record', recordR1.id)?.status).toBe('merged');
    expect(map('record', recordR2.id)?.target_id).not.toBe(pageB.id);
    expect(map('record', recordR3.id)?.target_id).not.toBe(pageB.id);
    expect(map('database', db1.id)?.target_kind).toBe('object');
    expect(map('canvas', canvas.id)?.target_kind).toBe('object');

    const merged = getObject(pageA.id);
    expect(merged.typeName).toBe('Projects');
    expect(merged.properties?.[numberProp.id]).toBe(5);
    const betaObject = getObject(pageB.id);
    expect(betaObject.typeName).toBe('Page');
    expect(getObject(map('record', recordR2.id)!.target_id).title).toBe('Beta Record');
    expect(getObject(map('record', recordR3.id)!.target_id).title).toBe('Second Beta Record');

    const collection = getCollection(db1.id);
    expect(collection.subjectTypeId).toBeDefined();
    expect(collection.views.length).toBeGreaterThan(0);
    expect(collection.object.title).toBe('Projects');

    const canvasCollectionId = map('canvas', canvas.id)!.target_id;
    const canvasViewId = map('canvas_view', canvas.id)!.target_id;
    expect(getCollection(canvasCollectionId).views.some((view) => view.id === canvasViewId)).toBe(true);
    expect(listViewItems(canvasViewId)).toHaveLength(3);
    expect(listViewEdges(canvasViewId)).toHaveLength(1);

    const attachment = getAttachment(one<{ id: string }>('SELECT id FROM attachments LIMIT 1')!.id);
    expect(attachment.fileName).toBe('evidence.txt');
    expect(one<{ object_id: string }>('SELECT object_id FROM attachments WHERE id=?', attachment.id)?.object_id).toBe(pageA.id);

    const message = one<{ citations_json: string }>('SELECT citations_json FROM messages LIMIT 1')!;
    expect(message.citations_json).toContain(pageA.id);
    expect(objectCounts(workspaceId).objects).toBeGreaterThan(0);

    const second = migrateToObjectModel();
    expect(second.alreadyMigrated).toBe(true);
    expect(second.report.status).toBe('already-migrated');
  });

  it('round-trips a complete v3 object backup and rejects tampering', () => {
    const backup = createObjectBackup();
    expect(verifyObjectBackup(backup)).toBe(true);
    const report = restoreObjectBackup(backup);
    expect(report.ok).toBe(true);
    expect(report.workspaceIds.length).toBeGreaterThan(0);
    expect(report.remappedIds).toBeGreaterThan(0);
    const restored = report.workspaceIds[0];
    const objects = listObjects(restored, { includeArchived: true, limit: 500 });
    expect(objects.some((object) => object.title === 'Alpha Page')).toBe(true);
    expect(objects.some((object) => object.title === 'Projects')).toBe(true);
    expect(objects.some((object) => object.isCollection)).toBe(true);
    const tampered = JSON.parse(JSON.stringify(backup)) as typeof backup;
    tampered.data.objects[0].title = 'Tampered';
    expect(verifyObjectBackup(tampered)).toBe(false);
    expect(() => restoreObjectBackup(tampered)).toThrow(/checksum/i);
  });
});
