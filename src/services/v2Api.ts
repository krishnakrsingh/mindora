import type {
  ObjectEntity, ObjectGraphData, ObjectTreeNode, PropertyDefinition, TypeDefinition, ViewConfig, ViewDefinition, ViewEdge, ViewItem, ViewQuery,
} from '../shared/objectTypes';
import type { Attachment, Workspace } from '../shared/types';
import { request } from './http';

export interface V2Bootstrap {
  workspace: Workspace;
  workspaces: Workspace[];
  activeWorkspaceId: string;
  tree: ObjectTreeNode[];
  collections: { id: string; title: string; icon?: string | null; subjectTypeId?: string | null; viewCount: number; updatedAt: number }[];
  recent: ObjectEntity[];
  pinned: ObjectEntity[];
  archived: ObjectEntity[];
  tags: { name: string; normalized: string; objectCount: number }[];
  views: ViewDefinition[];
  counts: Record<string, number>;
}
export interface ObjectDetailResponse extends ObjectEntity {
  links: { id: string; fromObjectId: string; toObjectId?: string | null; propertyId?: string | null; kind: string; rawTarget?: string | null; targetHeading?: string | null; alias?: string | null; sourceStart?: number | null; sourceEnd?: number | null; targetTitle?: string; propertyName?: string }[];
  backlinks: { id: string; title: string; excerpt: string; heading?: string; alias?: string; sourceStart?: number | null }[];
  collection?: { object: ObjectEntity; subjectTypeId?: string | null; subjectType?: TypeDefinition | null; views: ViewDefinition[] } | null;
  appearsIn?: { id: string; name: string; kind: string; hostObjectId?: string | null }[];
}
export interface CollectionResponse { object: ObjectEntity; subjectTypeId?: string | null; subjectType?: TypeDefinition | null; views: ViewDefinition[] }

const v2 = <T>(path: string, options: RequestInit = {}): Promise<T> => request<T>(`/v2${path}`, options);
const json = (method: string, body?: unknown): RequestInit => ({ method, body: body === undefined ? undefined : JSON.stringify(body) });

export const v2Api = {
  bootstrap: (workspaceId?: string) => v2<V2Bootstrap>(`/bootstrap${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ''}`),
  tree: (workspaceId: string) => v2<ObjectTreeNode[]>(`/objects?workspaceId=${encodeURIComponent(workspaceId)}&limit=500`),
  objects: {
    list: (workspaceId: string, options: { typeId?: string; parentId?: string; includeArchived?: boolean; limit?: number; offset?: number; query?: string } = {}) => {
      const params = new URLSearchParams({ workspaceId });
      for (const [key, value] of Object.entries(options)) if (value !== undefined) params.set(key === 'query' ? 'q' : key, String(value));
      return v2<ObjectEntity[]>(`/objects?${params}`);
    },
    get: (id: string) => v2<ObjectDetailResponse>(`/objects/${id}`),
    create: (input: Partial<ObjectEntity> & { workspaceId: string; typeId?: string; bodyMd?: string; properties?: Record<string, unknown> }) => v2<ObjectEntity>('/objects', json('POST', input)),
    update: (id: string, patch: Record<string, unknown>, expectedRevision?: number, revisionLabel?: string) => v2<ObjectEntity>(`/objects/${id}`, json('PATCH', { patch, expectedRevision, revisionLabel })),
    delete: (id: string) => v2<{ ok: boolean }>(`/objects/${id}`, { method: 'DELETE' }),
    duplicate: (id: string) => v2<ObjectEntity>(`/objects/${id}/duplicate`, { method: 'POST' }),
    archive: (id: string, archived = true) => v2<ObjectEntity>(`/objects/${id}/archive`, json('POST', { archived })),
    favorite: (id: string, value: boolean) => v2<ObjectEntity>(`/objects/${id}/favorite`, json('POST', { value })),
    move: (id: string, parentId: string | null) => v2<ObjectEntity>(`/objects/${id}/move`, json('POST', { parentId })),
    children: (id: string, includeArchived = false) => v2<ObjectEntity[]>(`/objects/${id}/children?includeArchived=${includeArchived}`),
    revisions: (id: string) => v2<{ id: string; objectId: string; revisionNumber: number; snapshot: Record<string, unknown>; label?: string | null; createdAt: number }[]>(`/objects/${id}/revisions`),
    restoreRevision: (id: string, revisionId: string) => v2<ObjectEntity>(`/objects/${id}/revisions/${revisionId}/restore`, { method: 'POST' }),
    links: (id: string) => v2<ObjectDetailResponse['links']>(`/objects/${id}/links`),
    backlinks: (id: string) => v2<ObjectDetailResponse['backlinks']>(`/objects/${id}/backlinks`),
    setRelation: (id: string, propertyId: string, targetIds: string[]) => v2<ObjectEntity>(`/objects/${id}/links`, json('POST', { propertyId, targetIds })),
    deleteLink: (id: string) => v2<{ ok: boolean }>(`/links/${id}`, { method: 'DELETE' }),
  },
  types: {
    list: (workspaceId: string) => v2<TypeDefinition[]>(`/types?workspaceId=${encodeURIComponent(workspaceId)}`),
    get: (id: string) => v2<TypeDefinition>(`/types/${id}`),
    create: (workspaceId: string, input: { name: string; icon?: string; color?: string; bodyTemplateMd?: string }) => v2<TypeDefinition>(`/types`, json('POST', { ...input, workspaceId })),
    update: (id: string, patch: Record<string, unknown>) => v2<TypeDefinition>(`/types/${id}`, json('PATCH', patch)),
    delete: (id: string) => v2<{ ok: boolean }>(`/types/${id}`, { method: 'DELETE' }),
    properties: (id: string) => v2<PropertyDefinition[]>(`/types/${id}/properties`),
    createProperty: (id: string, input: { name: string; kind: string; config?: Record<string, unknown> }) => v2<PropertyDefinition>(`/types/${id}/properties`, json('POST', input)),
    updateProperty: (id: string, patch: Record<string, unknown>) => v2<PropertyDefinition>(`/properties/${id}`, json('PATCH', patch)),
    deleteProperty: (id: string) => v2<{ ok: boolean }>(`/properties/${id}`, { method: 'DELETE' }),
  },
  collections: {
    list: (workspaceId: string) => v2<{ id: string; title: string; icon?: string | null; subjectTypeId?: string | null; viewCount: number; updatedAt: number }[]>(`/collections?workspaceId=${encodeURIComponent(workspaceId)}`),
    create: (input: { workspaceId: string; title: string; subjectTypeId?: string | null; icon?: string; description?: string; createDefaultViews?: boolean }) => v2<CollectionResponse>('/collections', json('POST', input)),
    get: (id: string) => v2<CollectionResponse>(`/collections/${id}`),
    update: (id: string, patch: Record<string, unknown>) => v2<CollectionResponse>(`/collections/${id}`, json('PATCH', patch)),
    delete: (id: string) => v2<{ ok: boolean }>(`/collections/${id}`, { method: 'DELETE' }),
    createView: (id: string, input: { name: string; kind: string; query?: ViewQuery; config?: ViewConfig }) => v2<ViewDefinition>(`/collections/${id}/views`, json('POST', input)),
  },
  views: {
    list: (workspaceId: string, kind?: string) => v2<ViewDefinition[]>(`/views?workspaceId=${encodeURIComponent(workspaceId)}${kind ? `&kind=${encodeURIComponent(kind)}` : ''}`),
    get: (id: string) => v2<ViewDefinition>(`/views/${id}`),
    update: (id: string, patch: Record<string, unknown>, expectedRevision?: number) => v2<ViewDefinition>(`/views/${id}`, json('PATCH', { ...patch, expectedRevision })),
    delete: (id: string) => v2<{ ok: boolean }>(`/views/${id}`, { method: 'DELETE' }),
    duplicate: (id: string) => v2<ViewDefinition>(`/views/${id}/duplicate`, { method: 'POST' }),
    query: (id: string, query: ViewQuery = {}) => v2<{ view: ViewDefinition; objects: ObjectEntity[]; total: number; limit: number; offset: number; hasMore: boolean }>(`/views/${id}/query`, json('POST', query)),
    items: (id: string) => v2<{ items: ViewItem[]; edges: ViewEdge[]; objects?: ObjectEntity[] }>(`/views/${id}/items`),
    saveItems: (id: string, input: { items: ViewItem[]; edges?: ViewEdge[]; viewport?: { x: number; y: number; zoom: number }; expectedRevision?: number }) => v2<{ view: ViewDefinition; items: ViewItem[]; edges: ViewEdge[] }>(`/views/${id}/items`, json('PUT', input)),
    savePositions: (id: string, positions: Record<string, { x: number; y: number }>) => v2<Record<string, { x: number; y: number }>>(`/views/${id}/positions`, json('PUT', positions)),
    defaultGraph: (workspaceId: string) => v2<ViewDefinition>(`/graph/view?workspaceId=${encodeURIComponent(workspaceId)}`),
  },
  graph: (workspaceId: string, options: { focusId?: string; depth?: number; typeId?: string; tag?: string; query?: string; viewId?: string } = {}) => {
    const params = new URLSearchParams({ workspaceId });
    for (const [key, value] of Object.entries(options)) if (value !== undefined) params.set(key === 'query' ? 'q' : key, String(value));
    return v2<ObjectGraphData>(`/graph?${params}`);
  },
  search: (workspaceId: string, query: string, options: { typeId?: string; tag?: string; limit?: number } = {}) => {
    const params = new URLSearchParams({ workspaceId, q: query });
    for (const [key, value] of Object.entries(options)) if (value !== undefined) params.set(key, String(value));
    return v2<{ results: { id: string; title: string; typeId: string; typeName: string; excerpt: string; score: number }[]; references: { id: string; title: string; typeName: string }[] }>(`/search?${params}`);
  },
  property: (id: string) => v2<PropertyDefinition>(`/properties/${id}`),
  legacyResolve: (kind: string, id: string) => v2<{ target_kind: string; target_id: string; status: string }>(`/legacy/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`),
  tags: (workspaceId: string) => v2<{ name: string; normalized: string; objectCount: number }[]>(`/tags?workspaceId=${encodeURIComponent(workspaceId)}`),
  references: (workspaceId: string, query = '') => v2<{ id: string; title: string; typeName: string }[]>(`/references?workspaceId=${encodeURIComponent(workspaceId)}&q=${encodeURIComponent(query)}`),
  attachments: {
    list: (workspaceId: string, objectId?: string) => v2<Attachment[]>(`/attachments?workspaceId=${encodeURIComponent(workspaceId)}${objectId ? `&objectId=${objectId}` : ''}`),
    upload: (workspaceId: string, file: File, objectId?: string) => v2<Attachment>(`/attachments?workspaceId=${encodeURIComponent(workspaceId)}&fileName=${encodeURIComponent(file.name)}&mimeType=${encodeURIComponent(file.type)}${objectId ? `&objectId=${objectId}` : ''}`, { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' } }),
    delete: (id: string) => v2<{ ok: boolean }>(`/attachments/${id}`, { method: 'DELETE' }),
  },
  backups: {
    exportUrl: (workspaceIds?: string[]) => `/api/v2/backups/export${workspaceIds?.length ? `?workspaceIds=${encodeURIComponent(workspaceIds.join(','))}` : ''}`,
    verify: (backup: unknown) => v2<{ valid: boolean }>('/backups/verify', json('POST', backup)),
    restore: (backup: unknown) => v2<{ ok: boolean; workspaceIds: string[]; remappedIds: number; counts: Record<string, number>; warnings: string[] }>('/backups/restore', json('POST', backup)),
    markdownVaultUrl: (workspaceId: string) => `/api/v2/backups/markdown-vault/${workspaceId}`,
  },
  importObsidianZip: (workspaceId: string, file: File) => v2<{ createdObjects: number; updatedObjects: number; createdAttachments: number; createdFolders: number; skippedFiles: string[]; errors: { path: string; message: string }[]; warnings: string[] }>(`/import/obsidian-zip?workspaceId=${encodeURIComponent(workspaceId)}`, { method: 'POST', body: file, headers: { 'Content-Type': 'application/zip' } }),
  importObsidianFiles: (workspaceId: string, files: { path: string; content?: string; dataBase64?: string; mimeType?: string }[]) => v2<{ createdObjects: number; updatedObjects: number; createdAttachments: number; createdFolders: number; skippedFiles: string[]; errors: { path: string; message: string }[]; warnings: string[] }>('/import/obsidian-files', json('POST', { workspaceId, files })),
  csv: {
    exportUrl: (collectionId: string) => `/api/v2/collections/${collectionId}/export-csv`,
    import: (typeId: string, csv: string, options?: { typeMap?: Record<string, string>; duplicate?: 'create' | 'skip' | 'update'; titleHeader?: string }) => v2<{ imported: number; updated: number; skipped: number; createdProperties: string[] }>(`/types/${typeId}/import-csv`, json('POST', { csv, ...options })),
  },
};

