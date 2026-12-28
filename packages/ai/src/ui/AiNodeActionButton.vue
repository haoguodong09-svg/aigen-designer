<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';

import { AigenIcon } from '@aigen-designer/base-ui';

import { getAiRuntime } from '../runtime';
import AiIcon from './components/AiIcon.vue';

defineOptions({ name: 'AigenAiNodeAction' });

const props = defineProps<{
  node?: ComponentSchema | null;
}>();

type PopoverView = 'closed' | 'menu' | 'note';

const VIEWPORT_PADDING = 12;
const POPOVER_GAP = 6;
const MENU_WIDTH = 208;
const NOTE_WIDTH = 288;

const triggerRef = ref<HTMLButtonElement | null>(null);
const popoverRef = ref<HTMLDivElement | null>(null);
const noteInputRef = ref<HTMLTextAreaElement | null>(null);

const popoverView = ref<PopoverView>('closed');
const noteDraft = ref('');
const isDarkScope = ref(false);
const placement = ref<'bottom' | 'top'>('bottom');
const popoverStyle = ref<Record<string, string>>({});

let rafId: null | number = null;
let listenersBound = false;

const isVisible = computed(() =>
  Boolean(props.node?.id && props.node.id !== 'root'),
);
const nodeLabel = computed(() => props.node?.label || props.node?.type || '');
const nodeType = computed(() => {
  const type = props.node?.type?.trim() || '';
  return type && type !== nodeLabel.value ? type : '';
});
const nodeMeta = computed(() =>
  props.node ? `${props.node.type} · #${props.node.id}` : '',
);
const canSaveNote = computed(() => noteDraft.value.trim().length > 0);
const shortcutHint = computed(() =>
  typeof navigator !== 'undefined' &&
  /mac/i.test(navigator.platform || navigator.userAgent)
    ? '⌘↵'
    : 'Ctrl+Enter',
);

function detectDark(): boolean {
  const trigger = triggerRef.value;
  if (trigger?.closest('.dark')) return true;
  if (typeof document !== 'undefined') {
    return document.documentElement.classList.contains('dark');
  }
  return false;
}

function updatePosition() {
  const trigger = triggerRef.value;
  if (!trigger || popoverView.value === 'closed') return;

  const rect = trigger.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const targetWidth = popoverView.value === 'note' ? NOTE_WIDTH : MENU_WIDTH;
  const maxWidth = Math.max(160, vw - VIEWPORT_PADDING * 2);
  const resolvedWidth = Math.min(targetWidth, maxWidth);
  const measuredWidth = Math.min(
    maxWidth,
    popoverRef.value?.offsetWidth || resolvedWidth,
  );
  const estimatedHeight = popoverView.value === 'note' ? 162 : 102;
  const measuredHeight = popoverRef.value?.offsetHeight || estimatedHeight;

  const spaceBelow = vh - rect.bottom - VIEWPORT_PADDING - POPOVER_GAP;
  const spaceAbove = rect.top - VIEWPORT_PADDING - POPOVER_GAP;
  const shouldFlipTop = spaceBelow < measuredHeight && spaceAbove > spaceBelow;
  placement.value = shouldFlipTop ? 'top' : 'bottom';

  let left = rect.left;
  const maxLeft = Math.max(
    VIEWPORT_PADDING,
    vw - VIEWPORT_PADDING - measuredWidth,
  );
  if (left > maxLeft) left = maxLeft;
  if (left < VIEWPORT_PADDING) left = VIEWPORT_PADDING;

  let top = shouldFlipTop
    ? rect.top - POPOVER_GAP - measuredHeight
    : rect.bottom + POPOVER_GAP;
  const maxTop = Math.max(
    VIEWPORT_PADDING,
    vh - VIEWPORT_PADDING - measuredHeight,
  );
  if (top > maxTop) top = maxTop;
  if (top < VIEWPORT_PADDING) top = VIEWPORT_PADDING;

  popoverStyle.value = {
    left: `${Math.round(left)}px`,
    maxWidth: `${Math.round(maxWidth)}px`,
    top: `${Math.round(top)}px`,
    width: `${Math.round(resolvedWidth)}px`,
  };
}

function schedulePositionUpdate() {
  if (popoverView.value === 'closed' || rafId !== null) return;
  rafId = window.requestAnimationFrame(() => {
    rafId = null;
    updatePosition();
  });
}

function cancelScheduledPositionUpdate() {
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function onPointerDownOutside(event: PointerEvent) {
  if (popoverView.value === 'closed') return;
  const target = event.target as Node | null;
  if (!target) return;
  if (
    triggerRef.value?.contains(target) ||
    popoverRef.value?.contains(target)
  ) {
    return;
  }
  closePopover(false);
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (popoverView.value === 'closed') return;
  if (event.key === 'Escape' && !event.isComposing) {
    event.preventDefault();
    event.stopPropagation();
    closePopover(true);
  }
}

function onGlobalScroll(event: Event) {
  const target = event.target as Node | null;
  if (target && popoverRef.value?.contains(target)) return;
  schedulePositionUpdate();
}

function bindGlobalListeners() {
  if (listenersBound) return;
  listenersBound = true;
  window.addEventListener('pointerdown', onPointerDownOutside, true);
  window.addEventListener('keydown', onGlobalKeydown, true);
  window.addEventListener('scroll', onGlobalScroll, true);
  window.addEventListener('resize', schedulePositionUpdate);
}

function unbindGlobalListeners() {
  if (!listenersBound) return;
  listenersBound = false;
  cancelScheduledPositionUpdate();
  window.removeEventListener('pointerdown', onPointerDownOutside, true);
  window.removeEventListener('keydown', onGlobalKeydown, true);
  window.removeEventListener('scroll', onGlobalScroll, true);
  window.removeEventListener('resize', schedulePositionUpdate);
}

function openMenu() {
  if (!isVisible.value) return;
  isDarkScope.value = detectDark();
  noteDraft.value = '';
  popoverView.value = 'menu';
  updatePosition();
  bindGlobalListeners();
  void nextTick(() => {
    updatePosition();
  });
}

function closePopover(restoreFocus = false) {
  const wasOpen = popoverView.value !== 'closed';
  popoverView.value = 'closed';
  noteDraft.value = '';
  unbindGlobalListeners();
  if (wasOpen && restoreFocus) {
    triggerRef.value?.focus();
  }
}

function togglePopover() {
  if (popoverView.value === 'closed') {
    openMenu();
  } else {
    closePopover(false);
  }
}

function handleAddDirectly() {
  const runtime = getAiRuntime();
  if (runtime && props.node?.id) {
    runtime.addNodeToComposer(props.node);
  }
  closePopover(false);
}

function handleOpenNoteView() {
  if (!props.node?.id) return;
  popoverView.value = 'note';
  updatePosition();
  void nextTick(() => {
    updatePosition();
    noteInputRef.value?.focus();
  });
}

function handleBackToMenu() {
  popoverView.value = 'menu';
  updatePosition();
  void nextTick(() => {
    updatePosition();
  });
}

function handleSaveNote() {
  const trimmed = noteDraft.value.trim();
  if (!trimmed) return;
  const runtime = getAiRuntime();
  if (runtime && props.node?.id) {
    runtime.addNodeToComposer(props.node, { note: trimmed });
  }
  closePopover(false);
}

function handleNoteKeydown(event: KeyboardEvent) {
  if (event.isComposing) return;
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    event.stopPropagation();
    handleSaveNote();
  }
}

watch(
  () => props.node?.id ?? null,
  (nextId, prevId) => {
    if (nextId !== prevId && popoverView.value !== 'closed') {
      closePopover(false);
    }
  },
);

onBeforeUnmount(() => {
  unbindGlobalListeners();
});
</script>

<template>
  <button
    v-if="isVisible"
    ref="triggerRef"
    type="button"
    title="AI 引用 / 批注"
    aria-label="AI 引用 / 批注"
    aria-haspopup="menu"
    :aria-expanded="popoverView !== 'closed'"
    class="aigen-ai-scope aigen-ai-node-btn pointer-events-auto"
    :class="{ 'is-open': popoverView !== 'closed' }"
    @pointerdown.stop
    @click.stop="togglePopover"
  >
    <AiIcon name="sparkles" :size="15" />
  </button>

  <Teleport to="body">
    <Transition name="aigen-node-action-pop">
      <div
        v-if="popoverView !== 'closed' && isVisible"
        ref="popoverRef"
        class="aigen-ai-scope aigen-node-action-popover"
        :class="{
          dark: isDarkScope,
          'is-note': popoverView === 'note',
          'is-top': placement === 'top',
        }"
        :style="popoverStyle"
        :role="popoverView === 'menu' ? 'menu' : 'dialog'"
        :aria-label="
          popoverView === 'menu' ? 'AI 元素引用与批注' : '添加修改说明'
        "
        @pointerdown.stop
        @mousedown.stop
        @click.stop
      >
        <template v-if="popoverView === 'menu'">
          <div class="aigen-node-action-popover__head" :title="nodeMeta">
            <span class="aigen-node-action-popover__node-name">
              {{ nodeLabel }}
            </span>
            <span v-if="nodeType" class="aigen-node-action-popover__node-type">
              {{ nodeType }}
            </span>
          </div>

          <div class="aigen-node-action-popover__menu">
            <button
              type="button"
              role="menuitem"
              class="aigen-node-action-popover__item"
              @click="handleAddDirectly"
            >
              <span class="aigen-node-action-popover__item-icon-slot">
                <AigenIcon
                  name="icon--aigen--add-rounded"
                  class="aigen-node-action-popover__item-icon is-add"
                />
              </span>
              <span class="aigen-node-action-popover__item-title">
                添加到 AI 对话
              </span>
            </button>

            <button
              type="button"
              role="menuitem"
              class="aigen-node-action-popover__item"
              @click="handleOpenNoteView"
            >
              <span class="aigen-node-action-popover__item-icon-slot">
                <AigenIcon
                  name="icon--aigen--border-color-outline-rounded"
                  class="aigen-node-action-popover__item-icon is-edit"
                />
              </span>
              <span class="aigen-node-action-popover__item-title">
                添加修改说明
              </span>
              <AigenIcon
                name="icon--aigen--arrow-forward-ios-rounded"
                class="aigen-node-action-popover__item-chevron"
              />
            </button>
          </div>
        </template>

        <template v-else>
          <div class="aigen-node-action-popover__note-head">
            <div class="aigen-node-action-popover__note-title-group">
              <button
                type="button"
                class="aigen-node-action-popover__icon-btn"
                aria-label="返回菜单"
                title="返回菜单"
                @click="handleBackToMenu"
              >
                <AigenIcon
                  name="icon--aigen--arrow-back-ios-rounded"
                  class="aigen-node-action-popover__back-icon"
                />
              </button>
              <span class="aigen-node-action-popover__note-title">
                修改说明
              </span>
              <span
                class="aigen-node-action-popover__tag"
                :title="`${nodeLabel} (${nodeMeta})`"
              >
                {{ nodeLabel }}
              </span>
            </div>
            <button
              type="button"
              class="aigen-node-action-popover__icon-btn"
              aria-label="关闭"
              title="关闭"
              @click="closePopover(true)"
            >
              <AigenIcon
                name="icon--aigen--close"
                class="aigen-node-action-popover__close-icon"
              />
            </button>
          </div>

          <div class="aigen-node-action-popover__note-body">
            <textarea
              ref="noteInputRef"
              v-model="noteDraft"
              rows="3"
              aria-label="修改说明"
              placeholder="描述你希望 AI 如何修改该元素…"
              class="aigen-node-action-popover__textarea ai-no-ring"
              @keydown="handleNoteKeydown"
            ></textarea>
          </div>

          <div class="aigen-node-action-popover__note-foot">
            <span class="aigen-node-action-popover__hint">
              <kbd class="aigen-node-action-popover__kbd">{{
                shortcutHint
              }}</kbd>
            </span>
            <div class="aigen-node-action-popover__actions">
              <button
                type="button"
                class="aigen-node-action-popover__btn"
                @click="closePopover(true)"
              >
                取消
              </button>
              <button
                type="button"
                class="aigen-node-action-popover__btn is-primary"
                :disabled="!canSaveNote"
                @click="handleSaveNote"
              >
                保存
              </button>
            </div>
          </div>
        </template>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.aigen-ai-node-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 24px;
  height: 22px;
  margin: 0 2px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--ai-primary-fg, #ffffff);
  cursor: pointer;
  transition: background-color 0.14s var(--ai-ease);
}

.aigen-ai-node-btn:hover {
  background: rgb(255 255 255 / 0.16);
}

.aigen-ai-node-btn:active,
.aigen-ai-node-btn.is-open {
  background: rgb(255 255 255 / 0.24);
}

.aigen-ai-node-btn:focus-visible {
  outline: 2px solid rgb(255 255 255 / 0.8);
  outline-offset: 1px;
}
</style>

<style>
.aigen-node-action-popover {
  position: fixed;
  z-index: 2100;
  box-sizing: border-box;
  border: 1px solid var(--ai-border);
  border-radius: 8px;
  background-color: var(--ai-surface-popover, var(--ai-surface));
  color: var(--ai-text);
  box-shadow:
    0 6px 16px -4px rgb(15 23 42 / 0.1),
    0 2px 6px -1px rgb(15 23 42 / 0.05);
  font-family: var(--ai-font-sans);
  overflow: hidden;
  transform-origin: top left;
}

.aigen-node-action-popover.dark {
  box-shadow:
    0 10px 28px -4px rgb(0 0 0 / 0.48),
    0 2px 8px -1px rgb(0 0 0 / 0.32);
}

.aigen-node-action-popover.is-top {
  transform-origin: bottom left;
}

.aigen-node-action-popover__head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  padding: 6px 10px;
  border-bottom: 1px solid var(--ai-border);
}

.aigen-node-action-popover__node-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--ai-text-muted);
}

.aigen-node-action-popover__node-type {
  flex-shrink: 0;
  font-family: var(--ai-font-mono);
  font-size: 10px;
  line-height: 1.2;
  color: var(--ai-text-muted);
  opacity: 0.72;
}

.aigen-node-action-popover__menu {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 4px;
}

.aigen-node-action-popover__item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--ai-text);
  font-family: var(--ai-font-sans);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.14s var(--ai-ease);
}

.aigen-node-action-popover__item:hover {
  background-color: var(--ai-surface-hover);
}

.aigen-ai-scope.aigen-node-action-popover
  .aigen-node-action-popover__item:focus-visible,
.aigen-ai-scope.aigen-node-action-popover
  .aigen-node-action-popover__icon-btn:focus-visible,
.aigen-ai-scope.aigen-node-action-popover
  .aigen-node-action-popover__btn:focus-visible {
  outline: 2px solid color-mix(in oklch, var(--ai-primary) 55%, transparent);
  outline-offset: -1px;
}

.aigen-node-action-popover__item-icon-slot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  color: var(--ai-text-secondary);
  transition: color 0.14s var(--ai-ease);
}

.aigen-node-action-popover__item:hover
  .aigen-node-action-popover__item-icon-slot {
  color: var(--ai-text);
}

.aigen-node-action-popover__item-icon {
  display: inline-block;
  flex-shrink: 0;
  line-height: 1;
}

.aigen-node-action-popover__item-icon.is-add {
  font-size: 15px;
}

.aigen-node-action-popover__item-icon.is-edit {
  font-size: 13.5px;
}

.aigen-node-action-popover__item-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 400;
  line-height: 1.3;
  color: var(--ai-text);
}

.aigen-node-action-popover__item-chevron {
  display: inline-block;
  flex-shrink: 0;
  font-size: 11px;
  line-height: 1;
  color: var(--ai-text-muted);
  transition: color 0.14s var(--ai-ease);
}

.aigen-node-action-popover__item:hover
  .aigen-node-action-popover__item-chevron {
  color: var(--ai-text-secondary);
}

.aigen-node-action-popover__note-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  height: 34px;
  padding: 0 8px;
  border-bottom: 1px solid var(--ai-border);
}

.aigen-node-action-popover__note-title-group {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
}

.aigen-node-action-popover__note-title {
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ai-text);
  white-space: nowrap;
}

.aigen-node-action-popover__icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--ai-text-secondary);
  cursor: pointer;
  transition:
    background-color 0.14s var(--ai-ease),
    color 0.14s var(--ai-ease);
}

.aigen-node-action-popover__icon-btn:hover {
  background-color: var(--ai-surface-hover);
  color: var(--ai-text);
}

.aigen-node-action-popover__back-icon {
  display: inline-block;
  font-size: 12px;
  line-height: 1;
  transform: translateX(1.5px);
}

.aigen-node-action-popover__close-icon {
  display: inline-block;
  font-size: 15px;
  line-height: 1;
}

.aigen-node-action-popover__tag {
  flex: 0 1 auto;
  max-width: 120px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 1px 6px;
  border-radius: 4px;
  background-color: var(--ai-surface-subtle);
  color: var(--ai-text-secondary);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.45;
}

.aigen-node-action-popover__note-body {
  padding: 10px 10px 2px;
}

.aigen-node-action-popover__textarea {
  display: block;
  width: 100%;
  min-height: 72px;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid var(--ai-border);
  border-radius: 6px;
  background-color: var(--ai-surface-composer, var(--ai-surface));
  color: var(--ai-text);
  font-family: var(--ai-font-sans);
  font-size: 12.5px;
  line-height: 1.5;
  resize: none;
  transition:
    border-color 0.14s var(--ai-ease),
    box-shadow 0.14s var(--ai-ease);
}

.aigen-node-action-popover__textarea::placeholder {
  color: var(--ai-text-muted);
}

.aigen-node-action-popover__textarea:focus {
  outline: none;
  border-color: var(--ai-primary);
  box-shadow: 0 0 0 2px color-mix(in oklch, var(--ai-primary) 12%, transparent);
}

.aigen-node-action-popover__note-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px 8px;
}

.aigen-node-action-popover__hint {
  display: inline-flex;
  align-items: center;
  font-size: 10.5px;
  color: var(--ai-text-muted);
  white-space: nowrap;
}

.aigen-node-action-popover__kbd {
  display: inline-flex;
  align-items: center;
  padding: 1px 4px;
  border: 1px solid var(--ai-border);
  border-radius: 3px;
  background-color: var(--ai-surface-subtle);
  color: var(--ai-text-muted);
  font-family: var(--ai-font-sans);
  font-size: 10.5px;
  line-height: 1.3;
}

.aigen-node-action-popover__actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.aigen-node-action-popover__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 5px;
  background-color: transparent;
  color: var(--ai-text-secondary);
  font-family: var(--ai-font-sans);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 0.14s var(--ai-ease),
    border-color 0.14s var(--ai-ease),
    color 0.14s var(--ai-ease);
}

.aigen-node-action-popover__btn:hover:not(:disabled) {
  background-color: var(--ai-surface-hover);
  color: var(--ai-text);
}

.aigen-node-action-popover__btn.is-primary {
  padding: 0 10px;
  border-color: var(--ai-primary);
  background-color: var(--ai-primary);
  color: var(--ai-primary-fg);
}

.aigen-node-action-popover__btn.is-primary:hover:not(:disabled) {
  border-color: color-mix(in oklch, var(--ai-primary) 88%, #000000);
  background-color: color-mix(in oklch, var(--ai-primary) 88%, #000000);
  color: var(--ai-primary-fg);
}

.aigen-node-action-popover.dark
  .aigen-node-action-popover__btn.is-primary:hover:not(:disabled) {
  border-color: color-mix(in oklch, var(--ai-primary) 88%, #ffffff);
  background-color: color-mix(in oklch, var(--ai-primary) 88%, #ffffff);
}

.aigen-node-action-popover__btn:disabled {
  cursor: not-allowed;
}

.aigen-node-action-popover__btn.is-primary:disabled {
  border-color: var(--ai-border);
  background-color: var(--ai-surface-subtle);
  color: var(--ai-text-muted);
}

.aigen-node-action-pop-enter-active {
  transition:
    opacity 0.14s var(--ai-ease),
    transform 0.14s var(--ai-ease);
}

.aigen-node-action-pop-leave-active {
  transition:
    opacity 0.1s var(--ai-ease),
    transform 0.1s var(--ai-ease);
}

.aigen-node-action-pop-enter-from,
.aigen-node-action-pop-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.98);
}

.aigen-node-action-popover.is-top.aigen-node-action-pop-enter-from,
.aigen-node-action-popover.is-top.aigen-node-action-pop-leave-to {
  transform: translateY(4px) scale(0.98);
}
</style>
