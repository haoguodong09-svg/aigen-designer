export type ComposerTriggerChar = '/' | '@';

export interface ActiveTriggerMatch {
  /** 光标结束位置（不含） */
  end: number;
  /** 触发符后到光标之间的查询关键字 */
  query: string;
  /** 触发符所在下标（含） */
  start: number;
  trigger: ComposerTriggerChar;
}

const VALID_AT_PREFIX_RE = /[\s,.;:!?()[\]{}"'`，。；：！？（）【】、]/;

/**
 * 识别当前光标位置是否处于有效的 @ 或 / 触发态。
 * - `@` 仅在文本开头或前方为空白/常见标点时触发，避免在 foo@bar.com 邮箱中误触
 * - `/` 仅在行首或前方为空白时触发，避免在 https://... 或路径 a/b 中误触
 * - 触发符与光标之间若包含空白或换行，则认为已结束触发态
 */
export function detectActiveTrigger(
  text: string,
  caretIndex: number,
): ActiveTriggerMatch | null {
  const safeCaret = Math.max(0, Math.min(caretIndex, text.length));
  const beforeCaret = text.slice(0, safeCaret);

  for (let i = beforeCaret.length - 1; i >= 0; i--) {
    const ch = beforeCaret[i];

    // 遇到空白或换行就不再向前扫描，避免跨越上一词
    if (/\s/.test(ch)) {
      return null;
    }

    if (ch === '@') {
      const prev = i === 0 ? '' : beforeCaret[i - 1];
      if (i === 0 || VALID_AT_PREFIX_RE.test(prev)) {
        return {
          end: safeCaret,
          query: beforeCaret.slice(i + 1),
          start: i,
          trigger: '@',
        };
      }
      return null;
    }

    if (ch === '/') {
      const prev = i === 0 ? '' : beforeCaret[i - 1];
      if (i === 0 || /\s/.test(prev)) {
        return {
          end: safeCaret,
          query: beforeCaret.slice(i + 1),
          start: i,
          trigger: '/',
        };
      }
      return null;
    }
  }

  return null;
}

/**
 * 用指定文本替换触发区间，并返回新文本与建议的光标位置
 */
export function replaceTriggerRange(
  text: string,
  match: ActiveTriggerMatch,
  replacement: string,
): { caret: number; text: string } {
  const head = text.slice(0, match.start);
  const tail = text.slice(match.end);
  const next = `${head}${replacement}${tail}`;
  return {
    caret: head.length + replacement.length,
    text: next,
  };
}
