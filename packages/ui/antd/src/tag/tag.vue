<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, useAttrs } from 'vue';

import { Tag } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
  name: 'AigenTag',
});

const props = defineProps({
  componentSchema: {
    default: () => ({}),
    type: Object as PropType<ComponentSchema>,
  },
});

const attrs = useAttrs();

const iconName = computed(() => {
  const icon = props.componentSchema?.props?.icon;
  return typeof icon === 'string' ? icon.trim() : '';
});

const iconClass = computed(() => {
  const name = iconName.value;
  if (!name) return '';
  let baseClass = name;
  if (name.startsWith('icon--')) {
    const parts = name.split('--');
    if (parts.length > 1) {
      baseClass += ` icon--${parts[1]}`;
    }
  }
  return `iconfont ${baseClass}`;
});

const tagProps = computed(() => {
  const rawProps = props.componentSchema?.props ?? {};
  const base =
    typeof rawProps.icon === 'string'
      ? (({ icon: _ignored, ...rest }) => rest)(rawProps)
      : rawProps;
  return {
    ...base,
    ...stripInternalWrapperAttrs(
      attrs,
      typeof rawProps.icon === 'string' ? ['icon'] : undefined,
    ),
  };
});
</script>
<template>
  <Tag v-bind="tagProps">
    <template v-if="iconClass" #icon>
      <span :class="iconClass" class="anticon align-middle"></span>
    </template>
    {{ props.componentSchema?.label }}
  </Tag>
</template>
