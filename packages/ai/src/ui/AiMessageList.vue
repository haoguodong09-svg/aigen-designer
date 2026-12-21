<script lang="ts" setup>
import type { CanonicalMessage } from '@aigen-designer/types';

import type { ApprovalRequest, ApprovalResponse } from '../harness/types';

import { computed, ref } from 'vue';

import AiPatchPreviewCard from './AiPatchPreviewCard.vue';
import AiIcon from './components/AiIcon.vue';
import AiMarkdown from './components/AiMarkdown.vue';

const props = defineProps<{
  isBusy?: boolean;
  messages: CanonicalMessage[];
  pendingApproval: ApprovalRequest | null;
}>();

const emit = defineEmits<{
  (e: 'applyPatch', messageId: string): void;
  (e: 'previewPatch', messageId: string): void;
  (e: 'rejectPatch', messageId: string): void;
  (e: 'resolveApproval', decision: ApprovalResponse): void;
  (e: 'restoreCheckpoint', checkpointId: string): void;
}>();

const TOOL_LABELS: Record<string, string> = {
  add_node: '新增组件节点',
  delete_method: '删除页面方法',
  delete_node: '删除组件节点',
  delete_var: '删除状态变量',
  designer_command: '执行设计器指令',
  get_component_detail: '读取组件详情',
  get_methods: '读取页面方法',
  get_node_schema: '读取节点结构',
  get_page_overview: '读取页面概览',
  get_selected_node: '读取选中节点',
  get_vars: '读取状态变量',
  move_node: '移动组件位置',
  select_node: '选中画布节点',
  update_node_props: '更新节点属性',
  update_page_meta: '更新页面设置',
  update_plan: '更新任务规划',
  upsert_method: '保存页面方法',
  upsert_reactive_rule: '保存联动规则',
  upsert_var: '保存状态变量',
  get_component_list: '查询可用组件',
};

type TimelineItem =
  | {
      hasError: boolean;
      id: string;
      tools: CanonicalMessage[];
      totalMs: number;
      type: 'tool-group';
    }
  | { id: string; message: CanonicalMessage; type: 'message' };

/**
 * 将连续的工具执行消息聚合成清爽的可折叠步骤时间轴
 */
const timeline = computed<TimelineItem[]>(() => {
  const result: TimelineItem[] = [];
  let i = 0;

  while (i < props.messages.length) {
    const msg = props.messages[i];
    if (msg.role === 'tool') {
      const group: CanonicalMessage[] = [];
      let totalMs = 0;
      let hasError = false;
      while (i < props.messages.length && props.messages[i].role === 'tool') {
        const toolMsg = props.messages[i];
        group.push(toolMsg);
        totalMs += toolMsg.toolDurationMs ?? 0;
        if (toolMsg.toolError) hasError = true;
        i += 1;
      }
      result.push({
        hasError,
        id: `tg_${group[0].id}`,
        tools: group,
        totalMs,
        type: 'tool-group',
      });
      continue;
    }

    // 跳过仅用于承载 toolCalls 且无正文/思考/错误的空占位 assistant 消息
    if (
      msg.role === 'assistant' &&
      !msg.content &&
      !msg.reasoningContent &&
      !msg.error &&
      !msg.patch &&
      !msg.checkpointId
    ) {
      i += 1;
      continue;
    }

    result.push({ id: msg.id, message: msg, type: 'message' });
    i += 1;
  }

  return result;
});

const expandedReasoning = ref(new Set<string>());
const expandedGroups = ref(new Set<string>());
const expandedToolItems = ref(new Set<string>());
const copiedMsgId = ref<null | string>(null);

function toggleSet(target: Set<string>, id: string) {
  if (target.has(id)) target.delete(id);
  else target.add(id);
}

function getToolLabel(name?: string): string {
  if (!name) return '执行工具';
  return TOOL_LABELS[name] ?? name;
}

function formatJsonPretty(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

async function copyMessageText(text: string, id: string) {
  try {
    await navigator.clipboard.writeText(text);
    copiedMsgId.value = id;
    window.setTimeout(() => {
      if (copiedMsgId.value === id) copiedMsgId.value = null;
    }, 1500);
  } catch {
    // ignore
  }
}
</script>

<template>
  <div class="ai-timeline">
    <template v-for="item in timeline" :key="item.id">
      <!-- 聚合工具执行时间轴 -->
      <div
        v-if="item.type === 'tool-group'"
        class="ai-tool-group"
        :class="{ 'has-error': item.hasError }"
      >
        <button
          type="button"
          class="ai-tool-group__head"
          :aria-expanded="expandedGroups.has(item.id)"
          @click="toggleSet(expandedGroups, item.id)"
        >
          <AiIcon
            :name="item.hasError ? 'triangle-alert' : 'circle-check'"
            :size="13"
            class="ai-tool-group__status"
          />
          <span class="ai-tool-group__label">
            已执行 {{ item.tools.length }} 项操作
          </span>
          <span class="ai-tool-group__meta">{{ item.totalMs }}ms</span>
          <AiIcon
            :name="
              expandedGroups.has(item.id) ? 'chevron-down' : 'chevron-right'
            "
            :size="12"
            class="ai-tool-group__caret"
          />
        </button>

        <div v-if="expandedGroups.has(item.id)" class="ai-tool-group__rail">
          <div
            v-for="t in item.tools"
            :key="t.id"
            class="ai-tool-step"
            :class="{ 'is-error': t.toolError }"
          >
            <button
              type="button"
              class="ai-tool-step__head"
              @click="toggleSet(expandedToolItems, t.id)"
            >
              <span class="ai-tool-step__dot"></span>
              <span class="ai-tool-step__name">{{
                getToolLabel(t.toolName)
              }}</span>
              <code class="ai-tool-step__code">{{ t.toolName }}</code>
              <span
                v-if="t.toolDurationMs !== undefined"
                class="ai-tool-step__time"
              >
                {{ t.toolDurationMs }}ms
              </span>
            </button>
            <pre
              v-if="expandedToolItems.has(t.id)"
              class="ai-tool-step__body"
              v-text="formatJsonPretty(t.content)"
            ></pre>
          </div>
        </div>
      </div>

      <!-- 用户消息 -->
      <div v-else-if="item.message.role === 'user'" class="ai-msg ai-msg--user">
        <div class="ai-msg__user-bubble">{{ item.message.content }}</div>
      </div>

      <!-- 助手消息 -->
      <article
        v-else-if="item.message.role === 'assistant'"
        class="ai-msg ai-msg--assistant"
      >
        <!-- 思考折叠块 -->
        <div v-if="item.message.reasoningContent" class="ai-reasoning">
          <button
            type="button"
            class="ai-reasoning__head"
            :aria-expanded="expandedReasoning.has(item.message.id)"
            @click="toggleSet(expandedReasoning, item.message.id)"
          >
            <AiIcon name="bot" :size="12" />
            <span>思考过程</span>
            <AiIcon
              :name="
                expandedReasoning.has(item.message.id)
                  ? 'chevron-down'
                  : 'chevron-right'
              "
              :size="12"
            />
          </button>
          <div
            v-if="expandedReasoning.has(item.message.id)"
            class="ai-reasoning__body"
          >
            {{ item.message.reasoningContent }}
          </div>
        </div>

        <!-- 正文 Markdown -->
        <AiMarkdown
          v-if="item.message.content"
          :content="item.message.content"
        />

        <!-- 错误提示卡 -->
        <div v-if="item.message.error" class="ai-error-card" role="alert">
          <AiIcon name="circle-x" :size="14" class="ai-error-card__icon" />
          <div class="ai-error-card__content">
            <div class="ai-error-card__title">
              请求未能完成<span v-if="item.message.error.status">
                （HTTP {{ item.message.error.status }}）
              </span>
            </div>
            <div class="ai-error-card__desc">
              {{ item.message.error.message }}
            </div>
          </div>
        </div>

        <!-- Schema Patch 变更卡 -->
        <AiPatchPreviewCard
          v-if="item.message.patch"
          :proposal="item.message.patch"
          @preview="emit('previewPatch', item.message.id)"
          @apply="emit('applyPatch', item.message.id)"
          @reject="emit('rejectPatch', item.message.id)"
        />

        <!-- 底部轻量动作行 -->
        <div
          v-if="item.message.content || item.message.checkpointId"
          class="ai-msg__actions"
        >
          <button
            v-if="item.message.content"
            type="button"
            class="ai-action-chip"
            title="复制回复"
            @click="copyMessageText(item.message.content, item.message.id)"
          >
            <AiIcon
              :name="copiedMsgId === item.message.id ? 'check' : 'copy'"
              :size="12"
            />
            <span>{{
              copiedMsgId === item.message.id ? '已复制' : '复制'
            }}</span>
          </button>
          <button
            v-if="item.message.checkpointId"
            type="button"
            class="ai-action-chip"
            title="将画布还原到此轮修改前"
            @click="emit('restoreCheckpoint', item.message.checkpointId!)"
          >
            <AiIcon name="undo-2" :size="12" />
            <span>回滚至修改前</span>
          </button>
        </div>
      </article>
    </template>

    <!-- 流式等待指示 -->
    <div v-if="isBusy && !pendingApproval" class="ai-thinking-indicator">
      <AiIcon name="loader-circle" :size="13" spin />
      <span>正在处理…</span>
    </div>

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

      <div class="ai-approval__actions">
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
          type="button"
          class="btn-danger"
          @click="emit('resolveApproval', 'deny')"
        >
          拒绝
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ai-timeline {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ai-msg--user {
  display: flex;
  justify-content: flex-end;
}

.ai-msg__user-bubble {
  max-width: 88%;
  padding: 8px 12px;
  border-radius: 10px 10px 3px 10px;
  background: var(--ai-primary-soft);
  border: 1px solid var(--ai-primary-border);
  color: var(--ai-text);
  font-size: 13px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}

.ai-msg--assistant {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ai-reasoning {
  border-left: 2px solid var(--ai-border);
  padding-left: 10px;
}

.ai-reasoning__head {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0;
  border: 0;
  background: transparent;
  font-size: 11.5px;
  color: var(--ai-text-muted);
  cursor: pointer;
}

.ai-reasoning__head:hover {
  color: var(--ai-text);
}

.ai-reasoning__body {
  margin-top: 5px;
  font-size: 12px;
  line-height: 1.55;
  color: var(--ai-text-muted);
  white-space: pre-wrap;
}

.ai-tool-group {
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  background: var(--ai-surface-chrome);
  overflow: hidden;
}

.ai-tool-group.has-error {
  border-color: var(--ai-danger-border);
}

.ai-tool-group__head {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  display: flex;
  align-items: center;
  gap: 7px;
  border: 0;
  background: transparent;
  color: var(--ai-text-secondary);
  font-size: 12px;
  cursor: pointer;
}

.ai-tool-group__head:hover {
  background: var(--ai-surface-hover);
}

.ai-tool-group__status {
  color: var(--ai-success);
}

.ai-tool-group.has-error .ai-tool-group__status {
  color: var(--ai-danger);
}

.ai-tool-group__label {
  font-weight: 500;
  color: var(--ai-text);
}

.ai-tool-group__meta {
  margin-left: auto;
  font-size: 11px;
  font-family: var(--ai-font-mono);
  color: var(--ai-text-muted);
  font-variant-numeric: tabular-nums;
}

.ai-tool-group__caret {
  color: var(--ai-text-muted);
}

.ai-tool-group__rail {
  margin: 0 10px 8px 16px;
  padding-left: 10px;
  border-left: 1px solid var(--ai-border);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ai-tool-step__head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border: 0;
  border-radius: var(--ai-radius-xs);
  background: transparent;
  font-size: 11.5px;
  color: var(--ai-text-secondary);
  cursor: pointer;
  text-align: left;
}

.ai-tool-step__head:hover {
  background: var(--ai-surface-hover);
}

.ai-tool-step__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ai-success);
  flex-shrink: 0;
}

.ai-tool-step.is-error .ai-tool-step__dot {
  background: var(--ai-danger);
}

.ai-tool-step__name {
  color: var(--ai-text);
}

.ai-tool-step__code {
  font-family: var(--ai-font-mono);
  font-size: 10.5px;
  color: var(--ai-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-tool-step__time {
  margin-left: auto;
  font-size: 10.5px;
  font-family: var(--ai-font-mono);
  color: var(--ai-text-muted);
  font-variant-numeric: tabular-nums;
}

.ai-tool-step__body {
  margin: 4px 0 4px 12px;
  padding: 8px;
  max-height: 150px;
  overflow: auto;
  border-radius: var(--ai-radius-sm);
  border: 1px solid var(--ai-border);
  background: var(--ai-surface);
  font-family: var(--ai-font-mono);
  font-size: 11px;
  line-height: 1.45;
}

.ai-error-card {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 11px;
  border-radius: var(--ai-radius-md);
  border: 1px solid var(--ai-danger-border);
  background: var(--ai-danger-soft);
  color: var(--ai-danger);
  font-size: 12px;
}

.ai-error-card__icon {
  margin-top: 1px;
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
  line-height: 1.45;
}

.ai-msg__actions {
  display: flex;
  align-items: center;
  gap: 4px;
  opacity: 0.72;
  transition: opacity 0.14s var(--ai-ease);
}

.ai-msg--assistant:hover .ai-msg__actions,
.ai-msg__actions:focus-within {
  opacity: 1;
}

.ai-action-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 7px;
  border: 0;
  border-radius: var(--ai-radius-xs);
  background: transparent;
  color: var(--ai-text-muted);
  font-size: 11px;
  cursor: pointer;
}

.ai-action-chip:hover {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}

.ai-thinking-indicator {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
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
  gap: 6px;
  padding-left: 22px;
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
</style>
