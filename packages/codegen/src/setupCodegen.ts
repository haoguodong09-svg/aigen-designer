import type { PluginManager } from '@aigen-designer/manager';

import type { SetupCodegenOptions } from './ui/runtime';

import { setInstalledCodegenOptions } from './ui/runtime';

export const CODEGEN_HEADER_ACTION_ID = 'aigen-codegen-header-action';
export const CODEGEN_MODAL_OVERLAY_ID = 'aigen-codegen-modal-overlay';

/**
 * 安装并注册源码直出插件到设计器宿主：
 * 通过 `@aigen-designer/core` 通用 `headerActions` / `overlays` 扩展点挂载顶部「出码」按钮与出码弹窗，
 * 不改动左侧 Schema 面板与独立预览页，未安装时核心包零开销。
 */
export function setupCodegen(
  pluginManager: PluginManager,
  options: SetupCodegenOptions = {},
): void {
  setInstalledCodegenOptions(options);

  pluginManager.panel.registerHeaderAction({
    component: async () => await import('./ui/CodegenHeaderTrigger.vue'),
    id: CODEGEN_HEADER_ACTION_ID,
    placement: 'right-prefix',
    sort: options.headerSort ?? 950,
    title: '出码',
    visible: true,
  });

  pluginManager.panel.registerOverlay({
    component: async () => await import('./ui/CodegenModal.vue'),
    id: CODEGEN_MODAL_OVERLAY_ID,
    sort: 1000,
    title: '源码直出弹窗',
    visible: true,
  });
}
