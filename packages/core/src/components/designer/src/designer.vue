<script lang="ts" setup>
import type { DesignerProps, PageSchema } from '@aigen-designer/types';

import {
  computed,
  nextTick,
  onUnmounted,
  provide,
  ref,
  useAttrs,
  watch,
  watchEffect,
} from 'vue';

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
  useTheme,
} from '@aigen-designer/hooks';
import { pluginManager, prewarmSchemaWorker } from '@aigen-designer/manager';
import { setupPanel } from '@aigen-designer/panel-ui';
import {
  buildPreviewUrl,
  cleanupExpiredPreviewSnapshots,
  createPreviewSessionId,
  normalizePreviewViewport,
  publishPreviewUpdate,
  scheduleIdleTask,
} from '@aigen-designer/preview';
import {
  deepClone,
  findSchemaById,
  getMatchedById,
  loadAsyncComponent,
  migrateComponentProps,
  normalizeImportedPageSchema,
} from '@aigen-designer/utils';

import { useDesigner } from '../hooks/useDesigner';
import {
  formatDraftTime,
  useDraftPersistence,
} from '../hooks/useDraftPersistence';
import { useHotkeys } from '../hooks/useHotkeys';
import AigenActivityBar from './modules/activityBar/index.vue';
import AigenHeader from './modules/header/index.vue';
import AigenRightSidebar from './modules/rightSidebar/index.vue';

const props = withDefaults(
  defineProps<
    DesignerProps & {
      previewUrl?: string;
    }
  >(),
  {
    beforeUnloadGuard: undefined,
    canvasMode: 'desktop',
    canvasPadding: 16,
    disabledZoom: false,
    draftKey: undefined,
    draftMode: undefined,
    draftStorage: undefined,
    draggable: true,
    formMode: false,
    hiddenHeader: false,
    lockDefaultSchemaEdit: false,
    previewUrl: undefined,
    showHiddenItems: true,
    title: 'AigenDesigner默认项目',
  },
);
const emit = defineEmits([
  'ready',
  'save',
  'reset',
  'imported',
  'toggleDeviceMode',
]);
const attrs = useAttrs();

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
const AigenAiDrawer = pluginManager.component.get('aigenAiDrawer');
const designerOverlays = computed(
  () => pluginManager.panel.overlays?.value ?? [],
);

const previewRef = ref<null | { handleOpen: () => void }>(null);
const previewMounted = ref(false);
const pendingOpenPreview = ref(false);
const { isDark } = useTheme();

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

// 独立预览新标签页会话状态（在同步点击手势内拉起 window.open，避免异步加载导致浏览器拦截弹窗）
let previewSessionId = '';
let lastPreviewBaseUrl = '';
let previewWindowRef: null | Window = null;
let stopPreviewSyncWatch: (() => void) | null = null;
let previewSyncTimer: null | number = null;
let cancelPreviewIdleSync: (() => void) | null = null;
let cancelPreviewIdleCleanup: (() => void) | null = null;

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
  importSchema,
  pageSchema,
  preview: handlePreview,
  props,
  reset: handleReset,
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

// 兜底读取可能因长驻 dev server 跨包类型缓存陈旧而落入 $attrs 的草稿 props，并在开发态输出明确诊断
function resolveDraftProp<T>(
  propVal: T | undefined,
  camelKey: string,
  kebabKey: string,
): T | undefined {
  if (propVal !== undefined) return propVal;
  const rawAttr = (attrs[camelKey] ?? attrs[kebabKey]) as T | undefined;
  const isDev = Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);
  if (rawAttr !== undefined && isDev) {
    console.warn(
      `[AigenDesigner] 检测到草稿属性 "${camelKey}" 落入 $attrs（可能是长驻 Vite dev server 的跨包 props 类型缓存陈旧），已自动兜底接管；建议重启 dev server。`,
    );
  }
  return rawAttr;
}

// 可选本地草稿持久化（在 canvasModal 初始化之后创建，避免 silent 模式同步恢复命中 TDZ）
const draftPersistence = useDraftPersistence({
  beforeUnloadGuard: () =>
    resolveDraftProp(
      props.beforeUnloadGuard,
      'beforeUnloadGuard',
      'before-unload-guard',
    ),
  draftKey: () => resolveDraftProp(props.draftKey, 'draftKey', 'draft-key'),
  draftMode: () => resolveDraftProp(props.draftMode, 'draftMode', 'draft-mode'),
  draftStorage: () =>
    resolveDraftProp(props.draftStorage, 'draftStorage', 'draft-storage'),
  getPreviewSessionId: () => previewSessionId || undefined,
  onAfterRestore: (record) => {
    if (!previewSessionId && record.previewSessionId) {
      previewSessionId = record.previewSessionId;
    }
  },
  onBeforeRestore: () => {
    canvasModal.resetOpenModals();
    state.hoverNode = null;
  },
  pageManager,
  pageSchema,
  revoke,
  setSelectedNode,
});

watch(
  [
    () => revoke.currentRecord.value,
    () => revoke.recordList.value.length,
    () => revoke.undoList.value.length,
    () => pageSchema.css,
    () => safeSerializeSchemaField(pageSchema.methods),
    () => pageSchema.canvas?.mode,
    () => pageSchema.canvas?.width,
    () => pageSchema.canvas?.height,
  ],
  () => {
    if (!draftPersistence.enabled.value) return;
    draftPersistence.scheduleSave();
  },
);

watch(
  () => pageSchema.reactiveRules,
  () => {
    if (!draftPersistence.enabled.value) return;
    draftPersistence.scheduleSave();
  },
  { deep: true },
);

watch(
  () => pageSchema.vars,
  () => {
    if (!draftPersistence.enabled.value) return;
    draftPersistence.scheduleSave();
  },
  { deep: true },
);

watch(
  () => pageSchema.canvas,
  () => {
    if (!draftPersistence.enabled.value) return;
    draftPersistence.scheduleSave();
  },
  { deep: true },
);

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
 * 清空重置页面数据：同步退出关联模式并收起画布弹窗栈
 */
function handleReset() {
  if (linkMode.isActive.value) {
    linkMode.exit();
  }
  canvasModal.resetOpenModals();
  reset();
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

function stopPreviewLiveSync() {
  stopPreviewSyncWatch?.();
  stopPreviewSyncWatch = null;
  if (previewSyncTimer !== null) {
    window.clearTimeout(previewSyncTimer);
    previewSyncTimer = null;
  }
  cancelPreviewIdleSync?.();
  cancelPreviewIdleSync = null;
}

function buildStandalonePreviewPayload() {
  return {
    canvasMode: normalizePreviewViewport(
      pageSchema.canvas?.mode ?? props.canvasMode,
    ),
    canvasPadding: props.canvasPadding,
    hideConfirm: props.hidePreviewConfirm,
    schema: pageSchema,
    theme: (isDark.value ? 'dark' : 'light') as 'dark' | 'light',
    title: props.title || '页面预览',
    updatedAt: Date.now(),
  };
}

function flushStandalonePreviewSync() {
  if (!previewSessionId) return;
  if (previewSyncTimer !== null) {
    window.clearTimeout(previewSyncTimer);
    previewSyncTimer = null;
  }
  cancelPreviewIdleSync?.();
  cancelPreviewIdleSync = null;
  if (!previewWindowRef || !previewWindowRef.closed) {
    publishPreviewUpdate(previewSessionId, buildStandalonePreviewPayload());
  }
}

/**
 * 保存数据
 */
function handleSave() {
  flushStandalonePreviewSync();
  emit('save', getData());
  draftPersistence.markClean();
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
 * 预览/草稿同步用的安全序列化：对循环引用、BigInt 等不可 JSON 序列化值降级为空串，
 * 避免监听器求值抛错导致预览热同步中断或设计器崩溃
 */
function safeSerializeSchemaField(value: unknown): string {
  try {
    return JSON.stringify(value ?? {}) ?? '';
  } catch {
    return '';
  }
}

/**
 * 统一页面 Schema 应用入口：文件导入与页面 Schema 保存共用同一条链路
 */
function importSchema(
  schema: PageSchema,
  options: {
    historyLabel?: string;
    immediateHistory?: boolean;
  } = {},
) {
  const normalized = normalizeImportedPageSchema(schema);
  pageManager.setPageSchema(normalized);
  // handleImported 内部会关闭弹窗并触发 imported 事件
  handleImported(normalized);
  setSelectedNode(pageSchema.schemas[0]);
  state.hoverNode = null;
  revoke.push(
    options.historyLabel ?? '导入数据',
    options.immediateHistory ?? false,
  );
}

/**
 * 4x CPU 友好热同步：仅在独立预览标签页存活期间监听 O(1) 浅层 revoke 信号，
 * 通过 240ms 防抖 + 空闲宏任务合并序列化与 BroadcastChannel 推送，零阻塞拖拽与输入帧。
 */
function ensurePreviewLiveSync() {
  if (stopPreviewSyncWatch) return;
  stopPreviewSyncWatch = watch(
    [
      () => revoke.currentRecord.value,
      () => revoke.recordList.value.length,
      () => revoke.undoList.value.length,
      () => isDark.value,
      () => pageSchema.css,
      () => safeSerializeSchemaField(pageSchema.methods),
      () => safeSerializeSchemaField(pageSchema.vars),
      () => safeSerializeSchemaField(pageSchema.reactiveRules),
      () => pageSchema.canvas?.mode,
    ],
    () => {
      if (!previewSessionId) return;
      if (previewWindowRef && previewWindowRef.closed) {
        previewWindowRef = null;
        stopPreviewLiveSync();
        return;
      }

      if (previewSyncTimer !== null) {
        window.clearTimeout(previewSyncTimer);
      }
      cancelPreviewIdleSync?.();

      previewSyncTimer = window.setTimeout(() => {
        previewSyncTimer = null;
        cancelPreviewIdleSync = scheduleIdleTask(() => {
          cancelPreviewIdleSync = null;
          if (previewWindowRef && previewWindowRef.closed) {
            previewWindowRef = null;
            stopPreviewLiveSync();
            return;
          }
          publishPreviewUpdate(
            previewSessionId,
            buildStandalonePreviewPayload(),
          );
        }, 400);
      }, 240);
    },
  );
}

function openStandalonePreviewSync(baseUrl: string): boolean {
  if (typeof window === 'undefined') return false;
  if (!previewSessionId) {
    previewSessionId = createPreviewSessionId();
  }

  const payload = buildStandalonePreviewPayload();
  publishPreviewUpdate(previewSessionId, payload);

  cancelPreviewIdleCleanup?.();
  cancelPreviewIdleCleanup = scheduleIdleTask(() => {
    cancelPreviewIdleCleanup = null;
    cleanupExpiredPreviewSnapshots(previewSessionId);
  });

  const targetUrl = buildPreviewUrl(baseUrl, {
    sessionId: previewSessionId,
    theme: payload.theme,
  });
  const windowName = `aigen_preview_${previewSessionId}`;

  if (
    previewWindowRef &&
    !previewWindowRef.closed &&
    lastPreviewBaseUrl === baseUrl
  ) {
    try {
      previewWindowRef.focus();
      ensurePreviewLiveSync();
      return true;
    } catch {
      // 句柄失效时回退重新打开
    }
  }

  // 部分浏览器/内置 Webview 在隔离安全策略下成功打开新标签页但会返回 null（类似 noopener），
  // 配置了 previewUrl 时严格保持独立标签页语义，绝不在原设计器标签页叠加打开同页预览。
  const opened = window.open(targetUrl, windowName);
  lastPreviewBaseUrl = baseUrl;
  previewWindowRef = opened ?? null;
  ensurePreviewLiveSync();
  return true;
}

/**
 * 预览：
 * 1. 若配置了 previewUrl，在当前同步点击手势内打开独立新标签页（设计器原标签页保持干净编辑态，零预览组件开销）；
 * 2. 未配置 previewUrl 时，按需挂载同页全视口纯净工作台。
 */
function handlePreview() {
  const configuredUrl = props.previewUrl?.trim();
  if (configuredUrl && openStandalonePreviewSync(configuredUrl)) {
    return;
  }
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
      pageStyleEl.remove();
      pageStyleEl = null;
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
  draftPersistence.dispose();
  stopPreviewLiveSync();
  cancelPreviewIdleCleanup?.();
  cancelPreviewIdleCleanup = null;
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
  importSchema,
  preview: handlePreview,
  reset: handleReset,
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
            v-if="draftPersistence.pendingDraft.value"
            class="aigen-draft-banner"
            role="status"
            aria-live="polite"
          >
            <div class="aigen-draft-banner__info">
              <span class="aigen-draft-banner__dot" aria-hidden="true"></span>
              <span>
                检测到未保存的本地草稿（{{
                  formatDraftTime(
                    draftPersistence.pendingDraft.value.updatedAt,
                  )
                }}）
              </span>
            </div>
            <div class="aigen-draft-banner__actions">
              <button
                type="button"
                class="aigen-draft-banner__btn aigen-draft-banner__btn--primary"
                @click="draftPersistence.restoreDraft()"
              >
                恢复草稿
              </button>
              <button
                type="button"
                class="aigen-draft-banner__btn"
                @click="draftPersistence.discardDraft()"
              >
                丢弃
              </button>
            </div>
          </div>
          <div
            v-else-if="draftPersistence.storageWarning.value"
            class="aigen-draft-banner aigen-draft-banner--warning"
            role="alert"
          >
            <span>{{ draftPersistence.storageWarning.value }}</span>
            <button
              type="button"
              class="aigen-draft-banner__btn"
              @click="draftPersistence.dismissWarning()"
            >
              关闭
            </button>
          </div>
          <div
            class="aigen-split-view-container"
            :class="{ 'hidden-header': hiddenHeader }"
          >
            <AigenActivityBar />
            <AigenEditContainer />
            <AigenRightSidebar />
            <component v-if="AigenAiDrawer" :is="AigenAiDrawer" />
          </div>
          <component v-if="AigenBuilderSlot" :is="AigenBuilderSlot" />
          <component v-if="AigenDesignerSlot" :is="AigenDesignerSlot" />
          <component
            v-for="overlay in designerOverlays"
            :key="overlay.id"
            :is="overlay.component"
          />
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

<style scoped>
.aigen-draft-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 12px;
  font-size: var(--aigen-text-sm, 12px);
  color: var(--aigen-text-main);
  background: var(
    --aigen-warning-faded,
    color-mix(in oklch, var(--aigen-warning) 12%, var(--aigen-background))
  );
  border-top: 1px solid var(--aigen-border);
}

.aigen-draft-banner--warning {
  color: var(--aigen-warning);
}

.aigen-draft-banner__info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.aigen-draft-banner__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--aigen-warning);
  flex-shrink: 0;
}

.aigen-draft-banner__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.aigen-draft-banner__btn {
  padding: 2px 10px;
  font-size: var(--aigen-text-sm, 12px);
  line-height: 20px;
  color: var(--aigen-text-main);
  background: var(--aigen-designer-background);
  border: 1px solid var(--aigen-border);
  border-radius: var(--aigen-radius, 4px);
  cursor: pointer;
}

.aigen-draft-banner__btn:hover {
  border-color: var(--aigen-primary);
  color: var(--aigen-primary);
}

.aigen-draft-banner__btn--primary {
  color: var(--aigen-primary-foreground);
  background: var(--aigen-primary);
  border-color: var(--aigen-primary);
}

.aigen-draft-banner__btn--primary:hover {
  color: var(--aigen-primary-foreground);
  opacity: 0.9;
}
</style>
