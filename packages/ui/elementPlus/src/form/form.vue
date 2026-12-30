<script lang="ts" setup>
import type { ComponentSchema, FormDataModel } from '@aigen-designer/types';

import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  toRaw,
  useAttrs,
} from 'vue';

import {
  provideBuilderDisabled,
  useForm,
  usePageManager,
} from '@aigen-designer/hooks';
import { ElForm } from 'element-plus';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

interface FormInstance extends InstanceType<typeof ElForm> {
  getData?: () => FormDataModel;
  notifyFieldChange?: (field: string) => void;
  notifyFieldsChange?: (fields: string[]) => void;
  replaceData?: (data: FormDataModel) => void;
  resetData: () => void;
  setData?: (data: FormDataModel, opts?: { replace?: boolean }) => void;
}

defineOptions({
  inheritAttrs: false,
});

const props = withDefaults(
  defineProps<{
    componentSchema: ComponentSchema;
    disabled?: boolean;
  }>(),
  {
    componentSchema: () => ({ type: '' }),
    disabled: false,
  },
);

const attrs = useAttrs();
provideBuilderDisabled(computed(() => props.disabled));

const form = ref<FormInstance | null>(null);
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

/**
 * 获取表单数据
 */
function getData(): FormDataModel {
  return formData;
}

/**
 * 程序化赋值后按变更字段同步校验：仅对当前处于错误态（is-error）的字段执行重新校验
 */
function notifyFieldsChange(fields: string[]) {
  const unique = Array.from(new Set(fields.filter(Boolean)));
  if (unique.length === 0) return;
  const formEl = (form.value as any)?.$el as HTMLElement | undefined;
  if (!formEl) return;
  const errorFields = unique.filter((field) => {
    const el = formEl.querySelector(
      `.el-form-item.is-error label[for="${field}"], .el-form-item.is-error[data-field="${field}"]`,
    );
    return Boolean(el);
  });
  if (errorFields.length === 0) return;
  if (typeof form.value?.clearValidate === 'function') {
    form.value.clearValidate(errorFields);
  }
  const seq = ++validationSeq;
  nextTick(() => {
    if (seq !== validationSeq) return;
    if (typeof form.value?.validateField === 'function') {
      void Promise.resolve(form.value.validateField(errorFields)).catch(() => {
        // 校验失败保留最新字段级错误提示
      });
    }
  });
}

function notifyFieldChange(field: string) {
  if (!field) return;
  notifyFieldsChange([field]);
}

/**
 * 清除校验状态
 */
function clearValidate(props?: string | string[]) {
  if (typeof form.value?.clearValidate === 'function') {
    form.value.clearValidate(props);
  }
}

/**
 * 设置表单数据（对比实际变更键并同步校验状态）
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
    if (typeof (pageManager as any)?.replaceFormData === 'function') {
      (pageManager as any).replaceFormData(data, effectiveFormName.value);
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
    if (typeof (pageManager as any)?.setFormData === 'function') {
      (pageManager as any).setFormData(data, effectiveFormName.value);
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
  // 先调用 UI 库 resetFields 清理内部状态，再以 schema 基线原子覆写 formData，
  // 防止编辑态挂载时捕获的过期 initialValue 被 resetFields 回填覆盖基线。
  if (typeof form.value?.resetFields === 'function') {
    try {
      form.value.resetFields();
    } catch {
      // 忽略动态卸载字段引起的 resetFields 异常
    }
  }
  if (typeof (pageManager as any)?.resetFormData === 'function') {
    (pageManager as any).resetFormData(effectiveFormName.value);
  } else {
    const baseline =
      typeof (pageManager as any)?.collectFormInitialData === 'function'
        ? (pageManager as any).collectFormInitialData(effectiveFormName.value)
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
 * 校验表单数据
 */
function validate() {
  validationSeq += 1;
  return form.value?.validate();
}

// form组件需要特殊处理
let registeredFormName: null | string = null;

onMounted(async () => {
  if (
    props.componentSchema?.type === 'form' &&
    formInstances.value &&
    form.value
  ) {
    const name = effectiveFormName.value;
    registeredFormName = name;

    formInstances.value[name] = form.value as any;
    form.value.getData = getData;
    form.value.setData = setData;
    form.value.replaceData = replaceData;
    form.value.resetData = resetData;
    form.value.notifyFieldChange = notifyFieldChange;
    form.value.notifyFieldsChange = notifyFieldsChange;
    return false;
  }
});

onBeforeUnmount(() => {
  if (
    registeredFormName &&
    formInstances.value &&
    toRaw(formInstances.value[registeredFormName]) === toRaw(form.value as any)
  ) {
    delete formInstances.value[registeredFormName];
  }
  registeredFormName = null;
});

const formProps = computed(() => {
  const recordProps = props.componentSchema?.props ?? {};
  // 过滤 AigenNode 透传的父级 model（如页面级 pageFormData）与内部包装属性，防止覆盖表单自身的 formData 或泄漏到 DOM
  const restAttrs = stripInternalWrapperAttrs(attrs, ['model']);
  let labelCol = recordProps.labelCol;
  let wrapperCol = recordProps.wrapperCol;
  if (recordProps.labelLayout === 'fixed') {
    const width =
      typeof recordProps.labelWidth === 'number'
        ? `${recordProps.labelWidth}px`
        : recordProps.labelWidth;
    labelCol = width ? { style: `width:${width}` } : labelCol;
    wrapperCol = { style: 'width:auto;flex:1' };
  }
  return {
    ...restAttrs,
    ...recordProps,
    ...(props.disabled ? { disabled: true } : {}),
    labelCol,
    wrapperCol,
  };
});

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
  <ElForm ref="form" v-bind="formProps" :model="formData">
    <slot name="edit-node">
      <slot
        v-for="item in children"
        name="node"
        :component-schema="item"
      ></slot>
    </slot>
  </ElForm>
</template>
