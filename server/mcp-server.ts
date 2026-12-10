#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { z } from 'zod';
import { initSchema } from './db';
import { migrateToObjectModel } from './migrateV2';
import { getActiveWorkspaceId, getWorkspace, NotFoundError, ValidationError } from './services';
import {
  backlinksForObject, buildObjectGraph, createObject, deleteObject, getObject, getObjectTree, linksForObject, objectExists,
  listObjects, listWorkspaceTags, resolveObjectReference, searchObjects, setRelation, updateObject,
} from './objectCore';
import { getCollection, getView, listCollections, listTypes, listViewEdges, listViewItems, queryView } from './viewService';

initSchema();
migrateToObjectModel();

function scopeWorkspaceId(requested?: string): string {
  const scope = process.env.MINDORA_WORKSPACE_ID || getActiveWorkspaceId();
  if (requested && requested !== scope) throw new ValidationError('workspaceId is outside this MCP server scope');
  getWorkspace(scope);
  return scope;
}
function objectInScope(idOrTitle: string, workspaceId: string): ReturnType<typeof getObject> {
  let object;
  try { object = getObject(idOrTitle); } catch { object = resolveObjectReference(workspaceId, idOrTitle); }
  if (!object) throw new NotFoundError(`Object not found matching "${idOrTitle}"`);
  if (object.workspaceId !== workspaceId) throw new ValidationError('Object belongs to another workspace');
  return object;
}
function collectionInScope(id: string, workspaceId: string) {
  const collection = getCollection(id);
  if (collection.object.workspaceId !== workspaceId) throw new ValidationError('Collection belongs to another workspace');
  return collection;
}
function viewInScope(id: string, workspaceId: string) {
  const view = getView(id);
  if (view.workspaceId !== workspaceId) throw new ValidationError('View belongs to another workspace');
  return view;
}
function result(value: unknown) { return { content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] }; }
function errorResult(error: unknown) { return { content: [{ type: 'text' as const, text: error instanceof Error ? error.message : 'MCP tool failed' }], isError: true }; }
async function safe(fn: () => unknown | Promise<unknown>) { try { return result(await fn()); } catch (error) { return errorResult(error); } }
const workspaceScope = { workspaceId: z.string().min(1).optional() };

export function createMCPServer(): McpServer {
  const server = new McpServer({ name: 'mindora-mcp-server', version: '3.0.0' });

  const searchPayload = (args: { workspaceId?: string; query: string; typeId?: string; tag?: string; limit?: number }) => {
    const workspaceId = scopeWorkspaceId(args.workspaceId);
    const results = searchObjects(workspaceId, args.query, { typeId: args.typeId, tag: args.tag, limit: args.limit || 20 });
    return { results, citations: results.map((result) => ({ id: result.id, objectId: result.id, title: result.title, typeName: result.typeName, excerpt: result.excerpt, score: result.score })) };
  };
  server.registerTool('mindora_search_notes', { description: 'Search Mindora objects by title, body, property digest, or tag. "Notes" is a compatibility name for objects. Returns canonical citations.', inputSchema: { query: z.string().min(1).max(10_000), typeId: z.string().optional(), tag: z.string().optional(), limit: z.number().int().min(1).max(100).optional(), ...workspaceScope } }, async (args) => safe(() => searchPayload(args)));
  server.registerTool('mindora_search_objects', { description: 'Search objects by title, body, property digest, or tag. Returns canonical citations.', inputSchema: { query: z.string().min(1).max(10_000), typeId: z.string().optional(), tag: z.string().optional(), limit: z.number().int().min(1).max(100).optional(), ...workspaceScope } }, async (args) => safe(() => searchPayload(args)));

  server.registerTool('mindora_read_note', { description: 'Read one object by title or ID, including type, body, tags, properties, links, and backlinks.', inputSchema: { titleOrId: z.string().min(1).max(1000), ...workspaceScope } }, async (args) => safe(() => {
    const workspaceId = scopeWorkspaceId(args.workspaceId);
    const object = objectInScope(args.titleOrId, workspaceId);
    return { ...object, links: linksForObject(object.id), backlinks: backlinksForObject(object.id) };
  }));
  server.registerTool('mindora_create_note', { description: 'Create a Markdown object. Optional id makes creation idempotent.', inputSchema: { title: z.string().min(1).max(1000), content: z.string().max(2_000_000).optional(), typeId: z.string().optional(), parentId: z.string().nullable().optional(), tags: z.array(z.string().max(100)).max(500).optional(), properties: z.record(z.string(), z.unknown()).optional(), icon: z.string().max(32).optional(), id: z.string().max(300).optional(), ...workspaceScope } }, async (args) => safe(() => {
    const workspaceId = scopeWorkspaceId(args.workspaceId);
    if (args.id) { try { const existing = getObject(args.id); if (existing.workspaceId !== workspaceId) throw new ValidationError('ID belongs to another workspace'); return existing; } catch { /* create */ } }
    if (args.parentId) objectInScope(args.parentId, workspaceId);
    return createObject({ workspaceId, typeId: args.typeId, title: args.title, bodyMd: args.content || '', parentId: args.parentId || null, tags: args.tags || [], properties: args.properties || {}, icon: args.icon, id: args.id });
  }));
  server.registerTool('mindora_update_note', { description: 'Partial object update. Omitted fields remain unchanged.', inputSchema: { id: z.string().min(1), title: z.string().min(1).max(1000).optional(), content: z.string().max(2_000_000).optional(), tags: z.array(z.string().max(100)).max(500).optional(), properties: z.record(z.string(), z.unknown()).optional(), icon: z.string().max(32).nullable().optional(), parentId: z.string().nullable().optional(), isFavorite: z.boolean().optional(), expectedRevision: z.number().int().positive().optional(), ...workspaceScope } }, async (args) => safe(() => {
    const workspaceId = scopeWorkspaceId(args.workspaceId);
    objectInScope(args.id, workspaceId);
    if (args.parentId) objectInScope(args.parentId, workspaceId);
    return updateObject(args.id, { title: args.title, bodyMd: args.content, tags: args.tags, properties: args.properties, icon: args.icon, parentId: args.parentId, isFavorite: args.isFavorite }, args.expectedRevision);
  }));
  server.registerTool('mindora_list_pages', { description: 'List objects with optional type, parent, query, archive, and pagination.', inputSchema: { typeId: z.string().optional(), parentId: z.string().nullable().optional(), query: z.string().max(1000).optional(), includeArchived: z.boolean().optional(), limit: z.number().int().min(1).max(500).optional(), offset: z.number().int().min(0).optional(), ...workspaceScope } }, async (args) => safe(() => {
    const workspaceId = scopeWorkspaceId(args.workspaceId);
    return listObjects(workspaceId, { typeId: args.typeId, parentId: args.parentId, query: args.query, includeArchived: args.includeArchived, limit: args.limit, offset: args.offset });
  }));
  server.registerTool('mindora_delete_note', { description: 'Delete an object after explicit confirmation. Views and member objects are handled by the service rules.', inputSchema: { id: z.string().min(1), confirm: z.literal(true), ...workspaceScope } }, async (args) => safe(() => {
    const workspaceId = scopeWorkspaceId(args.workspaceId); objectInScope(args.id, workspaceId); deleteObject(args.id); return { ok: true, id: args.id };
  }));
  server.registerTool('mindora_get_backlinks', { description: 'Incoming links with aliases, headings, excerpts, and source positions.', inputSchema: { pageId: z.string().min(1), ...workspaceScope } }, async (args) => safe(() => {
    const workspaceId = scopeWorkspaceId(args.workspaceId); objectInScope(args.pageId, workspaceId); return backlinksForObject(args.pageId);
  }));
  server.registerTool('mindora_search_tags', { description: 'List canonical tags with object counts.', inputSchema: { query: z.string().max(1000).optional(), ...workspaceScope } }, async (args) => safe(() => {
    const workspaceId = scopeWorkspaceId(args.workspaceId); const query = (args.query || '').toLowerCase(); return listWorkspaceTags(workspaceId).filter((tag) => !query || tag.name.toLowerCase().includes(query) || tag.normalized.includes(query));
  }));
  server.registerTool('mindora_get_graph', { description: 'Get the object-relationship graph including links, hierarchy, and tags.', inputSchema: { pageId: z.string().optional(), depth: z.number().int().min(0).max(5).optional(), query: z.string().max(1000).optional(), typeId: z.string().optional(), tag: z.string().optional(), ...workspaceScope } }, async (args) => safe(() => { const workspaceId = scopeWorkspaceId(args.workspaceId); if (args.pageId) objectInScope(args.pageId, workspaceId); return buildObjectGraph(workspaceId, { focusId: args.pageId, depth: args.depth ?? 0, query: args.query, typeId: args.typeId, tag: args.tag }); }));
  server.registerTool('mindora_get_workspace_structure', { description: 'Return workspace objects, hierarchy, types, collections, and views.', inputSchema: workspaceScope }, async (args) => safe(() => { const workspaceId = scopeWorkspaceId(args.workspaceId); return { workspace: getWorkspace(workspaceId), tree: getObjectTree(workspaceId), types: listTypes(workspaceId), collections: listCollections(workspaceId) }; }));

  server.registerTool('mindora_query_database', { description: 'Query objects of a collection subject type with keyword filtering.', inputSchema: { databaseId: z.string().min(1), filter: z.string().max(10_000).optional(), limit: z.number().int().min(1).max(500).optional(), offset: z.number().int().min(0).optional(), ...workspaceScope } }, async (args) => safe(() => {
    const workspaceId = scopeWorkspaceId(args.workspaceId);
    const collection = collectionInScope(args.databaseId, workspaceId);
    const subjectTypeId = collection.subjectTypeId;
    let objects = listObjects(workspaceId, { typeId: subjectTypeId || undefined, includeArchived: true, limit: 500, offset: args.offset || 0 });
    const filter = (args.filter || '').toLowerCase();
    if (filter) objects = objects.filter((object) => object.title.toLowerCase().includes(filter) || object.bodyMd.toLowerCase().includes(filter) || Object.values(object.properties || {}).some((value) => String(value).toLowerCase().includes(filter)));
    return { collection: collection.object, records: objects.slice(0, args.limit || 100), total: objects.length };
  }));
  server.registerTool('mindora_create_database_record', { description: 'Create an object in a collection subject type with validated properties.', inputSchema: { databaseId: z.string().min(1), title: z.string().min(1).max(1000).optional(), properties: z.record(z.string(), z.unknown()).optional(), parentId: z.string().nullable().optional(), id: z.string().max(300).optional(), ...workspaceScope } }, async (args) => safe(() => {
    const workspaceId = scopeWorkspaceId(args.workspaceId); const collection = collectionInScope(args.databaseId, workspaceId); if (!collection.subjectTypeId) throw new ValidationError('Collection has no subject type');
    if (args.id && objectExists(args.id)) { const existing = getObject(args.id); if (existing.workspaceId !== workspaceId) throw new ValidationError('ID belongs to another workspace'); return existing; }
    return createObject({ workspaceId, typeId: collection.subjectTypeId, title: args.title || 'New Item', parentId: args.parentId || null, properties: args.properties || {}, id: args.id });
  }));
  server.registerTool('mindora_update_database_record', { description: 'Partially update an object title or typed properties.', inputSchema: { id: z.string().min(1), title: z.string().min(1).max(1000).optional(), properties: z.record(z.string(), z.unknown()).optional(), expectedRevision: z.number().int().positive().optional(), ...workspaceScope } }, async (args) => safe(() => { const workspaceId = scopeWorkspaceId(args.workspaceId); objectInScope(args.id, workspaceId); return updateObject(args.id, { title: args.title, properties: args.properties }, args.expectedRevision); }));
  server.registerTool('mindora_create_record', { description: 'Alias for mindora_create_database_record.', inputSchema: { databaseId: z.string(), title: z.string().optional(), properties: z.record(z.string(), z.unknown()).optional(), ...workspaceScope } }, async (args) => safe(() => { const workspaceId = scopeWorkspaceId(args.workspaceId); const collection = collectionInScope(args.databaseId, workspaceId); if (!collection.subjectTypeId) throw new ValidationError('Collection has no subject type'); return createObject({ workspaceId, typeId: collection.subjectTypeId, title: args.title || 'New Item', properties: args.properties || {} }); }));
  server.registerTool('mindora_update_record', { description: 'Alias for mindora_update_database_record.', inputSchema: { id: z.string(), title: z.string().optional(), properties: z.record(z.string(), z.unknown()).optional(), ...workspaceScope } }, async (args) => safe(() => { const workspaceId = scopeWorkspaceId(args.workspaceId); objectInScope(args.id, workspaceId); return updateObject(args.id, { title: args.title, properties: args.properties }); }));

  server.registerTool('mindora_link_objects', { description: 'Set the targets of a relation property on an object.', inputSchema: { objectId: z.string().min(1), propertyId: z.string().min(1), targetIds: z.array(z.string().min(1)).max(1000), ...workspaceScope } }, async (args) => safe(() => { const workspaceId = scopeWorkspaceId(args.workspaceId); objectInScope(args.objectId, workspaceId); for (const target of args.targetIds) objectInScope(target, workspaceId); setRelation(args.objectId, args.propertyId, args.targetIds); return getObject(args.objectId); }));
  server.registerTool('mindora_get_view', { description: 'Get a view definition, its query results, and optional canvas items.', inputSchema: { viewId: z.string().min(1), limit: z.number().int().min(1).max(500).optional(), ...workspaceScope } }, async (args) => safe(() => { const workspaceId = scopeWorkspaceId(args.workspaceId); const view = viewInScope(args.viewId, workspaceId); if (view.kind === 'canvas') return { view, items: listViewItems(view.id), edges: listViewEdges(view.id) }; return queryView(view.id, { limit: args.limit || 100 }); }));
  server.registerTool('mindora_canvas_items', { description: 'List canvas view items and visual annotation edges.', inputSchema: { viewId: z.string().min(1), ...workspaceScope } }, async (args) => safe(() => { const workspaceId = scopeWorkspaceId(args.workspaceId); viewInScope(args.viewId, workspaceId); return { items: listViewItems(args.viewId), edges: listViewEdges(args.viewId) }; }));

  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createMCPServer();
  const transport = new StdioServerTransport();
  try { await server.connect(transport); } catch (error) { console.error('MCP server failed:', error instanceof Error ? error.message : 'Unknown error'); process.exitCode = 1; }
}


