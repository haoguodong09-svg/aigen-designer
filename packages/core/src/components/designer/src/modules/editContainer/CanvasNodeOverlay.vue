<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { ActiveLayoutTransitionMap } from './overlayHelper';

import { computed, nextTick, onUnmounted, ref, watch } from 'vue';

import { AigenIcon } from '@aigen-designer/base-ui';
import {
  useCanvasModalContext,
  useDesignerContext,
  useLinkMode,
  usePageManager,
  useStore,
} from '@aigen-designer/hooks';
import { findRelatedReactiveRules } from '@aigen-designer/utils';

import EventBadge from './EventBadge.vue';
import {
  deleteLayoutTransition,
  escapeSelectorAttr,
  isIgnoredOverlayMutation,
  isLayoutTransitionProperty,
  pruneActiveLayoutTransitions,
  recordLayoutTransition,
} from './overlayHelper';

defineOptions({
  name: 'CanvasNodeOverlay',
});

const props = defineProps<{
  containerRef: HTMLElement | null;
}>();

interface OverlayEntry {
  hasEventsOrRules: boolean;
  height: number;
  id: string;
  isLinkSource: boolean;
  isLinkTarget: boolean;
  left: number;
  schema: ComponentSchema;
  top: number;
  width: number;
}

const designer = useDesignerContext();
const pageManager = usePageManager();
const linkMode = useLinkMode();
const canvasModal = useCanvasModalContext();
const { canvasScale, disabledZoom, showEventBadges } = useStore();
const isInteractiveMode = computed(
  () => pageManager.isInteractiveMode?.value === true,
);
const topActiveModalId = computed<null | string>(() => {
  const ids = canvasModal?.activeModalIds.value;
  return ids && ids.length > 0 ? (ids[ids.length - 1] ?? null) : null;
});

const entries = ref<OverlayEntry[]>([]);

function findSchemaById(
  list: ComponentSchema[] | undefined,
  targetId: string,
): ComponentSchema | null {
  if (!Array.isArray(list)) return null;
  for (const item of list) {
    if (!item) continue;
    if (item.id === targetId) return item;
    if (Array.isArray(item.children)) {
      const found = findSchemaById(item.children, targetId);
      if (found) return found;
    }
    if (item.slots) {
      for (const slotList of Object.values(item.slots)) {
        if (Array.isArray(slotList)) {
          const found = findSchemaById(slotList, targetId);
          if (found) return found;
        }
      }
    }
  }
  return null;
}

function collectSchemas(
  list: ComponentSchema[] | undefined,
  acc: ComponentSchema[] = [],
): ComponentSchema[] {
  if (!Array.isArray(list)) return acc;
  for (const item of list) {
    if (!item) continue;
    acc.push(item);
    if (Array.isArray(item.children)) {
      collectSchemas(item.children, acc);
    }
    if (item.slots) {
      for (const slotList of Object.values(item.slots)) {
        if (Array.isArray(slotList)) {
          collectSchemas(slotList, acc);
        }
      }
    }
  }
  return acc;
}

const overlayTargets = computed(() => {
  const linkActive = linkMode.isActive.value;
  const badgesActive = showEventBadges.value && !linkActive;
  // 默认透视关闭且未进入关联模式时直接返回空数组，自动停止观察器并保证画布零遮挡
  if (!badgesActive && !linkActive) {
    return [];
  }

  // 当画布设计态有弹窗展开时，仅渲染栈顶弹窗及其内部节点的徽标/关联高亮，
  // 防止被遮罩盖住的底层画布组件徽标浮现在弹窗之上
  const activeModalId = topActiveModalId.value;
  const scopeRoots = activeModalId
    ? (() => {
        const activeModalSchema = findSchemaById(
          designer.pageSchema.schemas,
          activeModalId,
        );
        return activeModalSchema ? [activeModalSchema] : [];
      })()
    : designer.pageSchema.schemas;
  const all = collectSchemas(scopeRoots);
  const sourceId = linkMode.source.value?.id;
  const targetId = linkMode.target.value?.id;
  const result: Array<{
    hasEventsOrRules: boolean;
    isLinkSource: boolean;
    isLinkTarget: boolean;
    schema: ComponentSchema;
  }> = [];

  const selectedNodeId = designer.state?.selectedNode?.id;
  for (const schema of all) {
    if (!schema.id || schema.props?.hidden) continue;
    let hasRules = false;
    // 选中节点顶部操作条已内置 toolbar 形态徽标，透视层跳过当前选中节点避免双徽标叠加
    if (badgesActive && schema.id !== selectedNodeId) {
      const hasOn = Boolean(
        schema.on &&
          Object.values(schema.on).some(
            (arr) => Array.isArray(arr) && arr.length > 0,
          ),
      );
      hasRules =
        hasOn ||
        findRelatedReactiveRules(designer.pageSchema, schema).total > 0;
    }
    const isLinkSource = Boolean(linkActive && sourceId === schema.id);
    const isLinkTarget = Boolean(linkActive && targetId === schema.id);
    if (hasRules || isLinkSource || isLinkTarget) {
      result.push({
        hasEventsOrRules: hasRules,
        isLinkSource,
        isLinkTarget,
        schema,
      });
    }
  }
  return result;
});

let rafId: null | number = null;

function updatePositions() {
  if (overlayTargets.value.length === 0) {
    if (entries.value.length > 0) {
      entries.value = [];
    }
    return;
  }
  const container = props.containerRef;
  if (!container) {
    if (entries.value.length > 0) {
      entries.value = [];
    }
    return;
  }
  const containerRect = container.getBoundingClientRect();
  const fallbackScale = (disabledZoom.value ? 1 : canvasScale.value) || 1;
  const liveScale =
    container.offsetWidth > 0 && containerRect.width > 0
      ? containerRect.width / container.offsetWidth
      : 0;
  const scale =
    Number.isFinite(liveScale) && liveScale > 0 ? liveScale : fallbackScale;
  const next: OverlayEntry[] = [];

  for (const target of overlayTargets.value) {
    const escapedId = escapeSelectorAttr(target.schema.id!);
    const rawEl =
      (container.querySelector(
        `[data-aigen-id="${escapedId}"].aigen-canvas-modal-backdrop`,
      ) as HTMLElement | null) ??
      (container.querySelector(
        `[data-aigen-id="${escapedId}"]`,
      ) as HTMLElement | null);
    if (!rawEl) continue;
    const el =
      (rawEl.querySelector('[data-aigen-modal-card]') as HTMLElement | null) ??
      rawEl;
    let rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0 && el.firstElementChild) {
      rect = el.firstElementChild.getBoundingClientRect();
    }
    if (rect.width === 0 && rect.height === 0) continue;

    next.push({
      hasEventsOrRules: target.hasEventsOrRules,
      height: rect.height / scale,
      id: target.schema.id!,
      isLinkSource: target.isLinkSource,
      isLinkTarget: target.isLinkTarget,
      left: (rect.left - containerRect.left) / scale + container.scrollLeft,
      schema: target.schema,
      top: (rect.top - containerRect.top) / scale + container.scrollTop,
      width: rect.width / scale,
    });
  }
  entries.value = next;
}

function scheduleUpdate() {
  if (overlayTargets.value.length === 0) {
    if (entries.value.length > 0) {
      entries.value = [];
    }
    return;
  }
  if (rafId !== null) return;
  rafId = requestAnimationFrame(() => {
    rafId = null;
    updatePositions();
  });
}

function handleMutations(mutations: MutationRecord[]) {
  if (overlayTargets.value.length === 0) return;
  for (const mutation of mutations) {
    if (!isIgnoredOverlayMutation(mutation.target)) {
      scheduleUpdate();
      return;
    }
  }
}

let mutationObserver: MutationObserver | null = null;
let resizeObserver: null | ResizeObserver = null;
let observedContainer: HTMLElement | null = null;
let transitionHostEl: HTMLElement | null = null;
let transitionStartHandler: ((event: TransitionEvent) => void) | null = null;
let transitionEndHandler: ((event: TransitionEvent) => void) | null = null;
let transitionTrackRafId: null | number = null;
const activeLayoutTransitions: ActiveLayoutTransitionMap = new Map();

function stopTransitionTracking() {
  activeLayoutTransitions.clear();
  if (
    transitionTrackRafId !== null &&
    typeof cancelAnimationFrame === 'function'
  ) {
    cancelAnimationFrame(transitionTrackRafId);
  }
  transitionTrackRafId = null;
}

function tickTransitionTracking() {
  transitionTrackRafId = null;
  pruneActiveLayoutTransitions(activeLayoutTransitions, Date.now());
  if (overlayTargets.value.length === 0) {
    activeLayoutTransitions.clear();
    return;
  }
  updatePositions();
  if (activeLayoutTransitions.size > 0) {
    transitionTrackRafId = requestAnimationFrame(tickTransitionTracking);
  }
}

function handleTransitionStart(event: TransitionEvent) {
  if (!isLayoutTransitionProperty(event.propertyName)) {
    return;
  }
  if (isIgnoredOverlayMutation(event.target)) {
    return;
  }
  if (overlayTargets.value.length === 0 || !event.target) {
    return;
  }
  recordLayoutTransition(
    activeLayoutTransitions,
    event.target,
    event.propertyName,
    Date.now(),
  );
  if (
    transitionTrackRafId === null &&
    typeof requestAnimationFrame === 'function'
  ) {
    transitionTrackRafId = requestAnimationFrame(tickTransitionTracking);
  }
}

function handleTransitionEnd(event: TransitionEvent) {
  if (!isLayoutTransitionProperty(event.propertyName)) {
    return;
  }
  if (isIgnoredOverlayMutation(event.target)) {
    return;
  }
  deleteLayoutTransition(
    activeLayoutTransitions,
    event.target,
    event.propertyName,
  );
  if (activeLayoutTransitions.size === 0 && transitionTrackRafId !== null) {
    cancelAnimationFrame(transitionTrackRafId);
    transitionTrackRafId = null;
  }
  scheduleUpdate();
}

function cleanupObservers() {
  mutationObserver?.disconnect();
  mutationObserver = null;
  resizeObserver?.disconnect();
  resizeObserver = null;
  stopTransitionTracking();
  if (observedContainer) {
    observedContainer.removeEventListener('scroll', scheduleUpdate, true);
    observedContainer = null;
  }
  if (transitionStartHandler) {
    transitionHostEl?.removeEventListener(
      'transitionstart',
      transitionStartHandler,
    );
    transitionStartHandler = null;
  }
  if (transitionEndHandler) {
    transitionHostEl?.removeEventListener(
      'transitionend',
      transitionEndHandler,
    );
    transitionHostEl?.removeEventListener(
      'transitioncancel',
      transitionEndHandler,
    );
    transitionEndHandler = null;
  }
  transitionHostEl = null;
  window.removeEventListener('resize', scheduleUpdate);
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function ensureObservers(container: HTMLElement) {
  if (observedContainer === container && mutationObserver) return;
  cleanupObservers();
  observedContainer = container;
  // 捕获阶段监听，确保表格内部滚动容器（无固定列纵滚）与弹窗内容区滚动也能同步事件/关联徽标
  container.addEventListener('scroll', scheduleUpdate, {
    capture: true,
    passive: true,
  });
  transitionHostEl =
    (container.closest?.('#canvasContainer') as HTMLElement | null) ??
    container;
  transitionStartHandler = handleTransitionStart;
  transitionEndHandler = handleTransitionEnd;
  transitionHostEl.addEventListener('transitionstart', transitionStartHandler);
  transitionHostEl.addEventListener('transitionend', transitionEndHandler);
  transitionHostEl.addEventListener('transitioncancel', transitionEndHandler);
  window.addEventListener('resize', scheduleUpdate, { passive: true });
  if (typeof MutationObserver !== 'undefined') {
    mutationObserver = new MutationObserver(handleMutations);
    mutationObserver.observe(container, {
      attributeFilter: ['style', 'class'],
      attributes: true,
      childList: true,
      subtree: true,
    });
  }
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(scheduleUpdate);
    resizeObserver.observe(container);
  }
}

watch(
  [() => props.containerRef, () => overlayTargets.value.length > 0],
  ([container, hasTargets]) => {
    if (!container || !hasTargets) {
      cleanupObservers();
      if (entries.value.length > 0) {
        entries.value = [];
      }
      return;
    }
    ensureObservers(container);
    nextTick(updatePositions);
  },
  { immediate: true },
);

watch(
  [overlayTargets, canvasScale, disabledZoom, topActiveModalId],
  () => {
    if (overlayTargets.value.length === 0) {
      if (entries.value.length > 0) {
        entries.value = [];
      }
      return;
    }
    nextTick(scheduleUpdate);
  },
  { deep: true },
);

onUnmounted(cleanupObservers);
</script>

<template>
  <div
    v-if="!isInteractiveMode"
    class="aigen-canvas-node-overlay"
    aria-hidden="true"
  >
    <div
      v-for="item in entries"
      :key="item.id"
      class="aigen-overlay-node-box"
      :class="{
        'aigen-node--link-source': item.isLinkSource,
        'aigen-node--link-target': item.isLinkTarget,
      }"
      :style="{
        top: `${item.top}px`,
        left: `${item.left}px`,
        width: `${item.width}px`,
        height: `${item.height}px`,
      }"
    >
      <div
        v-if="item.isLinkSource"
        class="aigen-link-role-badge aigen-link-role-badge--source"
      >
        <AigenIcon
          name="icon--behavior--thunderbolt"
          class="mr-1 text-[11px]"
        />
        <span>触发源</span>
      </div>
      <div
        v-if="item.isLinkTarget"
        class="aigen-link-role-badge aigen-link-role-badge--target"
      >
        <AigenIcon name="icon--behavior--experiment" class="mr-1 text-[11px]" />
        <span>关联目标</span>
      </div>
      <EventBadge
        v-if="showEventBadges && item.hasEventsOrRules"
        :schema="item.schema"
      />
    </div>
  </div>
</template>

<style scoped>
.aigen-canvas-node-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  /* 位于画布设计态弹窗 (1010+) 与悬停框 (1055) 之上、选中操作框 (1060) 之下，
     确保透视层不盖过选中操作条按钮，且弹窗展开时按栈顶子树过滤不穿透遮挡 */
  z-index: 1058;
}

.aigen-overlay-node-box {
  position: absolute;
  pointer-events: none;
  box-sizing: border-box;
}

.aigen-overlay-node-box :deep(.aigen-event-badge) {
  pointer-events: auto;
}

.aigen-overlay-node-box.aigen-node--link-source {
  border-radius: calc(var(--aigen-radius, 8px) - 2px);
  outline: 2px solid var(--aigen-primary, #1677ff);
  outline-offset: -1px;
  background-color: color-mix(
    in oklch,
    var(--aigen-primary, #1677ff) 4%,
    transparent
  );
}

.aigen-overlay-node-box.aigen-node--link-target {
  border-radius: calc(var(--aigen-radius, 8px) - 2px);
  outline: 2px solid #16a34a;
  outline-offset: -1px;
  background-color: color-mix(in oklch, #16a34a 4%, transparent);
}

.aigen-link-role-badge {
  position: absolute;
  top: 4px;
  right: 8px;
  z-index: 50;
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: calc(var(--aigen-radius, 8px) - 4px);
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  pointer-events: none;
  white-space: nowrap;
}

.aigen-link-role-badge--source {
  background: color-mix(
    in oklch,
    var(--aigen-primary, #1677ff) 12%,
    var(--aigen-background, #ffffff)
  );
  border: 1px solid
    color-mix(in oklch, var(--aigen-primary, #1677ff) 35%, transparent);
  color: var(--aigen-primary, #1677ff);
}

.aigen-link-role-badge--target {
  background: color-mix(
    in oklch,
    #16a34a 12%,
    var(--aigen-background, #ffffff)
  );
  border: 1px solid color-mix(in oklch, #16a34a 35%, transparent);
  color: #16a34a;
}
</style>
