import type { VirtualFileLanguage } from '@aigen-designer/types';
import type { HighlighterCore, LanguageInput, ThemeInput } from 'shiki/core';

export interface HighlightToken {
  color?: string;
  content: string;
  fontStyle?: number;
}

export type HighlightLine = HighlightToken[];

type ShikiLangName =
  | 'css'
  | 'html'
  | 'javascript'
  | 'json'
  | 'markdown'
  | 'text'
  | 'typescript'
  | 'vue';

type ShikiThemeName = 'github-dark' | 'github-light';

const SHIKI_LANG_MAP: Record<VirtualFileLanguage, ShikiLangName> = {
  css: 'css',
  html: 'html',
  js: 'javascript',
  json: 'json',
  markdown: 'markdown',
  text: 'text',
  ts: 'typescript',
  vue: 'vue',
};

const LANG_LOADERS: Record<Exclude<ShikiLangName, 'text'>, LanguageInput> = {
  css: () => import('shiki/langs/css.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  vue: () => import('shiki/langs/vue.mjs'),
};

const THEME_LOADERS: Record<ShikiThemeName, ThemeInput> = {
  'github-dark': () => import('shiki/themes/github-dark.mjs'),
  'github-light': () => import('shiki/themes/github-light.mjs'),
};

const MAX_HIGHLIGHT_CACHE_ENTRIES = 48;
const MAX_HIGHLIGHT_CACHE_CHARS = 200_000;
const highlightCache = new Map<string, HighlightLine[]>();

let highlighterPromise: null | Promise<HighlighterCore> = null;
const loadingLangs = new Map<string, Promise<void>>();
const loadingThemes = new Map<string, Promise<void>>();

function getCachedHighlight(key: string): HighlightLine[] | undefined {
  const cached = highlightCache.get(key);
  if (cached === undefined) return undefined;
  highlightCache.delete(key);
  highlightCache.set(key, cached);
  return cached;
}

function setCachedHighlight(key: string, lines: HighlightLine[]): void {
  if (key.length > MAX_HIGHLIGHT_CACHE_CHARS) return;
  if (highlightCache.has(key)) {
    highlightCache.delete(key);
  }
  highlightCache.set(key, lines);
  while (highlightCache.size > MAX_HIGHLIGHT_CACHE_ENTRIES) {
    const oldest = highlightCache.keys().next().value;
    if (oldest === undefined) break;
    highlightCache.delete(oldest);
  }
}

async function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = (async () => {
      const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] =
        await Promise.all([
          import('shiki/core'),
          import('shiki/engine/javascript'),
        ]);

      return await createHighlighterCore({
        engine: createJavaScriptRegexEngine(),
        langs: [],
        themes: [],
      });
    })().catch((error) => {
      highlighterPromise = null;
      throw error;
    });
  }
  return await highlighterPromise;
}

async function ensureLanguageLoaded(
  highlighter: HighlighterCore,
  lang: Exclude<ShikiLangName, 'text'>,
): Promise<void> {
  if (highlighter.getLoadedLanguages().includes(lang)) return;
  let pending = loadingLangs.get(lang);
  if (!pending) {
    pending = highlighter.loadLanguage(LANG_LOADERS[lang]).finally(() => {
      loadingLangs.delete(lang);
    });
    loadingLangs.set(lang, pending);
  }
  await pending;
}

async function ensureThemeLoaded(
  highlighter: HighlighterCore,
  theme: ShikiThemeName,
): Promise<void> {
  if (highlighter.getLoadedThemes().includes(theme)) return;
  let pending = loadingThemes.get(theme);
  if (!pending) {
    pending = highlighter.loadTheme(THEME_LOADERS[theme]).finally(() => {
      loadingThemes.delete(theme);
    });
    loadingThemes.set(theme, pending);
  }
  await pending;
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
 * 按需加载单语言与单主题并缓存结果，避免 v-html 与无关语言语法编译开销。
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

  const theme: ShikiThemeName = isDark ? 'github-dark' : 'github-light';
  const cacheKey = `${theme}\0${mappedLang}\0${code}`;
  const cached = getCachedHighlight(cacheKey);
  if (cached) {
    return cached;
  }

  try {
    const highlighter = await getHighlighter();
    await Promise.all([
      ensureLanguageLoaded(highlighter, mappedLang),
      ensureThemeLoaded(highlighter, theme),
    ]);
    const { tokens } = highlighter.codeToTokens(code, {
      lang: mappedLang,
      theme,
    });
    const lines = tokens.map((line) =>
      line.map((token) => ({
        color: token.color,
        content: token.content,
        fontStyle: token.fontStyle,
      })),
    );
    setCachedHighlight(cacheKey, lines);
    return lines;
  } catch {
    return buildPlainHighlightLines(code);
  }
}
