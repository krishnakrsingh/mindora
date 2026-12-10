# Mermaid Diagrams in Mindora

Mindora uses the real **Mermaid** library, not a custom subset renderer.

## Where diagrams render

- Fenced code blocks in a document's **Read** mode (` ```mermaid ... ``` `).
- Mermaid code blocks in the rich editor show a live rendered diagram with an expandable source editor.
- Canvas diagram nodes.

## Supported syntax

Anything supported by the installed Mermaid version, including flowcharts, sequence diagrams, class diagrams, state diagrams, ER diagrams, Gantt charts, pie charts, mind maps, timelines, and more. Diagram types are code-split and loaded on demand.

## Example

````markdown
```mermaid
graph TD
  User[Knowledge Worker] --> Editor[Block Editor]
  Editor --> Storage[(SQLite)]
  Storage --> AI[Retrieval]
```
````

## Security

Mermaid is initialized with `securityLevel: 'strict'`. Rendered SVG is sanitized with DOMPurify; scripts, event-handler attributes, iframes, objects, embeds, and `foreignObject` are forbidden. Diagram labels are still treated as untrusted content.

## Troubleshooting

- Invalid Mermaid syntax shows an error in place of the diagram rather than crashing the page.
- Mermaid's parser is strict about indentation and quotes around labels with special characters.
- Very large diagrams may overflow horizontally; the container scrolls.
- In the editor, click **Edit diagram source** under the rendered diagram to change the code.
