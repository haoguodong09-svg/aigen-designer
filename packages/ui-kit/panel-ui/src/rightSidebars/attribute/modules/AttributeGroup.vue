<script lang="ts" setup>
import { ref, watch } from 'vue';

import { AigenIcon } from '@aigen-designer/base-ui';

const props = withDefaults(
  defineProps<{
    count?: number;
    defaultExpanded?: boolean;
    extraCount?: number;
    resetKey?: string;
    title: string;
  }>(),
  {
    count: undefined,
    defaultExpanded: true,
    extraCount: 0,
    resetKey: undefined,
  },
);

const expanded = ref(props.defaultExpanded);
const hasBeenExpanded = ref(props.defaultExpanded);
const extraExpanded = ref(false);
const hasExpandedExtra = ref(false);

watch(
  () => props.defaultExpanded,
  (val) => {
    expanded.value = val;
    if (val) {
      hasBeenExpanded.value = true;
    }
  },
);

watch(
  () => props.resetKey,
  () => {
    expanded.value = props.defaultExpanded;
    if (props.defaultExpanded) {
      hasBeenExpanded.value = true;
    }
    extraExpanded.value = false;
    hasExpandedExtra.value = false;
  },
);

watch(
  () => props.extraCount,
  (count) => {
    if (!count) {
      extraExpanded.value = false;
    }
  },
);

function handleToggle() {
  expanded.value = !expanded.value;
  if (expanded.value) {
    hasBeenExpanded.value = true;
  }
}

function handleToggleExtra() {
  extraExpanded.value = !extraExpanded.value;
  if (extraExpanded.value) {
    hasExpandedExtra.value = true;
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
      <template v-if="props.extraCount > 0">
        <div v-if="hasExpandedExtra" v-show="extraExpanded">
          <slot name="extra"></slot>
        </div>
        <button
          type="button"
          class="aigen-attr-group__more"
          :aria-expanded="extraExpanded"
          @click="handleToggleExtra"
        >
          <span>
            {{
              extraExpanded ? '收起部分属性' : `展开更多 (${props.extraCount})`
            }}
          </span>
          <AigenIcon
            name="icon--aigen--arrow-forward-ios-rounded"
            class="aigen-attr-group__more-arrow"
            :class="{ 'is-expanded': extraExpanded }"
          />
        </button>
      </template>
    </div>
  </div>
</template>
<style scoped>
.aigen-attr-group__more {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: calc(100% - 24px);
  height: 24px;
  margin: 2px 12px 2px;
  padding: 0 8px;
  border: 1px dashed var(--aigen-border, #e5e7eb);
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-helper, #64748b);
  font-size: 11px;
  cursor: pointer;
  transition:
    color 0.15s ease,
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.aigen-attr-group__more:hover {
  color: var(--aigen-primary, #1677ff);
  border-color: var(--aigen-primary, #1677ff);
  background: var(--aigen-secondary, rgba(0, 0, 0, 0.02));
}

.aigen-attr-group__more-arrow {
  font-size: 10px;
  transform: rotate(90deg);
  transition: transform 0.15s ease;
}

.aigen-attr-group__more-arrow.is-expanded {
  transform: rotate(-90deg);
}
</style>
