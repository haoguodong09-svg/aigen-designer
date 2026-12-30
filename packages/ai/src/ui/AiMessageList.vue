<script lang="ts" setup>
import type {
  AgentStopReason,
  AiContextRefKind,
  CanonicalMessage,
  UserDecisionRecord,
  UserDecisionRequest,
  UserDecisionResponse,
} from '@aigen-designer/types';

import type { ApprovalRequest, ApprovalResponse } from '../harness/types';

import { computed, ref } from 'vue';

import AiPatchPreviewCard from './AiPatchPreviewCard.vue';
import AiDecisionPanel from './components/AiDecisionPanel.vue';
import AiIcon from './components/AiIcon.vue';
import AiMarkdown from './components/AiMarkdown.vue';
import AiTurnSteps from './components/AiTurnSteps.vue';
import { groupMessagesIntoTurns } from './turnGrouper';

const props = defineProps<{
  availableCheckpointIds?: Set<string>;
  isBusy?: boolean;
  messages: CanonicalMessage[];
  pausedRun?: null | { reason: AgentStopReason; summary: string };
  pendingApproval: ApprovalRequest | null;
  pendingDecision?: null | UserDecisionRequest;
}>();

const emit = defineEmits<{
  (e: 'applyPatch', messageId: string): void;
  (e: 'compactAndResume'): void;
  (e: 'dismissPaused'): void;
  (e: 'previewPatch', messageId: string): void;
  (e: 'rejectPatch', messageId: string): void;
  (e: 'resolveApproval', decision: ApprovalResponse, note?: string): void;
  (e: 'resolveDecision', response: UserDecisionResponse): void;
  (e: 'restoreCheckpoint', checkpointId: string): void;
  (e: 'resumeRun'): void;
}>();

function isCheckpointAvailable(checkpointId: string): boolean {
  if (!props.availableCheckpointIds) return true;
  return props.availableCheckpointIds.has(checkpointId);
}

const PAUSE_TITLES: Record<AgentStopReason, string> = {
  aborted: '已中止执行',
  budget_exhausted: '已达到本段执行预算',
  end_turn: '已完成',
  error: '执行异常中断',
  loop_detected: '检测到重复调用，已暂停',
  stalled: '连续多轮无新进展，已暂停',
};

const REF_KIND_ICONS: Record<AiContextRefKind, string> = {
  component: 'box',
  method: 'code-2',
  node: 'layers',
  rule: 'zap',
  skill: 'sparkles',
  tool: 'wrench',
  var: 'database',
};

const turns = computed(() =>
  groupMessagesIntoTurns(props.messages, Boolean(props.isBusy)),
);

const showWaitingIndicator = computed(() => {
  if (!props.isBusy || props.pendingApproval || props.pendingDecision) {
    return false;
  }
  const lastTurn = turns.value.at(-1);
  if (!lastTurn || lastTurn.type === 'user') return true;
  return lastTurn.steps.length === 0 && !lastTurn.finalMessage;
});

const copiedTurnId = ref<null | string>(null);
const showDenyInput = ref(false);
const denyNote = ref('');

function submitDenyWithNote() {
  const note = denyNote.value.trim();
  emit('resolveApproval', 'deny', note || undefined);
  denyNote.value = '';
  showDenyInput.value = false;
}

function handleDenyKeydown(event: KeyboardEvent) {
  if (event.isComposing) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    showDenyInput.value = false;
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    submitDenyWithNote();
  }
}

function formatDecisionSummary(record: UserDecisionRecord): string[] {
  const { request, response } = record;
  if (response.action === 'skip') return ['已跳过此决策'];
  if (response.action === 'cancel') return ['已取消'];
  const lines: string[] = [];
  for (const q of request.questions) {
    const val = response.answers[q.id];
    const formatted = Array.isArray(val) ? val.join('、') : val;
    if (formatted) {
      lines.push(q.header ? `${q.header}：${formatted}` : formatted);
    }
  }
  if (lines.length === 0 && response.customText) {
    lines.push(response.customText);
  }
  return lines.length > 0 ? lines : ['已确认'];
}

async function copyMessageText(text: string, id: string) {
  try {
    await navigator.clipboard.writeText(text);
    copiedTurnId.value = id;
    window.setTimeout(() => {
      if (copiedTurnId.value === id) copiedTurnId.value = null;
    }, 1500);
  } catch {
    // ignore
  }
}
</script>

<template>
  <div class="ai-timeline">
    <template v-for="turn in turns" :key="turn.id">
      <!-- 用户消息（无边框柔和圆角胶囊） -->
      <div v-if="turn.type === 'user'" class="ai-msg ai-msg--user">
        <div
          v-if="turn.message.contextRefs?.length"
          class="ai-msg__refs"
          aria-label="引用的上下文"
        >
          <span
            v-for="refItem in turn.message.contextRefs"
            :key="refItem.annotationId || `${refItem.kind}:${refItem.id}`"
            class="ai-msg__ref-chip"
            :class="{ 'is-annotation': Boolean(refItem.note) }"
            :title="
              refItem.note
                ? `${refItem.label}${refItem.subtitle ? ` (${refItem.subtitle})` : ''}：${refItem.note}`
                : refItem.subtitle || refItem.label
            "
          >
            <AiIcon
              :name="REF_KIND_ICONS[refItem.kind]"
              :size="11"
              class="ai-msg__ref-icon"
            />
            <span class="ai-msg__ref-label">{{ refItem.label }}</span>
            <span v-if="refItem.note" class="ai-msg__ref-note">{{
              refItem.note
            }}</span>
          </span>
        </div>
        <div class="ai-msg__user-bubble">{{ turn.message.content }}</div>
      </div>

      <!-- 助手回合（标准 Harness 单一轨迹 + 最终回答 + 统一页脚） -->
      <article v-else class="ai-turn">
        <AiTurnSteps
          v-if="turn.steps.length > 0"
          :is-active="turn.isActive"
          :stats="turn.stepStats"
          :steps="turn.steps"
        />

        <!-- 决策回执紧随执行轨迹、位于最终答复之前 -->
        <template
          v-for="card in turn.inlineCards.filter((c) => c.userDecision)"
          :key="`decision_${card.id}`"
        >
          <div
            v-if="card.userDecision"
            class="ai-decision-receipt"
            :class="`is-${card.userDecision.response.action}`"
          >
            <AiIcon
              :name="
                card.userDecision.response.action === 'submit'
                  ? 'circle-check'
                  : 'info'
              "
              :size="13"
              class="ai-decision-receipt__icon"
            />
            <div class="ai-decision-receipt__body">
              <span class="ai-decision-receipt__title">
                {{
                  card.userDecision.response.action === 'submit'
                    ? '已确认决策'
                    : card.userDecision.response.action === 'skip'
                      ? '已跳过决策'
                      : '已取消决策'
                }}
              </span>
              <span
                v-for="(line, lineIdx) in formatDecisionSummary(
                  card.userDecision,
                )"
                :key="lineIdx"
                class="ai-decision-receipt__line"
              >
                {{ line }}
              </span>
            </div>
          </div>
        </template>

        <!-- 最终回答正文 -->
        <div v-if="turn.finalMessage?.content" class="ai-turn__answer">
          <AiMarkdown :content="turn.finalMessage.content" />
        </div>

        <!-- 始终可见的错误提示卡与 Patch 预览卡 -->
        <template
          v-for="card in turn.inlineCards.filter((c) => c.error || c.patch)"
          :key="`card_${card.id}`"
        >
          <div v-if="card.error" class="ai-error-card" role="alert">
            <AiIcon name="circle-x" :size="14" class="ai-error-card__icon" />
            <div class="ai-error-card__content">
              <div class="ai-error-card__title">
                请求未能完成<span v-if="card.error.status">
                  （HTTP {{ card.error.status }}）
                </span>
              </div>
              <div class="ai-error-card__desc">
                {{ card.error.message }}
              </div>
            </div>
          </div>

          <AiPatchPreviewCard
            v-if="card.patch"
            :proposal="card.patch"
            @preview="emit('previewPatch', card.id)"
            @apply="emit('applyPatch', card.id)"
            @reject="emit('rejectPatch', card.id)"
          />
        </template>

        <!-- 统一 Turn Footer（复制最终回答 + 整轮回滚） -->
        <div
          v-if="
            !turn.isActive && (turn.finalMessage?.content || turn.checkpointId)
          "
          class="ai-turn__footer"
        >
          <button
            v-if="turn.finalMessage?.content"
            type="button"
            class="ai-action-chip"
            title="复制回复"
            @click="copyMessageText(turn.finalMessage.content, turn.id)"
          >
            <AiIcon
              :name="copiedTurnId === turn.id ? 'check' : 'copy'"
              :size="13"
            />
            <span>{{ copiedTurnId === turn.id ? '已复制' : '复制' }}</span>
          </button>
          <button
            v-if="turn.checkpointId"
            type="button"
            class="ai-action-chip"
            :class="{
              'is-disabled': !isCheckpointAvailable(turn.checkpointId),
            }"
            :disabled="!isCheckpointAvailable(turn.checkpointId)"
            :title="
              isCheckpointAvailable(turn.checkpointId)
                ? '将画布还原到此轮修改前'
                : '快照已过期'
            "
            @click="
              isCheckpointAvailable(turn.checkpointId) &&
              emit('restoreCheckpoint', turn.checkpointId)
            "
          >
            <AiIcon name="undo-2" :size="13" />
            <span>{{
              isCheckpointAvailable(turn.checkpointId)
                ? '回滚至修改前'
                : '快照已过期'
            }}</span>
          </button>
        </div>
      </article>
    </template>

    <!-- 首 token / 启动阶段等待指示 -->
    <div v-if="showWaitingIndicator" class="ai-thinking-indicator">
      <AiIcon name="loader-circle" :size="13" spin />
      <span>正在处理…</span>
    </div>

    <!-- 人机协作决策确认面板（ask_user） -->
    <AiDecisionPanel
      v-if="pendingDecision"
      :request="pendingDecision"
      @resolve="emit('resolveDecision', $event)"
    />

    <!-- 审批门禁卡片 -->
    <div
      v-if="pendingApproval"
      class="ai-approval"
      :class="`is-${pendingApproval.impact.riskLevel}`"
      role="alertdialog"
      aria-label="操作确认"
    >
      <div class="ai-approval__head">
        <AiIcon
          :name="
            pendingApproval.impact.riskLevel === 'destructive'
              ? 'triangle-alert'
              : 'shield-check'
          "
          :size="15"
          class="ai-approval__icon"
        />
        <div class="ai-approval__titles">
          <span class="ai-approval__badge">
            {{
              pendingApproval.impact.riskLevel === 'destructive'
                ? '危险操作确认'
                : '写入操作确认'
            }}
          </span>
          <strong class="ai-approval__headline">
            {{ pendingApproval.impact.headline }}
          </strong>
        </div>
      </div>

      <ul class="ai-approval__details">
        <li v-for="(line, i) in pendingApproval.impact.details" :key="i">
          {{ line }}
        </li>
      </ul>

      <div v-if="showDenyInput" class="ai-approval__deny-box">
        <input
          v-model="denyNote"
          type="text"
          class="ai-approval__deny-input ai-no-ring"
          placeholder="可选：说明替代方案，例如「改为隐藏，不要删除」（Enter 发送）"
          @keydown="handleDenyKeydown"
        />
      </div>

      <div class="ai-approval__actions">
        <template v-if="!showDenyInput">
          <button
            type="button"
            class="btn-primary"
            @click="emit('resolveApproval', 'allow-once')"
          >
            允许本次
          </button>
          <button
            type="button"
            class="btn-ghost"
            @click="emit('resolveApproval', 'allow-session')"
          >
            本会话允许
          </button>
          <button
            v-if="pendingApproval.impact.riskLevel === 'destructive'"
            type="button"
            class="btn-ghost"
            title="本会话内自动允许所有删除/清空类操作，避免重复弹窗"
            @click="emit('resolveApproval', 'allow-risk-session')"
          >
            本会话允许删除类
          </button>
          <button
            type="button"
            class="btn-ghost"
            title="拒绝并补充替代说明"
            @click="showDenyInput = true"
          >
            改方案
          </button>
          <button
            type="button"
            class="btn-danger"
            @click="emit('resolveApproval', 'deny')"
          >
            拒绝
          </button>
        </template>
        <template v-else>
          <button
            type="button"
            class="btn-danger"
            style="margin-left: 0"
            @click="submitDenyWithNote"
          >
            确认拒绝并反馈
          </button>
          <button
            type="button"
            class="btn-ghost"
            @click="
              showDenyInput = false;
              denyNote = '';
            "
          >
            取消
          </button>
        </template>
      </div>
    </div>

    <!-- 预算触顶 / 停滞 / 重复调用 断点续跑卡片 -->
    <div
      v-if="pausedRun && !isBusy"
      class="ai-paused-card"
      role="status"
      aria-label="任务已暂停"
    >
      <div class="ai-paused-card__head">
        <AiIcon name="info" :size="14" class="ai-paused-card__icon" />
        <strong>{{ PAUSE_TITLES[pausedRun.reason] }}</strong>
      </div>
      <div class="ai-paused-card__desc">{{ pausedRun.summary }}</div>
      <div
        v-if="pausedRun.reason === 'budget_exhausted'"
        class="ai-paused-card__hint"
      >
        执行预算按本段多轮累计未缓存消耗统计，与单次请求上下文窗口独立；可先压缩历史上下文再续跑。
      </div>
      <div class="ai-paused-card__actions">
        <button type="button" class="btn-primary" @click="emit('resumeRun')">
          继续执行
        </button>
        <button
          v-if="pausedRun.reason === 'budget_exhausted'"
          type="button"
          class="btn-ghost"
          @click="emit('compactAndResume')"
        >
          压缩后继续
        </button>
        <button type="button" class="btn-ghost" @click="emit('dismissPaused')">
          忽略
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ai-timeline {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.ai-msg--user {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.ai-msg__refs {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px;
  max-width: 90%;
}

.ai-msg__ref-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  border: 1px solid var(--ai-chip-border);
  background: var(--ai-chip-bg);
  color: var(--ai-text-secondary);
  font-size: 10.5px;
  font-weight: 500;
}

.ai-msg__ref-chip.is-annotation {
  height: auto;
  min-height: 22px;
  max-width: 100%;
  padding: 3px 8px;
  border-radius: 8px;
  align-items: flex-start;
  line-height: 1.35;
  border-color: var(--ai-primary-border);
  background: var(--ai-primary-soft);
  color: var(--ai-text-secondary);
}

.ai-msg__ref-chip.is-annotation .ai-msg__ref-icon {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--ai-primary);
}

.ai-msg__ref-chip.is-annotation .ai-msg__ref-label {
  font-weight: 600;
  color: var(--ai-primary);
  flex-shrink: 0;
}

.ai-msg__ref-note {
  color: var(--ai-text-secondary);
  word-break: break-word;
  white-space: pre-wrap;
}

.ai-msg__user-bubble {
  max-width: 86%;
  padding: 9px 14px;
  border-radius: 18px;
  background: var(--ai-bubble-user-bg);
  border: 0;
  color: var(--ai-text);
  font-size: 13.5px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}

.ai-turn {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ai-turn__answer {
  padding-inline: 2px;
}

.ai-error-card {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--ai-radius-lg);
  border: 1px solid var(--ai-danger-border);
  background: var(--ai-danger-soft);
  color: var(--ai-danger);
  font-size: 12.5px;
}

.ai-error-card__icon {
  margin-top: 2px;
}

.ai-error-card__content {
  min-width: 0;
}

.ai-error-card__title {
  font-weight: 600;
}

.ai-error-card__desc {
  margin-top: 2px;
  word-break: break-word;
  line-height: 1.5;
}

.ai-turn__footer {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-top: -2px;
  opacity: 0.68;
  transition: opacity 0.14s var(--ai-ease);
}

.ai-turn:hover .ai-turn__footer,
.ai-turn__footer:focus-within {
  opacity: 1;
}

.ai-action-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--ai-radius-sm);
  background: transparent;
  color: var(--ai-text-muted);
  font-size: 11.5px;
  cursor: pointer;
  transition:
    background-color 0.14s var(--ai-ease),
    color 0.14s var(--ai-ease);
}

.ai-action-chip:hover:not(:disabled) {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}

.ai-action-chip:disabled,
.ai-action-chip.is-disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.ai-thinking-indicator {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 4px;
  font-size: 12.5px;
  color: var(--ai-text-muted);
}

.ai-approval {
  padding: 12px;
  border-radius: var(--ai-radius-lg);
  border: 1px solid var(--ai-warning-border);
  background: var(--ai-warning-soft);
  font-size: 12px;
}

.ai-approval.is-destructive {
  border-color: var(--ai-danger-border);
  background: var(--ai-danger-soft);
}

.ai-approval__head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.ai-approval__icon {
  margin-top: 2px;
  color: var(--ai-warning);
}

.ai-approval.is-destructive .ai-approval__icon {
  color: var(--ai-danger);
}

.ai-approval__titles {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ai-approval__badge {
  font-size: 11px;
  font-weight: 500;
  color: var(--ai-text-muted);
}

.ai-approval__headline {
  font-size: 12.5px;
  color: var(--ai-text);
}

.ai-approval__details {
  margin: 8px 0 10px 22px;
  padding: 0;
  color: var(--ai-text-secondary);
  line-height: 1.5;
}

.ai-approval__actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding-left: 22px;
}

.ai-approval__deny-box {
  margin: 0 0 8px 22px;
}

.ai-approval__deny-input {
  width: 100%;
  height: 30px;
  padding: 0 9px;
  border-radius: var(--ai-radius-sm);
  border: 1px solid var(--ai-border-strong);
  background: var(--ai-surface);
  color: var(--ai-text);
  font-size: 12px;
  box-sizing: border-box;
  outline: none !important;
}

.ai-approval__deny-input:focus {
  border-color: var(--ai-primary);
  box-shadow: 0 0 0 2px color-mix(in oklch, var(--ai-primary) 16%, transparent);
}

.ai-decision-receipt {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 8px 10px;
  border-radius: var(--ai-radius-md);
  border: 1px solid var(--ai-border);
  background: var(--ai-surface-chrome);
  font-size: 12px;
  color: var(--ai-text-secondary);
}

.ai-decision-receipt.is-submit .ai-decision-receipt__icon {
  color: var(--ai-success);
  margin-top: 2px;
  flex-shrink: 0;
}

.ai-decision-receipt:not(.is-submit) .ai-decision-receipt__icon {
  color: var(--ai-text-muted);
  margin-top: 2px;
  flex-shrink: 0;
}

.ai-decision-receipt__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ai-decision-receipt__title {
  font-size: 11px;
  font-weight: 600;
  color: var(--ai-text-muted);
}

.ai-decision-receipt__line {
  color: var(--ai-text);
  line-height: 1.45;
  word-break: break-word;
}

.btn-primary,
.btn-ghost,
.btn-danger {
  height: 28px;
  padding: 0 11px;
  border-radius: var(--ai-radius-sm);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.btn-primary {
  border: 1px solid var(--ai-primary);
  background: var(--ai-primary);
  color: var(--ai-primary-fg);
}

.btn-ghost {
  border: 1px solid var(--ai-border);
  background: var(--ai-surface);
  color: var(--ai-text);
}

.btn-danger {
  margin-left: auto;
  border: 1px solid var(--ai-danger-border);
  background: var(--ai-surface);
  color: var(--ai-danger);
}

.ai-paused-card {
  padding: 11px 12px;
  border-radius: var(--ai-radius-lg);
  border: 1px solid var(--ai-warning-border);
  background: var(--ai-warning-soft);
  font-size: 12px;
}

.ai-paused-card__head {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--ai-text);
}

.ai-paused-card__icon {
  color: var(--ai-warning);
}

.ai-paused-card__desc {
  margin: 5px 0 6px;
  color: var(--ai-text-secondary);
  line-height: 1.45;
}

.ai-paused-card__hint {
  margin: 0 0 9px;
  font-size: 11px;
  color: var(--ai-text-muted);
  line-height: 1.45;
}

.ai-paused-card__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
</style>
