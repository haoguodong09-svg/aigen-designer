<script lang="ts" setup>
import type { ComponentSchema, FormDataModel } from '@aigen-designer/types';

import type { VNode } from 'vue';

import { computed, nextTick, onBeforeUnmount, ref, toRaw, useAttrs } from 'vue';

import {
  provideBuilderDisabled,
  useForm,
  usePageManager,
} from '@aigen-designer/hooks';
import { Form } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

interface FormInstance extends InstanceType<typeof Form> {
  clearValidate?: (name?: string | string[]) => void;
  getData?: () => FormDataModel;
  notifyFieldChange?: (field: string) => void;
  notifyFieldsChange?: (fields: string[]) => void;
  replaceData?: (data: FormDataModel) => void;
  resetData: () => void;
  resetFields: () => void;
  scrollToField: (name: string) => void;
  setData?: (data: FormDataModel, opts?: { replace?: boolean }) => void;
  validate: () => Promise<unknown>;
  validateFields: (nameList?: string[]) => Promise<unknown>;
}

defineOptions({
  inheritAttrs: false,
});

const props = withDefaults(
  defineProps<{
    componentSchema: ComponentSchema;
    disabled?: boolean;
    scrollToFirstError?: boolean;
  }>(),
  {
    componentSchema: () => ({ type: '' }),
    disabled: false,
    scrollToFirstError: false,
  },
);

const emit = defineEmits<{ (e: 'finish', values: FormDataModel): void }>();
const attrs = useAttrs();

provideBuilderDisabled(computed(() => props.disabled));

const form = ref<FormInstance | null>(null);
let formRootEl: HTMLElement | null = null;
let validationSeq = 0;
const reactiveFormName = computed(
  () =>
    props.componentSchema?.props?.name ??
    props.componentSchema?.name ??
    ('default' as string),
);
const pageManager = usePageManager();
const { effectiveFormName, formData, formInstances } = useForm(
  reactiveFormName,
  computed(() => props.componentSchema),
);
let registeredFormName = effectiveFormName.value;

/**
 * 获取表单数据
 */
function getData(): FormDataModel {
  return formData;
}

/**
 * 校验表单数据
 */
async function validate() {
  validationSeq += 1;
  try {
    return await form.value?.validateFields();
  } catch (error) {
    if (props.scrollToFirstError) {
      // 滚动到第一个错误字段
      form.value?.scrollToField((error as any).errorFields[0].name.toString());
    }
    throw error;
  }
}

/**
 * 清除校验状态
 */
function clearValidate(name?: string | string[]) {
  if (typeof form.value?.clearValidate === 'function') {
    form.value.clearValidate(name);
  }
}

/**
 * 设置表单数据（对比真实变更键并同步校验状态）
 * @param data
 * @param opts.replace 为 true 时先移除 data 中不存在的旧键（保持响应式对象引用不变）
 */
function setData(data: FormDataModel, opts?: { replace?: boolean }) {
  if (!data || typeof data !== 'object') return;
  const replace = opts?.replace === true;
  const changedKeys: string[] = [];
  if (replace) {
    for (const key of Object.keys(formData)) {
      if (!Object.prototype.hasOwnProperty.call(data, key)) {
        changedKeys.push(key);
      }
    }
    for (const key of Object.keys(data)) {
      if (!Object.is(formData[key], data[key])) {
        changedKeys.push(key);
      }
    }
    const currentFormName = effectiveFormName.value;
    if (typeof (pageManager as any)?.replaceFormData === 'function') {
      (pageManager as any).replaceFormData(data, currentFormName);
    } else {
      for (const key of Object.keys(formData)) {
        if (!Object.prototype.hasOwnProperty.call(data, key)) {
          delete formData[key];
        }
      }
      for (const key of Object.keys(data)) {
        formData[key] = data[key];
      }
    }
  } else {
    for (const key of Object.keys(data)) {
      if (!Object.is(formData[key], data[key])) {
        changedKeys.push(key);
      }
    }
    const currentFormName = effectiveFormName.value;
    if (typeof (pageManager as any)?.setFormData === 'function') {
      (pageManager as any).setFormData(data, currentFormName);
    } else {
      for (const key of Object.keys(data)) {
        formData[key] = data[key];
      }
    }
  }
  if (changedKeys.length > 0) {
    notifyFieldsChange(changedKeys);
  }
}

/**
 * 全量替换表单数据（删除 data 中缺失的旧键，保持响应式对象引用）
 */
function replaceData(data: FormDataModel) {
  setData(data ?? {}, { replace: true });
}

/**
 * 原子重置表单数据至 schema 基线，并同步清除校验状态
 */
function resetData() {
  validationSeq += 1;
  // 先调用 UI 库 resetFields 清理内部 touched/dirty 状态，再以 schema 基线原子覆写 formData，
  // 防止编辑态挂载时捕获的过期 initialValue 被 resetFields 回填覆盖基线。
  if (typeof form.value?.resetFields === 'function') {
    try {
      form.value.resetFields();
    } catch {
      // 忽略动态卸载字段引起的 resetFields 异常
    }
  }
  const currentFormName = effectiveFormName.value;
  if (typeof (pageManager as any)?.resetFormData === 'function') {
    (pageManager as any).resetFormData(currentFormName);
  } else {
    const baseline =
      typeof (pageManager as any)?.collectFormInitialData === 'function'
        ? (pageManager as any).collectFormInitialData(currentFormName)
        : {};
    for (const key of Object.keys(formData)) {
      delete formData[key];
    }
    if (baseline && typeof baseline === 'object') {
      for (const key of Object.keys(baseline)) {
        formData[key] = baseline[key];
      }
    }
  }
  clearValidate();
}

/**
 * 程序化赋值后按变更字段同步校验：仅对当前已显示错误提示的字段执行清除/重校验，避免初始化误报
 */
function notifyFieldsChange(fields: string[]) {
  const unique = Array.from(new Set(fields.filter(Boolean)));
  if (unique.length === 0) return;
  const formEl =
    formRootEl ?? ((form.value as any)?.$el as HTMLElement | undefined);
  if (!formEl) return;
  const errorFields = unique.filter((field) => {
    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(field)
        : field.replaceAll(/["\\]/g, String.raw`\$&`);
    return Boolean(
      formEl.querySelector(`[data-field="${escaped}"].ant-form-item-has-error`),
    );
  });
  if (errorFields.length === 0) return;
  if (typeof form.value?.clearValidate === 'function') {
    form.value.clearValidate(errorFields);
  }
  const seq = ++validationSeq;
  nextTick(() => {
    // 若期间已有外部 validate() 启动，跳过后台重校验避免 Antd async-validator 报 outOfDate 竞态
    if (seq !== validationSeq) return;
    if (typeof form.value?.validateFields === 'function') {
      void form.value.validateFields(errorFields).catch(() => {
        // 校验失败时保留最新字段级错误提示
      });
    }
  });
}

function notifyFieldChange(field: string) {
  if (!field) return;
  notifyFieldsChange([field]);
}

onBeforeUnmount(() => {
  const targetName = registeredFormName || effectiveFormName.value;
  if (
    formInstances.value &&
    form.value &&
    toRaw(formInstances.value[targetName]) === toRaw(form.value)
  ) {
    delete formInstances.value[targetName];
  }
  formRootEl = null;
});

// form组件需要特殊处理
const mountedForm = (vNode: VNode) => {
  form.value = vNode.component?.exposed as FormInstance;
  formRootEl =
    vNode.el instanceof HTMLElement
      ? vNode.el
      : (((vNode.component?.proxy as any)?.$el as HTMLElement | null) ?? null);

  if (
    props.componentSchema?.type === 'form' &&
    formInstances.value &&
    form.value
  ) {
    const name = effectiveFormName.value;
    registeredFormName = name;

    form.value.validate = validate;
    formInstances.value[name] = form.value;
    form.value.getData = getData;
    form.value.setData = setData;
    form.value.replaceData = replaceData;
    form.value.resetData = resetData;
    form.value.notifyFieldChange = notifyFieldChange;
    form.value.notifyFieldsChange = notifyFieldsChange;
    return false;
  }
};

const formProps = computed(() => {
  const recordProps = props.componentSchema?.props ?? {};
  // 过滤 AigenNode 透传的父级 model（如页面级 pageFormData）与内部包装属性，防止覆盖表单自身的 formData 或泄漏到 DOM
  const restAttrs = stripInternalWrapperAttrs(attrs, ['model']);
  let labelCol = recordProps.labelCol;
  let wrapperCol = recordProps.wrapperCol;
  if (recordProps.layout === 'vertical') {
    labelCol = wrapperCol = { span: 24 };
  } else if (
    recordProps.layout === 'inline' &&
    recordProps.labelLayout === 'fixed'
  ) {
    // 处理内联固定label宽度导致换行问题
    labelCol = {};
    wrapperCol = { flex: 1 };
  } else if (recordProps.labelLayout === 'fixed') {
    // 兼容 旧版本 labelWidth 是 number 的情况；缺省时避免输出 flex: 'undefined'
    const width =
      typeof recordProps.labelWidth === 'number'
        ? `${recordProps.labelWidth}px`
        : recordProps.labelWidth;
    labelCol = width ? { flex: width } : labelCol;
    wrapperCol = { flex: 1 };
  }

  return {
    ...restAttrs,
    ...recordProps,
    ...(props.disabled ? { disabled: true } : {}),
    labelCol,
    wrapperCol,
  };
});

function onFinish(values: FormDataModel) {
  emit('finish', values);
}

const children = computed(() => {
  return props.componentSchema!.children ?? [];
});

defineExpose({
  clearValidate,
  form,
  getData,
  notifyFieldChange,
  notifyFieldsChange,
  replaceData,
  reset: resetData,
  resetData,
  setData,
  validate,
});
</script>
<template>
  <Form
    v-bind="formProps"
    :model="formData"
    @finish="onFinish"
    @vue:mounted="mountedForm"
  >
    <slot name="edit-node">
      <slot
        v-for="item in children"
        name="node"
        :component-schema="item"
      ></slot>
    </slot>
  </Form>
</template>
