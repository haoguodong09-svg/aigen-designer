<script lang="ts" setup>
import type { AiContextRefKind } from '@aigen-designer/types';

import type { ComposerMenuOption, MentionCategoryTab } from './composerSources';

import { nextTick, ref, watch } from 'vue';

import AiIcon from '../components/AiIcon.vue';

defineOptions({ name: 'AiComposerMenu' });

const props = withDefaults(
  defineProps<{
    activeCategory?: 'all' | AiContextRefKind;
    activeIndex: number;
    categoryTabs?: MentionCategoryTab[];
    emptyText?: string;
    footerHint?: string;
    items: ComposerMenuOption[];
    menuLabel: string;
    open: boolean;
    submenuTitle?: string;
  }>(),
  {
    activeCategory: 'all',
    categoryTabs: undefined,
    emptyText: '没有匹配项',
    footerHint: undefined,
    submenuTitle: undefined,
  },
);

const emit = defineEmits<{
  (e: 'backSubmenu'): void;
  (e: 'hoverIndex', idx: number): void;
  (e: 'select', item: ComposerMenuOption): void;
  (e: 'selectCategory', cat: 'all' | AiContextRefKind): void;
}>();

const listRef = ref<HTMLDivElement | null>(null);

watch(
  () => [props.activeIndex, props.open, props.items.length],
  () => {
    if (!props.open) return;
    void nextTick(() => {
      const container = listRef.value;
      if (!container) return;
      const rows = container.querySelectorAll<HTMLElement>('[role="option"]');
      rows[props.activeIndex]?.scrollIntoView({ block: 'nearest' });
    });
  },
);
</script>

<template>
  <Transition name="ai-cmenu-pop">
    <div
      v-if="open"
      class="ai-cmenu"
      role="listbox"
      :aria-label="menuLabel"
      @mousedown.prevent
    >
      <!-- 二级子菜单返回头 -->
      <div v-if="submenuTitle" class="ai-cmenu__head">
        <button
          type="button"
          class="ai-cmenu__back"
          aria-label="返回上一级"
          @click="emit('backSubmenu')"
        >
          <AiIcon name="chevron-left" :size="14" />
        </button>
        <span class="ai-cmenu__head-title">{{ submenuTitle }}</span>
      </div>

      <!-- @ 分类筛选胶囊栏 -->
      <div
        v-else-if="categoryTabs && categoryTabs.length > 0"
        class="ai-cmenu__tabs"
      >
        <button
          v-for="tab in categoryTabs"
          :key="tab.id"
          type="button"
          class="ai-cmenu__tab"
          :class="{ 'is-active': activeCategory === tab.id }"
          @click="emit('selectCategory', tab.id)"
        >
          {{ tab.label }}
        </button>
      </div>

      <!-- 可滚动候选列表（带顶部/底部柔和渐隐） -->
      <div ref="listRef" class="ai-cmenu__list">
        <div v-if="items.length === 0" class="ai-cmenu__empty">
          {{ emptyText }}
        </div>

        <button
          v-for="(item, idx) in items"
          :key="item.id"
          type="button"
          role="option"
          class="ai-cmenu__row"
          :class="{ 'is-active': idx === activeIndex }"
          :aria-selected="idx === activeIndex"
          @mouseenter="emit('hoverIndex', idx)"
          @click="emit('select', item)"
        >
          <span
            class="ai-cmenu__icon"
            :class="`is-${item.iconTone ?? 'neutral'}`"
          >
            <AiIcon :name="item.icon" :size="15" />
          </span>

          <span class="ai-cmenu__content">
            <span class="ai-cmenu__title">{{ item.title }}</span>
            <span v-if="item.description" class="ai-cmenu__desc">
              {{ item.description }}
            </span>
          </span>

          <span v-if="item.badge" class="ai-cmenu__badge">
            {{ item.badge }}
          </span>
          <kbd v-else-if="item.shortcut" class="ai-cmenu__kbd">
            {{ item.shortcut }}
          </kbd>
          <AiIcon
            v-if="item.checked"
            name="check"
            :size="14"
            class="ai-cmenu__check"
          />
          <AiIcon
            v-else-if="item.submenu"
            name="chevron-right"
            :size="14"
            class="ai-cmenu__chevron"
          />
        </button>
      </div>

      <!-- 底部固定提示栏（复刻 ChatGPT @ 菜单底部搜索提示） -->
      <div v-if="footerHint" class="ai-cmenu__footer">
        {{ footerHint }}
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.ai-cmenu {
  position: absolute;
  left: 6px;
  right: 6px;
  bottom: calc(100% + 8px);
  z-index: 40;
  display: flex;
  flex-direction: column;
  max-height: min(320px, 52vh);
  border-radius: var(--ai-radius-menu);
  background: var(--ai-surface-popover);
  box-shadow: var(--ai-shadow-menu);
  overflow: hidden;
  transform-origin: bottom center;
}

.ai-cmenu__head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px 6px;
  border-bottom: 1px solid var(--ai-border);
  flex-shrink: 0;
}

.ai-cmenu__back {
  width: 24px;
  height: 24px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ai-text-secondary);
  cursor: pointer;
}

.ai-cmenu__back:hover {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}

.ai-cmenu__head-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--ai-text);
}

.ai-cmenu__tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 7px 8px 4px;
  overflow-x: auto;
  flex-shrink: 0;
  scrollbar-width: none;
}

.ai-cmenu__tabs::-webkit-scrollbar {
  display: none;
}

.ai-cmenu__tab {
  height: 22px;
  padding: 0 8px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ai-text-muted);
  font-family: var(--ai-font-sans);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 0.12s var(--ai-ease),
    color 0.12s var(--ai-ease);
}

.ai-cmenu__tab:hover {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}

.ai-cmenu__tab.is-active {
  background: var(--ai-primary-soft);
  color: var(--ai-primary);
}

.ai-cmenu__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  -webkit-mask-image: linear-gradient(
    to bottom,
    transparent 0,
    #000 8px,
    #000 calc(100% - 10px),
    transparent 100%
  );
  mask-image: linear-gradient(
    to bottom,
    transparent 0,
    #000 8px,
    #000 calc(100% - 10px),
    transparent 100%
  );
}

.ai-cmenu__row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 7px 9px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--ai-text);
  font-family: var(--ai-font-sans);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.1s var(--ai-ease);
}

.ai-cmenu__row.is-active {
  background: var(--ai-surface-hover);
}

.ai-cmenu__icon {
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  color: var(--ai-text-secondary);
}

.ai-cmenu__icon.is-blue {
  color: var(--ai-primary);
  background: var(--ai-primary-soft);
}

.ai-cmenu__icon.is-emerald {
  color: var(--ai-success);
  background: var(--ai-success-soft);
}

.ai-cmenu__icon.is-amber {
  color: var(--ai-warning);
  background: var(--ai-warning-soft);
}

.ai-cmenu__icon.is-rose {
  color: var(--ai-danger);
  background: var(--ai-danger-soft);
}

.ai-cmenu__icon.is-violet {
  color: oklch(0.55 0.18 295);
  background: color-mix(in oklch, oklch(0.55 0.18 295) 11%, transparent);
}

.ai-cmenu__content {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 7px;
}

.ai-cmenu__title {
  flex-shrink: 0;
  max-width: 58%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--ai-text);
}

.ai-cmenu__desc {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 400;
  line-height: 1.35;
  color: var(--ai-text-muted);
}

.ai-cmenu__badge {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ai-surface-subtle);
  color: var(--ai-text-muted);
  font-size: 10px;
  font-weight: 500;
  line-height: 15px;
}

.ai-cmenu__kbd {
  flex-shrink: 0;
  padding: 1px 5px;
  border-radius: 5px;
  border: 1px solid var(--ai-border);
  background: var(--ai-surface-chrome);
  color: var(--ai-text-muted);
  font-family: var(--ai-font-mono);
  font-size: 10px;
  line-height: 14px;
}

.ai-cmenu__check {
  flex-shrink: 0;
  color: var(--ai-primary);
}

.ai-cmenu__chevron {
  flex-shrink: 0;
  color: var(--ai-text-muted);
}

.ai-cmenu__empty {
  padding: 18px 10px;
  text-align: center;
  font-size: 12px;
  color: var(--ai-text-muted);
}

.ai-cmenu__footer {
  flex-shrink: 0;
  padding: 6px 12px;
  border-top: 1px solid var(--ai-border);
  background: var(--ai-surface-chrome);
  font-size: 11px;
  color: var(--ai-text-muted);
}

.ai-cmenu-pop-enter-active {
  transition:
    opacity 0.15s var(--ai-ease),
    transform 0.16s var(--ai-ease);
}

.ai-cmenu-pop-leave-active {
  transition:
    opacity 0.1s var(--ai-ease),
    transform 0.1s var(--ai-ease);
}

.ai-cmenu-pop-enter-from,
.ai-cmenu-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.985);
}
</style>
