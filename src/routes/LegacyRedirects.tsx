import React, { useEffect, useState } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { v2Api } from '../services/v2Api';

export const LegacyPageRedirect: React.FC = () => { const { id = '' } = useParams(); return <Navigate to={`/object/${id}`} replace />; };

export const LegacyDatabaseRedirect: React.FC = () => {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const record = params.get('record');
  return <Navigate to={`/object/${id}${record ? `?peek=${record}` : ''}`} replace />;
};

export const LegacyCanvasRedirect: React.FC = () => {
  const { id = '' } = useParams();
  const [target, setTarget] = useState<string | null>(null);
  useEffect(() => { void v2Api.legacyResolve('canvas_view', id).then((mapping) => setTarget(mapping.target_kind === 'view' ? `/view/${mapping.target_id}` : '/')).catch(() => setTarget('/')); }, [id]);
  if (!target) return <div className="loading">Resolving canvas…</div>;
  return <Navigate to={target} replace />;
};

export const LegacyGraphRedirect: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const [target, setTarget] = useState<string | null>(null);
  useEffect(() => { void v2Api.views.defaultGraph(workspaceId).then((view) => setTarget(`/view/${view.id}`)).catch(() => setTarget('/')); }, [workspaceId]);
  if (!target) return <div className="loading">Opening graph…</div>;
  return <Navigate to={target} replace />;
};
