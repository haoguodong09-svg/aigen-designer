<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { ActionDraft, ExpressionField, ExpressionModel } from '../helper';

import { computed, ref, watch } from 'vue';

import {
  AigenCollapse,
  AigenCollapsePanel,
  AigenIcon,
  AigenNode,
  AigenTooltip,
  useBindModel,
} from '@aigen-designer/base-ui';
import { useDesignerContext } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';
import { findSchemas, getUUID } from '@aigen-designer/utils';

import ExpressionInsert from '../../ExpressionInsert/index.vue';
import { getArgsArray, isExpressionValue, stringifyArgs } from '../helper';

/**
 * 参数配置（单屏动作编辑器的「参数与高级设置」区域）：
 * - 组件方法：按组件元数据 argsConfigs 渲染语义化表单，支持表达式；
 * - 自定义/公共函数：支持任意数量、任意类型的调用参数（不再限制为“事件参数”）；
 * - 事件广播：事件名 + 自由载荷（常量 / 公式）；
 * - API：URL、HTTP 方法、请求体；
 * - 页面跳转：URL、打开方式；
 * - 高级：动作命名、备注、延迟、执行条件、错误策略；
 * - 「自由参数」模式允许直接编辑 JSON 参数数组，覆盖所有未被元数据覆盖的场景。
 */
const props = defineProps<{
  actionItem: ActionDraft;
  componentSchema: ComponentSchema | null;
}>();

const emit = defineEmits<{
  (e: 'change', patch: Partial<ActionDraft>): void;
}>();

const SelectComponent = pluginManager.component.get('select');
const { bindModel } = useBindModel('select');

const { pageSchema } = useDesignerContext();

/** args 数组（JSON 字符串 ↔ 数组双向同步） */
const argsArray = ref<unknown[]>(getArgsArray(props.actionItem.args));

watch(
  () => props.actionItem.args,
  (value) => {
    argsArray.value = getArgsArray(value);
  },
);

function commitArgs(values: unknown[]) {
  argsArray.value = values;
  emit('change', { args: stringifyArgs(values) });
}

function setArg(index: number, value: unknown) {
  const values = [...argsArray.value];
  values[index] = value;
  commitArgs(values);
}

function addArg() {
  commitArgs([...argsArray.value, '']);
}

function removeArg(index: number) {
  const values = [...argsArray.value];
  values.splice(index, 1);
  commitArgs(values);
}

/** 指定下标参数是否为表达式对象 */
function isExprValue(index: number): boolean {
  return isExpressionValue(argsArray.value[index]);
}

/** 表达式内容展示文本 */
function getExpressionContent(index: number): string {
  const value = argsArray.value[index];
  return isExpressionValue(value) ? value.content : '';
}

/** 清除表达式，恢复为直接值编辑 */
function clearExpression(index: number, schema: ComponentSchema | null = null) {
  const fallback =
    schema && (schema.type === 'switch' || schema.type === 'checkbox')
      ? false
      : '';
  setArg(index, fallback);
}

/* ---------------- 组件方法参数 ---------------- */

const isComponent = computed(() => props.actionItem.type === 'component');

/** 组件动作参数配置（逻辑迁移自旧 modal，含「设置数据」特殊替换） */
const actionArgsConfigs = computed<ComponentSchema[]>(() => {
  if (props.actionItem.type !== 'component' || !props.componentSchema) {
    return [];
  }
  const config = pluginManager.component.getConfigByType(
    props.componentSchema.type,
  );
  const action = config?.config.action ?? [];
  const matched = action.find(
    (item) => item.type === props.actionItem.methodName,
  );
  if (!matched?.argsConfigs) return [];
  return matched.argsConfigs.map((item) => {
    if (item.label === '设置数据') {
      return {
        ...props.componentSchema,
        field: '0',
        id: getUUID(),
        label: '设置数据',
      } as ComponentSchema;
    }
    return item;
  });
});

/** 参数项显隐（show 支持 boolean / 函数） */
function isShow(item: ComponentSchema): boolean {
  if (typeof item.show === 'boolean') return item.show;
  if (typeof item.show === 'function') {
    return item.show({
      values: argsArray.value as unknown as Record<string, any>,
    });
  }
  return true;
}

/** 构造 AigenNode 渲染所需的属性编辑 schema */
function buildPropertySchema(item: ComponentSchema): ComponentSchema {
  return {
    ...item,
    noFormItem: true,
    props: {
      ...item.props,
      field: undefined,
      hidden: false,
      input: false,
    },
    show: true,
  };
}

/** setAttr 特殊处理 */
const isSetAttr = computed(
  () =>
    props.actionItem.type === 'component' &&
    props.actionItem.methodName === 'setAttr' &&
    Boolean(props.componentSchema),
);

const componentAttributes = computed(() => {
  if (!props.componentSchema) return [];
  const config = pluginManager.component.getConfigByType(
    props.componentSchema.type,
  );
  return (config?.config.attribute ?? []).filter(({ field }) =>
    String(field).startsWith('props'),
  );
});

const attrOptions = computed(() =>
  componentAttributes.value.map((attr) => ({
    label: attr.label ?? String(attr.field).replace('props.', ''),
    value: String(attr.field).replace('props.', ''),
  })),
);

const selectedAttr = computed({
  get: () =>
    typeof argsArray.value[0] === 'string'
      ? (argsArray.value[0] as string)
      : '',
  set: (value: string) => {
    const values = [value, ''];
    commitArgs(values);
  },
});

const selectedAttrSchema = computed(() => {
  const name = selectedAttr.value;
  if (!name) return null;
  return (
    componentAttributes.value.find(
      (attr) => String(attr.field).replace('props.', '') === name,
    ) ?? null
  );
});

watch(
  () => isSetAttr.value,
  (val) => {
    if (val && argsArray.value.length === 0) {
      commitArgs(['', '']);
    }
  },
  { immediate: true },
);

/* ---------------- 自由参数模式（JSON） ---------------- */

const argsMode = ref<'form' | 'json'>('form');
const jsonText = ref('');
const jsonError = ref('');
const jsonPlaceholder =
  'JSON 数组，例如 ["选项1", {"__isExpression__": true, "content": "$event[0]"}]';
/** 「自由参数（JSON）」标题旁问号提示：说明 JSON 与「添加参数」的用法 */
const jsonHelpTip =
  '用法：以 JSON 数组整体编辑调用参数，数组每一项对应一个参数。' +
  '支持常量（字符串 / 数字 / 布尔）与公式对象，' +
  '公式写法如 {"__isExpression__": true, "content": "$event[0]"}，' +
  '可用 $event[0]、$formData、$prev 等上下文。' +
  '编辑后点击「应用 JSON」生效，并与上方参数表单双向同步；' +
  '也可以先用「添加参数」逐个追加，再在此处整体微调。';

watch(argsMode, (mode) => {
  if (mode === 'json') {
    jsonText.value = JSON.stringify(argsArray.value, null, 2);
    jsonError.value = '';
  }
});

/** 「自由参数（JSON）」使用与高级设置相同的折叠面板，保持视觉一致 */
const jsonPanels = computed<string[]>({
  get: () => (argsMode.value === 'json' ? ['json'] : []),
  set: (value) => {
    argsMode.value = value.includes('json') ? 'json' : 'form';
  },
});

function applyJsonArgs() {
  try {
    const parsed = JSON.parse(jsonText.value || '[]');
    if (!Array.isArray(parsed)) {
      jsonError.value = '参数必须是 JSON 数组，例如 ["选项1", true]';
      return;
    }
    jsonError.value = '';
    commitArgs(parsed);
  } catch (error) {
    jsonError.value = `JSON 解析失败：${(error as Error).message}`;
  }
}

/* ---------------- 类型与公共函数语义参数 ---------------- */

const isCustom = computed(() => props.actionItem.type === 'custom');
const isPublic = computed(() => props.actionItem.type === 'public');
const isEvent = computed(() => props.actionItem.type === 'event');
const isApi = computed(() => props.actionItem.type === 'api');
const isNavigate = computed(() => props.actionItem.type === 'navigate');

interface PublicArgDef {
  label: string;
  placeholder: string;
  tip: string;
}

/** 公共方法的语义化参数与悬浮说明；空数组表示使用通用「参数 1/2…」 */
const publicArgDefs = computed<PublicArgDef[]>(() => {
  switch (props.actionItem.methodName) {
    case 'emitEvent': {
      return [
        {
          label: '事件名',
          placeholder: '如：order:created',
          tip: '广播的自定义事件名称，需与页面脚本 onEvent 或动作监听的事件名一致',
        },
        {
          label: '事件数据（可选）',
          placeholder: '事件载荷（常量、JSON 或 ƒx 公式）',
          tip: '可选参数：广播事件时附带传递给订阅方的数据载荷，支持常量、JSON 或 ƒx 动态公式',
        },
      ];
    }
    case 'getVar': {
      return [
        {
          label: '变量名',
          placeholder: '全局变量 Key，如 totalCount',
          tip: '要读取的页面全局变量名称，可在「变量」面板中查看或管理',
        },
      ];
    }
    case 'setVar': {
      return [
        {
          label: '变量名',
          placeholder: '全局变量 Key，如 totalCount',
          tip: '要修改的页面全局变量名称',
        },
        {
          label: '变量值',
          placeholder: '变量新值（支持常量或 ƒx 公式）',
          tip: '写入变量的新值，支持常量或 ƒx 公式（如 $event[0]）',
        },
      ];
    }
    default: {
      return [];
    }
  }
});

function getConfigArgTip(item: ComponentSchema): string {
  const baseLabel = String(item.label ?? '');
  const desc =
    typeof item.description === 'string' ? item.description.trim() : '';
  return desc && desc !== baseLabel ? `${baseLabel}：${desc}` : baseLabel;
}

/** 进入公共函数时按语义初始化参数结构 */
watch(
  () => [props.actionItem.type, props.actionItem.methodName],
  ([type, methodName]) => {
    if (type !== 'public') return;
    if (
      (methodName === 'emitEvent' || methodName === 'setVar') &&
      argsArray.value.length === 0
    ) {
      commitArgs(['', '']);
    } else if (methodName === 'getVar' && argsArray.value.length === 0) {
      commitArgs(['']);
    }
  },
  { immediate: true },
);

/* ---------------- 事件广播 ---------------- */

const eventName = computed({
  get: () => props.actionItem.methodName,
  set: (value: string) => emit('change', { methodName: value }),
});

const eventPayloadMode = ref<'constant' | 'expression'>('constant');
const eventPayloadText = ref('');

watch(
  () => props.actionItem.args,
  () => {
    const value = argsArray.value[0];
    if (isExpressionValue(value)) {
      eventPayloadMode.value = 'expression';
      eventPayloadText.value = value.content;
    } else if (value === undefined) {
      eventPayloadMode.value = 'constant';
      eventPayloadText.value = '';
    } else {
      eventPayloadMode.value = 'constant';
      eventPayloadText.value =
        typeof value === 'string' ? value : JSON.stringify(value);
    }
  },
  { immediate: true },
);

function commitEventPayload() {
  const text = eventPayloadText.value.trim();
  if (eventPayloadMode.value === 'expression') {
    commitArgs([text ? { __isExpression__: true, content: text } : undefined]);
    return;
  }
  if (!text) {
    commitArgs([]);
    return;
  }
  try {
    commitArgs([JSON.parse(text)]);
  } catch {
    commitArgs([text]);
  }
}

/* ---------------- API ---------------- */

const apiUrl = computed({
  get: () => props.actionItem.target ?? '',
  set: (value: string) => emit('change', { target: value }),
});

const apiMethod = computed({
  get: () => props.actionItem.methodName || 'get',
  set: (value: string) => emit('change', { methodName: value }),
});

const apiMethodOptions = [
  { label: 'GET 查询', value: 'get' },
  { label: 'POST 新增', value: 'post' },
  { label: 'PUT 更新', value: 'put' },
  { label: 'DELETE 删除', value: 'delete' },
  { label: 'PATCH 局部更新', value: 'patch' },
];

/* ---------------- 页面跳转 ---------------- */

const navigateUrl = computed({
  get: () => props.actionItem.target ?? '',
  set: (value: string) => emit('change', { target: value }),
});

const navigateTarget = computed({
  get: () => (argsArray.value[1] as string) || '_self',
  set: (value: string) => {
    const values = [...argsArray.value];
    values[1] = value;
    commitArgs(values);
  },
});

const navigateTargetOptions = [
  { label: '当前窗口', value: '_self' },
  { label: '新窗口', value: '_blank' },
];

/* ---------------- 表达式插入 ---------------- */

const exprVisible = ref(false);
const exprTargetIndex = ref(0);
const exprInitial = ref('');

/** 表达式插入器字段：事件参数 + 页面输入组件 + 管道上下文 */
const expressionFields = computed<ExpressionField[]>(() => {
  const eventParams: ExpressionField[] = [
    {
      field: '$event[0]',
      label: '事件参数①（如「值变化时」的新值）',
      type: 'event',
    },
    {
      field: '$event[1]',
      label: '事件参数②（如 原生事件对象）',
      type: 'event',
    },
    {
      field: '$prev',
      label: '上一步动作的返回值（管道）',
      type: 'event',
    },
    {
      field: '$formData',
      label: '当前表单数据对象',
      type: 'event',
    },
  ];
  const inputSchemas = findSchemas(
    pageSchema.schemas,
    (item) => Boolean(item.input) && Boolean(item.field),
  ) as ComponentSchema[];
  return [
    ...eventParams,
    ...inputSchemas.map((item) => ({
      field: item.field as string,
      label: item.label ?? (item.field as string),
      type: item.type,
    })),
  ];
});

function openExpression(index: number) {
  exprTargetIndex.value = index;
  exprInitial.value = getExpressionContent(index);
  exprVisible.value = true;
}

function handleExpressionConfirm(value: ExpressionModel) {
  setArg(exprTargetIndex.value, value);
}

/* ---------------- 高级设置 ---------------- */

const advancedOpen = ref<string[]>([]);

const nameText = computed({
  get: () => props.actionItem.name,
  set: (value: string) => emit('change', { name: value }),
});

const remarkText = computed({
  get: () => props.actionItem.remark,
  set: (value: string) => emit('change', { remark: value }),
});

const delayText = computed({
  get: () =>
    props.actionItem.delay === null || props.actionItem.delay === undefined
      ? ''
      : String(props.actionItem.delay),
  set: (value: string) => {
    const trimmed = value.trim();
    if (trimmed === '') {
      emit('change', { delay: null });
      return;
    }
    const parsed = Number(trimmed);
    emit('change', { delay: Number.isNaN(parsed) ? null : parsed });
  },
});

const onErrorModel = computed({
  get: () => props.actionItem.onError ?? 'abort',
  set: (value: string) =>
    emit('change', { onError: value as ActionDraft['onError'] }),
});

const onErrorOptions = [
  { label: '失败即中断后续动作', value: 'abort' },
  { label: '失败后继续执行', value: 'continue' },
];

/* ---------------- 执行条件 ---------------- */

const CONDITION_OPERATORS = [
  { label: '等于', value: '==' },
  { label: '不等于', value: '!=' },
  { label: '包含', value: 'contains' },
  { label: '为空', value: 'empty' },
  { label: '不为空', value: 'notEmpty' },
  { label: '大于', value: '>' },
  { label: '大于等于', value: '>=' },
  { label: '小于', value: '<' },
  { label: '小于等于', value: '<=' },
];

const conditionFieldOptions = computed(() => {
  const inputSchemas = findSchemas(
    pageSchema.schemas,
    (item) => Boolean(item.input) && Boolean(item.field),
  ) as ComponentSchema[];
  return inputSchemas.map((item) => ({
    label: item.label ?? String(item.field),
    value: item.field as string,
  }));
});

const conditionEnabled = ref(false);
const conditionField = ref('');
const conditionOperator = ref('==');
const conditionValue = ref('');

watch(
  () => props.actionItem.condition,
  (condition) => {
    const first = condition?.items?.[0];
    if (!first || !('field' in first)) {
      conditionEnabled.value = false;
      conditionField.value = '';
      conditionValue.value = '';
      return;
    }
    conditionEnabled.value = true;
    conditionField.value = first.field;
    conditionOperator.value = String(first.operator);
    conditionValue.value =
      first.value === undefined || first.value === null
        ? ''
        : String(first.value);
  },
  { immediate: true },
);

function commitCondition() {
  if (!conditionEnabled.value || !conditionField.value) {
    emit('change', { condition: null });
    return;
  }
  const item: any = {
    field: conditionField.value,
    operator: conditionOperator.value,
  };
  if (!['empty', 'notEmpty'].includes(conditionOperator.value)) {
    item.value = conditionValue.value;
  }
  emit('change', { condition: { logic: 'AND', items: [item] } });
}

watch(
  [conditionEnabled, conditionField, conditionOperator, conditionValue],
  () => commitCondition(),
);
</script>

<template>
  <div class="aigen-step-args">
    <!-- 事件广播 -->
    <div v-if="isEvent" class="aigen-step-args-body">
      <div class="aigen-step-args-row">
        <span class="aigen-step-args-row-label">事件名</span>
        <div class="aigen-step-args-row-input">
          <input
            v-model="eventName"
            type="text"
            class="aigen-step-args-input"
            placeholder="如：order:created（供 emitEvent / 脚本订阅）"
          />
        </div>
      </div>
      <div class="aigen-step-args-row aigen-step-args-row--top">
        <span class="aigen-step-args-row-label">事件数据</span>
        <div class="aigen-step-args-row-input">
          <div class="aigen-step-args-mode">
            <label class="aigen-radio">
              <input
                v-model="eventPayloadMode"
                type="radio"
                value="constant"
                @change="commitEventPayload"
              />
              常量 / JSON
            </label>
            <label class="aigen-radio">
              <input
                v-model="eventPayloadMode"
                type="radio"
                value="expression"
                @change="commitEventPayload"
              />
              公式
            </label>
            <button
              type="button"
              class="aigen-step-args-fx"
              title="使用公式"
              @click="openExpression(0)"
            >
              ƒx
            </button>
          </div>
          <textarea
            v-model="eventPayloadText"
            class="aigen-step-args-textarea"
            rows="3"
            :placeholder="
              eventPayloadMode === 'expression'
                ? '如：$event[0] 或 $formData'
                : '可留空；支持 JSON，如 {&quot;id&quot;: 1}'
            "
            @blur="commitEventPayload"
          ></textarea>
        </div>
      </div>
      <p class="aigen-step-args-tip">
        事件广播后，可通过页面的「公共函数
        emitEvent」或脚本订阅；事件名自定义，不受预置列表限制。
      </p>
    </div>

    <!-- API 请求 -->
    <div v-else-if="isApi" class="aigen-step-args-body">
      <div class="aigen-step-args-row">
        <span class="aigen-step-args-row-label">请求地址</span>
        <div class="aigen-step-args-row-input">
          <input
            v-model="apiUrl"
            type="text"
            class="aigen-step-args-input"
            placeholder="https://api.example.com/users"
          />
        </div>
      </div>
      <div class="aigen-step-args-row">
        <span class="aigen-step-args-row-label">请求方法</span>
        <div class="aigen-step-args-row-input">
          <component
            :is="SelectComponent"
            v-model:[bindModel]="apiMethod"
            :options="apiMethodOptions"
            style="width: 100%"
          />
        </div>
      </div>
      <div class="aigen-step-args-row aigen-step-args-row--top">
        <span class="aigen-step-args-row-label">请求数据</span>
        <div class="aigen-step-args-row-input">
          <div class="aigen-step-args-mode">
            <span class="aigen-step-args-mode-text">JSON 或公式</span>
            <button
              type="button"
              class="aigen-step-args-fx"
              title="使用公式（如 $prev、$formData）"
              @click="openExpression(0)"
            >
              ƒx
            </button>
          </div>
          <textarea
            v-model="eventPayloadText"
            class="aigen-step-args-textarea"
            rows="4"
            placeholder="可留空；GET 时作为查询参数，其余作为 JSON Body"
            @blur="commitEventPayload"
          ></textarea>
        </div>
      </div>
      <p class="aigen-step-args-tip">
        接口返回值会自动进入管道上下文：下一步动作可用 $prev 引用。
      </p>
    </div>

    <!-- 页面跳转 -->
    <div v-else-if="isNavigate" class="aigen-step-args-body">
      <div class="aigen-step-args-row">
        <span class="aigen-step-args-row-label">跳转地址</span>
        <div class="aigen-step-args-row-input">
          <input
            v-model="navigateUrl"
            type="text"
            class="aigen-step-args-input"
            placeholder="https://… 或 /path"
          />
        </div>
      </div>
      <div class="aigen-step-args-row">
        <span class="aigen-step-args-row-label">打开方式</span>
        <div class="aigen-step-args-row-input">
          <component
            :is="SelectComponent"
            v-model:[bindModel]="navigateTarget"
            :options="navigateTargetOptions"
            style="width: 100%"
          />
        </div>
      </div>
    </div>

    <!-- 操作组件 -->
    <div
      v-else-if="isComponent && componentSchema"
      class="aigen-step-args-body"
    >
      <!-- setAttr：属性下拉 + 值输入框 -->
      <div v-if="isSetAttr" class="aigen-step-args-setattr">
        <div class="aigen-step-args-row">
          <span class="aigen-step-args-row-label">选择属性</span>
          <div class="aigen-step-args-row-input">
            <component
              :is="SelectComponent"
              v-model:[bindModel]="selectedAttr"
              :options="attrOptions"
              placeholder="请选择属性"
              style="width: 100%"
            />
          </div>
        </div>
        <p v-if="selectedAttr === 'defaultValue'" class="aigen-step-args-tip">
          默认值属于初始化属性：动作触发时会立即把该值应用到目标元素的当前值。
        </p>
        <div v-if="selectedAttrSchema" class="aigen-step-args-row">
          <span class="aigen-step-args-row-label">属性值</span>
          <div class="aigen-step-args-row-input">
            <div v-if="isExprValue(1)" class="aigen-step-args-expr-chip">
              <span
                class="aigen-step-args-expr-chip-code"
                :title="getExpressionContent(1)"
              >
                {{ getExpressionContent(1) }}
              </span>
              <button
                type="button"
                class="aigen-step-args-expr-chip-btn"
                @click="openExpression(1)"
              >
                编辑
              </button>
              <button
                type="button"
                class="aigen-step-args-expr-chip-btn"
                @click="clearExpression(1, selectedAttrSchema)"
              >
                改为直接值
              </button>
            </div>
            <AigenNode
              v-else
              is-property
              :component-schema="buildPropertySchema(selectedAttrSchema)"
              :model-value="argsArray[1]"
              @update:model-value="setArg(1, $event)"
            />
          </div>
          <button
            type="button"
            class="aigen-step-args-fx"
            title="使用表达式"
            @click="openExpression(1)"
          >
            ƒx
          </button>
        </div>
        <div v-else class="aigen-step-args-empty">请先选择属性</div>
      </div>

      <!-- 普通参数 -->
      <div v-else-if="actionArgsConfigs.length" class="aigen-step-args-list">
        <div
          v-for="item in actionArgsConfigs"
          :key="item.id"
          v-show="isShow(item)"
          class="aigen-step-args-row"
        >
          <AigenTooltip
            trigger="hover"
            placement="top"
            :mouse-enter-delay="150"
            :content="getConfigArgTip(item)"
          >
            <span class="aigen-step-args-row-label">
              <span class="aigen-step-args-row-label__text">
                {{ item.label }}
              </span>
              <span
                v-if="item.description"
                class="aigen-step-args-row-label__help"
                aria-label="参数说明"
              >
                <AigenIcon name="icon--aigen--help-outline-rounded" />
              </span>
            </span>
          </AigenTooltip>
          <div class="aigen-step-args-row-input">
            <div
              v-if="isExprValue(Number(item.field))"
              class="aigen-step-args-expr-chip"
            >
              <span
                class="aigen-step-args-expr-chip-code"
                :title="getExpressionContent(Number(item.field))"
              >
                {{ getExpressionContent(Number(item.field)) }}
              </span>
              <button
                type="button"
                class="aigen-step-args-expr-chip-btn"
                @click="openExpression(Number(item.field))"
              >
                编辑
              </button>
              <button
                type="button"
                class="aigen-step-args-expr-chip-btn"
                @click="clearExpression(Number(item.field), item)"
              >
                改为直接值
              </button>
            </div>
            <AigenNode
              v-else
              is-property
              :component-schema="buildPropertySchema(item)"
              :model-value="argsArray[Number(item.field)]"
              @update:model-value="setArg(Number(item.field), $event)"
            />
          </div>
          <button
            type="button"
            class="aigen-step-args-fx"
            title="使用表达式"
            @click="openExpression(Number(item.field))"
          >
            ƒx
          </button>
        </div>
      </div>
      <!-- 自由追加参数 -->
      <div
        v-if="!isSetAttr && argsArray.length > actionArgsConfigs.length"
        class="aigen-step-args-list"
      >
        <div
          v-for="(_, index) in argsArray.slice(actionArgsConfigs.length)"
          :key="`free-${index}`"
          class="aigen-step-args-row"
        >
          <span class="aigen-step-args-row-label">
            参数 {{ actionArgsConfigs.length + index + 1 }}
          </span>
          <div class="aigen-step-args-row-input">
            <div
              v-if="isExprValue(actionArgsConfigs.length + index)"
              class="aigen-step-args-expr-chip"
            >
              <span
                class="aigen-step-args-expr-chip-code"
                :title="getExpressionContent(actionArgsConfigs.length + index)"
              >
                {{ getExpressionContent(actionArgsConfigs.length + index) }}
              </span>
              <button
                type="button"
                class="aigen-step-args-expr-chip-btn"
                @click="openExpression(actionArgsConfigs.length + index)"
              >
                编辑
              </button>
              <button
                type="button"
                class="aigen-step-args-expr-chip-btn"
                @click="clearExpression(actionArgsConfigs.length + index)"
              >
                改为直接值
              </button>
            </div>
            <input
              v-else
              type="text"
              class="aigen-step-args-input"
              :value="argsArray[actionArgsConfigs.length + index]"
              placeholder="参数值"
              @input="
                setArg(
                  actionArgsConfigs.length + index,
                  ($event.target as HTMLInputElement).value,
                )
              "
            />
          </div>
          <button
            type="button"
            class="aigen-step-args-fx"
            title="使用表达式"
            @click="openExpression(actionArgsConfigs.length + index)"
          >
            ƒx
          </button>
          <button
            type="button"
            class="aigen-step-args-remove"
            title="删除参数"
            @click="removeArg(actionArgsConfigs.length + index)"
          >
            ×
          </button>
        </div>
      </div>

      <div v-if="!isSetAttr" class="aigen-step-args-toolbar">
        <button type="button" class="aigen-step-args-add-btn" @click="addArg">
          <AigenIcon name="icon--aigen--add-rounded" />
          添加参数
        </button>
        <span
          v-if="!actionArgsConfigs.length && argsArray.length === 0"
          class="aigen-step-args-inline-hint"
        >
          {{
            actionItem.methodName
              ? '该方法无预置参数，可按需追加或使用自由 JSON'
              : '选择方法后显示对应参数，也可直接追加自定义参数'
          }}
        </span>
      </div>
    </div>

    <!-- 自定义函数调用参数（选择与新增函数已前移至 Step 2） -->
    <div v-else-if="isCustom" class="aigen-step-args-body">
      <div
        v-for="(_, index) in argsArray"
        :key="`custom-${index}`"
        class="aigen-step-args-row"
      >
        <span class="aigen-step-args-row-label">参数 {{ index + 1 }}</span>
        <div class="aigen-step-args-row-input">
          <div v-if="isExprValue(index)" class="aigen-step-args-expr-chip">
            <span
              class="aigen-step-args-expr-chip-code"
              :title="getExpressionContent(index)"
            >
              {{ getExpressionContent(index) }}
            </span>
            <button
              type="button"
              class="aigen-step-args-expr-chip-btn"
              @click="openExpression(index)"
            >
              编辑
            </button>
            <button
              type="button"
              class="aigen-step-args-expr-chip-btn"
              @click="clearExpression(index)"
            >
              改为直接值
            </button>
          </div>
          <input
            v-else
            type="text"
            class="aigen-step-args-input"
            :value="argsArray[index]"
            placeholder="参数值（可选公式）"
            @input="setArg(index, ($event.target as HTMLInputElement).value)"
          />
        </div>
        <button
          type="button"
          class="aigen-step-args-fx"
          title="使用表达式"
          @click="openExpression(index)"
        >
          ƒx
        </button>
        <button
          type="button"
          class="aigen-step-args-remove"
          title="删除参数"
          @click="removeArg(index)"
        >
          ×
        </button>
      </div>

      <div class="aigen-step-args-toolbar">
        <button type="button" class="aigen-step-args-add-btn" @click="addArg">
          <AigenIcon name="icon--aigen--add-rounded" />
          添加调用参数
        </button>
        <span class="aigen-step-args-inline-hint">
          {{
            actionItem.methodName
              ? `按顺序传参给「${actionItem.methodName}」，支持 ƒx 引用上下文`
              : '请先在上方「2 选择函数」中选定或新增函数，再按需传参'
          }}
        </span>
      </div>
    </div>

    <!-- 公共函数 -->
    <div v-else-if="isPublic" class="aigen-step-args-body">
      <div
        v-for="(def, index) in publicArgDefs.length
          ? publicArgDefs
          : argsArray.map((_, i) => ({
              label: `参数 ${i + 1}`,
              placeholder: '参数值（可选公式）',
              tip: `第 ${i + 1} 个按顺序传入公共函数的参数`,
            }))"
        :key="`public-${index}`"
        class="aigen-step-args-row"
      >
        <AigenTooltip
          trigger="hover"
          placement="top"
          :mouse-enter-delay="150"
          :content="def.tip"
        >
          <span class="aigen-step-args-row-label">
            <span class="aigen-step-args-row-label__text">{{ def.label }}</span>
            <span class="aigen-step-args-row-label__help" :aria-label="def.tip">
              <AigenIcon name="icon--aigen--help-outline-rounded" />
            </span>
          </span>
        </AigenTooltip>
        <div class="aigen-step-args-row-input">
          <div v-if="isExprValue(index)" class="aigen-step-args-expr-chip">
            <span
              class="aigen-step-args-expr-chip-code"
              :title="getExpressionContent(index)"
            >
              {{ getExpressionContent(index) }}
            </span>
            <button
              type="button"
              class="aigen-step-args-expr-chip-btn"
              @click="openExpression(index)"
            >
              编辑
            </button>
            <button
              type="button"
              class="aigen-step-args-expr-chip-btn"
              @click="clearExpression(index)"
            >
              改为直接值
            </button>
          </div>
          <input
            v-else
            type="text"
            class="aigen-step-args-input"
            :value="argsArray[index]"
            :placeholder="def.placeholder"
            @input="setArg(index, ($event.target as HTMLInputElement).value)"
          />
        </div>
        <button
          type="button"
          class="aigen-step-args-fx"
          title="使用表达式"
          @click="openExpression(index)"
        >
          ƒx
        </button>
        <button
          v-if="!publicArgDefs.length || index >= publicArgDefs.length"
          type="button"
          class="aigen-step-args-remove"
          title="删除参数"
          @click="removeArg(index)"
        >
          ×
        </button>
      </div>
      <div class="aigen-step-args-toolbar">
        <button type="button" class="aigen-step-args-add-btn" @click="addArg">
          <AigenIcon name="icon--aigen--add-rounded" />
          添加参数
        </button>
        <span class="aigen-step-args-inline-hint">
          参数按顺序传给公共函数
        </span>
      </div>
    </div>

    <!-- 自由参数（JSON）模式：与高级设置共用折叠面板样式 -->
    <AigenCollapse v-model="jsonPanels">
      <AigenCollapsePanel name="json">
        <template #header>
          <span class="aigen-step-args-json-head">
            <span class="aigen-step-args-json-title">自由参数（JSON）</span>
            <AigenTooltip
              trigger="hover"
              placement="top"
              :mouse-enter-delay="200"
              :content="jsonHelpTip"
            >
              <span
                class="aigen-step-args-json-help"
                aria-label="自由参数（JSON）使用说明"
                @click.stop
              >
                <AigenIcon name="icon--aigen--help-outline-rounded" />
              </span>
            </AigenTooltip>
          </span>
        </template>
        <div class="aigen-step-args-json-body">
          <textarea
            v-model="jsonText"
            class="aigen-step-args-textarea"
            rows="5"
            spellcheck="false"
            :placeholder="jsonPlaceholder"
            @blur="applyJsonArgs"
          ></textarea>
          <div class="aigen-step-args-json-foot">
            <span v-if="jsonError" class="aigen-step-args-error">{{
              jsonError
            }}</span>
            <span v-else class="aigen-step-args-tip">
              支持常量与表达式对象，点击「应用 JSON」与表单同步。
            </span>
            <button
              type="button"
              class="aigen-step-args-mini-btn"
              @click="applyJsonArgs"
            >
              应用 JSON
            </button>
          </div>
        </div>
      </AigenCollapsePanel>
    </AigenCollapse>

    <!-- 高级设置 -->
    <AigenCollapse v-model="advancedOpen">
      <AigenCollapsePanel name="advanced">
        <template #header>
          <span class="aigen-step-args-json-title">高级设置（可选）</span>
        </template>
        <div class="aigen-step-args-advanced-body">
          <div class="aigen-step-args-row">
            <span class="aigen-step-args-row-label">动作名称</span>
            <input
              v-model="nameText"
              type="text"
              class="aigen-step-args-input"
              placeholder="给动作起个名字（可选）"
            />
          </div>
          <div class="aigen-step-args-row aigen-step-args-row--top">
            <span class="aigen-step-args-row-label">备注</span>
            <textarea
              v-model="remarkText"
              rows="2"
              class="aigen-step-args-textarea"
              placeholder="备注信息（可选）"
            ></textarea>
          </div>
          <div class="aigen-step-args-row">
            <span class="aigen-step-args-row-label">延迟 ms</span>
            <input
              v-model="delayText"
              type="number"
              min="0"
              class="aigen-step-args-input aigen-step-args-input--num"
              placeholder="0"
            />
          </div>
          <div class="aigen-step-args-row">
            <span class="aigen-step-args-row-label">失败策略</span>
            <div class="aigen-step-args-row-input">
              <component
                :is="SelectComponent"
                v-model:[bindModel]="onErrorModel"
                :options="onErrorOptions"
                style="width: 100%"
              />
            </div>
          </div>

          <!-- 执行条件 -->
          <div class="aigen-step-args-row aigen-step-args-row--top">
            <span class="aigen-step-args-row-label">执行条件</span>
            <div class="aigen-step-args-row-input">
              <label class="aigen-check">
                <input v-model="conditionEnabled" type="checkbox" />
                满足条件时才执行本动作
              </label>
              <div v-if="conditionEnabled" class="aigen-step-args-condition">
                <component
                  :is="SelectComponent"
                  v-model:[bindModel]="conditionField"
                  :options="conditionFieldOptions"
                  placeholder="判断字段"
                  style="width: 100%"
                />
                <div class="aigen-step-args-condition__row">
                  <component
                    :is="SelectComponent"
                    v-model:[bindModel]="conditionOperator"
                    :options="CONDITION_OPERATORS"
                    style="width: 100%"
                  />
                  <input
                    v-model="conditionValue"
                    type="text"
                    class="aigen-step-args-input"
                    placeholder="比较值"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </AigenCollapsePanel>
    </AigenCollapse>

    <ExpressionInsert
      v-model:visible="exprVisible"
      :fields="expressionFields"
      :initial-content="exprInitial"
      @confirm="handleExpressionConfirm"
    />
  </div>
</template>

<style scoped>
.aigen-step-args {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.aigen-step-args-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.aigen-step-args-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.aigen-step-args-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.aigen-step-args-row--top {
  align-items: flex-start;
}

.aigen-step-args-row-label {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
  width: 116px;
  font-size: 12px;
  color: var(--aigen-text-secondary);
}

.aigen-step-args-row-label__text {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aigen-step-args-row-label__help {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-size: 12px;
  color: var(--aigen-text-helper);
  cursor: help;
  transition: color 0.15s ease;
}

.aigen-step-args-row-label__help:hover {
  color: var(--aigen-primary);
}

.aigen-step-args-row--top .aigen-step-args-row-label {
  padding-top: 7px;
}

.aigen-step-args-row-input {
  flex: 1;
  min-width: 0;
}

.aigen-step-args-setattr {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.aigen-step-args-expr-chip {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 32px;
  padding: 0 8px;
  color: var(--aigen-primary);
  background-color: var(--aigen-primary-faded);
  border: 1px dashed var(--aigen-primary);
  border-radius: var(--aigen-radius);
}

.aigen-step-args-expr-chip-code {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-family: monospace;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aigen-step-args-expr-chip-btn {
  flex-shrink: 0;
  padding: 0 2px;
  font-size: 12px;
  color: inherit;
  cursor: pointer;
  background-color: transparent;
  border: none;

  &:hover {
    text-decoration: underline;
  }
}

.aigen-step-args-fx {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 34px;
  height: 32px;
  padding: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  font-weight: 600;
  color: var(--aigen-primary);
  cursor: pointer;
  background: var(--aigen-background, #fff);
  border: 1px solid var(--aigen-border);
  border-radius: 6px;
  transition: all 0.15s ease;
}

.aigen-step-args-fx:hover {
  color: var(--aigen-primary);
  background: var(--aigen-primary-faded);
  border-color: var(--aigen-primary);
}

.aigen-step-args-remove {
  flex-shrink: 0;
  width: 28px;
  height: 32px;
  font-size: 14px;
  line-height: 1;
  color: var(--aigen-text-helper);
  cursor: pointer;
  background: transparent;
  border: none;
  border-radius: 4px;
}

.aigen-step-args-remove:hover {
  color: var(--aigen-destructive);
  background: var(--aigen-muted);
}

.aigen-step-args-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.aigen-step-args-add-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  font-family: inherit;
  font-size: 12px;
  color: var(--aigen-primary);
  cursor: pointer;
  background: transparent;
  border: 1px dashed var(--aigen-border);
  border-radius: 4px;
  transition: all 0.15s ease;
}

.aigen-step-args-add-btn:hover {
  border-color: var(--aigen-primary);
  background: var(--aigen-primary-faded);
}

.aigen-step-args-inline-hint {
  font-size: 11px;
  line-height: 18px;
  color: var(--aigen-text-helper);
}

.aigen-step-args-mini-btn {
  height: 26px;
  padding: 0 10px;
  font-family: inherit;
  font-size: 12px;
  color: var(--aigen-text-main);
  cursor: pointer;
  background: var(--aigen-background, #fff);
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
}

.aigen-step-args-mini-btn:hover {
  border-color: var(--aigen-primary);
  color: var(--aigen-primary);
}

.aigen-step-args-input,
.aigen-step-args-textarea {
  box-sizing: border-box;
  width: 100%;
  height: 32px;
  padding: 0 11px;
  font-family: inherit;
  font-size: 12px;
  color: var(--aigen-text-main);
  outline: none;
  background: var(--aigen-background, #fff);
  border: 1px solid var(--aigen-border);
  border-radius: 6px;
}

.aigen-step-args-textarea {
  height: auto;
  min-height: 54px;
  padding: 6px 11px;
  line-height: 1.5;
  resize: vertical;
}

.aigen-step-args-input:focus,
.aigen-step-args-textarea:focus {
  border-color: var(--aigen-primary);
}

.aigen-step-args-input--num {
  flex: 1;
  width: auto;
  min-width: 80px;
}

.aigen-step-args-tip {
  margin: 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--aigen-text-helper);
}

.aigen-step-args-empty {
  padding: 6px 0;
  font-size: 12px;
  color: var(--aigen-text-helper);
}

.aigen-step-args-advanced-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 10px;
}

.aigen-step-args-mode {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 6px;
}

.aigen-step-args-mode-text {
  font-size: 12px;
  color: var(--aigen-text-helper);
}

.aigen-radio {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--aigen-text-secondary);
  cursor: pointer;
}

.aigen-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--aigen-text-secondary);
  cursor: pointer;
}

.aigen-step-args-condition {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
}

.aigen-step-args-condition__row {
  display: flex;
  gap: 6px;
}

.aigen-step-args-condition__row > * {
  flex: 1;
  min-width: 0;
}

/* 自由参数 JSON */
.aigen-step-args-json-head {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

/* 与抽屉规范一致的 12px 折叠面板标题 */
.aigen-step-args-json-title {
  font-size: 12px;
  font-weight: 500;
  color: var(--aigen-text-main);
}

.aigen-step-args-json-help {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  color: var(--aigen-text-helper);
  cursor: help;
  transition: color 0.2s ease-out-quart;

  &:hover {
    color: var(--aigen-primary);
  }
}

.aigen-step-args-json-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
}

.aigen-step-args-json-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.aigen-step-args-error {
  font-size: 12px;
  color: var(--aigen-destructive);
}
</style>
