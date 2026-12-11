# Mindora Product Architecture Review

**Status:** Decision document for review  
**Scope:** Product identity, information model, navigation, subsystem relationships, AI interaction model, technical architecture, migration implications, interface direction  
**Non-goal:** Implementation or schema change. This assignment is intentionally non-destructive.  
**Reviewed:** Current repository, SQLite schema, services, API, React routes/components, and the running application at 1440×900, 1024×768, and 390×844.

> **Assumption note:** The assignment refers to a supplied screenshot, but no screenshot was attached to the request. The comparison below is against the actual running product and its rendered states, not an unseen image.

---

## Executive Decision

Mindora should become:

> **A local-first knowledge workspace built around one identity: an object exists once, and documents, tables, graphs, and canvases are lenses onto it.**

The short name for the philosophy is **“One object, many lenses.”**

This is a restrained object-centric model with a document-first interface. It keeps the writing experience as the default way to enter and edit knowledge, but it removes the current split between pages, database records, canvas nodes, graph nodes, and AI sources. A project, a note, a task, a person, and a collection are all objects of different types. A table row and a canvas card are representations of the same object, not copies.

This identity is preferable to a pure document-first model because Mindora already has real structured-data, graph, canvas, and AI capabilities. It is preferable to a block-first model because block universality turns every product concern into a block-tree concern. It is preferable to a vague “personal operating system” because that phrase justifies unlimited scope without resolving any concrete design decision.

The architecture recommendation is substantial but not a throwaway rewrite: **keep SQLite, the local service layer, the security model, the Markdown editor, the MCP SDK, backup/restore, and the test infrastructure; replace the fragmented page/record/canvas identity model and the subsystem-shaped navigation.**

---

## 1. Current Product Diagnosis

### 1.1 What Mindora is today

The running product is five sibling surfaces connected by a sidebar:

1. **Documents** — Markdown pages with tags, favorites, hierarchy, revisions, and an editor.
2. **Databases** — separately owned records with typed properties, formulas, relations, rollups, and views.
3. **Canvases** — separately owned boards of cards and edges that can reference pages or database records.
4. **Graph** — a derived, read-only visualization that stitches pages, databases, records, tags, and canvases into nodes.
5. **AI** — a chat drawer over page retrieval, with persistent conversations.

The individual surfaces are functional. The product is not yet coherent because each surface defines its own idea of what a “thing” is.

### 1.2 Concrete evidence from the current product

| Symptom | Observed evidence | Product consequence |
|---|---|---|
| Creation is scattered | “New page” appears in the sidebar quick actions, the Pages section header, the top bar, and the Home hero. Databases and canvases each have their own `+`. | Users do not learn one creation model. The same action has four locations and no contextual meaning. |
| Global tools are duplicated | “AI assistant” in the sidebar and “AI” in the top bar; “Settings” in the sidebar and top bar. | Navigation has no single source of truth. The sidebar is being used as a toolbox and a tree at once. |
| The sidebar is an entity-type warehouse | Pages, Databases, Canvases, Tags, Archive, and AI Conversations are separate sections; Knowledge Graph is a nav row. | The user must classify their intent into an implementation category before browsing. A note and a project are separated by storage shape, not by what the user is doing. |
| Primary navigation starts collapsed | Pages, Databases, and Canvases sections default to closed, so the first screen shows headings rather than the workspace contents. | The app hides the library it is supposed to navigate. |
| Competing view controls | The database screen has a top pill switcher (`Table`, `Board`, …) and a second view-management row (`Table View`, `Board View`, …) controlling the same view family. | Two controls for one concept create anxiety and inconsistent state. |
| Object detail is inconsistent | A page opens as a route; a database record opens as a modal inspector with a different editing surface. | The same conceptual thing feels like two different products. |
| Route vocabulary is inconsistent | The `/search` route renders a breadcrumb ending in “Home”. | Location, title, and navigation state disagree. |
| Responsive controls can be dead | The context-panel toggle exists, but responsive CSS hides the context panel below 1100 px. | A visible control can have no visible effect on tablet/mobile. |
| Graph is a destination rather than a lens | `/graph` is a primary sidebar entry, but it is a read-only projection with no place in the editing workflow. | The graph feels like a demo of relationships rather than a way to work with them. |
| Canvas edges are not knowledge edges | Canvas edges live in `canvas_edges`; graph edges are derived from wikilinks/relations. | The same user gesture (“connect these”) writes different truths depending on the screen. |
| AI retrieval is page-only | Page chunks feed `chunks`/`embeddings`; database records and canvas content are not part of the RAG context even though they are searchable elsewhere. | “AI-native” is narrower than the product’s own knowledge base. |
| Tags are page-only | `page_tags` exists; records have no tag association. | Cross-cutting organization depends on which screen created the item. |
| Home mirrors the sidebar | Home cards repeat favorites, recent pages, databases, and canvases. | Home is an inventory dashboard, not a place to resume or decide. |
| Grouping is stored as a style detail | Canvas group membership is kept inside `style_json` rather than a first-class representation relationship. | The data model is being stretched to express a product concept. |
| Code shape is hard to review | Many services and components are written as extremely dense single-line statements. | Correctness is difficult to audit, diffs are meaningless, and future contributors cannot reason locally. |

### 1.3 What is genuinely good

- **The runtime is real.** SQLite is canonical, the server is local, and the MCP process shares the same database.
- **Security is materially better than the original prototype.** CSP, origin and host restrictions, sanitized Markdown/Mermaid, no `eval`, path containment, attachment allowlists, and credential scrubbing exist.
- **The Markdown editor is a real editor.** TipTap/ProseMirror with Markdown round-tripping, tables, math, tasks, code, diagrams, and attachments is a credible foundation.
- **The database engine is real.** Typed values, a safe formula AST, relations, rollups, views, filters, and CSV are not mock implementations.
- **Backup, restore, migration, and revisions are real.** The project now has a credible data-safety story.
- **The MCP server is real.** It uses the official SDK over stdio and is tested with the SDK client.
- **The visual language is coherent.** The warm-neutral palette, restrained accent, typography, and light/dark modes are already pleasant. The problem is information architecture, not basic CSS taste.

### 1.4 Product verdict

**Mindora is a competent feature suite, not yet a coherent product.**

It feels like six mini-applications sharing a sidebar because it *is* six mini-applications sharing a sidebar. Adding more features will make that worse. The next move must be a unifying model, not another surface.

---

## 2. Current Architecture Diagnosis

### 2.1 Runtime and stack

The stack is appropriate for a local-first single-user application:

```text
React 19 + TypeScript + Vite
  TipTap/ProseMirror, React Flow, Cytoscape, Mermaid
        │
        ▼
Local HTTP API (Express, Zod validation, loopback + Host allowlist)
        │
        ▼
SQLite (node:sqlite, WAL, foreign keys, transactions, revisions)
        ▲
        │
Official MCP SDK server over stdio
```

There is no need to replace the runtime with a different framework, graph database, or cloud backend. The runtime is not the problem.

### 2.2 The structural problem: four identities for one idea

The schema encodes the product fragmentation directly:

- `pages` is the document identity.
- `records` is the structured-data identity, with an optional `page_id`.
- `canvases` + `canvas_nodes` + `canvas_edges` is the spatial identity.
- `databases` + `properties` + `database_views` is the collection identity.
- `wikilinks`, `page_tags`, and `graphService` stitch these together at read time.

The result is that the same conceptual project can exist as a page, a record, a canvas card, a graph node, and an AI source, with different IDs and different capabilities. Cross-links are pointers between identities, not one identity seen many ways.

### 2.3 The structural problem in the frontend

- Navigation state is split across `viewMode`, `activePageId`, `activeDatabaseId`, and `activeCanvasId`.
- Routes are entity-shaped (`/page/:id`, `/database/:id`, `/canvas/:id`, `/graph`) rather than object/view-shaped.
- The database record inspector and the page route are different detail experiences.
- The sidebar encodes storage categories while Home re-encodes them as cards.
- There is no single `ObjectDetail` surface used by every representation.
- Server state is hand-managed with `useState`/`refreshKey` and full bootstrap reloads rather than a query cache with targeted invalidation.

### 2.4 The structural problem in the backend

- `server/services.ts` is one very large service module spanning pages, tags, links, databases, records, formulas, views, canvases, conversations, and search.
- `server/index.ts` is one very large route module.
- `App.tsx` and several view components are extremely large, dense, and difficult to review.
- Domain boundaries are not expressed as modules, even though the data relationships are clear.
- The API exposes resource families rather than a coherent object/search/relation contract.

### 2.5 What should be preserved

- SQLite, `node:sqlite`, WAL, foreign keys, transactions, migrations, revisions, and UUID identity.
- Express + Zod boundary validation and structured errors.
- Security middleware, CSP, Host/Origin restrictions, sanitization, path containment, attachment allowlists, and secret scanning.
- TipTap/ProseMirror with Markdown as the canonical body format.
- The safe formula AST interpreter.
- FTS5 search and BM25 retrieval.
- React Flow, Cytoscape, Mermaid, DOMPurify, and KaTeX.
- The official MCP SDK and shared-service design.
- Backup/restore, Markdown vault export, Obsidian import, and legacy migration.
- Vitest, Playwright, and the isolated temporary SQLite test setup.
- The visual tokens and light/dark foundation.

### 2.6 Architecture verdict

**Do not rewrite the runtime. Replace the identity model and the product shell around it.**

The current database is a set of parallel subsystem stores. The recommended model is one object store with view and link extensions. The current API is a set of subsystem endpoints. The recommended API is object/view/link/search oriented, with compatibility shims during migration.

---

## 3. Recommended Product Identity

### 3.1 The candidate philosophies

| Direction | What it optimizes | Main strength | Main failure mode |
|---|---|---|---|
| **A. Document-first personal knowledge system** | Writing and reading | Low cognitive overhead; excellent editor-first UX | Structured data, canvas, and graph remain bolt-ons; limited differentiation from Obsidian/Craft |
| **B. Block-first universal workspace** | Flexibility | Anything can be composed from blocks | The block tree leaks into every product concern; performance and UX complexity explode; identity is weak |
| **C. Object-centric knowledge environment** | Relationships and reuse | One identity, many representations; natural graph/AI | Abstract types and EAV complexity; steep learning curve if exposed |
| **D. Local-first personal operating system** | Breadth and ownership | Strong local-first story | “OS” justifies unlimited feature scope without resolving product decisions |
| **E. Object-centric, document-first workspace** | Identity + writing | One model for all surfaces, with pages as the default lens | Needs disciplined progressive disclosure to avoid abstract UI |

### 3.2 Evaluation against the required criteria

Legend: **Strong** / **Adequate** / **Weak**.

| Criterion | A Document-first | B Block-first | C Object-centric | D Local-first OS | E Object + document |
|---|---|---|---|---|---|
| Information organization | Adequate | Strong | Strong | Adequate | **Strong** |
| Cognitive overhead | **Strong** | Weak | Adequate | Weak | **Strong** if types stay hidden |
| Ease of learning | **Strong** | Weak | Adequate | Weak | **Strong** |
| Flexibility | Adequate | **Strong** | Strong | Strong | **Strong** |
| Extensibility | Adequate | Strong | **Strong** | Strong | **Strong** |
| Local-first ownership | Strong | Strong | Strong | **Strong** | **Strong** |
| AI integration | Adequate | Adequate | Strong | Adequate | **Strong** |
| Long-term maintainability | **Strong** | Weak | Adequate | Weak | **Adequate–Strong** |
| Data interoperability | **Strong** | Adequate | Adequate | Adequate | **Strong** via Markdown + JSON |
| Complexity | **Low** | Very high | High | Very high | Moderate, with hidden types |

### 3.3 Decision

**Adopt E: an object-centric information model with a document-first interaction model.**

The product promise:

> **Mindora is the local-first place where an idea keeps one identity while you write it, structure it, connect it, arrange it, and ask AI about it.**

Why this is the right decision:

- **It makes the existing capability areas one product.** Documents, collections, graph, canvas, and AI become different lenses over the same objects.
- **It protects the strongest existing experience.** The default object is a page with a title and body; users do not need to understand types to write.
- **It resolves duplication.** A record and a page are not two things; they are one object shown in a table and a detail view.
- **It makes graph and canvas honest.** They are views over relationships and spatial arrangements, not parallel stores.
- **It gives AI the whole knowledge base.** Retrieval can operate over all objects, their properties, and their links.
- **It keeps local-first portability.** Markdown body + JSON metadata + attachments can be exported without a proprietary block tree.
- **It is simpler than block-first in the long run.** The kernel is small: objects, types, properties, links, views. Rich text remains a body format rather than the product’s ontology.

### 3.4 Product principles

1. **Identity before representation.** Create one object; show it many ways.
2. **Documents are the default; structure is optional.**
3. **Views never own data.** A table, board, graph, or canvas is a lens, not a container of truth.
4. **One navigation tree, not one section per entity type.**
5. **AI acts on the current context, not a parallel universe.**
6. **Local-first, explicit cloud.** No silent network or credential behavior.
7. **Progressive disclosure.** Simple by default; types, relations, and view configuration appear when needed.
8. **Every control does one thing.** No duplicate create buttons, no two view switchers, no modal-versus-route split for the same object.
9. **Portable by design.** Markdown body, JSON metadata, real attachments.
10. **Optimize for resumption and retrieval, not dashboards.** The home screen should help a person continue thinking.

### 3.5 Non-goals

Mindora is **not**:

- A general-purpose block-based project-management clone.
- A decorative graph toy.
- A chatbot with a file tree attached.
- A whiteboard app with a notes sidebar.
- A plugin platform (for now).
- A real-time multiplayer CRDT document suite (for now).
- A universal operating system for every information noun.
- A company wiki or team chat product.

These non-goals matter. The object model should be powerful, but the product should stay focused on personal knowledge and lightweight work.

---

## 4. Recommended Information Model

### 4.1 Classification: not every noun is an object

The most important modeling discipline is deciding what deserves identity.

| Category | Things | Rule |
|---|---|---|
| **Independent knowledge identity** | Workspace, Object, Type, Collection (as an Object), Tag, Attachment, Conversation | Has an ID and can be referenced. Not all are “knowledge objects.” |
| **Representation** | View, ViewItem, ViewEdge | Describes how objects are shown or arranged. Never owns the underlying object. |
| **Metadata** | ObjectAlias, ObjectTag, settings, AI usage | Describes or indexes another entity. |
| **Relationship** | Link (reference/relation/embed), parent hierarchy | Connects identities. |
| **Derived** | Chunks, embeddings, FTS rows, backlinks, formula/rollup results, graph projection | Rebuildable from canonical data. |

**Collection is an Object.** A collection is a normal object of the built-in type `Collection` that groups views over a subject type. This makes it linkable, mentionable, nestable, searchable, and visible on a canvas without inventing a second polymorphic reference system. Views remain representations, not objects.

**Tags, views, view items, view edges, links, attachments, messages, revisions, and embeddings are not Objects.** They have identity where needed, but they are not knowledge entities that should appear in every picker and graph by default.

This answers the “do not turn every noun into a table” warning: the object kernel is small, and the extension tables are 1:1 subtypes or representation joins, not a universal EAV for everything.

### 4.2 Canonical entities

| Entity | Key fields | Notes |
|---|---|---|
| **workspaces** | `id`, `name`, `description`, `icon`, timestamps, `revision` | Tenant/container. Not an object. |
| **objects** | `id`, `workspace_id`, `type_id`, `title`, `body_md`, `icon`, `cover_attachment_id`, `parent_id`, `created_at`, `updated_at`, `archived_at`, `revision` | The single knowledge identity. |
| **types** | `id`, `workspace_id`, `name`, `icon`, `color`, `body_template_md`, `is_builtin`, timestamps | Schema/blueprint. Not an object. |
| **properties** | `id`, `type_id`, `name`, `kind`, `config_json`, `sort_order`, timestamps | A property belongs to one type. |
| **property_values** | `object_id`, `property_id`, `value_json`, `value_text`, `value_number`, `value_date`, `value_bool`, `updated_at` | Typed shadow columns make filtering/sorting indexable. PK `(object_id, property_id)`. |
| **links** | `id`, `from_object_id`, `to_object_id` nullable, `property_id` nullable, `kind` (`reference`, `embed`, `relation`), `raw_target`, `target_heading`, `alias`, `created_at` | One connection model for body references and typed relations. Dangling references keep `raw_target`. |
| **collections** | `object_id` PK/FK, `subject_type_id`, timestamps | 1:1 extension of an object of type Collection. |
| **views** | `id`, `workspace_id`, `host_object_id` nullable, `name`, `kind`, `subject_type_id` nullable, `query_json`, `config_json`, `position`, timestamps | A lens. `host_object_id` null means a workspace-level view. |
| **view_items** | `id`, `view_id`, `kind` (`object`, `frame`, `attachment`, `text`), `object_id` nullable, `attachment_id` nullable, `title`, `content`, `x`, `y`, `width`, `height`, `style_json`, `sort_order`, timestamps | Canvas placements, graph positions, pinned/manual order. Exactly one target for object/attachment kinds. |
| **view_edges** | `id`, `view_id`, `from_item_id`, `to_item_id`, `kind` (`annotation`), `label`, `style_json`, `created_at` | Visual-only edges. Knowledge edges live in `links`. |
| **tags** | `id`, `workspace_id`, `name`, `normalized`, `color`, `created_at` | Metadata, not objects. |
| **object_tags** | `object_id`, `tag_id`, `source` (`manual`/`content`), `created_at` | Many-to-many. |
| **attachments** | `id`, `workspace_id`, `file_name`, `mime_type`, `size`, `sha256`, `storage_key`, `created_at` | Blob metadata. Bytes live on disk. |
| **object_aliases** | `object_id`, `alias`, `normalized`, `source`, `created_at` | Rename/import history and wikilink resolution. |
| **object_revisions** | `id`, `object_id`, `revision_number`, `snapshot_json`, `label`, `created_at` | Full recoverable snapshots with retention policy. |
| **conversations** | `id`, `workspace_id`, `title`, `provider`, `model`, `context_scope_json`, timestamps | AI history. Not an object. |
| **messages** | `id`, `conversation_id`, `role`, `content`, `citations_json`, `metadata_json`, provider/model/token fields, `created_at` | Citation payloads reference object IDs. |
| **chunks** | `id`, `object_id`, `workspace_id`, `chunk_index`, `heading`, `content`, `content_hash`, timestamps | Derived from object title/body/property digest. |
| **embeddings** | `chunk_id` PK/FK, `provider`, `model`, `dimensions`, `vector_json`, `content_hash`, `created_at` | Cached semantic index. |
| **settings**, **schema_migrations**, **backup_metadata** | Key/value and bookkeeping | Operational. |

### 4.3 Canonical relationship diagram

```mermaid
erDiagram
  WORKSPACES ||--o{ OBJECTS : owns
  WORKSPACES ||--o{ TYPES : defines
  WORKSPACES ||--o{ COLLECTIONS : contains
  WORKSPACES ||--o{ VIEWS : contains
  WORKSPACES ||--o{ TAGS : owns
  WORKSPACES ||--o{ ATTACHMENTS : stores
  WORKSPACES ||--o{ CONVERSATIONS : keeps

  TYPES ||--o{ PROPERTIES : declares
  OBJECTS }o--|| TYPES : has
  OBJECTS ||--o{ PROPERTY_VALUES : holds
  PROPERTIES ||--o{ PROPERTY_VALUES : fills

  OBJECTS ||--o{ LINKS : source
  OBJECTS ||--o{ LINKS : target
  PROPERTIES ||--o{ LINKS : types

  OBJECTS ||--o| COLLECTIONS : extends
  COLLECTIONS ||--o{ VIEWS : groups
  OBJECTS ||--o{ VIEWS : hosts
  TYPES ||--o{ VIEWS : subjects

  VIEWS ||--o{ VIEW_ITEMS : places
  OBJECTS ||--o{ VIEW_ITEMS : shown_as
  ATTACHMENTS ||--o{ VIEW_ITEMS : shown_as
  VIEWS ||--o{ VIEW_EDGES : annotates
  VIEW_ITEMS ||--o{ VIEW_EDGES : from
  VIEW_ITEMS ||--o{ VIEW_EDGES : to

  OBJECTS ||--o{ OBJECT_TAGS : tagged
  TAGS ||--o{ OBJECT_TAGS : associates
  OBJECTS ||--o{ OBJECT_ALIASES : known_as
  OBJECTS ||--o{ OBJECT_REVISIONS : versions
  OBJECTS ||--o{ CHUNKS : indexed
  CHUNKS ||--o| EMBEDDINGS : embeds

  ATTACHMENTS }o--o| OBJECTS : cover_or_embed
  CONVERSATIONS ||--o{ MESSAGES : contains
```

### 4.4 The ten questions, answered concretely

**1. Is a database record fundamentally different from a page?**  
No. Both are objects. A “record” is an object displayed as a row in a collection view; a “page” is an object displayed in document detail. The type and view may differ, not the identity. The old `records.page_id` pointer is eliminated by merging the two identities.

**2. Should every object have a document/body?**  
Every object has an optional Markdown body field (`body_md`), which may be empty. A task may have only properties and no prose; a project may have a long body. The detail surface always allows writing a body. Collections and other objects are not required to use it. This is one schema, not two classes of object.

**3. Can an object have multiple representations?**  
Yes. The same object can appear as a table row, board card, gallery tile, calendar event, timeline entry, graph node, canvas card, search result, or AI citation. Views never copy the object.

**4. Can a document be part of a collection without being owned by that collection?**  
Yes. Collections are views/query containers. Membership is derived from the subject type and filters, or optionally pinned through `view_items`. A collection has no ownership column on objects. Deleting a collection never deletes its member objects.

**5. Can the same object appear in multiple views?**  
Yes. An “Active Projects” board, a “All Projects” table, a “Q4” calendar, and a “System map” canvas can all show the same Project object. Editing it in one view updates all others.

**6. How should relationships work?**  
Typed directed links. A property of kind `relation` defines a named link (for example `Tasks`, `Owner`, `Related`). Each link has a source, a target, and optionally the property that gives it meaning. Cardinality and inverse behavior are property configuration. Backlinks are derived by querying incoming links. A body wikilink is a `reference` link with no property. An embed is an `embed` link. Hierarchy is a separate single-parent containment relationship on `objects.parent_id`.

**7. How should objects be referenced across the entire application?**  
By stable object ID in storage and URLs. Titles are display attributes. Markdown keeps `[[Title]]` for portability, but the link table stores the resolved `to_object_id` and the raw target. Alias resolution uses current title first, then `object_aliases`. Canvas items, AI citations, messages, and backups use object IDs.

**8. How should object identity survive renaming, moving, importing, and exporting?**  
- Rename: ID unchanged; old title recorded as an alias; displayed title updates everywhere. Raw wikilink text may be rewritten for readability while the resolved ID remains.
- Move: `parent_id` changes; ID unchanged.
- Import: preserve IDs when possible; otherwise create new IDs and rewrite every reference transactionally, preserving source IDs as aliases.
- Export: include `mindora_id` in frontmatter/JSON. Markdown alone is a readable projection, not the only backup.
- Merge: if an imported record and page represent the same thing, merge into one object and record both legacy IDs as aliases in a `legacy_ids` map or alias source.

**9. How should Markdown fit into this model?**  
Markdown is the canonical portable body format, not the canonical identity or property store. YAML frontmatter is preserved on export and import. Structured properties live in SQLite. The editor round-trips Markdown. Wikilinks, embeds, code fences, tables, and math are preserved. A Markdown file without Mindora metadata can be imported as a new object of the default Page type.

**10. How should external files and attachments work?**  
Attachments are blob metadata, not knowledge objects. A workspace owns attachment rows; bytes are stored under a content-derived key (SHA-256) with reference counting. An object may use an attachment as an icon, cover, property value, or body embed. Markdown export rewrites references to relative attachment paths and includes the files. MIME allowlists, size limits, and path containment apply. Deleting an attachment requires checking references. A canvas may show an attachment card through a `view_items.attachment_id` target, but it does not become an Object.

### 4.5 Ownership and lifecycle rules

- A **workspace** owns objects, types, collections, views, tags, attachments, conversations, and settings.
- An **object** owns its body, property values, outgoing links, aliases, revisions, and chunks. It does **not** own incoming links or other objects that reference it.
- A **collection** owns its views. It does **not** own the objects those views return.
- A **view** owns its layout items and annotation edges. It does **not** own the objects or attachments placed in it.
- Deleting an object: remove its outgoing links, set incoming link targets to null while preserving raw targets, remove relation values, reparent children (or block deletion if policy requires), cascade its views if it is a collection host, and keep attachments unless unreferenced.
- Deleting a collection object: cascade its views and layout items; member objects and their values remain.
- Deleting a view: delete its layout items and annotation edges; objects remain.
- Deleting a type: restrict while objects or properties exist; require an explicit migration target.
- Deleting a tag: remove associations only.
- Deleting an attachment: restrict if referenced, or require explicit replacement.

### 4.6 Sample records

```json
{
  "object": {
    "id": "018f7c3a-7b2e-7c4a-9f10-1b2c3d4e5f60",
    "workspaceId": "ws-01",
    "typeId": "type-project",
    "title": "Mindora v2",
    "bodyMd": "# Vision\n\nOne object, many lenses.\n",
    "icon": "🧠",
    "parentId": null,
    "archivedAt": null,
    "revision": 12,
    "properties": {
      "Status": "In progress",
      "Owner": ["018f7c3a-7b2e-7c4a-9f10-aaaaaaaaaaaa"],
      "Due": "2026-12-20",
      "Tags": ["product", "local-first"]
    }
  },
  "collection": {
    "objectId": "018f7c3a-7b2e-7c4a-9f10-bbbbbbbbbbbb",
    "type": "Collection",
    "title": "Projects",
    "subjectTypeId": "type-project",
    "views": [
      { "id": "view-projects-table", "name": "Table", "kind": "table", "query": { "sorts": [{ "property": "Updated", "direction": "desc" }] } },
      { "id": "view-projects-board", "name": "Board", "kind": "board", "query": { "filters": [{ "property": "Status", "operator": "not_equals", "value": "Done" }] }, "config": { "groupBy": "Status" } },
      { "id": "view-projects-graph", "name": "Relations", "kind": "graph", "query": {}, "config": { "depth": 1 } },
      { "id": "view-projects-canvas", "name": "Planning canvas", "kind": "canvas", "query": {}, "config": { "viewport": { "x": 0, "y": 0, "zoom": 1 } } }
    ]
  },
  "link": {
    "id": "link-01",
    "fromObjectId": "018f7c3a-7b2e-7c4a-9f10-1b2c3d4e5f60",
    "toObjectId": "018f7c3a-7b2e-7c4a-9f10-cccccccccccc",
    "propertyId": "prop-tasks",
    "kind": "relation",
    "rawTarget": null,
    "createdAt": 1766900000000
  },
  "viewItem": {
    "id": "item-01",
    "viewId": "view-projects-canvas",
    "kind": "object",
    "objectId": "018f7c3a-7b2e-7c4a-9f10-1b2c3d4e5f60",
    "x": 120,
    "y": 80,
    "width": 260,
    "height": 140,
    "style": { "color": "#ffffff" }
  },
  "annotationEdge": {
    "id": "edge-01",
    "viewId": "view-projects-canvas",
    "fromItemId": "item-01",
    "toItemId": "item-02",
    "kind": "annotation",
    "label": "depends on (visual only)",
    "style": { "strokeDasharray": "4 4" }
  },
  "attachment": {
    "id": "att-01",
    "workspaceId": "ws-01",
    "fileName": "architecture.png",
    "mimeType": "image/png",
    "size": 12345,
    "sha256": "9f2c…",
    "storageKey": "blobs/9f2c…"
  }
}
```

---

## 5. Application Information Architecture

### 5.1 Navigation layers

Mindora needs four explicitly different navigation layers, not one sidebar that tries to do all four:

| Layer | Purpose | Examples |
|---|---|---|
| **Global** | Move between the workspace and its top-level mental modes | Workspace switcher, Home, Library, Search/Command, Settings |
| **Workspace** | Browse everything the workspace contains | The object tree, pinned items, recent items, archive |
| **Object** | Move within one identity and its representations | Breadcrumbs, object title, view tabs, favorite, more menu |
| **Contextual** | Act on what is currently selected | Outline, backlinks, properties, “appears in”, AI panel |

The current sidebar mixes all four layers. The proposed shell assigns each thing to exactly one layer.

### 5.2 Current vs proposed navigation

| Current | Problem | Proposed |
|---|---|---|
| Sidebar quick actions + Pages `+` + topbar `+` + Home `New page` | Four creation paths | One `+ New` menu; `New record` inside collections; `Add card` inside canvases |
| Separate Pages, Databases, Canvases, Tags, AI Conversations sections | Storage-type navigation | One **Library** tree containing objects and collections; smart sections for pinned/recent; archive at the bottom |
| Knowledge Graph as a sidebar destination | A lens treated as a place | Graph is a view type available from a collection/workspace view switcher |
| AI assistant in sidebar and topbar | Duplicate entry | One contextual **AI** control in the topbar and one keyboard shortcut; conversation history lives inside the panel |
| Settings in sidebar and topbar | Duplicate entry | One Settings control in the sidebar footer or topbar overflow, not both |
| Home cards mirror sidebar categories | Home is an inventory | Home is a resume/capture surface, with one recent stream and pinned objects |
| Database has two view switchers | Competing controls | One view tab row; view management lives in a `⋯` menu |
| Page route vs record modal | Two detail experiences | One `ObjectDetail` component used as a full page and as a side peek |
| `/search` breadcrumb says Home | Route and label disagree | Search is an overlay; `/search` is a full results page with a Search breadcrumb |

### 5.3 Proposed global structure

```text
Mindora
├── Workspace switcher
├── Search / Command                    (Cmd/Ctrl+K)
├── + New                               (one menu)
├── Home
├── Library                             (one object tree)
│   ├── Object: anything
│   │   └── Child objects…
│   ├── Object: Collection “Projects”
│   │   └── Views: Table · Board · Graph · Canvas
│   └── Object: Collection “Reading list”
├── Pinned                              (smart group)
├── Recent                              (smart group)
├── Archive                             (smart group, footer)
└── Settings                            (modal)
```

AI is not in this tree. It is a contextual panel and a command surface available from anywhere.

### 5.4 Destinations: what exists and why

| Destination | Exists? | Reason | Entry points |
|---|---|---|---|
| **Home** | Yes | Resume work, capture an idea, discover recent objects | Sidebar, logo |
| **Library** | Yes | Browse the complete workspace tree | Sidebar |
| **Search results** | Yes, secondary | Full-page results when the palette is not enough | Enter from command palette, `Cmd+Shift+F` |
| **Object detail** | Yes, content destination | Read/write one object, its properties, relations, and appearances | Any representation, search, link |
| **Collection** | Yes, content destination | A named object that groups views over a subject type | Library tree, search, link |
| **View** | Yes, state of a collection or workspace | Table/board/gallery/calendar/timeline/graph/canvas configurations | View tabs, URL |
| **Graph** | No, a view | A relationship lens over a query | View switcher, command |
| **Canvas** | No, a view | A spatial lens over a query | View switcher, command |
| **Tags** | No, a filter | Cross-cutting metadata | Library/search filter, object tag row |
| **Favorites / Recent / Archive** | No, smart groups | Saved retrieval, not entities | Sidebar smart groups |
| **AI conversations** | No, history inside AI | Conversation transcript is not a workspace object | AI panel history menu |
| **Settings** | Yes, modal | Global configuration | One control |
| **Workspace switcher** | Yes, control | Change data scope | Sidebar top |

### 5.5 Sidebar concept

```text
┌─────────────────────────────────────┐
│ ◉ Mindora                 ⌄         │
│   Personal workspace                │
│                                     │
│ ⌕ Search or command…       ⌘K       │
│ + New                            ⌄  │
│                                     │
│ ▣ Home                              │
│ ▤ Library                           │
│   ▸ Projects                        │
│     • Mindora v2                    │
│     • Q4 planning                   │
│   ▸ Notes                           │
│     • Meeting 2026-12-10             │
│     • Architecture thoughts         │
│   ▸ Reading list                    │
│                                     │
│ ★ Pinned                            │
│   • Mindora v2                      │
│   • Projects · Board                │
│                                     │
│ ◷ Recent                            │
│   • Architecture thoughts           │
│   • Q4 planning                     │
│                                     │
│                                     │
│ ⚙ Settings            ⌂ 2 items     │
└─────────────────────────────────────┘
```

Rules:

- The tree contains objects, not storage tables. A Collection is an object with a collection icon.
- Views are not tree nodes. Opening a Collection shows its views as tabs.
- The tree can be collapsed, searched, and dragged to reparent objects.
- Pinned and Recent are smart groups; they disappear when empty.
- Tags are not a tree section. Tag chips appear in object detail, search filters, and collection filters.
- Archive is a footer smart group.
- AI is not a tree section.
- The sidebar is resizable and collapses to an icon rail on narrow screens.

### 5.6 The creation experience

There is one creation entry point in the shell:

```text
[ + New ]
   ├── Page                       (default type)
   ├── Recent type…               (Project, Task, Person, …)
   ├── Collection                 (an object that groups views)
   └── Capture to Home            (quick note without opening a route)
```

Inside a collection, `+ New record` creates an object of the collection’s subject type and opens it as a side peek. Inside a canvas, `Add card` offers:

```text
Add to canvas
  ├── Link existing object…
  ├── Create new object…
  ├── Sticky note        (view-only text item)
  ├── Frame              (view-only group)
  └── Attachment…
```

Rules:

- New objects open with the title selected and the body focused.
- The URL changes to the object immediately; no modal-within-modal creation.
- The `+` in a collection means “new record in this collection,” not “new page.”
- No other “New page” button exists in the shell.
- Quick capture from Home creates a Page and leaves it in the recent stream; it does not navigate away unless the user opens it.

### 5.7 Search and command palette

One search service powers both the palette and the full results page.

```text
┌──────────────────────────────────────────────────────┐
│ ⌕  Search objects, properties, tags or run a command… │
├──────────────────────────────────────────────────────┤
│ Recent                                                │
│   Architecture thoughts                               │
│   Projects · Board                                    │
│ Actions                                               │
│   New page                                            │
│   New collection                                       │
│   Open graph view                                      │
│ Objects                                               │
│   Mindora v2          Project · updated 2m ago         │
│ Collections                                           │
│   Projects            Collection · 12 objects          │
│ Tags                                                  │
│   #local-first                                          │
└──────────────────────────────────────────────────────┘
```

Rules:

- `Cmd/Ctrl+K` opens it everywhere.
- Arrow keys move, Enter opens, Escape closes.
- Typing searches object titles and bodies, collection names, property text, tags, and record values.
- Result rows show type, updated time, and a short match excerpt.
- Enter on a query with no exact result offers “Search all results,” not silent object creation.
- Recent searches are stored locally and can be cleared.
- The full `/search` page adds filters for type, tag, collection, and date.

### 5.8 URL map

| Current | Proposed |
|---|---|
| `/` | `/` Home |
| `/home` | `/` (redirect) |
| `/page/:id` | `/object/:id` (page is a type/default detail) |
| `/database/:id` | `/object/:collectionId/:viewId?` or `/object/:collectionId?view=:viewId` |
| `/database/:id?record=:recordId` | `/object/:collectionId?peek=:objectId` |
| `/canvas/:id` | `/view/:viewId` (canvas view; may be hosted by a collection or workspace) |
| `/graph` | `/view/:viewId` (graph view) or `/objects/graph` workspace view |
| `/search` | `/search?q=…` (full results; palette remains the primary UI) |
| `/settings` | `/settings` modal route or top-level settings page |

Legacy routes should redirect for at least one release so existing bookmarks and links do not break.

### 5.9 Keyboard model

| Shortcut | Action |
|---|---|
| `Cmd/Ctrl+K` | Search / command palette |
| `Cmd/Ctrl+N` | New object (default Page) |
| `Cmd/Ctrl+Shift+N` | New collection |
| `Cmd/Ctrl+P` | Quick open (same search, objects only) |
| `Cmd/Ctrl+Enter` | Ask AI about current context |
| `Cmd/Ctrl+B / I / U` | Inline formatting |
| `Cmd/Ctrl+Z / Shift+Z` | Undo / redo |
| `Cmd/Ctrl+S` | Flush pending save |
| `/` | Slash commands in the editor |
| `[[` | Wikilink autocomplete |
| `Esc` | Close palette, side peek, or AI panel |
| `Alt+1…6` | Switch view tab within a collection |
| `G then H` | Go home (optional, discoverable) |

Do not invent a vim layer. Keyboard-first means every mouse action has a discoverable keyboard equivalent, not that users must memorize chords.

### 5.10 Responsive behavior

- **Desktop ≥1200 px:** sidebar + main + context panel; AI panel is a right sheet.
- **Tablet 768–1199 px:** sidebar collapses to a rail or drawer; context panel becomes a sheet accessible from a real button; AI is a full-height right sheet.
- **Mobile <768 px:** single column; sidebar is a drawer; topbar has back, title, search, AI; bottom action bar has Search, New, and AI. Object detail is a full route. Side peek becomes full-page navigation. Collection views switch to list/card-friendly layouts; table horizontally scrolls inside its own region.
- Do not hide a control’s target with CSS. If a control is visible, its result must be visible or the control must not exist at that breakpoint.

---

## 6. Main User Workflows

### 6.1 Capture → develop → connect

**Intent:** “I have an idea and want to keep it without deciding where it belongs.”

1. Press `Cmd/Ctrl+N` or `+ New → Page`.
2. Title the object; write in the body.
3. Add a property or relation when useful (`Owner`, `Project`, `Status`).
4. Link to another object with `[[` or a relation property.
5. The object appears in Recent, in any matching collection, in the graph, and in AI context.
6. Open the same object from any lens; edits are the same object.

This is the core loop. It must be faster than deciding between “page,” “database row,” and “canvas card.”

### 6.2 Structured project loop

**Intent:** “I run a project with tasks and need both prose and structure.”

1. Create a Project object with a body (vision, decisions) and properties (Status, Owner, Due).
2. Create a Tasks collection whose subject type is Task.
3. A Task object links to the Project through a `Project` relation property.
4. Project detail shows related Tasks (rollup counts/status) and the Task board.
5. The Tasks collection has Table, Board, Calendar, Graph, and Canvas views.
6. The Project appears as one node in the workspace graph, with Task edges.
7. AI can summarize the project, extract tasks from the body, and update properties after confirmation.

### 6.3 Research → organize → synthesize

**Intent:** “I collect sources and need to turn them into a synthesis.”

1. Import an Obsidian vault or Markdown files.
2. Imported notes become Page objects; folders become parent objects; frontmatter tags become tag associations; wikilinks become links.
3. Create a Source type with properties (Author, URL, Status, Rating).
4. Convert selected notes to Source objects (type change with confirmation) or create a Sources collection over Page + tags.
5. Write a Synthesis object with body and relation links to sources.
6. Ask AI with context chips for the synthesis and selected sources; citations point to object IDs and headings.
7. The graph shows source clusters; the canvas can lay out the argument visually.

### 6.4 Spatial planning on a canvas

**Intent:** “I need to arrange ideas and see dependencies.”

1. Open a Collection’s Canvas view (or a workspace-level canvas view).
2. Add existing objects to the canvas or create new ones.
3. Move, resize, frame, and annotate.
4. Draw a connection and choose:
   - **Relation** → pick a relation property; a canonical `links` row is created.
   - **Annotation** → a view-only `view_edges` row is created.
5. The canvas persists layout per view; the objects keep their identity.
6. Switch to Graph view to see the canonical relations only, or to Table to edit properties.
7. Open any card as a side peek or full object page.

### 6.5 Retrieval and resumption

**Intent:** “I know I wrote something; find it and continue.”

1. Open Home; see Continue (recent objects), Pinned, and a capture box.
2. `Cmd/Ctrl+K`; type a title, phrase, tag, or property.
3. Results group by Objects, Collections, Tags, and Actions.
4. Open the object; the last view and scroll position are restored where practical.
5. Ask AI about the object or selection with visible context chips.
6. Pin the object or a view if it should stay on Home.

### 6.6 Recovery and repair

**Intent:** “Something went wrong; do not lose my work.”

1. Autosave shows `Unsaved`, `Saving`, `Saved`, `Conflict detected`, or `Save failed`.
2. A failed save keeps a local recovery draft.
3. A revision conflict shows both versions and offers review/merge, not silent overwrite.
4. Version history restores a prior snapshot transactionally.
5. Complete backup/restore and Markdown vault export remain available from Settings.

---

## 7. Editor, Database, Graph, and Canvas Relationship

### 7.1 The core rule

> **Objects carry truth. Views carry presentation. Links carry relationships. Layout carries space.**

- The **object** is the identity and the canonical values (title, body, properties, links).
- The **editor** is the default representation of the object’s body.
- The **database/collection** is a structured representation of a set of objects.
- The **graph** is a relational representation of objects and links.
- The **canvas** is a spatial representation of objects and view-only annotations.
- The **AI** is a contextual capability over the current object/view/selection.

### 7.2 Representation matrix

| Representation | Reads | Writes | Persists |
|---|---|---|---|
| Object detail / editor | Title, body, properties, links, backlinks | Body/title/properties/links | Object, revisions, links |
| Table view | Objects matching query + selected properties | Scalar property cells, new objects | Property values, links |
| Board view | Same objects grouped by a property | Group property, drag between groups | Property values |
| Gallery/list/calendar/timeline | Same objects | Scalar properties, open detail | Property values |
| Graph view | Objects + links (± tags/collections) | Optional relation creation after confirmation | Links, view item positions |
| Canvas view | Objects + attachments + frames | Layout, annotation edges, relation edges | View items, view edges, links |
| AI panel | Current context + retrieval | Proposed object/body/property/link changes | Messages, usage, accepted changes |

### 7.3 Rules for synchronization and ownership

1. **One object, one row.** A Project in a table and a Project card on a canvas have the same `object_id`.
2. **Only object detail edits the body.** Collection cells edit properties; canvas cards are summaries; graph inspector is read-only by default. This prevents accidental body edits from a spreadsheet.
3. **View configuration is owned by the view.** Filters, sorts, visible properties, board grouping, calendar date property, graph depth, and canvas viewport live in `views.config_json`/`query_json`.
4. **View layout is owned by the view.** Canvas geometry and graph positions live in `view_items`; annotation edges in `view_edges`.
5. **Deleting a view never deletes an object.**
6. **Deleting an object never leaves dangling view items.** Foreign keys null or cascade representation rows.
7. **Every representation can open the canonical object.** A row, card, graph node, canvas card, search result, and citation all lead to the same detail.
8. **Cross-view updates propagate through invalidation.** After a mutation, the API emits a change event; open views invalidate their queries. The editor uses revisions to avoid clobbering.
9. **No duplicated content.** A canvas card does not own a copy of the page text. A database row does not own a second title.
10. **Collection membership is a query, not ownership.** Manual pins are stored as view items but do not transfer ownership.

### 7.4 Canvas edge semantics

Canvas connection must ask what kind of connection it is:

```text
Connect A → B
  ○ Relation: [Tasks ▾]        creates a canonical link
  ○ Annotation only           visual edge, not knowledge
```

- **Relation edges** are rendered from `links`; they appear in the graph and backlinks.
- **Annotation edges** are rendered from `view_edges`; they are dashed/secondary and clearly labeled “visual only.”
- The canvas inspector shows the distinction and lets the user promote an annotation to a relation.
- This resolves the current contradiction where a canvas connection and a graph edge are different truths.

### 7.5 Graph semantics

The graph is not a decorative backlink cloud:

- It is a query over a collection or workspace: objects filtered by type/tag/relation/query.
- Nodes are objects; edges are links, with property labels.
- Selecting a node opens a side peek inspector with type, properties, backlinks, and “open object.”
- Local depth expands the neighborhood.
- Dragging a node persists its position per graph view.
- Optional relation creation from the graph is a confirmed action, not a silent edit.
- An accessible list/table alternative is always available.

### 7.6 Example: one Project across every surface

```text
Project object “Mindora v2”
  ├─ Document view: vision, decisions, body
  ├─ Properties: Status, Owner, Due, Tags
  ├─ Relations: Tasks → 4 Task objects, Sources → 3 Source objects
  ├─ Table view: row in Projects collection
  ├─ Board view: card in “In progress”
  ├─ Graph view: node with Task/Source edges
  ├─ Canvas view: card connected to “Q4 roadmap”
  └─ AI: retrieved as evidence; context chip “Mindora v2”
```

No copy exists. Every representation resolves to the same `object_id`.

### 7.7 What this removes

- The separate record/page dual identity.
- The record inspector as a parallel product.
- Graph and canvas as top-level sibling apps.
- Canvas group membership in `style_json`.
- Database view controls duplicated in two toolbars.
- AI retrieval that ignores non-page knowledge.
- Tags that apply to only one entity kind.

---

## 8. AI Interaction Model

### 8.1 Current assessment

The current AI is a credible engineering implementation: real provider adapters, streaming, cancellation, citations, persisted conversations, inline transforms, and honest errors. Product-wise it is still a **chat drawer**:

- It is opened from two places and lives beside the app rather than inside the current task.
- Context is mostly “active page + retrieval,” with a current-page checkbox and local-only toggle.
- Database records and canvas items are not in the retrieval corpus.
- There is no visible context preview beyond a small privacy line.
- AI cannot operate on a collection, a graph selection, or a canvas arrangement except through MCP tools outside the UI.
- The sidebar lists AI conversations as if they were documents.
- Conversation history is a separate mental space from the object being edited.

### 8.2 Principles

1. **AI is a capability, not a destination.** There is one AI panel, available from every surface, with no sidebar tab.
2. **Context is visible.** The panel shows chips for the current object, selection, view, pinned objects, and tags. Nothing hidden is sent.
3. **Local-first by default where possible.** The provider and privacy mode are always visible. `Local only` forces Ollama.
4. **Read by default; write with confirmation.** AI proposes diffs and object changes; the user accepts or rejects.
5. **Use the same services as the UI and MCP.** No shadow data access.
6. **Cite objects and locations.** Citations resolve to object IDs and headings/properties, not ambiguous titles.
7. **Do not turn the product into a chatbot.** The primary surface remains the object; AI is summoned in context.

### 8.3 Context model

```text
┌ Mindora AI ────────────────────────────────┐
│ Context: [Mindora v2 ×] [Selection ×]       │
│          [Projects · Board ×] [+ Add]        │
│ Provider: Ollama · local      ○ Cloud       │
├─────────────────────────────────────────────┤
│ Ask, or give an instruction…                │
│                                             │
│ [Summarize] [Find connections] [Extract tasks]│
│ [Update properties…] [Create from this…]     │
└─────────────────────────────────────────────┘
```

Automatic context (shown, removable):

- Active object (title, type, properties, body excerpt).
- Current text selection, if any.
- Current view query (collection, filters, visible properties) as a description, not a dump of every row.
- Pinned objects explicitly added.
- Tags in scope.

Explicit context:

- `@` object mention.
- `#` tag.
- `view` chip for the current collection/view.
- `workspace` toggle for broad retrieval.
- Attachment chips when relevant.

Rules:

- Show the exact scope before sending.
- A cloud provider indicator is mandatory when any context leaves the machine.
- `Local only` disables cloud providers and uses Ollama.
- No silent provider switching on failure. Show the error and let the user choose.
- Context preview expands to show which sources will be used.

### 8.4 Actions

| Mode | Examples | Writes? | Confirmation |
|---|---|---|---|
| **Ask** | “What did we decide about the storage model?” | No | None |
| **Transform selection** | Improve, rewrite, shorten, outline, translate | Editor only | Diff accept/reject |
| **Summarize** | Object, collection view, canvas selection | No | None |
| **Connect** | “Find related objects and suggest links” | Links | Review list |
| **Organize** | “Set Status to Done for tasks linked here” | Property values | Diff/preview |
| **Create** | “Create 5 tasks from this note in Tasks and link them” | Objects + links | Review created items |
| **Plan spatially** | “Arrange these 12 objects into a dependency canvas” | View items | Accept layout |
| **Query** | “How many active projects by owner?” | No | Uses collection query service |
| **Update body** | “Add a decision log section” | Body | Diff |

The AI must use the same object/property/link services as the UI. It must not write raw SQL or bypass validation.

### 8.5 Permission and safety model

- Read-only tools run automatically within the visible context.
- Writes are proposals first: body diffs, property diffs, link additions, object creations.
- Destructive actions (delete object, delete view, bulk archive) require explicit confirmation with a count.
- Bulk operations show affected objects and a summary.
- AI cannot change workspace membership or security settings.
- AI cannot read objects outside the context scope unless the user adds a workspace-wide scope.
- Provider keys remain server-session/environment only.
- Failures are shown; no fake local synthesis is presented as model output.

### 8.6 Retrieval model

```text
Object (title + body + property digest + tags)
        │
        ▼
Heading-aware chunks + property summary chunks
        │
        ├── FTS5 BM25 ──────────────┐
        ├── optional embeddings ───┤
        └── link-aware expansion ──┤
                                   ▼
                       Reciprocal Rank Fusion
                                   │
                                   ▼
                 Object-scoped evidence + citations
```

- Index objects, not only pages.
- Include a compact property digest so AI can answer “which projects are overdue?” with a query tool rather than guessing from body text.
- For aggregate questions, call the collection query service; do not dump every row into the prompt.
- Citations include object ID, title, heading/property, chunk ID, and excerpt.
- Graph expansion follows real links.
- Embedding cache invalidates by content hash/provider/model.
- If no embedding provider is configured, label retrieval lexical BM25.

### 8.7 Conversation placement

- The AI panel is a right sheet or bottom command bar, not a route.
- History is a dropdown/search inside the panel.
- Conversations are workspace-scoped activity, not objects in the library.
- A conversation may be linked to an object from its context chips, but it is not a child of that object.
- Messages persist and can be edited/regenerated/deleted.
- The panel remembers the last scope per workspace, but never silently reuses it across workspaces.

### 8.8 What AI should not do

- It should not be the primary navigation destination.
- It should not replace search.
- It should not silently send workspace content to a cloud provider.
- It should not answer from invented workspace sources.
- It should not create duplicate objects when a record/page already exists.
- It should not update properties without a visible diff.
- It should not be used to justify a “chat-first” interface.

---

## 9. Home and Workspace Experience

### 9.1 Current Home

The current Home is a hero plus four cards:

- Pinned & favorites
- Recently updated
- Databases
- Canvases

It is visually clean but conceptually an inventory dashboard. It repeats the sidebar’s storage categories, offers no quick capture, no “resume what I was doing,” no AI entry point, and no explanation of how the product’s pieces relate. A user who opens Mindora after a week sees a list of objects but not a next action.

### 9.2 Proposed Home

Home should answer four questions immediately:

1. **What was I doing?** → Continue
2. **What matters now?** → Pinned
3. **What can I do right now?** → Capture / Ask / Create
4. **How do I find something?** → Search

```text
┌──────────────────────────────────────────────────────────────────────┐
│  Mindora · Personal workspace                      ⌘K Search   ⚙      │
├──────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  Good afternoon.                                                     │
│  What do you want to think through?                                   │
│                                                                      │
│  ┌────────────────────────────────────────────────────────────────┐  │
│  │ Write a note, ask AI, or paste a link…                          │  │
│  │  [+] attach object     [Note] [Ask AI] [New Project ⌄]          │  │
│  └────────────────────────────────────────────────────────────────┘  │
│                                                                      │
│  Continue                                                            │
│  ──────────────────────────────────────────────────────────────────  │
│  📄  Architecture thoughts          Page · edited 12m ago      →      │
│  📊  Projects · Board               Collection view · 2h ago   →      │
│  🧠  Mindora v2                     Project · yesterday        →      │
│                                                                      │
│  Pinned                                                              │
│  ──────────────────────────────────────────────────────────────────  │
│  ★  Mindora v2                                                       │
│  ★  Projects · Board                                                 │
│                                                                      │
│  Recent activity                                                     │
│  ──────────────────────────────────────────────────────────────────  │
│  Today                                                               │
│    14:20  Updated “Architecture thoughts”                             │
│    13:05  Created task “Unify record and page identity”               │
│  Yesterday                                                           │
│    18:40  Canvas “Q4 planning” updated                                │
│                                                                      │
└──────────────────────────────────────────────────────────────────────┘
```

On mobile:

```text
┌──────────────────────────────┐
│ Mindora        ⌕      ⚙     │
├──────────────────────────────┤
│ Good afternoon.              │
│ What do you want to think    │
│ through?                     │
│ ┌──────────────────────────┐ │
│ │ Write or ask…            │ │
│ │ [Note] [Ask AI]      [+] │ │
│ └──────────────────────────┘ │
│ Continue                     │
│ • Architecture thoughts      │
│ • Projects · Board           │
│ • Mindora v2                 │
│ Pinned                       │
│ ★ Mindora v2                 │
└──────────────────────────────┘
```

### 9.3 Home interaction rules

- The composer is the primary control. It creates a Page on Enter, or opens AI when “Ask AI” is active.
- “New Project ⌄” is a recent-type menu, not a hard-coded list of every subsystem.
- Continue shows objects, not storage categories, sorted by meaningful recent activity.
- Pinned can include objects and views.
- Recent activity is a compact chronological stream, not four cards.
- No KPI tiles, no counts of databases, no decorative analytics.
- Empty state: “Start with a thought. You can structure it later.” with one capture box and a short example.
- Home is workspace-scoped. Switching workspace resets it completely.
- Home should restore scroll position and recent context when returning.

### 9.4 Workspace navigation rules

- A workspace has one tree, one active object/view, one archive.
- Switching workspaces clears active IDs, side peeks, AI context, and selection.
- The workspace switcher is the only place to change scope.
- No view leaks into another workspace.

---

## 10. Recommended Technical Architecture

### 10.1 Target shape

```text
┌────────────────────────────────────────────────────────────────────┐
│ Frontend                                                           │
│ React Router (URL state) · TanStack Query (server state)            │
│ ObjectDetail · CollectionView · GraphView · CanvasView · AI panel  │
│ TipTap editor · React Flow · Cytoscape · design primitives         │
└───────────────────────────────┬────────────────────────────────────┘
                                │ typed API client + SSE invalidation
┌───────────────────────────────▼────────────────────────────────────┐
│ Local HTTP API (Express + Zod)                                      │
│ objects · types · properties · links · collections · views         │
│ search · ai · files · backup · migration · events                  │
└───────────────────────────────┬────────────────────────────────────┘
                                │ domain services
┌───────────────────────────────▼────────────────────────────────────┐
│ Domain layer                                                       │
│ ObjectService · TypeService · LinkService · ViewService            │
│ QueryCompiler · SearchService · AIService · FileService            │
│ BackupService · MigrationService · MCP adapter                     │
└───────────────────────────────┬────────────────────────────────────┘
                                │ prepared SQL, transactions
┌───────────────────────────────▼────────────────────────────────────┐
│ SQLite (WAL, foreign keys, revisions, FTS5)                        │
│ objects · properties · values · links · views · items              │
│ attachments · revisions · conversations · chunks · settings        │
└────────────────────────────────────────────────────────────────────┘
                                ▲
                                │ shared services, same database
┌───────────────────────────────┴────────────────────────────────────┐
│ MCP stdio server (official SDK)                                    │
└────────────────────────────────────────────────────────────────────┘
```

There is no reason for microservices, a graph database, or a cloud backend in the next phase. The local process can be modular without being distributed.

### 10.2 Keep / introduce / remove

| Keep | Introduce | Remove or demote |
|---|---|---|
| SQLite + `node:sqlite`, WAL, FK, transactions | `objects` kernel and typed property values | `pages`/`records` as separate identities |
| Express + Zod validation | Domain modules per service | Giant `services.ts` / `index.ts` |
| TipTap + Markdown canonical body | `ObjectDetail` shared full/side-peek component | Separate record inspector product |
| FTS5 BM25 | Unified object search index | Page-only AI chunks |
| Formula AST | Query compiler for collection views | Ad-hoc filter code across components |
| MCP SDK | Object/link/view MCP tools | Page-only MCP vocabulary after compatibility period |
| React Flow | View items/edges with relation-vs-annotation semantics | Canvas as a top-level entity |
| Cytoscape | Graph as a view with per-view positions | Graph as a top-level destination |
| Backup/restore/migration | Backup format v3 with object model | Legacy backup-only assumptions |
| Security middleware | Object-scoped AI permissions | Implicit workspace-wide AI context |
| Test infrastructure | Migration golden tests, cross-view identity tests | Tests that only exercise one subsystem in isolation |

### 10.3 Schema recommendation

```sql
-- Identity
objects(
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  type_id TEXT NOT NULL REFERENCES types(id),
  title TEXT NOT NULL DEFAULT '',
  body_md TEXT NOT NULL DEFAULT '',
  icon TEXT,
  cover_attachment_id TEXT REFERENCES attachments(id) ON DELETE SET NULL,
  parent_id TEXT REFERENCES objects(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER,
  revision INTEGER NOT NULL DEFAULT 1
);

types(
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  icon TEXT,
  color TEXT,
  body_template_md TEXT,
  is_builtin INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

properties(
  id TEXT PRIMARY KEY,
  type_id TEXT NOT NULL REFERENCES types(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

property_values(
  object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  value_json TEXT NOT NULL,
  value_text TEXT,
  value_number REAL,
  value_date TEXT,
  value_bool INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(object_id, property_id)
);

-- Connections
links(
  id TEXT PRIMARY KEY,
  from_object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  to_object_id TEXT REFERENCES objects(id) ON DELETE SET NULL,
  property_id TEXT REFERENCES properties(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('reference','embed','relation')),
  raw_target TEXT,
  target_heading TEXT,
  alias TEXT,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX links_relation_unique
  ON links(property_id, from_object_id, to_object_id)
  WHERE property_id IS NOT NULL AND to_object_id IS NOT NULL;
CREATE INDEX links_from ON links(from_object_id);
CREATE INDEX links_to ON links(to_object_id);
CREATE INDEX links_property ON links(property_id, from_object_id);

-- Collections and views
collections(
  object_id TEXT PRIMARY KEY REFERENCES objects(id) ON DELETE CASCADE,
  subject_type_id TEXT REFERENCES types(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

views(
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  host_object_id TEXT REFERENCES objects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('table','board','list','gallery','calendar','timeline','graph','canvas')),
  subject_type_id TEXT REFERENCES types(id) ON DELETE SET NULL,
  query_json TEXT NOT NULL DEFAULT '{}',
  config_json TEXT NOT NULL DEFAULT '{}',
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

view_items(
  id TEXT PRIMARY KEY,
  view_id TEXT NOT NULL REFERENCES views(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('object','attachment','frame','text')),
  object_id TEXT REFERENCES objects(id) ON DELETE CASCADE,
  attachment_id TEXT REFERENCES attachments(id) ON DELETE CASCADE,
  title TEXT,
  content TEXT,
  x REAL, y REAL, width REAL, height REAL,
  style_json TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK ((kind='object' AND object_id IS NOT NULL) OR (kind='attachment' AND attachment_id IS NOT NULL) OR kind IN ('frame','text'))
);

view_edges(
  id TEXT PRIMARY KEY,
  view_id TEXT NOT NULL REFERENCES views(id) ON DELETE CASCADE,
  from_item_id TEXT NOT NULL REFERENCES view_items(id) ON DELETE CASCADE,
  to_item_id TEXT NOT NULL REFERENCES view_items(id) ON DELETE CASCADE,
  label TEXT,
  style_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

-- Metadata and support
tags(id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, normalized TEXT NOT NULL, color TEXT, created_at INTEGER NOT NULL, UNIQUE(workspace_id, normalized));
object_tags(object_id TEXT REFERENCES objects(id) ON DELETE CASCADE, tag_id TEXT REFERENCES tags(id) ON DELETE CASCADE, source TEXT NOT NULL DEFAULT 'manual', created_at INTEGER NOT NULL, PRIMARY KEY(object_id, tag_id));
attachments(id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, file_name TEXT NOT NULL, mime_type TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, storage_key TEXT NOT NULL, created_at INTEGER NOT NULL);
object_aliases(object_id TEXT REFERENCES objects(id) ON DELETE CASCADE, alias TEXT NOT NULL, normalized TEXT NOT NULL, source TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(object_id, normalized));
object_revisions(id TEXT PRIMARY KEY, object_id TEXT REFERENCES objects(id) ON DELETE CASCADE, revision_number INTEGER NOT NULL, snapshot_json TEXT NOT NULL, label TEXT, created_at INTEGER NOT NULL);
conversations(...);
messages(... citations_json, metadata_json, provider, model, token_usage_json ...);
chunks(id TEXT PRIMARY KEY, object_id TEXT REFERENCES objects(id) ON DELETE CASCADE, workspace_id TEXT NOT NULL, chunk_index INTEGER, heading TEXT, content TEXT, content_hash TEXT, created_at INTEGER, updated_at INTEGER);
embeddings(chunk_id TEXT PRIMARY KEY REFERENCES chunks(id) ON DELETE CASCADE, provider TEXT, model TEXT, dimensions INTEGER, vector_json TEXT, content_hash TEXT, created_at INTEGER);
jobs(id TEXT PRIMARY KEY, kind TEXT, payload_json TEXT, status TEXT, attempts INTEGER, error TEXT, created_at INTEGER, started_at INTEGER, finished_at INTEGER);
settings(key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL);
```

Notes:

- `property_values` stores JSON plus typed shadow columns. This avoids the common EAV performance trap: filters and sorts can use `value_number`, `value_date`, `value_text`, and `value_bool` indexes instead of parsing JSON per row.
- Relations are not duplicated in `property_values`; they live in `links`. Rollups read links.
- `view_items` unifies canvas geometry, graph positions, and optional manual ordering. A canvas frame or sticky note is a view-only item, not an object.
- `view_edges` is explicitly visual-only. Knowledge edges are links.
- `jobs` is a small durable queue for reindexing and embedding. It prevents long imports from blocking the API process.
- `object_revisions.snapshot_json` needs a retention policy (for example last 100 revisions or 90 days) to bound growth.

### 10.4 Service boundaries

```text
server/domains/
  objects/       ObjectService, hierarchy, revisions, aliases
  types/         TypeService, PropertyService
  links/         LinkService, backlinks, relation integrity, wikilink resolution
  collections/   CollectionService, ViewService, QueryCompiler
  search/        FtsIndexer, SearchService
  ai/            ProviderGateway, RetrievalService, ConversationService, ActionService
  files/         AttachmentService, blob storage
  backup/        BackupService, RestoreService, LegacyMigration
  mcp/           Tool adapter over the same services
server/http/     route modules, Zod schemas, error middleware, static serving
```

This is modular within one process. It keeps the current reliable runtime and makes the code reviewable.

### 10.5 API surface

```text
GET    /api/workspaces
POST   /api/workspaces
GET    /api/objects?workspaceId&typeId&parentId&cursor
POST   /api/objects
GET    /api/objects/:id
PATCH  /api/objects/:id           { patch, expectedRevision }
DELETE /api/objects/:id
GET    /api/objects/:id/backlinks
GET    /api/objects/:id/revisions
POST   /api/objects/:id/revisions/:revisionId/restore
GET    /api/objects/:id/links
POST   /api/objects/:id/links
DELETE /api/links/:id

GET    /api/types
POST   /api/types
GET    /api/types/:id/properties
POST   /api/types/:id/properties

GET    /api/collections
POST   /api/collections
GET    /api/collections/:id/views
POST   /api/collections/:id/views
GET    /api/views/:id
PATCH  /api/views/:id
POST   /api/views/:id/query      (paginated objects + aggregates)
GET    /api/views/:id/items
PUT    /api/views/:id/items      (canvas layout, graph positions)
POST   /api/views/:id/edges
DELETE /api/view-edges/:id

GET    /api/search?q&typeId&tag&collectionId
GET    /api/events?workspaceId   (SSE invalidation stream)

POST   /api/ai/chat
POST   /api/ai/chat/stream
POST   /api/ai/actions
GET    /api/ai/conversations
GET    /api/ai/conversations/:id
POST   /api/ai/conversations/:id/messages
POST   /api/ai/cancel/:requestId

GET    /api/attachments
POST   /api/attachments
GET    /api/attachments/:id
DELETE /api/attachments/:id

GET    /api/backups/export
POST   /api/backups/restore
POST   /api/import/obsidian
POST   /api/migration/legacy
```

Keep `/api/pages`, `/api/databases`, `/api/canvases` as compatibility adapters during migration. Do not maintain two independent implementations.

### 10.6 Frontend state

- **TanStack Query** for all server state: objects, collection pages, views, search, conversations, settings.
- **React Router** for all navigational state: object ID, view ID, side peek, search query, panel state where it should be linkable.
- **Local component state** for editor drafts, selection, menus, and transient UI.
- No Redux/Zustand by default. Introduce a small store only if a measured cross-route client state problem appears.
- Query keys are stable and scoped by workspace:
  - `['object', workspaceId, objectId]`
  - `['collection', workspaceId, collectionId]`
  - `['view', workspaceId, viewId, queryHash]`
  - `['search', workspaceId, query]`
  - `['ai', workspaceId, conversationId]`
- SSE events carry `{ type, entity, id, workspaceId, revision }`; query invalidation is targeted. The editor listens for object events and enters conflict state if dirty.
- Optimistic updates use the server revision and roll back on 409. Never silently overwrite.

### 10.7 Indexing and query performance

- `objects(workspace_id, type_id, updated_at DESC)`
- `objects(workspace_id, parent_id)`
- `objects(workspace_id, archived_at, updated_at DESC)`
- `property_values(property_id, value_number)`, `(property_id, value_date)`, `(property_id, value_text)`
- `links(to_object_id)`, `(from_object_id)`, `(property_id, from_object_id)`
- `views(host_object_id, position)`, `view_items(view_id, sort_order)`, `view_items(view_id, object_id)`
- `object_tags(tag_id, object_id)`
- FTS5 `object_search(title, body, property_text, tags)`
- FTS5 `chunks_fts`
- `chunks(object_id)`, `embeddings(chunk_id)`

Collection queries compile to parameterized SQL with allowlisted operators. Property IDs are resolved from the schema; values are bound. Cursor pagination uses the active sort key plus ID. Never interpolate user input into SQL.

Aggregates (counts, group counts, rollups) should be a separate query endpoint so the UI does not fetch every row. If formula properties must be filterable, materialize computed values with dependency invalidation; do not evaluate arbitrary formulas in the SQL engine.

### 10.8 Search, graph, and AI indexes

- **Object search:** FTS5 over title, body, property digest, tags, and collection names. Incremental update on object/property/tag/link changes.
- **Graph:** no separate store; build from `objects` + `links` + optional tags/collections. Cache projections per view if needed.
- **AI chunks:** heading-aware chunks from object body plus property digest chunks. Include object title/type in every chunk. Cache embeddings by content hash.
- **Retrieval:** BM25 + optional embeddings + RRF + link expansion; aggregate questions call the collection query service.
- **Backups:** include all canonical tables and attachments; exclude secrets and derived indexes (rebuild on restore).

### 10.9 MCP

- Expose the object model directly: `mindora_search_objects`, `mindora_read_object`, `mindora_create_object`, `mindora_update_object`, `mindora_link_objects`, `mindora_query_collection`, `mindora_get_view`, `mindora_get_graph`, `mindora_canvas_items`.
- Keep page-oriented tools as deprecated compatibility aliases for one release.
- Every tool validates workspace scope, uses the same services, and returns structured errors.
- Destructive operations require confirmation and report affected objects.
- Never expose raw SQL.

### 10.10 Performance budget

| Budget | Target |
|---|---|
| Initial JS | ≤400 KiB (current is ~307 KiB) |
| CSS | ≤120 KiB |
| Object list (10k objects, 50 rows) | <100 ms server time |
| Collection filter (100k property values) | <150 ms with indexes |
| FTS search (10k chunks) | <50 ms |
| Editor first open | lazy chunk, <1 s on a local machine |
| Graph render | viewport-limited; warn above 2k visible nodes |
| Canvas | `onlyRenderVisibleElements`; persist completed gestures |
| AI retrieval | top-K bounded; embed only changed chunks |
| Backup/restore | stream or chunk large payloads; verify checksum |

### 10.11 What not to build

- No graph database. SQLite links and indexes are sufficient for personal-scale knowledge.
- No block-tree storage in the kernel. Keep Markdown body and rich-text editing.
- No plugin system until the object/view contracts are stable.
- No CRDT/multiplayer until the single-user local model is coherent.
- No multiple types per object. Use tags for cross-cutting concerns.
- No per-type SQL tables. Types are data.
- No universal “everything is an object” abstraction for views, tags, messages, attachments, or revisions.
- No microservices or separate AI server.

---

## 11. Data Migration Implications

### 11.1 Mapping

| Legacy | New | Rule |
|---|---|---|
| `workspaces` | `workspaces` | Preserve IDs/names/icons/timestamps. |
| `pages` | `objects` | Type = built-in `Page` unless a deterministic type mapping is chosen. Preserve page ID as object ID. |
| `page_tags` + `tags` | `object_tags` + `tags` | Preserve associations; normalize names; merge case variants. |
| `wikilinks` | `links` | `kind` = `reference` or `embed`; resolve target page -> object; preserve raw target, heading, alias. |
| `page_revisions` | `object_revisions` | Snapshot JSON includes title/content; properties from the page at that time if available; else body-only snapshot with a migration note. |
| `databases` | `types` + Collection objects | One type per database (name from title, deduplicated), one Collection object per database, one or more views. |
| `properties` | `properties` | Map types; preserve select options, formula expressions, rollup configs, relation target type. |
| `database_views` | `views` | Preserve kind, config, filters, sorts, grouping, active view. |
| `records` | `objects` | Type = the database’s mapped type. If `record.page_id` exists, merge with that page object. |
| `record_values` | `property_values` | Populate typed shadow columns by kind. |
| `record_relations` | `links` | `kind='relation'`, `property_id` mapped; targets mapped through the object ID map. |
| `canvases` | Collection object + Canvas view | Compatibility choice: one Collection object per legacy canvas (title preserved) hosting one Canvas view. Could be consolidated later. |
| `canvas_nodes` | `view_items` | Page/database/record targets map to objects; attachment target maps to attachment; frame/text nodes remain view-only items. |
| `canvas_edges` | `view_edges` by default | Visual edges stay visual. Offer an explicit “promote to relation” action; never silently convert. |
| `conversations`/`messages` | Same | Remap citation page IDs to object IDs; keep metadata. |
| `chunks`/`embeddings` | Rebuild | Derived data. Re-chunk from merged objects and regenerate embeddings on demand. |
| `attachments` | `attachments` | Preserve metadata; move to content-addressed storage with checksum verification and reference counting. |
| `settings` | `settings` | Preserve workspace/AI settings; never migrate secrets. |
| `backup_metadata` | `backup_metadata` | Preserve; bump backup format. |

### 11.2 Merge rules for record/page identity

The old model allows a record and a page to represent the same thing through `records.page_id`. Migration must merge deterministically:

1. If `record.page_id` exists and the page exists:
   - Object ID = page ID.
   - Record ID is stored as a legacy alias (`source='legacy-record'`).
   - Record property values are applied to the object.
   - Title: page title if non-empty, otherwise record title. The other title becomes an alias.
   - Body: page body.
2. If multiple records point to the same page:
   - The earliest record by `created_at` merges.
   - Later records become separate objects of the same type and link to the merged object through a `legacy-duplicate` relation, preserving all values.
   - Report the conflict; do not silently discard.
3. If a record has no page:
   - Object ID = record ID.
   - Body is empty.
4. If a page has no record:
   - Type = Page.
5. If record values reference another record, map through the object ID map after all merges are decided.

Never overwrite a non-empty page body with record content. Never delete a duplicate record without preserving its properties and ID in the report.

### 11.3 Migration process

```text
1. Copy the SQLite database to a verified pre-migration backup.
2. Open the copy in a single transaction (or migrate into a new database file).
3. Create the new schema.
4. Migrate workspaces, types, objects, properties, values, links, collections, views, items, edges, aliases, revisions.
5. Rebuild FTS and chunks; do not migrate embeddings.
6. Run verification queries.
7. Only on success, swap the database file atomically (backup old file).
8. Keep the old file and a legacy export until the user confirms.
9. Serve compatibility API adapters for one release.
```

### 11.4 Verification checklist

- Source checksum recorded.
- Every legacy page ID, record ID, database ID, canvas ID, and conversation ID appears in the new legacy-ID map or is explicitly reported as merged.
- Object count reconciles with the formula: pages + records − merged pairs + synthetic collection objects.
- Every property value references an existing object and property.
- Every relation link references existing endpoints or is intentionally dangling with a raw target.
- Every view references an existing host or workspace.
- Every view item target resolves.
- Every page/record body and title sampled matches the source.
- A backup exported after migration restores into a clean database with equal counts and relations.
- The app opens representative objects, collections, graph, canvas, and AI conversations.
- Rollback is tested before the migration is offered.

### 11.5 Compatibility period

- `/api/pages`, `/api/databases`, `/api/canvases` become adapters over the object model.
- `/page/:id`, `/database/:id`, `/canvas/:id`, `/graph` redirect to object/view routes.
- MCP page tools become deprecated aliases.
- Backup v2 reader remains available.
- Remove adapters only after one full release and a verified backup/restore cycle.

### 11.6 Migration risks

- Merging a record and page can create property/title conflicts.
- A page may be referenced by records from multiple databases, implying multiple types.
- Formula/rollup property references must be remapped to new property IDs.
- Relation targets may be missing or point across workspaces.
- Canvas nodes may reference deleted pages/records.
- Dangling wikilinks should remain visible, not silently become new objects.
- Backups can be large; restore must be transactional and verified.

---

## 12. Major Technical Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| EAV/property query performance degrades | Medium | High | Typed shadow columns, composite indexes, compiled queries, pagination, aggregate endpoint. |
| Migration loses or merges data incorrectly | Medium | Critical | Pre-migration backup, deterministic merge rules, legacy ID map, verification queries, rollback drill. |
| Universal object UI becomes abstract | High | High | Document-first defaults, hide types, progressive disclosure, no type picker on first write. |
| Query compiler becomes a mini-database language | Medium | High | Constrain operators, allowlisted properties, no arbitrary expressions, formula filters deferred. |
| View/object synchronization drifts | Medium | High | Single canonical object endpoint, SSE invalidation, revisions, one `ObjectDetail`. |
| AI context leaks or exceeds scope | Medium | High | Visible context chips, workspace/object scoping, local-only toggle, no silent cloud. |
| Graph/canvas performance with thousands of objects | Medium | Medium | Viewport-limited rendering, depth limits, virtualization, per-view layout. |
| Revision/backup growth | High | Medium | Retention policy, compression, incremental backups, attachment dedupe. |
| Monolith decomposition causes regressions | Medium | Medium | Preserve services first, extract domain modules with tests, no simultaneous schema and UI rewrite. |
| Compatibility adapters drift from new API | Medium | Medium | Adapters call the same services; contract tests for legacy routes. |
| Users reject removed navigation | Medium | Medium | Redirects, onboarding, keep smart sections, measure task success. |
| Remote multi-user auth is deferred | Low now | High later | Keep loopback default; require auth/TLS before any remote exposure. |

The highest-risk item is not performance. It is **semantic migration**: deciding when a record and a page are the same object. That decision must be deterministic, auditable, and reversible.

---

## 13. Interface Design Direction

### 13.1 Visual identity

**“Quiet editorial instrument.”**

Mindora should feel like a well-made writing and thinking instrument: warm paper, precise ink, one confident accent, generous reading measure, and controls that appear when needed. It should not look like a SaaS admin dashboard, a colorful productivity template, or a generic AI chat app.

Design principles:

1. **Information first.** Remove chrome before adding decoration.
2. **One accent.** Use color for selection, links, and semantic state, not for every entity type.
3. **Editorial typography.** Strong title hierarchy, readable body measure, monospaced metadata only where it clarifies.
4. **Quiet surfaces.** Hairline borders, subtle elevation, no glassmorphism everywhere.
5. **Progressive disclosure.** Toolbars appear on selection; properties collapse; view settings live in a menu.
6. **One interaction language.** Buttons, tabs, chips, and menus mean the same thing everywhere.
7. **Keyboard visible.** Shortcuts are discoverable, not required.
8. **Motion with purpose.** 120–180 ms transitions; respect reduced motion.
9. **Accessible by default.** Focus rings, labels, contrast, list alternatives.
10. **Responsive by intent.** Design mobile as a different composition, not a squeezed desktop.

### 13.2 Design tokens

**Typography**

| Token | Size / line | Use |
|---|---|---|
| `display` | 32–40 / 1.1 | Object title, Home greeting |
| `title` | 22–26 / 1.2 | Collection title, panel title |
| `heading` | 18–20 / 1.25 | Section headings |
| `body` | 15 / 1.7 | Editor and reading |
| `ui` | 13–14 / 1.45 | Controls, rows |
| `meta` | 11–12 / 1.4 | Timestamps, types, counts |
| `mono` | 12–13 | Code, IDs, keyboard keys |

Use one sans (Inter or system), one mono (JetBrains Mono or system monospace). Do not add a decorative display face.

**Color**

```css
:root {
  --paper: #f7f7f3;
  --surface: #ffffff;
  --surface-soft: #f0f0ea;
  --ink: #1b1b18;
  --ink-muted: #5f5f58;
  --ink-faint: #70706a;
  --line: #e2e2da;
  --line-strong: #cfcfc5;
  --accent: #2857d9;
  --accent-soft: #e9efff;
  --accent-ink: #1e46b8;
  --success: #167a55;
  --warning: #9a5a00;
  --danger: #b42318;
}
.dark {
  --paper: #111110;
  --surface: #191918;
  --surface-soft: #222220;
  --ink: #f2f2ed;
  --ink-muted: #b5b5ae;
  --ink-faint: #9d9d95;
  --line: #30302c;
  --line-strong: #45453f;
  --accent: #7c9dff;
  --accent-soft: #202b4a;
  --accent-ink: #a8bcff;
  --success: #64d6a8;
  --warning: #efb75e;
  --danger: #ff8a80;
}
```

**Spacing / shape**

- 4 px base scale: 4, 8, 12, 16, 24, 32, 48.
- Radii: 6 px controls, 10 px cards, 14 px overlays.
- Borders: 1 px hairline; no heavy outlines except focus.
- Shadows: only for overlays and floating panels.

**Motion**

- 120 ms for hover/selection.
- 180 ms for panel/sheet.
- No springy or playful easing in a writing tool.
- Respect `prefers-reduced-motion`.

### 13.3 Component language

Use a small set of primitives, not a pile of one-off classes:

- Button: primary, secondary, ghost, danger, icon.
- Input, textarea, select, combobox.
- Menu, popover, dialog, sheet, tooltip, tabs.
- Tag chip, object chip (type icon + title), property row.
- View tabs, filter bar, sort menu, group menu.
- Table shell, board column, gallery tile, calendar cell, timeline row.
- Empty state, loading skeleton, error banner, toast.
- Diff block, AI proposal card, citation pill.
- Side peek shell, context panel section.
- Command palette item.

Use Radix UI primitives (or an equivalent accessible headless library) for menus, dialogs, popovers, tooltips, and tabs; style them with Mindora tokens. Do not adopt a heavy visual component kit that erases the product’s identity.

Use TanStack Table for the table headless logic (sorting, filtering, column sizing/visibility, virtualization hooks) and `@dnd-kit` for board drag-and-drop. React Flow remains the canvas engine; Cytoscape remains the graph engine.

### 13.4 Application shell

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ ◉ Mindora · Personal      Search / Command ⌘K              AI   ⋯            │
├──────────────┬───────────────────────────────────────────────┬───────────────┤
│ + New        │ Breadcrumbs                     View tabs     │ Context       │
│ Home         │                                               │ Outline       │
│ Library      │ ┌───────────────────────────────────────────┐ │ Backlinks     │
│   Projects   │ │ Object title                              │ │ Properties    │
│   Notes      │ │ Properties                                │ │ Appears in    │
│   Reading    │ │                                           │ │               │
│ Pinned       │ │ Body / view content                       │ │               │
│ Recent       │ │                                           │ │               │
│              │ └───────────────────────────────────────────┘ │               │
│ Archive      │                                               │               │
│ Settings     │                                               │               │
└──────────────┴───────────────────────────────────────────────┴───────────────┘
```

- Sidebar: 240–280 px, resizable, collapses to rail.
- Main: flexible, reading max-width for documents, full width for collections/graph/canvas.
- Context panel: 240–280 px, collapsible, hidden behind a sheet on tablet/mobile.
- Topbar: 52–56 px, breadcrumb + contextual actions.
- No second navigation row under the topbar except the view tabs of the current collection.

### 13.5 Object detail

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Library / Mindora v2                                      ★   ⋯          │
│                                                                          │
│  🧠  Mindora v2                          [Project]                       │
│  Status: In progress   Owner: ◉ Krish   Due: Dec 20   + Add property      │
├──────────────────────────────────────────────────────────────────────────┤
│  # Vision                                                                │
│  One object, many lenses.                                                │
│                                                                          │
│  ## Decisions                                                            │
│  - ...                                                                   │
├──────────────────────────────────────────────────────────────────────────┤
│  Relations                                                               │
│  Tasks (4)      Source (3)      Related (2)                               │
├──────────────────────────────────────────────────────────────────────────┤
│  Appears in: Projects · Table · Q4 board · Planning canvas                │
└──────────────────────────────────────────────────────────────────────────┘
```

- Title is inline editable.
- Type badge is quiet; changing type is in the `⋯` menu with a property-mapping warning.
- Properties are a compact row with `+ Add property`; they collapse to one line on mobile.
- Body editor is the default tab; reading mode is a toggle.
- Relations are grouped by property and open in place.
- “Appears in” closes the loop between representations.
- Backlinks and outline live in the context panel, not in the main body.
- No modal-within-modal for object details.

### 13.6 Collection workspace

```text
┌──────────────────────────────────────────────────────────────────────────┐
│  📊 Projects                                      + New record   ⋯       │
│  Collection · 12 objects · Project type                                  │
│                                                                          │
│  [ Table ] [ Board ] [ Gallery ] [ Calendar ] [ Timeline ] [ Graph ] [+]  │
│                                                                          │
│  [ ⌕ Filter… ] [ Filter 2 ] [ Sort ] [ Group ] [ Properties ]            │
├──────────────────────────────────────────────────────────────────────────┤
│  Name                    Status        Owner        Due        Updated    │
│  ──────────────────────────────────────────────────────────────────────  │
│  Mindora v2              In progress   Krish        Dec 20     2m ago    │
│  Q4 planning             Planned       Krish        Jan 05     1h ago    │
│  ...                                                                     │
└──────────────────────────────────────────────────────────────────────────┘
```

- One view tab row. The `⋯` menu handles rename, duplicate, delete, and view settings.
- Filter/sort/group are chips with popovers, not always-expanded rows.
- Rows open a side peek by default; `Open full page` moves to the object route.
- Bulk selection appears only when rows are selected.
- Column management lives in a “Properties” popover, not a second toolbar.
- Calendar/timeline tabs are disabled or explained when no date property exists.
- The collection header is an object header: it can be edited, linked, and opened from the library.

### 13.7 Graph view

```text
┌──────────────────────────────────────────────────────────────────────────┐
│  Relations · Graph                                    [Layout] [Reset]    │
│  [ ⌕ Search ] [ Type ] [ Relation ] [ Tag ] [ Depth 1 ] [ Local ]        │
├───────────────────────────────────────────────────────────┬──────────────┤
│                                                           │ Node         │
│                         ●───────●                         │ Mindora v2   │
│                        /         \                        │ Project      │
│                       ●           ●                       │ 8 connections│
│                        \         /                        │ [Open object]│
│                         ●───────●                         │              │
│                                                           │              │
├───────────────────────────────────────────────────────────┴──────────────┤
│ Accessible list: Mindora v2 · Project · 8 connections   …                 │
└──────────────────────────────────────────────────────────────────────────┘
```

- Graph is a view of a collection/workspace, not a global app.
- Nodes have type shape/color, labels, and degree.
- Relations are labeled.
- Inspector is a side panel, not a modal.
- Positions persist per view.
- Accessible list is always available.
- Do not add a 3D graph, particle effects, or decorative physics.

### 13.8 Canvas view

```text
┌──────────────────────────────────────────────────────────────────────────┐
│  Planning canvas · Canvas                                [Fit] [Grid]     │
│  [Card] [Text] [Frame] [Link object] [Image] [Connect]  [Undo] [Redo]    │
├──────────────────────────────────────────────────────────────────────────┤
│   ┌──────────────┐          ┌──────────────┐                             │
│   │ Mindora v2   │◄────────►│ Q4 roadmap   │                             │
│   │ Project      │  relation│ Collection   │                             │
│   └──────────────┘          └──────────────┘                             │
│          │ annotation (visual only)                                      │
│          ▼                                                               │
│   ┌──────────────┐                                                       │
│   │ Sticky note  │                                                       │
│   └──────────────┘                                                       │
└──────────────────────────────────────────────────────────────────────────┘
```

- Toolbar is one row of icon buttons with tooltips.
- Frames are view-only groups; they do not become objects.
- Connection inspector distinguishes relation vs annotation.
- Cards show a compact object summary and an “open” affordance.
- Node resizing and multi-select are standard.
- No isolated canvas data: layout is a view, content is objects.

### 13.9 AI panel

```text
┌───────────────────────────────────────────────┐
│  Mindora AI                         New  ⌄  × │
│  Context: [Mindora v2 ×] [Selection ×] [+ Add]│
│  Ollama · local                    ○ Cloud    │
├───────────────────────────────────────────────┤
│  You                                          │
│  Summarize this project and find open tasks.   │
│                                               │
│  Mindora                                      │
│  ...                                          │
│  Sources: [1] Mindora v2 · Decisions          │
│           [2] Task: Unify identity           │
├───────────────────────────────────────────────┤
│  Ask or instruct…                        ➤    │
│  [Summarize] [Find links] [Extract tasks]      │
└───────────────────────────────────────────────┘
```

- Width 340–400 px on desktop, full-height sheet on mobile.
- Context chips are the first row; scope is never hidden.
- Provider/local-cloud indicator is always visible.
- Citation pills open object + heading.
- Proposed changes render as diffs with Accept / Insert / Reject.
- Conversation history is a dropdown, not a sidebar section.
- Quick actions are contextual to the active object/view.

### 13.10 Search / command palette

Already shown in §5.7. Visual treatment: 640–720 px wide, top-anchored, one input, grouped results, footer keyboard hints. No decorative illustrations.

### 13.11 Settings

- Global modal or page with sections: Workspace, Appearance, AI providers, Data & backups, Import/export, MCP, Security, About.
- One control per setting.
- API keys are session-only; show “configured in this server session,” never the key.
- Backup/restore is a first-class section, not a hidden vault modal.
- No “Save” button for every toggle; save on change with an undo toast where reversible. For provider forms, an explicit Save is acceptable.

### 13.12 Mobile direction

```text
┌──────────────────────────────┐
│ ‹  Mindora v2         ⌕  AI  │
├──────────────────────────────┤
│ 🧠 Mindora v2      [Project] │
│ Status · Owner · Due        │
│                              │
│ # Vision                     │
│ One object, many lenses.     │
│                              │
│ Relations                    │
│ Tasks (4)                   │
│                              │
├──────────────────────────────┤
│  Home    Library    +    AI  │
└──────────────────────────────┘
```

- Bottom bar: Home, Library, New, AI (four actions maximum).
- Sidebar is a drawer.
- Context panel is a sheet.
- Collection defaults to list/card layout; table scrolls inside its own region.
- Side peek becomes a full route.
- Toolbar collapses to overflow.
- Touch targets at least 44 px.
- The editor remains usable without horizontal scrolling.

### 13.13 What to avoid

- Pill-shaped controls for every action.
- Two toolbars controlling the same view.
- Four create buttons.
- A dashboard of cards with counts.
- Entity-type colors leaking into every badge.
- Graph/canvas as sidebar destinations.
- AI as a tab or a chat-only product.
- Modals for routine object editing.
- Hiding primary navigation behind collapsed sections by default.
- Decorative gradients, glass, or motion without a state meaning.
- A “workspace OS” that adds nouns instead of removing friction.

---

## 14. Preserve / Redesign / Remove

### 14.1 Preserve

| Component | Why preserve |
|---|---|
| SQLite + `node:sqlite` + WAL + FK + transactions | Correct local-first foundation; proven in tests. |
| Express + Zod + structured errors | Simple, typed, local; no reason to switch frameworks. |
| TipTap/ProseMirror + Markdown | Real editor with portable body format. |
| Safe formula AST | Correct security posture; reusable in object properties. |
| FTS5 search | Native, fast, already working. |
| React Flow | Mature canvas/node interaction; keep. |
| Cytoscape | Mature graph rendering; keep. |
| Mermaid + DOMPurify + KaTeX | Real diagrams and math with sanitization. |
| Official MCP SDK + shared services | Real protocol server, not a shell. |
| Backup/restore/migration services | Data safety is a core differentiator. |
| Security middleware and secret handling | Keep and extend to object-scoped AI. |
| Vitest/Playwright test infrastructure | Keep and extend with migration/identity tests. |
| Visual tokens, light/dark modes, command palette, lazy loading | Good foundations; refine, don’t discard. |

### 14.2 Redesign

| Component | Redesign into |
|---|---|
| `pages`/`records` split | One `objects` identity + types + properties. |
| `databases`/`records` ownership | Collection objects + views over objects. |
| `canvases`/`canvas_edges` | Canvas views + view items + annotation edges + canonical links. |
| Graph projection/route | Graph view over a collection/workspace with per-view positions. |
| Sidebar | One Library tree + Home; smart groups; no entity-type sections. |
| Home | Capture/resume surface, not subsystem cards. |
| Record inspector modal | Shared `ObjectDetail` used as side peek and full page. |
| Database dual view controls | One view tab row + one overflow menu. |
| AI drawer as a feature tab | Contextual AI panel with visible context chips and action proposals. |
| `viewMode`/activePageId/activeDatabaseId/activeCanvasId | URL-driven object/view state. |
| `refreshKey` full reloads | TanStack Query + targeted SSE invalidation. |
| Monolithic services/routes/components | Domain modules with explicit boundaries. |
| Tags as a sidebar section | Metadata chips + filter in search/library. |
| AI conversations as sidebar entries | History inside the AI panel. |
| Settings route + modal duplication | One settings surface. |

### 14.3 Remove

| Remove | Reason |
|---|---|
| Separate top-level Graph destination | It is a view, not a place. |
| Separate top-level Canvas list | Canvases are views hosted by collections/workspace; expose through library/view tabs. |
| Sidebar Databases/Canvases/Tags/AI Conversations sections | Storage-shaped navigation; duplicates the Library and AI panel. |
| Duplicate New Page buttons | One creation menu; context-specific `New record`/`Add card` only. |
| Duplicate AI and Settings entry points | One of each. |
| Second database view switcher/management row | One view tab row + overflow menu. |
| Record inspector as a parallel product | Shared object detail. |
| `records.page_id` dual identity | Merge into objects. |
| Canvas group membership in `style_json` | Model frames/parenting in view items or grouping semantics. |
| Global graph position setting | Per-view `view_items` positions. |
| Page-only tags | Object tags. |
| Page-only AI chunks | Object chunks. |
| `/settings` route plus modal duplication | One surface. |
| Silent full-workspace bootstrap reload after every mutation | Targeted query invalidation. |
| `any`-style provider payload handling and dense one-line services/components | Typed, readable modules (already mostly cleaned, but maintain the standard). |

---

## 15. Decision Records

Each record states what exists today, what should change, why, what improves, what complexity it introduces, and which alternatives were rejected.

### D1. One object identity

- **Today:** `pages`, `records`, and `canvas_nodes` are separate identities; `records.page_id` optionally points to a page; graph/AI stitch them together at read time.
- **Change:** Introduce `objects` as the single knowledge identity. A database record is an object shown as a row. A page is an object shown as a document. Merge `record.page_id` pairs during migration.
- **Why:** Duplicate identities cause duplicate editing surfaces, inconsistent tags/properties, partial AI coverage, and confusing navigation.
- **Improves:** One detail component, one permissions model, one search document, one AI chunk source, one backup entity, one graph node.
- **Complexity:** Migration merge conflicts, property/type mapping, and the need to redesign collection ownership. Mitigated by deterministic merge rules, aliases, verification, and compatibility adapters.
- **Rejected alternatives:** Keep separate entities and add more cross-links (preserves the incoherence); make every record a page by adding a page row (still two identities); block-first universal nodes (over-generalizes the editor).

### D2. Collection is an object; views are representations

- **Today:** `databases` own records and views; canvases are separate top-level entities; graph is a route.
- **Change:** A Collection is an object of built-in type Collection with a subject type. Views are child representations owned by a host object (or workspace). Canvas and graph are view kinds.
- **Why:** Users reference, describe, nest, link, and navigate collections like knowledge. Views should never be knowledge identities.
- **Improves:** One library tree, canvas references to collections, AI citations to collections, one object detail, no parallel canvas/graph entities.
- **Complexity:** A 1:1 `collections` extension and view hosting rules; migration of databases/canvases.
- **Rejected alternatives:** Collections as non-object containers (cannot be linked/mentioned uniformly); views as objects (turns presentation into knowledge); keeping canvas as an entity (perpetuates the split).

### D3. One link model; annotation edges are separate

- **Today:** `wikilinks` and `record_relations` are separate link systems; `canvas_edges` is a third visual system; graph derives from the first two.
- **Change:** One `links` table for body references, embeds, and typed relations. Canvas knowledge connections create links. Visual-only connections live in `view_edges`.
- **Why:** “Connect these” must mean the same thing everywhere. A graph edge should not disagree with a canvas edge.
- **Improves:** Backlinks, graph, AI graph expansion, canvas relation creation, and MCP all read one relationship model.
- **Complexity:** Relation cardinality/inverse rules, dangling references, migration of three link sources, view-edge promotion UX.
- **Rejected alternatives:** Keep separate link tables (duplicate truth); make all canvas edges relations (destroys freeform annotation); use a graph database (unnecessary at personal scale).

### D4. Document-first default, optional body

- **Today:** Pages have Markdown bodies; records have properties and an optional page; canvas cards are summaries.
- **Change:** Every object has an optional Markdown body; document detail is the default lens. Properties are optional. The UI does not ask for a type before the first write.
- **Why:** Writing is the lowest-friction entry point, while structure should be additive.
- **Improves:** Learnability, capture speed, Markdown portability, one editor component.
- **Complexity:** Body storage for all objects; editor performance; deciding when a record’s body is shown.
- **Rejected alternatives:** Block-only storage (complexity); properties-only objects (loses writing); separate page and record body storage (duplication).

### D5. One Library tree

- **Today:** Sidebar has Pages, Databases, Canvases, Tags, AI Conversations, Archive, and Graph.
- **Change:** One Library tree of objects/collections; smart groups for Pinned/Recent/Archive; tags and AI history move into contextual surfaces.
- **Why:** Users think in objects and tasks, not storage categories. The sidebar should answer “where is my work?” once.
- **Improves:** Findability, fewer duplicate controls, consistent creation, scalable navigation.
- **Complexity:** Tree interaction for mixed types, drag/reparent, filtering; user adaptation.
- **Rejected alternatives:** Keep entity sections (warehouse); replace tree with search only (poor browsing); separate per-type trees (current fragmentation).

### D6. Graph and canvas are views

- **Today:** `/graph` and `/canvas/:id` are primary destinations and separate entities.
- **Change:** They are view kinds with query/config, hosted by a collection or workspace. Positions/layout persist per view. They read the same objects and links.
- **Why:** They are ways of seeing the same knowledge, not separate applications.
- **Improves:** One navigation model, one object inspector, one data source, consistent AI context.
- **Complexity:** View hosting, per-view layout storage, graph/canvas config UI, migration of existing canvases.
- **Rejected alternatives:** Keep them as destinations (current); make every view a top-level nav item (worse); embed graph only in detail (loses exploration).

### D7. Contextual AI with explicit context and confirmed writes

- **Today:** AI is a drawer opened from two places; context is mostly active page + retrieval; conversations appear in the sidebar; writes are limited to editor inline transforms.
- **Change:** One AI panel available everywhere, context chips, provider/privacy indicator, read-by-default with proposed diffs, object/link/property actions through shared services, history inside the panel.
- **Why:** Users should not reconstruct context manually, and AI should not be a separate destination or a hidden cloud call.
- **Improves:** Trust, task completion, cross-object operations, privacy clarity, fewer duplicate surfaces.
- **Complexity:** Context assembly, permission model, proposal/diff UX, action execution, tool validation, streaming/cancellation.
- **Rejected alternatives:** AI as a full-page chat app (chatbot-centric); AI in every button (noise); no AI in structured views (misses the main knowledge base).

### D8. Shared ObjectDetail and URL-driven side peek

- **Today:** Page is a route; record is a modal; canvas card opens a page; search opens mixed targets.
- **Change:** One `ObjectDetail` component rendered full-page or as a side peek controlled by URL (`?peek=`). Collection rows open the peek; “Open full page” changes the route.
- **Why:** One object should have one detail experience; the modal/route split is accidental.
- **Improves:** Consistency, deep linking, back/forward, mobile adaptation, reuse.
- **Complexity:** URL state, panel layout, focus management, responsive conversion of peek to full route.
- **Rejected alternatives:** Modal-only (poor for deep work); route-only (slow for scanning rows); two separate components (current).

### D9. TanStack Query + SSE invalidation

- **Today:** `useState` + `refreshKey` + full bootstrap reloads; cross-tab BroadcastChannel; no server event stream.
- **Change:** TanStack Query for server state; React Router for navigation; SSE event stream with targeted invalidation; editor revision conflicts.
- **Why:** Full reloads are wasteful and cause stale/overwritten state; a small local app still deserves correct cache semantics.
- **Improves:** Perceived speed, consistency across views/tabs/MCP writes, fewer race conditions.
- **Complexity:** Query-key design, invalidation correctness, optimistic updates, SSE reconnection.
- **Rejected alternatives:** Keep manual reloads (current); Redux for everything (overkill); WebSocket CRDT (premature).

### D10. Markdown canonical body + JSON object metadata

- **Today:** Markdown is canonical for pages; records are JSON; export mixes representations; frontmatter is preserved opportunistically.
- **Change:** Every object’s body is Markdown. Properties/links live in SQLite. Export writes Markdown with frontmatter (`mindora_id`, type, properties mirror) plus attachments; JSON backup is the complete lossless format.
- **Why:** Interoperability and ownership without a proprietary block tree; Markdown is readable and Git-friendly.
- **Improves:** Import/export, Git workflows, Obsidian compatibility, long-term data ownership.
- **Complexity:** Round-trip fidelity, frontmatter conflicts, attachment path rewriting, properties that do not map cleanly to Markdown.
- **Rejected alternatives:** JSON-only (less interoperable); Markdown-only (loses properties/relations); block JSON (less portable).

### D11. SQLite relational core with typed value columns

- **Today:** SQLite with EAV-like `record_values.value_json` and separate relation tables.
- **Change:** Keep SQLite; add `property_values` typed shadow columns and a compiled query layer. No graph database.
- **Why:** Personal-scale knowledge fits SQLite; typed columns and indexes address EAV performance without new infrastructure.
- **Improves:** Query speed, predictable sorting/filtering, backups, local deployment.
- **Complexity:** Query compiler, schema evolution, formula filter materialization.
- **Rejected alternatives:** Postgres/MySQL (server burden); Neo4j (graph queries not needed for core CRUD); document DB (weaker relational integrity).

### D12. Domain modules, not a runtime rewrite

- **Today:** One huge services module, one huge route module, large dense components.
- **Change:** Extract domain modules and route modules behind the same Express/SQLite runtime; introduce design primitives and query cache incrementally.
- **Why:** The runtime works; the maintainability problem is boundaries and density, not the stack.
- **Improves:** Reviewability, test isolation, safe evolution, onboarding.
- **Complexity:** Refactor churn, import cycle risk, temporary duplication.
- **Rejected alternatives:** Full rewrite (risk without product gain); leave monolith (compounding cost).

### D13. Defer CRDT multiplayer, plugins, and multiple types per object

- **Today:** Single-user local app with revisions; no plugin system; one type per database record; tags on pages only.
- **Change:** Keep single-user revision concurrency for now. Use one type per object plus tags. No plugin API until the object/view contracts are stable.
- **Why:** These are high-complexity capabilities that do not solve the current coherence problem. Adding them now would repeat the feature-driven mistake.
- **Improves:** Focus, testability, performance, predictable permissions.
- **Complexity:** Deferral means future work; document extension points (events, view registry, type registry).
- **Rejected alternatives:** CRDT-first collaboration (premature); plugin system (unstable contracts); multi-type objects (schema ambiguity).

### D14. Tags are metadata; attachments are blobs

- **Today:** Tags apply only to pages; attachments are separate metadata rows with files on disk.
- **Change:** Tags apply to all objects via `object_tags`; attachments stay non-objects with content-addressed storage and reference checks. Graph may optionally render tags/attachments.
- **Why:** Cross-cutting labels should not depend on entity kind; files are not knowledge objects.
- **Improves:** Consistent organization, deduplication, graph control, deletion safety.
- **Complexity:** Tag merge/rename across types; attachment reference counting; export path rewriting.
- **Rejected alternatives:** Tags as objects (graph noise); attachments as objects (library clutter); no tags on records (current inconsistency).

---

## 16. Final Direction, Trade-offs, and Approval

### 16.1 Single best direction

**Mindora should be an object-centric, document-first, local-first knowledge workspace: every piece of knowledge has one identity, and documents, collections, graphs, and canvases are lenses onto it.**

This is the only direction that makes the existing capabilities feel like one product without discarding the writing experience, the SQLite foundation, or the structured-data investment. It is more ambitious than a document-first app and less abstract than a universal block system.

### 16.2 Key trade-offs

| Trade-off | Chosen side | Cost | Mitigation |
|---|---|---|---|
| Unity vs migration risk | One object model | Complex merge and compatibility work | Deterministic migration, backups, legacy ID map, adapters |
| Power vs abstraction | Types/properties exist | Users could be overwhelmed | Document-first defaults, hide types until needed, templates |
| Local-first vs collaboration | Local-first single-user now | No real-time multiplayer | Revisions + SSE; design extension points for CRDT later |
| SQLite vs scale | SQLite | Vertical scaling and query complexity | Typed indexes, FTS5, pagination, background jobs |
| Markdown vs rich structure | Markdown body + SQLite properties | Round-trip limitations | TipTap Markdown, frontmatter preservation, JSON backup |
| Clean navigation vs familiarity | One Library tree | Users must relearn where things are | Redirects, smart groups, onboarding, one release of compatibility |
| Build vs buy | Keep proven libraries | Dependency surface | Radix, TanStack Query/Table, dnd-kit only where they replace weak hand-rolled UI |

### 16.3 Decisions requiring your approval

1. **Adopt the object kernel and merge page/record identity.** Recommended: yes. This is the foundational decision; without it the rest is cosmetic.
2. **Make Collection an object and views representations.** Recommended: yes. It resolves canvas/database/AI reference consistency.
3. **Collapse the sidebar into Home + Library (plus smart groups), removing Graph/Canvas/Tags/AI Conversations as destinations.** Recommended: yes, with legacy redirects.
4. **Turn Graph and Canvas into view kinds hosted by collections/workspace.** Recommended: yes.
5. **Make AI one contextual panel with explicit context chips and confirmed writes.** Recommended: yes.
6. **Keep Markdown as the canonical body and SQLite as the canonical metadata store.** Recommended: yes.
7. **Adopt TanStack Query, Radix primitives, TanStack Table, and dnd-kit where they replace hand-rolled UI.** Recommended: yes, incrementally.
8. **Defer CRDT multiplayer, plugins, and multiple types per object.** Recommended: yes.
9. **Commit to a staged migration with compatibility adapters rather than a big-bang rewrite.** Recommended: yes.

### 16.4 Assumptions

Where user intent could not be determined, I made these assumptions:

- Mindora is primarily a single-user, local-first product for now, not a team wiki.
- The existing capability areas (documents, collections, graph, canvas, AI, MCP, backup) should remain part of the product, not be cut.
- Markdown portability is a core value.
- Existing user data must be preserved; no destructive reset is acceptable.
- The product should keep its warm, editorial, light/dark visual identity rather than become a generic dark AI app.
- Real-time multiplayer is not required in the next phase.
- No screenshot was supplied, so visual diagnosis is based on the running application.

### 16.5 One-sentence verdict

**Mindora should stop being many apps with one sidebar and become one object with many lenses.**
