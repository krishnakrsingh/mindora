import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { CanvasBoard } from '../shared/types';
import type { ObjectEntity, ViewDefinition } from '../shared/objectTypes';
import { api } from '../services/api';
import { v2Api } from '../services/v2Api';
import { CollectionWorkspace } from '../components/collection/CollectionWorkspace';
import { KnowledgeGraphView } from '../components/graph/KnowledgeGraphView';
import { VisualCanvasView } from '../components/canvas/VisualCanvasView';

export interface ViewHostProps { onDataChanged: () => void }

export const ViewHost: React.FC<ViewHostProps> = (props) => {
  const { viewId = '' } = useParams();
  const navigate = useNavigate();
  const [view, setView] = useState<ViewDefinition | null>(null);
  const [canvas, setCanvas] = useState<CanvasBoard | null>(null);
  const [results, setResults] = useState<ObjectEntity[]>([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const current = await v2Api.views.get(viewId);
      setView(current);
      if (current.kind === 'canvas') setCanvas(await api.getCanvas(viewId));
      else if (!current.hostObjectId && current.kind !== 'graph') {
        const query = await v2Api.views.query(viewId, { limit: 100 });
        setResults(query.objects);
      }
      setError('');
    } catch (loadError) { setError(loadError instanceof Error ? loadError.message : 'View not found'); }
  }, [viewId]);
  useEffect(() => { void load(); }, [load]);

  if (error) return <div className="editor-alert">{error}</div>;
  if (!view) return <div className="loading">Loading view…</div>;

  if (view.hostObjectId) {
    return <CollectionWorkspace
      collectionId={view.hostObjectId}
      viewId={view.id}
      onOpenView={(nextViewId) => navigate(`/object/${view.hostObjectId}?view=${nextViewId}`)}
      onNavigateObject={(objectId) => navigate(`/object/${objectId}`)}
      onOpenPeek={(objectId) => navigate(`/object/${view.hostObjectId}?view=${view.id}&peek=${objectId}`)}
      onClosePeek={() => navigate(`/object/${view.hostObjectId}?view=${view.id}`)}
      onGoHome={() => navigate('/')}
      onDataChanged={props.onDataChanged}
    />;
  }

  if (view.kind === 'graph') {
    return <div className="standalone-view">
      <header className="standalone-view-header"><div><span className="eyebrow">Workspace view</span><h1>{view.name}</h1></div><span className="muted">Objects and canonical links</span></header>
      <KnowledgeGraphView workspaceId={view.workspaceId} viewId={view.id} onNavigateToPage={(id) => navigate(`/object/${id}`)} />
    </div>;
  }
  if (view.kind === 'canvas' && canvas) {
    return <div className="standalone-view">
      <header className="standalone-view-header"><div><span className="eyebrow">Workspace view</span><h1>{view.name}</h1></div><span className="muted">Spatial lens · layout is view-only</span></header>
      <VisualCanvasView key={canvas.id} canvas={canvas} onUpdateCanvas={(updates) => setCanvas((current) => current ? { ...current, ...updates } : current)} onNavigateToPage={(id) => navigate(`/object/${id}`)} />
    </div>;
  }

  return <div className="standalone-view">
    <header className="standalone-view-header"><div><span className="eyebrow">Workspace view</span><h1>{view.name}</h1></div><span className="muted">{results.length} objects</span></header>
    <div className="resume-list">{results.map((object) => <button key={object.id} className="resume-item" onClick={() => navigate(`/object/${object.id}`)}><span className="resume-icon">{object.icon || '◇'}</span><span className="resume-copy"><strong>{object.title}</strong><small>{object.typeName}</small></span><span className="resume-type">{object.typeName}</span></button>)}</div>
  </div>;
};
