import type { CanvasBoard, Database, GraphData, GraphLink, GraphNode, Page } from '../src/shared/types';
import { extractHashtags, normalizeTag } from '../src/shared/markdownLinks';
import { all, getSetting } from './db';

interface GraphInput {
  pageId?: string;
  depth?: number;
  type?: string;
  tag?: string;
  query?: string;
  pages: Page[];
  databases: Database[];
  canvases: CanvasBoard[];
}

const addNode = (nodes: Map<string, GraphNode>, node: GraphNode): void => {
  const existing = nodes.get(node.id);
  if (existing) {
    existing.degree += node.degree;
    existing.tags = [...new Set([...(existing.tags || []), ...(node.tags || [])])];
    existing.excerpt = existing.excerpt || node.excerpt;
  } else nodes.set(node.id, node);
};

const addLink = (links: Map<string, GraphLink>, link: GraphLink): void => {
  if (link.source === link.target) return;
  const key = `${link.source}->${link.target}:${link.type}:${link.label || ''}`;
  if (!links.has(key)) links.set(key, link);
};

function oneTitle(recordId: string): string {
  return all<{ title: string }>('SELECT title FROM records WHERE id=?', recordId)[0]?.title || 'Related record';
}

export function getWorkspaceGraph(workspaceId: string, input: GraphInput): GraphData {
  const pages = input.pages;
  const databases = input.databases;
  const canvases = input.canvases;
  const nodes = new Map<string, GraphNode>();
  const links = new Map<string, GraphLink>();

  for (const page of pages) {
    addNode(nodes, { id: page.id, title: page.title, type: 'page', degree: 0, tags: page.tags, excerpt: page.content.replace(/[#*`\[\]]/g, ' ').slice(0, 240) });
  }
  for (const db of databases) addNode(nodes, { id: db.id, title: db.title, type: 'database', degree: 0, excerpt: db.description || 'Structured database' });
  for (const canvas of canvases) addNode(nodes, { id: canvas.id, title: canvas.title, type: 'canvas', degree: 0, excerpt: `${canvas.nodes.length} canvas nodes` });

  for (const page of pages) if (page.parentId && nodes.has(page.parentId)) addLink(links, { source: page.parentId, target: page.id, type: 'hierarchy', label: 'contains' });

  const tagRows = all<{ id: string; page_id: string; tag_id: string; name: string }>(
    `SELECT pt.page_id, pt.tag_id id, pt.tag_id, t.name FROM page_tags pt JOIN tags t ON t.id=pt.tag_id JOIN pages p ON p.id=pt.page_id WHERE p.workspace_id=?`, workspaceId,
  );
  for (const row of tagRows) {
    const tagId = `tag:${row.tag_id}`;
    addNode(nodes, { id: tagId, title: row.name, type: 'tag', degree: 0 });
    addLink(links, { source: row.page_id, target: tagId, type: 'tag', label: 'tagged' });
  }

  for (const page of pages) {
    for (const tag of extractHashtags(page.content)) {
      const tagId = `tag-content:${normalizeTag(tag)}`;
      if ([...nodes.values()].some((n) => n.type === 'tag' && n.title.toLowerCase() === tag.toLowerCase())) continue;
      addNode(nodes, { id: tagId, title: tag, type: 'tag', degree: 0 });
      addLink(links, { source: page.id, target: tagId, type: 'tag', label: 'hashtag' });
    }
  }

  const wikiLinks = all<{ source_page_id: string; target_page_id: string; target_heading: string | null; alias: string | null }>('SELECT * FROM wikilinks WHERE target_page_id IS NOT NULL');
  for (const link of wikiLinks) {
    if (!nodes.has(link.source_page_id) || !nodes.has(link.target_page_id)) continue;
    addLink(links, { source: link.source_page_id, target: link.target_page_id, type: 'wikilink', label: link.alias || link.target_heading || undefined });
  }

  for (const db of databases) {
    const relationProps = db.properties.filter((p) => p.type === 'relation');
    for (const prop of relationProps) {
      const sources = all<{ id: string }>('SELECT id FROM records WHERE database_id=?', db.id);
      for (const source of sources) {
        const targets = all<{ target_record_id: string }>('SELECT target_record_id FROM record_relations WHERE property_id=? AND source_record_id=?', prop.id, source.id);
        for (const target of targets) {
          const sourceNodeId = `record:${source.id}`;
          const targetNodeId = `record:${target.target_record_id}`;
          if (!nodes.has(sourceNodeId)) addNode(nodes, { id: sourceNodeId, title: oneTitle(source.id), type: 'record', degree: 0 });
          if (!nodes.has(targetNodeId)) addNode(nodes, { id: targetNodeId, title: oneTitle(target.target_record_id), type: 'record', degree: 0 });
          addLink(links, { source: sourceNodeId, target: targetNodeId, type: 'relation', label: prop.name });
        }
      }
    }
  }

  const recordRows = all<{ id: string; title: string; database_id: string; page_id: string | null }>(
    `SELECT r.* FROM records r JOIN databases d ON d.id=r.database_id WHERE d.workspace_id=?`, workspaceId,
  );
  for (const record of recordRows) {
    const recordId = `record:${record.id}`;
    addNode(nodes, { id: recordId, title: record.title, type: 'record', degree: 0 });
    addLink(links, { source: record.database_id, target: recordId, type: 'database', label: 'record' });
    if (record.page_id && nodes.has(record.page_id)) addLink(links, { source: recordId, target: record.page_id, type: 'database', label: 'page' });
  }

  for (const canvas of canvases) {
    for (const node of canvas.nodes) {
      const canvasNodeId = `canvas-node:${node.id}`;
      addNode(nodes, { id: canvasNodeId, title: node.title || 'Canvas node', type: 'canvas', degree: 0, x: node.x, y: node.y, excerpt: node.content || '' });
      addLink(links, { source: canvas.id, target: canvasNodeId, type: 'canvas', label: 'contains' });
      if (node.pageId && nodes.has(node.pageId)) addLink(links, { source: canvasNodeId, target: node.pageId, type: 'canvas', label: 'references' });
      if (node.databaseId && nodes.has(node.databaseId)) addLink(links, { source: canvasNodeId, target: node.databaseId, type: 'canvas', label: 'references' });
      if (node.recordId && nodes.has(`record:${node.recordId}`)) addLink(links, { source: canvasNodeId, target: `record:${node.recordId}`, type: 'canvas', label: 'references' });
      if (node.attachmentId) {
        const attachmentId = `attachment:${node.attachmentId}`;
        addNode(nodes, { id: attachmentId, title: node.title || 'Attachment', type: 'attachment', degree: 0 });
        addLink(links, { source: canvasNodeId, target: attachmentId, type: 'attachment', label: 'embeds' });
      }
    }
    for (const edge of canvas.edges) {
      const from = `canvas-node:${edge.fromId || edge.source}`;
      const to = `canvas-node:${edge.toId || edge.target}`;
      if (nodes.has(from) && nodes.has(to)) addLink(links, { source: from, target: to, type: 'canvas', label: edge.label || undefined });
    }
  }

  for (const link of links.values()) {
    const source = nodes.get(link.source);
    const target = nodes.get(link.target);
    if (source) source.degree++;
    if (target) target.degree++;
  }

  let outputNodes = [...nodes.values()];
  let outputLinks = [...links.values()];

  if (input.pageId && nodes.has(input.pageId)) {
    const depth = Math.max(0, Math.min(5, input.depth || 1));
    const allowed = new Set([input.pageId]);
    for (let i = 0; i < depth; i++) for (const link of outputLinks) { if (allowed.has(link.source)) allowed.add(link.target); if (allowed.has(link.target)) allowed.add(link.source); }
    outputNodes = outputNodes.filter((n) => allowed.has(n.id));
    outputLinks = outputLinks.filter((l) => allowed.has(l.source) && allowed.has(l.target));
  }

  if (input.type) outputNodes = outputNodes.filter((n) => n.type === input.type);
  if (input.tag) { const tag = normalizeTag(input.tag); outputNodes = outputNodes.filter((n) => n.tags?.some((t) => normalizeTag(t)===tag) || n.title.toLowerCase()===tag); }
  if (input.query) { const query = input.query.toLowerCase(); outputNodes = outputNodes.filter((n) => n.title.toLowerCase().includes(query) || n.excerpt?.toLowerCase().includes(query)); }

  const allowedIds = new Set(outputNodes.map((n) => n.id));
  outputLinks = outputLinks.filter((l) => allowedIds.has(l.source) && allowedIds.has(l.target));
  const persisted = getSetting<Record<string, { x:number; y:number }>>('graph.positions', {});
  for (const node of outputNodes) { const pos = persisted[node.id]; if (pos) { node.x=pos.x; node.y=pos.y; } }
  return { nodes: outputNodes, links: outputLinks };
}
