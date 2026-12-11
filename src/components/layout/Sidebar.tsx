import React, { useState } from 'react';
import {
  Archive, ChevronDown, ChevronRight, Clock, FileText, FolderTree, Home, Layers, MoreHorizontal,
  PanelLeftClose, PanelLeftOpen, Pencil, Plus, RotateCcw, Search, Settings, Sparkles, Star, Trash2,
} from 'lucide-react';
import { Logo } from '../ui/Logo';
import type { ObjectEntity, ObjectTreeNode } from '../../shared/objectTypes';
import type { Workspace } from '../../shared/types';

export interface SidebarProps {
  currentWorkspace: Workspace;
  workspaces: Workspace[];
  tree: ObjectTreeNode[];
  pinned: ObjectEntity[];
  recent: ObjectEntity[];
  archived: ObjectEntity[];
  activeObjectId?: string;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  onOpenHome: () => void;
  onOpenSearch: () => void;
  onSelectObject: (id: string) => void;
  onCreate: (kind: 'page' | 'collection' | 'canvas', parentId?: string | null) => void;
  onSwitchWorkspace: (id: string) => void;
  onCreateWorkspace: () => void;
  onOpenSettings: () => void;
  onToggleAi: () => void;
  onMoveObject: (id: string, parentId: string | null) => void;
  onRenameObject: (id: string, title: string) => void;
  onToggleFavorite: (id: string) => void;
  onArchiveObject: (id: string) => void;
  onRestoreObject: (id: string) => void;
  onDeleteObject: (id: string) => void;
}

type SectionName = 'library' | 'pinned' | 'recent' | 'archive';

function TypeGlyph({ node }: { node: { isCollection: boolean; typeName: string; icon?: string | null } }) {
  if (node.icon) return <span className="type-glyph">{node.icon}</span>;
  if (node.isCollection) return <Layers size={13} className="type-glyph" />;
  return <FileText size={13} className="type-glyph" />;
}

export const Sidebar: React.FC<SidebarProps> = (props) => {
  const [sections, setSections] = useState<Record<SectionName, boolean>>({ library: true, pinned: true, recent: true, archive: false });
  const [openNodes, setOpenNodes] = useState<Set<string>>(new Set());
  const [workspaceMenu, setWorkspaceMenu] = useState(false);
  const [createMenu, setCreateMenu] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const toggle = (section: SectionName) => setSections((current) => ({ ...current, [section]: !current[section] }));

  if (props.collapsed) {
    return <aside className="sidebar collapsed" aria-label="Primary navigation">
      <button title="Expand sidebar" onClick={() => props.onCollapsedChange(false)}><PanelLeftOpen size={16} /></button>
      <button title="Home" onClick={props.onOpenHome}><Home size={16} /></button>
      <button title="Search" onClick={props.onOpenSearch}><Search size={16} /></button>
      <button title="New object" onClick={() => props.onCreate('page')}><Plus size={16} /></button>
      <button title="AI" onClick={props.onToggleAi}><Sparkles size={16} /></button>
      <button title="Settings" onClick={props.onOpenSettings} style={{ marginTop: 'auto' }}><Settings size={16} /></button>
    </aside>;
  }

  const renderNode = (node: ObjectTreeNode, depth = 0): React.ReactNode => {
    const expanded = openNodes.has(node.id);
    const hasChildren = node.children.length > 0;
    return <div key={node.id} className="library-node">
      <div
        className={`tree-row ${props.activeObjectId === node.id ? 'active' : ''}`}
        style={{ paddingLeft: 7 + depth * 13 }}
        draggable
        onDragStart={(event) => event.dataTransfer.setData('text/mindora-object', node.id)}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => { const id = event.dataTransfer.getData('text/mindora-object'); if (id && id !== node.id) props.onMoveObject(id, node.id); }}
        onClick={() => props.onSelectObject(node.id)}
      >
        <button className="tree-disclosure" aria-label={expanded ? 'Collapse' : 'Expand'} onClick={(event) => { event.stopPropagation(); const next = new Set(openNodes); if (expanded) next.delete(node.id); else next.add(node.id); setOpenNodes(next); }}>
          {hasChildren ? expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : <span />}
        </button>
        <TypeGlyph node={node} />
        <span className="tree-title">{node.title || 'Untitled'}</span>
        <span className="row-actions" onClick={(event) => event.stopPropagation()}>
          <button title="More actions" aria-label={`Actions for ${node.title}`} onClick={() => setMenuId(menuId === node.id ? null : node.id)}><MoreHorizontal size={12} /></button>
        </span>
      </div>
      {menuId === node.id && <div className="tree-menu">
        <button onClick={() => { props.onCreate('page', node.id); setMenuId(null); }}><Plus size={11} /> New child object</button>
        <button onClick={() => { const title = window.prompt('Rename object', node.title); if (title?.trim()) props.onRenameObject(node.id, title.trim()); setMenuId(null); }}><Pencil size={11} /> Rename</button>
        <button onClick={() => { props.onToggleFavorite(node.id); setMenuId(null); }}><Star size={11} /> Toggle favorite</button>
        <button onClick={() => { props.onMoveObject(node.id, null); setMenuId(null); }}><FolderTree size={11} /> Move to root</button>
        <button onClick={() => { props.onArchiveObject(node.id); setMenuId(null); }}><Archive size={11} /> Archive</button>
        <button className="danger" onClick={() => { if (window.confirm(`Delete “${node.title}”?`)) props.onDeleteObject(node.id); setMenuId(null); }}><Trash2 size={11} /> Delete</button>
      </div>}
      {expanded && node.children.map((child) => renderNode(child, depth + 1))}
    </div>;
  };

  const smartRow = (object: ObjectEntity) => <button key={object.id} className={`tree-row compact ${props.activeObjectId === object.id ? 'active' : ''}`} onClick={() => props.onSelectObject(object.id)}>
    <TypeGlyph node={{ isCollection: Boolean(object.isCollection), typeName: object.typeName || 'Page', icon: object.icon }} />
    <span className="tree-title">{object.title}</span>
    <span className="tree-type">{object.typeName}</span>
  </button>;

  return <aside className="sidebar" aria-label="Primary navigation">
    <div className="workspace-switcher">
      <button className="workspace-button" onClick={() => setWorkspaceMenu(!workspaceMenu)} aria-expanded={workspaceMenu}>
        <span className="workspace-avatar" aria-hidden="true"><Logo size={20} /></span>
        <span className="workspace-name"><strong>{props.currentWorkspace.name}</strong><small>{props.tree.length} top-level · local-first</small></span>
        <ChevronDown size={13} />
      </button>
      {workspaceMenu && <div className="workspace-menu">
        {props.workspaces.map((workspace) => <button key={workspace.id} className={workspace.id === props.currentWorkspace.id ? 'active' : ''} onClick={() => { props.onSwitchWorkspace(workspace.id); setWorkspaceMenu(false); }}><Logo size={15} />{workspace.name}</button>)}
        <hr />
        <button onClick={() => { props.onCreateWorkspace(); setWorkspaceMenu(false); }}><Plus size={13} /> New workspace</button>
      </div>}
    </div>

    <div className="sidebar-primary">
      <button className="search-field" onClick={props.onOpenSearch}><Search size={14} /><span>Search or command…</span><kbd>⌘K</kbd></button>
      <div className="create-row">
        <button className="create-button" onClick={() => setCreateMenu(!createMenu)}><Plus size={15} /> New <ChevronDown size={12} /></button>
        <button className="icon-button" title="AI assistant" onClick={props.onToggleAi}><Sparkles size={15} /></button>
        <button className="icon-button" title="Collapse sidebar" onClick={() => props.onCollapsedChange(true)}><PanelLeftClose size={15} /></button>
      </div>
      {createMenu && <div className="create-menu">
        <button onClick={() => { props.onCreate('page'); setCreateMenu(false); }}><FileText size={13} /> Page</button>
        <button onClick={() => { props.onCreate('collection'); setCreateMenu(false); }}><Layers size={13} /> Collection</button>
        <button onClick={() => { props.onCreate('canvas'); setCreateMenu(false); }}><FolderTree size={13} /> Canvas view</button>
      </div>}
      <button className={`nav-row ${props.activeObjectId ? '' : 'active'}`} onClick={props.onOpenHome}><Home size={14} /> Home</button>
    </div>

    <div className="sidebar-scroll">
      <section className="sidebar-section">
        <div className="section-heading">
          <button onClick={() => toggle('library')}>{sections.library ? <ChevronDown size={11} /> : <ChevronRight size={11} />}<span>Library</span></button>
          <button title="New object" onClick={() => props.onCreate('page')}><Plus size={12} /></button>
        </div>
        {sections.library && <div className="library-tree" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { const id = event.dataTransfer.getData('text/mindora-object'); if (id) props.onMoveObject(id, null); }}>
          {props.tree.length === 0 ? <button className="create-first-btn" onClick={() => props.onCreate('page')}><Plus size={13} /> Create your first page</button> : props.tree.map((node) => renderNode(node))}
        </div>}
      </section>

      {props.pinned.length > 0 && <section className="sidebar-section">
        <div className="section-heading"><button onClick={() => toggle('pinned')}>{sections.pinned ? <ChevronDown size={11} /> : <ChevronRight size={11} />}<Star size={11} /> Pinned</button></div>
        {sections.pinned && props.pinned.slice(0, 12).map(smartRow)}
      </section>}

      {props.recent.length > 0 && <section className="sidebar-section">
        <div className="section-heading"><button onClick={() => toggle('recent')}>{sections.recent ? <ChevronDown size={11} /> : <ChevronRight size={11} />}<Clock size={11} /> Recent</button></div>
        {sections.recent && props.recent.slice(0, 6).map(smartRow)}
      </section>}

      {props.archived.length > 0 && <section className="sidebar-section">
        <div className="section-heading"><button onClick={() => toggle('archive')}>{sections.archive ? <ChevronDown size={11} /> : <ChevronRight size={11} />}<Archive size={11} /> Archive</button><small>{props.archived.length}</small></div>
        {sections.archive && props.archived.map((object) => <div key={object.id} className="tree-row compact">
          <Archive size={11} /><span className="tree-title">{object.title}</span>
          <span className="row-actions"><button title="Restore" onClick={() => props.onRestoreObject(object.id)}><RotateCcw size={11} /></button><button title="Delete permanently" onClick={() => { if (window.confirm(`Permanently delete “${object.title}”?`)) props.onDeleteObject(object.id); }}><Trash2 size={11} /></button></span>
        </div>)}
      </section>}
    </div>

    <footer className="sidebar-footer">
      <button onClick={props.onOpenSettings}><Settings size={13} /> Settings</button>
      <span className="local-indicator">SQLite · Local</span>
    </footer>
  </aside>;
};
