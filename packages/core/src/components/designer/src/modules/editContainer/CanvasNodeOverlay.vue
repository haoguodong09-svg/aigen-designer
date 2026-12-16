<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import { computed, nextTick, onUnmounted, ref, watch } from 'vue';

import { AigenIcon } from '@aigen-designer/base-ui';
import {
  useDesignerContext,
  useLinkMode,
  usePageManager,
  useStore,
} from '@aigen-designer/hooks';
import { findRelatedReactiveRules } from '@aigen-designer/utils';

import EventBadge from './EventBadge.vue';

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
const { canvasScale, disabledZoom } = useStore();
const isInteractiveMode = computed(
  () => pageManager.isInteractiveMode?.value === true,
);

const entries = ref<OverlayEntry[]>([]);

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
  const all = collectSchemas(designer.pageSchema.schemas);
  const linkActive = linkMode.isActive.value;
  const sourceId = linkMode.source.value?.id;
  const targetId = linkMode.target.value?.id;
  const result: Array<{
    hasEventsOrRules: boolean;
    isLinkSource: boolean;
    isLinkTarget: boolean;
    schema: ComponentSchema;
  }> = [];

  for (const schema of all) {
    if (!schema.id || schema.props?.hidden) continue;
    const hasOn = Boolean(
      schema.on &&
        Object.values(schema.on).some(
          (arr) => Array.isArray(arr) && arr.length > 0,
        ),
    );
    const hasRules =
      hasOn || findRelatedReactiveRules(designer.pageSchema, schema).total > 0;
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

function isIgnoredOverlayMutation(target: Node | null): boolean {
  if (!target) return false;
  const el =
    target instanceof HTMLElement ? target : (target.parentElement ?? null);
  if (!el) return false;
  return Boolean(
    el.closest(
      '.aigen-selected-widget, .aigen-hover-widget, .aigen-drop-indicator, .aigen-canvas-node-overlay',
    ),
  );
}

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
  const scale = disabledZoom.value ? 1 : canvasScale.value || 1;
  const next: OverlayEntry[] = [];

  for (const target of overlayTargets.value) {
    const rawEl = container.querySelector(
      `[data-aigen-id="${target.schema.id}"]`,
    ) as HTMLElement | null;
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

function cleanupObservers() {
  mutationObserver?.disconnect();
  mutationObserver = null;
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (observedContainer) {
    observedContainer.removeEventListener('scroll', scheduleUpdate);
    observedContainer = null;
  }
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function ensureObservers(container: HTMLElement) {
  if (observedContainer === container && mutationObserver) return;
  cleanupObservers();
  observedContainer = container;
  container.addEventListener('scroll', scheduleUpdate, { passive: true });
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
  [overlayTargets, canvasScale, disabledZoom],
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
      <EventBadge v-if="item.hasEventsOrRules" :schema="item.schema" />
    </div>
  </div>
</template>

<style scoped>
.aigen-canvas-node-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  /* 需高于 .aigen-node-leaf::before (z-index: 999)，避免角标被节点点击遮罩覆盖 */
  z-index: 1000;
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
