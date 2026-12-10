import React, { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { TypeDefinition } from '../shared/objectTypes';
import { v2Api } from '../services/v2Api';
import { HighlightMatch } from '../components/search/HighlightMatch';

export const SearchPage: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [query, setQuery] = useState(params.get('q') || params.get('tag') || '');
  const [type, setType] = useState('');
  const [types, setTypes] = useState<TypeDefinition[]>([]);
  const [results, setResults] = useState<{ id: string; title: string; typeId: string; typeName: string; excerpt: string; score: number }[]>([]);
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    if (!workspaceId) return;
    v2Api.types.list(workspaceId).then(setTypes).catch(() => setTypes([]));
  }, [workspaceId]);

  useEffect(() => {
    let cancelled = false;
    if (!query.trim()) { setResults([]); setSearched(false); return; }
    const timer = window.setTimeout(() => {
      void v2Api.search(workspaceId, query, { typeId: type || undefined, limit: 50 }).then((data) => {
        if (!cancelled) { setResults(data.results); setSearched(true); }
      }).catch(() => { if (!cancelled) setResults([]); });
    }, 180);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, type, workspaceId]);

  return <div className="search-view object-search-page">
    <header>
      <h1>Search</h1>
      <div className="search-box large"><Search size={16} /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search objects, bodies, properties, tags…" /></div>
      <select value={type} onChange={(event) => setType(event.target.value)} aria-label="Filter by type"><option value="">All types</option>{types.map((entry) => <option key={entry.id} value={entry.id}>{entry.icon || '◇'} {entry.name}</option>)}</select>
    </header>
    {searched && results.length === 0 && <div className="empty-state"><Search size={20} /><strong>No matches</strong><p>Try an object title, a phrase from the body, a property value, or a tag.</p></div>}
    {results.map((result) => <button key={result.id} className="search-result" onClick={() => navigate(`/object/${result.id}`)}>
      <span className="result-type">{result.typeName}</span>
      <strong><HighlightMatch text={result.title} query={query} /></strong>
      <p><HighlightMatch text={result.excerpt} query={query} /></p>
    </button>)}
  </div>;
};
