import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { setupTestDb } from './helpers/testDb';

const testDb = setupTestDb();
const s = await import('../../server/services');
const { initSchema, db } = await import('../../server/db');
const { exportDatabaseCSV, importDatabaseCSV } = await import('../../server/csvDatabase');
initSchema();

describe('Typed databases, formulas, relations, rollups, views', () => {
  let workspaceId = '';
  beforeEach(() => { workspaceId = s.createWorkspace({ name: `DB ${randomUUID()}` }).id; });
  afterAll(() => { db.close(); testDb.cleanup(); });

  it('creates real typed properties and validates cell values', () => {
    const db = s.createDatabase(workspaceId, 'Tasks');
    const number = s.createProperty(db.id, { name: 'Points', type: 'number' });
    const checkbox = s.createProperty(db.id, { name: 'Done', type: 'checkbox' });
    const select = s.createProperty(db.id, { name: 'Priority', type: 'select', config: { options: [{ id: 'high', name: 'High', color: '#f00' }] } });
    const record = s.createRecord(db.id, 'Task A', { properties: { [number.id]: 5, [checkbox.id]: true, [select.id]: 'high' } });
    expect(record.properties[number.id]).toBe(5);
    expect(record.properties[checkbox.id]).toBe(true);
    expect(record.properties[select.id]).toBe('high');
    expect(() => s.updateCell(record.id, number.id, 'not a number')).toThrow(/number/);
    expect(() => s.updateCell(record.id, checkbox.id, 'true')).toThrow(/Boolean/);
    expect(() => s.updateCell(record.id, select.id, 'unknown')).toThrow(/Unknown option/);
  });

  it('computes formulas with errors shown per-cell, not crashing', () => {
    const db = s.createDatabase(workspaceId, 'Formula DB');
    const number = s.createProperty(db.id, { name: 'Amount', type: 'number' });
    const formula = s.createProperty(db.id, { name: 'Double', type: 'formula', formulaExpression: 'prop("Amount") * 2' });
    const record = s.createRecord(db.id, 'Item', { properties: { [number.id]: 21 } });
    expect(s.getRecord(record.id).properties[formula.id]).toBe(42);
    const invalid = s.createProperty(db.id, { name: 'Broken', type: 'formula', formulaExpression: 'nope(' });
    expect(String(s.getRecord(record.id).properties[invalid.id])).toMatch(/Err:/);
  });

  it('persists views and active view without ID races', () => {
    const db = s.createDatabase(workspaceId, 'Views');
    expect(db.views.length).toBeGreaterThanOrEqual(4);
    expect(db.views.some((v) => v.id === db.activeViewId)).toBe(true);
    const board = db.views.find((v) => v.type === 'board');
    expect(board).toBeDefined();
    const updated = s.updateDatabase(db.id, { activeViewId: board!.id });
    expect(updated.activeViewId).toBe(board!.id);
    const view = s.createView(db.id, { name: 'Filtered', type: 'table', config: { filters: [{ propertyId: db.properties[0].id, operator: 'contains', value: 'x' }] } });
    expect(s.getDatabase(db.id).views.find((v) => v.id === view.id)?.config?.filters).toHaveLength(1);
    s.deleteView(view.id);
    expect(s.getDatabase(db.id).views.some((v) => v.id === view.id)).toBe(false);
  });

  it('keeps relation integrity and computes rollups', () => {
    const projects = s.createDatabase(workspaceId, 'Projects');
    const tasks = s.createDatabase(workspaceId, 'Tasks');
    const points = s.createProperty(tasks.id, { name: 'Points', type: 'number' });
    const relation = s.createProperty(projects.id, { name: 'Tasks', type: 'relation', config: { targetDatabaseId: tasks.id, multiple: true } });
    const rollup = s.createProperty(projects.id, { name: 'Task total', type: 'rollup', config: { rollupConfig: { relationPropertyId: relation.id, targetPropertyId: points.id, function: 'sum' } } });
    const project = s.createRecord(projects.id, 'Project A');
    const taskA = s.createRecord(tasks.id, 'Task A', { properties: { [points.id]: 3 } });
    const taskB = s.createRecord(tasks.id, 'Task B', { properties: { [points.id]: 7 } });
    s.setRelationTargets(project.id, relation.id, [taskA.id, taskB.id]);
    const reloaded = s.getRecord(project.id);
    expect(reloaded.properties[relation.id]).toEqual([taskA.id, taskB.id]);
    expect(reloaded.properties[rollup.id]).toBe(10);
    const otherProject = s.createRecord(projects.id, 'Project B');
    expect(() => s.setRelationTargets(otherProject.id, relation.id, [otherProject.id])).toThrow(/wrong database/);
    s.deleteRecord(taskA.id);
    expect(s.getRecord(project.id).properties[rollup.id]).toBe(7);
  });

  it('round-trips CSVs with embedded newlines and protects spreadsheet formulas', () => {
    const db = s.createDatabase(workspaceId, 'CSV');
    const notes = s.createProperty(db.id, { name: 'Notes', type: 'text' });
    const points = s.createProperty(db.id, { name: 'Points', type: 'number' });
    s.createRecord(db.id, '=danger()', { properties: { [notes.id]: 'multi\nline, "quoted"', [points.id]: 4 } });
    const csv = exportDatabaseCSV(db.id);
    expect(csv).toContain("'=danger()");
    const result = importDatabaseCSV(db.id, csv, { duplicate: 'create' });
    expect(result.imported).toBe(1);
    const record = s.getRecords(db.id).find((r) => r.title === '=danger()' && r.properties[notes.id] === 'multi\nline, "quoted"');
    expect(record).toBeDefined();
  });
});

