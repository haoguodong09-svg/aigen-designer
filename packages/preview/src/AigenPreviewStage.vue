<script lang="ts" setup>
import type { PageSchema } from '@aigen-designer/types';

import type { PreviewValidationState, PreviewViewport } from './helper';

import { computed, onUnmounted, ref, watch } from 'vue';

import { useClipboard } from '@vueuse/core';

import {
  formatPreviewJson,
  hasPreviewContent,
  normalizePreviewViewport,
  PREVIEW_VIEWPORT_PRESETS,
  resolveCanvasPadding,
} from './helper';

import './index.less';

defineOptions({
  name: 'AigenPreviewStage',
});

const props = withDefaults(
  defineProps<{
    /** 画布内边距 */
    canvasPadding?: number | string;
    /** 空态原因：画布暂无组件 / 独立页会话已失效 */
    emptyReason?: 'empty' | 'missing-session';
    /** 实时表单/页面数据（仅调试模式激活时消费） */
    formData?: unknown;
    /** 当前页面是否包含表单组件 */
    hasForms?: boolean;
    /** 是否隐藏表单校验按钮（向后兼容 hidePreviewConfirm） */
    hideConfirm?: boolean;
    /** 初始视口模式 */
    initialViewport?: PreviewViewport;
    /** 页面变量对象（存在时在调试面板自动呈现 Tab） */
    pageVars?: Record<string, unknown>;
    /** 当前预览 Schema 快照 */
    schema?: null | PageSchema;
    /** 是否为独立标签页模式（独立页隐藏左上角「返回设计」按钮） */
    standalone?: boolean;
    /** 外部热同步序号，递增时呈现极克制的微提示 */
    syncTick?: number;
    /** 页面标题 */
    title?: string;
    /** 表单校验状态 */
    validationState?: null | PreviewValidationState;
  }>(),
  {
    canvasPadding: 16,
    emptyReason: 'empty',
    formData: undefined,
    hasForms: false,
    hideConfirm: false,
    initialViewport: 'desktop',
    pageVars: undefined,
    schema: null,
    standalone: false,
    syncTick: 0,
    title: '未命名页面',
    validationState: null,
  },
);

const emit = defineEmits<{
  close: [];
  debugModeChange: [enabled: boolean];
  readonlyChange: [readonly: boolean];
  reset: [];
  validate: [];
  viewportChange: [viewport: PreviewViewport];
}>();

type DebugTab = 'data' | 'schema' | 'vars';

const debugMode = ref(false);
const activeTab = ref<DebugTab>('data');
const viewport = ref<PreviewViewport>(
  normalizePreviewViewport(props.initialViewport),
);
const isReadonly = ref(false);
const splitRatio = ref(40);
const isResizing = ref(false);
const showSyncedHint = ref(false);

const splitContainerRef = ref<HTMLElement | null>(null);
// 开启 legacy: true，兼容企业内网非 HTTPS 域名下 navigator.clipboard 不可用场景
const { copied, copy } = useClipboard({ copiedDuring: 1600, legacy: true });

let syncHintTimer: null | number = null;
let resizeRafId: null | number = null;
let cachedContainerLeft = 0;
let cachedContainerWidth = 0;
let pendingClientX = 0;

watch(
  () => props.initialViewport,
  (mode) => {
    // 调试模式下尊重开发者主动选择的视口，避免热同步把手机/平板视图强行切回桌面
    if (debugMode.value) return;
    viewport.value = normalizePreviewViewport(mode);
  },
);

watch(
  () => props.syncTick,
  (tick, prevTick) => {
    if (!tick || tick === prevTick) return;
    showSyncedHint.value = true;
    if (syncHintTimer !== null) {
      window.clearTimeout(syncHintTimer);
    }
    syncHintTimer = window.setTimeout(() => {
      syncHintTimer = null;
      showSyncedHint.value = false;
    }, 1600);
  },
);

const hasContent = computed(() => hasPreviewContent(props.schema));

const hasPageVars = computed(() => {
  if (!props.pageVars) return false;
  return Object.keys(props.pageVars).length > 0;
});

watch(hasPageVars, (available) => {
  if (!available && activeTab.value === 'vars') {
    activeTab.value = 'data';
  }
});

/**
 * 惰性序列化：关闭调试模式时完全不触发 JSON.stringify，
 * 仅在 debugMode === true 时格式化当前激活 Tab 的内容，降低 4x CPU 主线程开销。
 */
const activeJsonText = computed(() => {
  if (!debugMode.value) return '';
  if (activeTab.value === 'schema') {
    return formatPreviewJson(props.schema);
  }
  if (activeTab.value === 'vars') {
    return formatPreviewJson(props.pageVars ?? {});
  }
  return formatPreviewJson(props.formData ?? {});
});

const currentViewportPreset = computed(
  () =>
    PREVIEW_VIEWPORT_PRESETS.find((item) => item.key === viewport.value) ??
    PREVIEW_VIEWPORT_PRESETS[0],
);

const stageContentStyle = computed(() => {
  const padding = resolveCanvasPadding(props.canvasPadding);
  return padding ? { padding } : undefined;
});

const frameStyle = computed(() => {
  if (!debugMode.value || viewport.value === 'desktop') {
    return undefined;
  }
  return {
    width: currentViewportPreset.value.width,
  };
});

const leftPaneStyle = computed(() => ({
  flexBasis: `${splitRatio.value}%`,
}));

function toggleDebugMode() {
  const next = !debugMode.value;
  debugMode.value = next;
  // 关闭调试模式时，终止可能进行中的拖拽并回到纯净 100% 桌面全幅呈现
  if (!next) {
    isResizing.value = false;
    stopResizeListeners();
    if (viewport.value !== 'desktop') {
      viewport.value = 'desktop';
      emit('viewportChange', 'desktop');
    }
  }
  emit('debugModeChange', next);
}

function handleSelectViewport(next: PreviewViewport) {
  if (viewport.value === next) return;
  viewport.value = next;
  emit('viewportChange', next);
}

function handleToggleReadonly() {
  isReadonly.value = !isReadonly.value;
  emit('readonlyChange', isReadonly.value);
}

function handleReset() {
  emit('reset');
}

function handleValidate() {
  activeTab.value = 'data';
  emit('validate');
}

function handleCopyJson() {
  if (!activeJsonText.value) return;
  void copy(activeJsonText.value);
}

function handleClose() {
  emit('close');
}

function stopResizeListeners() {
  if (typeof window === 'undefined') return;
  window.removeEventListener('pointermove', handleResizeMove);
  window.removeEventListener('pointerup', handleResizeEnd);
  window.removeEventListener('pointercancel', handleResizeEnd);
  if (resizeRafId !== null) {
    window.cancelAnimationFrame(resizeRafId);
    resizeRafId = null;
  }
}

/**
 * 零回流分屏拖拽：pointerdown 单次缓存容器几何尺寸，
 * pointermove 合帧至 rAF 更新百分比，避免 4x CPU 下同步布局抖动。
 */
function handleResizeStart(event: PointerEvent) {
  if (!splitContainerRef.value) return;
  event.preventDefault();
  const rect = splitContainerRef.value.getBoundingClientRect();
  if (rect.width <= 0) return;

  cachedContainerLeft = rect.left;
  cachedContainerWidth = rect.width;
  isResizing.value = true;

  window.addEventListener('pointermove', handleResizeMove, { passive: true });
  window.addEventListener('pointerup', handleResizeEnd);
  window.addEventListener('pointercancel', handleResizeEnd);
}

function handleResizeMove(event: PointerEvent) {
  pendingClientX = event.clientX;
  if (resizeRafId !== null) return;
  resizeRafId = window.requestAnimationFrame(() => {
    resizeRafId = null;
    if (!isResizing.value || cachedContainerWidth <= 0) return;
    const rawPct =
      ((pendingClientX - cachedContainerLeft) / cachedContainerWidth) * 100;
    splitRatio.value = Math.min(62, Math.max(24, Number(rawPct.toFixed(2))));
  });
}

function handleResizeEnd() {
  isResizing.value = false;
  stopResizeListeners();
}

onUnmounted(() => {
  stopResizeListeners();
  if (syncHintTimer !== null) {
    window.clearTimeout(syncHintTimer);
    syncHintTimer = null;
  }
});

defineExpose({
  debugMode,
  isReadonly,
  viewport,
});
</script>

<template>
  <div
    class="aigen-preview-workspace aigen-scoped"
    :class="{
      'is-debug': debugMode,
      'is-resizing': isResizing,
      'is-standalone': standalone,
    }"
    role="region"
    aria-label="页面预览工作台"
  >
    <!-- 40px 极简顶栏（1:1 承袭 TinyEngine preview.html 克制布局：左胶囊 | 中留白 | 右调试开关） -->
    <header class="aigen-preview-toolbar">
      <div class="aigen-preview-toolbar__left">
        <button
          v-if="!standalone"
          type="button"
          class="aigen-preview-back-btn"
          title="返回设计 (Esc)"
          aria-label="返回设计"
          @click="handleClose"
        >
          <svg
            viewBox="0 0 16 16"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M10 3.5L5.5 8L10 12.5" />
          </svg>
        </button>

        <div class="aigen-preview-breadcrumb" :title="title">
          <span class="aigen-preview-breadcrumb__prefix">页面：</span>
          <span class="aigen-preview-breadcrumb__title">{{ title }}</span>
        </div>

        <Transition name="aigen-preview-sync-fade">
          <span
            v-if="showSyncedHint"
            class="aigen-preview-sync-hint"
            role="status"
            aria-live="polite"
          >
            <span
              class="aigen-preview-sync-hint__dot"
              aria-hidden="true"
            ></span>
            已同步最新变更
          </span>
        </Transition>
      </div>

      <div class="aigen-preview-toolbar__center" aria-hidden="true"></div>

      <div class="aigen-preview-toolbar__right">
        <label class="aigen-preview-switch-label">
          <button
            type="button"
            role="switch"
            class="aigen-preview-switch"
            :class="{ 'is-checked': debugMode }"
            :aria-checked="debugMode"
            aria-label="调试模式"
            data-aigen-preview-debug-switch
            @click="toggleDebugMode"
          >
            <span class="aigen-preview-switch__thumb"></span>
          </button>
          <span class="aigen-preview-switch-text">调试模式</span>
        </label>
      </div>
    </header>

    <!-- 工作台主体：默认 100% 全幅纯净渲染；开启调试模式后平滑展开左右可拖拽分屏 -->
    <div ref="splitContainerRef" class="aigen-preview-split">
      <!-- 左侧调试检查器（仅调试模式挂载，默认态零 DOM / 零序列化开销） -->
      <aside
        v-if="debugMode"
        class="aigen-preview-debug-pane"
        :style="leftPaneStyle"
        aria-label="运行态调试面板"
      >
        <div class="aigen-preview-subbar">
          <div class="aigen-preview-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              class="aigen-preview-tab"
              :class="{ 'is-active': activeTab === 'data' }"
              :aria-selected="activeTab === 'data'"
              data-aigen-preview-tab="data"
              @click="activeTab = 'data'"
            >
              运行数据
            </button>
            <button
              type="button"
              role="tab"
              class="aigen-preview-tab"
              :class="{ 'is-active': activeTab === 'schema' }"
              :aria-selected="activeTab === 'schema'"
              data-aigen-preview-tab="schema"
              @click="activeTab = 'schema'"
            >
              页面 Schema
            </button>
            <button
              v-if="hasPageVars"
              type="button"
              role="tab"
              class="aigen-preview-tab"
              :class="{ 'is-active': activeTab === 'vars' }"
              :aria-selected="activeTab === 'vars'"
              data-aigen-preview-tab="vars"
              @click="activeTab = 'vars'"
            >
              页面变量
            </button>
          </div>

          <div class="aigen-preview-subbar__actions">
            <button
              v-if="activeTab === 'data' && hasForms && !hideConfirm"
              type="button"
              class="aigen-preview-micro-btn is-primary"
              data-aigen-preview-validate
              @click="handleValidate"
            >
              校验表单
            </button>
            <button
              type="button"
              class="aigen-preview-micro-btn"
              data-aigen-preview-copy
              @click="handleCopyJson"
            >
              {{ copied ? '已复制' : '复制' }}
            </button>
          </div>
        </div>

        <div
          v-if="
            activeTab === 'data' &&
            validationState &&
            validationState.status !== 'idle'
          "
          class="aigen-preview-status-bar"
          :class="`is-${validationState.status}`"
          role="status"
          aria-live="polite"
        >
          <span class="aigen-preview-status-bar__dot" aria-hidden="true"></span>
          <span>{{ validationState.message }}</span>
        </div>

        <div class="aigen-preview-code-scroll">
          <pre
            class="aigen-preview-code"
          ><code>{{ activeJsonText }}</code></pre>
        </div>
      </aside>

      <!-- 可拖拽分隔柄 -->
      <div
        v-if="debugMode"
        class="aigen-preview-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整调试面板宽度"
        @pointerdown="handleResizeStart"
      ></div>

      <!-- 右侧实时运行预览区（默认占满 100%） -->
      <section class="aigen-preview-stage-pane" aria-label="实时运行预览">
        <!-- 仅调试模式下呈现的 36px PREVIEW 子栏（对齐 TinyEngine 行为） -->
        <div v-if="debugMode" class="aigen-preview-subbar">
          <div class="aigen-preview-subbar__title">PREVIEW</div>

          <div class="aigen-preview-subbar__actions">
            <div
              class="aigen-preview-segmented"
              role="group"
              aria-label="预览视口切换"
            >
              <button
                v-for="preset in PREVIEW_VIEWPORT_PRESETS"
                :key="preset.key"
                type="button"
                class="aigen-preview-segmented__btn"
                :class="{ 'is-active': viewport === preset.key }"
                :title="`${preset.label} (${preset.widthLabel})`"
                :data-aigen-preview-viewport="preset.key"
                @click="handleSelectViewport(preset.key)"
              >
                {{ preset.label }}
              </button>
            </div>

            <span class="aigen-preview-width-readout">
              {{ currentViewportPreset.widthLabel }}
            </span>

            <span class="aigen-preview-vdivider" aria-hidden="true"></span>

            <button
              type="button"
              class="aigen-preview-micro-btn"
              :class="{ 'is-active': isReadonly }"
              :aria-pressed="isReadonly"
              data-aigen-preview-readonly
              @click="handleToggleReadonly"
            >
              {{ isReadonly ? '只读中' : '只读' }}
            </button>

            <button
              type="button"
              class="aigen-preview-micro-btn"
              title="重新挂载运行态，恢复初始数据与首屏规则"
              data-aigen-preview-reset
              @click="handleReset"
            >
              重置
            </button>
          </div>
        </div>

        <div
          class="aigen-preview-stage-scroll"
          :class="{
            'is-framed': debugMode && viewport !== 'desktop',
          }"
        >
          <div
            v-if="hasContent"
            class="aigen-preview-surface"
            :class="{
              'is-framed': debugMode && viewport !== 'desktop',
            }"
            :style="frameStyle"
          >
            <div
              class="aigen-preview-surface__inner"
              :style="stageContentStyle"
            >
              <slot></slot>
            </div>
          </div>

          <div v-else class="aigen-preview-empty">
            <svg
              class="aigen-preview-empty__icon"
              viewBox="0 0 40 40"
              width="36"
              height="36"
              fill="none"
              stroke="currentColor"
              stroke-width="1.4"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <rect x="6" y="7" width="28" height="26" rx="4" />
              <line x1="6" y1="14" x2="34" y2="14" />
              <line x1="13" y1="21" x2="27" y2="21" />
              <line x1="13" y1="26" x2="22" y2="26" />
            </svg>
            <p class="aigen-preview-empty__title">
              {{
                emptyReason === 'missing-session'
                  ? '未找到可用的预览会话快照'
                  : '当前页面暂无内容'
              }}
            </p>
            <p class="aigen-preview-empty__desc">
              {{
                emptyReason === 'missing-session'
                  ? '请返回设计器重新点击「预览」以生成最新运行态页面'
                  : '返回设计器拖入组件后，即可在此实时预览运行效果'
              }}
            </p>
            <button
              v-if="!standalone"
              type="button"
              class="aigen-preview-empty__action"
              @click="handleClose"
            >
              返回设计
            </button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
