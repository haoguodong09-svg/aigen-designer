import type { PluginManager } from '@aigen-designer/manager';

/**
 * 初始化活动栏，向插件管理器注册活动栏项。
 *
 * @param {PluginManager} pluginManager - 插件管理器实例，用于注册活动栏项。
 * @returns {void}
 */
export function setupActivitybar(pluginManager: PluginManager): void {
  pluginManager.panel.registerActivitybar({
    component: async () => await import('./componentView/index.vue'),
    icon: 'icon--aigen--extension-outline',
    id: 'component_view',
    sort: 100,
    title: '组件',
  });

  pluginManager.panel.registerActivitybar({
    component: async () => await import('./sourceCode/index.vue'),
    icon: 'icon--aigen--sdk-outline-rounded',
    id: 'sound_code_view',
    sort: 200,
    title: '页面 Schema',
  });

  pluginManager.panel.registerActivitybar({
    component: async () => await import('./pageScript/index.vue'),
    icon: 'icon--aigen--terminal-rounded',
    id: 'page_script_view',
    sort: 250,
    title: '页面 JS',
  });

  pluginManager.panel.registerActivitybar({
    component: async () => await import('./outline/outline.vue'),
    icon: 'icon--aigen--account-tree-outline-rounded',
    id: 'outline_view',
    sort: 300,
    title: '大纲',
  });

  pluginManager.panel.registerActivitybar({
    component: async () => await import('./variables/variables.vue'),
    icon: 'icon--aigen--code-blocks-outline-rounded',
    id: 'variables_view',
    sort: 400,
    title: '变量',
  });
}
