import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronDown, Copy, ExternalLink, GalleryVertical, Grid3X3, Layers, List, MoreHorizontal, Network, Plus, Table2, Trash2, Waypoints } from 'lucide-react';
import type { CollectionResponse } from '../../services/v2Api';
import type { ViewDefinition } from '../../shared/objectTypes';
import type { CanvasBoard, Database } from '../../shared/types';
import { api } from '../../services/api';
import { v2Api } from '../../services/v2Api';
import { BaseViewContainer } from '../bases/BaseViewContainer';
import { KnowledgeGraphView } from '../graph/KnowledgeGraphView';
import { VisualCanvasView } from '../canvas/VisualCanvasView';
import { ObjectDetail } from '../object/ObjectDetail';

export interface CollectionWorkspaceProps {
  collectionId: string;
  viewId?: string;
  peekId?: string;
  onOpenView: (viewId: string) => void;
  onNavigateObject: (id: string) => void;
  onClosePeek: () => void;
  onGoHome: () => void;
  onOpenPeek: (id: string) => void;
  onDataChanged?: () => void;
}

const viewIcon = (kind: string) => kind === 'table' ? <Table2 size={13} /> : kind === 'board' ? <Grid3X3 size={13} /> : kind === 'list' ? <List size={13} /> : kind === 'gallery' ? <GalleryVertical size={13} /> : kind === 'calendar' ? <CalendarDays size={13} /> : kind === 'timeline' ? <Waypoints size={13} /> : kind === 'graph' ? <Network size={13} /> : <Layers size={13} />;

export const CollectionWorkspace: React.FC<CollectionWorkspaceProps> = (props) => {
  const [collection, setCollection] = useState<CollectionResponse | null>(null);
  const [database, setDatabase] = useState<(Database & { records: import('../../shared/types').DatabaseRecord[] }) | null>(null);
  const [canvas, setCanvas] = useState<CanvasBoard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [newViewOpen, setNewViewOpen] = useState(false);
  const [newViewName, setNewViewName] = useState('');
  const [newViewKind, setNewViewKind] = useState('table');

  const activeView = useMemo(() => collection?.views.find((view) => view.id === props.viewId) || collection?.views[0], [collection, props.viewId]);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const next = await v2Api.collections.get(props.collectionId);
      setCollection(next);
      const active = next.views.find((view) => view.id === props.viewId) || next.views[0];
      if (active) await api.setActiveView(props.collectionId, active.id);
      if (active?.kind === 'canvas') setCanvas(await api.getCanvas(active.id));
      else setCanvas(null);
      if (active && active.kind !== 'graph' && active.kind !== 'canvas') {
        const adapted = await api.getDatabase(props.collectionId);
        setDatabase(adapted);
      } else setDatabase(null);
    } catch (loadError) { setError(loadError instanceof Error ? loadError.message : 'Could not load collection'); }
    finally { setLoading(false); }
  }, [props.collectionId, props.viewId]);
  useEffect(() => { void load(); }, [load]);

  const chooseView = (view: ViewDefinition) => { props.onOpenView(view.id); };
  const createView = async () => {
    if (!newViewName.trim()) return;
    const created = await v2Api.collections.createView(props.collectionId, { name: newViewName.trim(), kind: newViewKind });
    setNewViewOpen(false); setNewViewName(''); await load(); chooseView(created);
  };
  const renameView = async (view: ViewDefinition) => { const name = window.prompt('Rename view', view.name); if (name?.trim() && name.trim() !== view.name) { await v2Api.views.update(view.id, { name: name.trim() }); await load(); } };
  const duplicateView = async (view: ViewDefinition) => { const copy = await v2Api.views.duplicate(view.id); await load(); chooseView(copy); };
  const deleteView = async (view: ViewDefinition) => { if (!window.confirm(`Delete view “${view.name}”? Objects are never deleted with a view.`)) return; await v2Api.views.delete(view.id); const remaining = collection?.views.filter((entry) => entry.id !== view.id) || []; if (props.viewId === view.id && remaining[0]) props.onOpenView(remaining[0].id); await load(); };
  const renameCollection = async (title: string) => { if (!title.trim()) return; await v2Api.collections.update(props.collectionId, { title: title.trim() }); await load(); props.onDataChanged?.(); };
  const deleteCollection = async () => { if (!collection) return; if (!window.confirm(`Delete collection “${collection.object.title}”? Its objects will remain in the library.`)) return; await v2Api.collections.delete(props.collectionId); props.onGoHome(); };
  const newRecord = async () => {
    if (!collection?.subjectTypeId) return;
    const created = await v2Api.objects.create({ workspaceId: collection.object.workspaceId, typeId: collection.subjectTypeId, title: 'New Item' });
    await load();
    props.onDataChanged?.();
    props.onNavigateObject(created.id);
  };

  if (loading && !collection) return <div className="loading">Loading collection…</div>;
  if (!collection) return <div className="editor-alert">{error || 'Collection not found'}</div>;

  return <div className={`collection-workspace ${props.peekId ? 'with-peek' : ''}`}>
    <header className="collection-workspace-header">
      <div className="collection-title-block">
        <span className="collection-icon">{collection.object.icon || '▤'}</span>
        <div>
          <input className="collection-title-input" defaultValue={collection.object.title} onBlur={(event) => void renameCollection(event.target.value)} aria-label="Collection title" />
          <div className="collection-subtitle">{collection.subjectType ? `${collection.subjectType.icon || '◇'} ${collection.subjectType.name} type` : 'No subject type'} · {collection.views.length} views</div>
        </div>
        <button className="icon-button" title="Open collection object" onClick={() => props.onNavigateObject(collection.object.id)}><ExternalLink size={14} /></button>
        <div className="collection-menu-wrap"><button className="icon-button" title="Collection menu" onClick={() => setMenuOpen(!menuOpen)}><MoreHorizontal size={15} /></button>{menuOpen && <div className="object-menu">
          <button onClick={() => void newRecord()}><Plus size={12} /> New record</button>
          <button onClick={() => void renameCollection(window.prompt('Rename collection', collection.object.title) || collection.object.title)}><Copy size={12} /> Rename</button>
          <button className="danger" onClick={() => void deleteCollection()}><Trash2 size={12} /> Delete collection</button>
        </div>}</div>
        <span className="spacer" />
        <button className="btn primary" onClick={() => void newRecord()} disabled={!collection.subjectTypeId}><Plus size={13} /> New record</button>
      </div>
      <div className="view-tab-row" role="tablist" aria-label="Collection views">
        {collection.views.map((view) => <div key={view.id} className={`view-tab ${activeView?.id === view.id ? 'active' : ''}`}>
          <button role="tab" aria-selected={activeView?.id === view.id} onClick={() => chooseView(view)}>{viewIcon(view.kind)} {view.name}</button>
          {activeView?.id === view.id && <span className="view-tab-more">
            <button title="View menu" onClick={() => { const action = window.prompt('Type: rename, duplicate, or delete', 'rename'); if (action === 'rename') void renameView(view); else if (action === 'duplicate') void duplicateView(view); else if (action === 'delete') void deleteView(view); }}><ChevronDown size={10} /></button>
          </span>}
        </div>)}
        <button className="view-tab-add" title="New view" onClick={() => setNewViewOpen(!newViewOpen)}><Plus size={12} /></button>
        {newViewOpen && <div className="view-create-popover"><input autoFocus value={newViewName} onChange={(event) => setNewViewName(event.target.value)} placeholder="View name" onKeyDown={(event) => { if (event.key === 'Enter') void createView(); }} /><select value={newViewKind} onChange={(event) => setNewViewKind(event.target.value)}><option value="table">Table</option><option value="board">Board</option><option value="list">List</option><option value="gallery">Gallery</option><option value="calendar">Calendar</option><option value="timeline">Timeline</option><option value="graph">Graph</option><option value="canvas">Canvas</option></select><button className="btn primary" onClick={() => void createView()}>Create view</button></div>}
      </div>
    </header>

    {error && <div className="editor-alert" role="alert">{error}</div>}

    <div className="collection-content">
      {activeView?.kind === 'graph' && <KnowledgeGraphView workspaceId={collection.object.workspaceId} viewId={activeView.id} onNavigateToPage={props.onNavigateObject} />}
      {activeView?.kind === 'canvas' && canvas && <VisualCanvasView key={canvas.id} canvas={canvas} onUpdateCanvas={(updates) => setCanvas((current) => current ? { ...current, ...updates } : current)} onNavigateToPage={props.onNavigateObject} />}
      {activeView && activeView.kind !== 'graph' && activeView.kind !== 'canvas' && database && <BaseViewContainer database={database} records={database.records} onNavigateToPage={props.onNavigateObject} onRefresh={() => { void load(); props.onDataChanged?.(); }} onOpenRecord={(record) => props.onOpenPeek(record.id)} showViewSwitcher={false} showViewManagement={false} />}
      {!activeView && <div className="empty-state"><Layers size={22} /><strong>No views yet</strong><p>Create a view to start using this collection.</p></div>}
    </div>

    {props.peekId && <aside className="side-peek" aria-label="Object preview">
      <ObjectDetail objectId={props.peekId} compact onClose={props.onClosePeek} onNavigate={props.onNavigateObject} onOpenView={(viewId) => { props.onOpenView(viewId); }} onChanged={() => void load()} />
    </aside>}
  </div>;
};

