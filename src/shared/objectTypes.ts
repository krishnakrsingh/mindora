export type PropertyKind =
  | 'text' | 'rich-text' | 'number' | 'checkbox' | 'select' | 'multi-select' | 'status'
  | 'date' | 'url' | 'email' | 'phone' | 'relation' | 'formula' | 'rollup' | 'file';

export interface TypeDefinition {
  id: string;
  workspaceId: string;
  name: string;
  icon?: string | null;
  color?: string | null;
  bodyTemplateMd?: string | null;
  isBuiltin: boolean;
  createdAt: number;
  updatedAt: number;
  properties?: PropertyDefinition[];
}

export interface PropertyConfig {
  options?: { id: string; name: string; color: string }[];
  expression?: string;
  targetTypeId?: string;
  multiple?: boolean;
  bidirectional?: boolean;
  inversePropertyId?: string;
  relationPropertyId?: string;
  targetPropertyId?: string;
  function?: string;
  [key: string]: unknown;
}

export interface PropertyDefinition {
  id: string;
  typeId: string;
  name: string;
  kind: PropertyKind;
  config: PropertyConfig;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface ObjectEntity {
  id: string;
  workspaceId: string;
  typeId: string;
  typeName?: string;
  typeIcon?: string | null;
  title: string;
  bodyMd: string;
  icon?: string | null;
  coverAttachmentId?: string | null;
  parentId?: string | null;
  createdAt: number;
  updatedAt: number;
  archivedAt?: number | null;
  revision: number;
  isFavorite?: boolean;
  tags?: string[];
  properties?: Record<string, unknown>;
  isCollection?: boolean;
  metadata?: Record<string, unknown>;
}

export interface LinkRecord {
  id: string;
  fromObjectId: string;
  toObjectId?: string | null;
  propertyId?: string | null;
  kind: 'reference' | 'embed' | 'relation';
  rawTarget?: string | null;
  targetHeading?: string | null;
  alias?: string | null;
  sourceStart?: number | null;
  sourceEnd?: number | null;
  createdAt: number;
  targetTitle?: string;
  propertyName?: string;
}

export interface ObjectRevision {
  id: string;
  objectId: string;
  revisionNumber: number;
  snapshot: Record<string, unknown>;
  label?: string | null;
  createdAt: number;
}

export interface CollectionRecord {
  objectId: string;
  subjectTypeId?: string | null;
  activeViewId?: string | null;
  createdAt: number;
  updatedAt: number;
}

export type ViewKind = 'table' | 'board' | 'list' | 'gallery' | 'calendar' | 'timeline' | 'graph' | 'canvas';

export interface ViewQuery {
  filters?: { propertyId: string; operator: string; value?: unknown }[];
  sorts?: { propertyId: string; direction: 'asc' | 'desc' }[];
  search?: string;
  groupBy?: string;
  limit?: number;
  cursor?: string;
  [key: string]: unknown;
}

export interface ViewConfig {
  visibleProperties?: string[];
  propertyOrder?: string[];
  columnWidths?: Record<string, number>;
  dateProperty?: string;
  pageSize?: number;
  depth?: number;
  localOnly?: boolean;
  viewport?: { x: number; y: number; zoom: number };
  [key: string]: unknown;
}

export interface ViewDefinition {
  id: string;
  workspaceId: string;
  hostObjectId?: string | null;
  name: string;
  kind: ViewKind;
  subjectTypeId?: string | null;
  query: ViewQuery;
  config: ViewConfig;
  position: number;
  revision: number;
  createdAt: number;
  updatedAt: number;
}

export interface ViewItem {
  id: string;
  viewId: string;
  kind: 'object' | 'attachment' | 'frame' | 'text';
  objectId?: string | null;
  attachmentId?: string | null;
  title?: string | null;
  content?: string | null;
  x?: number | null;
  y?: number | null;
  width?: number | null;
  height?: number | null;
  style: Record<string, unknown>;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface ViewEdge {
  id: string;
  viewId: string;
  fromItemId: string;
  toItemId: string;
  label?: string | null;
  style: Record<string, unknown>;
  createdAt: number;
}

export interface ObjectTreeNode {
  id: string;
  title: string;
  icon?: string | null;
  typeId: string;
  typeName: string;
  parentId?: string | null;
  archivedAt?: number | null;
  isCollection: boolean;
  children: ObjectTreeNode[];
}

export interface ObjectGraphNode {
  id: string;
  title: string;
  type: string;
  degree: number;
  tags?: string[];
  excerpt?: string;
  x?: number;
  y?: number;
}

export interface ObjectGraphLink {
  id?: string;
  source: string;
  target: string;
  type: string;
  label?: string;
}

export interface ObjectGraphData {
  nodes: ObjectGraphNode[];
  links: ObjectGraphLink[];
}

export interface LegacyIdMapping {
  legacyKind: string;
  legacyId: string;
  targetKind: string;
  targetId: string;
  status: 'preserved' | 'merged' | 'remapped' | 'conflict' | 'skipped';
  note?: string | null;
  legacyMeta?: Record<string, unknown> | null;
  createdAt: number;
}

export interface MigrationReport {
  id: string;
  sourceFingerprint: string;
  startedAt: number;
  finishedAt?: number | null;
  status: 'running' | 'completed' | 'failed' | 'already-migrated';
  stats: Record<string, number>;
  reconciliation: {
    ambiguousMerges: { pageId: string; pageTitle: string; recordIds: string[]; databaseIds: string[]; reason: string }[];
    warnings: string[];
    conflicts: { legacyKind: string; legacyId: string; detail: string }[];
  };
  backupPath?: string | null;
}
