<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed } from 'vue';

import { TypographyLink as Link } from 'ant-design-vue';

defineOptions({
  name: 'AigenLink',
});

const props = defineProps({
  componentSchema: {
    default: () => ({}),
    type: Object as PropType<ComponentSchema>,
  },
});

const VALID_LINK_TYPES = new Set(['danger', 'secondary', 'success', 'warning']);

const linkProps = computed(() => {
  const raw = props.componentSchema?.props ?? {};
  const { type, ...rest } = raw;
  return {
    ...rest,
    ...(typeof type === 'string' && VALID_LINK_TYPES.has(type) ? { type } : {}),
  };
});
</script>
<template>
  <Link v-bind="linkProps">
    {{ props.componentSchema?.label }}
  </Link>
</template>
