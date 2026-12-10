import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { ObjectEntity } from '../shared/objectTypes';
import { v2Api } from '../services/v2Api';
import { CollectionWorkspace } from '../components/collection/CollectionWorkspace';
import { ObjectDetail } from '../components/object/ObjectDetail';

export interface ObjectPageProps { onAskAI: () => void; onDataChanged: () => void }

export const ObjectPage: React.FC<ObjectPageProps> = (props) => {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [object, setObject] = useState<ObjectEntity | null>(null);
  const [error, setError] = useState('');
  const viewId = params.get('view') || undefined;
  const peekId = params.get('peek') || undefined;

  const load = useCallback(async () => {
    try {
      const loaded = await v2Api.objects.get(id);
      setObject(loaded); setError('');
      // Titles/legacy ids resolve to one canonical identity; normalize the URL.
      if (loaded.id !== id) navigate(`/object/${loaded.id}${params.toString() ? `?${params.toString()}` : ''}`, { replace: true });
    }
    catch (loadError) { setError(loadError instanceof Error ? loadError.message : 'Object not found'); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, navigate]);
  useEffect(() => { void load(); }, [load]);

  if (error) return <div className="editor-alert">{error}</div>;
  if (!object) return <div className="loading">Loading object…</div>;

  if (object.isCollection) {
    return <CollectionWorkspace
      collectionId={object.id}
      viewId={viewId}
      peekId={peekId}
      onOpenView={(nextViewId) => {
        const next = new URLSearchParams(params);
        next.set('view', nextViewId);
        next.delete('peek');
        navigate(`/object/${object.id}?${next.toString()}`);
      }}
      onNavigateObject={(objectId) => navigate(`/object/${objectId}`)}
      onOpenPeek={(objectId) => {
        const next = new URLSearchParams(params);
        next.set('peek', objectId);
        navigate(`/object/${object.id}?${next.toString()}`);
      }}
      onClosePeek={() => {
        const next = new URLSearchParams(params);
        next.delete('peek');
        navigate(`/object/${object.id}${next.toString() ? `?${next.toString()}` : ''}`);
      }}
      onGoHome={() => navigate('/')}
      onDataChanged={props.onDataChanged}
    />;
  }

  return <ObjectDetail
    objectId={object.id}
    onNavigate={(objectId) => navigate(`/object/${objectId}`)}
    onOpenView={(openViewId) => navigate(`/view/${openViewId}`)}
    onChanged={props.onDataChanged}
    onAskAI={props.onAskAI}
  />;
};
