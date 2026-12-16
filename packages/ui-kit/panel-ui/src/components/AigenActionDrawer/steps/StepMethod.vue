<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { ActionType } from '../helper';

import { computed, nextTick, ref, watch } from 'vue';

import { AigenIcon, useBindModel } from '@aigen-designer/base-ui';
import { useDesignerContext, usePageManager } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';

import AigenScriptEdit from '../../aigenActionModal/aigenScriptEdit.vue';
import {
  buildCustomFunctionTemplate,
  insertCustomFunctionToScript,
  isValidFunctionName,
  syncFunctionHeaderInCode,
} from '../helper';

/**
 * Step2 · 动作方法 / 函数选择：
 * - component / public：可搜索下拉选择器 + 单行方法说明；
 * - custom：可搜索下拉选择器 + 「+ 新增函数」（标准 MonacoEditor 代码格式 + 写法示例）+ 「页面脚本」源码面板。
 */
const props = defineProps<{
  componentSchema: ComponentSchema | null;
  methodName: string;
  type: '' | ActionType;
}>();

const emit = defineEmits<{
  (e: 'update:methodName', value: string): void;
}>();

const pageManager = usePageManager();
const { pageSchema } = useDesignerContext();
const SelectComponent = pluginManager.component.get('select');
const { bindModel } = useBindModel('select');
const InputComponent = pluginManager.component.get('input');
const { bindModel: inputBindModel } = useBindModel('input');
const MonacoEditor = pluginManager.component.get('monacoEditor');

const MONACO_CONFIG = {
  fontSize: 12,
  minimap: {
    enabled: false,
  },
  selectOnLineNumbers: true,
};

const FUNCTION_EXAMPLE = `// 可用上下文：aigen.find(id), setVar(key, val), emitEvent(name, data)
function handleSubmit(val) {
  const name = aigen.find('input_9620')?.getValue();
  setVar('userName', val ?? name);
}`;

interface MethodOption {
  description: string;
  label: string;
  value: string;
}

const isCustom = computed(() => props.type === 'custom');

const createOpen = ref(false);
const scriptOpen = ref(false);
const newFnName = ref('');
const newFnParams = ref('');
const newFnCode = ref(buildCustomFunctionTemplate('customHandler'));
const newFnEditorRef = ref<any>(null);
const createError = ref('');

function setNewFnEditorValue(nextCode: string) {
  newFnCode.value = nextCode;
  nextTick(() => {
    newFnEditorRef.value?.setValue?.(nextCode);
    newFnEditorRef.value?.getEditor?.()?.layout?.();
  });
}

watch(
  newFnEditorRef,
  (editor) => {
    if (!createOpen.value || !editor || typeof editor.setValue !== 'function') {
      return;
    }
    nextTick(() => {
      editor.setValue(newFnCode.value);
      editor.getEditor?.()?.layout?.();
    });
  },
  { flush: 'post' },
);

watch([newFnName, newFnParams], ([name, params]) => {
  if (!createOpen.value) return;
  const nextCode = syncFunctionHeaderInCode(newFnCode.value, name, params);
  if (nextCode !== newFnCode.value) {
    setNewFnEditorValue(nextCode);
  }
});

watch(
  () => props.type,
  (type) => {
    createOpen.value = false;
    scriptOpen.value = false;
    createError.value = '';
    if (
      type === 'custom' &&
      Object.keys(pageManager.funcs.value).length === 0 &&
      pageSchema.script?.trim()
    ) {
      pageManager.setMethods(pageSchema.script, false);
    }
  },
  { immediate: true },
);

const methodOptions = computed<MethodOption[]>(() => {
  if (props.type === 'component' && props.componentSchema) {
    const componentConfig = pluginManager.component.getConfigByType(
      props.componentSchema.type,
    );
    const actions = componentConfig?.config.action ?? [];
    return actions.map((item) => {
      const value = item.type;
      let description = item.describe ?? item.description ?? '';
      if (value === 'setAttr') description = '修改目标元素的某个属性';
      if (value === 'setValue') description = '设置目标元素的值';
      if (value === 'getValue') description = '获取目标元素的值';
      if (value === 'reset') description = '将目标元素重置为默认值或空值';
      return {
        description,
        label: item.describe ?? item.description ?? item.type,
        value,
      };
    });
  }

  if (props.type === 'custom') {
    return Object.entries(pageManager.funcs.value)
      .filter(([, value]) => typeof value === 'function')
      .map(([label]) => ({
        description: '页面脚本通过 defineExpose 暴露的自定义函数',
        label,
        value: label,
      }));
  }

  if (props.type === 'public') {
    return Object.entries(pluginManager.publicMethods.methodsMap)
      .filter(([name]) => name !== 'onEvent')
      .map(([label, method]) => ({
        description: method.description ?? '插件注册的公共方法',
        label: method.description ?? label,
        value: label,
      }));
  }

  return [];
});

const selectOptions = computed(() =>
  methodOptions.value.map((item) => ({
    label:
      item.label &&
      item.label !== item.value &&
      !item.label.includes(item.value)
        ? `${item.label} (${item.value})`
        : item.label || item.value,
    value: item.value,
  })),
);

const selectedMethodModel = computed<string | undefined>({
  get: () => props.methodName || undefined,
  set: (value) => {
    if (value !== undefined && value !== null) {
      emit('update:methodName', value);
    }
  },
});

const activeMethod = computed(() =>
  methodOptions.value.find((item) => item.value === props.methodName),
);

const fieldLabel = computed(() => {
  if (props.type === 'public') return '公共函数';
  if (props.type === 'custom') return '自定义函数';
  return '执行方法';
});

const emptyText = computed(() => {
  if (props.type === 'component') {
    return props.componentSchema ? '当前组件暂无可用方法' : '请先选择目标组件';
  }
  if (props.type === 'custom') return '暂无自定义函数，可点击右侧新增';
  return '暂无公共函数';
});

const helperText = computed(() => {
  if (props.type === 'custom') return '';
  if (methodOptions.value.length === 0) {
    if (props.type === 'component') {
      return props.componentSchema
        ? '该组件未注册动作方法，可改选输入类组件。'
        : '选择左侧目标组件后，可在此挑选可用方法。';
    }
    return '公共函数由插件注册，当前未检测到可用方法。';
  }

  const desc = activeMethod.value?.description?.trim();
  if (desc && desc !== activeMethod.value?.label) {
    return desc;
  }
  return '';
});

function toggleCreatePanel() {
  createOpen.value = !createOpen.value;
  if (createOpen.value) {
    scriptOpen.value = false;
    createError.value = '';
    newFnName.value = '';
    newFnParams.value = '';
    setNewFnEditorValue(buildCustomFunctionTemplate('customHandler'));
  }
}

function toggleScriptPanel() {
  scriptOpen.value = !scriptOpen.value;
  if (scriptOpen.value) {
    createOpen.value = false;
  }
}

function refreshScriptFuncs() {
  pageManager.setMethods(pageSchema.script ?? '', true);
}

function handleCreateFunction(openEditorAfterCreate: boolean) {
  createError.value = '';
  const cleanName = newFnName.value.trim();
  const validation = isValidFunctionName(cleanName);
  if (!validation.valid) {
    createError.value = validation.reason ?? '函数名称格式不合法';
    return;
  }

  if (methodOptions.value.some((item) => item.value === cleanName)) {
    createError.value = `函数「${cleanName}」已存在，请直接选择或更换名称`;
    return;
  }

  const prevScript = pageSchema.script ?? '';
  const nextScript = insertCustomFunctionToScript(prevScript, cleanName, {
    body: newFnCode.value,
    params: newFnParams.value,
  });

  // 先预编译校验；出错则回退到原脚本编译状态，避免污染页面脚本
  pageManager.setMethods(nextScript, true);
  if (pageManager.scriptError.value) {
    createError.value = `脚本语法错误：${pageManager.scriptError.value.message}`;
    pageManager.setMethods(prevScript, false);
    return;
  }

  pageSchema.script = nextScript;
  emit('update:methodName', cleanName);

  newFnName.value = '';
  newFnParams.value = '';
  newFnCode.value = buildCustomFunctionTemplate('customHandler');
  createOpen.value = false;
  if (openEditorAfterCreate) {
    scriptOpen.value = true;
  }
}
</script>

<template>
  <div class="aigen-step-method">
    <div class="aigen-step-field-head">
      <label class="aigen-step-field-label">{{ fieldLabel }}</label>
      <span
        v-if="props.type === 'component' && props.componentSchema"
        class="aigen-step-field-meta"
      >
        {{ props.componentSchema.type }}
      </span>
      <span v-else-if="isCustom" class="aigen-step-field-meta-text">
        已暴露 {{ methodOptions.length }} 个函数
      </span>
    </div>

    <div class="aigen-step-method-select-row">
      <div class="aigen-step-method-select-wrap">
        <component
          :is="SelectComponent"
          v-model:[bindModel]="selectedMethodModel"
          :options="selectOptions"
          :show-search="true"
          option-filter-prop="label"
          filterable
          :disabled="methodOptions.length === 0"
          :placeholder="
            methodOptions.length === 0 ? emptyText : `搜索并选择${fieldLabel}`
          "
          style="width: 100%"
        />
      </div>

      <template v-if="isCustom">
        <button
          type="button"
          class="aigen-step-method-action-btn"
          :class="{ 'is-active': createOpen }"
          @click="toggleCreatePanel"
        >
          <AigenIcon name="icon--aigen--add-rounded" />
          新增函数
        </button>
        <button
          type="button"
          class="aigen-step-method-icon-btn"
          :class="{ 'is-active': scriptOpen }"
          title="查看或编辑完整页面脚本"
          aria-label="页面脚本"
          @click="toggleScriptPanel"
        >
          <AigenIcon name="icon--behavior--file-text" />
        </button>
      </template>
    </div>

    <!-- 自定义函数标准编辑器新建面板 -->
    <div v-if="isCustom && createOpen" class="aigen-step-method-create">
      <div class="aigen-step-method-create__head">
        <span class="aigen-step-method-create__title">新建自定义函数</span>
        <span class="aigen-step-method-create__hint">
          写入页面脚本并加入 defineExpose
        </span>
      </div>

      <div class="aigen-step-method-create__grid">
        <div
          class="aigen-step-method-create__field"
          @keydown.enter.prevent="handleCreateFunction(false)"
        >
          <label class="aigen-step-method-create__label">
            函数名称 <span class="is-req">*</span>
          </label>
          <component
            :is="InputComponent"
            v-if="InputComponent"
            v-model:[inputBindModel]="newFnName"
            placeholder="如：handleSubmit"
            style="width: 100%"
          />
          <input
            v-else
            v-model="newFnName"
            type="text"
            class="aigen-step-method-create__input"
            placeholder="如：handleSubmit"
          />
        </div>
        <div class="aigen-step-method-create__field">
          <label class="aigen-step-method-create__label">
            形参名（可选）
          </label>
          <component
            :is="InputComponent"
            v-if="InputComponent"
            v-model:[inputBindModel]="newFnParams"
            placeholder="如：val, ctx"
            style="width: 100%"
          />
          <input
            v-else
            v-model="newFnParams"
            type="text"
            class="aigen-step-method-create__input"
            placeholder="如：val, ctx"
          />
        </div>
      </div>

      <div class="aigen-step-method-create__field">
        <div class="aigen-step-method-create__code-head">
          <label class="aigen-step-method-create__label">函数体代码</label>
          <span class="aigen-step-method-create__hint">
            支持标准 Prettier 格式化与全屏编写
          </span>
        </div>

        <div class="aigen-step-method-editor-wrap">
          <MonacoEditor
            v-if="MonacoEditor"
            ref="newFnEditorRef"
            v-model="newFnCode"
            auto-toggle-theme
            bordered
            language="javascript"
            line-numbers="on"
            :allow-fullscreen="true"
            :config="MONACO_CONFIG"
            class="aigen-step-method-monaco"
            @update:model-value="createError = ''"
          >
            <template #fullscreenFooter>
              <div class="aigen-step-method-tips">
                <div class="aigen-step-method-tips__title">函数写法示例</div>
                <pre class="aigen-step-method-tips__code">{{
                  FUNCTION_EXAMPLE
                }}</pre>
              </div>
            </template>
          </MonacoEditor>
          <textarea
            v-else
            v-model="newFnCode"
            rows="4"
            class="aigen-step-method-create__textarea"
            spellcheck="false"
            @input="createError = ''"
          ></textarea>
        </div>
      </div>

      <div class="aigen-step-method-tips">
        <div class="aigen-step-method-tips__title">函数写法示例</div>
        <pre class="aigen-step-method-tips__code">{{ FUNCTION_EXAMPLE }}</pre>
      </div>

      <div v-if="createError" class="aigen-step-method-create__error">
        {{ createError }}
      </div>

      <div class="aigen-step-method-create__foot">
        <button
          type="button"
          class="aigen-step-method-create__btn"
          @click="createOpen = false"
        >
          取消
        </button>
        <button
          type="button"
          class="aigen-step-method-create__btn"
          @click="handleCreateFunction(true)"
        >
          创建并编辑脚本
        </button>
        <button
          type="button"
          class="aigen-step-method-create__btn is-primary"
          @click="handleCreateFunction(false)"
        >
          创建并选中
        </button>
      </div>
    </div>

    <!-- 自定义函数展开的页面脚本编辑器 -->
    <div v-else-if="isCustom && scriptOpen" class="aigen-step-method-script">
      <div class="aigen-step-method-script__head">
        <span class="aigen-step-method-script__title">
          页面脚本源码（改动影响全页）
        </span>
        <div class="aigen-step-method-script__ops">
          <button
            type="button"
            class="aigen-step-method-script__btn"
            @click="refreshScriptFuncs"
          >
            应用刷新
          </button>
          <button
            type="button"
            class="aigen-step-method-script__btn"
            @click="scriptOpen = false"
          >
            收起
          </button>
        </div>
      </div>
      <div class="aigen-step-method-script__editor">
        <AigenScriptEdit :show-header="false" />
      </div>
    </div>

    <!-- 单行提示 / 状态栏 -->
    <div v-else-if="isCustom" class="aigen-step-method-custom-foot">
      <template v-if="activeMethod">
        <span>已选函数「{{ activeMethod.value }}」·</span>
        <button
          type="button"
          class="aigen-step-method-inline-link"
          @click="toggleScriptPanel"
        >
          在页面脚本中查看/编辑实现
        </button>
      </template>
      <template v-else-if="methodOptions.length === 0">
        <span>当前未暴露函数，点击右侧「新增函数」快速创建</span>
      </template>
      <template v-else>
        <span>选择函数或新增函数后，在下方配置调用参数与条件</span>
      </template>
    </div>

    <div v-else-if="helperText" class="aigen-step-method-desc">
      {{ helperText }}
    </div>
  </div>
</template>

<style scoped>
.aigen-step-method {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.aigen-step-field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 18px;
}

.aigen-step-field-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--aigen-text-secondary, #475569);
}

.aigen-step-field-meta {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: var(--aigen-text-helper, #64748b);
}

.aigen-step-field-meta-text {
  font-size: 11px;
  color: var(--aigen-text-helper, #64748b);
}

.aigen-step-method-select-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.aigen-step-method-select-wrap {
  flex: 1;
  min-width: 0;
}

.aigen-step-method-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--aigen-border, #e2e8f0);
  border-radius: 6px;
  background: var(--aigen-background, #ffffff);
  color: var(--aigen-primary, #1677ff);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;
}

.aigen-step-method-action-btn:hover,
.aigen-step-method-action-btn.is-active {
  border-color: var(--aigen-primary, #1677ff);
  background: var(--aigen-primary-faded, rgba(22, 119, 255, 0.08));
}

.aigen-step-method-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid var(--aigen-border, #e2e8f0);
  border-radius: 6px;
  background: var(--aigen-background, #ffffff);
  color: var(--aigen-text-secondary, #475569);
  font-size: 14px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.aigen-step-method-icon-btn:hover,
.aigen-step-method-icon-btn.is-active {
  border-color: var(--aigen-primary, #1677ff);
  color: var(--aigen-primary, #1677ff);
  background: var(--aigen-primary-faded, rgba(22, 119, 255, 0.08));
}

.aigen-step-method-create {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 2px;
  padding: 12px;
  border: 1px solid var(--aigen-border);
  border-radius: 6px;
  background: var(--aigen-background, #ffffff);
}

.aigen-step-method-create__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--aigen-border);
}

.aigen-step-method-create__title {
  font-size: 12px;
  font-weight: 600;
  color: var(--aigen-text-main);
}

.aigen-step-method-create__hint {
  font-size: 11px;
  color: var(--aigen-text-helper);
}

.aigen-step-method-create__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.aigen-step-method-create__field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.aigen-step-method-create__code-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.aigen-step-method-create__label {
  font-size: 12px;
  color: var(--aigen-text-secondary);
}

.aigen-step-method-create__label .is-req {
  color: var(--aigen-destructive, #ef4444);
}

.aigen-step-method-create__input,
.aigen-step-method-create__textarea {
  box-sizing: border-box;
  width: 100%;
  padding: 0 11px;
  border: 1px solid var(--aigen-border, #e2e8f0);
  border-radius: 6px;
  background: var(--aigen-background, #ffffff);
  color: var(--aigen-text-main);
  font-size: 12px;
  outline: none;
}

.aigen-step-method-create__input {
  height: 32px;
}

.aigen-step-method-create__textarea {
  padding: 8px 11px;
  min-height: 130px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  line-height: 1.5;
  resize: vertical;
}

.aigen-step-method-create__input:focus,
.aigen-step-method-create__textarea:focus {
  border-color: var(--aigen-primary, #1677ff);
}

.aigen-step-method-editor-wrap {
  height: 170px;
  display: flex;
  flex-direction: column;
  border-radius: 6px;
  overflow: hidden;
}

.aigen-step-method-monaco {
  flex: 1;
  min-height: 170px;
  height: 100%;
}

.aigen-step-method-tips {
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--aigen-secondary, rgba(0, 0, 0, 0.025));
  border: 1px solid var(--aigen-border);
}

.aigen-step-method-tips__title {
  font-size: 11px;
  font-weight: 500;
  color: var(--aigen-text-secondary);
  margin-bottom: 4px;
}

.aigen-step-method-tips__code {
  margin: 0;
  font-family: 'SFMono-Regular', Consolas, monospace;
  font-size: 11px;
  line-height: 1.55;
  color: var(--aigen-text-main);
  white-space: pre-wrap;
  word-break: break-word;
}

.aigen-step-method-create__error {
  font-size: 11px;
  color: var(--aigen-destructive, #ef4444);
}

.aigen-step-method-create__foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.aigen-step-method-create__btn {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--aigen-border, #e2e8f0);
  border-radius: 4px;
  background: var(--aigen-background, #ffffff);
  color: var(--aigen-text-main);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.aigen-step-method-create__btn:hover {
  border-color: var(--aigen-primary, #1677ff);
  color: var(--aigen-primary, #1677ff);
}

.aigen-step-method-create__btn.is-primary {
  border-color: var(--aigen-primary, #1677ff);
  background: var(--aigen-primary, #1677ff);
  color: var(--aigen-primary-foreground, #ffffff);
}

.aigen-step-method-script {
  margin-top: 2px;
  border: 1px solid var(--aigen-border);
  border-radius: 6px;
  overflow: hidden;
  background: var(--aigen-background, #ffffff);
}

.aigen-step-method-script__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  background: var(--aigen-secondary, #f8fafc);
  border-bottom: 1px solid var(--aigen-border);
}

.aigen-step-method-script__title {
  font-size: 12px;
  font-weight: 500;
  color: var(--aigen-text-main);
}

.aigen-step-method-script__ops {
  display: flex;
  align-items: center;
  gap: 6px;
}

.aigen-step-method-script__btn {
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  background: var(--aigen-background, #ffffff);
  color: var(--aigen-text-main);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
}

.aigen-step-method-script__btn:hover {
  border-color: var(--aigen-primary, #1677ff);
  color: var(--aigen-primary, #1677ff);
}

.aigen-step-method-script__editor {
  height: 260px;
  overflow: hidden;
}

.aigen-step-method-custom-foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  font-size: 11px;
  line-height: 16px;
  color: var(--aigen-text-helper, #64748b);
}

.aigen-step-method-inline-link {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--aigen-primary, #1677ff);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
}

.aigen-step-method-inline-link:hover {
  text-decoration: underline;
}

.aigen-step-method-desc {
  font-size: 11px;
  line-height: 16px;
  color: var(--aigen-text-helper, #64748b);
}
</style>
