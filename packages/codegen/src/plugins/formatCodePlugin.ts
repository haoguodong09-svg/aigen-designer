import type { CodegenPlugin, VirtualFile } from '@aigen-designer/types';

import { getFullVirtualFilePath } from '../core/virtualFs';

interface PrettierStandaloneBundle {
  format: (code: string, options: Record<string, unknown>) => Promise<string>;
  plugins: Record<string, unknown>;
}

type FormatFn = PrettierStandaloneBundle['format'];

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
        if (!standalone) return null;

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
 * Prettier v3 standalone 异步格式化插件（浏览器 & Node 双端零 CJS 兼容）：
 * 显式加载 prettier/plugins/estree，按文件类型异步格式化，单文件失败时优雅降级并输出 warning。
 */
export function createFormatCodePlugin(): CodegenPlugin {
  return {
    name: 'format-code',
    async transformEnd(ctx) {
      if (ctx.options.format === false) {
        ctx.shared.formatted = false;
        return;
      }

      const bundle = await loadPrettierStandalone();
      if (!bundle) {
        ctx.shared.formatted = false;
        ctx.addDiagnostic({
          code: 'PRETTIER_UNAVAILABLE',
          level: 'warning',
          message:
            'Prettier standalone 插件加载失败，已跳过格式化并保留原始生成代码。',
        });
        return;
      }

      const allPlugins = Object.values(bundle.plugins);
      let formattedAny = false;

      for (const file of ctx.getFiles()) {
        const parser = resolveParser(file);
        if (!parser) continue;
        try {
          const formatted = await bundle.format(file.fileContent, {
            parser,
            plugins: allPlugins,
            semi: true,
            singleQuote: true,
            tabWidth: 2,
            trailingComma: 'all',
          });
          ctx.addFile({
            ...file,
            fileContent: formatted,
          });
          formattedAny = true;
        } catch (error) {
          ctx.addDiagnostic({
            code: 'PRETTIER_FORMAT_WARNING',
            detail: error instanceof Error ? error.message : String(error),
            filePath: getFullVirtualFilePath(file),
            level: 'warning',
            message: `文件 "${getFullVirtualFilePath(file)}" 格式化失败，已保留原始输出：${error instanceof Error ? error.message : String(error)}`,
          });
        }
      }

      ctx.shared.formatted = formattedAny;
    },
  };
}
