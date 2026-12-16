<script lang="ts" setup>
import type { FormItemRule } from '@aigen-designer/types';

import { computed } from 'vue';

import { AigenIcon } from '@aigen-designer/base-ui';
import { usePageManager } from '@aigen-designer/hooks';

import { resolvePropertyControl } from '../../rightSidebars/attribute/modules/controls/resolvePropertyControl';
import { lenTypeOptions, triggerOptions, typeOptions } from './data';

const props = defineProps<{
  rule: FormItemRule;
}>();
const emit = defineEmits(['change', 'delete', 'update:rule']);
const modelRule = computed({
  get() {
    return props.rule;
  },
  set(value) {
    emit('update:rule', value);
  },
});

const pageManager = usePageManager();

const methodOptions = computed(() => {
  return Object.entries(pageManager.funcs.value)
    .filter(([_key, value]) => typeof value === 'function')
    .map(([label]) => ({ label, value: label }));
});

const ruleItemSchemas = [
  {
    label: '校验时机',
    model: 'trigger',
    props: {
      mode: 'multiple',
      multiple: true,
      options: triggerOptions,
      placeholder: '校验时机',
    },
    type: 'select',
  },
  {
    label: '自定义规则',
    model: 'isValidator',
    type: 'switch',
  },
  {
    label: '校验函数',
    model: 'validator',
    props: { options: methodOptions.value, placeholder: '校验函数' },
    show() {
      return Boolean(modelRule.value.isValidator);
    },
    type: 'select',
  },
  {
    label: '类型',
    model: 'type',
    props: { options: typeOptions, placeholder: '类型' },
    show() {
      return !modelRule.value.isValidator;
    },
    type: 'select',
  },
  {
    label: '正则校验',
    model: 'pattern',
    props: { placeholder: '正则校验' },
    show() {
      return !modelRule.value.isValidator;
    },
    type: 'input',
  },
  {
    label: '字段长度',
    model: 'len',
    props: { min: 0, placeholder: '字段长度' },
    show() {
      return lenTypeOptions.includes(modelRule.value.type ?? '');
    },
    type: 'number',
  },
  {
    label: '最小长度',
    model: 'min',
    props: { min: 0, placeholder: '最小长度' },
    show() {
      return lenTypeOptions.includes(modelRule.value.type ?? '');
    },
    type: 'number',
  },
  {
    label: '最大长度',
    model: 'max',
    props: { min: 0, placeholder: '最大长度' },
    show() {
      return lenTypeOptions.includes(modelRule.value.type ?? '');
    },
    type: 'number',
  },
  {
    label: '校验信息',
    model: 'message',
    props: { placeholder: '校验信息' },
    type: 'input',
  },
];

/**
 * 更新校验规则
 */
function handleUpdate() {
  const v = modelRule.value;
  if (v.isValidator) {
    delete v.type;
    delete v.pattern;
    delete v.len;
    delete v.min;
    delete v.max;
  } else {
    delete v.validator;
  }
  emit('change', v);
}

/**
 * 删除校验规则
 */
function handleDelete() {
  emit('delete');
}

const ruleItemControls = computed(() =>
  ruleItemSchemas.map((schema) => {
    const resolvedSchema =
      schema.model === 'validator'
        ? {
            ...schema,
            props: { ...schema.props, options: methodOptions.value },
          }
        : schema;
    return {
      control: resolvePropertyControl(resolvedSchema),
      schema: resolvedSchema,
    };
  }),
);

function handleRuleFieldUpdate(model: string, value: unknown) {
  (modelRule.value as Record<string, any>)[model] = value;
  handleUpdate();
}
</script>
<template>
  <div
    class="rule-item-main m-t-2 hover:border-primary relative rounded border border-solid p-2 transition-all"
  >
    <template v-for="(item, index) in ruleItemControls" :key="index">
      <div
        v-if="item.schema.show ? item.schema.show() : true"
        class="m-t-2 flex first:m-0"
      >
        <div class="aigen-attr-label" :title="item.schema.label">
          {{ item.schema.label }}
        </div>
        <div class="aigen-attr-input">
          <component
            v-if="item.control.component"
            :is="item.control.component"
            v-bind="item.control.controlProps"
            :[item.control.bindModel]="modelRule[item.schema.model]"
            @[`update:${item.control.bindModel}`]="
              (val: unknown) => handleRuleFieldUpdate(item.schema.model, val)
            "
          />
        </div>
      </div>
    </template>
    <div
      class="rule-btn-delete text-md w-24px h-24px rounded-bl-2 color-white absolute right-0 top-0 flex cursor-pointer items-center justify-center transition-all"
      @click="handleDelete"
    >
      <AigenIcon name="icon--aigen--delete-outline-rounded" />
    </div>
  </div>
</template>
