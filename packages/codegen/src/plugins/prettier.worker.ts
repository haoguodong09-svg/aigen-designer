export interface PrettierWorkerFileInput {
  code: string;
  key: string;
  parser: string;
}

export interface PrettierWorkerFileOutput {
  error?: string;
  formatted?: string;
  key: string;
}

export type PrettierWorkerRequest =
  | {
      files: PrettierWorkerFileInput[];
      id: number;
      type: 'format';
    }
  | {
      id: number;
      type: 'warmup';
    };

export type PrettierWorkerResponse =
  | {
      error: string;
      id: number;
      type: 'error';
    }
  | {
      id: number;
      ready: boolean;
      type: 'warmed';
    }
  | {
      id: number;
      results: PrettierWorkerFileOutput[];
      type: 'formatted';
    };

type FormatFn = (
  code: string,
  options: Record<string, unknown>,
) => Promise<string>;

interface WorkerPrettierBundle {
  format: FormatFn;
  plugins: unknown[];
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

let cachedWorkerPrettierPromise: null | Promise<null | WorkerPrettierBundle> =
  null;

async function loadWorkerPrettier(): Promise<null | WorkerPrettierBundle> {
  if (!cachedWorkerPrettierPromise) {
    cachedWorkerPrettierPromise = (async () => {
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
          cachedWorkerPrettierPromise = null;
          return null;
        }

        return {
          format: standalone.format.bind(standalone),
          plugins: [
            unwrapPluginModule(babelMod),
            unwrapPluginModule(estreeMod),
            unwrapPluginModule(htmlMod),
            unwrapPluginModule(postcssMod),
            unwrapPluginModule(tsMod),
          ],
        };
      } catch {
        cachedWorkerPrettierPromise = null;
        return null;
      }
    })();
  }
  return await cachedWorkerPrettierPromise;
}

/**
 * 纯异步请求处理器（导出供单测直接验证协议与单文件容错，不依赖真实 Worker 全局）。
 */
export async function handlePrettierWorkerRequest(
  request: PrettierWorkerRequest,
): Promise<PrettierWorkerResponse> {
  if (request.type === 'warmup') {
    const bundle = await loadWorkerPrettier();
    return {
      id: request.id,
      ready: Boolean(bundle),
      type: 'warmed',
    };
  }

  if (request.type === 'format') {
    const bundle = await loadWorkerPrettier();
    if (!bundle) {
      return {
        error: 'Prettier standalone bundle unavailable in worker',
        id: request.id,
        type: 'error',
      };
    }

    const results: PrettierWorkerFileOutput[] = [];
    for (const file of request.files) {
      try {
        const formatted = await bundle.format(file.code, {
          parser: file.parser,
          plugins: bundle.plugins,
          semi: true,
          singleQuote: true,
          tabWidth: 2,
          trailingComma: 'all',
        });
        results.push({ formatted, key: file.key });
      } catch (error) {
        results.push({
          error: error instanceof Error ? error.message : String(error),
          key: file.key,
        });
      }
    }

    return {
      id: request.id,
      results,
      type: 'formatted',
    };
  }

  return {
    error: `Unknown prettier worker request type`,
    id: (request as { id: number }).id,
    type: 'error',
  };
}

// Worker 全局入口：仅在 Web Worker 线程注册，Node / Vitest / SSR 导入不触发副作用
const workerGlobal = globalThis as typeof globalThis & {
  addEventListener?: (
    type: 'message',
    listener: (e: MessageEvent<PrettierWorkerRequest>) => void,
  ) => void;
  postMessage?: (message: PrettierWorkerResponse) => void;
};

if (
  typeof window === 'undefined' &&
  typeof workerGlobal.postMessage === 'function' &&
  typeof workerGlobal.addEventListener === 'function'
) {
  workerGlobal.addEventListener('message', (event) => {
    const req = event.data;
    if (!req || typeof req.id !== 'number') return;
    void handlePrettierWorkerRequest(req)
      .then((res) => {
        workerGlobal.postMessage?.(res);
      })
      .catch((error) => {
        workerGlobal.postMessage?.({
          error: error instanceof Error ? error.message : String(error),
          id: req.id,
          type: 'error',
        });
      });
  });
}
