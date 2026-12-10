import { describe, it, expect } from 'vitest';
import { evaluateFormulaExpression, formulaEngine } from '../src/shared/formula';
import type { DatabaseProperty, DatabaseRecord } from '../src/shared/types';

const properties: DatabaseProperty[] = [
  { id: 'prop-price', name: 'Price', type: 'number' },
  { id: 'prop-qty', name: 'Quantity', type: 'number' },
  { id: 'prop-status', name: 'Status', type: 'status' },
];
const record: DatabaseRecord = { id: 'rec-test', databaseId: 'db-test', title: 'Product Alpha', properties: { 'prop-price': 25, 'prop-qty': 4, 'prop-status': 'Completed' }, createdAt: 1, updatedAt: 1, revision: 1 };

describe('Safe FormulaEngine', () => {
  it('evaluates arithmetic and property references', () => {
    expect(evaluateFormulaExpression('prop("Price") * prop("Quantity")', record, properties)).toBe(100);
    expect(evaluateFormulaExpression('(2 + 3) * 4 - 1', record, properties)).toBe(19);
  });
  it('evaluates comparison and ternary conditional', () => {
    expect(evaluateFormulaExpression('prop("Status") == "Completed" ? "Done" : "Pending"', record, properties)).toBe('Done');
    expect(evaluateFormulaExpression('1 > 2 ? "yes" : "no"', record, properties)).toBe('no');
  });
  it('evaluates allowlisted string and math functions', () => {
    expect(evaluateFormulaExpression('upper(prop("Title"))', record, properties)).toBe('PRODUCT ALPHA');
    expect(evaluateFormulaExpression('concat(prop("Title"), " [", prop("Status"), "]")', record, properties)).toBe('Product Alpha [Completed]');
    expect(evaluateFormulaExpression('round(sqrt(9) + 0.555, 1)', record, properties)).toBe(3.6);
  });
  it('rejects arbitrary JavaScript and global access', () => {
    for (const attack of [
      'this.constructor.constructor("return process")()',
      'globalThis.process',
      'process.exit()',
      '(()=>42)()',
      'constructor',
      'prop("__proto__")',
      'require("fs")',
      'fetch("http://evil.test")',
      'eval("1+1")',
      'new Function("return 1")',
      '1; process.exit()',
      'a.b',
    ]) {
      const result = evaluateFormulaExpression(attack, record, properties);
      expect(typeof result === 'object' && result !== null && 'error' in result, `attack should fail: ${attack}`).toBe(true);
    }
  });
  it('handles division by zero and invalid number types with useful errors', () => {
    expect(evaluateFormulaExpression('1 / 0', record, properties)).toEqual({ error: 'Division by zero' });
    expect(evaluateFormulaExpression('prop("Status") * 2', record, properties)).toMatchObject({ error: expect.stringContaining('number') });
  });
  it('keeps the legacy display API returning Err strings', () => {
    expect(formulaEngine.evaluate('1 + 1', record, properties)).toBe(2);
    expect(String(formulaEngine.evaluate('nope(', record, properties))).toMatch(/^Err:/);
  });
});
