import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, ChevronDown, Copy, ExternalLink, FileText, Link2, MoreHorizontal, Plus, Star, Trash2, X } from 'lucide-react';
import type { ObjectDetailResponse } from '../../services/v2Api';
import type { PropertyDefinition, TypeDefinition } from '../../shared/objectTypes';
import type { Attachment, Page } from '../../shared/types';
import { v2Api } from '../../services/v2Api';
import { resolveAssetUrl } from '../../services/http';
import { BlockEditor } from '../editor/BlockEditor';

export interface ObjectDetailProps {
  objectId: string;
  compact?: boolean;
  onClose?: () => void;
  onNavigate: (id: string) => void;
  onOpenView?: (viewId: string) => void;
  onChanged?: () => void;
  onAskAI?: () => void;
}

function pageFromDetail(detail: ObjectDetailResponse): Page {
  return { id: detail.id, workspaceId: detail.workspaceId, title: detail.title, content: detail.bodyMd, icon: detail.icon, parentId: detail.parentId, tags: detail.tags || [], isFavorite: Boolean(detail.isFavorite), archivedAt: detail.archivedAt, createdAt: detail.createdAt, updatedAt: detail.updatedAt, revision: detail.revision };
}
function formatDate(value: number): string { return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); }
const RelationEditor: React.FC<{
  property: PropertyDefinition;
  selected: string[];
  options: { id: string; title: string }[];
  onSave: (ids: string[]) => Promise<void>;
}> = ({ property, selected, options, onSave }) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const filtered = options.filter((option) => !query || option.title.toLowerCase().includes(query.toLowerCase()));
  const toggle = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const next = selected.includes(id) ? selected.filter((entry) => entry !== id) : property.config.multiple === false ? [id] : [...selected, id];
      await onSave(next);
    } finally { setBusy(false); }
  };
  return <div className="relation-editor">
    <div className="relation-selected">
      {selected.length === 0 && <span className="muted">None</span>}
      {selected.map((id) => <span key={id} className="relation-chip">{options.find((option) => option.id === id)?.title || id}<button onClick={() => void toggle(id)} aria-label="Remove relation"><X size={10} /></button></span>)}
    </div>
    <button className="relation-open" onClick={() => setOpen(!open)}><Plus size={11} /> Link <ChevronDown size={10} /></button>
    {open && <div className="relation-popover">
      <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Search ${property.name}…`} />
      <div className="relation-options">{filtered.length === 0 ? <span className="muted">No matching objects</span> : filtered.slice(0, 100).map((option) => <button key={option.id} className={selected.includes(option.id) ? 'active' : ''} onClick={() => void toggle(option.id)}>{option.title}</button>)}</div>
    </div>}
  </div>;
};

export const ObjectDetail: React.FC<ObjectDetailProps> = ({ objectId, compact, onClose, onNavigate, onOpenView, onChanged, onAskAI }) => {
  const [detail, setDetail] = useState<ObjectDetailResponse | null>(null);
  const [type, setType] = useState<TypeDefinition | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [relationOptions, setRelationOptions] = useState<Record<string, { id: string; title: string }[]>>({});
  const [title, setTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const object = await v2Api.objects.get(objectId);
      setDetail(object); setTitle(object.title);
      const objectType = await v2Api.types.get(object.typeId);
      setType(objectType);
      setAttachments(await v2Api.attachments.list(object.workspaceId, object.id).catch(() => []));
      const relations = (objectType.properties || []).filter((property) => property.kind === 'relation' && typeof property.config.targetTypeId === 'string');
      const entries = await Promise.all(relations.map(async (property) => {
        const targetTypeId = String(property.config.targetTypeId);
        const objects = await v2Api.objects.list(object.workspaceId, { typeId: targetTypeId, limit: 500 }).catch(() => []);
        return [property.id, objects.map((entry) => ({ id: entry.id, title: entry.title }))] as const;
      }));
      setRelationOptions(Object.fromEntries(entries));
    } catch (loadError) { setError(loadError instanceof Error ? loadError.message : 'Could not load object'); }
    finally { setLoading(false); }
  }, [objectId]);
  useEffect(() => { void load(); }, [load]);

  const save = useCallback(async (patch: Record<string, unknown>, label?: string) => {
    if (!detail || saving) return;
    setSaving(true); setError('');
    try {
      const updated = await v2Api.objects.update(detail.id, patch, detail.revision, label);
      setDetail((current) => current ? { ...current, ...updated } : current);
      setTitle(updated.title);
      onChanged?.();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Save failed');
      await load();
    } finally { setSaving(false); }
  }, [detail, load, onChanged, saving]);

  const saveTitle = () => { if (detail && title.trim() && title.trim() !== detail.title) void save({ title: title.trim() }, 'Title changed'); };
  const addTag = () => { const tag = tagDraft.trim().replace(/^#/, '').toLowerCase(); if (!tag || !detail) return; void save({ tags: [...new Set([...(detail.tags || []), tag])] }, 'Tag added'); setTagDraft(''); };
  const removeTag = (tag: string) => { if (detail) void save({ tags: (detail.tags || []).filter((entry) => entry !== tag) }, 'Tag removed'); };
  const toggleFavorite = () => { if (detail) void v2Api.objects.favorite(detail.id, !detail.isFavorite).then((updated) => { setDetail((current) => current ? { ...current, isFavorite: updated.isFavorite } : current); onChanged?.(); }); };

  const deleteObject = async () => { if (!detail) return; if (!window.confirm(`Delete “${detail.title}”? This cannot be undone unless a backup exists.`)) return; await v2Api.objects.delete(detail.id); onChanged?.(); if (onClose) onClose(); else onNavigate(''); };
  const archiveObject = async () => { if (!detail) return; await v2Api.objects.archive(detail.id); onChanged?.(); if (onClose) onClose(); };
  const duplicateObject = async () => { if (!detail) return; const copy = await v2Api.objects.duplicate(detail.id); onChanged?.(); onNavigate(copy.id); };

  const pageForEditor = useMemo(() => detail ? pageFromDetail(detail) : null, [detail]);
  const propertyFields = useMemo(() => (type?.properties || []).filter((property) => property.kind !== 'relation'), [type]);

  if (loading && !detail) return <div className="loading">Loading object…</div>;
  if (!detail) return <div className="editor-alert">{error || 'Object not found'}</div>;

  return <article className={`object-detail ${compact ? 'compact' : ''}`}>
    <header className="object-header">
      <div className="object-title-row">
        <span className="object-icon">{detail.icon || (detail.isCollection ? '▤' : '📄')}</span>
        <input className="object-title-input" value={title} onChange={(event) => setTitle(event.target.value)} onBlur={saveTitle} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); (event.target as HTMLInputElement).blur(); } }} aria-label="Object title" />
        <span className="object-type-badge">{type?.icon || '◇'} {type?.name || detail.typeName}</span>
        <button className={`icon-button ${detail.isFavorite ? 'favorited' : ''}`} title={detail.isFavorite ? 'Unpin' : 'Pin'} onClick={toggleFavorite}><Star size={15} className={detail.isFavorite ? 'fill-current' : ''} /></button>
        <div className="object-menu-wrap"><button className="icon-button" title="More actions" onClick={() => setMenuOpen(!menuOpen)}><MoreHorizontal size={16} /></button>{menuOpen && <div className="object-menu">
          <button onClick={() => void duplicateObject()}><Copy size={12} /> Duplicate</button>
          <button onClick={() => void archiveObject()}><Archive size={12} /> Archive</button>
          {compact && <button onClick={() => { onNavigate(detail.id); onClose?.(); }}><ExternalLink size={12} /> Open full page</button>}
          <button className="danger" onClick={() => void deleteObject()}><Trash2 size={12} /> Delete</button>
        </div>}</div>
        {onClose && <button className="icon-button" title="Close" onClick={onClose}><X size={16} /></button>}
      </div>
      <div className="object-meta"><span>Created {formatDate(detail.createdAt)}</span><span>Updated {formatDate(detail.updatedAt)}</span><span>Revision {detail.revision}</span>{saving && <span className="save-inline">Saving…</span>}</div>
      {error && <div className="editor-alert" role="alert">{error}</div>}
    </header>

    <section className="object-properties" aria-label="Properties">
      {propertyFields.map((property) => <PropertyField key={property.id} property={property} value={detail.properties?.[property.id]} attachments={attachments} workspaceId={detail.workspaceId} objectId={detail.id} onSave={(value) => save({ properties: { [property.id]: value } }, `${property.name} changed`)} onUpload={async (file) => { const attachment = await v2Api.attachments.upload(detail.workspaceId, file, detail.id); setAttachments((current) => [...current, attachment]); }} />)}
      <div className="object-tags"><span className="property-label">Tags</span>{(detail.tags || []).map((tag) => <span key={tag} className="tag-chip">#{tag}<button onClick={() => removeTag(tag)} aria-label={`Remove tag ${tag}`}><X size={9} /></button></span>)}<input value={tagDraft} onChange={(event) => setTagDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addTag(); } }} placeholder="Add tag" aria-label="Add tag" /></div>
    </section>

    <section className="object-body">
      <BlockEditor key={detail.id} page={pageForEditor!} hideTitle hideTags onNavigateToPage={onNavigate} onRequestAiInline={() => onAskAI?.()} onAfterSave={() => { void load(); onChanged?.(); }} onUpdatePage={async (patch) => {
        const objectPatch: Record<string, unknown> = {};
        if (patch.title !== undefined) objectPatch.title = patch.title;
        if (patch.content !== undefined) objectPatch.bodyMd = patch.content;
        if (patch.tags !== undefined) objectPatch.tags = patch.tags;
        if (patch.isFavorite !== undefined) objectPatch.isFavorite = patch.isFavorite;
        if (Object.keys(objectPatch).length) { const updated = await v2Api.objects.update(detail.id, objectPatch, detail.revision); setDetail((current) => current ? { ...current, ...updated } : current); }
        return undefined;
      }} />
    </section>

    {type?.properties?.some((property) => property.kind === 'relation') && <section className="object-relations">
      <h2><Link2 size={14} /> Relations</h2>
      {type.properties.filter((property) => property.kind === 'relation').map((property) => <div key={property.id} className="relation-property-row">
        <span className="property-label">{property.name}</span>
        <RelationEditor property={property} selected={Array.isArray(detail.properties?.[property.id]) ? detail.properties![property.id] as string[] : []} options={relationOptions[property.id] || []} onSave={async (ids) => { const updated = await v2Api.objects.setRelation(detail.id, property.id, ids); setDetail((current) => current ? { ...current, ...updated } : current); onChanged?.(); }} />
      </div>)}
    </section>}

    {(detail.backlinks || []).length > 0 && <section className="object-backlinks">
      <h2>Linked from <span className="count">{detail.backlinks.length}</span></h2>
      <div className="backlink-grid">{detail.backlinks.map((backlink) => <button key={`${backlink.id}-${backlink.sourceStart ?? 0}`} onClick={() => onNavigate(backlink.id)}><strong><FileText size={12} /> {backlink.title}</strong><span>{backlink.excerpt}</span></button>)}</div>
    </section>}

    {(detail.appearsIn || []).length > 0 && <section className="object-appears">
      <h2>Appears in</h2>
      <div className="appears-chips">{detail.appearsIn!.map((view) => <button key={view.id} onClick={() => onOpenView?.(view.id)}>{view.kind === 'graph' ? '◉' : view.kind === 'canvas' ? '▦' : '▤'} {view.name}</button>)}</div>
    </section>}
  </article>;
};

const PropertyField: React.FC<{
  property: PropertyDefinition;
  value: unknown;
  attachments: Attachment[];
  workspaceId: string;
  objectId: string;
  onSave: (value: unknown) => Promise<void>;
  onUpload: (file: File) => Promise<void>;
}> = ({ property, value, attachments, onSave, onUpload }) => {
  const [draft, setDraft] = useState(value === null || value === undefined ? '' : String(value));
  const [busy, setBusy] = useState(false);
  useEffect(() => { setDraft(value === null || value === undefined ? '' : String(value)); }, [value]);
  const commit = async (next: unknown) => { if (busy) return; setBusy(true); try { await onSave(next); } finally { setBusy(false); } };
  const options = property.config.options || [];
  let control: React.ReactNode;
  if (property.kind === 'formula' || property.kind === 'rollup') control = <span className="computed-value">{value === null || value === undefined ? '—' : String(value)}</span>;
  else if (property.kind === 'checkbox') control = <input type="checkbox" checked={value === true} onChange={(event) => void commit(event.target.checked)} />;
  else if (property.kind === 'number') control = <input type="number" value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={() => void commit(draft === '' ? null : Number(draft))} />;
  else if (property.kind === 'date') control = <input type="date" value={typeof value === 'string' ? value.slice(0, 10) : ''} onChange={(event) => void commit(event.target.value)} />;
  else if (property.kind === 'select' || property.kind === 'status') control = <select value={String(value ?? '')} onChange={(event) => void commit(event.target.value || null)}><option value="">None</option>{options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select>;
  else if (property.kind === 'multi-select') control = <select multiple value={Array.isArray(value) ? value.map(String) : []} onChange={(event) => void commit(Array.from(event.target.selectedOptions).map((option) => option.value))}>{options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select>;
  else if (property.kind === 'file') {
    const ids = Array.isArray(value) ? value.map(String) : [];
    control = <div className="file-property">{ids.map((id) => { const attachment = attachments.find((entry) => entry.id === id); return <span key={id} className="file-chip"><a href={resolveAssetUrl(`/api/v2/attachments/${id}`)} target="_blank" rel="noreferrer">{attachment?.fileName || id}</a><button onClick={() => void commit(ids.filter((entry) => entry !== id))}><X size={9} /></button></span>; })}<label className="file-upload">＋ Upload<input type="file" hidden onChange={async (event) => { const file = event.target.files?.[0]; if (!file) return; await onUpload(file); event.target.value = ''; }} /></label></div>;
  } else control = <input type={property.kind === 'url' ? 'url' : property.kind === 'email' ? 'email' : 'text'} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={() => void commit(draft)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); (event.target as HTMLInputElement).blur(); } }} />;
  return <label className="object-property" data-kind={property.kind}>
    <span className="property-label">{property.name}{property.kind === 'relation' && <Link2 size={10} />}</span>
    <span className="property-control">{control}{busy && <span className="saving-dot" aria-label="Saving" />}</span>
  </label>;
};
