<script lang="ts" setup>
import type { PreviewViewport } from '@aigen-designer/preview';
import type { PageSchema } from '@aigen-designer/types';

import { onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';

import { useTheme } from '@aigen-designer/hooks';
import {
  AigenPreviewStage,
  cleanupExpiredPreviewSnapshots,
  hasPreviewContent,
  normalizePreviewViewport,
  parsePreviewLocationParams,
  readPreviewSnapshot,
  scheduleIdleTask,
  subscribePreviewSession,
} from '@aigen-designer/preview';

import { AigenBuilder } from '../builder';
import { usePreviewRuntime } from './usePreviewRuntime';

defineOptions({
  name: 'AigenPreviewPage',
});

const props = withDefaults(
  defineProps<{
    /** 可选：显式指定会话 ID（不传则自动从 URL Query/Hash 解析） */
    sessionId?: string;
  }>(),
  {
    sessionId: undefined,
  },
);

const { isDark } = useTheme();
const previewSchema = shallowRef<null | PageSchema>(null);

const {
  builderRef,
  clearRuntimeInspectionData,
  handleBuilderChange,
  handleBuilderReady,
  handleDebugModeChange,
  handleReadonlyChange,
  handleValidate,
  hasForms,
  isDebugMode,
  isReadonly,
  liveFormData,
  pageVars,
  renderKey,
  resetRuntime,
  scheduleDebugDataRefresh,
  validationState,
} = usePreviewRuntime({
  previewSchema,
});

const pageTitle = ref('页面预览');
const canvasPadding = ref<number | string>(16);
const initialViewport = ref<PreviewViewport>('desktop');
const hideConfirm = ref(false);
const syncTick = ref(0);
const missingSession = ref(false);

let activeSessionId = '';
let activeTheme: 'dark' | 'light' | undefined;
let lastSchemaSignature = '';
let stopSubscription: (() => void) | null = null;
let cancelIdleCleanup: (() => void) | null = null;

function applyTheme(theme?: 'dark' | 'light') {
  if (theme !== 'dark' && theme !== 'light') return;
  activeTheme = theme;
  const dark = theme === 'dark';
  isDark.value = dark;
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', dark);
  }
}

function applyPayload(
  payload: ReturnType<typeof readPreviewSnapshot>,
  isHotSync = false,
  explicitUrlTheme?: 'dark' | 'light',
) {
  if (!payload?.schema) {
    missingSession.value = true;
    previewSchema.value = null;
    lastSchemaSignature = '';
    clearRuntimeInspectionData();
    return;
  }

  let nextSchemaSignature = '';
  try {
    nextSchemaSignature = JSON.stringify(payload.schema);
  } catch {
    nextSchemaSignature = String(payload.updatedAt ?? Date.now());
  }
  const schemaChanged = nextSchemaSignature !== lastSchemaSignature;
  lastSchemaSignature = nextSchemaSignature;

  missingSession.value = false;
  previewSchema.value = payload.schema;
  pageTitle.value = payload.title || '页面预览';
  canvasPadding.value = payload.canvasPadding ?? 16;
  hideConfirm.value = Boolean(payload.hideConfirm);
  initialViewport.value = normalizePreviewViewport(
    payload.canvasMode ?? payload.schema.canvas?.mode,
  );
  // 首屏冷启动时 URL 显式 ?theme=dark|light 优先于历史快照主题；热同步时跟随设计器最新主题
  const resolvedTheme = isHotSync
    ? payload.theme
    : (explicitUrlTheme ?? payload.theme);
  if (resolvedTheme) {
    applyTheme(resolvedTheme);
  }

  if (typeof document !== 'undefined') {
    document.title = `${pageTitle.value} - 预览`;
  }

  if (isHotSync) {
    validationState.value = null;
    syncTick.value += 1;
    if (!hasPreviewContent(payload.schema)) {
      // 画布被清空时立即清掉旧运行态数据，避免调试区残留过期表单值
      clearRuntimeInspectionData();
    } else if (schemaChanged) {
      // 结构发生变更时递增 renderKey，确保新拖入的异步组件（如评分/表格）在 Suspense 内完整挂载并重跑首屏规则；
      // 仅切换明暗主题时 schemaChanged 为 false，不重建组件树以保留用户已填写的表单内容。
      renderKey.value += 1;
    } else if (isDebugMode.value) {
      scheduleDebugDataRefresh();
    }
  }
}

function bindSession(nextSessionId?: string, subscribeNow = true) {
  stopSubscription?.();
  stopSubscription = null;

  const locParams = parsePreviewLocationParams();
  activeSessionId = (nextSessionId || locParams.sessionId).trim();
  applyTheme(locParams.theme);

  const initialPayload = activeSessionId
    ? readPreviewSnapshot(activeSessionId)
    : null;
  if (initialPayload) {
    applyPayload(initialPayload, false, locParams.theme);
  } else {
    missingSession.value = true;
    previewSchema.value = null;
    clearRuntimeInspectionData();
  }

  if (subscribeNow && activeSessionId) {
    stopSubscription = subscribePreviewSession(
      activeSessionId,
      (payload) => {
        applyPayload(payload, true);
      },
      initialPayload?.updatedAt ?? 0,
    );
  }

  return initialPayload;
}

// 同步加载初始快照与主题（确保首屏 0 闪烁）
const initialLoaded = bindSession(props.sessionId, false);

// 兼容路由复用同一组件实例切换 sessionId 的场景
watch(
  () => props.sessionId,
  (nextId, prevId) => {
    if (nextId === prevId) return;
    bindSession(nextId, true);
    renderKey.value += 1;
  },
);

function handleLocationSessionChange() {
  if (props.sessionId) return;
  const { sessionId } = parsePreviewLocationParams();
  if (sessionId && sessionId !== activeSessionId) {
    bindSession(sessionId, true);
    renderKey.value += 1;
  }
}

function handleReset() {
  resetRuntime();
}

onMounted(() => {
  // 兜底复写一次主题类名，避免父级 useDark() 的 onMounted 读取空白 html 类名将其覆盖（URL 显式 theme 优先）
  applyTheme(activeTheme ?? initialLoaded?.theme);
  if (activeSessionId) {
    stopSubscription?.();
    stopSubscription = subscribePreviewSession(
      activeSessionId,
      (payload) => {
        applyPayload(payload, true);
      },
      initialLoaded?.updatedAt ?? 0,
    );
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('popstate', handleLocationSessionChange);
    window.addEventListener('hashchange', handleLocationSessionChange);
  }
  // 将过期快照清理移入空闲宏任务，不占用首屏主线程
  cancelIdleCleanup = scheduleIdleTask(() => {
    cleanupExpiredPreviewSnapshots(activeSessionId);
  });
});

onUnmounted(() => {
  stopSubscription?.();
  stopSubscription = null;
  cancelIdleCleanup?.();
  cancelIdleCleanup = null;
  if (typeof window !== 'undefined') {
    window.removeEventListener('popstate', handleLocationSessionChange);
    window.removeEventListener('hashchange', handleLocationSessionChange);
  }
});
</script>

<template>
  <AigenPreviewStage
    :canvas-padding="canvasPadding"
    :empty-reason="missingSession ? 'missing-session' : 'empty'"
    :form-data="liveFormData"
    :has-forms="hasForms"
    :hide-confirm="hideConfirm"
    :initial-viewport="initialViewport"
    :page-vars="pageVars"
    :schema="previewSchema"
    :standalone="true"
    :sync-tick="syncTick"
    :title="pageTitle"
    :validation-state="validationState"
    @debug-mode-change="handleDebugModeChange"
    @readonly-change="handleReadonlyChange"
    @reset="handleReset"
    @validate="handleValidate"
  >
    <AigenBuilder
      v-if="previewSchema"
      :key="renderKey"
      ref="builderRef"
      :page-schema="previewSchema"
      :readonly="isReadonly"
      @change="handleBuilderChange"
      @ready="handleBuilderReady"
    />
  </AigenPreviewStage>
</template>
