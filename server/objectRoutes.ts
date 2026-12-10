import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { createAttachment, deleteAttachment, getAttachmentFile, listAttachments, MAX_ATTACHMENT_BYTES } from './attachments';
import { exportObjectCSV, importObjectCSV } from './objectCsv';
import { createObjectBackup, objectBackupName, restoreObjectBackup, verifyObjectBackup } from './objectBackup';
import { exportObjectMarkdownVault, importObjectVaultEntries, importObjectVaultZip } from './objectPortability';
import type { ViewConfig, ViewDefinition, ViewItem, ViewQuery } from '../src/shared/objectTypes';
import { getActiveWorkspaceId, getWorkspace, listWorkspaces } from './services';
import { one } from './db';
import {
  archiveObject, backlinksForObject, buildObjectGraph, createObject, defaultTypeId, deleteLink, deleteObject, duplicateObject,
  getObject, getObjectTree, linksForObject, listObjectRevisions, listObjects, listReferenceCandidates, listWorkspaceTags,
  moveObject, objectCounts, referenceCandidates, resolveObjectReference, restoreObjectRevision, searchObjects, setRelation, updateObject, type ObjectPatch,
} from './objectCore';
import {
  createCollectionObject, createProperty, createType, createView, deleteCollection, deleteProperty, deleteType, deleteView,
  duplicateView, ensureWorkspaceGraphView, getCollection, getGraphPositions, getProperty, getType, getView, listAllViews, listCollections, listProperties, listTypes, listViewEdges,
  listViewItems, queryView, saveGraphPositions, saveViewLayout, updateCollection, viewsContainingObject, viewsForType, updateProperty, updateType, updateView,
} from './viewService';

const objectPatchSchema = z.object({
  title: z.string().max(2000).optional(),
  bodyMd: z.string().max(5_000_000).optional(),
  icon: z.string().max(32).nullable().optional(),
  coverAttachmentId: z.string().max(300).nullable().optional(),
  parentId: z.string().max(300).nullable().optional(),
  archivedAt: z.number().nullable().optional(),
  isFavorite: z.boolean().optional(),
  tags: z.array(z.string().max(200)).max(1000).optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
});

function asyncRoute(fn: (req: Request, res: Response) => Promise<unknown> | unknown) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try { const result = await fn(req, res); if (!res.headersSent) res.json(result); } catch (error) { next(error); }
  };
}
function parseBody<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw Object.assign(new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')), { name: 'ValidationError' });
  return parsed.data;
}
function pathParam(req: Request, name: string): string { const value = req.params[name]; return Array.isArray(value) ? String(value[0]) : String(value || ''); }
function workspaceIdFrom(req: Request): string {
  const requested = typeof req.query.workspaceId === 'string' ? req.query.workspaceId : typeof (req.body as { workspaceId?: unknown })?.workspaceId === 'string' ? (req.body as { workspaceId: string }).workspaceId : '';
  if (requested) { getWorkspace(requested); return requested; }
  return getActiveWorkspaceId();
}

export function registerObjectRoutes(app: Express): void {
  app.get('/api/v2/bootstrap', asyncRoute((req) => {
    const workspaceId = workspaceIdFrom(req);
    const all = listObjects(workspaceId, { includeArchived: true, limit: 500 });
    return {
      workspace: getWorkspace(workspaceId),
      workspaces: listWorkspaces(),
      activeWorkspaceId: workspaceId,
      tree: getObjectTree(workspaceId),
      collections: listCollections(workspaceId),
      recent: listObjects(workspaceId, { limit: 12 }),
      pinned: all.filter((object) => object.isFavorite && !object.archivedAt),
      archived: all.filter((object) => Boolean(object.archivedAt)),
      tags: listWorkspaceTags(workspaceId),
      views: listAllViews(workspaceId),
      counts: objectCounts(workspaceId),
      capabilities: { mcp: true, ai: true, backupFormat: 3, schemaVersion: 2 },
    };
  }));

  // ---------------- Objects ----------------
  app.get('/api/v2/objects', asyncRoute((req) => {
    const workspaceId = workspaceIdFrom(req);
    return listObjects(workspaceId, {
      typeId: typeof req.query.typeId === 'string' ? req.query.typeId : undefined,
      parentId: typeof req.query.parentId === 'string' ? req.query.parentId : undefined,
      includeArchived: req.query.includeArchived === 'true',
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      offset: req.query.offset ? Number(req.query.offset) : undefined,
      query: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
  }));
  app.post('/api/v2/objects', asyncRoute((req) => {
    const input = parseBody(z.object({
      workspaceId: z.string().min(1).optional(), typeId: z.string().min(1).optional(), title: z.string().max(2000).optional(),
      bodyMd: z.string().max(5_000_000).optional(), icon: z.string().max(32).nullable().optional(), parentId: z.string().max(300).nullable().optional(),
      properties: z.record(z.string(), z.unknown()).optional(), tags: z.array(z.string().max(200)).max(1000).optional(), isFavorite: z.boolean().optional(), id: z.string().min(1).max(300).optional(),
    }), req.body);
    const workspaceId = input.workspaceId || workspaceIdFrom(req);
    return createObject({ ...input, workspaceId, typeId: input.typeId || defaultTypeId(workspaceId) });
  }));
  app.get('/api/v2/objects/:id', asyncRoute((req) => {
    const rawId = pathParam(req, 'id');
    // Canonical resolution: wikilinks and legacy URLs may carry a title or a
    // legacy identifier instead of the object id. Resolve to the one identity.
    let id = rawId;
    try { getObject(id); } catch {
      const legacy = one<{ target_id: string }>("SELECT target_id FROM legacy_id_map WHERE legacy_id=? AND target_kind='object' ORDER BY created_at DESC LIMIT 1", rawId);
      if (legacy) id = legacy.target_id;
      else {
        const resolved = resolveObjectReference(workspaceIdFrom(req), rawId);
        if (resolved) id = resolved.id;
      }
    }
    const object = getObject(id);
    let collection: unknown = null;
    try { collection = getCollection(id); } catch { collection = null; }
    const appearsIn=[...new Map([...viewsForType(object.workspaceId,object.typeId),...viewsContainingObject(id)].map((view)=>[view.id,view])).values()].map((view)=>({id:view.id,name:view.name,kind:view.kind,hostObjectId:view.hostObjectId}));
    return { ...object, links: linksForObject(id), backlinks: backlinksForObject(id), collection, appearsIn };
  }));
  app.patch('/api/v2/objects/:id', asyncRoute((req) => {
    const input = parseBody(z.object({ patch: objectPatchSchema, expectedRevision: z.number().int().positive().optional(), revisionLabel: z.string().max(300).optional() }), req.body);
    return updateObjectRoute(pathParam(req, 'id'), input.patch, input.expectedRevision, input.revisionLabel);
  }));
  app.delete('/api/v2/objects/:id', asyncRoute((req) => { deleteObject(pathParam(req, 'id')); return { ok: true }; }));
  app.post('/api/v2/objects/:id/duplicate', asyncRoute((req) => duplicateObject(pathParam(req, 'id'))));
  app.post('/api/v2/objects/:id/archive', asyncRoute((req) => archiveObject(pathParam(req, 'id'), req.body?.archived !== false)));
  app.post('/api/v2/objects/:id/favorite', asyncRoute((req) => updateObjectRoute(pathParam(req, 'id'), { isFavorite: Boolean(req.body?.value) }, undefined, 'Favorite changed')));
  app.post('/api/v2/objects/:id/move', asyncRoute((req) => moveObject(pathParam(req, 'id'), parseBody(z.object({ parentId: z.string().max(300).nullable() }), req.body).parentId)));
  app.get('/api/v2/objects/:id/children', asyncRoute((req) => listObjects(getObject(pathParam(req, 'id')).workspaceId, { parentId: pathParam(req, 'id'), includeArchived: req.query.includeArchived === 'true', limit: 500 })));

  app.get('/api/v2/objects/:id/revisions', asyncRoute((req) => listObjectRevisions(pathParam(req, 'id'))));
  app.post('/api/v2/objects/:id/revisions/:revisionId/restore', asyncRoute((req) => restoreObjectRevision(pathParam(req, 'id'), pathParam(req, 'revisionId'))));
  app.get('/api/v2/objects/:id/links', asyncRoute((req) => linksForObject(pathParam(req, 'id'))));
  app.get('/api/v2/objects/:id/backlinks', asyncRoute((req) => backlinksForObject(pathParam(req, 'id'))));
  app.post('/api/v2/objects/:id/links', asyncRoute((req) => {
    const input = parseBody(z.object({ propertyId: z.string().min(1), targetIds: z.array(z.string().min(1)).max(1000) }), req.body);
    setRelationRoute(pathParam(req, 'id'), input.propertyId, input.targetIds);
    return getObject(pathParam(req, 'id'));
  }));
  app.delete('/api/v2/links/:id', asyncRoute((req) => { deleteLink(pathParam(req, 'id')); return { ok: true }; }));

  // ---------------- Types and properties ----------------
  app.get('/api/v2/types', asyncRoute((req) => listTypes(workspaceIdFrom(req))));
  app.post('/api/v2/types', asyncRoute((req) => { const input = parseBody(z.object({ name: z.string().min(1).max(200), icon: z.string().max(32).optional(), color: z.string().max(32).optional(), bodyTemplateMd: z.string().max(1_000_000).optional(), workspaceId: z.string().optional() }), req.body); return createType(input.workspaceId || workspaceIdFrom(req), input); }));
  app.get('/api/v2/types/:id', asyncRoute((req) => getType(pathParam(req, 'id'))));
  app.patch('/api/v2/types/:id', asyncRoute((req) => updateType(pathParam(req, 'id'), parseBody(z.object({ name: z.string().min(1).max(200).optional(), icon: z.string().max(32).nullable().optional(), color: z.string().max(32).nullable().optional(), bodyTemplateMd: z.string().max(1_000_000).nullable().optional() }), req.body))));
  app.delete('/api/v2/types/:id', asyncRoute((req) => { deleteType(pathParam(req, 'id')); return { ok: true }; }));
  app.get('/api/v2/types/:id/properties', asyncRoute((req) => listProperties(pathParam(req, 'id'))));
  app.post('/api/v2/types/:id/properties', asyncRoute((req) => {
    const input = parseBody(z.object({ name: z.string().min(1).max(200), kind: z.enum(['text','rich-text','number','checkbox','select','multi-select','status','date','url','email','phone','relation','formula','rollup','file']), config: z.record(z.string(), z.unknown()).optional(), id: z.string().max(300).optional(), sortOrder: z.number().int().optional() }), req.body);
    return createProperty(pathParam(req, 'id'), input);
  }));
  app.get('/api/v2/properties/:id', asyncRoute((req) => getProperty(pathParam(req, 'id'))));
  app.patch('/api/v2/properties/:id', asyncRoute((req) => updateProperty(pathParam(req, 'id'), parseBody(z.object({ name: z.string().min(1).max(200).optional(), kind: z.enum(['text','rich-text','number','checkbox','select','multi-select','status','date','url','email','phone','relation','formula','rollup','file']).optional(), config: z.record(z.string(), z.unknown()).optional(), sortOrder: z.number().int().optional() }), req.body))));
  app.delete('/api/v2/properties/:id', asyncRoute((req) => { deleteProperty(pathParam(req, 'id')); return { ok: true }; }));
  app.get('/api/v2/types/:id/export-csv', asyncRoute((req, res) => { const type = getType(pathParam(req, 'id')); const csv = exportObjectCSV(type.id); res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="${type.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.csv"`); res.send(csv); }));
  app.post('/api/v2/types/:id/import-csv', asyncRoute((req) => { const input = parseBody(z.object({ csv: z.string().min(1).max(50_000_000), typeMap: z.record(z.string(), z.string()).optional(), duplicate: z.enum(['create', 'skip', 'update']).optional(), titleHeader: z.string().max(500).optional() }), req.body); return importObjectCSV(pathParam(req, 'id'), input.csv, input); }));

  // ---------------- Collections and views ----------------
  app.get('/api/v2/collections', asyncRoute((req) => listCollections(workspaceIdFrom(req))));
  app.post('/api/v2/collections', asyncRoute((req) => { const input = parseBody(z.object({ workspaceId: z.string().optional(), title: z.string().min(1).max(500), subjectTypeId: z.string().nullable().optional(), icon: z.string().max(32).optional(), description: z.string().max(100_000).optional(), createDefaultViews: z.boolean().optional() }), req.body); const workspaceId = input.workspaceId || workspaceIdFrom(req); const created = createCollectionObject({ ...input, workspaceId }); return getCollection(created.objectId); }));
  app.get('/api/v2/collections/:id', asyncRoute((req) => getCollection(pathParam(req, 'id'))));
  app.patch('/api/v2/collections/:id', asyncRoute((req) => updateCollection(pathParam(req, 'id'), parseBody(z.object({ title: z.string().min(1).max(500).optional(), description: z.string().max(100_000).optional(), icon: z.string().max(32).optional(), subjectTypeId: z.string().nullable().optional() }), req.body))));
  app.delete('/api/v2/collections/:id', asyncRoute((req) => { deleteCollection(pathParam(req, 'id')); return { ok: true }; }));
  app.get('/api/v2/collections/:id/views', asyncRoute((req) => getCollection(pathParam(req, 'id')).views));
  app.get('/api/v2/collections/:id/export-csv', asyncRoute((req, res) => {
    const collection = getCollection(pathParam(req, 'id'));
    if (!collection.subjectTypeId) throw Object.assign(new Error('Collection has no subject type'), { name: 'ValidationError' });
    const csv = exportObjectCSV(collection.subjectTypeId);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${collection.object.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.csv"`);
    res.send(csv);
  }));
  app.post('/api/v2/collections/:id/views', asyncRoute((req) => { const input = parseBody(z.object({ name: z.string().min(1).max(200), kind: z.enum(['table','board','list','gallery','calendar','timeline','graph','canvas']), query: z.record(z.string(), z.unknown()).optional(), config: z.record(z.string(), z.unknown()).optional(), subjectTypeId: z.string().nullable().optional() }), req.body); getCollection(pathParam(req, 'id')); return createView(pathParam(req, 'id'), input as { name: string; kind: 'table'; query?: ViewQuery; config?: ViewConfig }); }));

  app.get('/api/v2/views', asyncRoute((req) => listAllViews(workspaceIdFrom(req), typeof req.query.kind === 'string' ? req.query.kind as ViewDefinition['kind'] : undefined)));
  app.get('/api/v2/graph/view', asyncRoute((req) => ensureWorkspaceGraphView(workspaceIdFrom(req))));
  app.get('/api/v2/views/:id', asyncRoute((req) => getView(pathParam(req, 'id'))));
  app.patch('/api/v2/views/:id', asyncRoute((req) => updateView(pathParam(req, 'id'), parseBody(z.object({ name: z.string().min(1).max(200).optional(), kind: z.enum(['table','board','list','gallery','calendar','timeline','graph','canvas']).optional(), query: z.record(z.string(), z.unknown()).optional(), config: z.record(z.string(), z.unknown()).optional(), position: z.number().int().optional(), subjectTypeId: z.string().nullable().optional(), expectedRevision: z.number().int().positive().optional() }), req.body), req.body?.expectedRevision)));
  app.delete('/api/v2/views/:id', asyncRoute((req) => { deleteView(pathParam(req, 'id')); return { ok: true }; }));
  app.post('/api/v2/views/:id/duplicate', asyncRoute((req) => duplicateView(pathParam(req, 'id'))));
  app.post('/api/v2/views/:id/query', asyncRoute((req) => queryView(pathParam(req, 'id'), parseBody(z.record(z.string(), z.unknown()), req.body || {}) as ViewQuery)));
  app.get('/api/v2/views/:id/items', asyncRoute((req) => {
    const viewId = pathParam(req, 'id');
    const items = listViewItems(viewId);
    const edges = listViewEdges(viewId);
    const objectIds = [...new Set(items.filter((item) => item.kind === 'object' && item.objectId).map((item) => item.objectId!))];
    const objects = objectIds.map((id) => { try { return getObject(id); } catch { return null; } }).filter((object) => object !== null);
    return { items, edges, objects };
  }));
  app.put('/api/v2/views/:id/positions', asyncRoute((req) => { saveGraphPositions(pathParam(req,'id'), parseBody(z.record(z.string().max(300),z.object({x:z.number(),y:z.number()})),req.body)); return getGraphPositions(pathParam(req,'id')); }));
  app.put('/api/v2/views/:id/items', asyncRoute((req) => {
    const input = parseBody(z.object({ items: z.array(z.record(z.string(), z.unknown())).max(20_000), edges: z.array(z.record(z.string(), z.unknown())).max(50_000).optional(), viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number() }).optional(), expectedRevision: z.number().int().positive().optional() }), req.body);
    return saveViewLayout(pathParam(req, 'id'), { items: input.items as unknown as ViewItem[], edges: input.edges as unknown as ReturnType<typeof listViewEdges>, viewport: input.viewport, expectedRevision: input.expectedRevision });
  }));

  // ---------------- Backups (v3 object model) ----------------
  app.get('/api/v2/backups/export', asyncRoute((req, res) => {
    const workspaceIds = typeof req.query.workspaceIds === 'string' ? req.query.workspaceIds.split(',').filter(Boolean) : typeof req.query.workspaceId === 'string' ? [req.query.workspaceId] : null;
    const backup = createObjectBackup(workspaceIds);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${objectBackupName()}"`);
    res.send(JSON.stringify(backup, null, 2));
  }));
  app.post('/api/v2/backups/verify', asyncRoute((req) => ({ valid: verifyObjectBackup(req.body) })));
  app.post('/api/v2/backups/restore', asyncRoute((req) => restoreObjectBackup(req.body)));
  app.get('/api/v2/backups/markdown-vault/:workspaceId', asyncRoute((req, res) => { const workspace = getWorkspace(pathParam(req, 'workspaceId')); const zip = exportObjectMarkdownVault(workspace.id); res.setHeader('Content-Type', 'application/zip'); res.setHeader('Content-Disposition', `attachment; filename="${workspace.name.replace(/[^a-z0-9]+/gi, '-')}-vault.zip"`); res.send(zip); }));
  app.post('/api/v2/import/obsidian-zip', express.raw({ type: () => true, limit: '100mb' }), asyncRoute((req) => importObjectVaultZip(workspaceIdFrom(req), Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0))));
  app.post('/api/v2/import/obsidian-files', asyncRoute((req) => { const input = parseBody(z.object({ workspaceId: z.string().optional(), files: z.array(z.object({ path: z.string().max(2000), content: z.string().optional(), dataBase64: z.string().optional(), mimeType: z.string().optional() })).max(20_000) }), req.body); return importObjectVaultEntries(input.workspaceId || workspaceIdFrom(req), input.files); }));

  // ---------------- Attachments ----------------
  app.get('/api/v2/attachments', asyncRoute((req) => listAttachments(workspaceIdFrom(req), undefined, typeof req.query.objectId === 'string' ? req.query.objectId : undefined)));
  app.post('/api/v2/attachments', express.raw({ type: () => true, limit: MAX_ATTACHMENT_BYTES }), asyncRoute((req) => {
    const workspaceId = workspaceIdFrom(req);
    const objectId = typeof req.query.objectId === 'string' ? req.query.objectId : null;
    return createAttachment(workspaceId, null, String(req.query.fileName || 'attachment'), String(req.query.mimeType || req.headers['content-type'] || 'application/octet-stream'), Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), objectId);
  }));
  app.get('/api/v2/attachments/:id', asyncRoute((req, res) => {
    const file = getAttachmentFile(pathParam(req, 'id'));
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `${file.mimeType.startsWith('image/') || file.mimeType === 'application/pdf' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.send(file.data);
  }));
  app.delete('/api/v2/attachments/:id', asyncRoute((req) => { deleteAttachment(pathParam(req, 'id')); return { ok: true }; }));

  app.get('/api/v2/legacy/:kind/:id', asyncRoute((req) => { const row = one<{ target_kind: string; target_id: string; status: string }>('SELECT target_kind,target_id,status FROM legacy_id_map WHERE legacy_kind=? AND legacy_id=?', pathParam(req,'kind'), pathParam(req,'id')); if (!row) throw Object.assign(new Error('Legacy identifier not found'), { name: 'NotFoundError' }); return row; }));

  // ---------------- Search and graph ----------------
  app.get('/api/v2/search', asyncRoute((req) => {
    const workspaceId = workspaceIdFrom(req); const query = String(req.query.q || req.query.query || '');
    return { results: searchObjects(workspaceId, query, { typeId: typeof req.query.typeId === 'string' ? req.query.typeId : undefined, tag: typeof req.query.tag === 'string' ? req.query.tag : undefined, limit: req.query.limit ? Number(req.query.limit) : 30 }), references: query.trim() ? referenceCandidates(workspaceId, query) : [] };
  }));
  app.get('/api/v2/references', asyncRoute((req) => listReferenceCandidates(workspaceIdFrom(req), typeof req.query.q === 'string' ? req.query.q : '')));
  app.get('/api/v2/tags', asyncRoute((req) => listWorkspaceTags(workspaceIdFrom(req))));
  app.get('/api/v2/graph', asyncRoute((req) => { const graph=buildObjectGraph(workspaceIdFrom(req), { focusId: typeof req.query.focusId === 'string' ? req.query.focusId : undefined, depth: req.query.depth ? Number(req.query.depth) : 1, typeId: typeof req.query.typeId === 'string' ? req.query.typeId : undefined, tag: typeof req.query.tag === 'string' ? req.query.tag : undefined, query: typeof req.query.q === 'string' ? req.query.q : undefined }); const viewId=typeof req.query.viewId==='string'?req.query.viewId:''; if(viewId){const positions=getGraphPositions(viewId); graph.nodes=graph.nodes.map((node)=>({...node,...(positions[node.id]||{})}));} return graph; }));
}

function updateObjectRoute(id: string, patch: ObjectPatch, expectedRevision?: number, revisionLabel?: string) {
  return updateObject(id, patch, expectedRevision, revisionLabel);
}
function setRelationRoute(objectId: string, propertyId: string, targetIds: string[]): void {
  setRelation(objectId, propertyId, targetIds);
}







