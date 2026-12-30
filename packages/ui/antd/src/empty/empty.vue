<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, useAttrs } from 'vue';

import { Empty } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  name: 'AigenEmpty',
  // eslint-disable-next-line perfectionist/sort-objects
  inheritAttrs: false,
});

const props = defineProps({
  componentSchema: {
    default: () => ({}),
    type: Object as PropType<ComponentSchema>,
  },
});

const attrs = useAttrs();

const rawProps = computed<Record<string, any>>(
  () => props.componentSchema?.props ?? {},
);

const resolvedImage = computed(() =>
  rawProps.value.imageStyleType === 'simple'
    ? Empty.PRESENTED_IMAGE_SIMPLE
    : Empty.PRESENTED_IMAGE_DEFAULT,
);

const emptyProps = computed(() => {
  const { imageStyleType: _imageStyleType, ...rest } = rawProps.value;
  return {
    ...rest,
    ...stripInternalWrapperAttrs(attrs, ['image', 'imageStyleType']),
    image: resolvedImage.value,
  };
});
</script>

<template>
  <Empty v-bind="emptyProps" />
</template>
