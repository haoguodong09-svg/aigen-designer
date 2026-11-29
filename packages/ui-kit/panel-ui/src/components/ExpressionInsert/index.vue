<script lang="ts" setup>
import type {
  ExpressionField,
  ExpressionModel,
} from '../AigenActionDrawer/helper';

import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';

import { AigenIcon, AigenTooltip } from '@aigen-designer/base-ui';
import { pluginManager } from '@aigen-designer/manager';
import { FormulaEngine } from '@aigen-designer/utils';

import {
  buildMockFormData,
  formatPreviewValue,
} from '../AigenActionDrawer/helper';

type ExprSourceTab = 'context' | 'examples' | 'fields' | 'functions';

/**
 * 表达式插入器：为动作参数 / 联动规则提供「变量 + 内置函数」的公式编辑能力。
 * 产出 { __isExpression__: true, content }，与运行时 doActions / 联动求值完全对齐；
 * 视觉与交互对齐 VariableBindModal（左栏分类检索卡片 + 右栏 MonacoEditor + 实时求值预览条）。
 */
const props = withDefaults(
  defineProps<{
    fields: ExpressionField[];
    /** 初始公式内容（编辑已存在的表达式时回填） */
    initialContent?: string;
    visible: boolean;
  }>(),
  {
    initialContent: '',
  },
);

const emit = defineEmits<{
  (e: 'confirm', value: ExpressionModel): void;
  (e: 'update:visible', value: boolean): void;
}>();

const BUILTIN_FUNCTIONS: Array<{ description: string; name: string }> = [
  { description: '取绝对值，如 ABS(-5) = 5', name: 'ABS' },
  { description: '求平均值，如 AVERAGE(1, 2, 3) = 2', name: 'AVERAGE' },
  { description: '条件判断，如 IF(数量 > 0, "是", "否")', name: 'IF' },
  { description: '取最大值，如 MAX(1, 5, 3) = 5', name: 'MAX' },
  { description: '取最小值，如 MIN(1, 5, 3) = 1', name: 'MIN' },
  { description: '亩转平方米，如 MU_TO_SQM(1) = 666.67', name: 'MU_TO_SQM' },
  { description: '求和，如 SUM(数量, 单价)', name: 'SUM' },
];

const headerHelpTip =
  '此处编写的公式将在动作或联动触发时实时求值：' +
  '在左侧挑选上下文变量、表单字段或内置函数点击插入，右侧下方支持使用模拟数据实时预览结果（$event[0] = true、$prev = 10）。';

const OPERATORS: Array<{ label: string; text: string }> = [
  { label: '+', text: ' + ' },
  { label: '-', text: ' - ' },
  { label: '*', text: ' * ' },
  { label: '/', text: ' / ' },
  { label: '>', text: ' > ' },
  { label: '<', text: ' < ' },
  { label: '==', text: ' == ' },
  { label: '(', text: '(' },
  { label: ')', text: ')' },
];

const MonacoEditor = pluginManager.component.get('monacoEditor');
const MONACO_CONFIG = {
  fontSize: 13,
  minimap: { enabled: false },
  selectOnLineNumbers: true,
};

const formulaEngine = new FormulaEngine();
const content = ref('');
const activeTab = ref<ExprSourceTab>('context');
const searchKeyword = ref('');
const monacoEditorRef = ref<any>(null);
const editorRef = ref<HTMLTextAreaElement | null>(null);
const parseError = ref('');

const fieldItems = computed(() =>
  props.fields
    .filter((item) => Boolean(item.field))
    .map((item) => ({
      field: item.field,
      label: item.label || item.field,
      type: item.type,
    })),
);

const contextItems = computed(() =>
  fieldItems.value.filter((item) => item.field.startsWith('$')),
);

const formItems = computed(() =>
  fieldItems.value.filter((item) => !item.field.startsWith('$')),
);

const examples = computed(() => {
  const list: Array<{ expr: string; label: string }> = [];
  if (contextItems.value.length) {
    list.push(
      { expr: '$event[0]', label: '引用触发事件新值' },
      { expr: '$prev + 10', label: '基于上一步动作返回值运算' },
      {
        expr: 'IF($event[0], "开启", "关闭")',
        label: '按事件真假条件返回文本',
      },
    );
  }
  const [first, second] = formItems.value;
  if (first) {
    list.push({
      expr: `IF($formData.${first.field}, "条件成立", "条件不成立")`,
      label: `判断「${first.label}」是否成立`,
    });
  }
  if (first && second) {
    list.push({
      expr: `$formData.${first.field} == $formData.${second.field}`,
      label: `比较「${first.label}」与「${second.label}」是否相等`,
    });
  }
  return list;
});

const sourceTabs = computed<
  Array<{ count: number; key: ExprSourceTab; label: string }>
>(() => {
  const tabs: Array<{ count: number; key: ExprSourceTab; label: string }> = [];
  if (contextItems.value.length > 0) {
    tabs.push({
      count: contextItems.value.length,
      key: 'context',
      label: '上下文',
    });
  }
  tabs.push(
    { count: formItems.value.length, key: 'fields', label: '字段' },
    { count: BUILTIN_FUNCTIONS.length, key: 'functions', label: '函数' },
    { count: examples.value.length, key: 'examples', label: '示例' },
  );
  return tabs;
});

const normalizedKeyword = computed(() =>
  searchKeyword.value.trim().toLowerCase(),
);

const filteredContextItems = computed(() => {
  const kw = normalizedKeyword.value;
  if (!kw) return contextItems.value;
  return contextItems.value.filter(
    (item) =>
      item.label.toLowerCase().includes(kw) ||
      item.field.toLowerCase().includes(kw),
  );
});

const filteredFormItems = computed(() => {
  const kw = normalizedKeyword.value;
  if (!kw) return formItems.value;
  return formItems.value.filter(
    (item) =>
      item.label.toLowerCase().includes(kw) ||
      item.field.toLowerCase().includes(kw),
  );
});

const filteredFunctions = computed(() => {
  const kw = normalizedKeyword.value;
  if (!kw) return BUILTIN_FUNCTIONS;
  return BUILTIN_FUNCTIONS.filter(
    (fn) =>
      fn.name.toLowerCase().includes(kw) ||
      fn.description.toLowerCase().includes(kw),
  );
});

const filteredExamples = computed(() => {
  const kw = normalizedKeyword.value;
  if (!kw) return examples.value;
  return examples.value.filter(
    (eg) =>
      eg.label.toLowerCase().includes(kw) || eg.expr.toLowerCase().includes(kw),
  );
});

const preview = computed(() => {
  const expression = content.value.trim();
  if (!expression) {
    return {
      state: 'empty' as const,
      text: '输入或点击左侧插入变量/函数即可实时预览；模拟数据：$event[0]=true、$prev=10',
    };
  }
  const formData = buildMockFormData(fieldItems.value);
  const result = formulaEngine.calculate(expression, {
    event: [true, { type: 'change' }],
    formData,
    prev: 10,
    steps: {},
  });
  if (result === null || result === undefined) {
    return {
      state: 'error' as const,
      text: '公式暂无法解析或结果为空（支持 $formData.字段、$event[0]、$prev 与内置函数）',
    };
  }
  return { state: 'ok' as const, text: formatPreviewValue(result) };
});

const canConfirm = computed(() => Boolean(content.value.trim()));

function syncEditorValue(nextText: string) {
  content.value = nextText;
  parseError.value = '';
  nextTick(() => {
    monacoEditorRef.value?.setValue?.(nextText);
  });
}

function handleAfterEnter() {
  nextTick(() => {
    monacoEditorRef.value?.getEditor?.()?.layout?.();
  });
}

function insertText(text: string) {
  if (MonacoEditor && monacoEditorRef.value) {
    const editor = monacoEditorRef.value.getEditor?.();
    if (editor?.getPosition?.() && monacoEditorRef.value.insertText) {
      monacoEditorRef.value.insertText(text);
      parseError.value = '';
      return;
    }
    syncEditorValue(`${content.value}${text}`);
    return;
  }

  const ta = editorRef.value;
  if (ta) {
    const start = ta.selectionStart ?? content.value.length;
    const end = ta.selectionEnd ?? content.value.length;
    content.value =
      content.value.slice(0, start) + text + content.value.slice(end);
    nextTick(() => {
      ta.selectionStart = start + text.length;
      ta.selectionEnd = start + text.length;
      ta.focus();
    });
  } else {
    content.value += text;
  }
  parseError.value = '';
}

function insertField(field: string) {
  insertText(field.startsWith('$') ? field : `$formData.${field}`);
}

function insertFunction(name: string) {
  insertText(`${name}(`);
}

function insertOperator(operator: { label: string; text: string }) {
  insertText(operator.text);
}

function applyExample(expr: string) {
  syncEditorValue(expr);
  nextTick(() => {
    monacoEditorRef.value?.getEditor?.()?.focus?.();
    editorRef.value?.focus();
  });
}

function handleClear() {
  syncEditorValue('');
  nextTick(() => {
    monacoEditorRef.value?.getEditor?.()?.focus?.();
    editorRef.value?.focus();
  });
}

function handleConfirm() {
  if (!content.value.trim()) {
    parseError.value = '请输入公式内容';
    return;
  }
  emit('confirm', { __isExpression__: true, content: content.value.trim() });
  emit('update:visible', false);
}

function handleCancel() {
  emit('update:visible', false);
}

// Esc 关闭与 Ctrl+Enter 快捷插入（Esc 不调用 stopPropagation，保留原有穿透约定）
function handleKeydown(event: KeyboardEvent) {
  if (!props.visible) return;
  if (event.key === 'Escape') {
    emit('update:visible', false);
  } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    handleConfirm();
  }
}

watch(
  () => props.visible,
  (val) => {
    if (val) {
      content.value = props.initialContent ?? '';
      parseError.value = '';
      searchKeyword.value = '';
      activeTab.value = contextItems.value.length > 0 ? 'context' : 'fields';
      nextTick(() => {
        monacoEditorRef.value?.setValue?.(content.value);
      });
      window.addEventListener('keydown', handleKeydown, true);
    } else {
      window.removeEventListener('keydown', handleKeydown, true);
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown, true);
});
</script>

<template>
  <Teleport to="body">
    <Transition
      name="aigen-expr-modal-fade"
      appear
      @after-enter="handleAfterEnter"
    >
      <div v-if="visible" class="aigen-expression-insert-root">
        <div class="aigen-expression-insert-mask" @click="handleCancel"></div>
        <div
          class="aigen-expression-insert"
          role="dialog"
          aria-modal="true"
          aria-label="表达式插入器"
        >
          <!-- 头部：统一图标徽标 + 标题 + 帮助说明 -->
          <div class="aigen-expression-insert-header">
            <div class="aigen-expression-insert-header-main">
              <span class="aigen-expression-insert-header-icon">ƒx</span>
              <span class="aigen-expression-insert-title">表达式插入器</span>
              <span class="aigen-expression-insert-chip">
                点击左侧变量与函数组合公式
              </span>
              <AigenTooltip
                trigger="hover"
                placement="bottom"
                :mouse-enter-delay="180"
                :content="headerHelpTip"
              >
                <span
                  class="aigen-expression-insert-help"
                  aria-label="表达式插入器使用说明"
                >
                  <AigenIcon name="icon--aigen--help-outline-rounded" />
                </span>
              </AigenTooltip>
            </div>
            <button
              type="button"
              class="aigen-expression-insert-close"
              title="关闭 (Esc)"
              aria-label="关闭"
              @click="handleCancel"
            >
              <AigenIcon name="icon--aigen--close" />
            </button>
          </div>

          <!-- 双栏工作台主体：对齐 VariableBindModal -->
          <div class="aigen-expression-insert-body">
            <!-- 左栏：分Tab变量/字段/函数/示例卡片列表 -->
            <aside class="aigen-expression-insert-sidebar">
              <div
                class="aigen-expression-insert-tabs"
                :style="{
                  gridTemplateColumns: `repeat(${sourceTabs.length}, 1fr)`,
                }"
                role="tablist"
              >
                <button
                  v-for="tab in sourceTabs"
                  :key="tab.key"
                  type="button"
                  role="tab"
                  class="aigen-expression-insert-tab"
                  :class="{ 'is-active': activeTab === tab.key }"
                  :aria-selected="activeTab === tab.key"
                  @click="activeTab = tab.key"
                >
                  <span>{{ tab.label }}</span>
                  <span
                    v-if="tab.count > 0"
                    class="aigen-expression-insert-tab-count"
                  >
                    {{ tab.count }}
                  </span>
                </button>
              </div>

              <div class="aigen-expression-insert-search-wrap">
                <AigenIcon
                  name="icon--aigen--search-rounded"
                  class="aigen-expression-insert-search-icon"
                />
                <input
                  v-model="searchKeyword"
                  type="text"
                  class="aigen-expression-insert-search"
                  placeholder="搜索变量、字段、函数..."
                />
                <button
                  v-if="searchKeyword"
                  type="button"
                  class="aigen-expression-insert-search-clear"
                  title="清空筛选"
                  @click="searchKeyword = ''"
                >
                  <AigenIcon name="icon--aigen--close" />
                </button>
              </div>

              <div class="aigen-expression-insert-list">
                <!-- 上下文变量 -->
                <template v-if="activeTab === 'context'">
                  <button
                    v-for="item in filteredContextItems"
                    :key="item.field"
                    type="button"
                    class="aigen-expression-insert-item"
                    :title="`点击插入 ${item.field}`"
                    @click="insertField(item.field)"
                  >
                    <div class="aigen-expression-insert-item-head">
                      <span class="aigen-expression-insert-item-label">
                        {{ item.label }}
                      </span>
                      <span class="aigen-expression-insert-item-badge">
                        ctx
                      </span>
                    </div>
                    <code class="aigen-expression-insert-item-code">
                      {{ item.field }}
                    </code>
                  </button>
                  <div
                    v-if="!filteredContextItems.length"
                    class="aigen-expression-insert-empty"
                  >
                    暂无匹配的上下文变量
                  </div>
                </template>

                <!-- 表单字段 -->
                <template v-else-if="activeTab === 'fields'">
                  <button
                    v-for="item in filteredFormItems"
                    :key="item.field"
                    type="button"
                    class="aigen-expression-insert-item"
                    :title="`点击插入 $formData.${item.field}`"
                    @click="insertField(item.field)"
                  >
                    <div class="aigen-expression-insert-item-head">
                      <span class="aigen-expression-insert-item-label">
                        {{ item.label }}
                      </span>
                      <span class="aigen-expression-insert-item-badge">
                        {{ item.type || 'field' }}
                      </span>
                    </div>
                    <code class="aigen-expression-insert-item-code">
                      $formData.{{ item.field }}
                    </code>
                  </button>
                  <div
                    v-if="!filteredFormItems.length"
                    class="aigen-expression-insert-empty"
                  >
                    页面暂无匹配的表单字段
                  </div>
                </template>

                <!-- 内置函数 -->
                <template v-else-if="activeTab === 'functions'">
                  <button
                    v-for="fn in filteredFunctions"
                    :key="fn.name"
                    type="button"
                    class="aigen-expression-insert-item"
                    :title="fn.description"
                    @click="insertFunction(fn.name)"
                  >
                    <div class="aigen-expression-insert-item-head">
                      <code class="aigen-expression-insert-item-code">
                        {{ fn.name }}(...)
                      </code>
                      <span class="aigen-expression-insert-item-badge">fn</span>
                    </div>
                    <span class="aigen-expression-insert-item-desc">
                      {{ fn.description }}
                    </span>
                  </button>
                  <div
                    v-if="!filteredFunctions.length"
                    class="aigen-expression-insert-empty"
                  >
                    暂无匹配的内置函数
                  </div>
                </template>

                <!-- 常用示例 -->
                <template v-else>
                  <button
                    v-for="eg in filteredExamples"
                    :key="eg.expr"
                    type="button"
                    class="aigen-expression-insert-item"
                    :title="`点击填入 ${eg.expr}`"
                    @click="applyExample(eg.expr)"
                  >
                    <div class="aigen-expression-insert-item-head">
                      <span class="aigen-expression-insert-item-label">
                        {{ eg.label }}
                      </span>
                    </div>
                    <code class="aigen-expression-insert-item-code">
                      {{ eg.expr }}
                    </code>
                  </button>
                  <div
                    v-if="!filteredExamples.length"
                    class="aigen-expression-insert-empty"
                  >
                    暂无可用示例
                  </div>
                </template>
              </div>
            </aside>

            <!-- 右栏：公式编辑区 + 运算符工具条 + 实时求值预览 -->
            <section class="aigen-expression-insert-main">
              <div class="aigen-expression-insert-editor-bar">
                <div class="aigen-expression-insert-editor-bar-left">
                  <span class="aigen-expression-insert-editor-title">
                    公式表达式
                  </span>
                  <div class="aigen-expression-insert-ops">
                    <button
                      v-for="op in OPERATORS"
                      :key="op.label"
                      type="button"
                      class="aigen-expression-insert-ops-btn"
                      :title="`插入 ${op.label}`"
                      @click="insertOperator(op)"
                    >
                      {{ op.label }}
                    </button>
                  </div>
                </div>
                <button
                  v-if="content"
                  type="button"
                  class="aigen-expression-insert-bar-action"
                  @click="handleClear"
                >
                  清空
                </button>
              </div>

              <div class="aigen-expression-insert-editor-wrap">
                <MonacoEditor
                  v-if="MonacoEditor"
                  ref="monacoEditorRef"
                  v-model="content"
                  auto-toggle-theme
                  bordered
                  language="javascript"
                  line-numbers="on"
                  :allow-fullscreen="false"
                  :config="MONACO_CONFIG"
                  class="aigen-expression-insert-monaco"
                  @update:model-value="parseError = ''"
                />
                <textarea
                  v-else
                  ref="editorRef"
                  v-model="content"
                  class="aigen-expression-insert-editor"
                  placeholder="如：$formData.qty * $formData.price"
                  spellcheck="false"
                  @input="parseError = ''"
                ></textarea>
              </div>

              <!-- 实时求值预览状态条 -->
              <div
                class="aigen-expression-insert-preview-bar"
                :class="{
                  'is-ok': preview.state === 'ok',
                  'is-error': preview.state === 'error',
                }"
              >
                <span
                  v-if="preview.state !== 'empty'"
                  class="aigen-expression-insert-preview-dot"
                ></span>
                <span
                  v-if="preview.state !== 'empty'"
                  class="aigen-expression-insert-preview-label"
                >
                  {{ preview.state === 'ok' ? '模拟求值' : '解析提示' }}
                </span>
                <code
                  v-if="preview.state !== 'empty'"
                  class="aigen-expression-insert-preview-value"
                  :title="preview.text"
                >
                  {{ preview.text }}
                </code>
                <span v-else class="aigen-expression-insert-preview-tip">
                  {{ preview.text }}
                </span>
              </div>
            </section>
          </div>

          <!-- 页脚：左错右操作 -->
          <div class="aigen-expression-insert-footer">
            <span v-if="parseError" class="aigen-expression-insert-error">
              {{ parseError }}
            </span>
            <div class="aigen-expression-insert-footer-actions">
              <span class="aigen-expression-insert-shortcut">
                Ctrl + Enter 确认
              </span>
              <button
                type="button"
                class="aigen-expr-btn"
                @click="handleCancel"
              >
                取消
              </button>
              <button
                type="button"
                class="aigen-expr-btn is-primary"
                :disabled="!canConfirm"
                :title="canConfirm ? '把公式写回参数' : '请先输入表达式内容'"
                @click="handleConfirm"
              >
                插入表达式
              </button>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style lang="less" scoped>
.aigen-expression-insert-root {
  position: fixed;
  inset: 0;
  z-index: 3100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.aigen-expr-modal-fade-enter-active,
.aigen-expr-modal-fade-leave-active {
  transition: opacity 0.2s ease;

  .aigen-expression-insert-mask {
    transition: opacity 0.2s ease;
  }

  .aigen-expression-insert {
    transition:
      transform 0.22s cubic-bezier(0.16, 1, 0.3, 1),
      opacity 0.2s ease;
  }
}

.aigen-expr-modal-fade-enter-from,
.aigen-expr-modal-fade-leave-to {
  opacity: 0;

  .aigen-expression-insert-mask {
    opacity: 0;
  }

  .aigen-expression-insert {
    opacity: 0;
    transform: scale(0.96) translateY(8px);
  }
}

.aigen-expression-insert-mask {
  position: absolute;
  inset: 0;
  background: rgba(15, 23, 42, 0.45);
  backdrop-filter: blur(2px);
}

.aigen-expression-insert {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 820px;
  height: 540px;
  max-height: calc(100vh - 48px);
  background: var(--aigen-designer-background, var(--aigen-background, #fff));
  color: var(--aigen-text-main);
  border: 1px solid var(--aigen-border);
  border-radius: 6px;
  box-shadow:
    0 20px 48px rgba(15, 23, 42, 0.2),
    0 4px 12px rgba(15, 23, 42, 0.08);
  overflow: hidden;
}

.aigen-expression-insert-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: 52px;
  padding: 0 18px;
  border-bottom: 1px solid var(--aigen-border);
  flex-shrink: 0;
}

.aigen-expression-insert-header-main {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.aigen-expression-insert-header-icon {
  width: 28px;
  height: 28px;
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--aigen-primary-faded, rgba(22, 119, 255, 0.1));
  color: var(--aigen-primary, #1677ff);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  font-weight: 600;
  flex-shrink: 0;
}

.aigen-expression-insert-title {
  flex-shrink: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--aigen-text-main);
  white-space: nowrap;
}

.aigen-expression-insert-chip {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 4px;
  border: 1px solid var(--aigen-border);
  background: var(--aigen-secondary, rgba(0, 0, 0, 0.03));
  font-size: 11px;
  color: var(--aigen-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aigen-expression-insert-help {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  color: var(--aigen-text-helper);
  cursor: help;
  transition: color 0.15s ease;

  &:hover {
    color: var(--aigen-primary, #1677ff);
  }
}

.aigen-expression-insert-close {
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;

  &:hover {
    background: var(--aigen-muted, rgba(0, 0, 0, 0.05));
    color: var(--aigen-text-main);
  }
}

.aigen-expression-insert-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 292px 1fr;
  overflow: hidden;
}

.aigen-expression-insert-sidebar {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-right: 1px solid var(--aigen-border);
  background: var(--aigen-secondary, rgba(0, 0, 0, 0.015));
  min-height: 0;
  overflow: hidden;
}

.aigen-expression-insert-tabs {
  display: grid;
  gap: 3px;
  padding: 3px;
  border-radius: 4px;
  border: 1px solid var(--aigen-border);
  background: var(--aigen-designer-background, var(--aigen-background, #fff));
}

.aigen-expression-insert-tab {
  height: 26px;
  padding: 0 4px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-secondary);
  font-size: 11px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s ease;

  &:hover {
    color: var(--aigen-text-main);
    background: var(--aigen-secondary, rgba(0, 0, 0, 0.03));
  }

  &.is-active {
    background: var(--aigen-primary-faded, rgba(22, 119, 255, 0.1));
    color: var(--aigen-primary, #1677ff);
    font-weight: 600;
  }
}

.aigen-expression-insert-tab-count {
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 7px;
  background: rgba(148, 163, 184, 0.2);
  font-size: 10px;
  line-height: 14px;
  text-align: center;
}

.aigen-expression-insert-tab.is-active .aigen-expression-insert-tab-count {
  background: rgba(22, 119, 255, 0.16);
}

.aigen-expression-insert-search-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  background: var(--aigen-designer-background, var(--aigen-background, #fff));
  transition: border-color 0.15s ease;

  &:focus-within {
    border-color: var(--aigen-primary, #1677ff);
  }
}

.aigen-expression-insert-search-icon {
  font-size: 13px;
  color: var(--aigen-text-helper, #94a3b8);
  flex-shrink: 0;
}

.aigen-expression-insert-search {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--aigen-text-main);
  font-size: 12px;
}

.aigen-expression-insert-search-clear {
  border: 0;
  padding: 0;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: transparent;
  color: var(--aigen-text-helper, #94a3b8);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  cursor: pointer;

  &:hover {
    color: var(--aigen-text-main);
    background: var(--aigen-muted, rgba(0, 0, 0, 0.06));
  }
}

.aigen-expression-insert-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-right: 2px;
}

.aigen-expression-insert-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  background: var(--aigen-designer-background, var(--aigen-background, #fff));
  color: var(--aigen-text-main);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease,
    background-color 0.15s ease;

  &:hover {
    border-color: var(--aigen-primary, #1677ff);
    background: var(--aigen-primary-faded, rgba(22, 119, 255, 0.04));
    box-shadow: 0 1px 4px rgba(22, 119, 255, 0.1);
  }
}

.aigen-expression-insert-item-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
}

.aigen-expression-insert-item-label {
  font-weight: 500;
  color: var(--aigen-text-main);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aigen-expression-insert-item-badge {
  flex-shrink: 0;
  height: 18px;
  padding: 0 5px;
  border-radius: 3px;
  background: var(--aigen-secondary, rgba(0, 0, 0, 0.04));
  color: var(--aigen-text-secondary);
  font-size: 10px;
  line-height: 18px;
  font-family: 'SFMono-Regular', Consolas, monospace;
}

.aigen-expression-insert-item-code {
  font-family: 'SFMono-Regular', Consolas, monospace;
  font-size: 11px;
  color: var(--aigen-primary, #1677ff);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aigen-expression-insert-item-desc {
  font-size: 11px;
  color: var(--aigen-text-helper, #94a3b8);
  line-height: 1.4;
}

.aigen-expression-insert-empty {
  padding: 28px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--aigen-text-helper, #94a3b8);
}

.aigen-expression-insert-main {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 16px;
  min-width: 0;
  min-height: 0;
}

.aigen-expression-insert-editor-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 26px;
  flex-shrink: 0;
}

.aigen-expression-insert-editor-bar-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.aigen-expression-insert-editor-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--aigen-text-main);
  flex-shrink: 0;
}

.aigen-expression-insert-ops {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.aigen-expression-insert-ops-btn {
  min-width: 24px;
  height: 22px;
  padding: 0 6px;
  font-family: 'SFMono-Regular', Consolas, monospace;
  font-size: 11px;
  color: var(--aigen-text-secondary);
  cursor: pointer;
  background: var(--aigen-designer-background, var(--aigen-background, #fff));
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  transition: all 0.15s ease;

  &:hover {
    color: var(--aigen-primary, #1677ff);
    border-color: var(--aigen-primary, #1677ff);
    background: var(--aigen-primary-faded, rgba(22, 119, 255, 0.06));
  }
}

.aigen-expression-insert-bar-action {
  border: 0;
  padding: 2px 6px;
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-secondary);
  font-size: 11px;
  cursor: pointer;
  flex-shrink: 0;

  &:hover {
    color: var(--aigen-primary, #1677ff);
    background: var(--aigen-secondary, rgba(0, 0, 0, 0.04));
  }
}

.aigen-expression-insert-editor-wrap {
  flex: 1;
  min-height: 200px;
  display: flex;
  flex-direction: column;
  border-radius: 4px;
  overflow: hidden;
}

.aigen-expression-insert-monaco {
  flex: 1;
  min-height: 200px;
  height: 100%;
}

.aigen-expression-insert-editor {
  flex: 1;
  width: 100%;
  min-height: 200px;
  padding: 10px 12px;
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-main);
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
  font-size: 13px;
  line-height: 1.5;
  resize: none;
  outline: none;
  box-sizing: border-box;

  &:focus {
    border-color: var(--aigen-primary, #1677ff);
  }
}

.aigen-expression-insert-preview-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 5px 10px;
  border-radius: 4px;
  border: 1px solid var(--aigen-border);
  background: var(--aigen-secondary, rgba(0, 0, 0, 0.02));
  font-size: 11px;
  flex-shrink: 0;
  overflow: hidden;

  &.is-ok {
    border-color: rgba(34, 197, 94, 0.35);
    background: rgba(34, 197, 94, 0.06);

    .aigen-expression-insert-preview-dot {
      background: #22c55e;
    }
  }

  &.is-error {
    border-color: rgba(239, 68, 68, 0.35);
    background: rgba(239, 68, 68, 0.06);

    .aigen-expression-insert-preview-dot {
      background: #ef4444;
    }

    .aigen-expression-insert-preview-value {
      color: #ef4444;
    }
  }
}

.aigen-expression-insert-preview-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.aigen-expression-insert-preview-label {
  font-weight: 500;
  color: var(--aigen-text-secondary);
  flex-shrink: 0;
}

.aigen-expression-insert-preview-value {
  flex: 1;
  min-width: 0;
  font-family: 'SFMono-Regular', Consolas, monospace;
  color: var(--aigen-text-main);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aigen-expression-insert-preview-tip {
  color: var(--aigen-text-helper, #94a3b8);
  line-height: 1.4;
}

.aigen-expression-insert-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: 52px;
  padding: 0 18px;
  border-top: 1px solid var(--aigen-border);
  background: var(--aigen-secondary, rgba(0, 0, 0, 0.015));
  flex-shrink: 0;
}

.aigen-expression-insert-error {
  font-size: 12px;
  color: var(--aigen-destructive, #ef4444);
}

.aigen-expression-insert-footer-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}

.aigen-expression-insert-shortcut {
  margin-right: 4px;
  font-size: 11px;
  color: var(--aigen-text-helper, #94a3b8);
}

.aigen-expr-btn {
  height: 30px;
  padding: 0 14px;
  border-radius: 4px;
  border: 1px solid var(--aigen-border);
  background: var(--aigen-designer-background, var(--aigen-background, #fff));
  color: var(--aigen-text-main);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.15s ease;

  &:hover:not(:disabled) {
    border-color: var(--aigen-primary, #1677ff);
    color: var(--aigen-primary, #1677ff);
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  &.is-primary {
    border-color: var(--aigen-primary, #1677ff);
    background: var(--aigen-primary, #1677ff);
    color: var(--aigen-primary-foreground, #fff);

    &:hover:not(:disabled) {
      opacity: 0.9;
      color: var(--aigen-primary-foreground, #fff);
    }
  }
}
</style>
