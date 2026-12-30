import type {
  CodegenDiagnostic,
  CodegenOptions,
  CodegenPlugin,
  CodegenPluginContext,
  CodegenResult,
  CodegenTargetUi,
  PageSchema,
} from '@aigen-designer/types';

import { deepClone } from '@aigen-designer/utils';

import { toPascalCase } from './naming';
import { VirtualFileSystem } from './virtualFs';

/**
 * 从 pluginManager 自动推断当前画布使用的 UI 组件库
 */
export function detectTargetUi(
  pluginManager?: unknown,
  fallback: CodegenTargetUi = 'element-plus',
): CodegenTargetUi {
  if (pluginManager && typeof pluginManager === 'object') {
    const pm = pluginManager as {
      component?: {
        getConfigByType?: (type: string) => undefined | { bindModel?: string };
      };
      global?: { uiLibrary?: null | string };
    };
    const explicit = pm.global?.uiLibrary;
    if (explicit === 'antd' || explicit === 'element-plus') {
      return explicit;
    }
    // 兼容未显式写入 uiLibrary 的宿主：根据 input 的 bindModel 特征探测
    const inputCfg = pm.component?.getConfigByType?.('input');
    if (inputCfg?.bindModel === 'value') {
      return 'antd';
    }
    const switchCfg = pm.component?.getConfigByType?.('switch');
    if (switchCfg?.bindModel === 'checked') {
      return 'antd';
    }
  }
  return fallback;
}

/**
 * 三阶段插件式源码生成器（借鉴 TinyEngine `transformStart -> transform -> transformEnd`，
 * 修复其原地 mutate 插件数组缺陷，保证 `transformEnd` 在 `finally` 中必执行并支持 `tolerateError`）。
 */
export class CodeGenerator {
  private readonly plugins: CodegenPlugin[];

  constructor(plugins: CodegenPlugin[] = []) {
    // 防御性浅拷贝，绝不 mutate 调用方传入数组
    this.plugins = [...plugins];
  }

  public async generate(
    schema: PageSchema,
    rawOptions: CodegenOptions = {},
  ): Promise<CodegenResult> {
    const targetUi: CodegenTargetUi =
      rawOptions.targetUi ?? detectTargetUi(rawOptions.pluginManager);
    const mode = rawOptions.mode ?? 'project';
    const lang = rawOptions.lang ?? 'ts';
    const pageName = toPascalCase(rawOptions.pageName ?? 'GeneratedPage');
    const projectName =
      (rawOptions.projectName ?? 'aigen-generated-app')
        .trim()
        .toLowerCase()
        .replaceAll(/[^a-z0-9-_]+/g, '-') || 'aigen-generated-app';
    const format = rawOptions.format ?? true;
    const scopedCss = rawOptions.scopedCss ?? false;
    const tolerateError = rawOptions.tolerateError ?? true;

    const vfs = new VirtualFileSystem();
    const diagnostics: CodegenDiagnostic[] = [];
    const shared: Record<string, unknown> = {};

    const ctx: CodegenPluginContext = {
      addDiagnostic: (diagnostic: CodegenDiagnostic) => {
        const exists = diagnostics.some(
          (item) =>
            item.code === diagnostic.code &&
            item.nodeId === diagnostic.nodeId &&
            item.filePath === diagnostic.filePath &&
            item.message === diagnostic.message,
        );
        if (!exists) {
          diagnostics.push(diagnostic);
        }
      },
      addFile: (file) => vfs.add(file),
      getFile: (filePath) => vfs.get(filePath),
      getFiles: () => vfs.list(),
      options: {
        customAdapters: rawOptions.customAdapters,
        format,
        lang,
        mode,
        pageName,
        pluginManager: rawOptions.pluginManager,
        projectName,
        scopedCss,
        targetUi,
        tolerateError,
      },
      removeFile: (filePath) => vfs.remove(filePath),
      schema: deepClone(schema ?? { schemas: [] }),
      shared,
    };

    const runPhase = async (
      phase: 'transform' | 'transformEnd' | 'transformStart',
    ) => {
      // 快照副本遍历，杜绝执行期数组变异
      for (const plugin of this.plugins) {
        const hook = plugin[phase];
        if (typeof hook !== 'function') continue;
        try {
          await hook(ctx);
        } catch (error) {
          const errMsg = error instanceof Error ? error.message : String(error);
          ctx.addDiagnostic({
            code: `PLUGIN_${phase.toUpperCase()}_ERROR`,
            detail: error instanceof Error ? error.stack : undefined,
            level: 'error',
            message: `插件 "${plugin.name}" 在 ${phase} 阶段执行失败：${errMsg}`,
          });
          if (!tolerateError) {
            throw error;
          }
        }
      }
    };

    try {
      await runPhase('transformStart');
      await runPhase('transform');
    } finally {
      await runPhase('transformEnd');
    }

    const entryFile =
      (shared.entryFile as string | undefined) ??
      (mode === 'project' ? `src/views/${pageName}.vue` : `${pageName}.vue`);

    return {
      diagnostics,
      entryFile,
      files: vfs.list(),
      meta: {
        componentCount: Number(shared.componentCount ?? 0),
        formatted: Boolean(shared.formatted),
        lang,
        mode,
        pageName,
        scopedCss,
        targetUi,
      },
    };
  }

  public use(plugin: CodegenPlugin): this {
    this.plugins.push(plugin);
    return this;
  }
}
