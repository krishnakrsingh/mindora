import { describe, it, expect } from 'vitest';
import { inferCSVType, parseCSV, serializeCSV } from '../src/shared/csv';

describe('CSV RFC-4180 subset', () => {
  it('parses quoted fields, embedded commas, newlines, CRLF, and escaped quotes', () => {
    const raw = 'Title,Notes,Score\r\nTask 1,"Hello, world",10\r\n"Task 2","Line one\nLine two",20\r\n"Task ""quoted""",ok,30';
    const parsed = parseCSV(raw);
    expect(parsed.headers).toEqual(['Title', 'Notes', 'Score']);
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows[1].Notes).toBe('Line one\nLine two');
    expect(parsed.rows[2].Title).toBe('Task "quoted"');
  });
  it('reports unterminated quotes and duplicate headers without crashing', () => {
    const parsed = parseCSV('A,A\n1,2\n"unterminated');
    expect(parsed.headers).toEqual(['A', 'A 2']);
    expect(parsed.errors.length).toBeGreaterThan(0);
  });
  it('round-trips special content and guards formula injection', () => {
    const text = serializeCSV(['Title', 'Value'], [{ Title: '=SUM(A1)', Value: 'has "quotes", comma' }]);
    expect(text).toContain("'=SUM(A1)");
    const parsed = parseCSV(text);
    expect(parsed.rows[0].Value).toBe('has "quotes", comma');
  });
  it('infers column types conservatively', () => {
    expect(inferCSVType(['1', '2.5', '-3'])).toBe('number');
    expect(inferCSVType(['true', 'false'])).toBe('checkbox');
    expect(inferCSVType(['a@example.com', 'b@example.com'])).toBe('email');
    expect(inferCSVType(['hello', 'world'])).toBe('text');
  });
});
