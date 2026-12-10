export interface Wikilink {
  raw: string;
  rawTarget: string;
  pageName: string;
  heading?: string;
  alias?: string;
  embed: boolean;
  start: number;
  end: number;
}

export function slugifyHeading(value: string): string {
  return value.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-');
}

export function normalizeTitle(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeTag(value: string): string {
  return value.trim().replace(/^#/, '').replace(/\s+/g, '-').toLowerCase();
}

export function splitWikilink(rawTarget: string): { pageName: string; heading?: string; alias?: string } {
  let target = rawTarget.trim();
  let alias: string | undefined;
  const pipe = target.indexOf('|');
  if (pipe >= 0) {
    alias = target.slice(pipe + 1).trim() || undefined;
    target = target.slice(0, pipe).trim();
  }
  let heading: string | undefined;
  const hash = target.indexOf('#');
  if (hash >= 0) {
    heading = target.slice(hash + 1).trim() || undefined;
    target = target.slice(0, hash).trim();
  }
  return { pageName: target, heading, alias };
}

export function renderWikilinkTarget(pageName: string, heading?: string, alias?: string): string {
  let out = pageName;
  if (heading) out += `#${heading}`;
  if (alias) out += `|${alias}`;
  return out;
}

// TipTap's Markdown serializer escapes `[[`/`]]` because they are not standard
// Markdown syntax. Mindora treats them as wikilinks, so unescape them outside
// fenced and inline code while leaving intentional code escapes untouched.
export function normalizeWikilinkEscapes(markdown: string): string {
  let inFence = false;
  return markdown.split('\n').map((line) => {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; return line; }
    if (inFence) return line;
    return line.split(/(`[^`\n]*`)/g).map((part, index) => {
      if (index % 2 === 1) return part;
      return part.replace(/\\\[\\\[/g, '[[').replace(/\\\]\\\]/g, ']]');
    }).join('');
  }).join('\n');
}

export function maskMarkdownCode(markdown: string): string {
  const fenced = markdown.replace(/(```|~~~)[\s\S]*?\1/g, (block) => block.replace(/[^\n\r]/g, ' '));
  return fenced.replace(/`[^`\n]*`/g, (code) => ' '.repeat(code.length));
}

export function scanWikilinks(markdown: string): Wikilink[] {
  const masked = maskMarkdownCode(markdown);
  const results: Wikilink[] = [];
  const regex = /(!?)\[\[([^\]\n]+)\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(masked)) !== null) {
    const rawTarget = match[2].trim();
    if (!rawTarget) continue;
    const split = splitWikilink(rawTarget);
    const rawLength = match[0].length;
    results.push({
      raw: markdown.slice(match.index, match.index + rawLength),
      rawTarget,
      pageName: split.pageName,
      heading: split.heading,
      alias: split.alias,
      embed: match[1] === '!',
      start: match.index,
      end: match.index + rawLength,
    });
  }
  return results;
}

export function extractHashtags(markdown: string): string[] {
  const masked = maskMarkdownCode(markdown);
  // URLs and wikilinks cannot donate document hashtags.
  const cleaned = masked
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\[\[[^\]]+\]\]/g, '');
  const tags = new Set<string>();
  const regex = /(^|[\s(])#([\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/gu;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(cleaned)) !== null) {
    const tag = normalizeTag(match[2]);
    if (tag && !/^\d+$/.test(tag)) tags.add(tag);
  }
  return [...tags].sort();
}

export function renameWikilinks(
  markdown: string,
  oldNames: string[],
  newName: string,
  knownPaths: string[] = []
): { markdown: string; changed: boolean } {
  const oldNormalized = new Set(oldNames.map(normalizeTitle));
  const oldBaseNames = new Set(oldNames.map((n) => normalizeTitle(n.split('/').pop() || n)));
  const known = new Set(knownPaths.map(normalizeTitle));
  let changed = false;
  let last = 0;
  let output = '';
  const links = scanWikilinks(markdown);
  for (const link of links) {
    if (!link.pageName) continue;
    const normalized = normalizeTitle(link.pageName);
    const base = normalizeTitle(link.pageName.split('/').pop() || link.pageName);
    const match = oldNormalized.has(normalized) || oldBaseNames.has(base) || known.has(normalized);
    if (!match) continue;
    const replacementInside = renderWikilinkTarget(newName, link.heading, link.alias);
    const replacement = `${link.embed ? '!' : ''}[[${replacementInside}]]`;
    output += markdown.slice(last, link.start) + replacement;
    last = link.end;
    changed = true;
  }
  if (!changed) return { markdown, changed: false };
  output += markdown.slice(last);
  return { markdown: output, changed: true };
}

export function stripFrontmatter(markdown: string): { frontmatter: string; body: string; data: Record<string, string | string[]> } {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { frontmatter: '', body: markdown, data: {} };
  return { frontmatter: match[0], body: markdown.slice(match[0].length), data: parseSimpleFrontmatter(match[1]) };
}

export function parseSimpleFrontmatter(source: string): Record<string, string | string[]> {
  const data: Record<string, string | string[]> = {};
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!m) continue;
    const key = m[1];
    let value = m[2].trim();
    if (value === '' && lines[i + 1]?.trim().startsWith('-')) {
      const list: string[] = [];
      while (lines[i + 1]?.match(/^\s*-\s+/)) {
        i++;
        list.push(lines[i].replace(/^\s*-\s+/, '').trim().replace(/^['"]|['"]$/g, ''));
      }
      data[key] = list;
      continue;
    }
    if (value.startsWith('[') && value.endsWith(']')) {
      data[key] = value.slice(1, -1).split(',').map((v) => v.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
    } else {
      value = value.replace(/^['"]|['"]$/g, '');
      data[key] = value;
    }
  }
  return data;
}
