export interface MarkdownChunk { heading: string; content: string; chunkIndex: number }

export function chunkMarkdown(markdown: string, pageTitle = ''): MarkdownChunk[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const chunks: MarkdownChunk[] = [];
  let heading = pageTitle;
  let buffer: string[] = [];
  let inFence: string | null = null;
  let preamble = true;

  const flush = () => {
    const content = buffer.join('\n').trim();
    buffer = [];
    if (!content) return;
    chunks.push({ heading, content, chunkIndex: chunks.length });
  };

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(```|~~~)/);
    if (fenceMatch) {
      if (inFence === fenceMatch[1]) inFence = null;
      else if (!inFence) inFence = fenceMatch[1];
      buffer.push(line);
      continue;
    }
    if (!inFence) {
      const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (headingMatch) {
        flush();
        heading = headingMatch[2].trim();
        preamble = false;
        buffer.push(line);
        continue;
      }
      if (line.trim() === '' && buffer.length > 0 && !inFence) {
        // Blank lines are retained inside a chunk; chunks are primarily heading-aware.
      }
    }
    buffer.push(line);
    if (preamble && line.trim()) preamble = false;
  }
  flush();
  if (chunks.length === 0 && markdown.trim()) return [{ heading: pageTitle, content: markdown.trim(), chunkIndex: 0 }];
  return chunks;
}
