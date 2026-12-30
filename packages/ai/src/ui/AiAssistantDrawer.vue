<script lang="ts" setup>
import type { AiContextAttachment, AiMode } from '@aigen-designer/types';

import type { ProviderModelGroup } from './composer/composerSources';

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

import { formatCompactCount } from '../harness/loopGuard';
import { resolveThinkingProfile } from '../providers/thinkingProfile';
import { createAiRuntime } from '../runtime';
import { computePageOverview } from '../tools/builtinTools';
import AiMessageList from './AiMessageList.vue';
import AiPlanBar from './AiPlanBar.vue';
import AiSettingsModal from './AiSettingsModal.vue';
import AiToolsDrawer from './AiToolsDrawer.vue';
import AiTraceDrawer from './AiTraceDrawer.vue';
import AiIcon from './components/AiIcon.vue';
import AiSubViewHeader from './components/AiSubViewHeader.vue';
import AiChatComposer from './composer/AiChatComposer.vue';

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

const subView = ref<'history' | 'none' | 'settings' | 'tools' | 'trace'>(
  'none',
);
const scrollEl = ref<HTMLElement | null>(null);
const composerRef = ref<InstanceType<typeof AiChatComposer> | null>(null);
const composerMenuOpen = ref(false);
const drawerWidth = ref(408);
const isResizing = ref(false);
const showScrollBottom = ref(false);
let userScrolledUp = false;

const isBusy = computed(() =>
  [
    'awaiting_approval',
    'awaiting_input',
    'executing_tools',
    'planning',
    'streaming',
    'verifying',
    'wrapping_up',
  ].includes(runtime.harnessStatus.value),
);

const statusLabel = computed(() => {
  switch (runtime.harnessStatus.value) {
    case 'awaiting_approval':
    case 'awaiting_input': {
      return '待确认';
    }
    case 'executing_tools': {
      return '执行操作中';
    }
    case 'failed': {
      return '异常';
    }
    case 'paused': {
      return '已暂停';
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
    case 'wrapping_up': {
      return '收束汇总中';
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

const lastErrorAlreadyInCard = computed(() => {
  const err = runtime.lastError.value?.trim();
  if (!err) return false;
  const list = runtime.activeConversation.value?.messages ?? [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const msg = list[i];
    if (msg.role === 'user') break;
    if (msg.error?.message?.trim() === err) return true;
  }
  return false;
});

const availableModels = computed(() => {
  const provider = runtime.activeProvider.value;
  if (!provider) return [];
  const list = provider.fetchedModels.map((m) => m.id);
  if (provider.model && !list.includes(provider.model)) {
    list.unshift(provider.model);
  }
  return list;
});

const activeThinkingMode = computed(() => {
  const provider = runtime.activeProvider.value;
  const modelId = runtime.settings.value.activeModel || provider?.model || '';
  if (!provider || !modelId) return 'unsupported' as const;
  const modelMeta = provider.fetchedModels.find((m) => m.id === modelId);
  return resolveThinkingProfile(provider, modelId, modelMeta?.capabilities)
    .mode;
});

const configuredProviderGroups = computed<ProviderModelGroup[]>(() => {
  void runtime.vaultRevision?.value;
  const groups: ProviderModelGroup[] = [];
  for (const provider of runtime.settings.value.providers) {
    const isProxy = Boolean(provider.useProxy && provider.proxyUrl);
    const hasKey = runtime.vault.hasSecret(
      provider.apiKeyVaultId ?? `provider:${provider.id}`,
    );
    const isLocal =
      provider.protocol === 'ollama-native' ||
      provider.baseUrl.includes('localhost');
    const isConfigured =
      hasKey || (provider.enabled && isProxy) || (provider.enabled && isLocal);
    if (
      !isConfigured &&
      provider.id !== runtime.settings.value.activeProviderId
    ) {
      continue;
    }
    const models = provider.fetchedModels.map((m) => m.id);
    if (provider.model && !models.includes(provider.model)) {
      models.unshift(provider.model);
    }
    if (models.length === 0) continue;
    groups.push({
      badge: hasKey
        ? isProxy
          ? '代理·独立Key'
          : '已加密'
        : isProxy
          ? '代理'
          : isLocal
            ? '本地'
            : '未配密钥',
      models,
      providerId: provider.id,
      providerName: provider.name,
    });
  }
  return groups;
});

const vaultIsLocked = computed(() => {
  void runtime.vaultRevision?.value;
  return runtime.vault.isLocked();
});

const enabledTools = runtime.effectiveTools;

const pressureInfo = computed(() => {
  const p = runtime.contextPressure.value;
  if (!p || p.contextWindow <= 0) return null;
  const windowRatio = p.windowRatio ?? p.usageRatio;
  const percent = Math.max(0, Math.min(100, Math.round(windowRatio * 100)));
  const used = p.usedTokens ?? p.realPromptTokens ?? p.estimatedTokens;
  const thresholdTokens = p.thresholdTokens;
  const usableBudgetTokens = p.usableBudgetTokens ?? thresholdTokens;
  const thresholdPercent = Math.max(
    0,
    Math.min(100, (thresholdTokens / p.contextWindow) * 100),
  );
  const level =
    used >= thresholdTokens || percent >= 85
      ? 'danger'
      : (thresholdTokens > 0 && used >= thresholdTokens * 0.85) || percent >= 65
        ? 'warning'
        : 'normal';
  const cachePercent =
    p.cachedRatio && p.cachedRatio > 0
      ? Math.round(Math.min(1, p.cachedRatio) * 100)
      : 0;
  const tooltip = `模型窗口 ${formatCompactCount(p.contextWindow)} · 可用输入预算 ${formatCompactCount(usableBudgetTokens)} · 输出预留 ${formatCompactCount(p.reservedOutputTokens)} · 自动压缩阈值 ${formatCompactCount(thresholdTokens)} · 已压缩 ${p.compactions} 次`;
  return {
    cachePercent,
    compactions: p.compactions,
    level,
    percent,
    summary: `${percent}% · ${formatCompactCount(used)}/${formatCompactCount(p.contextWindow)}`,
    thresholdPercent,
    tooltip,
  };
});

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

async function handleSend(text?: string, attachments?: AiContextAttachment[]) {
  const payload = (text ?? '').trim();
  if (!payload) return;
  if (payload.toLowerCase() === '/compact') {
    await runtime.compactConversation();
    return;
  }
  if (isBusy.value) return;
  userScrolledUp = false;
  await runtime.sendMessage(payload, attachments);
}

function handleSteer(payload: {
  attachments: AiContextAttachment[];
  text: string;
}) {
  runtime.steerMessage(payload.text, payload.attachments);
}

function handleFollowup(payload: {
  attachments: AiContextAttachment[];
  text: string;
}) {
  runtime.followupMessage(payload.text, payload.attachments);
}

function handleGlobalKeydown(event: KeyboardEvent) {
  if (!runtime.isOpen.value || event.isComposing || event.key !== 'Escape') {
    return;
  }
  if (subView.value !== 'none') {
    subView.value = 'none';
    return;
  }
  if (composerRef.value?.hasActiveMenu) {
    composerRef.value.closeMenu();
    return;
  }
  if (runtime.pendingApproval.value) {
    event.preventDefault();
    runtime.resolveApproval('deny');
    return;
  }
  if (runtime.pendingDecision.value) {
    runtime.resolveDecision({ action: 'skip', answers: {} });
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

function handleProviderModelSelect(providerId: string, modelId: string) {
  if (!providerId || !modelId) return;
  const target = runtime.settings.value.providers.find(
    (p) => p.id === providerId,
  );
  if (target && target.model !== modelId) {
    runtime.upsertProvider({ ...target, model: modelId });
  }
  runtime.updateSettings({
    activeModel: modelId,
    activeProviderId: providerId,
  });
}

function handleThinkingChange(enabled: boolean) {
  runtime.setThinkingEnabled(enabled);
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

let lastHandledFocusRequestId = 0;

function flushPendingComposerAttachments() {
  const composer = composerRef.value;
  if (!composer) return;
  const queued = runtime.consumePendingComposerAttachments();
  for (const item of queued) {
    composer.addAttachment(item);
  }
}

watch(
  () => [
    runtime.composerFocusRequestId.value,
    runtime.pendingComposerAttachments.value.length,
    composerRef.value ? 1 : 0,
  ],
  ([focusRequestId]) => {
    void nextTick(() => {
      flushPendingComposerAttachments();
      if (
        runtime.isOpen.value &&
        focusRequestId > 0 &&
        focusRequestId !== lastHandledFocusRequestId &&
        composerRef.value
      ) {
        lastHandledFocusRequestId = focusRequestId;
        composerRef.value.focus();
      }
    });
  },
  { immediate: true },
);

watch(
  () => [
    runtime.activeConversation.value.messages.length,
    runtime.activeConversation.value.messages.at(-1)?.content.length ?? 0,
    runtime.pendingDecision.value?.id ?? '',
    runtime.pendingApproval.value?.id ?? '',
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

      <!-- 上下文窗口压力条 -->
      <div
        v-if="pressureInfo"
        class="ai-pressure"
        :class="`is-${pressureInfo.level}`"
        :title="pressureInfo.tooltip"
        role="status"
        aria-label="上下文窗口使用率"
      >
        <div class="ai-pressure__row">
          <span class="ai-pressure__label">{{ pressureInfo.summary }}</span>
          <span v-if="pressureInfo.cachePercent > 0" class="ai-pressure__badge">
            缓存 {{ pressureInfo.cachePercent }}%
          </span>
          <span v-if="pressureInfo.compactions > 0" class="ai-pressure__badge">
            已压 {{ pressureInfo.compactions }}
          </span>
          <button
            type="button"
            class="ai-pressure__compact"
            :disabled="isBusy"
            title="立即压缩上下文 (/compact)"
            @click="runtime.compactConversation()"
          >
            <AiIcon name="minimize-2" :size="11" />
            <span>压缩</span>
          </button>
        </div>
        <div class="ai-pressure__track" aria-hidden="true">
          <span
            class="ai-pressure__fill"
            :style="{ width: `${pressureInfo.percent}%` }"
          ></span>
          <span
            class="ai-pressure__threshold"
            :style="{ left: `${pressureInfo.thresholdPercent}%` }"
          ></span>
        </div>
      </div>

      <!-- 任务规划进度条 -->
      <AiPlanBar :is-busy="isBusy" :steps="runtime.planSteps.value" />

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
          :available-checkpoint-ids="runtime.availableCheckpointIds.value"
          :is-busy="isBusy"
          :messages="runtime.activeConversation.value.messages"
          :paused-run="runtime.pausedRun.value"
          :pending-approval="runtime.pendingApproval.value"
          :pending-decision="runtime.pendingDecision.value"
          @compact-and-resume="runtime.compactAndResume()"
          @dismiss-paused="runtime.dismissPausedRun()"
          @resolve-approval="runtime.resolveApproval"
          @resolve-decision="runtime.resolveDecision"
          @restore-checkpoint="runtime.restoreCheckpoint"
          @resume-run="runtime.resumeRun()"
          @preview-patch="runtime.previewPatchProposal"
          @apply-patch="runtime.applyPatchProposal"
          @reject-patch="runtime.rejectPatchProposal"
        />

        <div
          v-if="runtime.lastError.value && !lastErrorAlreadyInCard"
          class="ai-inline-err"
          role="alert"
        >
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
        <div
          v-else-if="runtime.lastError.value && lastErrorAlreadyInCard"
          class="ai-inline-err ai-inline-err--compact"
        >
          <AiIcon name="triangle-alert" :size="13" />
          <span>如需调整服务商或密钥，请检查模型配置</span>
          <button
            type="button"
            class="ai-inline-err__action"
            @click="subView = 'settings'"
          >
            去配置
          </button>
        </div>
      </div>

      <!-- 底部悬浮胶囊输入舱（回到底部按钮锚定于 footer 顶部，避免遮挡） -->
      <footer class="ai-dock__footer">
        <button
          v-if="showScrollBottom && !composerMenuOpen"
          type="button"
          class="ai-scroll-btn"
          title="回到底部"
          aria-label="回到底部"
          @click="scrollToBottom(true)"
        >
          <AiIcon name="arrow-down" :size="14" />
        </button>

        <!-- 存储配额告警 -->
        <div
          v-if="runtime.storageWarning.value"
          class="ai-notice-pill is-warning"
          role="alert"
        >
          <AiIcon name="triangle-alert" :size="12" />
          <span class="ai-notice-pill__text">{{
            runtime.storageWarning.value
          }}</span>
          <button
            type="button"
            class="ai-notice-pill__close"
            aria-label="关闭存储提示"
            @click="runtime.dismissStorageWarning()"
          >
            <AiIcon name="x" :size="11" />
          </button>
        </div>

        <!-- 运行实时提示（压缩 / 自检 / 循环引导 / 技能） -->
        <div
          v-if="runtime.liveNotice.value"
          class="ai-notice-pill is-info"
          role="status"
        >
          <AiIcon name="info" :size="12" />
          <span class="ai-notice-pill__text">{{
            runtime.liveNotice.value
          }}</span>
          <button
            type="button"
            class="ai-notice-pill__close"
            aria-label="关闭提示"
            @click="runtime.dismissLiveNotice()"
          >
            <AiIcon name="x" :size="11" />
          </button>
        </div>

        <!-- 排队 / 插话待发送条 -->
        <div
          v-if="runtime.queuedInputs.value.length > 0"
          class="ai-queue-strip"
          aria-label="待发送队列"
        >
          <div
            v-for="item in runtime.queuedInputs.value"
            :key="item.id"
            class="ai-queue-item"
          >
            <span class="ai-queue-item__badge" :class="`is-${item.mode}`">
              {{ item.mode === 'steer' ? '插话' : '排队' }}
            </span>
            <span class="ai-queue-item__text" :title="item.content">
              {{ item.content }}
            </span>
            <button
              type="button"
              class="ai-queue-item__rm"
              title="取消此条"
              aria-label="取消排队消息"
              @click="runtime.cancelQueuedMessage(item.id)"
            >
              <AiIcon name="x" :size="11" />
            </button>
          </div>
        </div>

        <AiChatComposer
          ref="composerRef"
          v-model:menu-open="composerMenuOpen"
          :active-model="runtime.settings.value.activeModel"
          :active-provider-id="runtime.settings.value.activeProviderId"
          :available-models="availableModels"
          :disabled-skill-ids="runtime.disabledSkillIds.value"
          :is-busy="isBusy"
          :knowledge-base="runtime.knowledgeBase"
          :mode="runtime.settings.value.mode"
          :page-schema="designer.pageSchema"
          :provider-groups="configuredProviderGroups"
          :selected-node="designer.state.selectedNode"
          :skills="runtime.skills.value"
          :thinking-enabled="Boolean(runtime.settings.value.thinkingEnabled)"
          :thinking-mode="activeThinkingMode"
          :tools="enabledTools"
          :vault-locked="vaultIsLocked"
          @compact-context="runtime.compactConversation()"
          @create-conversation="
            runtime.createConversation();
            subView = 'none';
          "
          @followup="handleFollowup"
          @open-subview="subView = $event"
          @preview-page="designer.preview()"
          @send="handleSend"
          @steer="handleSteer"
          @stop="runtime.stopRun()"
          @undo-canvas="designer.revoke.undo()"
          @update-mode="handleModeChange"
          @update-model="handleModelQuickSelect"
          @update-provider-model="handleProviderModelSelect"
          @update-thinking="handleThinkingChange"
        />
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
        :disabled-skill-ids="runtime.disabledSkillIds.value"
        :runtime="runtime"
        :skills="runtime.skills.value"
        @close="subView = 'none'"
        @export-skill="(id, done) => done(runtime.exportSkillMarkdown(id))"
        @import-skill="(raw, done) => done(runtime.importSkillMarkdown(raw))"
        @remove-skill="(id, done) => done(runtime.removeUserSkill(id))"
        @toggle-skill="(id, enabled) => runtime.setSkillEnabled(id, enabled)"
        @upsert-skill="(skill, done) => done(runtime.upsertUserSkill(skill))"
      />
      <AiTraceDrawer
        v-if="subView === 'trace'"
        :runtime="runtime"
        @close="subView = 'none'"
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
.ai-status-chip.is-verifying .ai-status-dot,
.ai-status-chip.is-wrapping_up .ai-status-dot {
  background: var(--ai-primary);
}

.ai-status-chip.is-awaiting_approval .ai-status-dot,
.ai-status-chip.is-paused .ai-status-dot {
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
  padding: 16px 18px 20px;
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

.ai-dock__footer {
  position: relative;
  padding: 6px 12px 10px;
  flex-shrink: 0;
  background: var(--ai-surface);
}

.ai-pressure {
  flex-shrink: 0;
  padding: 5px 12px 4px;
  border-bottom: 1px solid var(--ai-border);
  background: var(--ai-surface-chrome);
}

.ai-pressure__row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 18px;
  font-size: 11px;
  color: var(--ai-text-muted);
}

.ai-pressure__label {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ai-pressure.is-warning .ai-pressure__label {
  color: var(--ai-warning);
  font-weight: 500;
}

.ai-pressure.is-danger .ai-pressure__label {
  color: var(--ai-danger);
  font-weight: 600;
}

.ai-pressure__badge {
  height: 16px;
  padding: 0 5px;
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  background: var(--ai-surface-subtle);
  color: var(--ai-text-secondary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ai-pressure__compact {
  margin-left: auto;
  height: 18px;
  padding: 0 6px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  border: 1px solid var(--ai-border);
  border-radius: 999px;
  background: var(--ai-surface);
  color: var(--ai-text-secondary);
  font-family: var(--ai-font-sans);
  font-size: 10.5px;
  cursor: pointer;
  white-space: nowrap;
  transition:
    border-color 0.14s var(--ai-ease),
    color 0.14s var(--ai-ease),
    background-color 0.14s var(--ai-ease);
}

.ai-pressure__compact:hover:not(:disabled) {
  border-color: var(--ai-primary-border);
  background: var(--ai-primary-soft);
  color: var(--ai-primary);
}

.ai-pressure__compact:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ai-pressure__track {
  position: relative;
  margin-top: 4px;
  height: 3px;
  border-radius: 999px;
  background: var(--ai-border);
  overflow: visible;
}

.ai-pressure__fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--ai-primary);
  transition:
    width 0.25s var(--ai-ease),
    background-color 0.2s var(--ai-ease);
}

.ai-pressure__threshold {
  position: absolute;
  top: -1px;
  bottom: -1px;
  width: 1.5px;
  border-radius: 1px;
  transform: translateX(-50%);
  background: var(--ai-text-muted);
  opacity: 0.72;
  pointer-events: none;
}

.ai-pressure.is-warning .ai-pressure__fill {
  background: var(--ai-warning);
}

.ai-pressure.is-danger .ai-pressure__fill {
  background: var(--ai-danger);
}

.ai-notice-pill {
  margin-bottom: 6px;
  padding: 5px 8px;
  display: flex;
  align-items: center;
  gap: 6px;
  border-radius: var(--ai-radius-sm);
  font-size: 11px;
  line-height: 1.35;
}

.ai-notice-pill.is-info {
  border: 1px solid var(--ai-border);
  background: var(--ai-surface-chrome);
  color: var(--ai-text-secondary);
}

.ai-notice-pill.is-warning {
  border: 1px solid var(--ai-warning-border);
  background: var(--ai-warning-soft);
  color: var(--ai-warning);
}

.ai-notice-pill__text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-notice-pill__close {
  width: 16px;
  height: 16px;
  padding: 0;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: currentColor;
  opacity: 0.7;
  cursor: pointer;
}

.ai-notice-pill__close:hover {
  opacity: 1;
  background: color-mix(in oklch, currentColor 12%, transparent);
}

.ai-queue-strip {
  margin-bottom: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ai-queue-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-sm);
  background: var(--ai-surface-chrome);
  font-size: 11.5px;
}

.ai-queue-item__badge {
  height: 16px;
  padding: 0 5px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 500;
}

.ai-queue-item__badge.is-steer {
  background: var(--ai-primary-soft);
  color: var(--ai-primary);
}

.ai-queue-item__badge.is-followup {
  background: var(--ai-surface-subtle);
  color: var(--ai-text-secondary);
}

.ai-queue-item__text {
  flex: 1;
  min-width: 0;
  color: var(--ai-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-queue-item__rm {
  width: 18px;
  height: 18px;
  padding: 0;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--ai-text-muted);
  cursor: pointer;
}

.ai-queue-item__rm:hover {
  background: var(--ai-danger-soft);
  color: var(--ai-danger);
}

.ai-scroll-btn {
  position: absolute;
  right: 18px;
  bottom: calc(100% + 10px);
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  border: 1px solid var(--ai-border);
  background: var(--ai-surface-popover);
  color: var(--ai-text-secondary);
  box-shadow: var(--ai-shadow-popover);
  cursor: pointer;
  z-index: 10;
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
