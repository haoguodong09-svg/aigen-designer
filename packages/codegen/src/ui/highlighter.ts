import type { VirtualFileLanguage } from '@aigen-designer/types';
import type { HighlighterCore } from 'shiki/core';

export interface HighlightToken {
  color?: string;
  content: string;
  fontStyle?: number;
}

export type HighlightLine = HighlightToken[];

const SHIKI_LANG_MAP: Record<VirtualFileLanguage, string> = {
  css: 'css',
  html: 'html',
  js: 'javascript',
  json: 'json',
  markdown: 'markdown',
  text: 'text',
  ts: 'typescript',
  vue: 'vue',
};

let highlighterPromise: null | Promise<HighlighterCore> = null;

async function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = (async () => {
      const [
        { createHighlighterCore },
        { createJavaScriptRegexEngine },
        githubLight,
        githubDark,
        vueLang,
        tsLang,
        jsLang,
        jsonLang,
        cssLang,
        htmlLang,
        mdLang,
      ] = await Promise.all([
        import('shiki/core'),
        import('shiki/engine/javascript'),
        import('shiki/themes/github-light.mjs'),
        import('shiki/themes/github-dark.mjs'),
        import('shiki/langs/vue.mjs'),
        import('shiki/langs/typescript.mjs'),
        import('shiki/langs/javascript.mjs'),
        import('shiki/langs/json.mjs'),
        import('shiki/langs/css.mjs'),
        import('shiki/langs/html.mjs'),
        import('shiki/langs/markdown.mjs'),
      ]);

      return await createHighlighterCore({
        engine: createJavaScriptRegexEngine(),
        langs: [vueLang, tsLang, jsLang, jsonLang, cssLang, htmlLang, mdLang],
        themes: [githubLight, githubDark],
      });
    })().catch((error) => {
      highlighterPromise = null;
      throw error;
    });
  }
  return await highlighterPromise;
}

/**
 * 无依赖纯文本行结构（用于 Shiki 首次初始化期间的零闪烁占位及异常降级）
 */
export function buildPlainHighlightLines(code: string): HighlightLine[] {
  if (!code) return [[]];
  return code.split('\n').map((line) => (line ? [{ content: line }] : []));
}

/**
 * 使用细粒度 Shiki（纯 JS 正则引擎，零 WASM）将源码转换为结构化词法 Token 行数组，
 * 避免 v-html，并与行号槽实现像素级对齐。
 */
export async function highlightCodeToLines(
  code: string,
  language: VirtualFileLanguage = 'text',
  isDark = false,
): Promise<HighlightLine[]> {
  if (!code) return [[]];

  const mappedLang = SHIKI_LANG_MAP[language] ?? 'text';
  if (mappedLang === 'text') {
    return buildPlainHighlightLines(code);
  }

  try {
    const highlighter = await getHighlighter();
    const theme = isDark ? 'github-dark' : 'github-light';
    const { tokens } = highlighter.codeToTokens(code, {
      lang: mappedLang,
      theme,
    });
    return tokens.map((line) =>
      line.map((token) => ({
        color: token.color,
        content: token.content,
        fontStyle: token.fontStyle,
      })),
    );
  } catch {
    return buildPlainHighlightLines(code);
  }
}
