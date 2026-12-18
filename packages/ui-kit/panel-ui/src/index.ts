import type { PluginManager } from '@aigen-designer/manager';

import { setupActivitybar } from './activitybars';
import { setupComponent } from './components';
import { setupRightSidebar } from './rightSidebars';

import './index.less';

export { setupPage } from './components';

/**
 * 初始化面板，调用多个设置函数来设置活动栏、右侧边栏和组件。
 *
 * @param {PluginManager} pluginManager - 插件管理器实例，用于传递给各个设置函数。
 * @returns {void}
 */
export function setupPanel(pluginManager: PluginManager) {
  setupActivitybar(pluginManager);
  setupRightSidebar(pluginManager);
  setupComponent(pluginManager);
  schedulePanelContentPreload(pluginManager);
}

/**
 * 在浏览器空闲时预加载页面 Schema 面板代码与 MonacoEditor。
 * 编辑器依赖（monaco-editor）体积较大，首次打开页面 Schema/代码面板时才加载会在
 * 点击时同步执行模块下载/编译与初始化，明显阻塞主线程；提前预加载可把这部分成本
 * 移出面板打开路径。并发加载由组件管理器的 in-flight promise 去重。
 */
function schedulePanelContentPreload(pluginManager: PluginManager) {
  if (typeof window === 'undefined') return;

  const preload = () => {
    void pluginManager.component.preload('monacoEditor');
    // 活动栏面板本身是动态 chunk，未预加载时首次点击仍需等待网络请求与模块求值
    void import('./activitybars/sourceCode/index.vue').catch(() => {});
  };

  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(preload, { timeout: 1200 });
  } else {
    window.setTimeout(preload, 300);
  }
}
