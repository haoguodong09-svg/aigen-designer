<script lang="ts" setup>
import type { EventBusAction } from '../../link/modules/linkHelper';

import { computed } from 'vue';

import { useDesignerContext } from '@aigen-designer/hooks';

import { scanEventBusActions } from '../../link/modules/linkHelper';

const emit = defineEmits<{
  (e: 'openScript'): void;
}>();

const designer = useDesignerContext();

interface EventBusGroup {
  emits: EventBusAction[];
  eventName: string;
  listens: EventBusAction[];
}

const busGroups = computed<EventBusGroup[]>(() => {
  const groups = new Map<string, EventBusGroup>();
  scanEventBusActions(designer.pageSchema).forEach((item) => {
    const group = groups.get(item.eventName) ?? {
      emits: [],
      eventName: item.eventName,
      listens: [],
    };
    if (item.kind === 'emit') {
      group.emits.push(item);
    } else {
      group.listens.push(item);
    }
    groups.set(item.eventName, group);
  });
  return [...groups.values()];
});

const hasCustomScript = computed(() =>
  Boolean(designer.pageSchema.script && designer.pageSchema.script.trim()),
);
</script>

<template>
  <div class="aigen-adv-comm">
    <div class="aigen-adv-comm__row">
      <span class="aigen-adv-comm__label">页面全局脚本</span>
      <button
        type="button"
        class="aigen-adv-comm__btn"
        @click="emit('openScript')"
      >
        {{ hasCustomScript ? '查看 / 编辑脚本' : '编写脚本' }}
      </button>
    </div>

    <div class="aigen-adv-comm__block">
      <div class="aigen-adv-comm__subhead">
        <span>事件总线通信 ({{ busGroups.length }})</span>
      </div>
      <div v-if="busGroups.length" class="aigen-adv-comm__groups">
        <div
          v-for="group in busGroups"
          :key="group.eventName"
          class="aigen-adv-comm__group"
        >
          <code class="aigen-adv-comm__event">{{ group.eventName }}</code>
          <div
            v-for="item in group.emits"
            :key="`emit-${item.ownerId}-${item.boundEvent}`"
            class="aigen-adv-comm__item"
          >
            <span class="aigen-adv-comm__badge is-emit">广播</span>
            <span class="aigen-adv-comm__text" :title="item.ownerId">
              {{ item.ownerLabel }} ({{ item.boundEvent }})
            </span>
          </div>
          <div
            v-for="item in group.listens"
            :key="`listen-${item.ownerId}-${item.boundEvent}`"
            class="aigen-adv-comm__item"
          >
            <span class="aigen-adv-comm__badge is-listen">监听</span>
            <span class="aigen-adv-comm__text" :title="item.ownerId">
              {{ item.ownerLabel }} ({{ item.boundEvent }})
            </span>
          </div>
        </div>
      </div>
      <div v-else class="aigen-behavior-quiet-empty">
        暂无页面内广播（emitEvent）/ 监听（onEvent）动作。
      </div>
    </div>
  </div>
</template>

<style lang="less" scoped>
.aigen-adv-comm {
  padding: 0 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.aigen-adv-comm__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.aigen-adv-comm__label {
  font-size: 12px;
  color: var(--aigen-text-secondary);
}

.aigen-adv-comm__btn {
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-main);
  font-size: 11px;
  cursor: pointer;

  &:hover {
    border-color: var(--aigen-primary);
    color: var(--aigen-primary);
    background: var(--aigen-primary-faded);
  }
}

.aigen-adv-comm__block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.aigen-adv-comm__subhead {
  font-size: 11px;
  color: var(--aigen-text-helper);
}

.aigen-adv-comm__groups {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.aigen-adv-comm__group {
  padding: 6px 8px;
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.aigen-adv-comm__event {
  font-family: 'SFMono-Regular', Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
  color: var(--aigen-primary);
}

.aigen-adv-comm__item {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
}

.aigen-adv-comm__badge {
  flex-shrink: 0;
  padding: 0 4px;
  border-radius: 3px;
  font-size: 10px;

  &.is-emit {
    background: var(--aigen-primary-faded);
    color: var(--aigen-primary);
  }

  &.is-listen {
    background: var(--aigen-secondary, rgba(0, 0, 0, 0.05));
    color: var(--aigen-text-secondary);
  }
}

.aigen-adv-comm__text {
  flex: 1;
  min-width: 0;
  color: var(--aigen-text-main);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
