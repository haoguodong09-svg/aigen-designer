<script lang="ts" setup>
import type { HarnessPlanStep } from '@aigen-designer/types';

import { computed, ref } from 'vue';

import AiIcon from './components/AiIcon.vue';

const props = withDefaults(
  defineProps<{
    isBusy?: boolean;
    steps: HarnessPlanStep[];
  }>(),
  {
    isBusy: false,
  },
);

const collapsed = ref(false);

const completedCount = computed(
  () => props.steps.filter((s) => s.status === 'completed').length,
);

const progressPercent = computed(() =>
  props.steps.length === 0
    ? 0
    : Math.round((completedCount.value / props.steps.length) * 100),
);
</script>

<template>
  <div v-if="steps.length > 0" class="ai-plan">
    <button
      type="button"
      class="ai-plan__head"
      :aria-expanded="!collapsed"
      @click="collapsed = !collapsed"
    >
      <AiIcon name="layers" :size="13" class="ai-plan__icon" />
      <span class="ai-plan__title">任务进度</span>
      <span class="ai-plan__count">
        {{ completedCount }}/{{ steps.length }}
      </span>
      <span class="ai-plan__track" aria-hidden="true">
        <span
          class="ai-plan__fill"
          :style="{ width: `${progressPercent}%` }"
        ></span>
      </span>
      <AiIcon
        :name="collapsed ? 'chevron-right' : 'chevron-down'"
        :size="13"
        class="ai-plan__caret"
      />
    </button>

    <ul v-show="!collapsed" class="ai-plan__list">
      <li
        v-for="step in steps"
        :key="step.id"
        class="ai-plan__item"
        :class="`is-${step.status}`"
      >
        <AiIcon
          v-if="step.status === 'completed'"
          name="circle-check"
          :size="13"
        />
        <AiIcon
          v-else-if="step.status === 'in_progress' && isBusy"
          name="loader-circle"
          :size="13"
          spin
        />
        <AiIcon
          v-else-if="step.status === 'in_progress' && !isBusy"
          name="info"
          :size="13"
        />
        <AiIcon
          v-else-if="step.status === 'blocked'"
          name="triangle-alert"
          :size="13"
        />
        <span v-else class="ai-plan__dot" aria-hidden="true"></span>
        <span class="ai-plan__text">
          {{ step.title }}
          <em v-if="step.note" class="ai-plan__note">（{{ step.note }}）</em>
        </span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.ai-plan {
  border-bottom: 1px solid var(--ai-border);
  background: var(--ai-surface-chrome);
}

.ai-plan__head {
  width: 100%;
  height: 34px;
  padding: 0 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  border: 0;
  background: transparent;
  color: var(--ai-text);
  font-size: 12px;
  cursor: pointer;
}

.ai-plan__head:hover {
  background: var(--ai-surface-hover);
}

.ai-plan__icon,
.ai-plan__caret {
  color: var(--ai-text-muted);
}

.ai-plan__title {
  font-weight: 500;
}

.ai-plan__count {
  font-size: 11px;
  color: var(--ai-text-muted);
  font-variant-numeric: tabular-nums;
}

.ai-plan__track {
  flex: 1;
  height: 4px;
  border-radius: 999px;
  background: var(--ai-border);
  overflow: hidden;
}

.ai-plan__fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--ai-primary);
  transition: width 0.2s var(--ai-ease);
}

.ai-plan__list {
  list-style: none;
  margin: 0;
  padding: 2px 12px 9px 14px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.ai-plan__item {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--ai-text-muted);
}

.ai-plan__item.is-completed {
  color: var(--ai-success);
}

.ai-plan__item.is-in_progress {
  color: var(--ai-primary);
  font-weight: 500;
}

.ai-plan__item.is-blocked {
  color: var(--ai-danger);
}

.ai-plan__dot {
  width: 11px;
  height: 11px;
  margin: 1px;
  border-radius: 50%;
  border: 1.5px solid var(--ai-border-strong);
  flex-shrink: 0;
}

.ai-plan__text {
  color: var(--ai-text-secondary);
}

.ai-plan__item.is-completed .ai-plan__text {
  color: var(--ai-text-muted);
}

.ai-plan__item.is-in_progress .ai-plan__text {
  color: var(--ai-text);
}

.ai-plan__note {
  font-style: normal;
  font-size: 11px;
  color: var(--ai-text-muted);
}
</style>
