<script lang="ts" setup>
import type { ModalDisplayEntry } from '@aigen-designer/hooks';
import type { ComponentSchema } from '@aigen-designer/types';

import { computed, onMounted, onUnmounted, ref, watch } from 'vue';

import {
  collectModalHierarchy,
  resolveModalDisplayEntries,
  useCanvasModalContext,
  useDesignerContext,
  useLinkMode,
} from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';

defineOptions({
  name: 'CanvasModalDock',
});

const INLINE_LIMIT = 3;
const PINNED_WITH_OVERFLOW = 2;

const designer = useDesignerContext();
const canvasModal = useCanvasModalContext();
const linkMode = useLinkMode();

const dockRef = ref<HTMLElement | null>(null);
const menuOpen = ref(false);

/** 收集全部弹窗的树形嵌套关系并生成去重展示名 */
const modalEntries = computed<ModalDisplayEntry[]>(() => {
  const hierarchy = collectModalHierarchy(designer.pageSchema.schemas, (type) =>
    Boolean(
      pluginManager.component.getConfigByType(type)?.editConstraints?.isModal,
    ),
  );
  return resolveModalDisplayEntries(hierarchy);
});

const hasOverflow = computed(() => modalEntries.value.length > INLINE_LIMIT);

/** 底栏内联展示的弹窗列表（≤3 全部展示；≥4 优先固定当前激活分支，最多 2 项 + 收纳触发器） */
const inlineEntries = computed<ModalDisplayEntry[]>(() => {
  const all = modalEntries.value;
  if (all.length <= INLINE_LIMIT) return all;

  const activeIds = canvasModal?.activeModalIds.value ?? [];
  const chosenIds = new Set<string>();
  const ordered: ModalDisplayEntry[] = [];

  // 1. 优先展示当前激活链路末端（确保当前展开的嵌套/目标弹窗始终可见）
  for (let i = activeIds.length - 1; i >= 0; i--) {
    if (ordered.length >= PINNED_WITH_OVERFLOW) break;
    const id = activeIds[i];
    const match = all.find((e) => e.schema.id === id);
    if (match && !chosenIds.has(id)) {
      chosenIds.add(id);
      ordered.unshift(match);
    }
  }

  // 2. 补足剩余内联槽位
  for (const entry of all) {
    if (ordered.length >= PINNED_WITH_OVERFLOW) break;
    const id = entry.schema.id;
    if (id && !chosenIds.has(id)) {
      chosenIds.add(id);
      ordered.push(entry);
    }
  }

  return ordered;
});

const overflowCount = computed(() =>
  Math.max(0, modalEntries.value.length - inlineEntries.value.length),
);

function isExpanded(schema: ComponentSchema): boolean {
  if (!schema.id || !canvasModal) return false;
  return canvasModal.isModalOpen(schema.id);
}

function getLinkRole(schema: ComponentSchema): 'source' | 'target' | null {
  if (!linkMode.isActive.value || !schema.id) return null;
  if (linkMode.source.value?.id === schema.id) return 'source';
  if (linkMode.target.value?.id === schema.id) return 'target';
  return null;
}

function isSelected(schema: ComponentSchema): boolean {
  if (!schema.id) return false;
  return designer.state.matched.some((node) => node.id === schema.id);
}

function handleItemClick(entry: ModalDisplayEntry, fromMenu = false) {
  const schema = entry.schema;
  if (!schema.id) return;

  if (linkMode.isActive.value) {
    linkMode.pick(schema);
    if (fromMenu) {
      menuOpen.value = false;
    }
    return;
  }

  if (!canvasModal) {
    designer.setSelectedNode(schema);
    if (fromMenu) {
      menuOpen.value = false;
    }
    return;
  }

  const opened = canvasModal.toggleModal(schema.id);
  if (opened) {
    designer.setSelectedNode(schema);
  }
  if (fromMenu) {
    menuOpen.value = false;
  }
}

function handleItemMouseEnter(schema: ComponentSchema) {
  if (linkMode.isActive.value || !isExpanded(schema)) return;
  designer.setHoverNode(schema);
}

function handleItemMouseLeave() {
  if (linkMode.isActive.value) return;
  designer.setHoverNode(null);
}

function handleDocumentClick(event: MouseEvent) {
  if (!menuOpen.value) return;
  const target = event.target as Node | null;
  if (dockRef.value && target && !dockRef.value.contains(target)) {
    menuOpen.value = false;
  }
}

function handleKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape' && menuOpen.value) {
    menuOpen.value = false;
  }
}

watch(
  () => modalEntries.value.length,
  (len) => {
    if (len <= INLINE_LIMIT) {
      menuOpen.value = false;
    }
  },
);

onMounted(() => {
  document.addEventListener('click', handleDocumentClick, true);
  window.addEventListener('keydown', handleKeyDown);
});

onUnmounted(() => {
  document.removeEventListener('click', handleDocumentClick, true);
  window.removeEventListener('keydown', handleKeyDown);
});
</script>

<template>
  <div
    v-if="modalEntries.length > 0"
    ref="dockRef"
    class="aigen-modal-status-dock"
    :class="{ 'is-link-mode': linkMode.isActive.value }"
    data-aigen-modal-dock
    role="toolbar"
    aria-label="页面弹窗管理托盘"
  >
    <span class="aigen-modal-status-dock__divider" aria-hidden="true"></span>

    <span class="aigen-modal-status-dock__label">
      {{ linkMode.isActive.value ? '关联弹窗' : '弹窗' }}
    </span>

    <div class="aigen-modal-status-dock__list">
      <button
        v-for="entry in inlineEntries"
        :key="entry.schema.id"
        type="button"
        class="aigen-modal-status-item"
        :class="{
          'is-expanded': isExpanded(entry.schema),
          'is-nested': entry.depth > 0,
          'is-selected': isSelected(entry.schema),
          'is-link-source': getLinkRole(entry.schema) === 'source',
          'is-link-target': getLinkRole(entry.schema) === 'target',
        }"
        :data-aigen-modal-dock-id="entry.schema.id"
        :data-link-role="getLinkRole(entry.schema) || undefined"
        :title="
          linkMode.isActive.value
            ? `点选「${entry.displayName}」作为关联${linkMode.source.value ? '目标' : '源'}`
            : isExpanded(entry.schema)
              ? `点击收起「${entry.displayName}」`
              : `点击展开「${entry.displayName}」`
        "
        @click.stop="handleItemClick(entry)"
        @mouseenter="handleItemMouseEnter(entry.schema)"
        @mouseleave="handleItemMouseLeave"
      >
        <span class="aigen-modal-status-item__dot" aria-hidden="true"></span>
        <span
          v-if="entry.depth > 0"
          class="aigen-modal-status-item__nest"
          title="嵌套子弹窗"
          aria-hidden="true"
        >
          ↳
        </span>
        <span class="aigen-modal-status-item__name">{{ entry.baseLabel }}</span>
        <span v-if="entry.suffix" class="aigen-modal-status-item__suffix">
          {{ entry.suffix }}
        </span>
        <span
          v-if="getLinkRole(entry.schema)"
          class="aigen-modal-status-item__role"
        >
          {{ getLinkRole(entry.schema) === 'source' ? '源' : '目标' }}
        </span>
      </button>

      <button
        v-if="hasOverflow"
        type="button"
        class="aigen-modal-status-more"
        :class="{ 'is-open': menuOpen }"
        data-aigen-modal-dock-overflow
        :aria-expanded="menuOpen"
        title="查看并切换全部页面弹窗"
        @click.stop="menuOpen = !menuOpen"
      >
        <span>+{{ overflowCount }}</span>
        <svg
          class="aigen-modal-status-more__caret"
          viewBox="0 0 12 12"
          width="10"
          height="10"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M3 7.5L6 4.5L9 7.5" />
        </svg>
      </button>
    </div>

    <!-- 多弹窗企业级目录浮层（含嵌套缩进与状态圆点） -->
    <div
      v-if="hasOverflow && menuOpen"
      class="aigen-modal-overflow-popover"
      role="menu"
      aria-label="全部页面弹窗"
      @click.stop
    >
      <div class="aigen-modal-overflow-popover__head">
        <span>页面弹窗 ({{ modalEntries.length }})</span>
        <span class="aigen-modal-overflow-popover__hint">
          {{ linkMode.isActive.value ? '点选关联' : '单支展开' }}
        </span>
      </div>
      <div class="aigen-modal-overflow-popover__list">
        <button
          v-for="entry in modalEntries"
          :key="entry.schema.id"
          type="button"
          role="menuitem"
          class="aigen-modal-overflow-row"
          :class="{
            'is-expanded': isExpanded(entry.schema),
            'is-link-source': getLinkRole(entry.schema) === 'source',
            'is-link-target': getLinkRole(entry.schema) === 'target',
          }"
          :style="{ paddingLeft: `${10 + entry.depth * 14}px` }"
          @click="handleItemClick(entry, true)"
        >
          <span class="aigen-modal-status-item__dot" aria-hidden="true"></span>
          <span
            v-if="entry.depth > 0"
            class="aigen-modal-status-item__nest"
            aria-hidden="true"
          >
            ↳
          </span>
          <span class="aigen-modal-overflow-row__name">
            {{ entry.displayName }}
          </span>
          <span
            v-if="getLinkRole(entry.schema)"
            class="aigen-modal-status-item__role"
          >
            {{ getLinkRole(entry.schema) === 'source' ? '源' : '目标' }}
          </span>
          <span
            v-else-if="isExpanded(entry.schema)"
            class="aigen-modal-overflow-row__state"
          >
            展开
          </span>
        </button>
      </div>
    </div>
  </div>
</template>
