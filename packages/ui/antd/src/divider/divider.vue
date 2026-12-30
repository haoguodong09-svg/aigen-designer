<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import { computed, useAttrs } from 'vue';

import { Divider } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
  name: 'AigenDivider',
});

const props = withDefaults(
  defineProps<{
    componentSchema?: ComponentSchema;
  }>(),
  {
    componentSchema: () => ({
      field: '',
      type: 'divider',
    }),
  },
);

const attrs = useAttrs();

const dividerProps = computed(() => ({
  ...props.componentSchema?.props,
  ...stripInternalWrapperAttrs(attrs),
}));
</script>
<template>
  <Divider v-bind="dividerProps">
    {{ props.componentSchema?.label }}
  </Divider>
</template>
