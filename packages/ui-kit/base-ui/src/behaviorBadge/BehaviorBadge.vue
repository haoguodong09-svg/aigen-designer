<script lang="ts" setup>
import type { DesignerContext, LinkMode } from '@aigen-designer/hooks';
import type { PageManager } from '@aigen-designer/manager';
import type {
  ActionsModel,
  ComponentSchema,
  PageSchema,
} from '@aigen-designer/types';

import { computed, inject, ref } from 'vue';

import {
  DESIGNER_CONTEXT_KEY,
  LINK_MODE_KEY,
  PAGE_MANAGER_KEY,
} from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';
import {
  findRelatedReactiveRules,
  findSchemaById,
  findSchemas,
  getRuleSummary,
  normalizeAction,
} from '@aigen-designer/utils';

import { AigenIcon } from '../icon';
import { AigenTooltip } from '../tooltip';

export type BehaviorBadgePlacement = 'bottom' | 'right' | 'top';
export type BehaviorBadgeVariant = 'outline' | 'overlay' | 'toolbar';

defineOptions({
  name: 'AigenBehaviorBadge',
});

const props = withDefaults(
  defineProps<{
    placement?: BehaviorBadgePlacement;
    schema: ComponentSchema;
    variant?: BehaviorBadgeVariant;
  }>(),
  {
    placement: 'top',
    variant: 'overlay',
  },
);

const designer = inject<DesignerContext | null>(DESIGNER_CONTEXT_KEY, null);
const pageManager = inject<null | PageManager>(PAGE_MANAGER_KEY, null);
const linkMode = inject<LinkMode | null>(LINK_MODE_KEY, null);

const currentPageSchema = computed<PageSchema>(
  () =>
    designer?.pageSchema ??
    pageManager?.pageSchema ?? {
      schemas: [],
    },
);

/** 当前元素命令式事件动作统计（遍历 schema.on 各事件数组） */
const actionStats = computed(() => {
  const actions: ActionsModel[] = [];
  const on = props.schema?.on;
  if (on) {
    for (const eventName of Object.keys(on)) {
      const list = on[eventName];
      if (!Array.isArray(list)) continue;
      for (const raw of list) {
        const action = normalizeAction(raw);
        if (action) {
          actions.push(action);
        }
      }
    }
  }
  return {
    actions,
    disabled: actions.filter((item) => item.enabled === false).length,
    total: actions.length,
  };
});

/** 当前元素相关的响应式联动规则（作为目标或作为条件源） */
const relatedRules = computed(() => {
  if (!props.schema) {
    return { asSource: [], asTarget: [], total: 0 };
  }
  return findRelatedReactiveRules(currentPageSchema.value, props.schema);
});

const hasBehaviors = computed(
  () => actionStats.value.total > 0 || relatedRules.value.total > 0,
);

/**
 * 可见性规则：
 * - overlay：关联模式期间让位，且仅在设计模式下展示；
 * - toolbar / outline：只要存在事件动作或联动规则即展示。
 */
const isVisible = computed(() => {
  if (!hasBehaviors.value) return false;
  if (props.variant === 'overlay') {
    const isLinkActive = Boolean(linkMode?.isActive?.value);
    const isDesignMode = Boolean(pageManager?.isDesignMode?.value);
    return !isLinkActive && isDesignMode;
  }
  return true;
});

/** 全部动作停用判定 */
const allDisabled = computed(
  () =>
    actionStats.value.total > 0 &&
    actionStats.value.disabled === actionStats.value.total &&
    relatedRules.value.total === 0,
);

const MODAL_ACTION_BRIEF: Record<string, string> = {
  close: '关闭',
  open: '打开',
  setConfirmLoading: '加载态',
  setTitle: '改标题',
  toggle: '切换显隐',
};

/** 轻量动作人话摘要 */
function getActionBrief(action: ActionsModel): string {
  if (action.type === 'component' && action.componentId) {
    const target = findSchemaById(
      currentPageSchema.value.schemas,
      action.componentId,
    );
    const label = target?.label ?? action.componentId;
    if (
      target &&
      ['dialog', 'drawer', 'modal'].includes(target.type) &&
      action.methodName &&
      MODAL_ACTION_BRIEF[action.methodName]
    ) {
      return `${MODAL_ACTION_BRIEF[action.methodName]}「${label}」`;
    }
    return `${action.methodName}(${label})`;
  }
  return action.methodName || '未知动作';
}

function resolveLabel(fieldOrId: string): string {
  const schema = findSchemaById(currentPageSchema.value.schemas, fieldOrId);
  if (schema) return (schema.label as string) || schema.id || fieldOrId;
  const matchResult = findSchemas(
    currentPageSchema.value.schemas,
    (s) => s.field === fieldOrId,
    true,
  );
  if (
    matchResult &&
    typeof matchResult === 'object' &&
    !Array.isArray(matchResult)
  ) {
    const matchField = matchResult as ComponentSchema;
    return (
      (matchField.label as string) || (matchField.field as string) || fieldOrId
    );
  }
  return fieldOrId;
}

/** tooltip 内容：动作摘要 + 规则摘要 + 统计脚注 */
const tooltipContent = computed(() => {
  const { actions, disabled, total: actionTotal } = actionStats.value;
  const { asSource, asTarget, total: ruleTotal } = relatedRules.value;

  const items: { icon: string; text: string; type: 'action' | 'rule' }[] = [];

  // 前 2 条命令式动作
  actions.slice(0, 2).forEach((action) => {
    const brief = getActionBrief(action);
    items.push({
      icon: 'icon--behavior--thunderbolt',
      text: action.enabled === false ? `${brief}（停用）` : brief,
      type: 'action',
    });
  });

  // 联动规则人话
  asTarget.slice(0, 2).forEach((rule) => {
    items.push({
      icon: 'icon--aigen--link-rounded',
      text: getRuleSummary(rule, resolveLabel, resolveLabel),
      type: 'rule',
    });
  });
  asSource.slice(0, 2).forEach((rule) => {
    if (!asTarget.some((r) => r.id === rule.id)) {
      items.push({
        icon: 'icon--aigen--link-rounded',
        text: getRuleSummary(rule, resolveLabel, resolveLabel),
        type: 'rule',
      });
    }
  });

  const footers: string[] = [];
  if (actionTotal > 0) {
    footers.push(`${actionTotal} 个动作${disabled ? `(${disabled}停用)` : ''}`);
  }
  if (ruleTotal > 0) {
    footers.push(`${ruleTotal} 条联动规则`);
  }

  return {
    footer: footers.join('，') || '暂无详细信息',
    items: items.slice(0, 4),
  };
});

const tooltipRef = ref<null | { hide?: () => void }>(null);

/** 点击角标或提示内操作：阻止冒泡、关闭提示、选中该元素并切到右侧「行为」面板 */
function handleBadgeClick(event: MouseEvent) {
  event.stopPropagation();
  tooltipRef.value?.hide?.();
  designer?.setSelectedNode?.(props.schema);
  pluginManager.panel.setActiveRightSidebar?.('event_view');
}
</script>

<template>
  <div
    v-if="isVisible"
    class="aigen-event-badge"
    :class="`aigen-event-badge--${props.variant}`"
    @click="handleBadgeClick"
  >
    <AigenTooltip
      ref="tooltipRef"
      interactive
      :placement="props.placement"
      :mouse-enter-delay="200"
      overlay-class-name="aigen-event-badge-tooltip"
      :overlay-style="{ maxWidth: '420px', minWidth: '220px' }"
    >
      <template #content>
        <div class="aigen-event-badge-tip">
          <div
            v-for="(item, idx) in tooltipContent.items"
            :key="idx"
            class="aigen-event-badge-tip-line"
          >
            <span
              class="aigen-event-badge-tip-icon-box"
              :class="`aigen-event-badge-tip-icon-box--${item.type}`"
            >
              <AigenIcon :name="item.icon" class="aigen-event-badge-tip-icon" />
            </span>
            <span class="aigen-event-badge-tip-text">{{ item.text }}</span>
          </div>
          <div class="aigen-event-badge-tip-footer">
            <span class="aigen-event-badge-tip-footer-stat">
              {{ tooltipContent.footer }}
            </span>
            <span
              class="aigen-event-badge-tip-footer-action"
              @click="handleBadgeClick"
            >
              点击打开行为面板
            </span>
          </div>
        </div>
      </template>
      <span
        class="aigen-event-badge-dot"
        :class="[
          `aigen-event-badge-dot--${props.variant}`,
          { 'aigen-event-badge-dot--disabled': allDisabled },
        ]"
      >
        <span v-if="actionStats.total > 0" class="aigen-event-badge-segment">
          <AigenIcon name="icon--behavior--thunderbolt" class="text-[10px]" />
          <span>{{ actionStats.total }}</span>
        </span>
        <span v-if="relatedRules.total > 0" class="aigen-event-badge-segment">
          <AigenIcon name="icon--aigen--link-rounded" class="text-[11px]" />
          <span>{{ relatedRules.total }}</span>
        </span>
      </span>
    </AigenTooltip>
  </div>
</template>

<style scoped>
/* overlay 形态：沿用原 EventBadge 绝对定位右上角，外层不拦截画布交互 */
.aigen-event-badge--overlay {
  position: absolute;
  top: 2px;
  right: 2px;
  z-index: 1000;
  pointer-events: none;
}

/* toolbar 形态：行内嵌入蓝底选中操作条（.aigen-widget-action-box） */
.aigen-event-badge--toolbar {
  position: static;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  pointer-events: auto;
}

/* outline 形态：行内嵌入大纲树节点行 */
.aigen-event-badge--outline {
  position: static;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  pointer-events: auto;
}

/* 徽标本体基础样式 */
.aigen-event-badge-dot {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.5;
  border-radius: 3px;
  cursor: pointer;
  user-select: none;
  pointer-events: auto;
  transition:
    background-color 0.15s ease,
    opacity 0.15s ease;
}

.aigen-event-badge-dot--overlay {
  padding: 1px 6px;
  color: var(--aigen-primary-foreground, #fff);
  background: var(--aigen-primary, #2563eb);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
}

.aigen-event-badge-dot--overlay.aigen-event-badge-dot--disabled {
  color: var(--aigen-muted-foreground, #94a3b8);
  background: var(--aigen-muted, #e2e8f0);
}

.aigen-event-badge-dot--toolbar {
  height: 20px;
  padding: 0 5px;
  line-height: 1;
  color: #fff;
  background: rgba(255, 255, 255, 0.18);
}

.aigen-event-badge-dot--toolbar:hover {
  background: rgba(255, 255, 255, 0.28);
}

.aigen-event-badge-dot--toolbar.aigen-event-badge-dot--disabled {
  opacity: 0.65;
}

.aigen-event-badge-dot--outline {
  height: 18px;
  padding: 0 5px;
  line-height: 1;
  color: var(--aigen-primary, #2563eb);
  background: color-mix(
    in oklch,
    var(--aigen-primary, #2563eb) 12%,
    transparent
  );
}

.aigen-event-badge-dot--outline:hover {
  background: color-mix(
    in oklch,
    var(--aigen-primary, #2563eb) 20%,
    transparent
  );
}

.aigen-event-badge-dot--outline.aigen-event-badge-dot--disabled {
  color: var(--aigen-muted-foreground, #94a3b8);
  background: var(--aigen-muted, #e2e8f0);
}

.aigen-event-badge-segment {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

/* 提示气泡内容结构化布局 */
.aigen-event-badge-tip {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  box-sizing: border-box;
}

.aigen-event-badge-tip-line {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 2px 0;
  box-sizing: border-box;
}

/* 图标容器：精确 18x18 独立容器，居中对齐，与首行文字 18px 行高完全一致 */
.aigen-event-badge-tip-icon-box {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 4px;
  flex-shrink: 0;
  line-height: 1;
  box-sizing: border-box;
}

.aigen-event-badge-tip-icon-box--action {
  background: rgba(250, 173, 20, 0.18);
  color: #faad14;
}

.aigen-event-badge-tip-icon-box--rule {
  background: rgba(22, 119, 255, 0.18);
  color: #60a5fa;
}

.aigen-event-badge-tip-icon-box :deep(.iconfont),
.aigen-event-badge-tip-icon-box :deep(.icon--aigen),
.aigen-event-badge-tip-icon-box :deep(.icon--behavior) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  line-height: 1;
  vertical-align: middle;
}

/* 规则/动作文本内容：行高 18px 与图标容器高度 18px 严格对齐，垂直居中 */
.aigen-event-badge-tip-text {
  flex: 1;
  font-size: 12px;
  line-height: 18px;
  color: rgba(255, 255, 255, 0.95);
  word-break: break-all;
  letter-spacing: 0.2px;
}

/* 底部操作指引与统计 */
.aigen-event-badge-tip-footer {
  margin-top: 4px;
  padding-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.12);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 11px;
  line-height: 16px;
  color: rgba(255, 255, 255, 0.65);
}

.aigen-event-badge-tip-footer-stat {
  color: rgba(255, 255, 255, 0.7);
}

.aigen-event-badge-tip-footer-action {
  color: #60a5fa;
  cursor: pointer;
  white-space: nowrap;
  opacity: 0.9;
}
</style>
