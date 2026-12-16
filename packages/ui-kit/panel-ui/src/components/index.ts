import type { PluginManager } from '@aigen-designer/manager';

import { AigenNode } from '@aigen-designer/base-ui';

import AigenField from './AigenField';
import AigenTableColumnsEditor from './AigenTableColumnsEditor/index.vue';
import BuiltinA from './Builtin/a';
import BuiltinDiv from './Builtin/div';
import BuiltinFlexBox from './Builtin/flex-box';
import BuiltinHeading from './Builtin/heading';
import BuiltinHr from './Builtin/hr';
import BuiltinIcon from './Builtin/icon';
import BuiltinImg from './Builtin/img';
import BuiltinP from './Builtin/p';
import BuiltinSlot from './Builtin/slot';
import BuiltinSpan from './Builtin/span';
import BuiltinText from './Builtin/text';
import BuiltinVideo from './Builtin/video';
import MonacoEditor from './MonacoEditor';
import Page from './Page';

const RUNTIME_BUILTIN_COMPONENTS = [
  Page,
  BuiltinDiv,
  BuiltinFlexBox,
  BuiltinP,
  BuiltinSpan,
  BuiltinText,
  BuiltinHeading,
  BuiltinA,
  BuiltinHr,
  BuiltinImg,
  BuiltinIcon,
  BuiltinVideo,
  BuiltinSlot,
];

/**
 * 初始化页面及运行态基础内置组件（div / span / flex-box / text 等）
 * 确保独立预览页（AigenPreviewPage）与 AigenBuilder 在不加载设计器面板时也能完整渲染全部基础容器
 * @param pluginManager
 * @returns {void}
 */
export function setupPage(pluginManager: PluginManager): void {
  RUNTIME_BUILTIN_COMPONENTS.forEach((item) => {
    pluginManager.component.register(item);
  });
}

/**
 * 初始化属性设置组件
 * @param pluginManager
 * @returns {void}
 */
let lastPluginManager: null | PluginManager = null;

export function setupComponent(pluginManager: PluginManager): void {
  lastPluginManager = pluginManager;
  pluginManager.component.add(
    'AigenInputSize',
    async () => await import('./AigenInputSize/index.vue'),
  );
  pluginManager.component.add(
    'AigenColEditor',
    async () => await import('./AigenColEditor/index.vue'),
  );
  pluginManager.component.add(
    'AigenActionEditor',
    async () => await import('./AigenActionEditor/index.vue'),
  );
  pluginManager.component.add(
    'aigenActionDrawer',
    async () => await import('./AigenActionDrawer/index.vue'),
  );
  // 兼容旧宿主：旧 1200px 动作配置弹窗注册保持不动
  pluginManager.component.add(
    'aigenActionModal',
    async () => await import('./aigenActionModal/index.vue'),
  );
  pluginManager.component.add(
    'AigenRuleEditor',
    async () => await import('./AigenRuleEditor/index.vue'),
  );
  pluginManager.component.add(
    'AigenTabPaneEditor',
    async () => await import('./AigenTabPaneEditor/index.vue'),
  );
  pluginManager.component.add(
    'AigenOptionsEditor',
    async () => await import('./AigenOptionsEditor/index.vue'),
  );
  // 同步注册列配置器，避免属性面板首次打开或 HMR 时因异步加载/未重跑 setupComponent 出现空白
  pluginManager.component.add(
    'AigenTableColumnsEditor',
    AigenTableColumnsEditor,
  );
  pluginManager.component.add(
    'AigenCodeModal',
    async () => await import('./AigenCodeModal/index.vue'),
  );
  pluginManager.component.add(
    'AigenIconPicker',
    async () => await import('./AigenIconPicker/index.vue'),
  );
  pluginManager.component.add(
    'AigenRowPresetEditor',
    async () => await import('./AigenRowPresetEditor/index.vue'),
  );

  pluginManager.component.add('AigenNode', AigenNode);

  const componentArray = [MonacoEditor, AigenField];

  setupPage(pluginManager);

  componentArray.forEach((item) => {
    pluginManager.component.register(item);
  });
}

const hotContext = (
  import.meta as ImportMeta & { hot?: { accept: (cb: () => void) => void } }
).hot;
if (hotContext) {
  hotContext.accept(() => {
    if (lastPluginManager) {
      setupComponent(lastPluginManager);
    }
  });
}
