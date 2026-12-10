import type { DatabaseProperty, DatabaseRecord, FormulaValue } from './types';

export type FormulaError = { error: string };
export type FormulaResult = FormulaValue | FormulaError;

type TokenType = 'number' | 'string' | 'identifier' | 'operator' | 'paren' | 'comma' | 'eof';
interface Token { type: TokenType; value: string; position: number }

const ALLOWED_FUNCTIONS = new Map<string, { min: number; max?: number }>([
  ['prop', { min: 1, max: 1 }],
  ['concat', { min: 0, max: 32 }],
  ['upper', { min: 1, max: 1 }],
  ['lower', { min: 1, max: 1 }],
  ['length', { min: 1, max: 1 }],
  ['round', { min: 1, max: 2 }],
  ['abs', { min: 1, max: 1 }],
  ['if', { min: 3, max: 3 }],
  ['min', { min: 1, max: 32 }],
  ['max', { min: 1, max: 32 }],
  ['sqrt', { min: 1, max: 1 }],
  ['pow', { min: 2, max: 2 }],
  ['coalesce', { min: 1, max: 32 }],
  ['contains', { min: 2, max: 2 }],
  ['startswith', { min: 2, max: 2 }],
  ['endswith', { min: 2, max: 2 }],
  ['replace', { min: 3, max: 3 }],
  ['empty', { min: 1, max: 1 }],
]);

const BINARY_PRECEDENCE: Record<string, number> = {
  '||': 1, or: 1,
  '&&': 2, and: 2,
  '==': 3, '===': 3, '!=': 3, '!==': 3,
  '>': 4, '>=': 4, '<': 4, '<=': 4,
  '+': 5, '-': 5,
  '*': 6, '/': 6, '%': 6,
};

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) { i++; continue; }
    const start = i;
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let value = '';
      while (i < input.length && input[i] !== quote) {
        if (input[i] === '\\') {
          i++;
          if (i >= input.length) throw new Error('Unterminated escape in string');
          const escaped = input[i];
          value += escaped === 'n' ? '\n' : escaped === 't' ? '\t' : escaped;
        } else value += input[i];
        i++;
      }
      if (input[i] !== quote) throw new Error('Unterminated string literal');
      i++;
      tokens.push({ type: 'string', value, position: start });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(input[i + 1] || ''))) {
      let raw = '';
      while (i < input.length && /[0-9.]/.test(input[i])) raw += input[i++];
      if (!/^\d+(\.\d+)?$/.test(raw)) throw new Error(`Invalid number "${raw}"`);
      tokens.push({ type: 'number', value: raw, position: start });
      continue;
    }
    if (/[\p{L}_$]/u.test(ch)) {
      let raw = '';
      while (i < input.length && /[\p{L}\p{N}_$]/u.test(input[i])) raw += input[i++];
      const lower = raw.toLowerCase();
      if (lower === 'true' || lower === 'false') tokens.push({ type: 'identifier', value: lower, position: start });
      else if (lower === 'null' || lower === 'nil') tokens.push({ type: 'identifier', value: 'null', position: start });
      else tokens.push({ type: 'identifier', value: raw, position: start });
      continue;
    }
    const three = input.slice(i, i + 3);
    const two = input.slice(i, i + 2);
    if (three === '===' || three === '!==') { tokens.push({ type: 'operator', value: three, position: start }); i += 3; continue; }
    if (['&&','||','==','!=','>=','<='].includes(two)) { tokens.push({ type: 'operator', value: two, position: start }); i += 2; continue; }
    if (['+','-','*','/','%','>','<','!','?','.',':'].includes(ch)) { tokens.push({ type: 'operator', value: ch, position: start }); i++; continue; }
    if (ch === '(' || ch === ')') { tokens.push({ type: 'paren', value: ch, position: start }); i++; continue; }
    if (ch === ',') { tokens.push({ type: 'comma', value: ch, position: start }); i++; continue; }
    throw new Error(`Unexpected character "${ch}" at ${i}`);
  }
  tokens.push({ type: 'eof', value: '', position: input.length });
  return tokens;
}

class Parser {
  private index = 0;
  constructor(private tokens: Token[]) {}

  parse(): unknown {
    const expression = this.parseExpression(0);
    if (this.current().type !== 'eof') throw new Error(`Unexpected token "${this.current().value}"`);
    return expression;
  }

  private current(): Token { return this.tokens[this.index] || { type: 'eof', value: '', position: 0 }; }
  private take(): Token { return this.tokens[this.index++] || this.current(); }
  private matchOperator(op: string): boolean {
    if (this.current().value.toLowerCase() === op.toLowerCase() && (this.current().type === 'operator' || this.current().type === 'identifier')) {
      this.index++; return true;
    }
    return false;
  }
  private expectParen(value: '(' | ')'): void {
    if (this.current().value !== value || this.current().type !== 'paren') throw new Error(`Expected "${value}", got "${this.current().value || 'end'}"`);
    this.index++;
  }

  private parseExpression(minPrecedence: number): unknown {
    if (minPrecedence === 0) return this.parseTernary();
    let left = this.parseUnary();
    while (true) {
      const rawOp = this.current().value;
      const op = rawOp.toLowerCase();
      const precedence = BINARY_PRECEDENCE[rawOp] ?? BINARY_PRECEDENCE[op];
      if (!precedence || precedence < minPrecedence) break;
      this.index++;
      const right = this.parseExpression(precedence + 1);
      let normalizedOp = rawOp;
      if (op === 'or') normalizedOp = '||';
      if (op === 'and') normalizedOp = '&&';
      left = { kind: 'binary', op: normalizedOp, left, right };
    }
    return left;
  }

  private parseTernary(): unknown {
    const condition = this.parseExpression(1);
    if (!this.matchOperator('?')) return condition;
    const whenTrue = this.parseExpression(0);
    if (!this.matchOperator(':')) throw new Error('Expected ":" in conditional expression');
    const whenFalse = this.parseExpression(0);
    return { kind: 'conditional', condition, whenTrue, whenFalse };
  }

  private parseUnary(): unknown {
    if (this.matchOperator('!')) return { kind: 'unary', op: '!', value: this.parseUnary() };
    if (this.matchOperator('-')) return { kind: 'unary', op: '-', value: this.parseUnary() };
    if (this.matchOperator('+')) return this.parseUnary();
    if (this.matchOperator('not')) return { kind: 'unary', op: '!', value: this.parseUnary() };
    return this.parsePrimary();
  }

  private parsePrimary(): unknown {
    const token = this.take();
    if (token.type === 'number') return { kind: 'literal', value: Number(token.value) };
    if (token.type === 'string') return { kind: 'literal', value: token.value };
    if (token.type === 'identifier') {
      if (token.value === 'true') return { kind: 'literal', value: true };
      if (token.value === 'false') return { kind: 'literal', value: false };
      if (token.value === 'null') return { kind: 'literal', value: null };
      if (this.current().value === '(' && this.current().type === 'paren') {
        const name = token.value;
        const normalizedName = name.toLowerCase();
        if (!ALLOWED_FUNCTIONS.has(normalizedName)) throw new Error(`Unknown or forbidden function "${name}"`);
        this.index++;
        const args: unknown[] = [];
        if (this.current().value !== ')') {
          while (true) {
            args.push(this.parseExpression(0));
            if (this.current().type !== 'comma') break;
            this.index++;
          }
        }
        this.expectParen(')');
        const rule = ALLOWED_FUNCTIONS.get(normalizedName)!;
        if (args.length < rule.min || (rule.max !== undefined && args.length > rule.max)) throw new Error(`Wrong number of arguments for ${name}`);
        return { kind: 'call', name: normalizedName, args };
      }
      // Bare identifiers are never globals or property names; property references require prop("Name").
      throw new Error(`Unknown identifier "${token.value}"; use prop("${token.value}")`);
    }
    if (token.value === '(' && token.type === 'paren') {
      const expression = this.parseExpression(0);
      this.expectParen(')');
      return expression;
    }
    throw new Error(`Unexpected token "${token.value || 'end'}"`);
  }
}

// Ternary support is handled by a dedicated recursive-descent branch.

function truthy(value: unknown): boolean { return Boolean(value); }
function numeric(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}
function text(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  return String(value);
}
function asNumber(value: unknown): number {
  const n = numeric(value);
  if (n === null) throw new Error(`Expected a number, received ${typeof value}`);
  return n;
}
function requireString(value: unknown): string { return text(value); }
function compare(left: unknown, right: unknown, op: string): boolean {
  if (op === '==' || op === '===') return left === right || text(left) === text(right);
  if (op === '!=' || op === '!==') return !(left === right || text(left) === text(right));
  const leftNumber = numeric(left);
  const rightNumber = numeric(right);
  if (leftNumber !== null && rightNumber !== null) {
    if (op === '>') return leftNumber > rightNumber;
    if (op === '>=') return leftNumber >= rightNumber;
    if (op === '<') return leftNumber < rightNumber;
    if (op === '<=') return leftNumber <= rightNumber;
  }
  const l = text(left); const r = text(right);
  if (op === '>') return l > r;
  if (op === '>=') return l >= r;
  if (op === '<') return l < r;
  if (op === '<=') return l <= r;
  return false;
}

function propertyMap(record: DatabaseRecord, properties: DatabaseProperty[]): Map<string, unknown> {
  const map = new Map<string, unknown>();
  map.set('title', record.title); map.set('Title', record.title); map.set('name', record.title); map.set('Name', record.title);
  for (const prop of properties) {
    const raw = record.properties[prop.id] ?? record.properties[prop.name] ?? null;
    const value = raw === undefined ? null : raw;
    map.set(prop.name, value); map.set(prop.name.toLowerCase(), value); map.set(prop.id, value);
  }
  return map;
}

function evaluateNode(node: unknown, values: Map<string, unknown>): unknown {
  const n = node as { kind: string; value?: unknown; op?: string; left?: unknown; right?: unknown; name?: string; args?: unknown[] };
  if (!n || typeof n !== 'object') throw new Error('Invalid formula AST');
  if (n.kind === 'literal') return n.value;
  if (n.kind === 'conditional') {
    const condition = (n as unknown as { condition: unknown }).condition;
    const whenTrue = (n as unknown as { whenTrue: unknown }).whenTrue;
    const whenFalse = (n as unknown as { whenFalse: unknown }).whenFalse;
    return truthy(evaluateNode(condition, values)) ? evaluateNode(whenTrue, values) : evaluateNode(whenFalse, values);
  }
  if (n.kind === 'unary') {
    const value = evaluateNode(n.value, values);
    if (n.op === '!') return !truthy(value);
    if (n.op === '-') return -asNumber(value);
    return value;
  }
  if (n.kind === 'binary') {
    const op = n.op || '';
    if (op === '&&') return truthy(evaluateNode(n.left, values)) && truthy(evaluateNode(n.right, values));
    if (op === '||') return truthy(evaluateNode(n.left, values)) || truthy(evaluateNode(n.right, values));
    const left = evaluateNode(n.left, values); const right = evaluateNode(n.right, values);
    switch (op) {
      case '+': {
        if (typeof left === 'string' || typeof right === 'string') return text(left) + text(right);
        return asNumber(left) + asNumber(right);
      }
      case '-': return asNumber(left) - asNumber(right);
      case '*': return asNumber(left) * asNumber(right);
      case '/': { const divisor = asNumber(right); if (divisor === 0) throw new Error('Division by zero'); return asNumber(left) / divisor; }
      case '%': { const divisor = asNumber(right); if (divisor === 0) throw new Error('Division by zero'); return asNumber(left) % divisor; }
      case '==': case '===': case '!=': case '!==': case '>': case '>=': case '<': case '<=': return compare(left, right, op);
      default: throw new Error(`Forbidden operator "${op}"`);
    }
  }
  if (n.kind === 'call') {
    const name = n.name || '';
    if (!ALLOWED_FUNCTIONS.has(name)) throw new Error(`Forbidden function "${name}"`);
    const args = n.args || [];
    // `if` must lazily evaluate only the selected branch.
    if (name === 'if') {
      return truthy(evaluateNode(args[0], values)) ? evaluateNode(args[1], values) : evaluateNode(args[2], values);
    }
    if (name === 'prop') {
      const requested = text(evaluateNode(args[0], values));
      if (requested === '__proto__' || requested === 'prototype' || requested === 'constructor') throw new Error('Forbidden property name');
      const direct = values.get(requested);
      if (direct !== undefined) return direct;
      const lower = values.get(requested.toLowerCase());
      if (lower !== undefined) return lower;
      return null;
    }
    const evaluated = args.map((arg) => evaluateNode(arg, values));
    switch (name) {
      case 'concat': return evaluated.map(text).join('');
      case 'upper': return requireString(evaluated[0]).toUpperCase();
      case 'lower': return requireString(evaluated[0]).toLowerCase();
      case 'length': return Array.isArray(evaluated[0]) ? evaluated[0].length : requireString(evaluated[0]).length;
      case 'round': { const p = evaluated.length > 1 ? asNumber(evaluated[1]) : 0; const factor = 10 ** p; return Math.round(asNumber(evaluated[0]) * factor) / factor; }
      case 'abs': return Math.abs(asNumber(evaluated[0]));
      case 'min': return Math.min(...evaluated.map(asNumber));
      case 'max': return Math.max(...evaluated.map(asNumber));
      case 'sqrt': { const v = asNumber(evaluated[0]); if (v < 0) throw new Error('sqrt requires a non-negative number'); return Math.sqrt(v); }
      case 'pow': return asNumber(evaluated[0]) ** asNumber(evaluated[1]);
      case 'coalesce': return evaluated.find((v) => v !== null && v !== undefined && v !== '') ?? null;
      case 'contains': return requireString(evaluated[0]).includes(requireString(evaluated[1]));
      case 'startswith': return requireString(evaluated[0]).startsWith(requireString(evaluated[1]));
      case 'endswith': return requireString(evaluated[0]).endsWith(requireString(evaluated[1]));
      case 'replace': return requireString(evaluated[0]).replaceAll(requireString(evaluated[1]), requireString(evaluated[2]));
      case 'empty': return evaluated[0] === null || evaluated[0] === undefined || evaluated[0] === '' || (Array.isArray(evaluated[0]) && evaluated[0].length === 0);
      default: throw new Error(`Unknown function "${name}"`);
    }
  }
  throw new Error('Unknown formula node');
}

export function evaluateFormulaExpression(
  expression: string,
  record: DatabaseRecord,
  properties: DatabaseProperty[]
): FormulaResult {
  try {
    if (!expression.trim()) return '';
    const ast = new Parser(tokenize(expression)).parse();
    const result = evaluateNode(ast, propertyMap(record, properties));
    if (result === undefined) return null;
    if (typeof result === 'number' && !Number.isFinite(result)) throw new Error('Non-finite result');
    if (typeof result !== 'string' && typeof result !== 'number' && typeof result !== 'boolean' && result !== null) throw new Error('Unsupported formula result type');
    return result;
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Formula error' };
  }
}

// Backwards-compatible API name; it is safe AST evaluation, not JavaScript eval.
export class FormulaEngine {
  evaluate(expression: string, record: DatabaseRecord, properties: DatabaseProperty[]): FormulaValue {
    const result = evaluateFormulaExpression(expression, record, properties);
    if (typeof result === 'object' && result !== null && 'error' in result) return `Err: ${result.error}`;
    return result;
  }
}
export const formulaEngine = new FormulaEngine();
export function formulaError(value: FormulaResult): string | null {
  return typeof value === 'object' && value !== null && 'error' in value ? value.error : null;
}
