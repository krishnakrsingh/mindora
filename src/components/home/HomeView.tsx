import React, { useState } from 'react';
import { ArrowRight, Clock, FileText, Layers, Plus, Search, Sparkles, Star } from 'lucide-react';
import { Logo } from '../ui/Logo';
import type { ObjectEntity, TypeDefinition } from '../../shared/objectTypes';
import type { Workspace } from '../../shared/types';

export interface HomeViewProps {
  workspace: Workspace;
  recent: ObjectEntity[];
  pinned: ObjectEntity[];
  counts: Record<string, number>;
  types: TypeDefinition[];
  onOpenObject: (id: string) => void;
  onCapture: (text: string, typeId?: string) => Promise<void>;
  onAskAI: (prompt: string) => void;
  onOpenSearch: () => void;
  onCreateCollection: () => void;
}

function relativeTime(timestamp: number): string {
  const seconds = Math.max(1, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 14) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

export const HomeView: React.FC<HomeViewProps> = (props) => {
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<'note' | 'ask'>('note');
  const [typeId, setTypeId] = useState('');
  const [busy, setBusy] = useState(false);
  const pageType = props.types.find((type) => type.name === 'Page') || props.types[0];
  const selectedType = props.types.find((type) => type.id === typeId) || pageType;

  const submit = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    if (mode === 'ask') { props.onAskAI(text); setDraft(''); return; }
    setBusy(true);
    try { await props.onCapture(text, selectedType?.id); setDraft(''); } finally { setBusy(false); }
  };

  return <div className="home-view v2-home">
    <section className="home-hero">
      <div className="eyebrow brand-eyebrow"><Logo size={17} /> {props.workspace.name}</div>
      <h1>What do you want to think through?</h1>
      <p>One object. Many lenses. Write it first; structure it when it helps.</p>
      <div className="capture-box">
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submit(); } }}
          placeholder={mode === 'ask' ? 'Ask AI about your workspace…' : 'Write a note, paste a link, or start a project…'}
          rows={3}
          aria-label="Quick capture"
        />
        <footer>
          <span className="ds-segment" role="group" aria-label="Capture mode">
            <button className={mode === 'note' ? 'active' : ''} onClick={() => setMode('note')}><FileText size={12} /> Note</button>
            <button className={mode === 'ask' ? 'active' : ''} onClick={() => setMode('ask')}><Sparkles size={12} /> Ask AI</button>
          </span>
          {mode === 'note' && <select className="ds-select" aria-label="Object type" value={selectedType?.id || ''} onChange={(event) => setTypeId(event.target.value)}>{props.types.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}</select>}
          <span className="spacer" />
          <span className="capture-hint">Enter to save · Shift+Enter for a new line</span>
          <button className="primary capture-submit" disabled={!draft.trim() || busy} onClick={() => void submit()}>{busy ? 'Saving…' : mode === 'ask' ? 'Ask' : 'Capture'}</button>
        </footer>
      </div>
      <div className="home-quick-actions">
        <button onClick={props.onOpenSearch}><Search size={13} /> Search workspace</button>
        <button onClick={props.onCreateCollection}><Layers size={13} /> New collection</button>
        <span className="home-counts">{props.counts.objects || 0} objects · {props.counts.collections || 0} collections · {props.counts.views || 0} views</span>
      </div>
    </section>

    <section className="home-section">
      <header><h2><Clock size={14} /> Continue</h2><span>Most recent objects</span></header>
      {props.recent.length === 0 ? <div className="empty-state"><FileText size={22} /><strong>No objects yet</strong><p>Capture a thought above. It becomes a Page object you can later structure, link, or show in a collection.</p></div>
        : <div className="resume-list">{props.recent.slice(0, 7).map((object) => <button key={object.id} className="resume-item" onClick={() => props.onOpenObject(object.id)}>
          <span className="resume-icon">{object.icon || (object.isCollection ? '▤' : '📄')}</span>
          <span className="resume-copy"><strong>{object.title}</strong><small>{object.typeName} · {relativeTime(object.updatedAt)}{object.bodyMd ? ` · ${object.bodyMd.replace(/[#*_`\n]/g, ' ').slice(0, 80)}` : ''}</small></span>
          <span className="resume-type">{object.typeName}</span>
          <ArrowRight size={13} />
        </button>)}</div>}
    </section>

    {props.pinned.length > 0 && <section className="home-section">
      <header><h2><Star size={14} /> Pinned</h2><span>Objects and views you keep close</span></header>
      <div className="resume-list">{props.pinned.slice(0, 6).map((object) => <button key={object.id} className="resume-item" onClick={() => props.onOpenObject(object.id)}>
        <span className="resume-icon">{object.icon || '★'}</span>
        <span className="resume-copy"><strong>{object.title}</strong><small>{object.typeName}</small></span>
        <ArrowRight size={13} />
      </button>)}</div>
    </section>}

    {props.recent.length > 0 && <section className="home-section">
      <header><h2>Recent activity</h2><span>Last objects touched</span></header>
      <div className="activity">
        {props.recent.slice(0, 8).map((object) => <button key={object.id} className="activity-row" onClick={() => props.onOpenObject(object.id)}>
          <time>{relativeTime(object.updatedAt)}</time>
          <span>{object.icon || '◇'} {object.title}</span>
          <span className="activity-type">{object.typeName}</span>
        </button>)}
      </div>
    </section>}

    <section className="home-section home-start">
      <header><h2><Plus size={14} /> Start something</h2></header>
      <div className="start-grid">
        <button onClick={() => props.onCapture('Untitled', pageType?.id)}><FileText size={16} /><strong>Page</strong><span>Write first; structure later.</span></button>
        <button onClick={props.onCreateCollection}><Layers size={16} /><strong>Collection</strong><span>Group views over a type.</span></button>
        <button onClick={() => props.onAskAI('What should I work on next?')}><Sparkles size={16} /><strong>Ask AI</strong><span>Use current workspace context.</span></button>
      </div>
    </section>
  </div>;
};
