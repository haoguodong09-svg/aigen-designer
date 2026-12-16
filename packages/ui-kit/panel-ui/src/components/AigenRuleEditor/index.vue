<script lang="ts" setup>
import type { FormItemRule } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, ref, watch } from 'vue';

import { pluginManager } from '@aigen-designer/manager';
import { deepClone, deepEqual } from '@aigen-designer/utils';
import { useVModel } from '@vueuse/core';

import { resolvePropertyControl } from '../../rightSidebars/attribute/modules/controls/resolvePropertyControl';
import AigenRuleItem from './AigenRuleItem.vue';
import { triggerOptions, typeOptions } from './data';

const props = defineProps({
  modelValue: {
    default: undefined,
    type: Array as PropType<FormItemRule[] | undefined>,
  },
  ruleType: {
    default: 'string',
    type: String,
  },
});
const emit = defineEmits(['update:modelValue']);
const Button = pluginManager.component.get('button');
const innerValue = useVModel(props, 'modelValue', emit);
const requiredRule = ref<FormItemRule>({
  message: '必填项',
  required: false,
  trigger: ['change'],
  type: props.ruleType,
});

const requiredRuleSchemas = [
  {
    label: '必填项',
    model: 'required',
    type: 'switch',
  },
  {
    label: '校验时机',
    model: 'trigger',
    props: {
      mode: 'multiple',
      multiple: true,
      options: triggerOptions,
      placeholder: '校验时机',
    },
    show() {
      return Boolean(requiredRule.value.required);
    },
    type: 'select',
  },
  {
    label: '类型',
    model: 'type',
    props: { options: typeOptions, placeholder: '类型' },
    show() {
      return Boolean(requiredRule.value.required);
    },
    type: 'select',
  },
  {
    label: '校验信息',
    model: 'message',
    props: { placeholder: '校验信息' },
    show() {
      return Boolean(requiredRule.value.required);
    },
    type: 'input',
  },
];

const requiredRuleItems = computed(() =>
  requiredRuleSchemas.map((schema) => ({
    control: resolvePropertyControl(schema),
    schema,
  })),
);

function handleRequiredFieldUpdate(model: string, value: unknown) {
  (requiredRule.value as Record<string, any>)[model] = value;
  handleUpdate();
}

const rules = ref<FormItemRule[]>([]);

watch(
  () => innerValue.value,
  (newValue, oldValue) => {
    if (!newValue) return;
    if (deepEqual(newValue, oldValue ?? [])) return;
    rules.value = [];
    newValue.forEach((item) => {
      // 必填项单独存储
      if (item.required === undefined) {
        rules.value.push(item);
      } else {
        requiredRule.value = item;
      }
    });
  },
  {
    immediate: true,
  },
);

/**
 * 新增检验规则
 */
function handleAdd() {
  rules.value.push({
    message: '',
    trigger: ['change'],
    type: props.ruleType,
  });
  handleUpdate();
}

/**
 * 更新校验规则
 */
function handleUpdate() {
  // 存在必填项时,合并其他规则
  if (requiredRule.value.required) {
    innerValue.value = deepClone([...rules.value, requiredRule.value]);
    return;
  }

  // 存在其他规则
  if (rules.value.length > 0) {
    innerValue.value = deepClone(rules.value);
    return;
  }

  // 没有任何校验规则
  innerValue.value = undefined;
}

/**
 * 通过下标删除校验规则项
 * @param index
 */
function handleDelete(index: number) {
  rules.value.splice(index, 1);
  handleUpdate();
}
</script>
<template>
  <div>
    <!-- 必填项 start -->
    <div
      class="rule-item-main m-t-2 relative rounded border border-solid p-2 transition-all"
    >
      <template v-for="(item, index) in requiredRuleItems" :key="index">
        <div
          v-if="item.schema.show ? item.schema.show() : true"
          class="m-t-2 flex items-center gap-2 first:m-0"
        >
          <div class="aigen-attr-label">
            {{ item.schema.label }}
          </div>
          <div class="min-w-0 flex-1">
            <component
              v-if="item.control.component"
              :is="item.control.component"
              v-bind="item.control.controlProps"
              :[item.control.bindModel]="requiredRule[item.schema.model]"
              @[`update:${item.control.bindModel}`]="
                (val: unknown) =>
                  handleRequiredFieldUpdate(item.schema.model, val)
              "
            />
          </div>
        </div>
      </template>
    </div>
    <!-- 必填项 end -->

    <!-- 其他校验规则 start -->
    <AigenRuleItem
      v-for="(item, index) in rules"
      :key="index"
      v-model:rule="rules[index]"
      @delete="handleDelete(index)"
      @change="handleUpdate"
    />
    <!-- 其他校验规则 end -->
    <Button class="m-t-2" @click="handleAdd"> 添加规则 </Button>
  </div>
</template>
