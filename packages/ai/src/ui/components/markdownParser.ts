/**
 * 零依赖安全 Markdown AST 解析器（绝不输出原始 HTML，彻底避免 XSS 风险）
 */
export type InlineToken =
  | { href: string; text: string; type: 'link' }
  | { text: string; type: 'bold' }
  | { text: string; type: 'code' }
  | { text: string; type: 'italic' }
  | { text: string; type: 'strike' }
  | { text: string; type: 'text' };

export type TableAlignment = 'center' | 'left' | 'right';

export interface MarkdownListItem {
  level: 0 | 1;
  tokens: InlineToken[];
}

export type MarkdownBlock =
  | {
      alignments: TableAlignment[];
      headers: InlineToken[][];
      rows: InlineToken[][][];
      type: 'table';
    }
  | { code: string; lang: string; type: 'code' }
  | { items: MarkdownListItem[]; ordered: boolean; type: 'list' }
  | { level: 1 | 2 | 3 | 4; tokens: InlineToken[]; type: 'heading' }
  | { lines: InlineToken[][]; type: 'blockquote' }
  | { tokens: InlineToken[]; type: 'paragraph' }
  | { type: 'hr' };

function isSafeHttpUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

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

    // 2. 安全链接 [label](https://...)
    if (input[cursor] === '[') {
      const labelEnd = input.indexOf(']', cursor + 1);
      if (labelEnd !== -1 && input[labelEnd + 1] === '(') {
        const urlEnd = input.indexOf(')', labelEnd + 2);
        if (urlEnd !== -1) {
          const label = input.slice(cursor + 1, labelEnd);
          const href = input.slice(labelEnd + 2, urlEnd).trim();
          if (label && isSafeHttpUrl(href)) {
            tokens.push({ href, text: label, type: 'link' });
            cursor = urlEnd + 1;
            continue;
          }
        }
      }
    }

    // 3. 删除线 ~~...~~
    if (input[cursor] === '~' && input[cursor + 1] === '~') {
      const end = input.indexOf('~~', cursor + 2);
      if (end !== -1 && end > cursor + 2) {
        tokens.push({ text: input.slice(cursor + 2, end), type: 'strike' });
        cursor = end + 2;
        continue;
      }
    }

    // 4. 加粗 **...**
    if (input[cursor] === '*' && input[cursor + 1] === '*') {
      const end = input.indexOf('**', cursor + 2);
      if (end !== -1 && end > cursor + 2) {
        tokens.push({ text: input.slice(cursor + 2, end), type: 'bold' });
        cursor = end + 2;
        continue;
      }
    }

    // 5. 斜体 *...*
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
      input[nextSpecial] !== '*' &&
      input[nextSpecial] !== '~' &&
      input[nextSpecial] !== '['
    ) {
      nextSpecial += 1;
    }
    tokens.push({ text: input.slice(cursor, nextSpecial), type: 'text' });
    cursor = nextSpecial;
  }

  return tokens;
}

const HEADING_RE = /^(#{1,4})\s+(\S.*)$/;
const HR_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const UNORDERED_RE = /^([ \t]*)[-*][ \t]+(\S.*)$/;
const ORDERED_RE = /^([ \t]*)\d+\.[ \t]+(\S.*)$/;
const BLOCKQUOTE_RE = /^\s*>\s?(.*)$/;
const TABLE_SEP_CELL_RE = /^:?-{2,}:?$/;

/**
 * 按未转义的 `|` 切分 GFM 表格行，支持行内代码中的 `|` 与 `\|` 转义
 */
function splitTableCells(line: string): null | string[] {
  let content = line.trim();
  if (!content.includes('|')) return null;
  if (content.startsWith('|')) content = content.slice(1);
  if (content.endsWith('|') && !content.endsWith(String.raw`\|`)) {
    content = content.slice(0, -1);
  }

  const cells: string[] = [];
  let current = '';
  let inCode = false;

  for (let idx = 0; idx < content.length; idx += 1) {
    const ch = content[idx];
    if (ch === '\\' && content[idx + 1] === '|') {
      current += '|';
      idx += 1;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function parseTableSeparator(line: string): null | TableAlignment[] {
  const rawCells = splitTableCells(line);
  if (!rawCells || rawCells.length === 0) return null;
  const alignments: TableAlignment[] = [];
  for (const cell of rawCells) {
    if (!TABLE_SEP_CELL_RE.test(cell)) return null;
    const leftColon = cell.startsWith(':');
    const rightColon = cell.endsWith(':');
    if (leftColon && rightColon) alignments.push('center');
    else if (rightColon) alignments.push('right');
    else alignments.push('left');
  }
  return alignments;
}

function isTableStart(lines: string[], index: number): boolean {
  if (index + 1 >= lines.length) return false;
  const headerCells = splitTableCells(lines[index]);
  const alignments = parseTableSeparator(lines[index + 1]);
  if (!headerCells || !alignments) return false;
  return headerCells.length > 0 && headerCells.length === alignments.length;
}

function isBlockStarter(lines: string[], index: number): boolean {
  const line = lines[index];
  if (!line.trim()) return true;
  if (line.trimStart().startsWith('```')) return true;
  if (HR_RE.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (UNORDERED_RE.test(line)) return true;
  if (ORDERED_RE.test(line)) return true;
  if (isTableStart(lines, index)) return true;
  return false;
}

export function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
  if (!raw) return [];
  const lines = raw.replaceAll('\r\n', '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 1. 代码块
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

    // 2. 空行跳过
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 3. 分割线
    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // 4. 标题 h1–h4
    const headingMatch = line.match(HEADING_RE);
    if (headingMatch) {
      blocks.push({
        level: headingMatch[1].length as 1 | 2 | 3 | 4,
        tokens: parseInlineTokens(headingMatch[2]),
        type: 'heading',
      });
      i += 1;
      continue;
    }

    // 5. GFM 表格
    if (isTableStart(lines, i)) {
      const headerCells = splitTableCells(lines[i]) ?? [];
      const alignments = parseTableSeparator(lines[i + 1]) ?? [];
      const colCount = headerCells.length;
      const headers = headerCells.map((cell) => parseInlineTokens(cell));
      const rows: InlineToken[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim()) {
        if (isBlockStarter(lines, i) && !lines[i].includes('|')) break;
        const rowCells = splitTableCells(lines[i]);
        if (!rowCells) break;
        const normalized = Array.from({ length: colCount }, (_, colIdx) =>
          parseInlineTokens(rowCells[colIdx] ?? ''),
        );
        rows.push(normalized);
        i += 1;
      }
      blocks.push({ alignments, headers, rows, type: 'table' });
      continue;
    }

    // 6. 引用块
    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: InlineToken[][] = [];
      while (i < lines.length) {
        const match = lines[i].match(BLOCKQUOTE_RE);
        if (!match) break;
        quoteLines.push(parseInlineTokens(match[1]));
        i += 1;
      }
      blocks.push({ lines: quoteLines, type: 'blockquote' });
      continue;
    }

    // 7. 无序列表（支持一级与二级缩进）
    if (UNORDERED_RE.test(line)) {
      const items: MarkdownListItem[] = [];
      while (i < lines.length) {
        const match = lines[i].match(UNORDERED_RE);
        if (!match) break;
        const indent = match[1].replaceAll('\t', '  ').length;
        items.push({
          level: indent >= 2 ? 1 : 0,
          tokens: parseInlineTokens(match[2]),
        });
        i += 1;
      }
      blocks.push({ ordered: false, type: 'list', items });
      continue;
    }

    // 8. 有序列表（支持一级与二级缩进）
    if (ORDERED_RE.test(line)) {
      const items: MarkdownListItem[] = [];
      while (i < lines.length) {
        const match = lines[i].match(ORDERED_RE);
        if (!match) break;
        const indent = match[1].replaceAll('\t', '  ').length;
        items.push({
          level: indent >= 2 ? 1 : 0,
          tokens: parseInlineTokens(match[2]),
        });
        i += 1;
      }
      blocks.push({ ordered: true, type: 'list', items });
      continue;
    }

    // 9. 普通段落
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length && !isBlockStarter(lines, i)) {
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
