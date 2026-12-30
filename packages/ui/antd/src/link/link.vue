<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, useAttrs } from 'vue';

import { TypographyLink as Link } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
  name: 'AigenLink',
});

const props = defineProps({
  componentSchema: {
    default: () => ({}),
    type: Object as PropType<ComponentSchema>,
  },
});

const attrs = useAttrs();

const VALID_LINK_TYPES = new Set(['danger', 'secondary', 'success', 'warning']);

const linkProps = computed(() => {
  const raw = props.componentSchema?.props ?? {};
  const { type, ...rest } = raw;
  const effectiveType = attrs.type === undefined ? type : attrs.type;
  return {
    ...rest,
    ...stripInternalWrapperAttrs(attrs, ['type']),
    ...(typeof effectiveType === 'string' && VALID_LINK_TYPES.has(effectiveType)
      ? { type: effectiveType }
      : {}),
  };
});
</script>
<template>
  <Link v-bind="linkProps">
    {{ props.componentSchema?.label }}
  </Link>
</template>
