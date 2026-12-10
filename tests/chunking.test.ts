import { describe, it, expect } from 'vitest';
import { chunkMarkdown } from '../src/shared/chunking';

describe('Markdown-aware chunking', () => {
  it('splits on headings but preserves fenced code and headings inside code', () => {
    const markdown = '# Doc\nintro\n\n## Section\n```bash\n# not a heading\necho hi\n```\nbody\n\n### Sub\nmore';
    const chunks = chunkMarkdown(markdown, 'Doc');
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks.some((c) => c.content.includes('# not a heading') && c.heading === 'Section')).toBe(true);
    expect(chunks.map((c) => c.heading)).toContain('Sub');
    expect(chunks.map((c) => c.chunkIndex)).toEqual(chunks.map((_, i) => i));
  });
  it('handles empty and heading-free content', () => {
    expect(chunkMarkdown('', 'Empty')).toEqual([]);
    expect(chunkMarkdown('plain text', 'Page')).toEqual([{ heading: 'Page', content: 'plain text', chunkIndex: 0 }]);
  });
});
