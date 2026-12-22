<script setup lang="ts">
import { computed, ref } from 'vue';

import { Form, Select } from 'ant-design-vue';

const props = withDefaults(
  defineProps<{
    componentSchema?: any;
    options?: any[];
    placeholder?: string;
  }>(),
  {
    componentSchema: undefined,
    options: () => [],
    placeholder: '请选择',
  },
);

const formItemContext = Form.useInjectFormItemContext();
const selectRef = ref();
const dynamicOptions = ref<any[] | null>(null);

const currentOptions = computed(() => {
  return dynamicOptions.value ?? props.options ?? [];
});

function handleChange() {
  formItemContext?.onFieldChange?.();
}

defineExpose({
  blur: () => selectRef.value?.blur?.(),
  clear: () => {
    // antd select 支持直接重置或失焦
    selectRef.value?.blur?.();
  },
  focus: () => selectRef.value?.focus?.(),
  getNativeRef: () => selectRef.value,
  setOptions: (opts: any[]) => {
    dynamicOptions.value = opts;
    if (props.componentSchema?.props) {
      props.componentSchema.props.options = opts;
    }
  },
});
</script>

<template>
  <Select
    ref="selectRef"
    :options="currentOptions"
    :placeholder="props.placeholder"
    @change="handleChange"
  />
</template>
