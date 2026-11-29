<script lang="ts" setup>
import type { Ref } from 'vue';

import { computed, inject, onBeforeUnmount, ref } from 'vue';

import { AigenIcon } from '@aigen-designer/base-ui';
import { useDesignerContext, usePageManager } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';

import AigenScriptEdit from '../../components/aigenActionModal/aigenScriptEdit.vue';
import AttributeGroup from '../attribute/modules/AttributeGroup.vue';
import AdvancedCommSection from './components/AdvancedCommSection.vue';
import EventBindingSection from './components/EventBindingSection.vue';
import VisibilityRuleSection from './components/VisibilityRuleSection.vue';
import { doesRuleMatchNode, getBoundEventEntries } from './eventHelpers';

const designer = useDesignerContext();
const pageManager = usePageManager();
const componentConfigs = pluginManager.component.getComponentConfigs();

const injectedExpanded = inject<null | Ref<boolean>>(
  'aigen-event-all-expanded',
  null,
);
const allExpanded = injectedExpanded ?? ref(true);

const scriptModalOpen = ref(false);

const selectedNode = computed(() => designer.state.selectedNode);

const selectedNodeTitle = computed(() => {
  const node = selectedNode.value;
  if (!node) return '';
  if (node.type === 'page') return '页面根节点';
  return node.label || node.type || node.id || '当前组件';
});

const interactiveMode = computed({
  get: () => pageManager.isInteractiveMode?.value === true,
  set: (value: boolean) => pageManager.setInteractiveMode(value),
});

const boundEventCount = computed(() => {
  const node = selectedNode.value;
  if (!node) return 0;
  const events = componentConfigs[node.type ?? '']?.config?.event ?? [];
  return getBoundEventEntries(node.on, events).length;
});

const relatedRuleCount = computed(() => {
  const rules = designer.pageSchema.reactiveRules ?? [];
  const node = selectedNode.value;
  if (!node || node.type === 'page') return rules.length;
  return rules.filter((rule) => doesRuleMatchNode(rule, node)).length;
});

onBeforeUnmount(() => {
  pageManager.setInteractiveMode(false);
});
</script>

<template>
  <div class="aigen-event-view">
    <div v-if="!selectedNode" class="aigen-event-empty">
      请在画布中选择组件以配置行为
    </div>

    <template v-else>
      <!-- 顶部极简状态条：当前选中目标 + 全局试运行开关 -->
      <div class="aigen-event-topbar">
        <div class="aigen-event-topbar__node" :title="selectedNode.id">
          <AigenIcon
            class="aigen-event-topbar__icon"
            :name="pluginManager.component.getIcon(selectedNode.type)"
          />
          <span class="aigen-event-topbar__label">{{ selectedNodeTitle }}</span>
        </div>

        <label
          class="aigen-event-topbar__test"
          title="开启后可直接在画布交互验证事件动作与联动规则，不写入配置"
        >
          <span class="aigen-event-topbar__test-text">试运行</span>
          <span
            class="aigen-tiny-switch"
            :class="{ 'is-checked': interactiveMode }"
          >
            <input
              v-model="interactiveMode"
              type="checkbox"
              class="aigen-tiny-switch__input"
            />
            <span class="aigen-tiny-switch__track"></span>
          </span>
        </label>
      </div>

      <!-- 统一三段式折叠结构：对齐属性 / 样式面板 AttributeGroup -->
      <AttributeGroup
        title="事件绑定"
        :count="boundEventCount"
        :default-expanded="allExpanded"
      >
        <EventBindingSection
          :selected-node="selectedNode"
          @open-script="scriptModalOpen = true"
        />
      </AttributeGroup>

      <AttributeGroup
        title="显示与联动"
        :count="relatedRuleCount"
        :default-expanded="allExpanded"
      >
        <VisibilityRuleSection :selected-node="selectedNode" />
      </AttributeGroup>

      <AttributeGroup title="高级与脚本" :default-expanded="false">
        <AdvancedCommSection @open-script="scriptModalOpen = true" />
      </AttributeGroup>
    </template>

    <!-- 页面脚本编辑器弹窗 -->
    <Teleport to="body">
      <Transition name="aigen-script-modal">
        <div
          v-if="scriptModalOpen"
          class="aigen-script-modal-mask"
          @click.self="scriptModalOpen = false"
        >
          <div
            class="aigen-script-modal"
            role="dialog"
            aria-modal="true"
            aria-label="页面全局脚本"
          >
            <div class="aigen-script-modal__header">
              <div class="aigen-script-modal__title-wrap">
                <span class="aigen-script-modal__title">页面全局脚本</span>
                <span class="aigen-script-modal__sub">
                  通过 aigen.defineExpose({ fn }) 暴露的方法可在事件动作中调用
                </span>
              </div>
              <button
                type="button"
                class="aigen-script-modal__close"
                title="关闭"
                aria-label="关闭"
                @click="scriptModalOpen = false"
              >
                <AigenIcon name="icon--aigen--close" />
              </button>
            </div>
            <div class="aigen-script-modal__body">
              <AigenScriptEdit :show-header="false" />
            </div>
            <div class="aigen-script-modal__footer">
              <button
                type="button"
                class="aigen-script-modal__btn"
                @click="scriptModalOpen = false"
              >
                完成
              </button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style lang="less" scoped>
.aigen-event-empty {
  padding: 40px 16px;
  text-align: center;
  font-size: 12px;
  color: var(--aigen-text-helper);
}

.aigen-event-topbar {
  height: 36px;
  padding: 0 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-bottom: 1px solid var(--aigen-border);
}

.aigen-event-topbar__node {
  flex: 1;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--aigen-text-main);
}

.aigen-event-topbar__icon {
  font-size: 14px;
  color: var(--aigen-text-secondary);
  flex-shrink: 0;
}

.aigen-event-topbar__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aigen-event-topbar__test {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  cursor: pointer;
}

.aigen-event-topbar__test-text {
  font-size: 11px;
  color: var(--aigen-text-secondary);
}
</style>

<style lang="less">
.aigen-script-modal-mask {
  position: fixed;
  inset: 0;
  z-index: 1350;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(15, 23, 42, 0.35);
}

.aigen-script-modal {
  width: min(760px, 92vw);
  height: min(560px, 84vh);
  display: flex;
  flex-direction: column;
  border-radius: 6px;
  background: var(--aigen-designer-background, var(--aigen-background, #fff));
  color: var(--aigen-text-main);
  box-shadow: 0 12px 36px rgba(15, 23, 42, 0.2);
  overflow: hidden;
}

.aigen-script-modal-enter-active,
.aigen-script-modal-leave-active {
  transition: opacity 0.18s ease;

  .aigen-script-modal {
    transition: transform 0.18s cubic-bezier(0.16, 1, 0.3, 1);
  }
}

.aigen-script-modal-enter-from,
.aigen-script-modal-leave-to {
  opacity: 0;

  .aigen-script-modal {
    transform: translateY(6px) scale(0.985);
  }
}

.aigen-script-modal__header {
  height: 44px;
  padding: 0 16px;
  border-bottom: 1px solid var(--aigen-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
}

.aigen-script-modal__title-wrap {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.aigen-script-modal__title {
  font-size: 14px;
  font-weight: 600;
}

.aigen-script-modal__sub {
  font-size: 11px;
  color: var(--aigen-text-helper);
}

.aigen-script-modal__close {
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;

  &:hover {
    background: var(--aigen-muted, rgba(0, 0, 0, 0.05));
    color: var(--aigen-text-main);
  }
}

.aigen-script-modal__body {
  flex: 1;
  min-height: 0;
  padding: 12px 16px;
}

.aigen-script-modal__footer {
  height: 48px;
  padding: 0 16px;
  border-top: 1px solid var(--aigen-border);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-shrink: 0;
}

.aigen-script-modal__btn {
  height: 28px;
  padding: 0 16px;
  border: 1px solid var(--aigen-primary, #1677ff);
  border-radius: 4px;
  background: var(--aigen-primary, #1677ff);
  color: var(--aigen-primary-foreground, #fff);
  font-size: 12px;
  cursor: pointer;

  &:hover {
    opacity: 0.9;
  }
}
</style>
