<script setup lang="ts">
import { computed, useAttrs } from 'vue';

import { ElDatePicker } from 'element-plus';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
});

// 二次封装组件，显式处理 modelValue 绑定，
// 配合 valueFormat 保证值与 antd 一致为字符串格式（如 YYYY-MM-DD）
const props = withDefaults(
  defineProps<{
    modelValue?: null | string | string[];
    placeholder?: string;
  }>(),
  {
    modelValue: null,
    placeholder: '请选择',
  },
);

const emit = defineEmits<{
  (e: 'change', value: null | string | string[]): void;
  (e: 'update:modelValue', value: null | string | string[]): void;
}>();

const attrs = useAttrs();

const pickerAttrs = computed<Record<string, unknown>>(() => {
  const {
    defaultValue: _ignoredDefaultValue,
    model: _ignoredModel,
    onChange: _ignoredOnChange,
    'onUpdate:modelValue': _ignoredUpdate,
    showTime,
    type,
    ...rest
  } = stripInternalWrapperAttrs(attrs);
  let resolvedType = type;
  if (showTime === true) {
    if (!type || type === 'date') resolvedType = 'datetime';
    else if (type === 'daterange') resolvedType = 'datetimerange';
  }
  return {
    ...rest,
    ...(resolvedType === undefined ? {} : { type: resolvedType }),
  };
});

// 统一处理值更新，确保上层拿到的是 valueFormat 格式的字符串值且 change 仅触发一次
function handleUpdate(value: null | string | string[]) {
  emit('update:modelValue', value);
  emit('change', value);
}
</script>

<template>
  <ElDatePicker
    v-bind="pickerAttrs"
    :model-value="props.modelValue"
    :placeholder="props.placeholder"
    @update:model-value="handleUpdate"
  />
</template>
