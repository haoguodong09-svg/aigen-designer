<script lang="ts" setup>
import { ref, watch } from 'vue';

import { AigenIcon } from '@aigen-designer/base-ui';

const props = withDefaults(
  defineProps<{
    count?: number;
    defaultExpanded?: boolean;
    title: string;
  }>(),
  {
    count: undefined,
    defaultExpanded: true,
  },
);

const expanded = ref(props.defaultExpanded);
const hasBeenExpanded = ref(props.defaultExpanded);
watch(
  () => props.defaultExpanded,
  (val) => {
    expanded.value = val;
    if (val) {
      hasBeenExpanded.value = true;
    }
  },
);

function handleToggle() {
  expanded.value = !expanded.value;
  if (expanded.value) {
    hasBeenExpanded.value = true;
  }
}
</script>
<template>
  <div class="aigen-attr-group">
    <button
      type="button"
      class="aigen-attr-group__header"
      :aria-expanded="expanded"
      @click="handleToggle"
    >
      <span class="aigen-attr-group__title">
        <span>{{ props.title }}</span>
        <span v-if="props.count !== undefined" class="aigen-attr-group__count">
          {{ props.count }}
        </span>
      </span>
      <AigenIcon
        name="icon--aigen--arrow-forward-ios-rounded"
        class="aigen-attr-group__arrow"
        :class="{ 'is-expanded': expanded }"
      />
    </button>
    <div
      v-if="hasBeenExpanded"
      v-show="expanded"
      class="aigen-attr-group__body"
    >
      <slot></slot>
    </div>
  </div>
</template>
