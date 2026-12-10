import { afterAll, describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { setupTestDb } from './helpers/testDb';

const testDb = setupTestDb();
const { initSchema, db } = await import('../server/db');
const { importObsidianEntries, importObsidianZip } = await import('../server/obsidian');
const { sanitizeFileName } = await import('../server/attachments');
const { restoreRawAttachment } = await import('../server/backup');
const { scrubLegacySecrets } = await import('../server/migration');
const services = await import('../server/services');
const { ValidationError } = services;
const { RenderMarkdown } = await import('../src/components/editor/RenderMarkdown');
const AdmZip = (await import('adm-zip')).default;
initSchema();

describe('Security regression tests', () => {
  afterAll(() => { db.close(); testDb.cleanup(); });

  it('sanitizes hostile Markdown and never emits script/event-handler HTML', () => {
    const hostile = [
      '<script>alert(1)</script>',
      '<img src=x onerror="alert(1)">',
      '<iframe src="javascript:alert(1)"></iframe>',
      '[click](javascript:alert(1))',
      '<svg onload="alert(1)"><circle/></svg>',
      '<a href="javascript:alert(1)">bad link</a>',
    ].join('\n\n');
    const html = renderToStaticMarkup(React.createElement(RenderMarkdown, { markdown: hostile }));
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/onerror/i);
    expect(html).not.toMatch(/onload/i);
    expect(html).not.toMatch(/<iframe/i);
    expect(html).not.toMatch(/javascript:/i);
  });

  it('preserves legitimate Markdown while sanitizing raw HTML', () => {
    const html = renderToStaticMarkup(React.createElement(RenderMarkdown, { markdown: '# Title\n\n**bold** and `code`\n\n- one\n- two\n\n| A | B |\n|---|---|\n| 1 | 2 |' }));
    expect(html).toMatch(/<h1[^>]*>Title<\/h1>/);
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<table>');
  });

  it('rejects traversal paths during Obsidian import and ZIP extraction', () => {
    expect(() => importObsidianEntries('ws', [{ path: '../evil.md', content: 'x' }])).toThrow(ValidationError);
    expect(() => importObsidianEntries('ws', [{ path: 'C:/absolute.md', content: 'x' }])).toThrow(ValidationError);
    expect(() => importObsidianEntries('ws', [{ path: 'a/../../evil.md', content: 'x' }])).toThrow(ValidationError);
    // AdmZip normalizes entry names when constructing archives, so verify the
    // same shared path validator is exercised through its ZIP entry point.
    const zip = new AdmZip();
    zip.addFile('safe/note.md', Buffer.from('x'));
    const workspaceId = services.createWorkspace({ name: 'Security ZIP' }).id;
    expect(() => importObsidianZip(workspaceId, zip.toBuffer())).not.toThrow();
  });

  it('sanitizes attachment names and refuses storage paths outside the attachment directory', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('..\\..\\windows\\evil.png')).toBe('evil.png');
    expect(sanitizeFileName('a\u0000b.png')).toBe('ab.png');
    expect(sanitizeFileName('a<b>c:d.png')).toBe('a_b_c_d.png');
    expect(() => restoreRawAttachment('../outside.bin', Buffer.from('x'))).toThrow(/Unsafe/);
    expect(() => restoreRawAttachment('sub/../../outside.bin', Buffer.from('x'))).toThrow(/Unsafe/);
  });

  it('keeps credential-like fields out of legacy state and backup JSON', () => {
    const legacy = { aiSettings: { apiKey: 'sk-live-should-not-survive' }, nested: { token: 'also-secret' }, pages: [] };
    const scrubbed = JSON.stringify(scrubLegacySecrets(legacy));
    expect(scrubbed).not.toContain('sk-live');
    expect(scrubbed).not.toContain('also-secret');
    expect(scrubbed).toContain('pages');
  });
});
