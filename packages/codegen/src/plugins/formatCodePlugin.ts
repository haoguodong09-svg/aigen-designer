import type { CodegenPlugin, VirtualFile } from '@aigen-designer/types';

import { getFullVirtualFilePath } from '../core/virtualFs';
import { formatFilesInWorker } from './prettierWorkerBridge';

interface PrettierStandaloneBundle {
  format: (code: string, options: Record<string, unknown>) => Promise<string>;
  plugins: Record<string, unknown>;
}

type FormatFn = PrettierStandaloneBundle['format'];

const MAX_FORMAT_CACHE_ENTRIES = 128;
const MAX_CACHE_ENTRY_CHARS = 200_000;
const formatCache = new Map<string, string>();

function getCachedFormat(key: string): string | undefined {
  const cached = formatCache.get(key);
  if (cached === undefined) return undefined;
  formatCache.delete(key);
  formatCache.set(key, cached);
  return cached;
}

function setCachedFormat(key: string, formatted: string): void {
  if (
    key.length > MAX_CACHE_ENTRY_CHARS ||
    formatted.length > MAX_CACHE_ENTRY_CHARS
  ) {
    return;
  }
  if (formatCache.has(key)) {
    formatCache.delete(key);
  }
  formatCache.set(key, formatted);
  while (formatCache.size > MAX_FORMAT_CACHE_ENTRIES) {
    const oldest = formatCache.keys().next().value;
    if (oldest === undefined) break;
    formatCache.delete(oldest);
  }
}

export function clearFormatCodeCache(): void {
  formatCache.clear();
}

function shouldYieldBetweenFiles(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    !/jsdom/i.test(navigator.userAgent)
  );
}

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function unwrapModuleDefault(mod: unknown): unknown {
  if (typeof mod === 'object' && mod !== null && 'default' in mod) {
    const def = (mod as { default?: unknown }).default;
    if (def !== undefined && def !== null) return def;
  }
  return mod;
}

function hasFormatMethod(value: unknown): value is { format: FormatFn } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'format' in value &&
    typeof (value as { format?: unknown }).format === 'function'
  );
}

function hasPrettierPluginShape(
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    ('parsers' in value || 'printers' in value || 'languages' in value)
  );
}

function unwrapPluginModule(mod: unknown): unknown {
  const unwrapped = unwrapModuleDefault(mod);
  if (hasPrettierPluginShape(unwrapped)) return unwrapped;
  if (hasPrettierPluginShape(mod)) return mod;
  return unwrapped;
}

let cachedPrettierPromise: null | Promise<null | PrettierStandaloneBundle> =
  null;

async function loadPrettierStandalone(): Promise<null | PrettierStandaloneBundle> {
  if (!cachedPrettierPromise) {
    cachedPrettierPromise = (async () => {
      try {
        const [standaloneMod, htmlMod, babelMod, tsMod, estreeMod, postcssMod] =
          await Promise.all([
            import('prettier/standalone'),
            import('prettier/plugins/html'),
            import('prettier/plugins/babel'),
            import('prettier/plugins/typescript'),
            import('prettier/plugins/estree'),
            import('prettier/plugins/postcss'),
          ]);

        const standaloneCandidate = unwrapModuleDefault(standaloneMod);
        const standalone = hasFormatMethod(standaloneCandidate)
          ? standaloneCandidate
          : hasFormatMethod(standaloneMod)
            ? standaloneMod
            : null;
        if (!standalone) {
          cachedPrettierPromise = null;
          return null;
        }

        return {
          format: standalone.format.bind(standalone),
          plugins: {
            babel: unwrapPluginModule(babelMod),
            estree: unwrapPluginModule(estreeMod),
            html: unwrapPluginModule(htmlMod),
            postcss: unwrapPluginModule(postcssMod),
            typescript: unwrapPluginModule(tsMod),
          },
        };
      } catch {
        cachedPrettierPromise = null;
        return null;
      }
    })();
  }
  return cachedPrettierPromise;
}

function resolveParser(file: VirtualFile): null | string {
  const name = file.fileName.toLowerCase();
  if (name.endsWith('.vue')) return 'vue';
  if (name.endsWith('.ts') || name.endsWith('.mts')) return 'typescript';
  if (name.endsWith('.js') || name.endsWith('.mjs')) return 'babel';
  if (name.endsWith('.json')) return 'json';
  if (name.endsWith('.html')) return 'html';
  if (name.endsWith('.css')) return 'css';
  return null;
}

/**
 * Prettier v3 standalone 异步格式化插件（浏览器 Worker 优先 + LRU 缓存 + Node/异常自动回退）：
 * - 命中 LRU 缓存的未变更文件 O(1) 直接返回；
 * - 浏览器端优先将未命中文件批量交由 ES Module Web Worker 格式化，主线程零阻塞；
 * - Worker 不可用或异常时自动降级至主线程（浏览器环境文件间自动时间切片），保持单文件失败降级语义。
 */
export function createFormatCodePlugin(): CodegenPlugin {
  return {
    name: 'format-code',
    async transformEnd(ctx) {
      if (ctx.options.format === false) {
        ctx.shared.formatted = false;
        return;
      }

      const misses: Array<{
        cacheKey: string;
        file: VirtualFile;
        fullPath: string;
        parser: string;
      }> = [];
      let formattedAny = false;

      for (const file of ctx.getFiles()) {
        const parser = resolveParser(file);
        if (!parser) continue;
        const cacheKey = `${parser}\0${file.fileContent}`;
        const cached = getCachedFormat(cacheKey);
        if (cached !== undefined) {
          ctx.addFile({
            ...file,
            fileContent: cached,
          });
          formattedAny = true;
          continue;
        }
        misses.push({
          cacheKey,
          file,
          fullPath: getFullVirtualFilePath(file),
          parser,
        });
      }

      if (misses.length === 0) {
        ctx.shared.formatted = formattedAny;
        return;
      }

      // 优先走 Web Worker（主线程 0 ms 阻塞）
      const workerResults = await formatFilesInWorker(
        misses.map((item) => ({
          code: item.file.fileContent,
          key: item.fullPath,
          parser: item.parser,
        })),
      );

      if (workerResults !== null) {
        const resultMap = new Map(workerResults.map((r) => [r.key, r]));
        for (const miss of misses) {
          const itemResult = resultMap.get(miss.fullPath);
          if (typeof itemResult?.formatted === 'string') {
            setCachedFormat(miss.cacheKey, itemResult.formatted);
            ctx.addFile({
              ...miss.file,
              fileContent: itemResult.formatted,
            });
            formattedAny = true;
          } else {
            const detail =
              itemResult?.error ?? 'Worker 格式化未返回对应文件结果';
            ctx.addDiagnostic({
              code: 'PRETTIER_FORMAT_WARNING',
              detail,
              filePath: miss.fullPath,
              level: 'warning',
              message: `文件 "${miss.fullPath}" 格式化失败，已保留原始输出：${detail}`,
            });
          }
        }
        ctx.shared.formatted = formattedAny;
        return;
      }

      // 回退至主线程 Prettier standalone
      const bundle = await loadPrettierStandalone();
      if (!bundle) {
        ctx.shared.formatted = formattedAny;
        ctx.addDiagnostic({
          code: 'PRETTIER_UNAVAILABLE',
          level: 'warning',
          message:
            'Prettier standalone 插件加载失败，已跳过格式化并保留原始生成代码。',
        });
        return;
      }

      const allPlugins = Object.values(bundle.plugins);
      const shouldYield = shouldYieldBetweenFiles();

      for (const [i, miss] of misses.entries()) {
        if (shouldYield && i > 0) {
          await yieldToMain();
        }
        try {
          const formatted = await bundle.format(miss.file.fileContent, {
            parser: miss.parser,
            plugins: allPlugins,
            semi: true,
            singleQuote: true,
            tabWidth: 2,
            trailingComma: 'all',
          });
          setCachedFormat(miss.cacheKey, formatted);
          ctx.addFile({
            ...miss.file,
            fileContent: formatted,
          });
          formattedAny = true;
        } catch (error) {
          ctx.addDiagnostic({
            code: 'PRETTIER_FORMAT_WARNING',
            detail: error instanceof Error ? error.message : String(error),
            filePath: miss.fullPath,
            level: 'warning',
            message: `文件 "${miss.fullPath}" 格式化失败，已保留原始输出：${error instanceof Error ? error.message : String(error)}`,
          });
        }
      }

      ctx.shared.formatted = formattedAny;
    },
  };
}
