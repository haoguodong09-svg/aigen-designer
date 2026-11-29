<script lang="ts" setup>
import type {
  ComponentSchema,
  JSExpressionBinding,
  ReactiveRule,
} from '@aigen-designer/types';

import { computed, ref } from 'vue';

import { useDesignerContext, usePageManager } from '@aigen-designer/hooks';
import {
  deepClone,
  findSchemas,
  getRuleSummary,
  isJSExpressionBinding,
} from '@aigen-designer/utils';

import VariableBindModal from '../../attribute/modules/VariableBindModal.vue';
import { getSchemaLabel } from '../../link/modules/linkHelper';
import RuleConfigDrawer from '../../link/modules/RuleConfigDrawer.vue';
import { doesRuleMatchNode } from '../eventHelpers';

const props = defineProps<{
  selectedNode: ComponentSchema;
}>();

const designer = useDesignerContext();
const pageManager = usePageManager();
const pageSchema = designer.pageSchema;
const revoke = designer.revoke;

const scopeMode = ref<'all' | 'current'>('current');
const bindModalOpen = ref(false);
const drawerOpen = ref(false);
const editingRule = ref<null | ReactiveRule>(null);

const isRootNode = computed(() => props.selectedNode.type === 'page');

// ---- 1. 当前节点独立显示条件（复刻 TinyEngine 高级配置「是否渲染」） ----
const rawShowExpr = computed(() =>
  isJSExpressionBinding(props.selectedNode.show)
    ? props.selectedNode.show
    : null,
);

const rawHiddenExpr = computed(() =>
  isJSExpressionBinding(props.selectedNode.props?.hidden)
    ? props.selectedNode.props.hidden
    : null,
);

const isVisibilityBound = computed(() =>
  Boolean(rawShowExpr.value || rawHiddenExpr.value),
);

const boundVisibilityText = computed(() => {
  if (rawShowExpr.value) return rawShowExpr.value.value;
  if (rawHiddenExpr.value) return `!(${rawHiddenExpr.value.value})`;
  return '';
});

const isVisibleSwitch = computed(() => {
  if (props.selectedNode.show === false) return false;
  if (props.selectedNode.props?.hidden === true) return false;
  return true;
});

function handleToggleVisibility(event: Event) {
  const checked = (event.target as HTMLInputElement).checked;
  props.selectedNode.props ||= {};
  if (checked) {
    delete props.selectedNode.props.hidden;
    if (props.selectedNode.show === false) {
      delete props.selectedNode.show;
    }
  } else {
    props.selectedNode.props.hidden = true;
    delete props.selectedNode.show;
  }
  revoke.push('属性编辑', true);
}

function handleConfirmVisibilityBinding(binding: JSExpressionBinding) {
  props.selectedNode.show = binding;
  if (props.selectedNode.props?.hidden !== undefined) {
    delete props.selectedNode.props.hidden;
  }
  revoke.push('属性编辑', true);
}

function handleRemoveVisibilityBinding() {
  delete props.selectedNode.show;
  if (isJSExpressionBinding(props.selectedNode.props?.hidden)) {
    delete props.selectedNode.props.hidden;
  }
  revoke.push('属性编辑', true);
}

// ---- 2. 联动规则列表（Scope-Aware） ----
const allSchemas = computed(
  () =>
    findSchemas(pageSchema.schemas, (item) =>
      Boolean(item.id),
    ) as ComponentSchema[],
);

const inputSchemas = computed(
  () =>
    findSchemas(
      pageSchema.schemas,
      (item) => Boolean(item.input) && Boolean(item.field),
    ) as ComponentSchema[],
);

const allRules = computed<ReactiveRule[]>(() => pageSchema.reactiveRules ?? []);

const displayedRules = computed(() => {
  if (isRootNode.value || scopeMode.value === 'all') {
    return allRules.value;
  }
  return allRules.value.filter((rule) =>
    doesRuleMatchNode(rule, props.selectedNode),
  );
});

function getFieldLabel(field: string): string {
  const schema = inputSchemas.value.find((item) => item.field === field);
  return schema ? getSchemaLabel(schema) : field;
}

function getTargetLabel(targetId: string): string {
  const schema = allSchemas.value.find((item) => item.id === targetId);
  return schema ? getSchemaLabel(schema) : `${targetId}（已删除）`;
}

function isTargetMissing(rule: ReactiveRule): boolean {
  return !allSchemas.value.some((item) => item.id === rule.targetField);
}

function commitRules(nextRules: ReactiveRule[], message: string) {
  const before = deepClone(pageSchema.reactiveRules ?? []);
  const after = deepClone(nextRules);
  pageSchema.reactiveRules = after;
  pageManager.reactiveEngine?.evaluateAllRules?.();
  revoke.push({
    redo: () => {
      pageSchema.reactiveRules = deepClone(after);
      pageManager.reactiveEngine?.evaluateAllRules?.();
    },
    type: message,
    undo: () => {
      pageSchema.reactiveRules = deepClone(before);
      pageManager.reactiveEngine?.evaluateAllRules?.();
    },
  });
}

function openCreateRule() {
  editingRule.value = null;
  drawerOpen.value = true;
}

function openEditRule(rule: ReactiveRule) {
  editingRule.value = deepClone(rule);
  drawerOpen.value = true;
}

function handleSaveRule(rule: ReactiveRule, isEdit: boolean) {
  const rules = [...(pageSchema.reactiveRules ?? [])];
  const idx = rules.findIndex((item) => item.id === rule.id);
  if (idx === -1) {
    rules.push(rule);
  } else {
    rules.splice(idx, 1, rule);
  }
  commitRules(rules, isEdit ? '编辑联动规则' : '新增联动规则');
}

function handleToggleRule(rule: ReactiveRule, event: Event) {
  const enabled = (event.target as HTMLInputElement).checked;
  commitRules(
    (pageSchema.reactiveRules ?? []).map((item) =>
      item.id === rule.id ? { ...item, enabled } : item,
    ),
    '启停用联动规则',
  );
}

function handleDeleteRule(rule: ReactiveRule) {
  commitRules(
    (pageSchema.reactiveRules ?? []).filter((item) => item.id !== rule.id),
    '删除联动规则',
  );
}
</script>

<template>
  <div class="aigen-behavior-vis-section">
    <!-- 1. 组件独立显示条件（复刻 TinyEngine 高级配置 -> 是否渲染） -->
    <div v-if="!isRootNode" class="aigen-attr-item">
      <div class="aigen-attr-label" title="控制当前组件是否在页面渲染显示">
        是否显示
      </div>
      <div class="aigen-attr-input">
        <div
          v-if="isVisibilityBound"
          class="aigen-attr-bound-pill"
          @click="bindModalOpen = true"
        >
          <span class="aigen-attr-bound-text" :title="boundVisibilityText">
            已绑定：{{ boundVisibilityText }}
          </span>
          <button
            type="button"
            class="aigen-attr-bound-clear-btn"
            title="移除绑定"
            aria-label="移除显示条件绑定"
            @click.stop="handleRemoveVisibilityBinding"
          >
            ×
          </button>
        </div>
        <div v-else class="aigen-vis-switch-wrap">
          <label
            class="aigen-tiny-switch"
            :class="{ 'is-checked': isVisibleSwitch }"
            title="切换组件显示 / 隐藏"
          >
            <input
              type="checkbox"
              class="aigen-tiny-switch__input"
              :checked="isVisibleSwitch"
              @change="handleToggleVisibility"
            />
            <span class="aigen-tiny-switch__track"></span>
          </label>
          <span class="aigen-vis-state-text">
            {{ isVisibleSwitch ? '显示' : '隐藏' }}
          </span>
        </div>
        <button
          type="button"
          class="aigen-attr-bind-btn"
          :class="{ 'is-bound': isVisibilityBound }"
          title="绑定变量 / JS 表达式控制显隐"
          aria-label="绑定显示条件表达式"
          @click="bindModalOpen = true"
        >
          &gt;_
        </button>
      </div>
    </div>

    <!-- 2. 联动规则索引区 -->
    <div class="aigen-vis-rules">
      <div class="aigen-vis-rules__toolbar">
        <div v-if="!isRootNode" class="aigen-vis-rules__scope">
          <button
            type="button"
            class="aigen-vis-scope-btn"
            :class="{ 'is-active': scopeMode === 'current' }"
            @click="scopeMode = 'current'"
          >
            当前相关
          </button>
          <button
            type="button"
            class="aigen-vis-scope-btn"
            :class="{ 'is-active': scopeMode === 'all' }"
            @click="scopeMode = 'all'"
          >
            全部 ({{ allRules.length }})
          </button>
        </div>
        <span v-else class="aigen-vis-rules__title">全部页面规则</span>
        <button
          type="button"
          class="aigen-vis-add-rule-btn"
          @click="openCreateRule"
        >
          + 新建规则
        </button>
      </div>

      <div v-if="displayedRules.length" class="aigen-vis-rules__list">
        <div
          v-for="rule in displayedRules"
          :key="rule.id"
          class="aigen-vis-rule-row"
          :class="{ 'is-disabled': rule.enabled === false }"
        >
          <div class="aigen-vis-rule-row__main" @click="openEditRule(rule)">
            <label
              class="aigen-tiny-switch is-small"
              :class="{ 'is-checked': rule.enabled !== false }"
              title="启停用规则"
              @click.stop
            >
              <input
                type="checkbox"
                class="aigen-tiny-switch__input"
                :checked="rule.enabled !== false"
                @change="handleToggleRule(rule, $event)"
              />
              <span class="aigen-tiny-switch__track"></span>
            </label>
            <span
              class="aigen-vis-rule-row__summary"
              :title="getRuleSummary(rule, getFieldLabel, getTargetLabel)"
            >
              {{ getRuleSummary(rule, getFieldLabel, getTargetLabel) }}
            </span>
          </div>
          <div class="aigen-vis-rule-row__ops">
            <span
              v-if="isTargetMissing(rule)"
              class="aigen-vis-rule-row__warn"
              title="目标元素已删除"
            >
              断链
            </span>
            <button
              type="button"
              class="aigen-behavior-icon-btn"
              title="编辑规则"
              aria-label="编辑规则"
              @click="openEditRule(rule)"
            >
              <svg
                viewBox="0 0 24 24"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
            </button>
            <button
              type="button"
              class="aigen-behavior-icon-btn is-danger"
              title="删除规则"
              aria-label="删除规则"
              @click="handleDeleteRule(rule)"
            >
              <svg
                viewBox="0 0 24 24"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M3 6h18" />
                <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      <div v-else class="aigen-behavior-quiet-empty">
        {{
          scopeMode === 'current' && allRules.length > 0 && !isRootNode
            ? '当前元素暂无关联规则，可切换「全部」'
            : '暂无联动规则，点击「+ 新建规则」添加'
        }}
      </div>
    </div>

    <VariableBindModal
      v-model:open="bindModalOpen"
      :model-value="rawShowExpr"
      field-label="是否显示"
      field-name="show"
      @confirm="handleConfirmVisibilityBinding"
      @remove="handleRemoveVisibilityBinding"
    />

    <RuleConfigDrawer
      v-model:open="drawerOpen"
      :rule="editingRule"
      @save="handleSaveRule"
    />
  </div>
</template>

<style lang="less" scoped>
.aigen-behavior-vis-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.aigen-vis-switch-wrap {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
}

.aigen-vis-state-text {
  font-size: 12px;
  color: var(--aigen-text-secondary);
}

.aigen-attr-bound-clear-btn {
  border: 0;
  background: transparent;
  color: inherit;
  font-size: 14px;
  line-height: 1;
  padding: 0 2px;
  cursor: pointer;
  opacity: 0.75;

  &:hover {
    opacity: 1;
  }
}

.aigen-vis-rules {
  padding: 0 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.aigen-vis-rules__toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.aigen-vis-rules__title {
  font-size: 12px;
  color: var(--aigen-text-secondary);
}

.aigen-vis-rules__scope {
  display: inline-flex;
  padding: 2px;
  border-radius: 4px;
  background: var(--aigen-secondary, rgba(0, 0, 0, 0.04));
}

.aigen-vis-scope-btn {
  height: 20px;
  padding: 0 8px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--aigen-text-secondary);
  font-size: 11px;
  cursor: pointer;
  transition: all 0.15s ease;

  &.is-active {
    background: var(--aigen-background, #fff);
    color: var(--aigen-text-main);
    font-weight: 500;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
  }
}

.aigen-vis-add-rule-btn {
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-main);
  font-size: 11px;
  cursor: pointer;
  transition: all 0.15s ease;

  &:hover {
    border-color: var(--aigen-primary);
    color: var(--aigen-primary);
    background: var(--aigen-primary-faded);
  }
}

.aigen-vis-rules__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.aigen-vis-rule-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 7px 8px;
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  background: var(--aigen-background, #fff);
  transition: border-color 0.15s ease;

  &:hover {
    border-color: var(--aigen-primary);
  }

  &.is-disabled {
    opacity: 0.55;
  }
}

.aigen-vis-rule-row__main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
}

.aigen-vis-rule-row__summary {
  flex: 1;
  min-width: 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 12px;
  line-height: 1.45;
  color: var(--aigen-text-main);
  word-break: break-word;
}

.aigen-vis-rule-row__ops {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.aigen-vis-rule-row__warn {
  font-size: 10px;
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(239, 68, 68, 0.1);
  color: var(--aigen-destructive, #ef4444);
}
</style>
