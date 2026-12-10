export type ViewMode = 'doc' | 'base' | 'graph' | 'canvas' | 'chat' | 'search' | 'settings' | 'home';

export interface Workspace {
  id: string;
  name: string;
  description?: string | null;
  icon?: string | null;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

export interface Page {
  id: string;
  workspaceId: string;
  title: string;
  content: string;
  icon?: string | null;
  coverImage?: string | null;
  parentId?: string | null;
  tags: string[];
  isFavorite: boolean;
  archivedAt?: number | null;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

export type PropertyType =
  | 'title'
  | 'text'
  | 'rich-text'
  | 'number'
  | 'checkbox'
  | 'select'
  | 'multi-select'
  | 'status'
  | 'date'
  | 'url'
  | 'email'
  | 'phone'
  | 'relation'
  | 'formula'
  | 'rollup';

export interface SelectOption {
  id: string;
  name: string;
  color: string;
}

export type FormulaValue = string | number | boolean | null;
export type RollupFunction =
  | 'count'
  | 'count_checked'
  | 'count_unchecked'
  | 'sum'
  | 'avg'
  | 'min'
  | 'max'
  | 'count_unique'
  | 'percent_checked'
  | 'earliest'
  | 'latest';

export interface PropertyConfig {
  options?: SelectOption[];
  expression?: string;
  formulaExpression?: string;
  relationPropertyId?: string;
  targetDatabaseId?: string;
  targetPropertyId?: string;
  multiple?: boolean;
  bidirectional?: boolean;
  inversePropertyId?: string;
  function?: RollupFunction;
  rollupConfig?: {
    relationPropertyId: string;
    targetPropertyId: string;
    function: RollupFunction;
  };
}

export interface DatabaseProperty {
  id: string;
  databaseId?: string;
  name: string;
  type: PropertyType;
  config?: PropertyConfig;
  formulaExpression?: string;
  rollupConfig?: PropertyConfig['rollupConfig'];
  targetDatabaseId?: string;
  sortOrder?: number;
  createdAt?: number;
  updatedAt?: number;
}

export type BaseViewType = 'table' | 'board' | 'list' | 'gallery' | 'calendar' | 'timeline';

export interface FilterCondition {
  propertyId: string;
  operator:
    | 'contains'
    | 'equals'
    | 'not_equals'
    | 'greater_than'
    | 'less_than'
    | 'is_empty'
    | 'not_empty'
    | 'checked'
    | 'unchecked';
  value?: unknown;
}

export interface SortCondition {
  propertyId: string;
  direction: 'asc' | 'desc';
}

export interface BaseViewConfig {
  filters?: FilterCondition[];
  sorts?: SortCondition[];
  groupByProperty?: string;
  visibleProperties?: string[];
  propertyOrder?: string[];
  columnWidths?: Record<string, number>;
  dateProperty?: string;
  pageSize?: number;
  [key: string]: unknown;
}

export interface BaseView {
  id: string;
  databaseId?: string;
  name: string;
  type: BaseViewType;
  config?: BaseViewConfig;
  position?: number;
  createdAt?: number;
  updatedAt?: number;
  // Legacy compatibility fields
  groupByProperty?: string;
  filterProperty?: string;
  filterValue?: string;
  sortProperty?: string;
  sortDirection?: 'asc' | 'desc';
}

export interface Database {
  id: string;
  workspaceId: string;
  title: string;
  description?: string | null;
  icon?: string | null;
  properties: DatabaseProperty[];
  views: BaseView[];
  activeViewId: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

export interface DatabaseRecord {
  id: string;
  databaseId: string;
  title: string;
  properties: Record<string, unknown>;
  pageId?: string | null;
  pageContent?: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

export type CanvasNodeType = 'page' | 'database' | 'record' | 'sticky' | 'card' | 'text' | 'image' | 'diagram' | 'group';
export type CanvasNodeKind = CanvasNodeType;

export interface CanvasNode {
  id: string;
  boardId: string;
  type: CanvasNodeType;
  title: string;
  content?: string | null;
  pageId?: string | null;
  databaseId?: string | null;
  recordId?: string | null;
  attachmentId?: string | null;
  parentId?: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string | null;
  style?: Record<string, unknown>;
  createdAt?: number;
  updatedAt?: number;
}

export interface CanvasEdge {
  id: string;
  boardId: string;
  fromId: string;
  toId: string;
  source?: string;
  target?: string;
  label?: string | null;
  type?: 'straight' | 'bezier' | 'smoothstep' | 'solid' | 'dashed' | string;
  style?: 'solid' | 'dashed' | Record<string, unknown>;
  markerEnd?: string;
  markerStart?: string;
}

export interface CanvasBoard {
  id: string;
  workspaceId: string;
  title: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  viewport?: { x: number; y: number; zoom: number };
  createdAt: number;
  updatedAt: number;
  revision: number;
}

export interface GraphNode {
  id: string;
  title: string;
  type: 'page' | 'tag' | 'database' | 'record' | 'canvas' | 'attachment';
  degree: number;
  tags?: string[];
  excerpt?: string;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  workspaceId?: string;
  sourceId?: string;
}

export interface GraphLink {
  id?: string;
  source: string;
  target: string;
  type: 'wikilink' | 'tag' | 'hierarchy' | 'database' | 'relation' | 'canvas' | 'attachment';
  label?: string;
}

export interface GraphData {
  nodes: GraphNode[];
  links: GraphLink[];
}

export type LLMProvider = 'gemini' | 'openai' | 'anthropic' | 'ollama' | 'openrouter';

export interface AISettings {
  provider: LLMProvider;
  apiKey: string;
  model: string;
  temperature: number;
  baseUrl?: string;
}

export interface AICitation {
  pageId: string;
  pageTitle: string;
  excerpt: string;
  score: number;
  chunkId?: string;
  heading?: string;
  location?: string;
  provider?: string;
  model?: string;
}

export interface AIMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  citations?: AICitation[];
  proposedChange?: {
    pageId: string;
    originalText: string;
    proposedText: string;
  };
  timestamp: number;
  createdAt?: number;
  metadata?: Record<string, unknown>;
  model?: string;
  provider?: string;
  tokenUsage?: { input?: number; output?: number; total?: number };
}

export interface AIConversation {
  id: string;
  workspaceId: string;
  title: string;
  messages: AIMessage[];
  createdAt: number;
  updatedAt: number;
  provider?: string;
  model?: string;
  contextScope?: { pageIds?: string[]; databaseIds?: string[]; tags?: string[]; localOnly?: boolean };
}

export interface Attachment {
  id: string;
  workspaceId: string;
  pageId?: string | null;
  fileName: string;
  mimeType: string;
  size: number;
  createdAt: number;
  url: string;
}

export interface Revision {
  id: string;
  pageId: string;
  revisionNumber: number;
  title: string;
  content: string;
  createdAt: number;
  label?: string | null;
}
