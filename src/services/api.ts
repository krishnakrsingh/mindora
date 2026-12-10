import type {
  AIConversation, AIMessage, BaseView, BaseViewType, CanvasBoard, CanvasEdge, CanvasNode,
  Database, DatabaseProperty, DatabaseRecord, FilterCondition, Page, Revision, SortCondition, Workspace,
} from '../shared/types';
import type { ObjectEntity, PropertyDefinition, ViewDefinition, ViewEdge, ViewItem } from '../shared/objectTypes';
import type { CollectionResponse } from './v2Api';
import { ApiError, request } from './http';
import { v2Api } from './v2Api';

export { ApiError, request };
function json(method: string, body?: unknown): RequestInit { return { method, body: body === undefined ? undefined : JSON.stringify(body) }; }
const RENDERABLE_VIEWS = new Set(['table', 'board', 'list', 'gallery', 'calendar', 'timeline']);
const activeViewKey = (collectionId: string): string => `mindora-active-view:${collectionId}`;

function pageFromObject(object: ObjectEntity): Page {
  return {
    id: object.id, workspaceId: object.workspaceId, title: object.title, content: object.bodyMd, icon: object.icon,
    coverImage: null, parentId: object.parentId, tags: object.tags || [], isFavorite: Boolean(object.isFavorite),
    archivedAt: object.archivedAt, createdAt: object.createdAt, updatedAt: object.updatedAt, revision: object.revision,
  };
}
function recordFromObject(object: ObjectEntity, databaseId = object.typeId): DatabaseRecord {
  return { id: object.id, databaseId, title: object.title, properties: object.properties || {}, pageId: object.id, createdAt: object.createdAt, updatedAt: object.updatedAt, revision: object.revision };
}
function propertyToLegacy(property: PropertyDefinition): DatabaseProperty {
  return {
    id: property.id, name: property.name, type: property.kind as DatabaseProperty['type'],
    config: property.config as unknown as DatabaseProperty['config'],
    formulaExpression: typeof property.config.expression === 'string' ? property.config.expression : undefined,
    rollupConfig: property.config.rollupConfig as DatabaseProperty['rollupConfig'],
    targetDatabaseId: typeof property.config.targetTypeId === 'string' ? property.config.targetTypeId : undefined,
  };
}
function viewToLegacy(view: ViewDefinition): BaseView {
  const config = view.config || {};
  return {
    id: view.id, name: view.name, type: view.kind as BaseViewType,
    config: { ...config, filters: view.query.filters as FilterCondition[] | undefined, sorts: view.query.sorts as SortCondition[] | undefined, groupByProperty: (view.query.groupBy || config.groupBy) as string | undefined, pageSize: config.pageSize as number | undefined },
    groupByProperty: view.query.groupBy || (config.groupBy as string | undefined),
  };
}
function typeToKind(type: string): string {
  if (type === 'title') return 'text';
  return type;
}
async function fetchAllObjects(workspaceId: string, typeId?: string, limit = 5000): Promise<ObjectEntity[]> {
  const output: ObjectEntity[] = [];
  let offset = 0;
  while (output.length < limit) {
    const batch = await v2Api.objects.list(workspaceId, { typeId, includeArchived: false, limit: 500, offset });
    output.push(...batch);
    if (batch.length < 500) break;
    offset += 500;
  }
  return output.slice(0, limit);
}
async function databaseFromCollection(collection: CollectionResponse): Promise<Database & { records: DatabaseRecord[] }> {
  const object = collection.object;
  const titleProperty: DatabaseProperty = { id: 'title', name: 'Name', type: 'title' };
  const properties: DatabaseProperty[] = [titleProperty, ...(collection.subjectType?.properties || []).map(propertyToLegacy)];
  const renderableViews = collection.views.filter((view) => RENDERABLE_VIEWS.has(view.kind));
  const storedActive = localStorage.getItem(activeViewKey(object.id));
  const activeViewId = renderableViews.some((view) => view.id === storedActive) ? storedActive! : renderableViews[0]?.id || '';
  const objects = await fetchAllObjects(object.workspaceId, collection.subjectTypeId || undefined);
  return {
    id: object.id, workspaceId: object.workspaceId, title: object.title, description: object.bodyMd, icon: object.icon,
    properties, views: renderableViews.map(viewToLegacy), activeViewId,
    createdAt: object.createdAt, updatedAt: object.updatedAt, revision: object.revision,
    records: objects.map((entry) => recordFromObject(entry, object.id)),
  };
}
function pseudoDatabaseFromType(type: { id: string; workspaceId: string; name: string; icon?: string | null; properties?: PropertyDefinition[]; createdAt: number; updatedAt: number }): Database & { records: DatabaseRecord[] } {
  return {
    id: type.id, workspaceId: type.workspaceId, title: type.name, description: '', icon: type.icon,
    properties: [{ id: 'title', name: 'Name', type: 'title' }, ...(type.properties || []).map(propertyToLegacy)],
    views: [], activeViewId: '', createdAt: type.createdAt, updatedAt: type.updatedAt, revision: 1, records: [],
  };
}
function canvasFromView(view: ViewDefinition, items: ViewItem[], edges: ViewEdge[], objects: ObjectEntity[] = []): CanvasBoard {
  const objectMap = new Map(objects.map((object) => [object.id, object]));
  const nodes: CanvasNode[] = items.map((item) => {
    const style = item.style || {};
    if (item.kind === 'object') {
      const object = item.objectId ? objectMap.get(item.objectId) : undefined;
      const isCollection = Boolean(object?.isCollection);
      return {
        id: item.id, boardId: view.id, type: isCollection ? 'database' : 'page', title: item.title || object?.title || 'Object',
        content: item.content || object?.bodyMd?.slice(0, 400) || '', pageId: item.objectId ?? null,
        databaseId: isCollection ? item.objectId ?? null : null, recordId: !isCollection ? item.objectId ?? null : null,
        attachmentId: null, x: item.x || 0, y: item.y || 0, width: item.width || 240, height: item.height || 120,
        color: typeof style.color === 'string' ? style.color : null, style,
      };
    }
    if (item.kind === 'attachment') {
      return { id: item.id, boardId: view.id, type: 'image', title: item.title || 'Attachment', content: '', attachmentId: item.attachmentId ?? null, x: item.x || 0, y: item.y || 0, width: item.width || 260, height: item.height || 180, color: typeof style.color === 'string' ? style.color : null, style };
    }
    const isFrame = item.kind === 'frame';
    return { id: item.id, boardId: view.id, type: isFrame ? 'group' : (style.mindoraType === 'sticky' ? 'sticky' : 'card'), title: item.title || (isFrame ? 'Frame' : 'Note'), content: item.content || '', x: item.x || 0, y: item.y || 0, width: item.width || 240, height: item.height || 120, color: typeof style.color === 'string' ? style.color : null, style };
  });
  const canvasEdges: CanvasEdge[] = edges.map((edge) => ({ id: edge.id, boardId: view.id, fromId: edge.fromItemId, toId: edge.toItemId, source: edge.fromItemId, target: edge.toItemId, label: edge.label || null, type: typeof edge.style.type === 'string' ? edge.style.type : 'bezier', style: edge.style }));
  return { id: view.id, workspaceId: view.workspaceId, title: view.name, nodes, edges: canvasEdges, viewport: (view.config.viewport as { x: number; y: number; zoom: number } | undefined) || { x: 0, y: 0, zoom: 1 }, createdAt: view.createdAt, updatedAt: view.updatedAt, revision: view.revision };
}

export const api = {
  // Workspaces (the workspace table is shared by both models)
  listWorkspaces: () => request<{ workspaces: Workspace[]; activeWorkspaceId: string }>('/workspaces'),
  createWorkspace: (input: { name: string; description?: string; icon?: string }) => request<Workspace>('/workspaces', json('POST', input)),
  updateWorkspace: (id: string, patch: Partial<Workspace>) => request<Workspace>(`/workspaces/${id}`, json('PATCH', patch)),
  deleteWorkspace: (id: string) => request<{ ok: boolean }>(`/workspaces/${id}`, { method: 'DELETE' }),
  switchWorkspace: (id: string) => request(`/workspaces/${id}/switch`, { method: 'POST' }),
  async bootstrap(workspaceId?: string) {
    const data = await v2Api.bootstrap(workspaceId);
    const objects = [...data.recent, ...data.pinned, ...data.archived].filter((object, index, list) => list.findIndex((entry) => entry.id === object.id) === index);
    return {
      workspace: data.workspace, workspaces: data.workspaces, activeWorkspaceId: data.activeWorkspaceId,
      pages: objects.map(pageFromObject),
      databases: data.collections.map((collection) => ({ id: collection.id, workspaceId: data.workspace.id, title: collection.title, icon: collection.icon, properties: [], views: [], activeViewId: '', createdAt: collection.updatedAt, updatedAt: collection.updatedAt, revision: 1 })),
      canvases: [] as CanvasBoard[],
      tags: data.tags.map((tag) => ({ name: tag.name })),
      conversations: await api.listConversations(data.workspace.id).catch(() => []),
      recent: data.recent.map(pageFromObject), favorites: data.pinned.map(pageFromObject),
      attachments: await v2Api.attachments.list(data.workspace.id).catch(() => []),
    };
  },

  // Pages are object detail adapters
  async listPages(workspaceId: string, includeArchived = false) { return (await v2Api.objects.list(workspaceId, { includeArchived, limit: 500 })).map(pageFromObject); },
  async getPage(id: string) { return pageFromObject(await v2Api.objects.get(id)); },
  async createPage(input: Partial<Page> & { workspaceId: string }) {
    return pageFromObject(await v2Api.objects.create({ workspaceId: input.workspaceId, title: input.title, bodyMd: input.content, icon: input.icon, parentId: input.parentId, tags: input.tags, isFavorite: input.isFavorite }));
  },
  async updatePage(id: string, patch: Partial<Page>, expectedRevision?: number) {
    const objectPatch: Record<string, unknown> = {};
    if (patch.title !== undefined) objectPatch.title = patch.title;
    if (patch.content !== undefined) objectPatch.bodyMd = patch.content;
    if (patch.icon !== undefined) objectPatch.icon = patch.icon;
    if (patch.parentId !== undefined) objectPatch.parentId = patch.parentId;
    if (patch.tags !== undefined) objectPatch.tags = patch.tags;
    if (patch.isFavorite !== undefined) objectPatch.isFavorite = patch.isFavorite;
    if (patch.archivedAt !== undefined) objectPatch.archivedAt = patch.archivedAt;
    return pageFromObject(await v2Api.objects.update(id, objectPatch, expectedRevision));
  },
  deletePage: (id: string) => v2Api.objects.delete(id),
  async duplicatePage(id: string) { return pageFromObject(await v2Api.objects.duplicate(id)); },
  async archivePage(id: string, archived = true) { return pageFromObject(await v2Api.objects.archive(id, archived)); },
  async setFavorite(id: string, value: boolean) { return pageFromObject(await v2Api.objects.favorite(id, value)); },
  async movePage(id: string, parentId: string | null) { return pageFromObject(await v2Api.objects.move(id, parentId)); },
  getBacklinks: (id: string) => v2Api.objects.backlinks(id),
  async listRevisions(id: string): Promise<Revision[]> {
    return (await v2Api.objects.revisions(id)).map((revision) => { const snapshot = revision.snapshot as { object?: { title?: string; bodyMd?: string } }; return { id: revision.id, pageId: id, revisionNumber: revision.revisionNumber, title: snapshot.object?.title || '', content: snapshot.object?.bodyMd || '', createdAt: revision.createdAt, label: revision.label }; });
  },
  async restoreRevision(id: string, revisionId: string) { return pageFromObject(await v2Api.objects.restoreRevision(id, revisionId)); },

  // Tags (legacy tag table is shared)
  async listTags(workspaceId: string) { return (await v2Api.tags(workspaceId)).map((tag) => ({ ...tag, pageCount: tag.objectCount })); },
  renameTag: (workspaceId: string, oldName: string, newName: string) => request<{ ok: boolean }>('/tags/rename', json('POST', { workspaceId, oldName, newName })),
  deleteTag: (workspaceId: string, name: string) => request<{ ok: boolean }>(`/tags/${encodeURIComponent(name)}?workspaceId=${encodeURIComponent(workspaceId)}`, { method: 'DELETE' }),

  // Collections are objects; the view components receive an adapted shape
  async listDatabases(workspaceId: string): Promise<Database[]> {
    return (await v2Api.collections.list(workspaceId)).map((collection) => ({ id: collection.id, workspaceId, title: collection.title, icon: collection.icon, properties: [], views: [], activeViewId: '', createdAt: collection.updatedAt, updatedAt: collection.updatedAt, revision: 1 }));
  },
  async getDatabase(id: string) {
    try { return await databaseFromCollection(await v2Api.collections.get(id)); }
    catch (error) { if (error instanceof ApiError && error.status === 404) return pseudoDatabaseFromType(await v2Api.types.get(id)); throw error; }
  },
  async createDatabase(workspaceId: string, title = 'New Collection') { return databaseFromCollection(await v2Api.collections.create({ workspaceId, title })); },
  async updateDatabase(id: string, patch: Partial<Database>) {
    const collection = await v2Api.collections.get(id);
    const objectPatch: Record<string, unknown> = {};
    if (patch.title !== undefined) objectPatch.title = patch.title;
    if (patch.description !== undefined) objectPatch.description = patch.description;
    if (patch.icon !== undefined) objectPatch.icon = patch.icon;
    if (patch.activeViewId) localStorage.setItem(activeViewKey(id), patch.activeViewId);
    if (Object.keys(objectPatch).length) await v2Api.collections.update(id, objectPatch);
    return databaseFromCollection(collection);
  },
  deleteDatabase: (id: string) => v2Api.collections.delete(id),
  async createRecord(databaseId: string, title = 'New Item', properties: Record<string, unknown> = {}) {
    const collection = await v2Api.collections.get(databaseId);
    if (!collection.subjectTypeId) throw new ApiError('Collection has no subject type', 422, 'ValidationError');
    return recordFromObject(await v2Api.objects.create({ workspaceId: collection.object.workspaceId, typeId: collection.subjectTypeId, title, properties }), databaseId);
  },
  async updateRecord(id: string, patch: { title?: string; properties?: Record<string, unknown>; pageId?: string | null; expectedRevision?: number }) {
    return recordFromObject(await v2Api.objects.update(id, { title: patch.title, properties: patch.properties }, patch.expectedRevision));
  },
  async updateCell(id: string, propertyId: string, value: unknown, expectedRevision?: number) {
    return recordFromObject(await v2Api.objects.update(id, { properties: { [propertyId]: value } }, expectedRevision));
  },
  deleteRecord: (id: string) => v2Api.objects.delete(id),
  async duplicateRecord(id: string) { return recordFromObject(await v2Api.objects.duplicate(id)); },
  async getRecord(id: string) { return recordFromObject(await v2Api.objects.get(id)); },
  async createProperty(databaseId: string, input: { name: string; type: string; config?: Record<string, unknown> }) {
    const collection = await v2Api.collections.get(databaseId);
    if (!collection.subjectTypeId) throw new ApiError('Collection has no subject type', 422, 'ValidationError');
    const config: Record<string, unknown> = { ...(input.config || {}) };
    if (typeof config.targetDatabaseId === 'string' && config.targetDatabaseId) {
      try { const target = await v2Api.collections.get(config.targetDatabaseId); if (target.subjectTypeId) config.targetTypeId = target.subjectTypeId; } catch { config.targetTypeId = config.targetDatabaseId; }
      delete config.targetDatabaseId;
    }
    if (typeof config.formulaExpression === 'string') { config.expression = config.formulaExpression; delete config.formulaExpression; }
    return propertyToLegacy(await v2Api.types.createProperty(collection.subjectTypeId, { name: input.name, kind: typeToKind(input.type), config }));
  },
  async updateProperty(id: string, patch: Record<string, unknown>) {
    const mapped = { ...patch };
    if (typeof patch.type === 'string') { mapped.kind = typeToKind(patch.type); delete mapped.type; }
    return propertyToLegacy(await v2Api.types.updateProperty(id, mapped));
  },
  deleteProperty: (id: string) => v2Api.types.deleteProperty(id),
  async createView(databaseId: string, input: { name: string; type: string; config?: Record<string, unknown> }) {
    const config = input.config || {};
    const query = { filters: config.filters as FilterCondition[] | undefined, sorts: config.sorts as SortCondition[] | undefined, groupBy: config.groupByProperty as string | undefined };
    return viewToLegacy(await v2Api.collections.createView(databaseId, { name: input.name, kind: input.type, query, config }));
  },
  async updateView(id: string, patch: Partial<BaseView>) {
    const mapped: Record<string, unknown> = {};
    if (patch.name !== undefined) mapped.name = patch.name;
    if (patch.type !== undefined) mapped.kind = patch.type;
    if (patch.config !== undefined) mapped.config = patch.config;
    if (patch.groupByProperty !== undefined) mapped.query = { groupBy: patch.groupByProperty };
    return viewToLegacy(await v2Api.views.update(id, mapped));
  },
  deleteView: (id: string) => v2Api.views.delete(id),
  async duplicateView(id: string) { return viewToLegacy(await v2Api.views.duplicate(id)); },
  async setActiveView(databaseId: string, viewId: string) { localStorage.setItem(activeViewKey(databaseId), viewId); return api.getDatabase(databaseId); },
  async relationCandidates(propertyId: string, query = '') {
    const property = await v2Api.property(propertyId);
    const targetTypeId = typeof property.config.targetTypeId === 'string' ? property.config.targetTypeId : '';
    if (!targetTypeId) return [];
    const objects = await v2Api.objects.list((await v2Api.types.get(targetTypeId)).workspaceId, { typeId: targetTypeId, limit: 500, query });
    return objects.map((object) => recordFromObject(object, targetTypeId));
  },
  async setRelation(recordId: string, propertyId: string, targetIds: string[]) { return recordFromObject(await v2Api.objects.setRelation(recordId, propertyId, targetIds)); },
  exportCSVUrl: (id: string) => v2Api.csv.exportUrl(id),
  async importCSV(id: string, csv: string, options?: { typeMap?: Record<string, string>; duplicate?: 'create' | 'skip' | 'update'; titleHeader?: string }) {
    const collection = await v2Api.collections.get(id);
    if (!collection.subjectTypeId) throw new ApiError('Collection has no subject type', 422, 'ValidationError');
    const result = await v2Api.csv.import(collection.subjectTypeId, csv, options);
    return { ...result, errors: [] as string[] };
  },

  // Canvas views
  async listCanvases(workspaceId: string): Promise<CanvasBoard[]> {
    return (await v2Api.views.list(workspaceId, 'canvas')).map((view) => ({ id: view.id, workspaceId, title: view.name, nodes: [], edges: [], viewport: (view.config.viewport as CanvasBoard['viewport']) || { x: 0, y: 0, zoom: 1 }, createdAt: view.createdAt, updatedAt: view.updatedAt, revision: view.revision }));
  },
  async getCanvas(id: string) { const view = await v2Api.views.get(id); const data = await v2Api.views.items(id); return canvasFromView(view, data.items, data.edges, data.objects || []); },
  async createCanvas(workspaceId: string, title = 'New Canvas') {
    const collection = await v2Api.collections.create({ workspaceId, title: `Canvas: ${title}`, icon: '▦', createDefaultViews: false });
    const view = await v2Api.collections.createView(collection.object.id, { name: title, kind: 'canvas' });
    return api.getCanvas(view.id);
  },
  async saveCanvas(id: string, input: { nodes?: CanvasNode[]; edges?: CanvasEdge[]; viewport?: { x: number; y: number; zoom: number }; title?: string; expectedRevision?: number }) {
    const current = await v2Api.views.items(id);
    const nodes = input.nodes;
    const edges = input.edges;
    const items: ViewItem[] = nodes ? nodes.map((node, index) => {
      const objectId = node.pageId || node.databaseId || node.recordId || null;
      const kind: ViewItem['kind'] = objectId ? 'object' : node.attachmentId ? 'attachment' : node.type === 'group' ? 'frame' : 'text';
      return { id: node.id, viewId: id, kind, objectId: kind === 'object' ? objectId : null, attachmentId: kind === 'attachment' ? node.attachmentId ?? null : null, title: node.title, content: node.content ?? null, x: node.x, y: node.y, width: node.width, height: node.height, style: { ...(node.style || {}), color: node.color, mindoraType: node.type }, sortOrder: index, createdAt: node.createdAt || Date.now(), updatedAt: Date.now() };
    }) : current.items;
    const viewEdges: ViewEdge[] = edges ? edges.map((edge) => ({ id: edge.id, viewId: id, fromItemId: edge.fromId || edge.source || '', toItemId: edge.toId || edge.target || '', label: edge.label || null, style: { ...(typeof edge.style === 'object' ? edge.style : {}), type: edge.type, markerEnd: edge.markerEnd, markerStart: edge.markerStart }, createdAt: Date.now() })) : current.edges;
    await v2Api.views.saveItems(id, { items, edges: viewEdges, viewport: input.viewport, expectedRevision: input.expectedRevision });
    return api.getCanvas(id);
  },
  async updateCanvasTitle(id: string, title: string) { await v2Api.views.update(id, { name: title }); return api.getCanvas(id); },
  deleteCanvas: (id: string) => v2Api.views.delete(id),

  // Attachments
  listAttachments: (workspaceId: string, pageId?: string) => v2Api.attachments.list(workspaceId, pageId),
  uploadAttachment: (workspaceId: string, file: File, pageId?: string) => v2Api.attachments.upload(workspaceId, file, pageId),
  deleteAttachment: (id: string) => v2Api.attachments.delete(id),

  // Search and graph
  async search(workspaceId: string, query: string, options: { type?: string; tag?: string; limit?: number } = {}) {
    const data = await v2Api.search(workspaceId, query, { typeId: options.type, tag: options.tag, limit: options.limit });
    return {
      results: data.results.map((result) => ({ id: result.id, entityId: result.id, entityType: result.typeName.toLowerCase() === 'collection' ? 'database' : 'page', databaseId: result.typeName.toLowerCase() === 'collection' ? result.id : undefined, title: result.title, excerpt: result.excerpt, score: result.score, href: `/object/${result.id}` })),
      suggestions: data.references.map((reference) => reference.title),
    };
  },
  async graph(workspaceId: string, options: { pageId?: string; depth?: number; query?: string; type?: string; tag?: string; viewId?: string } = {}) {
    const data = await v2Api.graph(workspaceId, { focusId: options.pageId, depth: options.depth, query: options.query, typeId: options.type, tag: options.tag, viewId: options.viewId });
    return {
      nodes: data.nodes.map((node) => ({ ...node, type: node.type === 'database' ? 'database' : node.type === 'tag' ? 'tag' : 'page' })),
      links: data.links.map((link) => ({ id: link.id, source: link.source, target: link.target, type: link.type === 'wikilink' ? 'wikilink' : link.type === 'hierarchy' ? 'hierarchy' : link.type === 'tag' ? 'tag' : 'wikilink', label: link.label })),
    };
  },
  async graphPositions(viewId: string) { const data = await v2Api.views.items(viewId); return Object.fromEntries(data.items.filter((item) => item.kind === 'object' && item.objectId && item.x !== null && item.y !== null).map((item) => [item.objectId!, { x: item.x!, y: item.y! }])); },
  saveGraphPositions: (viewId: string, positions: Record<string, { x: number; y: number }>) => v2Api.views.savePositions(viewId, positions),

  // Backup and portability (v3 object backups)
  backupUrl: (workspaceId?: string) => v2Api.backups.exportUrl(workspaceId ? [workspaceId] : undefined),
  restoreBackup: (backup: unknown) => v2Api.backups.restore(backup),
  markdownVaultUrl: (workspaceId: string) => v2Api.backups.markdownVaultUrl(workspaceId),
  importObsidianZip: (workspaceId: string, file: File) => v2Api.importObsidianZip(workspaceId, file),
  importObsidianFiles: (workspaceId: string, files: { path: string; content?: string; contentBase64?: string; mimeType?: string }[]) => v2Api.importObsidianFiles(workspaceId, files.map((file) => ({ path: file.path, content: file.content, dataBase64: file.contentBase64, mimeType: file.mimeType }))),

  // AI (provider gateway and conversations remain server-session APIs)
  getAISettings: () => request<{ settings: { provider: string; model: string; temperature: number; baseUrl?: string }; keyConfigured: Record<string, boolean>; cloudProvider: boolean; localOnly: boolean }>('/ai/settings'),
  updateAISettings: (patch: { provider?: string; model?: string; temperature?: number; baseUrl?: string; apiKey?: string }) => request('/ai/settings', json('PATCH', patch)),
  clearKey: (provider: string) => request<{ ok: boolean }>(`/ai/key/${provider}`, { method: 'DELETE' }),
  listModels: (provider?: string) => request<{ models: string[] }>(`/ai/models${provider ? `?provider=${provider}` : ''}`),
  testConnection: (provider?: string) => request<{ success: boolean; message: string; models?: string[] }>('/ai/test', json('POST', { provider })),
  listConversations: (workspaceId: string) => request<AIConversation[]>(`/ai/conversations?workspaceId=${encodeURIComponent(workspaceId)}`),
  createConversation: (workspaceId: string, title = 'New conversation', contextScope?: unknown) => request<AIConversation>('/ai/conversations', json('POST', { workspaceId, title, contextScope })),
  getConversation: (id: string) => request<AIConversation>(`/ai/conversations/${id}`),
  renameConversation: (id: string, title: string) => request<AIConversation>(`/ai/conversations/${id}`, json('PATCH', { title })),
  deleteConversation: (id: string) => request<{ ok: boolean }>(`/ai/conversations/${id}`, { method: 'DELETE' }),
  editMessage: (id: string, content: string) => request<AIMessage>(`/ai/messages/${id}`, json('PATCH', { content })),
  regenerate: (id: string) => request(`/ai/conversations/${id}/regenerate`, { method: 'POST' }),
  chat: (id: string, content: string, contextScope?: unknown) => request<{ message: AIMessage; conversation: AIConversation }>(`/ai/conversations/${id}/chat`, json('POST', { content, contextScope })),
  inlineAI: (input: { action: string; selectedText: string; instruction?: string; documentContext?: string; language?: string }) => request<{ original: string; proposed: string; action: string; provider: string; model: string }>('/ai/inline', json('POST', input)),
};


