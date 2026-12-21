<script lang="ts" setup>
import type { AiMode } from '@aigen-designer/types';

import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue';

import { useDesignerContext, usePageManager } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';

import { createAiRuntime } from '../runtime';
import { computePageOverview } from '../tools/builtinTools';
import AiMessageList from './AiMessageList.vue';
import AiNodeCopilotPanel from './AiNodeCopilotPanel.vue';
import AiPlanBar from './AiPlanBar.vue';
import AiSettingsModal from './AiSettingsModal.vue';
import AiToolsDrawer from './AiToolsDrawer.vue';
import AiTraceDrawer from './AiTraceDrawer.vue';
import AiIcon from './components/AiIcon.vue';
import AiSelect from './components/AiSelect.vue';
import AiSubViewHeader from './components/AiSubViewHeader.vue';

defineOptions({ name: 'AigenAiAssistantDrawer' });

const designer = useDesignerContext();
const pageManager = usePageManager();

const runtime = createAiRuntime(pluginManager, {
  applyVarsSchema: (vars) => pageManager.applyVarsSchema?.(vars),
  evaluateAllRules: () => pageManager.reactiveEngine?.evaluateAllRules?.(),
  importSchema: (schema, opts) => designer.importSchema(schema, opts),
  pageSchema: designer.pageSchema,
  preview: () => designer.preview(),
  pushHistory: (label, immediate) => designer.revoke.push(label, immediate),
  redo: () => designer.revoke.redo(),
  setPageMethods: (methods, isRun) =>
    pageManager.setPageMethods?.(methods, isRun),
  setSelectedNode: (schema) => designer.setSelectedNode(schema),
  state: designer.state,
  undo: () => designer.revoke.undo(),
});

const inputText = ref('');
const subView = ref<'history' | 'none' | 'settings' | 'tools' | 'trace'>(
  'none',
);
const scrollEl = ref<HTMLElement | null>(null);
const textareaEl = ref<HTMLTextAreaElement | null>(null);
const drawerWidth = ref(408);
const isResizing = ref(false);
const showScrollBottom = ref(false);
let userScrolledUp = false;

const isBusy = computed(() =>
  [
    'awaiting_approval',
    'executing_tools',
    'planning',
    'streaming',
    'verifying',
  ].includes(runtime.harnessStatus.value),
);

const statusLabel = computed(() => {
  switch (runtime.harnessStatus.value) {
    case 'awaiting_approval': {
      return '待确认';
    }
    case 'executing_tools': {
      return '执行操作中';
    }
    case 'failed': {
      return '异常';
    }
    case 'planning': {
      return '规划中';
    }
    case 'streaming': {
      return '生成中';
    }
    case 'verifying': {
      return '校验中';
    }
    default: {
      return '就绪';
    }
  }
});

const canvasOverview = computed(() =>
  computePageOverview({
    getComponentConfig: (t) => pluginManager.component.getConfigByType(t),
    pageSchema: designer.pageSchema,
    pushHistory: () => {},
    setSelectedNode: () => {},
    state: designer.state,
  }),
);

const availableModels = computed(() => {
  const provider = runtime.activeProvider.value;
  if (!provider) return [];
  const list = provider.fetchedModels.map((m) => m.id);
  if (provider.model && !list.includes(provider.model)) {
    list.unshift(provider.model);
  }
  return list;
});

const modeOptions = [
  {
    description: '可读写画布、变量、联动与页面方法',
    label: 'Agent 构建',
    value: 'agent',
  },
  {
    description: '仅读取分析页面，拦截写入与删除',
    label: '只读问答',
    value: 'ask',
  },
  {
    description: '生成完整 Schema Patch 预览确认',
    label: '页面生成',
    value: 'schema-patch',
  },
];

const modelOptions = computed(() =>
  availableModels.value.map((m) => ({ label: m, value: m })),
);

const starterActions = [
  {
    desc: '检查节点结构、变量与可用组件',
    icon: 'search',
    prompt: '查看当前页面概览和可用组件',
    title: '分析当前画布',
  },
  {
    desc: '自动生成表单输入项与提交操作',
    icon: 'wand-sparkles',
    prompt: '帮我搭建一个包含姓名、手机号、请假类型的表单和提交按钮',
    title: '搭建请假申请表单',
  },
  {
    desc: '创建页面状态变量并说明绑定路径',
    icon: 'database',
    prompt: '为当前页面新增状态变量 greeting 并说明绑定方法',
    title: '新增状态变量',
  },
];

function adjustTextareaHeight() {
  const el = textareaEl.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 148)}px`;
}

async function handleSend(text?: string) {
  const payload = (text ?? inputText.value).trim();
  if (!payload || isBusy.value) return;
  inputText.value = '';
  userScrolledUp = false;
  nextTick(() => adjustTextareaHeight());
  await runtime.sendMessage(payload);
}

function handleKeydown(event: KeyboardEvent) {
  // 中文输入法组合期间回车绝不误发
  if (event.isComposing) return;
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    void handleSend();
  }
}

function handleGlobalKeydown(event: KeyboardEvent) {
  if (!runtime.isOpen.value || event.key !== 'Escape') return;
  if (runtime.nodeCopilotTargetId.value) {
    runtime.closeNodeCopilot();
    return;
  }
  if (subView.value !== 'none') {
    subView.value = 'none';
    return;
  }
  if (!isBusy.value) {
    runtime.closeDrawer();
  }
}

function handleModeChange(mode: AiMode) {
  runtime.setMode(mode);
}

function handleModelQuickSelect(modelId: string) {
  if (!modelId) return;
  runtime.updateSettings({ activeModel: modelId });
}

function handleScroll() {
  const el = scrollEl.value;
  if (!el) return;
  const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  userScrolledUp = distFromBottom > 64;
  showScrollBottom.value = userScrolledUp;
}

function scrollToBottom(force = false) {
  const el = scrollEl.value;
  if (!el) return;
  if (!force && userScrolledUp) return;
  el.scrollTop = el.scrollHeight;
  userScrolledUp = false;
  showScrollBottom.value = false;
}

// ── 左边缘拖拽调宽（360px - 640px，双击复位 408px） ──
let resizeStartX = 0;
let resizeStartWidth = 408;

function onResizeMove(event: PointerEvent) {
  const delta = resizeStartX - event.clientX;
  drawerWidth.value = Math.min(640, Math.max(360, resizeStartWidth + delta));
}

function onResizeUp() {
  isResizing.value = false;
  window.removeEventListener('pointermove', onResizeMove);
  window.removeEventListener('pointerup', onResizeUp);
}

function startResize(event: PointerEvent) {
  isResizing.value = true;
  resizeStartX = event.clientX;
  resizeStartWidth = drawerWidth.value;
  window.addEventListener('pointermove', onResizeMove);
  window.addEventListener('pointerup', onResizeUp);
}

watch(
  () => [
    runtime.activeConversation.value.messages.length,
    runtime.activeConversation.value.messages.at(-1)?.content.length ?? 0,
  ],
  () => {
    nextTick(() => scrollToBottom(false));
  },
);

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalKeydown);
  onResizeUp();
});
</script>

<template>
  <Transition name="ai-dock-slide">
    <aside
      v-show="runtime.isOpen.value"
      class="aigen-ai-scope ai-dock"
      :class="{ 'is-resizing': isResizing }"
      :style="{ width: `${drawerWidth}px` }"
      aria-label="AI 助手工作台"
    >
      <!-- 拖拽调宽手柄 -->
      <div
        class="ai-dock__resize"
        title="拖拽调整宽度（双击复位）"
        @pointerdown.prevent="startResize"
        @dblclick="drawerWidth = 408"
      ></div>

      <!-- 40px 标准顶栏 -->
      <header class="ai-dock__header">
        <div class="ai-dock__title-wrap">
          <AiIcon name="sparkles" :size="15" class="ai-dock__brand" />
          <span class="ai-dock__title">AI 助手</span>
          <span
            class="ai-status-chip"
            :class="`is-${runtime.harnessStatus.value}`"
          >
            <span class="ai-status-dot"></span>
            <span>{{ statusLabel }}</span>
          </span>
        </div>

        <div class="ai-dock__actions">
          <button
            type="button"
            class="ai-icon-btn"
            title="新建会话"
            aria-label="新建会话"
            @click="
              runtime.createConversation();
              subView = 'none';
            "
          >
            <AiIcon name="message-square-plus" :size="15" />
          </button>
          <button
            type="button"
            class="ai-icon-btn"
            :class="{ 'is-active': subView === 'history' }"
            title="历史会话"
            aria-label="历史会话"
            @click="subView = subView === 'history' ? 'none' : 'history'"
          >
            <AiIcon name="history" :size="15" />
          </button>
          <button
            type="button"
            class="ai-icon-btn"
            :class="{ 'is-active': subView === 'tools' }"
            title="工具与外部 MCP"
            aria-label="工具与外部 MCP"
            @click="subView = subView === 'tools' ? 'none' : 'tools'"
          >
            <AiIcon name="wrench" :size="15" />
          </button>
          <button
            type="button"
            class="ai-icon-btn"
            :class="{ 'is-active': subView === 'trace' }"
            title="运行记录与审计"
            aria-label="运行记录与审计"
            @click="subView = subView === 'trace' ? 'none' : 'trace'"
          >
            <AiIcon name="activity" :size="15" />
          </button>
          <button
            type="button"
            class="ai-icon-btn"
            :class="{ 'is-active': subView === 'settings' }"
            title="模型与加密设置"
            aria-label="模型与加密设置"
            @click="subView = subView === 'settings' ? 'none' : 'settings'"
          >
            <AiIcon name="settings" :size="15" />
          </button>
          <span class="ai-header-divider" aria-hidden="true"></span>
          <button
            type="button"
            class="ai-icon-btn"
            title="收起面板 (Esc)"
            aria-label="收起面板"
            @click="runtime.closeDrawer()"
          >
            <AiIcon name="x" :size="15" />
          </button>
        </div>
      </header>

      <!-- 任务规划进度条 -->
      <AiPlanBar :steps="runtime.planSteps.value" />

      <!-- 对话流主体 -->
      <div ref="scrollEl" class="ai-dock__body" @scroll="handleScroll">
        <!-- 面向画布的简洁空状态 -->
        <div
          v-if="runtime.activeConversation.value.messages.length === 0"
          class="ai-empty"
        >
          <div class="ai-empty__emblem">
            <AiIcon name="sparkles" :size="20" />
          </div>
          <h3 class="ai-empty__title">页面构建助手</h3>
          <p class="ai-empty__desc">
            直接描述目标页面、字段联动或属性调整，操作支持审批确认与一键回滚。
          </p>

          <div class="ai-context-strip">
            <span class="ctx-item">
              <AiIcon name="layers" :size="12" />
              {{ canvasOverview.nodeCount }} 节点
            </span>
            <span class="ctx-dot" aria-hidden="true"></span>
            <span class="ctx-item">
              选中：{{
                canvasOverview.selectedNode
                  ? canvasOverview.selectedNode.label ||
                    canvasOverview.selectedNode.type
                  : '根页面'
              }}
            </span>
          </div>

          <div class="ai-starter-list">
            <button
              v-for="card in starterActions"
              :key="card.title"
              type="button"
              class="ai-starter-card"
              @click="handleSend(card.prompt)"
            >
              <span class="ai-starter-card__icon">
                <AiIcon :name="card.icon" :size="15" />
              </span>
              <span class="ai-starter-card__text">
                <strong>{{ card.title }}</strong>
                <span>{{ card.desc }}</span>
              </span>
            </button>
          </div>
        </div>

        <AiMessageList
          v-else
          :is-busy="isBusy"
          :messages="runtime.activeConversation.value.messages"
          :pending-approval="runtime.pendingApproval.value"
          @resolve-approval="runtime.resolveApproval"
          @restore-checkpoint="runtime.restoreCheckpoint"
          @preview-patch="runtime.previewPatchProposal"
          @apply-patch="runtime.applyPatchProposal"
          @reject-patch="runtime.rejectPatchProposal"
        />

        <div v-if="runtime.lastError.value" class="ai-inline-err" role="alert">
          <AiIcon name="triangle-alert" :size="14" />
          <span>{{ runtime.lastError.value }}</span>
          <button
            type="button"
            class="ai-inline-err__action"
            @click="subView = 'settings'"
          >
            去配置
          </button>
        </div>
      </div>

      <!-- 回到底部悬浮按钮 -->
      <button
        v-if="showScrollBottom"
        type="button"
        class="ai-scroll-btn"
        title="回到底部"
        aria-label="回到底部"
        @click="scrollToBottom(true)"
      >
        <AiIcon name="arrow-down" :size="14" />
      </button>

      <!-- 底部融合输入舱（第一性操作动线：输入 -> 模式/模型/安全 -> 发送） -->
      <footer class="ai-dock__footer">
        <div class="ai-composer">
          <textarea
            ref="textareaEl"
            v-model="inputText"
            rows="2"
            class="ai-composer__input ai-no-ring"
            :placeholder="
              runtime.settings.value.mode === 'schema-patch'
                ? '描述要生成的完整页面结构…'
                : runtime.settings.value.mode === 'ask'
                  ? '提问当前页面或组件配置（只读）…'
                  : '描述你想创建或修改的组件、变量或联动…'
            "
            @input="adjustTextareaHeight"
            @keydown="handleKeydown"
          ></textarea>

          <div class="ai-composer__bar">
            <div class="ai-composer__controls">
              <AiSelect
                size="sm"
                :model-value="runtime.settings.value.mode"
                :options="modeOptions"
                aria-label="选择运行模式"
                @change="handleModeChange($event as AiMode)"
              />

              <AiSelect
                size="sm"
                max-width="150px"
                :model-value="runtime.settings.value.activeModel"
                :options="modelOptions"
                placeholder="未选模型"
                :disabled="modelOptions.length === 0"
                aria-label="选择模型"
                @change="handleModelQuickSelect"
              />

              <button
                type="button"
                class="ai-vault-pill"
                :class="{ 'is-locked': runtime.vault.isLocked() }"
                :title="
                  runtime.vault.isLocked()
                    ? '密钥保险库已锁定，点击前往解锁'
                    : 'API Key 已通过 AES-GCM-256 加密保护'
                "
                aria-label="查看密钥安全状态"
                @click="subView = 'settings'"
              >
                <AiIcon
                  :name="runtime.vault.isLocked() ? 'lock' : 'shield-check'"
                  :size="13"
                />
              </button>
            </div>

            <button
              v-if="isBusy"
              type="button"
              class="ai-send-btn is-stop"
              title="停止生成"
              aria-label="停止生成"
              @click="runtime.stopRun()"
            >
              <AiIcon name="square" :size="11" />
            </button>
            <button
              v-else
              type="button"
              class="ai-send-btn"
              :disabled="!inputText.trim()"
              title="发送 (Enter)"
              aria-label="发送消息"
              @click="handleSend()"
            >
              <AiIcon name="arrow-up" :size="14" />
            </button>
          </div>
        </div>
        <div class="ai-composer__hint">
          Enter 发送 · Shift + Enter 换行 · Esc 收起
        </div>
      </footer>

      <!-- 历史会话二级视图 -->
      <div v-if="subView === 'history'" class="ai-subview">
        <AiSubViewHeader
          title="历史会话"
          :count="runtime.conversations.value.length"
          @back="subView = 'none'"
        >
          <template #actions>
            <button
              type="button"
              class="ai-icon-btn"
              title="新建会话"
              aria-label="新建会话"
              @click="
                runtime.createConversation();
                subView = 'none';
              "
            >
              <AiIcon name="plus" :size="15" />
            </button>
          </template>
        </AiSubViewHeader>

        <div class="ai-history-list">
          <div
            v-for="conv in runtime.conversations.value"
            :key="conv.id"
            class="ai-history-item"
            :class="{ active: conv.id === runtime.activeConversation.value.id }"
            role="button"
            tabindex="0"
            @click="
              runtime.switchConversation(conv.id);
              subView = 'none';
            "
            @keydown.enter="
              runtime.switchConversation(conv.id);
              subView = 'none';
            "
          >
            <div class="ai-history-item__main">
              <span class="ai-history-item__title">{{ conv.title }}</span>
              <span class="ai-history-item__meta">
                {{ conv.messages.length }} 条消息
              </span>
            </div>
            <button
              type="button"
              class="ai-icon-btn is-danger"
              title="删除会话"
              aria-label="删除会话"
              @click.stop="runtime.deleteConversation(conv.id)"
            >
              <AiIcon name="trash-2" :size="13" />
            </button>
          </div>
        </div>
      </div>

      <AiSettingsModal
        v-if="subView === 'settings'"
        :runtime="runtime"
        @close="subView = 'none'"
      />
      <AiToolsDrawer
        v-if="subView === 'tools'"
        :runtime="runtime"
        @close="subView = 'none'"
      />
      <AiTraceDrawer
        v-if="subView === 'trace'"
        :runtime="runtime"
        @close="subView = 'none'"
      />
      <AiNodeCopilotPanel
        v-if="runtime.nodeCopilotTargetId.value"
        :runtime="runtime"
      />
    </aside>
  </Transition>
</template>

<style scoped>
.ai-dock {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  height: 100%;
  max-height: 100%;
  min-height: 0;
  max-width: 94%;
  box-sizing: border-box;
  overflow: hidden;
  z-index: 1200;
  display: flex;
  flex-direction: column;
  background: var(--ai-surface);
  box-shadow: var(--ai-shadow-dock);
}

.ai-dock.is-resizing {
  user-select: none;
}

.ai-dock-slide-enter-active,
.ai-dock-slide-leave-active {
  transition:
    transform 0.2s var(--ai-ease),
    opacity 0.16s var(--ai-ease);
}

.ai-dock-slide-enter-from,
.ai-dock-slide-leave-to {
  transform: translateX(16px);
  opacity: 0;
}

.ai-dock__resize {
  position: absolute;
  top: 0;
  bottom: 0;
  left: -3px;
  width: 6px;
  cursor: col-resize;
  z-index: 30;
}

.ai-dock__resize:hover {
  background: color-mix(in oklch, var(--ai-primary) 28%, transparent);
}

.ai-dock__header {
  height: 40px;
  padding: 0 8px 0 12px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--ai-border);
  background: var(--ai-surface-chrome);
}

.ai-dock__title-wrap {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.ai-dock__brand {
  color: var(--ai-primary);
}

.ai-dock__title {
  font-size: 13px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--ai-text);
  white-space: nowrap;
}

.ai-status-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 19px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--ai-surface-subtle);
  color: var(--ai-text-muted);
  font-size: 11px;
  white-space: nowrap;
}

.ai-status-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--ai-success);
}

.ai-status-chip.is-streaming .ai-status-dot,
.ai-status-chip.is-executing_tools .ai-status-dot,
.ai-status-chip.is-planning .ai-status-dot,
.ai-status-chip.is-verifying .ai-status-dot {
  background: var(--ai-primary);
}

.ai-status-chip.is-awaiting_approval .ai-status-dot {
  background: var(--ai-warning);
}

.ai-status-chip.is-failed .ai-status-dot {
  background: var(--ai-danger);
}

.ai-dock__actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.ai-header-divider {
  width: 1px;
  height: 14px;
  margin: 0 4px;
  background: var(--ai-border);
}

.ai-icon-btn {
  width: 26px;
  height: 26px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--ai-radius-xs);
  background: transparent;
  color: var(--ai-text-secondary);
  cursor: pointer;
  transition:
    background-color 0.14s var(--ai-ease),
    color 0.14s var(--ai-ease);
}

.ai-icon-btn:hover {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}

.ai-icon-btn.is-active {
  background: var(--ai-primary-soft);
  color: var(--ai-primary);
}

.ai-icon-btn.is-danger:hover {
  background: var(--ai-danger-soft);
  color: var(--ai-danger);
}

.ai-dock__body {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 14px 14px 18px;
}

.ai-empty {
  display: flex;
  flex-direction: column;
  padding: 20px 2px 8px;
}

.ai-empty__emblem {
  width: 38px;
  height: 38px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--ai-radius-lg);
  background: var(--ai-primary-soft);
  border: 1px solid var(--ai-primary-border);
  color: var(--ai-primary);
  margin-bottom: 12px;
}

.ai-empty__title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--ai-text);
}

.ai-empty__desc {
  margin: 5px 0 12px;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--ai-text-muted);
}

.ai-context-strip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  align-self: flex-start;
  padding: 4px 9px;
  margin-bottom: 16px;
  border-radius: 999px;
  border: 1px solid var(--ai-border);
  background: var(--ai-surface-chrome);
  font-size: 11px;
  color: var(--ai-text-secondary);
}

.ctx-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.ctx-dot {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: var(--ai-border-strong);
}

.ai-starter-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ai-starter-card {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 11px;
  text-align: left;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  background: var(--ai-surface);
  cursor: pointer;
  transition:
    border-color 0.14s var(--ai-ease),
    background-color 0.14s var(--ai-ease);
}

.ai-starter-card:hover {
  border-color: var(--ai-primary-border);
  background: var(--ai-surface-chrome);
}

.ai-starter-card__icon {
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--ai-radius-sm);
  background: var(--ai-surface-subtle);
  color: var(--ai-primary);
}

.ai-starter-card__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ai-starter-card__text strong {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--ai-text);
}

.ai-starter-card__text span {
  font-size: 11.5px;
  color: var(--ai-text-muted);
}

.ai-inline-err {
  margin-top: 10px;
  padding: 8px 10px;
  display: flex;
  align-items: center;
  gap: 7px;
  border-radius: var(--ai-radius-md);
  border: 1px solid var(--ai-danger-border);
  background: var(--ai-danger-soft);
  color: var(--ai-danger);
  font-size: 12px;
}

.ai-inline-err__action {
  margin-left: auto;
  padding: 2px 8px;
  border: 1px solid var(--ai-danger-border);
  border-radius: var(--ai-radius-xs);
  background: var(--ai-surface);
  color: var(--ai-danger);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.ai-scroll-btn {
  position: absolute;
  right: 18px;
  bottom: 122px;
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  border: 1px solid var(--ai-border);
  background: var(--ai-surface);
  color: var(--ai-text-secondary);
  box-shadow: var(--ai-shadow-popover);
  cursor: pointer;
  z-index: 10;
}

.ai-dock__footer {
  padding: 8px 12px 10px;
  flex-shrink: 0;
  background: var(--ai-surface);
}

.ai-composer {
  border: 1px solid var(--ai-border-strong);
  border-radius: var(--ai-radius-lg);
  background: var(--ai-surface);
  box-shadow: var(--ai-shadow-composer);
  transition:
    border-color 0.16s var(--ai-ease),
    box-shadow 0.16s var(--ai-ease);
}

.ai-composer:focus-within {
  border-color: var(--ai-primary);
  box-shadow: 0 0 0 3px color-mix(in oklch, var(--ai-primary) 15%, transparent);
}

.ai-composer__input {
  display: block;
  width: 100%;
  min-height: 52px;
  max-height: 148px;
  padding: 10px 12px 6px;
  resize: none;
  border: 0;
  background: transparent;
  color: var(--ai-text);
  font-family: var(--ai-font-sans);
  font-size: 13px;
  line-height: 1.5;
  box-sizing: border-box;
  outline: none !important;
  box-shadow: none !important;
}

.ai-composer__input::placeholder {
  color: var(--ai-text-muted);
}

.ai-composer__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 4px 8px 7px;
}

.ai-composer__controls {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  flex: 1;
}

.ai-vault-pill {
  width: 24px;
  height: 24px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--ai-radius-xs);
  background: transparent;
  color: var(--ai-success);
  cursor: pointer;
  flex-shrink: 0;
}

.ai-vault-pill.is-locked {
  color: var(--ai-warning);
}

.ai-vault-pill:hover {
  background: var(--ai-surface-hover);
}

.ai-send-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--ai-radius-sm);
  background: var(--ai-primary);
  color: var(--ai-primary-fg);
  cursor: pointer;
  transition: opacity 0.14s var(--ai-ease);
}

.ai-send-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.ai-send-btn.is-stop {
  background: var(--ai-danger);
}

.ai-composer__hint {
  margin-top: 5px;
  text-align: center;
  font-size: 10.5px;
  color: var(--ai-text-muted);
}

.ai-subview {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  background: var(--ai-surface);
}

.ai-history-list {
  flex: 1;
  overflow-y: auto;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ai-history-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 10px;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  background: var(--ai-surface);
  cursor: pointer;
  transition:
    border-color 0.14s var(--ai-ease),
    background-color 0.14s var(--ai-ease);
}

.ai-history-item:hover {
  background: var(--ai-surface-chrome);
}

.ai-history-item.active {
  border-color: var(--ai-primary-border);
  background: var(--ai-primary-soft);
}

.ai-history-item__main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ai-history-item__title {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--ai-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-history-item__meta {
  font-size: 11px;
  color: var(--ai-text-muted);
}
</style>
