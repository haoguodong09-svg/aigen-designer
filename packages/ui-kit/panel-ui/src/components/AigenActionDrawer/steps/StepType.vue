<script setup lang="ts">
import type { ActionType } from '../helper';

import { computed } from 'vue';

const props = defineProps<{
  type: '' | ActionType;
}>();

const emit = defineEmits<{
  (e: 'update:type', value: '' | ActionType): void;
}>();

interface TypeOption {
  desc: string;
  icon: 'api' | 'component' | 'custom' | 'event' | 'navigate' | 'public';
  label: string;
  value: ActionType;
}

const TYPE_OPTIONS: TypeOption[] = [
  {
    desc: '调用目标组件方法，或设置值、属性与显隐状态',
    icon: 'component',
    label: '操作组件',
    value: 'component',
  },
  {
    desc: '执行当前页面 JS（pageSchema.methods）中定义的函数',
    icon: 'custom',
    label: '自定义函数',
    value: 'custom',
  },
  {
    desc: '调用全局或插件注册的公共工具方法',
    icon: 'public',
    label: '公共函数',
    value: 'public',
  },
  {
    desc: '发起 HTTP 请求，返回值可作为后续动作入参',
    icon: 'api',
    label: '调用接口',
    value: 'api',
  },
  {
    desc: '向页面广播自定义事件，供其他动作或脚本订阅',
    icon: 'event',
    label: '事件广播',
    value: 'event',
  },
  {
    desc: '打开外部链接或跳转至应用内指定路由页面',
    icon: 'navigate',
    label: '页面跳转',
    value: 'navigate',
  },
];

const activeOption = computed(() =>
  TYPE_OPTIONS.find((item) => item.value === props.type),
);

function selectType(value: ActionType) {
  emit('update:type', value);
}
</script>

<template>
  <div class="aigen-step-type">
    <div class="aigen-step-type-grid" role="radiogroup" aria-label="动作类型">
      <button
        v-for="item in TYPE_OPTIONS"
        :key="item.value"
        type="button"
        role="radio"
        :aria-checked="props.type === item.value"
        class="aigen-step-type-pill"
        :class="{ 'is-active': props.type === item.value }"
        @click="selectType(item.value)"
      >
        <svg
          v-if="item.icon === 'component'"
          class="aigen-step-type-icon"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M8 1.75L13.5 4.85V11.15L8 14.25L2.5 11.15V4.85L8 1.75Z"
            stroke="currentColor"
            stroke-width="1.35"
            stroke-linejoin="round"
          />
          <path
            d="M2.5 4.85L8 7.95L13.5 4.85M8 7.95V14.25"
            stroke="currentColor"
            stroke-width="1.35"
            stroke-linejoin="round"
          />
        </svg>

        <svg
          v-else-if="item.icon === 'custom'"
          class="aigen-step-type-icon"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M5.5 4.5L2 8L5.5 11.5M10.5 4.5L14 8L10.5 11.5M9 3L7 13"
            stroke="currentColor"
            stroke-width="1.35"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>

        <svg
          v-else-if="item.icon === 'public'"
          class="aigen-step-type-icon"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="2.25"
            y="2.25"
            width="11.5"
            height="11.5"
            rx="2.5"
            stroke="currentColor"
            stroke-width="1.35"
          />
          <path
            d="M6.25 11.5V6.75C6.25 5.65 7 5 8 5C8.55 5 9 5.2 9.35 5.55M5 8.25H8.5"
            stroke="currentColor"
            stroke-width="1.35"
            stroke-linecap="round"
          />
        </svg>

        <svg
          v-else-if="item.icon === 'api'"
          class="aigen-step-type-icon"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="8"
            cy="8"
            r="5.75"
            stroke="currentColor"
            stroke-width="1.35"
          />
          <path
            d="M2.5 8H13.5M8 2.25C9.55 3.9 10.35 5.85 10.35 8C10.35 10.15 9.55 12.1 8 13.75C6.45 12.1 5.65 10.15 5.65 8C5.65 5.85 6.45 3.9 8 2.25Z"
            stroke="currentColor"
            stroke-width="1.35"
            stroke-linejoin="round"
          />
        </svg>

        <svg
          v-else-if="item.icon === 'event'"
          class="aigen-step-type-icon"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M9 1.75L3.5 8.75H8L7 14.25L12.5 7.25H8L9 1.75Z"
            stroke="currentColor"
            stroke-width="1.35"
            stroke-linejoin="round"
          />
        </svg>

        <svg
          v-else
          class="aigen-step-type-icon"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M9.5 2.5H13.5V6.5M13.25 2.75L7.5 8.5"
            stroke="currentColor"
            stroke-width="1.35"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <path
            d="M12.5 9.25V12.25C12.5 12.94 11.94 13.5 11.25 13.5H3.75C3.06 13.5 2.5 12.94 2.5 12.25V4.75C2.5 4.06 3.06 3.5 3.75 3.5H6.75"
            stroke="currentColor"
            stroke-width="1.35"
            stroke-linecap="round"
          />
        </svg>

        <span class="aigen-step-type-label">{{ item.label }}</span>
      </button>
    </div>

    <div class="aigen-step-type-summary">
      {{ activeOption ? activeOption.desc : '请选择需要执行的动作类型' }}
    </div>
  </div>
</template>

<style scoped>
.aigen-step-type {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.aigen-step-type-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.aigen-step-type-pill {
  height: 34px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--aigen-border, #e2e8f0);
  background: var(--aigen-background, #ffffff);
  color: var(--aigen-text-secondary, #475569);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease,
    color 0.15s ease;
  user-select: none;
}

.aigen-step-type-pill:hover {
  border-color: var(--aigen-primary, #1677ff);
  color: var(--aigen-primary, #1677ff);
}

.aigen-step-type-pill:focus-visible {
  outline: none;
  border-color: var(--aigen-primary, #1677ff);
  box-shadow: 0 0 0 2px var(--aigen-primary-faded, rgba(22, 119, 255, 0.14));
}

.aigen-step-type-pill.is-active {
  border-color: var(--aigen-primary, #1677ff);
  background: var(--aigen-primary-faded, rgba(22, 119, 255, 0.08));
  color: var(--aigen-primary, #1677ff);
}

.aigen-step-type-icon {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}

.aigen-step-type-label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.aigen-step-type-summary {
  font-size: 11px;
  line-height: 16px;
  color: var(--aigen-text-helper, #64748b);
  padding-left: 2px;
}
</style>
