<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, useAttrs, useSlots } from 'vue';

import { Alert } from 'ant-design-vue';

defineOptions({
  inheritAttrs: false,
  name: 'AigenAlert',
});

const props = defineProps({
  componentSchema: {
    default: () => ({}),
    type: Object as PropType<ComponentSchema>,
  },
});

const attrs = useAttrs();
const slots = useSlots();
const rawProps = computed<Record<string, any>>(
  () => props.componentSchema?.props ?? {},
);
const children = computed(() => props.componentSchema?.children ?? []);
const hasChildContent = computed(
  () => Boolean(slots.default) || children.value.length > 0,
);
const hasExplicitMessage = computed(() => {
  const msg = rawProps.value.message ?? attrs.message;
  return msg !== undefined && msg !== null && String(msg).trim() !== '';
});
const hasExplicitDescription = computed(() => {
  const desc = rawProps.value.description ?? attrs.description;
  return desc !== undefined && desc !== null && String(desc).trim() !== '';
});
// 1. inheritAttrs: false + 显式合并 attrs：防止 AigenNode 透传的 attrs.message="" / description="" 绕过 delete 重新落到 <Alert> 上
// 2. ant-design-vue 内部使用 `props.message ?? slots.message?.()` 与 `props.description ?? slots.description?.()`，
//    空字符串或纯空白仍会吞掉对应插槽；仅在回退到 children 插槽时剥离空的同名属性
const bindProps = computed<Record<string, any>>(() => {
  const next: Record<string, any> = {
    ...attrs,
    ...rawProps.value,
  };
  delete next.bindModel;
  delete next.componentSchema;
  delete next.isProperty;
  delete next.modelValue;
  delete next.ruleField;
  delete next.showHiddenItems;
  if (hasChildContent.value && !hasExplicitMessage.value) {
    delete next.message;
  } else if (
    hasChildContent.value &&
    hasExplicitMessage.value &&
    !hasExplicitDescription.value
  ) {
    delete next.description;
  }
  return next;
});
</script>
<template>
  <Alert v-bind="bindProps">
    <template v-if="hasChildContent && !hasExplicitMessage" #message>
      <slot>
        <slot name="edit-node">
          <slot
            v-for="item in children"
            name="node"
            :component-schema="item"
          ></slot>
        </slot>
      </slot>
    </template>
    <template
      v-else-if="
        hasChildContent && hasExplicitMessage && !hasExplicitDescription
      "
      #description
    >
      <slot>
        <slot name="edit-node">
          <slot
            v-for="item in children"
            name="node"
            :component-schema="item"
          ></slot>
        </slot>
      </slot>
    </template>
  </Alert>
</template>
