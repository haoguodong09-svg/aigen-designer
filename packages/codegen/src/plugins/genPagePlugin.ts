import type { CodegenPlugin } from '@aigen-designer/types';

import { assemblePageSfc } from '../compilers/sfcAssembler';
import { buildUsePageContextModule } from '../compilers/usePageContextTemplate';
import { createVirtualFile } from '../core/virtualFs';

/**
 * 页面 SFC 生成插件：
 * - 单页 SFC 模式：产出 `<PageName>.vue`（含内联 usePageContext 与按需降级提示）
 * - 完整工程模式：产出 `src/views/<PageName>.vue`、`src/composables/usePageContext.{ts,js}` 及按需抽离的 `src/components/*.vue`
 */
export function createGenPagePlugin(): CodegenPlugin {
  return {
    name: 'gen-page',
    transform(ctx) {
      const {
        customAdapters,
        lang,
        mode,
        pageName,
        pluginManager,
        scopedCss,
        targetUi,
      } = ctx.options;

      const assembled = assemblePageSfc(ctx.schema, {
        customAdapters,
        lang,
        mode,
        pluginManager,
        scopedCss,
        targetUi,
      });

      const entryFile =
        mode === 'project' ? `src/views/${pageName}.vue` : `${pageName}.vue`;

      ctx.addFile(
        createVirtualFile(entryFile, assembled.sfcContent, {
          category: 'page',
          language: 'vue',
        }),
      );

      if (mode === 'project') {
        const ext = lang === 'ts' ? 'ts' : 'js';
        ctx.addFile(
          createVirtualFile(
            `src/composables/usePageContext.${ext}`,
            buildUsePageContextModule(targetUi, lang),
            {
              category: 'composable',
              language: lang,
            },
          ),
        );

        for (const compFile of assembled.localComponents) {
          ctx.addFile(compFile);
        }
      }

      for (const diag of assembled.diagnostics) {
        ctx.addDiagnostic({
          ...diag,
          filePath: diag.filePath ?? entryFile,
        });
      }

      ctx.shared.entryFile = entryFile;
      ctx.shared.componentCount = assembled.componentCount;
      ctx.shared.adapterPackages = assembled.packages;
      ctx.shared.usedIconNames = assembled.usedIconNames;
    },
  };
}
