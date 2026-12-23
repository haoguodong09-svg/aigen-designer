import { mount } from '@vue/test-utils';
import { computed, defineComponent, h, nextTick } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import { createPageManager, pluginManager } from '@aigen-designer/manager';
import { describe, expect, it } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import {
  FORM_CONTEXT_KEY,
  PAGE_MANAGER_KEY,
  TABLE_ROW_SCOPE_KEY,
} from '@aigen-designer/hooks';

import AigenNode from '../node/node.vue';

describe('AigenNode 受控表达式绑定与表格行内可编辑插槽（N1 / N2）', () => {
  it('表单内只读展示框通过 props.value 绑定 vars 表达式时不被 formData 覆盖且响应式更新', async () => {
    const MockNumber = defineComponent({
      emits: ['update:value'],
      name: 'MockControlledNumber',
      props: {
        readonly: { default: false, type: Boolean },
        value: { default: undefined, type: [Number, String] },
      },
      setup(props) {
        return () =>
          h('input', {
            class: 'mock-controlled-number',
            readonly: props.readonly,
            value: props.value ?? '',
          });
      },
    });

    pluginManager.component.register({
      bindModel: 'value',
      component: MockNumber,
      config: { attribute: [] },
      defaultSchema: {
        field: 'number',
        input: true,
        label: '数字输入框',
        type: 'test-controlled-number',
      },
      groupName: '表单',
    });

    const pageManager = createPageManager();
    pageManager.applyVarsSchema({
      purchaseFormData: { taxAmount: 16_080, totalAmount: 284_080 },
    });
    const formData = pageManager.setFormData(
      { amount: 268_000 },
      'purchaseForm',
    );

    const wrapper = mount(AigenNode, {
      global: {
        provide: {
          [FORM_CONTEXT_KEY as symbol]: formData,
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: {
          field: 'taxAmount',
          id: 'pf_tax_amount',
          input: true,
          noFormItem: true,
          props: {
            readonly: true,
            value: {
              type: 'JSExpression',
              value: 'vars.purchaseFormData.taxAmount',
            },
          },
          type: 'test-controlled-number',
        },
      },
    });
    await nextTick();

    expect(
      (wrapper.find('.mock-controlled-number').element as HTMLInputElement)
        .value,
    ).toBe('16080');

    // 变量变化后展示框应实时联动更新
    pageManager.vars.value.purchaseFormData = {
      taxAmount: 1300,
      totalAmount: 11_300,
    };
    await nextTick();
    expect(
      (wrapper.find('.mock-controlled-number').element as HTMLInputElement)
        .value,
    ).toBe('1300');

    wrapper.unmount();
  });

  it('表格行插槽内可编辑数字框绑定 row.qty 时正确回显且不污染外层 formData', async () => {
    const MockCellNumber = defineComponent({
      emits: ['update:value'],
      name: 'MockCellNumber',
      props: {
        value: { default: undefined, type: [Number, String] },
      },
      setup(props, { emit }) {
        return () =>
          h('input', {
            class: 'mock-cell-number',
            onInput: (e: Event) =>
              emit(
                'update:value',
                Number((e.target as HTMLInputElement).value),
              ),
            value: props.value ?? '',
          });
      },
    });

    pluginManager.component.register({
      bindModel: 'value',
      component: MockCellNumber,
      config: { attribute: [] },
      defaultSchema: {
        field: 'number',
        input: true,
        label: '数字输入框',
        type: 'test-cell-number',
      },
      groupName: '表单',
    });

    const pageManager = createPageManager();
    const formData = pageManager.setFormData(
      { amount: 268_000 },
      'purchaseForm',
    );
    const rowRecord = { price: 66_999.99, qty: 4 };
    const rowScope = computed(() => ({
      record: rowRecord,
      row: rowRecord,
      rowIndex: 0,
      text: 4,
    }));

    const wrapper = mount(AigenNode, {
      global: {
        provide: {
          [FORM_CONTEXT_KEY as symbol]: formData,
          [PAGE_MANAGER_KEY as symbol]: pageManager,
          [TABLE_ROW_SCOPE_KEY as symbol]: rowScope,
        },
      },
      props: {
        componentSchema: {
          field: 'qty',
          id: 'detail_qty_input',
          input: true,
          props: {
            defaultValue: 0,
            value: {
              type: 'JSExpression',
              value: 'row.qty',
            },
          },
          type: 'test-cell-number',
        },
      },
    });
    await nextTick();

    const inputEl = wrapper.find('.mock-cell-number')
      .element as HTMLInputElement;
    expect(inputEl.value).toBe('4');

    // 修改单元格输入不得写入外层表单 formData.qty
    await wrapper.find('.mock-cell-number').setValue('5');
    expect((formData as Record<string, unknown>).qty).toBeUndefined();

    wrapper.unmount();
  });
});
