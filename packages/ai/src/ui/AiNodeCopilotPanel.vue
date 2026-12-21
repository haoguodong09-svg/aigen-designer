<script lang="ts" setup>
import type { AiRuntimeController } from '../runtime';

import { ref } from 'vue';

import AiIcon from './components/AiIcon.vue';
import AiSubViewHeader from './components/AiSubViewHeader.vue';

const props = defineProps<{
  runtime: AiRuntimeController;
}>();

const instruction = ref('');

const quickPrompts = [
  '设为必填并补充校验规则',
  '优化标题与占位提示文案',
  '调整为大号并支持清空',
];

async function handleGenerate(preset?: string) {
  const text = (preset ?? instruction.value).trim();
  if (!text || props.runtime.nodeCopilotBusy.value) return;
  if (preset) instruction.value = preset;
  await props.runtime.runNodeCopilot(text);
}

async function handleRegenerate() {
  const prev = props.runtime.nodeCopilotProposal.value?.instruction;
  if (!prev || props.runtime.nodeCopilotBusy.value) return;
  await props.runtime.runNodeCopilot(prev);
}
</script>

<template>
  <div class="ai-subview is-top">
    <AiSubViewHeader
      :title="`节点微调 · ${runtime.nodeCopilotTargetId.value}`"
      @back="runtime.closeNodeCopilot()"
    />

    <div class="ai-subview__body">
      <p class="ai-helper">
        仅携带当前选中节点与父容器上下文，生成后实时预览；点击「接受修改」才会写入撤销栈。
      </p>

      <div class="quick-chips">
        <button
          v-for="q in quickPrompts"
          :key="q"
          type="button"
          class="quick-chip"
          @click="handleGenerate(q)"
        >
          {{ q }}
        </button>
      </div>

      <textarea
        v-model="instruction"
        rows="3"
        class="copilot-input"
        placeholder="描述对该组件的局部调整…"
      ></textarea>

      <button
        type="button"
        class="btn-primary"
        :disabled="!instruction.trim() || runtime.nodeCopilotBusy.value"
        @click="handleGenerate()"
      >
        <AiIcon
          :name="
            runtime.nodeCopilotBusy.value ? 'loader-circle' : 'wand-sparkles'
          "
          :size="13"
          :spin="runtime.nodeCopilotBusy.value"
        />
        <span>
          {{
            runtime.nodeCopilotBusy.value ? '生成并预览中…' : '生成修改并预览'
          }}
        </span>
      </button>

      <div v-if="runtime.nodeCopilotError.value" class="ai-notice is-err">
        <AiIcon name="circle-x" :size="13" />
        <span>{{ runtime.nodeCopilotError.value }}</span>
      </div>

      <div v-if="runtime.nodeCopilotProposal.value" class="proposal-box">
        <div class="proposal-head">
          <strong>局部变更预览</strong>
          <span class="status-tag">
            {{
              runtime.nodeCopilotProposal.value.status === 'previewing'
                ? '预览中'
                : runtime.nodeCopilotProposal.value.status === 'applied'
                  ? '已应用'
                  : '已取消'
            }}
          </span>
        </div>
        <pre
          class="code-preview"
          v-text="
            JSON.stringify(runtime.nodeCopilotProposal.value.nextNode, null, 2)
          "
        ></pre>
        <div
          v-if="runtime.nodeCopilotProposal.value.status === 'previewing'"
          class="ops-row"
        >
          <button
            type="button"
            class="btn-primary"
            @click="runtime.acceptNodeCopilot()"
          >
            <AiIcon name="check" :size="13" />
            <span>接受修改</span>
          </button>
          <button
            type="button"
            class="btn-ghost"
            :disabled="runtime.nodeCopilotBusy.value"
            @click="handleRegenerate"
          >
            <AiIcon name="refresh-cw" :size="13" />
            <span>重新生成</span>
          </button>
          <button
            type="button"
            class="btn-danger-ghost"
            @click="runtime.rejectNodeCopilot()"
          >
            取消
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ai-subview {
  position: absolute;
  inset: 0;
  z-index: 25;
  display: flex;
  flex-direction: column;
  background: var(--ai-surface);
}

.ai-subview__body {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 12px;
}

.ai-helper {
  margin: 0;
  color: var(--ai-text-muted);
  font-size: 11.5px;
  line-height: 1.5;
}

.quick-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.quick-chip {
  padding: 4px 8px;
  border-radius: 999px;
  border: 1px solid var(--ai-border);
  background: var(--ai-surface-chrome);
  color: var(--ai-text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.quick-chip:hover {
  border-color: var(--ai-primary-border);
  color: var(--ai-primary);
}

.copilot-input {
  width: 100%;
  resize: vertical;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  padding: 8px 10px;
  background: var(--ai-surface);
  color: var(--ai-text);
  font-family: var(--ai-font-sans);
  font-size: 12.5px;
  line-height: 1.5;
  box-sizing: border-box;
}

.ai-notice {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 8px 10px;
  border-radius: var(--ai-radius-sm);
  font-size: 11.5px;
}

.ai-notice.is-err {
  color: var(--ai-danger);
  background: var(--ai-danger-soft);
}

.proposal-box {
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  background: var(--ai-surface-chrome);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.proposal-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.status-tag {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ai-primary-soft);
  color: var(--ai-primary);
}

.code-preview {
  max-height: 220px;
  overflow: auto;
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--ai-radius-sm);
  border: 1px solid var(--ai-border);
  background: var(--ai-surface);
  font-family: var(--ai-font-mono);
  font-size: 11px;
  line-height: 1.45;
}

.ops-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.btn-primary,
.btn-ghost,
.btn-danger-ghost {
  height: 30px;
  padding: 0 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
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

.btn-primary:disabled,
.btn-ghost:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.btn-ghost {
  border: 1px solid var(--ai-border);
  background: var(--ai-surface);
  color: var(--ai-text);
}

.btn-danger-ghost {
  margin-left: auto;
  border: 1px solid var(--ai-danger-border);
  background: transparent;
  color: var(--ai-danger);
}
</style>
