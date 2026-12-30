import type {
  CodegenLang,
  CodegenMode,
  CodegenOptions,
  CodegenPlugin,
  CodegenTargetUi,
} from '@aigen-designer/types';

import { ref } from 'vue';

export interface SetupCodegenOptions {
  /** 追加自定义出码插件 */
  customAdapters?: CodegenOptions['customAdapters'];
  /** 默认脚本语言（默认 'ts'） */
  defaultLang?: CodegenLang;
  /** 默认出码模式（默认 'project'） */
  defaultMode?: CodegenMode;
  /** 默认页面名称（默认 'GeneratedPage'） */
  defaultPageName?: string;
  /** 默认工程名称（默认 'aigen-generated-app'） */
  defaultProjectName?: string;
  /** 默认是否开启 scoped CSS（默认 false） */
  defaultScopedCss?: boolean;
  /** 可选覆盖默认目标 UI 框架（缺省自动检测当前画布） */
  defaultTargetUi?: CodegenTargetUi;
  /** 顶部操作按钮排序值（默认 950） */
  headerSort?: number;
  /** 附加自定义三阶段插件 */
  plugins?: CodegenPlugin[];
}

const isModalOpen = ref(false);
let installedOptions: SetupCodegenOptions = {};

export function setInstalledCodegenOptions(
  options: SetupCodegenOptions = {},
): void {
  installedOptions = { ...options };
}

export function getInstalledCodegenOptions(): SetupCodegenOptions {
  return installedOptions;
}

export function useCodegenModalState() {
  return {
    close: () => {
      isModalOpen.value = false;
    },
    isOpen: isModalOpen,
    open: () => {
      isModalOpen.value = true;
    },
    toggle: () => {
      isModalOpen.value = !isModalOpen.value;
    },
  };
}
