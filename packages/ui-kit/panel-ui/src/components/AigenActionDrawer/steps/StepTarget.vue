<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import { computed } from 'vue';

import { useBindModel } from '@aigen-designer/base-ui';
import { useDesignerContext } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';
import { findSchemas } from '@aigen-designer/utils';

import { getComponentLabel } from '../helper';

/**
 * Step2 · 目标组件：单行精简可搜索下拉，支持一键选用画布当前选中组件。
 */
const props = defineProps<{
  componentId: null | string;
  componentSchema: ComponentSchema | null;
}>();

const emit = defineEmits<{
  (e: 'select', payload: { id: string; schema: ComponentSchema }): void;
}>();

const designer = useDesignerContext();
const { pageSchema } = designer;

const SelectComponent = pluginManager.component.get('select');
const { bindModel } = useBindModel('select');

const allSchemas = computed(
  () =>
    findSchemas(pageSchema.schemas, (item) =>
      Boolean(item.id),
    ) as ComponentSchema[],
);

function getTreeNodeLabel(schema: ComponentSchema): string {
  return getComponentLabel(
    schema,
    (type) =>
      pluginManager.component.getConfigByType(type)?.defaultSchema.label,
  );
}

const targetOptions = computed(() =>
  allSchemas.value.map((item) => ({
    label: `${getTreeNodeLabel(item)}（${item.type} · ${item.id}）`,
    value: item.id as string,
  })),
);

function handleSelectChange(value: string | undefined) {
  if (!value) return;
  const schema = allSchemas.value.find((item) => item.id === value);
  if (schema) {
    emit('select', { id: value, schema });
  }
}

const selectedModel = computed<string | undefined>({
  get: () => props.componentId || undefined,
  set: (value) => handleSelectChange(value),
});

const currentSelectedNode = computed(() => designer.state.selectedNode);

const showQuickCurrent = computed(
  () =>
    Boolean(currentSelectedNode.value?.id) &&
    props.componentId !== currentSelectedNode.value?.id,
);

const isCurrentSelected = computed(
  () =>
    Boolean(currentSelectedNode.value?.id) &&
    props.componentId === currentSelectedNode.value?.id,
);
</script>

<template>
  <div class="aigen-step-target">
    <div class="aigen-step-field-head">
      <label class="aigen-step-field-label">目标组件</label>
      <button
        v-if="showQuickCurrent && currentSelectedNode"
        type="button"
        class="aigen-step-field-link"
        @click="handleSelectChange(currentSelectedNode.id as string)"
      >
        选用当前（{{ getTreeNodeLabel(currentSelectedNode) }}）
      </button>
      <span v-else-if="isCurrentSelected" class="aigen-step-field-badge">
        当前选中
      </span>
    </div>

    <component
      :is="SelectComponent"
      v-model:[bindModel]="selectedModel"
      :options="targetOptions"
      :show-search="true"
      option-filter-prop="label"
      filterable
      placeholder="搜索并选择目标组件"
      style="width: 100%"
    />
  </div>
</template>

<style scoped>
.aigen-step-target {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.aigen-step-field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 18px;
}

.aigen-step-field-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--aigen-text-secondary, #475569);
}

.aigen-step-field-link {
  padding: 0;
  border: none;
  background: transparent;
  font-size: 11px;
  color: var(--aigen-primary, #1677ff);
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 160px;
}

.aigen-step-field-link:hover {
  text-decoration: underline;
}

.aigen-step-field-badge {
  font-size: 11px;
  color: var(--aigen-primary, #1677ff);
  white-space: nowrap;
}
</style>
