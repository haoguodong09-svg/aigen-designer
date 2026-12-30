<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, useAttrs, useSlots } from 'vue';

import { Button } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
});

const props = defineProps({
  componentSchema: {
    default: () => ({}),
    type: Object as PropType<ComponentSchema>,
  },
});

const attrs = useAttrs();

const slots = useSlots();
const hasIconSlot = computed(() =>
  Boolean(slots.icon || props.componentSchema?.slots?.icon),
);
const iconSlotNodes = computed(() => props.componentSchema?.slots?.icon ?? []);
const buttonProps = computed(() => ({
  ...props.componentSchema?.props,
  ...stripInternalWrapperAttrs(attrs),
}));
</script>
<template>
  <Button v-bind="buttonProps">
    <template v-if="hasIconSlot" #icon>
      <slot name="icon">
        <slot
          v-for="node in iconSlotNodes"
          name="node"
          :component-schema="node"
        ></slot>
      </slot>
    </template>
    <slot>{{ props.componentSchema?.label }}</slot>
  </Button>
</template>
