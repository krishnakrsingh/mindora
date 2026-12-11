import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Archive, ChevronRight, Home, Moon, Plus, Search, Settings, Sparkles, Sun, X } from 'lucide-react';
import type { Page, Workspace } from './shared/types';
import type { ObjectEntity, ObjectTreeNode, TypeDefinition } from './shared/objectTypes';
import { api, request } from './services/api';
import { refreshDesktopConnection } from './services/http';
import { v2Api } from './services/v2Api';
import { normalizeTitle, splitWikilink } from './shared/markdownLinks';
import { Sidebar } from './components/layout/Sidebar';
import { HomeView } from './components/home/HomeView';
import { SearchPage } from './routes/SearchPage';
import { LegacyCanvasRedirect, LegacyDatabaseRedirect, LegacyGraphRedirect, LegacyPageRedirect } from './routes/LegacyRedirects';

const ObjectPage = lazy(() => import('./routes/ObjectPage').then((m) => ({ default: m.ObjectPage })));
const ViewHost = lazy(() => import('./routes/ViewHost').then((m) => ({ default: m.ViewHost })));
const AIAssistantPanel = lazy(() => import('./components/ai/AIAssistantPanel').then((m) => ({ default: m.AIAssistantPanel })));
const CommandPalette = lazy(() => import('./components/search/CommandPalette').then((m) => ({ default: m.CommandPalette })));
const VaultImportModal = lazy(() => import('./components/import/VaultImportModal').then((m) => ({ default: m.VaultImportModal })));
const SettingsModal = lazy(() => import('./components/settings/SettingsModal').then((m) => ({ default: m.SettingsModal })));
const ShortcutsModal = lazy(() => import('./components/modals/ShortcutsModal').then((m) => ({ default: m.ShortcutsModal })));
const LoadingView: React.FC = () => <div className="loading">Loading…</div>;

function scrubLegacySecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map(scrubLegacySecrets) as T;
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (/apikey|api_key|secret|token|password|credential/i.test(key)) { output[key] = ''; continue; }
      output[key] = scrubLegacySecrets(child);
    }
    return output as T;
  }
  return value;
}

function flattenTree(nodes: ObjectTreeNode[]): ObjectTreeNode[] {
  const output: ObjectTreeNode[] = [];
  const walk = (node: ObjectTreeNode) => { output.push(node); node.children.forEach(walk); };
  nodes.forEach(walk);
  return output;
}

function MindoraShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const [workspaceId, setWorkspaceId] = useState('');
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [tree, setTree] = useState<ObjectTreeNode[]>([]);
  const [recent, setRecent] = useState<ObjectEntity[]>([]);
  const [pinned, setPinned] = useState<ObjectEntity[]>([]);
  const [archived, setArchived] = useState<ObjectEntity[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [collections, setCollections] = useState<{ id: string; title: string; subjectTypeId?: string | null }[]>([]);
  const [types, setTypes] = useState<TypeDefinition[]>([]);
  const [activePage, setActivePage] = useState<Page | undefined>(undefined);
  const [isAiOpen, setIsAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('mindora-theme') === 'dark');
  const [refreshKey, setRefreshKey] = useState(0);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => typeof window !== 'undefined' && window.innerWidth < 760);
  const [migrationNotice, setMigrationNotice] = useState('');
  const [backendNotice, setBackendNotice] = useState('');
  const refresh = useCallback(() => setRefreshKey((key) => key + 1), []);

  const activeObjectId = useMemo(() => {
    const match = location.pathname.match(/^\/object\/([^/]+)/);
    return match ? decodeURIComponent(match[1]) : undefined;
  }, [location.pathname]);

  const load = useCallback(async () => {
    const data = await v2Api.bootstrap(workspaceId || undefined);
    setWorkspace(data.workspace);
    setWorkspaces(data.workspaces);
    if (!workspaceId) setWorkspaceId(data.workspace.id);
    setTree(data.tree);
    setRecent(data.recent);
    setPinned(data.pinned);
    setArchived(data.archived);
    setCounts(data.counts || {});
    setCollections(data.collections.map((collection) => ({ id: collection.id, title: collection.title, subjectTypeId: collection.subjectTypeId })));
    const typeList = await v2Api.types.list(data.workspace.id).catch(() => []);
    setTypes(typeList);
  }, [workspaceId]);

  useEffect(() => { void load().catch(() => {}); }, [load, refreshKey]);

  // Keep a Page-shaped active object for the AI panel's apply-diff flow.
  useEffect(() => {
    let cancelled = false;
    if (!activeObjectId) { setActivePage(undefined); return; }
    void api.getPage(activeObjectId).then((page) => { if (!cancelled) setActivePage(page.archivedAt ? undefined : page); }).catch(() => { if (!cancelled) setActivePage(undefined); });
    return () => { cancelled = true; };
  }, [activeObjectId, refreshKey]);

  // One-time verified legacy browser migration. Original data is retained scrubbed only after verification.
  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    void (async () => {
      let raw: string | null = null;
      try { raw = localStorage.getItem('mindora_v1_state'); } catch { /* storage restricted */ }
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as unknown;
        const scrubbed = scrubLegacySecrets(parsed);
        const report = await request<{ ok: boolean; warnings: string[]; counts: Record<string, number> }>('/migration/legacy', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(scrubbed),
        });
        if (cancelled) return;
        if (report.ok) {
          try { localStorage.setItem('mindora_v1_state_verified_backup', JSON.stringify(scrubbed)); localStorage.removeItem('mindora_v1_state'); } catch { /* server copy remains */ }
          setMigrationNotice(`Legacy workspace migrated: ${report.counts.pages || 0} pages, ${report.counts.databases || 0} databases. A scrubbed recovery copy was retained.`);
          const summary = await api.listWorkspaces();
          if (!cancelled && summary.activeWorkspaceId && summary.activeWorkspaceId !== workspaceId) {
            setWorkspaceId(summary.activeWorkspaceId); setTree([]); setRecent([]); setPinned([]); setArchived([]); navigate('/');
          } else refresh();
        } else {
          setMigrationNotice(`Legacy migration needs review${report.warnings?.length ? `: ${report.warnings.slice(0, 3).join('; ')}` : ''}. Original browser data was left intact.`);
        }
      } catch (error) {
        if (!cancelled) setMigrationNotice(`Legacy migration failed; original data was left intact. ${error instanceof Error ? error.message : ''}`);
      }
    })();
    return () => { cancelled = true; };
  }, [workspaceId, refresh, navigate]);

  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    try { channel = new BroadcastChannel('mindora-data'); channel.onmessage = () => refresh(); } catch { /* BroadcastChannel unavailable */ }
    return () => channel?.close();
  }, [refresh]);

  // Desktop shell events (no-ops in the browser build): backend crash
  // recovery banner and native-menu Settings routing.
  useEffect(() => {
    let cancelled = false;
    const unlisteners: (() => void)[] = [];
    void (async () => {
      try {
        const w = window as unknown as Record<string, unknown>;
        if (!w.__TAURI_INTERNALS__) return;
        const { listen } = await import('@tauri-apps/api/event');
        if (cancelled) return;
        unlisteners.push(await listen<string>('backend-down', (event) => {
          setBackendNotice(typeof event.payload === 'string' && event.payload ? event.payload : 'The Mindora backend stopped unexpectedly.');
        }));
        unlisteners.push(await listen('menu-open-settings', () => setIsSettingsOpen(true)));
      } catch { /* browser mode: no shell events */ }
    })();
    return () => { cancelled = true; unlisteners.forEach((fn) => fn()); };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('mindora-theme', darkMode ? 'dark' : 'light');
    // Keep the native title bar in step with the in-app theme (no black bar
    // over a light UI, no light bar over a dark UI) — desktop only.
    try {
      const w = window as unknown as Record<string, unknown>;
      if (w.__TAURI_INTERNALS__) {
        void import('@tauri-apps/api/window').then(({ getCurrentWindow }) =>
          getCurrentWindow().setTheme(darkMode ? 'dark' : 'light').catch(() => {})
        ).catch(() => {});
      }
    } catch { /* browser mode */ }
  }, [darkMode]);

  const pageTypeId = useMemo(() => (types.find((t) => t.name === 'Page') || types[0])?.id, [types]);

  const createObject = useCallback(async (kind: 'page' | 'collection' | 'canvas', parentId: string | null = null) => {
    if (!workspaceId) return;
    if (kind === 'collection') {
      const created = await v2Api.collections.create({ workspaceId, title: 'New Collection' });
      refresh();
      navigate(`/object/${created.object.id}`);
      return;
    }
    if (kind === 'canvas') {
      const collection = await v2Api.collections.create({ workspaceId, title: 'New Canvas', icon: '▦', createDefaultViews: false });
      const view = await v2Api.collections.createView(collection.object.id, { name: 'Canvas', kind: 'canvas' });
      refresh();
      navigate(`/object/${collection.object.id}?view=${view.id}`);
      return;
    }
    const created = await v2Api.objects.create({ workspaceId, title: 'Untitled Note', typeId: pageTypeId, parentId });
    refresh();
    navigate(`/object/${created.id}`);
  }, [workspaceId, pageTypeId, navigate, refresh]);

  const navigateTo = useCallback(async (targetOrId: string) => {
    if (!targetOrId) return;
    if (targetOrId.startsWith('database:')) { navigate(`/object/${targetOrId.slice('database:'.length)}`); return; }
    if (targetOrId.startsWith('canvas:')) { navigate(`/view/${targetOrId.slice('canvas:'.length)}`); return; }
    if (targetOrId.startsWith('record:')) { navigate(`/object/${targetOrId.slice('record:'.length)}`); return; }
    if (targetOrId.startsWith('canvas-node:') || targetOrId.startsWith('attachment:')) return;
    let target = targetOrId;
    let heading = '';
    const flat = flattenTree(tree);
    if (!flat.some((node) => node.id === targetOrId) && !recent.some((o) => o.id === targetOrId)) {
      const split = splitWikilink(targetOrId);
      target = split.pageName;
      heading = split.heading || '';
    }
    const byTitle = flat.find((node) => node.id === target || normalizeTitle(node.title) === normalizeTitle(target))
      || recent.find((o) => o.id === target || normalizeTitle(o.title) === normalizeTitle(target))
      || pinned.find((o) => o.id === target || normalizeTitle(o.title) === normalizeTitle(target));
    if (byTitle) {
      navigate(`/object/${byTitle.id}${heading ? `#${encodeURIComponent(heading.toLowerCase().replace(/\s+/g, '-'))}` : ''}`);
      return;
    }
    try {
      const loaded = await v2Api.objects.get(target);
      navigate(`/object/${loaded.id}${heading ? `#${encodeURIComponent(heading.toLowerCase().replace(/\s+/g, '-'))}` : ''}`);
      return;
    } catch { /* fall through to reference lookup / explicit creation */ }
    try {
      const refs = await v2Api.references(workspaceId, target);
      const match = refs.find((ref) => normalizeTitle(ref.title) === normalizeTitle(target));
      if (match) { navigate(`/object/${match.id}`); return; }
    } catch { /* dangling links are explicit creation, never silent */ }
    const name = target.trim();
    if (!name || !workspaceId) return;
    if (window.confirm(`No object named “${name}”. Create it?`)) {
      const created = await v2Api.objects.create({ workspaceId, title: name, typeId: pageTypeId });
      refresh();
      navigate(`/object/${created.id}${heading ? `#${encodeURIComponent(heading)}` : ''}`);
    }
  }, [navigate, tree, recent, pinned, workspaceId, pageTypeId, refresh]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === 'k') { event.preventDefault(); setIsSearchOpen((open) => !open); }
      if (mod && event.key === '/') { event.preventDefault(); setIsShortcutsOpen((open) => !open); }
      if (mod && event.key.toLowerCase() === 'n') { event.preventDefault(); void createObject('page'); }
      if (mod && event.key.toLowerCase() === 's') { event.preventDefault(); document.dispatchEvent(new Event('mindora-flush-save')); window.dispatchEvent(new Event('mindora-flush-save')); }
      if (event.key === 'Escape') { setIsSearchOpen(false); setIsSettingsOpen(false); setIsExportOpen(false); setIsShortcutsOpen(false); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [createObject]);

  const switchWorkspace = async (id: string) => {
    if (id === workspaceId) return;
    await api.switchWorkspace(id);
    setWorkspaceId(id); setTree([]); setRecent([]); setPinned([]); setArchived([]); setTypes([]);
    navigate('/');
    refresh();
  };
  const createWorkspace = async () => {
    const name = window.prompt('Enter new workspace name:');
    if (!name?.trim()) return;
    const created = await api.createWorkspace({ name: name.trim() });
    setWorkspaces((current) => [...current, created]);
    await switchWorkspace(created.id);
  };

  const findKnownObject = useCallback((id: string): ObjectEntity | undefined =>
    [...recent, ...pinned, ...archived].find((o) => o.id === id), [recent, pinned, archived]);

  const toggleFavorite = async (id: string) => {
    const known = findKnownObject(id);
    const currentValue = known ? Boolean(known.isFavorite) : Boolean((await v2Api.objects.get(id).catch(() => null))?.isFavorite);
    await v2Api.objects.favorite(id, !currentValue);
    refresh();
  };

  const openAI = useCallback((prompt: string) => {
    setAiPrompt(prompt);
    setIsAiOpen(true);
  }, []);

  const breadcrumbTitle = useMemo(() => {
    if (location.pathname === '/') return 'Home';
    if (location.pathname.startsWith('/search')) return 'Search';
    if (location.pathname.startsWith('/view/')) return 'View';
    if (activeObjectId) {
      const flat = flattenTree(tree);
      return flat.find((n) => n.id === activeObjectId)?.title
        || findKnownObject(activeObjectId)?.title
        || activePage?.title
        || 'Object';
    }
    return 'Workspace';
  }, [location.pathname, activeObjectId, tree, activePage, findKnownObject]);

  const currentWorkspace = workspace || { id: workspaceId, name: 'Mindora', createdAt: 0, updatedAt: 0, revision: 1 };

  return <div className={`app-shell ${darkMode ? 'dark' : ''}`}>
    <Sidebar
      currentWorkspace={currentWorkspace}
      workspaces={workspaces}
      tree={tree}
      pinned={pinned}
      recent={recent}
      archived={archived}
      activeObjectId={activeObjectId}
      collapsed={sidebarCollapsed}
      onCollapsedChange={setSidebarCollapsed}
      onOpenHome={() => navigate('/')}
      onOpenSearch={() => navigate('/search')}
      onSelectObject={(id) => navigate(`/object/${id}`)}
      onCreate={(kind, parentId) => void createObject(kind, parentId ?? null)}
      onSwitchWorkspace={(id) => void switchWorkspace(id)}
      onCreateWorkspace={() => void createWorkspace()}
      onOpenSettings={() => setIsSettingsOpen(true)}
      onToggleAi={() => setIsAiOpen((open) => !open)}
      onMoveObject={(id, parentId) => void v2Api.objects.move(id, parentId).then(refresh)}
      onRenameObject={(id, title) => void v2Api.objects.update(id, { title }).then(refresh)}
      onToggleFavorite={(id) => void toggleFavorite(id)}
      onArchiveObject={(id) => void v2Api.objects.archive(id, true).then(() => { refresh(); if (activeObjectId === id) navigate('/'); })}
      onRestoreObject={(id) => void v2Api.objects.archive(id, false).then(refresh)}
      onDeleteObject={(id) => void v2Api.objects.delete(id).then(() => { refresh(); if (activeObjectId === id) navigate('/'); })}
    />
    <div className="app-main">
      <header className="topbar" data-tauri-drag-region>
        <div className="breadcrumbs">
          <button aria-label="Home" title="Home" onClick={() => navigate('/')}><Home size={14} /></button>
          <ChevronRight size={12} /><span>{workspace?.name || 'Workspace'}</span>
          <ChevronRight size={12} /><strong>{breadcrumbTitle}</strong>
        </div>
        <div className="topbar-actions">
          <button className="search-trigger" onClick={() => setIsSearchOpen(true)}><Search size={14} /><span>Search</span><kbd>⌘K</kbd></button>
          <button className="icon-button" title="New page" onClick={() => void createObject('page')}><Plus size={15} /></button>
          <button className="icon-button" title="AI" onClick={() => setIsAiOpen((open) => !open)}><Sparkles size={15} /></button>
          <button className="icon-button" title="Vault & backup" onClick={() => setIsExportOpen(true)}><Archive size={15} /></button>
          <button className="icon-button" title="Appearance" onClick={() => setDarkMode(!darkMode)}>{darkMode ? <Sun size={15} /> : <Moon size={15} />}</button>
          <button className="icon-button" title="Settings" onClick={() => setIsSettingsOpen(true)}><Settings size={15} /></button>
        </div>
      </header>
      {migrationNotice && <div className="migration-notice" role="status">{migrationNotice}<button onClick={() => setMigrationNotice('')}><X size={14} /></button></div>}
      {backendNotice && <div className="migration-notice backend-notice" role="alert">{backendNotice}<button onClick={() => void (async () => { try { const { invoke } = await import('@tauri-apps/api/core'); await invoke('restart_backend'); await refreshDesktopConnection(); setBackendNotice(''); refresh(); } catch { /* keep banner visible */ } })()}>Restart backend</button><button onClick={() => setBackendNotice('')}><X size={14} /></button></div>}
      <main className="main-content">
        <Suspense fallback={<LoadingView />}>
          <Routes>
            <Route path="/" element={<HomeView
              workspace={currentWorkspace}
              recent={recent}
              pinned={pinned}
              counts={counts}
              types={types}
              onOpenObject={(id) => navigate(`/object/${id}`)}
              onCapture={async (text, typeId) => {
                const title = text.split('\n')[0].trim().slice(0, 120) || 'Untitled';
                const created = await v2Api.objects.create({ workspaceId, title, typeId: typeId || pageTypeId, bodyMd: text });
                refresh();
                navigate(`/object/${created.id}`);
              }}
              onAskAI={openAI}
              onOpenSearch={() => navigate('/search')}
              onCreateCollection={() => void createObject('collection')}
            />} />
            <Route path="/home" element={<Navigate to="/" replace />} />
            <Route path="/object/:id" element={<ObjectPage onAskAI={() => openAI(activePage ? `Help me think through “${activePage.title}”.` : '')} onDataChanged={refresh} />} />
            <Route path="/view/:viewId" element={<ViewHost onDataChanged={refresh} />} />
            <Route path="/search" element={<SearchPage workspaceId={workspaceId} />} />
            <Route path="/page/:id" element={<LegacyPageRedirect />} />
            <Route path="/database/:id" element={<LegacyDatabaseRedirect />} />
            <Route path="/canvas/:id" element={<LegacyCanvasRedirect />} />
            <Route path="/graph" element={<LegacyGraphRedirect workspaceId={workspaceId} />} />
            <Route path="/settings" element={<SettingsModal isOpen onClose={() => navigate('/')} darkMode={darkMode} onToggleDark={() => setDarkMode(!darkMode)} />} />
            <Route path="*" element={<div className="not-found"><h1>Page not found</h1><Link to="/">Return home</Link></div>} />
          </Routes>
        </Suspense>
      </main>
    </div>
    {isAiOpen && <Suspense fallback={null}><AIAssistantPanel
      isOpen
      onClose={() => setIsAiOpen(false)}
      activePage={activePage}
      workspaceId={workspaceId}
      initialPrompt={aiPrompt}
      onNavigateToPage={(id) => void navigateTo(id)}
      onApplyDiff={(content) => {
        if (activePage) void v2Api.objects.update(activePage.id, { bodyMd: content }, activePage.revision).then(refresh);
      }}
    /></Suspense>}
    {isSearchOpen && <Suspense fallback={null}><CommandPalette
      isOpen
      onClose={() => setIsSearchOpen(false)}
      workspaceId={workspaceId}
      workspaces={workspaces}
      onSelectPage={(id) => navigate(`/object/${id}`)}
      onSelectDatabase={(id) => navigate(`/object/${id}`)}
      onSelectCanvas={(id) => navigate(`/view/${id}`)}
      onSelectGraph={() => navigate('/graph')}
      onCreatePage={() => void createObject('page')}
      onCreateDatabase={() => void createObject('collection')}
      onCreateCanvas={() => void createObject('canvas')}
      onCreateRecord={async () => {
        const collectionId = activeObjectId && collections.some((c) => c.id === activeObjectId) ? activeObjectId : collections[0]?.id;
        if (!collectionId) { void createObject('collection'); return; }
        try {
          const record = await api.createRecord(collectionId, 'New Item');
          refresh();
          navigate(`/object/${collectionId}?peek=${record.id}`);
        } catch { /* collection without subject type: open it so user can configure */ navigate(`/object/${collectionId}`); }
      }}
      onOpenSettings={() => setIsSettingsOpen(true)}
      onToggleAi={() => setIsAiOpen((open) => !open)}
      onSwitchWorkspace={(id) => void switchWorkspace(id)}
      onToggleTheme={() => setDarkMode(!darkMode)}
      onGoHome={() => navigate('/')}
      onSelectRecord={(_databaseId, recordId) => navigate(`/object/${recordId}`)}
    /></Suspense>}
    {isExportOpen && <Suspense fallback={null}><VaultImportModal isOpen onClose={() => setIsExportOpen(false)} workspaceId={workspaceId} workspaceName={workspace?.name} onRefreshWorkspace={refresh} /></Suspense>}
    {isSettingsOpen && <Suspense fallback={null}><SettingsModal isOpen onClose={() => setIsSettingsOpen(false)} darkMode={darkMode} onToggleDark={() => setDarkMode(!darkMode)} /></Suspense>}
    {isShortcutsOpen && <Suspense fallback={null}><ShortcutsModal isOpen onClose={() => setIsShortcutsOpen(false)} /></Suspense>}
  </div>;
}

export const App: React.FC = () => <BrowserRouter><MindoraShell /></BrowserRouter>;
