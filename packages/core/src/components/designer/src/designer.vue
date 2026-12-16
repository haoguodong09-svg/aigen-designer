<script lang="ts" setup>
import type { DesignerProps, PageSchema } from '@aigen-designer/types';

import { nextTick, onUnmounted, provide, ref, watch, watchEffect } from 'vue';

import { AigenDesignerLoader } from '@aigen-designer/base-ui';
import {
  createEventBus,
  DESIGNER_CONTEXT_KEY,
  provideCanvasDrag,
  provideCanvasModalContext,
  provideLinkMode,
  providePageManager,
  setLinkModeToggleNotifier,
  useStore,
} from '@aigen-designer/hooks';
import { pluginManager, prewarmSchemaWorker } from '@aigen-designer/manager';
import { setupPanel } from '@aigen-designer/panel-ui';
import {
  deepClone,
  findSchemaById,
  getMatchedById,
  loadAsyncComponent,
  migrateComponentProps,
} from '@aigen-designer/utils';

import { useDesigner } from '../hooks/useDesigner';
import { useHotkeys } from '../hooks/useHotkeys';
import AigenActivityBar from './modules/activityBar/index.vue';
import AigenHeader from './modules/header/index.vue';
import AigenRightSidebar from './modules/rightSidebar/index.vue';

const props = withDefaults(defineProps<DesignerProps>(), {
  canvasMode: 'desktop',
  canvasPadding: 16,
  disabledZoom: false,
  draggable: true,
  formMode: false,
  hiddenHeader: false,
  lockDefaultSchemaEdit: false,
  showHiddenItems: true,
  title: 'AigenDesigner默认项目',
});
const emit = defineEmits([
  'ready',
  'save',
  'reset',
  'imported',
  'toggleDeviceMode',
]);

setupPanel(pluginManager);
const AigenEditContainer = loadAsyncComponent(
  () => import('./modules/editContainer/index.vue'),
);
const AigenPreview = loadAsyncComponent(
  () => import('./modules/preview/index.vue'),
  undefined,
  false,
);
const AigenBuilderSlot = pluginManager.component.get('aigenBuilderSlot');
const AigenDesignerSlot = pluginManager.component.get('aigenDesignerSlot');

const previewRef = ref<null | { handleOpen: () => void }>(null);
const previewMounted = ref(false);
const pendingOpenPreview = ref(false);

watch(previewRef, (instance) => {
  if (typeof instance?.handleOpen === 'function' && pendingOpenPreview.value) {
    pendingOpenPreview.value = false;
    instance.handleOpen();
  }
});

const {
  clearHoverNode,
  handleDelete,
  handleDuplicate,
  pageManager,
  pageSchema,
  ready,
  reset,
  revoke,
  setHoverNode,
  setSelectedNode,
  state,
} = useDesigner(props, emit);

const { cleanup: cleanupHotkeys, setTarget } = useHotkeys({
  emit,
  handleDelete,
  pageSchema,
  revoke,
  setSelectedNode,
  state,
});

// 记录缩放状态 start
const { disabledZoom } = useStore();
watchEffect(() => {
  disabledZoom.value = props.disabledZoom;
});
// 记录缩放状态 end

createEventBus();

provide(DESIGNER_CONTEXT_KEY, {
  clearHoverNode,
  handleDelete,
  handleDuplicate,
  handleImported,
  handleToggleDeviceMode,
  pageSchema,
  preview: handlePreview,
  props,
  reset,
  revoke,
  save: handleSave,
  setDisabledHover,
  setHoverNode,
  setSelectedNode,
  state,
});
providePageManager(pageManager);
// 顶层 provide 画布拖拽控制器实例
provideCanvasDrag();
function isModalSchemaNode(
  schema: null | undefined | { id?: string; type?: string },
): boolean {
  if (!schema?.id || !schema?.type) return false;
  return Boolean(
    pluginManager.component.getConfigByType(schema.type)?.editConstraints
      ?.isModal,
  );
}

// 顶层 provide 画布模态框显隐状态与挂载容器上下文（单分支互斥 + 嵌套链路共展）
const canvasModal = provideCanvasModalContext({
  onCloseModal: (closedId, remainingTopId) => {
    if (state.matched.some((node) => node.id === closedId)) {
      const parentModal = remainingTopId
        ? findSchemaById(pageSchema.schemas, remainingTopId)
        : null;
      setSelectedNode(parentModal ?? pageSchema.schemas[0]);
    }
    if (state.hoverNode?.id === closedId) {
      clearHoverNode();
    }
  },
  resolveModalChain: (id) =>
    getMatchedById(pageSchema.schemas, id)
      .filter((node) => isModalSchemaNode(node))
      .map((node) => node.id as string),
});
// 顶层 provide 关联模式实例（画布/工具栏/气泡共享同一状态；Esc/快捷键 L 在 hooks 内监听），
// 并注入开关消息提示（工具栏按钮 / 快捷键 L / Esc 均生效）
const linkMode = provideLinkMode();

// 选中链路切换时同步画布激活弹窗栈：
// - 选中某弹窗或其内部子组件时，仅展开该分支祖先链路；
// - 在非关联模式下切回主页面普通组件（如大纲/面包屑选中页面按钮）时，自动收起遮挡画布的弹窗。
watch(
  () => state.matched.map((node) => node.id).join('>'),
  () => {
    const matchedModals = state.matched.filter((node) =>
      isModalSchemaNode(node),
    );
    if (matchedModals.length > 0) {
      const targetModal = matchedModals[matchedModals.length - 1];
      if (targetModal?.id) {
        canvasModal.openModal(targetModal.id);
      }
      return;
    }
    if (
      !linkMode.isActive.value &&
      canvasModal.activeModalIds.value.length > 0
    ) {
      canvasModal.resetOpenModals();
    }
  },
);

// 当弹窗节点被删除或撤销移除时，仅在存在激活弹窗时启用监听并延迟校验裁剪失效栈项，避免平时每次编辑全树深监听与扫描
let modalSyncTimer: null | number = null;
let stopModalSchemaWatch: (() => void) | null = null;

function scheduleModalSync() {
  if (canvasModal.activeModalIds.value.length === 0) return;
  if (modalSyncTimer !== null) return;
  modalSyncTimer = window.setTimeout(() => {
    modalSyncTimer = null;
    if (canvasModal.activeModalIds.value.length === 0) return;
    const validIds = canvasModal.activeModalIds.value.filter((id) => {
      const node = findSchemaById(pageSchema.schemas, id);
      return Boolean(node && isModalSchemaNode(node));
    });
    canvasModal.syncOpenModals(validIds);
  }, 60);
}

watch(
  () => canvasModal.activeModalIds.value.length > 0,
  (hasOpenModals) => {
    if (hasOpenModals && !stopModalSchemaWatch) {
      stopModalSchemaWatch = watch(
        () => pageSchema.schemas,
        () => {
          scheduleModalSync();
        },
        { deep: true },
      );
    } else if (!hasOpenModals && stopModalSchemaWatch) {
      stopModalSchemaWatch();
      stopModalSchemaWatch = null;
    }
  },
  { immediate: true },
);
setLinkModeToggleNotifier((phase) => {
  if (phase === 'entered') {
    pluginManager.global.$message?.info?.('已开启关联模式，请点选联动源组件');
  } else {
    pluginManager.global.$message?.info?.('已退出关联模式');
  }
});
const designerRef = ref<HTMLElement | null>(null);

let workerPrewarmTimer: null | number = null;
let workerPrewarmIdleId: null | number = null;

function scheduleWorkerPrewarm() {
  if (
    typeof window !== 'undefined' &&
    typeof window.requestIdleCallback === 'function'
  ) {
    workerPrewarmIdleId = window.requestIdleCallback(
      () => {
        workerPrewarmIdleId = null;
        prewarmSchemaWorker();
      },
      { timeout: 1000 },
    );
  } else if (typeof window !== 'undefined') {
    workerPrewarmTimer = window.setTimeout(() => {
      workerPrewarmTimer = null;
      prewarmSchemaWorker();
    }, 150);
  }
}

/**
 * 组件（包含异步组件）加载完成后
 */
function handleReady() {
  nextTick(() => {
    ready.value = true;
    designerRef.value && setTarget(designerRef.value);

    designerRef.value?.addEventListener('wheel', handleWheel, {
      passive: false,
    });
    scheduleWorkerPrewarm();
    emit('ready', pageManager);
  });
}

/**
 * 设置hover状态
 * @param disabledHover
 */
async function setDisabledHover(disabledHover = false) {
  state.disabledHover = disabledHover;
}

/**
 * 接受一个PageSchema对象作为参数。根据传入的schemas和script属性，更新页面对应的数据
 */
function setData(schema: PageSchema) {
  // 迁移 componentProps 到 props
  migrateComponentProps(schema);
  canvasModal.resetOpenModals();
  pageManager.setPageSchema(schema);
  setSelectedNode();
  // 页面结构已整体替换，清理可能残留的悬停节点
  state.hoverNode = null;
  revoke.push('加载数据');
}

/**
 * 返回当前页面数据的 PageSchema 对象，包含页面当前的 schemas 和 script 数据。
 */
function getData(): PageSchema {
  // 返回一个对象，包含当前 schemas 对象的普通对象表示和当前 script 的值
  return deepClone(pageSchema);
}

/**
 * 保存数据
 */
function handleSave() {
  emit('save', getData());
}

function handleToggleDeviceMode(mode: string) {
  emit('toggleDeviceMode', mode);
}

/**
 * 导入数据事件
 * @param data
 */
function handleImported(data: PageSchema) {
  canvasModal.resetOpenModals();
  emit('imported', data);
}

/**
 * 预览（按需挂载预览弹窗，避免首屏加载 AigenBuilder 与 Modal）
 */
function handlePreview() {
  previewMounted.value = true;
  if (typeof previewRef.value?.handleOpen === 'function') {
    previewRef.value.handleOpen();
  } else {
    pendingOpenPreview.value = true;
  }
}

function handleWheel(event: WheelEvent) {
  if (event.ctrlKey) {
    // 按下ctrl键时，禁止浏览器默认操作
    event.preventDefault();
  }
}

let pageStyleEl: HTMLStyleElement | null = null;
watchEffect(() => {
  if (typeof document === 'undefined') return;
  const cssText = pageSchema.css ?? '';
  if (!cssText.trim()) {
    if (pageStyleEl) {
      pageStyleEl.textContent = '';
    }
    return;
  }
  if (!pageStyleEl) {
    pageStyleEl = document.createElement('style');
    pageStyleEl.dataset.aigenPageCss = 'designer';
    document.head.append(pageStyleEl);
  }
  pageStyleEl.textContent = cssText;
});

onUnmounted(() => {
  if (stopModalSchemaWatch) {
    stopModalSchemaWatch();
    stopModalSchemaWatch = null;
  }
  if (modalSyncTimer !== null) {
    window.clearTimeout(modalSyncTimer);
    modalSyncTimer = null;
  }
  if (workerPrewarmTimer !== null) {
    window.clearTimeout(workerPrewarmTimer);
    workerPrewarmTimer = null;
  }
  if (
    workerPrewarmIdleId !== null &&
    typeof window !== 'undefined' &&
    typeof window.cancelIdleCallback === 'function'
  ) {
    window.cancelIdleCallback(workerPrewarmIdleId);
    workerPrewarmIdleId = null;
  }
  if (pageStyleEl) {
    pageStyleEl.remove();
    pageStyleEl = null;
  }
  designerRef.value?.removeEventListener('wheel', handleWheel);
  // 释放撤销链资源：取消挂起的防抖提交（W6-6.4）并销毁 Schema Worker（W6 隐藏问题）
  revoke.dispose();
  // 清理 hotkeys 的 keydown 监听器
  if (typeof cleanupHotkeys === 'function') {
    cleanupHotkeys();
  }
  // 清除关联模式开关提示回调，避免悬挂引用
  setLinkModeToggleNotifier(null);
});

defineExpose({
  exportHistory: revoke.exportHistory,
  getData,
  importHistory: revoke.importHistory,
  preview: handlePreview,
  reset,
  revoke,
  save: handleSave,
  setData,
});
</script>
<template>
  <div
    v-if="!pluginManager.designer.initialized.value"
    class="aigen-loading-box"
  >
    <AigenDesignerLoader />
  </div>
  <template v-else>
    <Suspense @resolve="handleReady">
      <template #default>
        <div
          class="aigen-designer-main aigen-scoped"
          @mouseover="setHoverNode()"
          ref="designerRef"
          tabindex="0"
        >
          <div class="aigen-header-container" v-if="!props.hiddenHeader">
            <slot name="header">
              <AigenHeader @preview="handlePreview" @save="handleSave">
                <template #header>
                  <slot name="header-prefix"></slot>
                </template>
                <template #prefix>
                  <slot name="header-prefix"></slot>
                </template>
                <template #title>
                  <slot name="header-title"></slot>
                </template>
                <template #right-prefix>
                  <slot name="header-right-prefix"></slot>
                </template>
                <template #right-action>
                  <slot name="header-right-action"></slot>
                </template>
                <template #right-suffix>
                  <slot name="header-right-suffix"></slot>
                </template>
              </AigenHeader>
            </slot>
          </div>
          <div
            class="aigen-split-view-container"
            :class="{ 'hidden-header': hiddenHeader }"
          >
            <AigenActivityBar />
            <AigenEditContainer />
            <AigenRightSidebar />
          </div>
          <component v-if="AigenBuilderSlot" :is="AigenBuilderSlot" />
          <component v-if="AigenDesignerSlot" :is="AigenDesignerSlot" />
        </div>
      </template>
      <template #fallback>
        <div class="aigen-loading-box">
          <AigenDesignerLoader />
        </div>
      </template>
    </Suspense>
    <AigenPreview
      v-if="previewMounted"
      ref="previewRef"
      :hide-confirm="props.hidePreviewConfirm"
    />
  </template>
</template>
