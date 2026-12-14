<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed } from 'vue';

import { Badge } from 'ant-design-vue';

defineOptions({
  name: 'AigenBadge',
});

const props = defineProps({
  componentSchema: {
    default: () => ({}),
    type: Object as PropType<ComponentSchema>,
  },
});

const rawProps = computed<Record<string, any>>(
  () => props.componentSchema?.props ?? {},
);

const children = computed(() => props.componentSchema?.children ?? []);

const badgeProps = computed(() => {
  const next = { ...rawProps.value };
  // 非状态点模式下清理空 status，避免 ant-design-vue 渲染成空圆点
  if (!next.status) {
    delete next.status;
  }
  return next;
});
</script>

<template>
  <Badge v-bind="badgeProps">
    <slot name="edit-node">
      <slot
        v-for="subSchema in children"
        :key="subSchema.id"
        name="node"
        :component-schema="subSchema"
      ></slot>
    </slot>
  </Badge>
</template>
