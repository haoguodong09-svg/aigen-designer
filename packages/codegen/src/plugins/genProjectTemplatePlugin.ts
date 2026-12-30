import type { CodegenPlugin } from '@aigen-designer/types';

import { buildAigenIconsCss } from '../adapters/components/aigenIconsCss';
import { buildUsePageContextModule } from '../compilers/usePageContextTemplate';
import { createVirtualFile } from '../core/virtualFs';

/**
 * Vite + Vue 3 工程脚手架插件（仅在 mode === 'project' 时生效，支持 TS / JS 双语言切换）
 */
export function createGenProjectTemplatePlugin(): CodegenPlugin {
  return {
    name: 'gen-project-template',
    transform(ctx) {
      if (ctx.options.mode !== 'project') return;

      const { lang, pageName, projectName, targetUi } = ctx.options;
      const isTs = lang === 'ts';
      const ext = isTs ? 'ts' : 'js';

      // 1. index.html
      ctx.addFile(
        createVirtualFile(
          'index.html',
          `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${projectName}</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/main.${ext}"></script>
  </body>
</html>
`,
          { category: 'entry', language: 'html' },
        ),
      );

      // 2. vite.config.{ts,js}
      ctx.addFile(
        createVirtualFile(
          `vite.config.${ext}`,
          `import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
});
`,
          { category: 'config', language: lang },
        ),
      );

      // 3. tsconfig.json / jsconfig.json
      if (isTs) {
        ctx.addFile(
          createVirtualFile(
            'tsconfig.json',
            `${JSON.stringify(
              {
                compilerOptions: {
                  jsx: 'preserve',
                  lib: ['ES2022', 'DOM', 'DOM.Iterable'],
                  module: 'ESNext',
                  moduleResolution: 'Bundler',
                  noEmit: true,
                  noImplicitAny: false,
                  noImplicitThis: false,
                  resolveJsonModule: true,
                  skipLibCheck: true,
                  strict: true,
                  target: 'ES2022',
                  useDefineForClassFields: true,
                },
                include: ['src/**/*.ts', 'src/**/*.d.ts', 'src/**/*.vue'],
              },
              null,
              2,
            )}\n`,
            { category: 'config', language: 'json' },
          ),
        );

        ctx.addFile(
          createVirtualFile(
            'src/env.d.ts',
            `/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, any>;
  export default component;
}
`,
            { category: 'config', language: 'ts' },
          ),
        );
      } else {
        ctx.addFile(
          createVirtualFile(
            'jsconfig.json',
            `${JSON.stringify(
              {
                compilerOptions: {
                  jsx: 'preserve',
                  module: 'ESNext',
                  moduleResolution: 'Bundler',
                  target: 'ES2022',
                },
                include: ['src/**/*'],
              },
              null,
              2,
            )}\n`,
            { category: 'config', language: 'json' },
          ),
        );
      }

      // 4. src/main.{ts,js}
      const usedIconNames = Array.isArray(ctx.shared.usedIconNames)
        ? (ctx.shared.usedIconNames as string[])
        : [];
      let iconStyleImport = '';
      if (usedIconNames.length > 0) {
        const { css, missing } = buildAigenIconsCss(usedIconNames);
        ctx.addFile(
          createVirtualFile('src/styles/aigen-icons.css', css, {
            category: 'style',
            language: 'css',
          }),
        );
        iconStyleImport = "import './styles/aigen-icons.css';\n";
        if (missing.length > 0) {
          ctx.addDiagnostic({
            code: 'MISSING_ICON_ASSET',
            level: 'warning',
            message: `工程模式下未找到以下内置图标样式（将无法渲染对应 SVG）：${missing.join(', ')}`,
          });
        }
      }

      const mainContent =
        targetUi === 'antd'
          ? `import { createApp } from 'vue';
import Antd from 'ant-design-vue';
import 'ant-design-vue/dist/reset.css';
${iconStyleImport}import App from './App.vue';
import './style.css';

createApp(App).use(Antd).mount('#app');
`
          : `import { createApp } from 'vue';
import ElementPlus from 'element-plus';
import 'element-plus/dist/index.css';
${iconStyleImport}import App from './App.vue';
import './style.css';

createApp(App).use(ElementPlus).mount('#app');
`;
      ctx.addFile(
        createVirtualFile(`src/main.${ext}`, mainContent, {
          category: 'entry',
          language: lang,
        }),
      );

      // 5. src/App.vue
      const scriptTag = isTs ? '<script setup lang="ts">' : '<script setup>';
      const appContent =
        targetUi === 'antd'
          ? `${scriptTag}
import zhCN from 'ant-design-vue/es/locale/zh_CN';
import ${pageName} from './views/${pageName}.vue';
</script>

<template>
  <a-config-provider :locale="zhCN">
    <${pageName} />
  </a-config-provider>
</template>
`
          : `${scriptTag}
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import ${pageName} from './views/${pageName}.vue';
</script>

<template>
  <el-config-provider :locale="zhCn">
    <${pageName} />
  </el-config-provider>
</template>
`;
      ctx.addFile(
        createVirtualFile('src/App.vue', appContent, {
          category: 'entry',
          language: 'vue',
        }),
      );

      // 6. src/style.css
      ctx.addFile(
        createVirtualFile(
          'src/style.css',
          `*,
*::before,
*::after {
  box-sizing: border-box;
}

html,
body,
#app {
  margin: 0;
  padding: 0;
  min-height: 100%;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'PingFang SC', 'Microsoft YaHei', sans-serif;
}

.aigen-page {
  min-height: 100vh;
  padding: 16px;
}
`,
          { category: 'style', language: 'css' },
        ),
      );

      // 7. 仅当页面实际引用 usePageContext 时才生成对应 composable
      const entryFilePath =
        typeof ctx.shared.entryFile === 'string'
          ? ctx.shared.entryFile
          : `src/views/${pageName}.vue`;
      const pageContent = ctx.getFile(entryFilePath)?.fileContent ?? '';
      if (pageContent.includes('../composables/usePageContext')) {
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
      }

      // 8. README.md
      ctx.addFile(
        createVirtualFile(
          'README.md',
          `# ${projectName}

由 **AigenDesigner** 源码直出生成的独立 Vue 3 + Vite 工程（零设计器运行时依赖）。

- **目标 UI 库**：${targetUi === 'antd' ? 'Ant Design Vue 4' : 'Element Plus 2'}
- **脚本语言**：${isTs ? 'TypeScript' : 'JavaScript'}
- **页面入口**：\`src/views/${pageName}.vue\`

## 快速启动

\`\`\`bash
pnpm install
pnpm dev
\`\`\`

## 生产构建

\`\`\`bash
pnpm build
\`\`\`
`,
          { category: 'other', language: 'markdown' },
        ),
      );
    },
  };
}
