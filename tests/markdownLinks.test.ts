import { describe, it, expect } from 'vitest';
import { scanWikilinks, splitWikilink, extractHashtags, renameWikilinks, normalizeTitle, parseSimpleFrontmatter, normalizeWikilinkEscapes } from '../src/shared/markdownLinks';

describe('Canonical Markdown knowledge parsing', () => {
  it('parses aliases, headings, embeds, casing, and whitespace', () => {
    const links = scanWikilinks('See [[  Project Alpha #Roadmap | plan ]] and ![[image.png]] plus `[[ignored code]]`');
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({ pageName: 'Project Alpha', heading: 'Roadmap', alias: 'plan', embed: false });
    expect(links[1]).toMatchObject({ pageName: 'image.png', embed: true });
    expect(splitWikilink('A#B|C')).toEqual({ pageName: 'A', heading: 'B', alias: 'C' });
  });
  it('extracts normalized hashtags, Unicode tags, and hierarchical tags but not code, URLs, or wikilinks', () => {
    const tags = extractHashtags('#Alpha #café #project/sub\n```ts\n#notATag\n```\nhttps://example.com/#anchor [[#not-a-tag]] `#code`');
    expect(tags).toContain('alpha');
    expect(tags).toContain('café');
    expect(tags).toContain('project/sub');
    expect(tags).not.toContain('notatag');
    expect(tags).not.toContain('anchor');
    expect(tags).not.toContain('code');
  });
  it('renames incoming wikilinks preserving heading, alias, and embed while respecting code fences', () => {
    const output = renameWikilinks('A [[Old Name#Heading|shown]] B ![[Old Name]] C `[[Old Name]]`', ['Old Name'], 'New Name');
    expect(output.markdown).toContain('[[New Name#Heading|shown]]');
    expect(output.markdown).toContain('![[New Name]]');
    expect(output.markdown).toContain('`[[Old Name]]`');
    expect(output.changed).toBe(true);
  });
  it('unescapes wikilinks outside code while preserving intentional code escapes', () => {
    const input = 'Link \\[\\[Page\\]\\] and `\\[\\[inline-code\\]\\]`\n```md\n\\[\\[fenced\\]\\]\n```\n!\\[\\[image.png\\]\\]';
    const output = normalizeWikilinkEscapes(input);
    expect(output).toContain('Link [[Page]]');
    expect(output).toContain('`\\[\\[inline-code\\]\\]`');
    expect(output).toContain('\\[\\[fenced\\]\\]');
    expect(output).toContain('![[image.png]]');
  });
  it('normalizes titles and frontmatter deterministically', () => {
    expect(normalizeTitle('  My   Page ')).toBe('my page');
    expect(parseSimpleFrontmatter('title: "Hi"\ntags: [a, b]\naliases:\n  - one\n  - two')).toEqual({ title: 'Hi', tags: ['a', 'b'], aliases: ['one', 'two'] });
  });
});
