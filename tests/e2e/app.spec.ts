import { test, expect, type APIRequestContext } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

async function workspaceId(request: APIRequestContext): Promise<string> {
  const bootstrap = await (await request.get('/api/v2/bootstrap')).json() as { workspace: { id: string } };
  return bootstrap.workspace.id;
}

async function createObject(request: APIRequestContext, title: string, bodyMd = ''): Promise<{ id: string; title: string }> {
  const ws = await workspaceId(request);
  return await (await request.post('/api/v2/objects', { data: { workspaceId: ws, title, bodyMd } })).json() as { id: string; title: string };
}

async function createCanvas(request: APIRequestContext, title: string): Promise<{ collectionId: string; viewId: string }> {
  const ws = await workspaceId(request);
  const collection = await (await request.post('/api/v2/collections', { data: { workspaceId: ws, title, createDefaultViews: false } })).json() as { object: { id: string } };
  const view = await (await request.post(`/api/v2/collections/${collection.object.id}/views`, { data: { name: title, kind: 'canvas' } })).json() as { id: string };
  return { collectionId: collection.object.id, viewId: view.id };
}

test('document editor creates, autosaves, and survives reload', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /What do you want to think through/ })).toBeVisible();
  await page.getByTitle('New page').click();
  await expect(page).toHaveURL(/\/object\//);
  const title = `E2E Page ${Date.now()}`;
  await page.getByLabel('Object title').fill(title);
  await page.getByLabel('Object title').blur();
  const editor = page.locator('.ProseMirror');
  await editor.click();
  await page.keyboard.type('Hello from Playwright');
  await expect(page.locator('.save-status')).toHaveText('Saved');
  await page.reload();
  await expect(page.getByLabel('Object title')).toHaveValue(title);
  await expect(page.locator('.ProseMirror')).toContainText('Hello from Playwright');
});

test('home quick capture creates a document-first object', async ({ page }) => {
  await page.goto('/');
  const text = `Captured thought ${Date.now()}`;
  await page.getByLabel('Quick capture').fill(text);
  await page.getByRole('button', { name: 'Capture' }).click();
  await expect(page).toHaveURL(/\/object\//);
  await expect(page.getByLabel('Object title')).toHaveValue(text);
  await expect(page.locator('.ProseMirror')).toContainText(text);
});

test('command palette opens with keyboard and creates a collection', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Command palette' });
  await expect(dialog).toBeVisible();
  await page.getByLabel('Search or run a command').fill('Create database');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/object\//);
  await expect(page.getByLabel('Collection title')).toBeVisible();
  await expect(page.locator('.view-tab-row')).toBeVisible();
});

test('collection table opens the shared object detail as a side peek', async ({ page, request }) => {
  const ws = await workspaceId(request);
  const types = await (await request.get(`/api/v2/types?workspaceId=${ws}`)).json() as { id: string; name: string }[];
  const taskType = types.find((t) => t.name === 'Task') || types.find((t) => t.name === 'Page')!;
  const collection = await (await request.post('/api/v2/collections', { data: { workspaceId: ws, title: `Peek Table ${Date.now()}`, subjectTypeId: taskType.id } })).json() as { object: { id: string } };
  const record = await (await request.post('/api/v2/objects', { data: { workspaceId: ws, typeId: taskType.id, title: 'Peek Record', bodyMd: 'peek body' } })).json() as { id: string };
  await page.goto(`/object/${collection.object.id}`);
  await expect(page.locator('.database-table tbody tr')).toHaveCount(1);
  await page.locator('.database-table tbody tr').first().click();
  await expect(page.locator('.side-peek')).toBeVisible();
  await expect(page.locator('.side-peek').getByLabel('Object title')).toHaveValue('Peek Record');
  await expect(page.locator('.side-peek')).toContainText('peek body');
  void record;
});

test('appearance switches to dark mode and settings opens', async ({ page }) => {
  await page.goto('/');
  await page.getByTitle('Appearance').click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.getByRole('button', { name: 'Settings' }).last().click();
  await expect(page.getByRole('dialog')).toContainText('AI provider');
  await expect(page.getByRole('dialog')).toContainText('Local-first, explicit cloud use');
});

test('canvas node title persists across reload', async ({ page, request }) => {
  const { collectionId, viewId } = await createCanvas(request, `Note Canvas ${Date.now()}`);
  await page.goto(`/object/${collectionId}?view=${viewId}`);
  await expect(page.locator('.canvas-view')).toBeVisible();
  await page.locator('.canvas-view').getByRole('button', { name: 'Sticky' }).click();
  await page.getByLabel('Node title').fill('E2E Sticky');
  await page.waitForTimeout(1200);
  await page.reload();
  await expect(page.getByLabel('Node title')).toHaveValue('E2E Sticky');
});

test('recovers unsaved content after a failed save', async ({ page }) => {
  await page.goto('/');
  await page.getByTitle('New page').click();
  const title = `Recovery Page ${Date.now()}`;
  await page.getByLabel('Object title').fill(title);
  await page.getByLabel('Object title').blur();
  await page.route('**/api/v2/objects/*', async (route) => {
    if (route.request().method() === 'PATCH') {
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Simulated storage failure' }) });
    } else {
      await route.continue();
    }
  });
  const editor = page.locator('.ProseMirror');
  await editor.click();
  await page.keyboard.type('recover me please');
  await expect(page.locator('.save-status')).toHaveText('Save failed');
  await page.unroute('**/api/v2/objects/*');
  await page.reload();
  await expect(page.locator('.ProseMirror')).toContainText('recover me please');
});

test('migrates legacy browser state once and retains a scrubbed recovery copy', async ({ page }) => {
  const stamp = Date.now();
  const legacy = {
    activeWorkspaceId: `ws-browser-legacy-${stamp}`,
    workspaces: [{ id: `ws-browser-legacy-${stamp}`, name: 'Legacy Browser Workspace', icon: '🧠', createdAt: stamp, updatedAt: stamp }],
    pages: [{ id: `legacy-page-${stamp}`, workspaceId: `ws-browser-legacy-${stamp}`, title: 'Legacy Browser Page', content: '# Legacy\nhello from v1', tags: ['legacy'], isFavorite: false, parentId: null, createdAt: stamp, updatedAt: stamp }],
    databases: [], records: [], canvases: [],
    aiSettings: { provider: 'gemini', apiKey: 'not-a-real-key-but-must-be-scrubbed', model: 'gemini-2.5-flash', temperature: 0.5 },
  };
  await page.addInitScript((data) => localStorage.setItem('mindora_v1_state', JSON.stringify(data)), legacy);
  await page.goto('/');
  await expect(page.getByText(/Legacy workspace migrated/)).toBeVisible();
  await expect(page.locator('.sidebar')).toContainText('Legacy Browser Page');
  const stored = await page.evaluate(() => ({ legacy: localStorage.getItem('mindora_v1_state'), recovery: localStorage.getItem('mindora_v1_state_verified_backup') }));
  expect(stored.legacy).toBeNull();
  expect(stored.recovery).toContain('Legacy Browser Page');
  expect(stored.recovery).not.toContain('not-a-real-key-but-must-be-scrubbed');
});

test('Markdown round trip preserves frontmatter, code, tables, math, and wikilinks', async ({ page, request }) => {
  const markdown = '---\ntitle: Round Trip\ntags: [alpha]\n---\n\n# Heading\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst x = 1;\n```\n\nInline $E=mc^2$ and [[Target Page]].\n';
  const created = await createObject(request, 'Round Trip Page', markdown);
  await page.goto(`/object/${created.id}`);
  const editor = page.locator('.ProseMirror');
  await editor.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' roundtrip');
  await expect(page.locator('.save-status')).toHaveText('Saved');
  const stored = await (await request.get(`/api/v2/objects/${created.id}`)).json() as { bodyMd: string };
  expect(stored.bodyMd).toContain('title: Round Trip');
  expect(stored.bodyMd).toContain('const x = 1;');
  expect(stored.bodyMd).toMatch(/\|\s*1\s*\|\s*2\s*\|/);
  expect(stored.bodyMd).toContain('[[Target Page]]');
  expect(stored.bodyMd).toMatch(/\$E=mc\^2\$|\$E = mc\^2\$/);
  expect(stored.bodyMd).toContain('roundtrip');
});

test('wikilinks navigate in write and read modes', async ({ page, request }) => {
  const target = await createObject(request, `Wikilink Target ${Date.now()}`);
  const source = await createObject(request, 'Wikilink Source', `See [[${target.title}]] for context.`);
  await page.goto(`/object/${source.id}`);
  await page.locator('.ProseMirror [data-wikilink]').first().click();
  await expect(page).toHaveURL(new RegExp(`/object/${target.id}`));
  await page.goto(`/page/${source.id}`);
  await expect(page).toHaveURL(new RegExp(`/object/${source.id}`));
  await page.getByRole('tab', { name: 'Read' }).click();
  await page.locator('.markdown-rendered').getByText(target.title, { exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/object/${target.id}`));
});

test('uploads an image attachment and keeps it after reload', async ({ page }) => {
  await page.goto('/');
  await page.getByTitle('New page').click();
  await expect(page).toHaveURL(/\/object\//);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await page.locator('#mindora-image-upload').setInputFiles({ name: 'pixel.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('.ProseMirror img[src*="/attachments/"]')).toBeVisible();
  await expect(page.locator('.save-status')).toHaveText('Saved');
  await page.reload();
  await expect(page.locator('.ProseMirror img[src*="/attachments/"]')).toBeVisible();
});

test('canvas creates a real connection and persists it', async ({ page, request }) => {
  const { collectionId, viewId } = await createCanvas(request, 'Connection Test');
  await request.put(`/api/v2/views/${viewId}/items`, { data: { items: [
    { id: 'connect-a', viewId, kind: 'text', title: 'A', content: 'source', x: 80, y: 80, width: 200, height: 120, style: { mindoraType: 'sticky' } },
    { id: 'connect-b', viewId, kind: 'text', title: 'B', content: 'target', x: 520, y: 80, width: 200, height: 120, style: { mindoraType: 'sticky' } },
  ], edges: [] } });
  await page.goto(`/object/${collectionId}?view=${viewId}`);
  const nodes = page.locator('.react-flow__node');
  await expect(nodes).toHaveCount(2);
  const source = await nodes.nth(0).locator('.react-flow__handle.source').boundingBox();
  const target = await nodes.nth(1).locator('.react-flow__handle.target').boundingBox();
  expect(source).toBeTruthy();
  expect(target).toBeTruthy();
  await page.mouse.move(source!.x + source!.width / 2, source!.y + source!.height / 2);
  await page.mouse.down();
  await page.mouse.move(target!.x + target!.width / 2, target!.y + target!.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await page.waitForTimeout(900);
  await page.reload();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
});

test('complete backup downloads through the real UI', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Vault & backup' }).click();
  await page.getByRole('button', { name: 'Backup', exact: true }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export complete backup' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^mindora-backup-.*\.json$/);
});

test('legacy page and graph routes redirect into the object workspace', async ({ page, request }) => {
  const created = await createObject(request, `Legacy Redirect ${Date.now()}`);
  await page.goto(`/page/${created.id}`);
  await expect(page).toHaveURL(new RegExp(`/object/${created.id}`));
  await page.goto('/graph');
  await expect(page).toHaveURL(/\/view\//);
  await expect(page.locator('.standalone-view .graph-view')).toBeVisible();
});
