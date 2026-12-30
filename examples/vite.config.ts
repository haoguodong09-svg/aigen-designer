import type { Plugin, PluginOption, UserConfig } from 'vite';

import { resolve } from 'node:path';
import process from 'node:process';

import vue from '@vitejs/plugin-vue';
import UnoCSS from 'unocss/vite';
import { defineConfig } from 'vite';
import monacoEditorPlugin from 'vite-plugin-monaco-editor';

import { aiDevProxyPlugin } from './vite-plugins/ai-proxy.js';
import nlsPlugin, {
  esbuildPluginMonacoEditorNls,
  Languages,
} from './vite-plugins/nls.js';
import zh_hans from './vite-plugins/zh.json';

// 注意：必须作为第一个 import —— @vue/devtools-kit 在模块顶层初始化时访问 localStorage，
// 垫片需先于其求值（ESM 按 import 声明顺序求值）
import './vite-plugins/node-env.js';

const __dirname = import.meta.dirname;

// vite-plugin-vue-devtools 不能静态 import：vite 打包配置时会将裸模块依赖保留为顶层 import，
// 而 Node ESM 会先求值所有顶层 import 再执行模块体（垫片代码在模块体内），导致
// @vue/devtools-kit 在模块顶层访问 localStorage 时崩溃（dev 与 build 均受影响）。
// 改为在配置函数体内动态加载（此时垫片已生效），生产构建直接跳过。
let vueDevToolsPlugin: (() => PluginOption) | null = null;

export default defineConfig(async (): Promise<UserConfig> => {
  // 生产构建/SSR 下跳过 devtools；开发态需显式设置 VITE_VUE_DEVTOOLS=true 才启用，避免 4x CPU 下抢占首屏主线程
  if (
    process.env.NODE_ENV !== 'production' &&
    process.env.VITE_VUE_DEVTOOLS === 'true'
  ) {
    const mod = await import('vite-plugin-vue-devtools');
    vueDevToolsPlugin = mod.default;
  }
  return {
    base: '/',
    optimizeDeps: {
      esbuildOptions: {
        plugins: [
          // 开发环境下通过esbuild插件进行汉化
          esbuildPluginMonacoEditorNls({
            locale: Languages.zh_hans,
            localeData: zh_hans,
          }),
        ],
      },
    },
    plugins: [
      vueDevToolsPlugin ? vueDevToolsPlugin() : null,
      vue(),
      {
        handleHotUpdate({ file, server }) {
          const normalized = file.replaceAll('\\', '/');
          if (!normalized.includes('/packages/types/src/')) return;
          // 跨包类型变更（如 DesignerProps 新增 props）时主动失效已加载 .vue 模块，避免长驻 dev server 残留旧运行时 props
          const vueMods = [...server.moduleGraph.idToModuleMap.values()].filter(
            (mod) => mod.id && /\.vue(?:\?|$)/.test(mod.id),
          );
          for (const mod of vueMods) {
            server.moduleGraph.invalidateModule(mod);
          }
          if (vueMods.length > 0) {
            server.ws.send({ type: 'full-reload' });
          }
        },
        name: 'aigen-invalidate-external-vue-types',
      } satisfies Plugin,
      aiDevProxyPlugin(),
      // 生产环境汉化
      nlsPlugin({
        locale: Languages.zh_hans,
        localeData: zh_hans,
      }),
      UnoCSS(),
      (
        monacoEditorPlugin as unknown as {
          default: (options: { languageWorkers: string[] }) => PluginOption;
        }
      ).default({
        languageWorkers: ['editorWorkerService', 'json', 'typescript', 'css'],
      }),
    ].filter(Boolean),
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src'),
        // UI 包直接使用 workspace 源码，避免与 core/hooks 的模块实例分裂：
        // UI 包 dist 会把 @aigen-designer/hooks 等别名到伞包 `aigen-designer`，
        // 而 examples 中 core/hooks 走 workspace 源码，两边的 Symbol 注入键不同，
        // 导致 Form 组件 inject(pageManager) 失败（未获取到 pageManager 实例）。
        '@aigen-designer/ai': resolve(__dirname, '../packages/ai/src/index.ts'),
        '@aigen-designer/antd': resolve(
          __dirname,
          '../packages/ui/antd/src/index.ts',
        ),
        '@aigen-designer/codegen': resolve(
          __dirname,
          '../packages/codegen/src/index.ts',
        ),
        '@aigen-designer/element-plus': resolve(
          __dirname,
          '../packages/ui/elementPlus/src/index.ts',
        ),
      },
    },
    server: {
      port: 9980,
    },
    // schema.worker.ts 依赖图含 base-ui 的 .vue 文件，Worker 构建需要 vue 插件（W16/W7 联调结论）
    worker: {
      format: 'es',
      plugins: () => [vue()],
    },
  };
});
