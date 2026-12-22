<script lang="ts" setup>
import type {
  UserDecisionOption,
  UserDecisionRequest,
  UserDecisionResponse,
  UserQuestionItem,
} from '@aigen-designer/types';

import {
  computed,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
} from 'vue';

import AiIcon from './AiIcon.vue';

defineOptions({ name: 'AiDecisionPanel' });

const props = defineProps<{
  request: UserDecisionRequest;
}>();

const emit = defineEmits<{
  (e: 'resolve', response: UserDecisionResponse): void;
}>();

const stepIndex = ref(0);
const selectedMap = reactive<Record<string, string[]>>({});
const customMap = reactive<Record<string, string>>({});
const inputEl = ref<HTMLTextAreaElement | null>(null);

function initDraft() {
  stepIndex.value = 0;
  for (const key of Object.keys(selectedMap)) {
    delete selectedMap[key];
  }
  for (const key of Object.keys(customMap)) {
    delete customMap[key];
  }
  for (const q of props.request.questions) {
    const recommended = q.options?.find((opt) => opt.recommended);
    selectedMap[q.id] =
      q.selectionMode === 'single' && recommended ? [recommended.id] : [];
    customMap[q.id] = '';
  }
}

watch(
  () => props.request.id,
  () => {
    initDraft();
  },
  { immediate: true },
);

const totalQuestions = computed(() => props.request.questions.length);
const currentQuestion = computed<undefined | UserQuestionItem>(
  () => props.request.questions[stepIndex.value] ?? props.request.questions[0],
);
const isLastStep = computed(() => stepIndex.value >= totalQuestions.value - 1);
const isMulti = computed(
  () => currentQuestion.value?.selectionMode === 'multi',
);
const isTextOnly = computed(
  () =>
    currentQuestion.value?.selectionMode === 'text' ||
    !currentQuestion.value?.options?.length,
);

const currentSelected = computed(() => {
  const q = currentQuestion.value;
  return q ? (selectedMap[q.id] ?? []) : [];
});

const currentCustomText = computed({
  get() {
    const q = currentQuestion.value;
    return q ? (customMap[q.id] ?? '') : '';
  },
  set(val: string) {
    const q = currentQuestion.value;
    if (q) customMap[q.id] = val;
  },
});

const canProceedCurrent = computed(() => {
  const q = currentQuestion.value;
  if (!q) return false;
  if (currentCustomText.value.trim().length > 0) return true;
  return currentSelected.value.length > 0;
});

function toggleOption(option: UserDecisionOption) {
  const q = currentQuestion.value;
  if (!q) return;
  if (q.selectionMode === 'multi') {
    const existing = selectedMap[q.id] ?? [];
    selectedMap[q.id] = existing.includes(option.id)
      ? existing.filter((id) => id !== option.id)
      : [...existing, option.id];
  } else {
    selectedMap[q.id] = [option.id];
  }
}

function isOptionSelected(optionId: string): boolean {
  return currentSelected.value.includes(optionId);
}

function buildPayload(): UserDecisionResponse {
  const answers: Record<string, string | string[]> = {};
  const extraParts: string[] = [];

  for (const q of props.request.questions) {
    const chosenIds = selectedMap[q.id] ?? [];
    const custom = (customMap[q.id] ?? '').trim();
    const chosenLabels = chosenIds.map((id) => {
      const opt = q.options?.find((o) => o.id === id);
      return opt ? opt.label : id;
    });

    if (q.selectionMode === 'multi') {
      const combined = custom ? [...chosenLabels, custom] : chosenLabels;
      answers[q.id] = combined;
      if (custom) {
        extraParts.push(
          props.request.questions.length > 1
            ? `${q.header || q.prompt}: ${custom}`
            : custom,
        );
      }
    } else if (q.selectionMode === 'text' || !q.options?.length) {
      answers[q.id] = custom;
      if (custom) {
        extraParts.push(
          props.request.questions.length > 1
            ? `${q.header || q.prompt}: ${custom}`
            : custom,
        );
      }
    } else {
      const primary = chosenLabels[0] ?? custom;
      answers[q.id] =
        chosenLabels[0] && custom
          ? `${chosenLabels[0]}（补充：${custom}）`
          : primary;
      if (custom) {
        extraParts.push(
          props.request.questions.length > 1
            ? `${q.header || q.prompt}: ${custom}`
            : custom,
        );
      }
    }
  }

  return {
    action: 'submit',
    answers,
    ...(extraParts.length > 0 ? { customText: extraParts.join('；') } : {}),
  };
}

function handleConfirm() {
  if (!canProceedCurrent.value) return;
  if (!isLastStep.value) {
    stepIndex.value += 1;
    return;
  }
  emit('resolve', buildPayload());
}

function handleSkip() {
  emit('resolve', { action: 'skip', answers: {} });
}

function handlePrev() {
  if (stepIndex.value > 0) {
    stepIndex.value -= 1;
  }
}

function handleTextareaKeydown(event: KeyboardEvent) {
  if (event.isComposing) return;
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    handleConfirm();
  }
}

function handleWindowKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null;
  const inEditable =
    target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.isContentEditable);

  if (inEditable) return;

  const q = currentQuestion.value;
  if (!q?.options?.length) return;

  if (/^[1-9]$/.test(event.key)) {
    const idx = Number(event.key) - 1;
    const option = q.options[idx];
    if (option) {
      event.preventDefault();
      toggleOption(option);
    }
    return;
  }

  if (event.key === 'Enter' && canProceedCurrent.value) {
    event.preventDefault();
    handleConfirm();
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleWindowKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleWindowKeydown);
});
</script>

<template>
  <section
    v-if="currentQuestion"
    class="ai-decision"
    role="dialog"
    aria-label="方案决策确认"
  >
    <div class="ai-decision__head">
      <div class="ai-decision__title-wrap">
        <AiIcon
          name="sliders-horizontal"
          :size="14"
          class="ai-decision__icon"
        />
        <span class="ai-decision__badge">
          {{ currentQuestion.header || '需要确认方案' }}
        </span>
        <span v-if="totalQuestions > 1" class="ai-decision__step">
          {{ stepIndex + 1 }} / {{ totalQuestions }}
        </span>
      </div>
      <button type="button" class="ai-decision__skip" @click="handleSkip">
        跳过
      </button>
    </div>

    <p v-if="request.summary && stepIndex === 0" class="ai-decision__summary">
      {{ request.summary }}
    </p>

    <div class="ai-decision__prompt">{{ currentQuestion.prompt }}</div>

    <!-- 可点击选项列表 -->
    <div v-if="!isTextOnly" class="ai-decision__options" role="group">
      <button
        v-for="(option, idx) in currentQuestion.options"
        :key="option.id"
        type="button"
        class="ai-decision__option"
        :class="{ 'is-selected': isOptionSelected(option.id) }"
        :aria-pressed="isOptionSelected(option.id)"
        @click="toggleOption(option)"
      >
        <span class="ai-decision__indicator" :class="{ 'is-multi': isMulti }">
          <AiIcon
            v-if="isMulti && isOptionSelected(option.id)"
            name="check"
            :size="11"
          />
          <span
            v-else-if="!isMulti && isOptionSelected(option.id)"
            class="ai-decision__dot"
          ></span>
        </span>
        <span class="ai-decision__option-body">
          <span class="ai-decision__option-line">
            <span class="ai-decision__option-label">{{ option.label }}</span>
            <span v-if="option.recommended" class="ai-decision__rec">推荐</span>
          </span>
          <span v-if="option.description" class="ai-decision__option-desc">
            {{ option.description }}
          </span>
        </span>
        <kbd class="ai-decision__kbd">{{ idx + 1 }}</kbd>
      </button>
    </div>

    <!-- 手动自定义输入 / 补充要求 -->
    <div
      v-if="currentQuestion.allowCustom !== false || isTextOnly"
      class="ai-decision__custom"
    >
      <label class="ai-decision__custom-label">
        {{ isTextOnly ? '输入回复内容' : '其他 / 手动输入（可选补充）' }}
      </label>
      <textarea
        ref="inputEl"
        v-model="currentCustomText"
        rows="2"
        class="ai-decision__textarea ai-no-ring"
        :placeholder="
          currentQuestion.placeholder ||
          (isTextOnly
            ? '输入你的要求或参数，Enter 提交…'
            : '输入自定义方案，或补充额外要求（Enter 提交，Shift+Enter 换行）')
        "
        @keydown="handleTextareaKeydown"
      ></textarea>
    </div>

    <div class="ai-decision__actions">
      <span class="ai-decision__hint">
        {{ isTextOnly ? 'Enter 提交' : '按 1–9 快选 · Enter 确认 · Esc 跳过' }}
      </span>
      <div class="ai-decision__btns">
        <button
          v-if="stepIndex > 0"
          type="button"
          class="btn-ghost"
          @click="handlePrev"
        >
          上一步
        </button>
        <button
          type="button"
          class="btn-primary"
          :disabled="!canProceedCurrent"
          @click="handleConfirm"
        >
          {{ isLastStep ? '确认并继续' : '下一步' }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.ai-decision {
  padding: 12px;
  border-radius: var(--ai-radius-lg);
  border: 1px solid var(--ai-primary-border);
  background: var(--ai-surface);
  box-shadow: 0 2px 10px color-mix(in oklch, var(--ai-primary) 8%, transparent);
  display: flex;
  flex-direction: column;
  gap: 9px;
  font-size: 12.5px;
}

.ai-decision__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ai-decision__title-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.ai-decision__icon {
  color: var(--ai-primary);
  flex-shrink: 0;
}

.ai-decision__badge {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ai-primary);
}

.ai-decision__step {
  font-size: 11px;
  font-family: var(--ai-font-mono);
  color: var(--ai-text-muted);
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ai-surface-subtle);
}

.ai-decision__skip {
  border: 0;
  background: transparent;
  color: var(--ai-text-muted);
  font-size: 11.5px;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: var(--ai-radius-xs);
  transition:
    background-color 0.14s var(--ai-ease),
    color 0.14s var(--ai-ease);
}

.ai-decision__skip:hover {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}

.ai-decision__summary {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--ai-text-muted);
}

.ai-decision__prompt {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
  color: var(--ai-text);
}

.ai-decision__options {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ai-decision__option {
  width: 100%;
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 9px 10px;
  border-radius: var(--ai-radius-md);
  border: 1px solid var(--ai-border);
  background: var(--ai-surface-chrome);
  color: var(--ai-text);
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.14s var(--ai-ease),
    background-color 0.14s var(--ai-ease);
}

.ai-decision__option:hover {
  border-color: var(--ai-border-strong);
  background: var(--ai-surface-hover);
}

.ai-decision__option.is-selected {
  border-color: var(--ai-primary-border);
  background: var(--ai-primary-soft);
}

.ai-decision__indicator {
  width: 15px;
  height: 15px;
  margin-top: 2px;
  border-radius: 50%;
  border: 1.5px solid var(--ai-border-strong);
  background: var(--ai-surface);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--ai-primary-fg);
}

.ai-decision__indicator.is-multi {
  border-radius: 4px;
}

.ai-decision__option.is-selected .ai-decision__indicator {
  border-color: var(--ai-primary);
}

.ai-decision__option.is-selected .ai-decision__indicator.is-multi {
  background: var(--ai-primary);
}

.ai-decision__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ai-primary);
}

.ai-decision__option-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ai-decision__option-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.ai-decision__option-label {
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ai-text);
}

.ai-decision__rec {
  padding: 0 5px;
  border-radius: 999px;
  background: var(--ai-primary-soft);
  border: 1px solid var(--ai-primary-border);
  color: var(--ai-primary);
  font-size: 10px;
  line-height: 16px;
  font-weight: 500;
}

.ai-decision__option-desc {
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--ai-text-muted);
}

.ai-decision__kbd {
  flex-shrink: 0;
  min-width: 18px;
  height: 18px;
  margin-top: 1px;
  padding: 0 4px;
  border-radius: 4px;
  border: 1px solid var(--ai-border);
  background: var(--ai-surface);
  color: var(--ai-text-muted);
  font-family: var(--ai-font-mono);
  font-size: 10px;
  line-height: 16px;
  text-align: center;
}

.ai-decision__custom {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ai-decision__custom-label {
  font-size: 11px;
  color: var(--ai-text-muted);
}

.ai-decision__textarea {
  width: 100%;
  min-height: 46px;
  max-height: 120px;
  padding: 7px 9px;
  border-radius: var(--ai-radius-sm);
  border: 1px solid var(--ai-border);
  background: var(--ai-surface-chrome);
  color: var(--ai-text);
  font-family: var(--ai-font-sans);
  font-size: 12px;
  line-height: 1.45;
  resize: vertical;
  box-sizing: border-box;
  outline: none !important;
  transition:
    border-color 0.14s var(--ai-ease),
    box-shadow 0.14s var(--ai-ease);
}

.ai-decision__textarea:focus {
  border-color: var(--ai-primary);
  background: var(--ai-surface);
  box-shadow: 0 0 0 2px color-mix(in oklch, var(--ai-primary) 16%, transparent);
}

.ai-decision__actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 2px;
}

.ai-decision__hint {
  font-size: 10.5px;
  color: var(--ai-text-muted);
}

.ai-decision__btns {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.btn-primary,
.btn-ghost {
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

.btn-primary:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.btn-ghost {
  border: 1px solid var(--ai-border);
  background: var(--ai-surface);
  color: var(--ai-text);
}
</style>
