<script lang="ts" setup>
import type { ComponentSchema, ReactiveRule } from '@aigen-designer/types';
import type { RuleDraft, RuleOperator } from '@aigen-designer/utils';

import type {
  ExpressionField,
  ExpressionModel,
} from '../../../components/AigenActionDrawer/helper';

import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';

import { AigenIcon, useBindModel } from '@aigen-designer/base-ui';
import { useDesignerContext } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';
import {
  buildReactiveRule,
  createEmptyRuleDraft,
  findSchemas,
  getBehaviorLabel,
  getRuleSimpleCondition,
  inferRuleBehavior,
  isFormulaExpressionModel,
  RULE_BEHAVIOR_OPTIONS,
  RULE_OPERATOR_OPTIONS,
  UNARY_OPERATORS,
} from '@aigen-designer/utils';

import ExpressionInsert from '../../../components/ExpressionInsert/index.vue';
import { getSchemaLabel } from './linkHelper';

const props = defineProps<{
  open: boolean;
  rule: null | ReactiveRule;
}>();

const emit = defineEmits<{
  (e: 'save', rule: ReactiveRule, isEdit: boolean): void;
  (e: 'update:open', value: boolean): void;
}>();

const designer = useDesignerContext();
const pageSchema = designer.pageSchema;
const SelectComponent = pluginManager.component.get('select');
const { bindModel } = useBindModel('select');
const InputComponent = pluginManager.component.get('input');
const { bindModel: inputBindModel } = useBindModel('input');

const draft = reactive<RuleDraft>(createEmptyRuleDraft());
const formError = ref('');
const exprVisible = ref(false);
const exprInitial = ref('');

const isEditMode = computed(() => Boolean(props.rule));

const inputSchemas = computed(
  () =>
    findSchemas(
      pageSchema.schemas,
      (item) => Boolean(item.input) && Boolean(item.field),
    ) as ComponentSchema[],
);

const inputFields = computed<ExpressionField[]>(() =>
  inputSchemas.value.map((item) => ({
    field: String(item.field),
    label: item.label ?? String(item.field),
    type: item.type,
  })),
);

const allSchemas = computed(
  () =>
    findSchemas(pageSchema.schemas, (item) =>
      Boolean(item.id),
    ) as ComponentSchema[],
);

const targetOptions = computed(() =>
  allSchemas.value.map((item) => ({
    label: `${getSchemaLabel(item)}（${item.id}）`,
    value: String(item.id),
  })),
);

const sourceFieldOptions = computed(() =>
  inputSchemas.value.map((item) => ({
    label:
      item.label && item.label !== item.field
        ? `${item.label}（${item.field}）`
        : String(item.field),
    value: String(item.field),
  })),
);

const operatorOptions = RULE_OPERATOR_OPTIONS.map((item) => ({
  label: item.label,
  value: item.value,
}));

const booleanOptions = [
  { label: '是（true）', value: true },
  { label: '否（false）', value: false },
];

const sourceSchema = computed(
  () =>
    inputSchemas.value.find((item) => item.field === draft.sourceField) ?? null,
);

const conditionValueKind = computed<'boolean' | 'number' | 'options' | 'text'>(
  () => {
    const type = sourceSchema.value?.type ?? '';
    const hasOptions = Array.isArray(
      sourceSchema.value?.props?.options ??
        sourceSchema.value?.componentProps?.options,
    );
    if (
      hasOptions &&
      ['cascader', 'checkbox', 'radio', 'select'].includes(type)
    ) {
      return 'options';
    }
    if (type === 'switch' || type === 'checkbox') return 'boolean';
    if (['input-number', 'number', 'rate', 'slider'].includes(type)) {
      return 'number';
    }
    return 'text';
  },
);

const conditionValueOptions = computed(() => {
  const options =
    sourceSchema.value?.props?.options ??
    sourceSchema.value?.componentProps?.options;
  if (!Array.isArray(options)) return [];
  return options.map((item: any) =>
    typeof item === 'object'
      ? {
          label: String(item.label ?? item.value ?? ''),
          value: item.value,
        }
      : { label: String(item), value: item },
  );
});

const operatorModel = computed({
  get: () => draft.operator,
  set: (value: string) => {
    draft.operator = value as RuleOperator;
  },
});

const conditionValueModel = computed({
  get: () => draft.conditionValue,
  set: (value: any) => {
    draft.conditionValue = value;
  },
});

const needConditionValue = computed(
  () => draft.operator !== 'always' && !UNARY_OPERATORS.has(draft.operator),
);

const needValue = computed(() => draft.behavior === 'SET_VALUE');

function getFieldLabel(field: string): string {
  const schema = inputSchemas.value.find((item) => item.field === field);
  return schema ? getSchemaLabel(schema) : field;
}

function getTargetLabel(targetId: string): string {
  const schema = allSchemas.value.find((item) => item.id === targetId);
  return schema ? getSchemaLabel(schema) : `${targetId}（已删除）`;
}

function resetDraftForCreate() {
  const selected = designer.state.selectedNode;
  const defaultSource =
    selected?.input && selected?.field
      ? String(selected.field)
      : (inputSchemas.value[0]?.field ?? '');

  Object.assign(draft, createEmptyRuleDraft(), {
    sourceField: defaultSource,
    targetId: selected && selected.id && !selected.input ? selected.id : '',
  });
  formError.value = '';
}

function loadDraftFromRule(rule: ReactiveRule) {
  const condition = getRuleSimpleCondition(rule);
  const behavior = inferRuleBehavior(rule);
  const computedValue = rule.effects.computedValue;
  const isExpr = isFormulaExpressionModel(computedValue);
  Object.assign(draft, createEmptyRuleDraft(), {
    behavior,
    conditionValue:
      condition && condition.value !== undefined ? condition.value : '',
    constantValue:
      behavior === 'SET_VALUE' && !isExpr && typeof computedValue !== 'object'
        ? String(computedValue ?? '')
        : '',
    expressionValue: isExpr ? computedValue.content : '',
    operator: condition ? condition.operator : 'always',
    sourceField: condition?.field ?? '',
    targetId: rule.targetField,
    valueMode: isExpr ? 'expression' : 'constant',
  });
  formError.value = '';
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    if (props.rule) {
      loadDraftFromRule(props.rule);
    } else {
      resetDraftForCreate();
    }
  },
  { immediate: true },
);

function applyTemplate(template: 'CLEAR' | 'DISABLE' | 'HIDE' | 'SET_VALUE') {
  resetDraftForCreate();
  draft.behavior = template;
  if (template === 'HIDE' || template === 'DISABLE') {
    draft.operator = '==';
  }
}

function handleClose() {
  emit('update:open', false);
}

function handleExpressionConfirm(value: ExpressionModel) {
  draft.valueMode = 'expression';
  draft.expressionValue = value.content;
}

function openExpression() {
  exprInitial.value = draft.expressionValue;
  exprVisible.value = true;
}

function handleSave() {
  formError.value = '';
  if (!draft.behavior) {
    formError.value = '请选择联动效果';
    return;
  }
  if (!draft.targetId) {
    formError.value = '请选择受影响的目标元素';
    return;
  }
  if (draft.operator !== 'always' && !draft.sourceField) {
    formError.value = '请选择判断条件的字段';
    return;
  }
  if (
    draft.behavior === 'SET_VALUE' &&
    draft.valueMode === 'expression' &&
    !draft.expressionValue.trim()
  ) {
    formError.value = '请输入赋值公式，或改用常量';
    return;
  }

  const built = buildReactiveRule(draft, props.rule?.id);
  if (!built) {
    formError.value = '规则配置不完整';
    return;
  }
  if (props.rule) {
    built.enabled = props.rule.enabled !== false;
  }

  emit('save', built, Boolean(props.rule));
  emit('update:open', false);
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.open && !exprVisible.value) {
    handleClose();
  }
}

watch(
  () => props.open,
  (val) => {
    if (val) {
      window.addEventListener('keydown', handleKeydown);
    } else {
      window.removeEventListener('keydown', handleKeydown);
    }
  },
);

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
});
</script>

<template>
  <Teleport to="body">
    <Transition name="aigen-rule-drawer-mask">
      <div
        v-if="props.open"
        class="aigen-rule-drawer-mask"
        @click="handleClose"
      ></div>
    </Transition>
    <Transition name="aigen-rule-drawer-slide">
      <div
        v-if="props.open"
        class="aigen-rule-drawer"
        role="dialog"
        aria-modal="true"
        :aria-label="isEditMode ? '编辑联动规则' : '新建联动规则'"
      >
        <div class="aigen-rule-drawer__header">
          <div class="aigen-rule-drawer__title-wrap">
            <span class="aigen-rule-drawer__title">
              {{ isEditMode ? '编辑联动规则' : '新建联动规则' }}
            </span>
            <span class="aigen-rule-drawer__subtitle">
              基于表单字段变化自动计算条件与目标状态，支持预览与撤销
            </span>
          </div>
          <button
            type="button"
            class="aigen-rule-drawer__close"
            title="关闭"
            aria-label="关闭"
            @click="handleClose"
          >
            <AigenIcon name="icon--aigen--close" />
          </button>
        </div>

        <div class="aigen-rule-drawer__body">
          <!-- 新建模式快捷模板 -->
          <div v-if="!isEditMode" class="aigen-rule-drawer__presets">
            <span class="aigen-rule-drawer__preset-label">常用模板：</span>
            <button
              type="button"
              class="aigen-rule-preset-pill"
              @click="applyTemplate('HIDE')"
            >
              条件隐藏
            </button>
            <button
              type="button"
              class="aigen-rule-preset-pill"
              @click="applyTemplate('DISABLE')"
            >
              条件禁用
            </button>
            <button
              type="button"
              class="aigen-rule-preset-pill"
              @click="applyTemplate('SET_VALUE')"
            >
              公式赋值
            </button>
            <button
              type="button"
              class="aigen-rule-preset-pill"
              @click="applyTemplate('CLEAR')"
            >
              联动清空
            </button>
          </div>

          <!-- ① 当满足条件 -->
          <section class="aigen-rule-drawer__section">
            <div class="aigen-rule-drawer__sec-title">
              <span class="aigen-rule-drawer__sec-index">1</span>
              <span>当满足条件</span>
            </div>
            <div
              class="aigen-rule-drawer__grid"
              :class="{ 'is-three': needConditionValue }"
            >
              <div class="aigen-rule-drawer__field">
                <label class="aigen-rule-drawer__label">判断字段</label>
                <component
                  :is="SelectComponent"
                  v-model:[bindModel]="draft.sourceField"
                  :disabled="draft.operator === 'always'"
                  :options="sourceFieldOptions"
                  placeholder="选择源字段"
                  style="width: 100%"
                />
              </div>
              <div class="aigen-rule-drawer__field">
                <label class="aigen-rule-drawer__label">判断关系</label>
                <component
                  :is="SelectComponent"
                  v-model:[bindModel]="operatorModel"
                  :options="operatorOptions"
                  style="width: 100%"
                />
              </div>
              <div v-if="needConditionValue" class="aigen-rule-drawer__field">
                <label class="aigen-rule-drawer__label">比较值</label>
                <component
                  :is="SelectComponent"
                  v-if="
                    conditionValueKind === 'options' &&
                    conditionValueOptions.length
                  "
                  v-model:[bindModel]="conditionValueModel"
                  :options="conditionValueOptions"
                  placeholder="选择比较值"
                  style="width: 100%"
                />
                <component
                  :is="SelectComponent"
                  v-else-if="conditionValueKind === 'boolean'"
                  v-model:[bindModel]="conditionValueModel"
                  :options="booleanOptions"
                  placeholder="选择是 / 否"
                  style="width: 100%"
                />
                <component
                  :is="InputComponent"
                  v-else-if="InputComponent"
                  v-model:[inputBindModel]="draft.conditionValue"
                  :type="conditionValueKind === 'number' ? 'number' : 'text'"
                  placeholder="输入比较值"
                  style="width: 100%"
                />
                <input
                  v-else
                  v-model="draft.conditionValue"
                  :type="conditionValueKind === 'number' ? 'number' : 'text'"
                  class="aigen-rule-drawer__input"
                  placeholder="输入比较值"
                />
              </div>
            </div>
            <p
              v-if="draft.operator === 'always'"
              class="aigen-rule-drawer__tip"
            >
              无条件规则：页面加载后立即生效（例如“始终禁用某字段”）。
            </p>
          </section>

          <!-- ② 则执行联动 -->
          <section class="aigen-rule-drawer__section">
            <div class="aigen-rule-drawer__sec-title">
              <span class="aigen-rule-drawer__sec-index">2</span>
              <span>则执行联动</span>
            </div>

            <div class="aigen-rule-drawer__field">
              <label class="aigen-rule-drawer__label">影响目标元素</label>
              <component
                :is="SelectComponent"
                v-model:[bindModel]="draft.targetId"
                :options="targetOptions"
                placeholder="选择要显示 / 隐藏 / 禁用 / 赋值的目标元素"
                style="width: 100%"
              />
            </div>

            <div class="aigen-rule-drawer__field">
              <label class="aigen-rule-drawer__label">联动效果</label>
              <div class="aigen-rule-drawer__behaviors">
                <button
                  v-for="opt in RULE_BEHAVIOR_OPTIONS"
                  :key="opt.value"
                  type="button"
                  class="aigen-rule-drawer__behavior-btn"
                  :class="{ 'is-active': draft.behavior === opt.value }"
                  :title="opt.description"
                  @click="draft.behavior = opt.value"
                >
                  <AigenIcon :name="opt.icon" />
                  <span>{{ opt.label }}</span>
                </button>
              </div>
            </div>

            <div v-if="needValue" class="aigen-rule-drawer__field">
              <div class="aigen-rule-drawer__value-head">
                <label class="aigen-rule-drawer__label">赋的值</label>
                <div class="aigen-rule-drawer__mode-switch">
                  <button
                    type="button"
                    class="aigen-rule-mode-btn"
                    :class="{ 'is-active': draft.valueMode === 'constant' }"
                    @click="draft.valueMode = 'constant'"
                  >
                    常量
                  </button>
                  <button
                    type="button"
                    class="aigen-rule-mode-btn"
                    :class="{ 'is-active': draft.valueMode === 'expression' }"
                    @click="draft.valueMode = 'expression'"
                  >
                    公式
                  </button>
                </div>
              </div>
              <component
                :is="InputComponent"
                v-if="draft.valueMode === 'constant' && InputComponent"
                v-model:[inputBindModel]="draft.constantValue"
                placeholder="如：0、未填写、true"
                style="width: 100%"
              />
              <input
                v-else-if="draft.valueMode === 'constant'"
                v-model="draft.constantValue"
                type="text"
                class="aigen-rule-drawer__input"
                placeholder="如：0、未填写、true"
              />
              <div v-else class="aigen-rule-drawer__expr-wrap">
                <component
                  :is="InputComponent"
                  v-if="InputComponent"
                  v-model:[inputBindModel]="draft.expressionValue"
                  placeholder="如：$formData.qty * $formData.price"
                  style="flex: 1; min-width: 0"
                />
                <input
                  v-else
                  v-model="draft.expressionValue"
                  type="text"
                  class="aigen-rule-drawer__input"
                  placeholder="如：$formData.qty * $formData.price"
                />
                <button
                  type="button"
                  class="aigen-rule-drawer__fx-btn"
                  title="打开公式插入器"
                  @click="openExpression"
                >
                  ƒx
                </button>
              </div>
            </div>
          </section>

          <!-- 实时自然语言预览 -->
          <div class="aigen-rule-drawer__preview">
            <span class="aigen-rule-drawer__preview-tag">规则语义</span>
            <span class="aigen-rule-drawer__preview-text">
              <template v-if="!draft.behavior || !draft.targetId">
                选择条件与目标元素后，这里将生成直观的自然语言描述。
              </template>
              <template v-else-if="draft.operator === 'always'">
                始终 {{ getBehaviorLabel(draft.behavior) }}「{{
                  getTargetLabel(draft.targetId)
                }}」
              </template>
              <template v-else>
                当「{{ getFieldLabel(draft.sourceField) }}」
                {{
                  operatorOptions.find((item) => item.value === draft.operator)
                    ?.label
                }}{{
                  needConditionValue
                    ? `「${String(draft.conditionValue)}」`
                    : ''
                }}
                时，{{ getBehaviorLabel(draft.behavior) }}「{{
                  getTargetLabel(draft.targetId)
                }}」
              </template>
            </span>
          </div>
        </div>

        <div class="aigen-rule-drawer__footer">
          <span v-if="formError" class="aigen-rule-drawer__error">
            {{ formError }}
          </span>
          <div class="aigen-rule-drawer__actions">
            <button type="button" class="aigen-rule-btn" @click="handleClose">
              取消
            </button>
            <button
              type="button"
              class="aigen-rule-btn is-primary"
              @click="handleSave"
            >
              保存规则
            </button>
          </div>
        </div>

        <ExpressionInsert
          v-model:visible="exprVisible"
          :fields="inputFields"
          :initial-content="exprInitial"
          @confirm="handleExpressionConfirm"
        />
      </div>
    </Transition>
  </Teleport>
</template>

<style lang="less">
.aigen-rule-drawer-mask {
  position: fixed;
  inset: 0;
  z-index: 1290;
  background: rgba(15, 23, 42, 0.28);
}

.aigen-rule-drawer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 1300;
  width: min(560px, 100vw);
  display: flex;
  flex-direction: column;
  background: var(--aigen-designer-background, var(--aigen-background, #fff));
  color: var(--aigen-text-main);
  box-shadow: -8px 0 28px rgba(15, 23, 42, 0.14);

  // 统一所有 UI 库选择框 / 输入框尺寸规范（32px 高、6px 圆角、12px 字号）
  :deep(.ant-select),
  :deep(.ant-input-affix-wrapper),
  :deep(.ant-input),
  :deep(.el-select),
  :deep(.el-input),
  :deep(.n-select),
  :deep(.n-input) {
    font-size: 12px;
  }

  :deep(.ant-select-selector),
  :deep(.ant-input:not(textarea)),
  :deep(.ant-input-affix-wrapper),
  :deep(.el-input__wrapper),
  :deep(.el-select__wrapper),
  :deep(.n-base-selection),
  :deep(.n-input:not(.n-input--textarea)) {
    height: 32px !important;
    min-height: 32px !important;
    border-radius: 6px !important;
    font-size: 12px !important;
  }

  :deep(.ant-select-selection-item),
  :deep(.ant-select-selection-placeholder) {
    line-height: 30px !important;
    font-size: 12px !important;
  }
}

.aigen-rule-drawer-mask-enter-active,
.aigen-rule-drawer-mask-leave-active {
  transition: opacity 0.2s ease;
}

.aigen-rule-drawer-mask-enter-from,
.aigen-rule-drawer-mask-leave-to {
  opacity: 0;
}

.aigen-rule-drawer-slide-enter-active,
.aigen-rule-drawer-slide-leave-active {
  transition:
    transform 0.22s cubic-bezier(0.16, 1, 0.3, 1),
    opacity 0.18s ease;
}

.aigen-rule-drawer-slide-enter-from,
.aigen-rule-drawer-slide-leave-to {
  opacity: 0;
  transform: translateX(24px);
}

.aigen-rule-drawer__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--aigen-border);
  flex-shrink: 0;
}

.aigen-rule-drawer__title-wrap {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.aigen-rule-drawer__title {
  font-size: 14px;
  font-weight: 600;
  color: var(--aigen-text-main);
}

.aigen-rule-drawer__subtitle {
  font-size: 11px;
  color: var(--aigen-text-helper);
}

.aigen-rule-drawer__close {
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

.aigen-rule-drawer__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.aigen-rule-drawer__presets {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.aigen-rule-drawer__preset-label {
  font-size: 12px;
  color: var(--aigen-text-secondary);
}

.aigen-rule-preset-pill {
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-secondary);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s ease;

  &:hover {
    border-color: var(--aigen-primary);
    color: var(--aigen-primary);
    background: var(--aigen-primary-faded);
  }
}

.aigen-rule-drawer__section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--aigen-border);
  border-radius: 6px;
  background: var(--aigen-background, #fff);
}

.aigen-rule-drawer__sec-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--aigen-text-main);
}

.aigen-rule-drawer__sec-index {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--aigen-primary-faded);
  color: var(--aigen-primary);
  font-size: 11px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.aigen-rule-drawer__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;

  &.is-three {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.aigen-rule-drawer__field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.aigen-rule-drawer__label {
  font-size: 12px;
  color: var(--aigen-text-secondary);
}

.aigen-rule-drawer__input {
  flex: 1;
  width: 100%;
  height: 32px;
  padding: 0 11px;
  box-sizing: border-box;
  border: 1px solid var(--aigen-border);
  border-radius: 6px;
  background: var(--aigen-background, #fff);
  color: var(--aigen-text-main);
  font-size: 12px;
  outline: none;

  &:focus {
    border-color: var(--aigen-primary);
  }
}

.aigen-rule-drawer__tip {
  margin: 0;
  font-size: 11px;
  color: var(--aigen-text-helper);
}

.aigen-rule-drawer__behaviors {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 6px;
}

.aigen-rule-drawer__behavior-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 30px;
  padding: 0 6px;
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-secondary);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s ease;

  &:hover {
    border-color: var(--aigen-primary);
    color: var(--aigen-primary);
  }

  &.is-active {
    border-color: var(--aigen-primary);
    background: var(--aigen-primary-faded);
    color: var(--aigen-primary);
    font-weight: 500;
  }
}

.aigen-rule-drawer__value-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.aigen-rule-drawer__mode-switch {
  display: inline-flex;
  gap: 4px;
}

.aigen-rule-mode-btn {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-secondary);
  font-size: 11px;
  cursor: pointer;

  &.is-active {
    border-color: var(--aigen-primary);
    background: var(--aigen-primary-faded);
    color: var(--aigen-primary);
  }
}

.aigen-rule-drawer__expr-wrap {
  display: flex;
  gap: 6px;
}

.aigen-rule-drawer__fx-btn {
  width: 34px;
  height: 32px;
  flex-shrink: 0;
  border: 1px solid var(--aigen-border);
  border-radius: 6px;
  background: var(--aigen-background, #fff);
  color: var(--aigen-primary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;

  &:hover {
    background: var(--aigen-primary-faded);
    border-color: var(--aigen-primary);
  }
}

.aigen-rule-drawer__preview {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 4px;
  background: var(--aigen-secondary, rgba(0, 0, 0, 0.025));
  border: 1px solid var(--aigen-border);
  font-size: 12px;
}

.aigen-rule-drawer__preview-tag {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--aigen-primary-faded);
  color: var(--aigen-primary);
  font-size: 11px;
  font-weight: 500;
}

.aigen-rule-drawer__preview-text {
  color: var(--aigen-text-main);
  line-height: 1.5;
  word-break: break-word;
}

.aigen-rule-drawer__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-top: 1px solid var(--aigen-border);
  flex-shrink: 0;
}

.aigen-rule-drawer__error {
  font-size: 12px;
  color: var(--aigen-destructive, #ef4444);
}

.aigen-rule-drawer__actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}

.aigen-rule-btn {
  height: 28px;
  padding: 0 14px;
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-main);
  font-size: 12px;
  cursor: pointer;

  &:hover {
    border-color: var(--aigen-primary);
    color: var(--aigen-primary);
  }

  &.is-primary {
    border-color: var(--aigen-primary, #1677ff);
    background: var(--aigen-primary, #1677ff);
    color: var(--aigen-primary-foreground, #fff);

    &:hover {
      opacity: 0.9;
    }
  }
}
</style>
