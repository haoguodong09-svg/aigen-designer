/**
 * 零依赖安全 Markdown AST 解析器（绝不输出原始 HTML，彻底避免 XSS 风险）
 */
export type InlineToken =
  | { text: string; type: 'bold' }
  | { text: string; type: 'code' }
  | { text: string; type: 'italic' }
  | { text: string; type: 'text' };

export type MarkdownBlock =
  | { code: string; lang: string; type: 'code' }
  | { items: InlineToken[][]; ordered: boolean; type: 'list' }
  | { level: 1 | 2 | 3; tokens: InlineToken[]; type: 'heading' }
  | { tokens: InlineToken[]; type: 'paragraph' };

export function parseInlineTokens(input: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let cursor = 0;

  while (cursor < input.length) {
    // 1. 行内代码 `...`
    if (input[cursor] === '`') {
      const end = input.indexOf('`', cursor + 1);
      if (end !== -1) {
        tokens.push({ text: input.slice(cursor + 1, end), type: 'code' });
        cursor = end + 1;
        continue;
      }
    }
    // 2. 加粗 **...**
    if (input[cursor] === '*' && input[cursor + 1] === '*') {
      const end = input.indexOf('**', cursor + 2);
      if (end !== -1) {
        tokens.push({ text: input.slice(cursor + 2, end), type: 'bold' });
        cursor = end + 2;
        continue;
      }
    }
    // 3. 斜体 *...*
    if (input[cursor] === '*') {
      const end = input.indexOf('*', cursor + 1);
      if (end !== -1 && end > cursor + 1) {
        tokens.push({ text: input.slice(cursor + 1, end), type: 'italic' });
        cursor = end + 1;
        continue;
      }
    }

    // 普通文本直到下一个可能标记
    let nextSpecial = cursor + 1;
    while (
      nextSpecial < input.length &&
      input[nextSpecial] !== '`' &&
      input[nextSpecial] !== '*'
    ) {
      nextSpecial += 1;
    }
    tokens.push({ text: input.slice(cursor, nextSpecial), type: 'text' });
    cursor = nextSpecial;
  }

  return tokens;
}

export function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
  if (!raw) return [];
  const lines = raw.replaceAll('\r\n', '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 代码块
    if (line.trimStart().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // 跳过结束 ```
      blocks.push({ code: codeLines.join('\n'), lang, type: 'code' });
      continue;
    }

    // 空行跳过
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 标题
    const headingMatch = line.match(/^(#{1,3})\s+(\S.*)$/);
    if (headingMatch) {
      blocks.push({
        level: headingMatch[1].length as 1 | 2 | 3,
        tokens: parseInlineTokens(headingMatch[2]),
        type: 'heading',
      });
      i += 1;
      continue;
    }

    // 无序列表
    if (/^\s*[-*]\s+/.test(line)) {
      const items: InlineToken[][] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(parseInlineTokens(lines[i].replace(/^\s*[-*]\s+/, '')));
        i += 1;
      }
      blocks.push({ ordered: false, type: 'list', items });
      continue;
    }

    // 有序列表
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: InlineToken[][] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(parseInlineTokens(lines[i].replace(/^\s*\d+\.\s+/, '')));
        i += 1;
      }
      blocks.push({ ordered: true, type: 'list', items });
      continue;
    }

    // 普通段落
    const paraLines: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trimStart().startsWith('```') &&
      !/^#{1,3}\s+/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({
      tokens: parseInlineTokens(paraLines.join('\n')),
      type: 'paragraph',
    });
  }

  return blocks;
}
