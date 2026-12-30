<script lang="ts" setup>
import type { TurnStep, TurnStepStats } from '../turnGrouper';

import { computed, ref } from 'vue';

import { getToolLabel } from '../turnGrouper';
import AiIcon from './AiIcon.vue';

defineOptions({ name: 'AiTurnSteps' });

const props = defineProps<{
  isActive?: boolean;
  stats: TurnStepStats;
  steps: TurnStep[];
}>();

const expanded = ref(false);
const expandedItems = ref(new Set<string>());

function toggleItem(id: string) {
  const next = new Set(expandedItems.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expandedItems.value = next;
}

function formatJsonPretty(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function formatDuration(ms: number, skipped = false, errored = false): string {
  if (skipped && ms <= 0) return '—';
  if (errored && ms <= 0) return '0ms';
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 1) return '<1ms';
  return `${Math.round(ms * 10) / 10}ms`;
}

const summaryText = computed(() => {
  const { latestLabel, reasoningCount, toolCount } = props.stats;
  if (props.isActive) {
    if (latestLabel) {
      return toolCount > 0
        ? `正在执行 · ${latestLabel}（已完成 ${toolCount} 步）`
        : latestLabel;
    }
    return '正在思考与规划…';
  }

  if (toolCount > 0 && reasoningCount > 0) {
    return `已思考并执行 ${toolCount} 项操作`;
  }
  if (toolCount > 0) {
    return `已执行 ${toolCount} 项操作`;
  }
  if (reasoningCount > 0) {
    return '思考过程';
  }
  return `已处理 ${props.steps.length} 个步骤`;
});

const rejectedBadgeText = computed(() => {
  const { rejectedCount, rejectedWithNoteCount } = props.stats;
  if (rejectedCount <= 0) return '';
  if (rejectedWithNoteCount === rejectedCount) {
    return rejectedCount > 1 ? `已改方案 ${rejectedCount} 项` : '已改方案';
  }
  return `${rejectedCount} 项已拒绝`;
});

const allToolsSkipped = computed(
  () =>
    props.stats.toolCount > 0 &&
    props.stats.rejectedCount === props.stats.toolCount,
);

const statusIcon = computed(() => {
  if (props.isActive) return 'loader-circle';
  if (props.stats.hasError) return 'triangle-alert';
  if (props.stats.toolCount > 0) return 'circle-check';
  return 'brain';
});
</script>

<template>
  <div
    class="ai-run-steps"
    :class="{
      'has-error': stats.hasError,
      'is-active': isActive,
      'is-expanded': expanded,
    }"
  >
    <button
      type="button"
      class="ai-run-steps__head"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      <AiIcon
        :name="statusIcon"
        :size="13"
        :spin="isActive"
        class="ai-run-steps__icon"
      />
      <span class="ai-run-steps__summary">{{ summaryText }}</span>

      <span v-if="stats.reasoningImplicit" class="ai-run-steps__badge">
        模型默认
      </span>

      <span
        v-if="!isActive && rejectedBadgeText"
        class="ai-run-steps__badge is-rejected"
      >
        {{ rejectedBadgeText }}
      </span>

      <span
        v-if="
          !isActive &&
          stats.toolCount > 0 &&
          (stats.totalMs > 0 || allToolsSkipped || stats.hasError)
        "
        class="ai-run-steps__meta"
        :class="{ 'is-error': stats.hasError && !allToolsSkipped }"
      >
        {{ formatDuration(stats.totalMs, allToolsSkipped, stats.hasError) }}
      </span>

      <AiIcon
        :name="expanded ? 'chevron-down' : 'chevron-right'"
        :size="13"
        class="ai-run-steps__caret"
      />
    </button>

    <div class="ai-run-steps__collapse" :class="{ 'is-open': expanded }">
      <div class="ai-run-steps__inner">
        <div class="ai-run-steps__rail">
          <div
            v-for="step in steps"
            :key="step.id"
            class="ai-step"
            :class="[
              `is-${step.type}`,
              {
                'is-error':
                  step.type === 'tool' &&
                  step.message.toolError &&
                  !step.rejected,
                'is-rejected': step.type === 'tool' && step.rejected,
              },
            ]"
          >
            <!-- 思考过程节点 -->
            <template v-if="step.type === 'reasoning'">
              <button
                type="button"
                class="ai-step__row"
                :aria-expanded="expandedItems.has(step.id)"
                @click="toggleItem(step.id)"
              >
                <span class="ai-step__node">
                  <AiIcon name="brain" :size="11" />
                </span>
                <span class="ai-step__label">思考过程</span>
                <span v-if="step.implicit" class="ai-run-steps__badge">
                  模型默认
                </span>
                <AiIcon
                  :name="
                    expandedItems.has(step.id)
                      ? 'chevron-down'
                      : 'chevron-right'
                  "
                  :size="11"
                  class="ai-step__caret"
                />
              </button>
              <div
                v-if="expandedItems.has(step.id)"
                class="ai-step__reasoning-body"
              >
                {{ step.content }}
              </div>
            </template>

            <!-- 中间态过渡叙述节点 -->
            <template v-else-if="step.type === 'narration'">
              <div class="ai-step__narration">
                <span class="ai-step__dot is-muted"></span>
                <span class="ai-step__narration-text">{{ step.content }}</span>
              </div>
            </template>

            <!-- 工具调用节点 -->
            <template v-else>
              <button
                type="button"
                class="ai-step__row"
                :aria-expanded="expandedItems.has(step.id)"
                @click="toggleItem(step.id)"
              >
                <span
                  class="ai-step__dot"
                  :class="
                    step.rejected
                      ? 'is-rejected'
                      : step.message.toolError
                        ? 'is-error'
                        : 'is-success'
                  "
                ></span>
                <span class="ai-step__label">{{
                  getToolLabel(step.message.toolName)
                }}</span>
                <code class="ai-step__code">{{ step.message.toolName }}</code>
                <span
                  v-if="step.rejected"
                  class="ai-run-steps__badge is-rejected"
                >
                  {{ step.rejectedWithNote ? '已改方案' : '已拒绝' }}
                </span>
                <span
                  v-else-if="step.message.toolError"
                  class="ai-run-steps__badge is-error"
                >
                  失败
                </span>
                <span
                  v-if="step.message.toolDurationMs !== undefined"
                  class="ai-step__time"
                  :class="{
                    'is-error': !step.rejected && step.message.toolError,
                  }"
                >
                  {{
                    formatDuration(
                      step.message.toolDurationMs,
                      Boolean(step.rejected),
                      Boolean(!step.rejected && step.message.toolError),
                    )
                  }}
                </span>
              </button>
              <pre
                v-if="expandedItems.has(step.id)"
                class="ai-step__json"
                v-text="formatJsonPretty(step.message.content)"
              ></pre>
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ai-run-steps {
  display: flex;
  flex-direction: column;
}

.ai-run-steps__head {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  max-width: 100%;
  height: 28px;
  padding: 0 9px 0 8px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ai-text-muted);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  transition:
    background-color 0.14s var(--ai-ease),
    color 0.14s var(--ai-ease);
}

.ai-run-steps__head:hover,
.ai-run-steps.is-expanded .ai-run-steps__head {
  background: var(--ai-surface-hover);
  color: var(--ai-text-secondary);
}

.ai-run-steps__icon {
  color: var(--ai-text-muted);
}

.ai-run-steps.is-active .ai-run-steps__icon {
  color: var(--ai-primary);
}

.ai-run-steps.has-error .ai-run-steps__icon {
  color: var(--ai-danger);
}

.ai-run-steps__summary {
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ai-run-steps__badge {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ai-inline-code-bg);
  color: var(--ai-text-muted);
  font-size: 10px;
  line-height: 14px;
  flex-shrink: 0;
}

.ai-run-steps__meta {
  font-size: 11px;
  font-family: var(--ai-font-mono);
  color: var(--ai-text-muted);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.ai-run-steps__caret {
  color: var(--ai-text-muted);
  flex-shrink: 0;
}

.ai-run-steps__collapse {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}

.ai-run-steps__collapse.is-open {
  grid-template-rows: 1fr;
}

.ai-run-steps__inner {
  overflow: hidden;
}

.ai-run-steps__rail {
  margin: 4px 0 2px 13px;
  padding: 4px 0 4px 12px;
  border-left: 1px solid var(--ai-rail-line);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.ai-step__row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border: 0;
  border-radius: var(--ai-radius-xs);
  background: transparent;
  color: var(--ai-text-secondary);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s var(--ai-ease);
}

.ai-step__row:hover {
  background: var(--ai-surface-hover);
}

.ai-step__node {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  color: var(--ai-text-muted);
  flex-shrink: 0;
}

.ai-step__dot {
  width: 6px;
  height: 6px;
  margin: 0 3px;
  border-radius: 50%;
  flex-shrink: 0;
}

.ai-step__dot.is-success {
  background: var(--ai-success);
}

.ai-run-steps__badge.is-rejected {
  background: var(--ai-warning-soft);
  color: var(--ai-warning);
}

.ai-run-steps__badge.is-error {
  background: var(--ai-danger-soft);
  color: var(--ai-danger);
}

.ai-run-steps__meta.is-error,
.ai-step__time.is-error {
  color: var(--ai-danger);
}

.ai-step__dot.is-error {
  background: var(--ai-danger);
}

.ai-step__dot.is-rejected {
  background: var(--ai-warning);
}

.ai-step__dot.is-muted {
  margin-top: 6px;
  background: var(--ai-rail-line);
}

.ai-step__label {
  color: var(--ai-text-secondary);
  flex-shrink: 0;
}

.ai-step__code {
  font-family: var(--ai-font-mono);
  font-size: 10.5px;
  color: var(--ai-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-step__time,
.ai-step__caret {
  margin-left: auto;
  color: var(--ai-text-muted);
  font-size: 10.5px;
  font-family: var(--ai-font-mono);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.ai-step__narration {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 3px 6px;
}

.ai-step__narration-text {
  font-size: 12px;
  line-height: 1.5;
  color: var(--ai-text-muted);
  white-space: pre-wrap;
  word-break: break-word;
}

.ai-step__reasoning-body {
  margin: 2px 4px 4px 20px;
  padding: 8px 10px;
  border-radius: var(--ai-radius-sm);
  background: var(--ai-code-bg);
  font-size: 12px;
  line-height: 1.55;
  color: var(--ai-text-muted);
  white-space: pre-wrap;
  word-break: break-word;
}

.ai-step__json {
  margin: 2px 4px 4px 20px;
  padding: 8px 10px;
  max-height: 160px;
  overflow: auto;
  border-radius: var(--ai-radius-sm);
  border: 1px solid var(--ai-table-border);
  background: var(--ai-code-bg);
  font-family: var(--ai-font-mono);
  font-size: 11px;
  line-height: 1.48;
  color: var(--ai-text-secondary);
}
</style>
