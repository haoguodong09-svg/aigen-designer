import { mount } from '@vue/test-utils';
import { computed, defineComponent, h, nextTick } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import { createPageManager, pluginManager } from '@aigen-designer/manager';
import { describe, expect, it } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import {
  FIELD_PATH_PREFIX_KEY,
  FORM_CONTEXT_KEY,
  FORM_NAME_KEY,
  PAGE_MANAGER_KEY,
  useForm,
} from '@aigen-designer/hooks';

import AigenNode from '../node/node.vue';

describe('AigenNode 作用域隔离与 reset 后条件字段默认值（P1-01 / P3-01）', () => {
  it('命名表单作用域严格读取 ${scopeName}:${field}，不回退裸键且 setAttr 不写裸键', async () => {
    const MockInput = defineComponent({
      name: 'MockScopeIsolationInput',
      props: {
        disabled: { default: false, type: Boolean },
        modelValue: { default: undefined, type: [String, Number] },
      },
      setup(props) {
        return () =>
          h('input', {
            class: 'mock-scope-input',
            'data-disabled': String(props.disabled),
            value: props.modelValue ?? '',
          });
      },
    });

    pluginManager.component.add('test-scope-input', MockInput, 999);
    const pageManager = createPageManager();
    // 另一个表单或裸键写入了同字段名 status 的 hidden/disabled 状态
    pageManager.reactiveStateMap.status = { disabled: true, hidden: true };
    pageManager.reactiveStateMap.scoped_node_1 = { hidden: true };

    const scopedFormData = pageManager.setFormData({}, 'reimburse_form');

    const wrapper = mount(AigenNode, {
      global: {
        provide: {
          [FIELD_PATH_PREFIX_KEY as symbol]: ['reimburse_form'],
          [FORM_CONTEXT_KEY as symbol]: scopedFormData,
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: {
          field: 'status',
          id: 'scoped_node_1',
          input: true,
          noFormItem: true,
          props: {},
          type: 'test-scope-input',
        },
      },
    });
    await nextTick();

    // 不得被裸键 status / scoped_node_1 隐藏或禁用
    expect(wrapper.find('.mock-scope-input').exists()).toBe(true);
    expect(wrapper.find('.mock-scope-input').attributes('data-disabled')).toBe(
      'false',
    );

    // 仅同作用域键生效
    pageManager.reactiveStateMap['reimburse_form:status'] = { disabled: true };
    await nextTick();
    expect(wrapper.find('.mock-scope-input').attributes('data-disabled')).toBe(
      'true',
    );

    // setAttr 不得写入裸键（避免污染其他命名表单）
    const proxy = pageManager.find('scoped_node_1', 'id', 'reimburse_form');
    proxy.setAttr('readonly', true);
    expect(
      pageManager.reactiveStateMap['reimburse_form:status']?.readonly,
    ).toBe(true);
    expect(pageManager.reactiveStateMap.status?.readonly).toBeUndefined();

    wrapper.unmount();
  });

  it('resetData 后重新挂载的条件字段应 cleanly 应用 defaultValue 而非过期值', async () => {
    const MockInput = defineComponent({
      name: 'MockResetDefaultInput',
      props: {
        modelValue: { default: undefined, type: [String, Number] },
      },
      setup(props) {
        return () =>
          h('input', {
            class: 'mock-reset-default-input',
            value: props.modelValue ?? '',
          });
      },
    });

    pluginManager.component.add('test-reset-default-input', MockInput, 999);
    const pageManager = createPageManager();
    const formData = pageManager.setFormData(
      { tripNote: '上次出差备注' },
      'trip_form',
    );
    // 模拟 resetData 清空了隐藏字段的过期值
    delete formData.tripNote;

    const wrapper = mount(AigenNode, {
      global: {
        provide: {
          [FIELD_PATH_PREFIX_KEY as symbol]: ['trip_form'],
          [FORM_CONTEXT_KEY as symbol]: formData,
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: {
          field: 'tripNote',
          id: 'trip_note_1',
          input: true,
          noFormItem: true,
          props: {
            defaultValue: '默认备注',
          },
          type: 'test-reset-default-input',
        },
      },
    });
    await nextTick();

    expect(formData.tripNote).toBe('默认备注');
    wrapper.unmount();
  });

  it('无 FIELD_PATH_PREFIX_KEY 时通过 FORM_NAME_KEY（useForm 提供）读取 reimburse_form:type 并忽略 query_form:type 与裸键', async () => {
    const MockInput = defineComponent({
      name: 'MockFormNameScopeInput',
      props: {
        disabled: { default: false, type: Boolean },
        modelValue: { default: undefined, type: [String, Number] },
        readonly: { default: false, type: Boolean },
      },
      setup(props) {
        return () =>
          h('input', {
            class: 'mock-form-name-scope-input',
            'data-disabled': String(props.disabled),
            'data-readonly': String(props.readonly),
            value: props.modelValue ?? '',
          });
      },
    });

    pluginManager.component.add('test-form-name-scope-input', MockInput, 999);
    const pageManager = createPageManager();
    // 另一个表单与裸键写入了同名字段 type 的状态，不应影响 reimburse_form
    pageManager.reactiveStateMap['query_form:type'] = {
      disabled: true,
      hidden: true,
    };
    pageManager.reactiveStateMap.type = { disabled: true, hidden: true };
    pageManager.reactiveStateMap.reimburse_type_node = { hidden: true };

    const FormHost = defineComponent({
      name: 'MockNamedFormHost',
      props: {
        name: { required: true, type: String },
      },
      setup(props, { slots }) {
        useForm(computed(() => props.name));
        return () =>
          h('form', { 'data-form-name': props.name }, slots.default?.());
      },
    });

    const wrapper = mount(FormHost, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        name: 'reimburse_form',
      },
      slots: {
        default: () =>
          h(AigenNode, {
            componentSchema: {
              field: 'type',
              id: 'reimburse_type_node',
              input: true,
              noFormItem: true,
              props: {},
              type: 'test-form-name-scope-input',
            },
          }),
      },
    });
    await nextTick();

    // 不得被 query_form:type 或裸键隐藏/禁用
    const input = wrapper.find('.mock-form-name-scope-input');
    expect(input.exists()).toBe(true);
    expect(input.attributes('data-disabled')).toBe('false');

    // 写入 reimburse_form:type 应立即生效
    pageManager.reactiveStateMap['reimburse_form:type'] = { disabled: true };
    await nextTick();
    expect(input.attributes('data-disabled')).toBe('true');

    // setAttr 必须仅写入 reimburse_form 作用域，不得写入裸键或 query_form
    const proxy = pageManager.find(
      'reimburse_type_node',
      'id',
      'reimburse_form',
    );
    proxy.setAttr('readonly', true);
    expect(pageManager.reactiveStateMap['reimburse_form:type']?.readonly).toBe(
      true,
    );
    expect(
      pageManager.reactiveStateMap['reimburse_form:reimburse_type_node']
        ?.readonly,
    ).toBe(true);
    expect(pageManager.reactiveStateMap.type?.readonly).toBeUndefined();
    expect(
      pageManager.reactiveStateMap['query_form:type']?.readonly,
    ).toBeUndefined();

    wrapper.unmount();
  });

  it('同时存在 FORM_NAME_KEY 与 FIELD_PATH_PREFIX_KEY 时，reactive 作用域优先取 formName 且保留 FormItem 校验路径前缀', async () => {
    const MockInput = defineComponent({
      name: 'MockCoexistScopeInput',
      props: {
        disabled: { default: false, type: Boolean },
        modelValue: { default: undefined, type: [String, Number] },
      },
      setup(props) {
        return () =>
          h('input', {
            class: 'mock-coexist-scope-input',
            'data-disabled': String(props.disabled),
            value: props.modelValue ?? '',
          });
      },
    });

    pluginManager.component.add('test-coexist-scope-input', MockInput, 999);
    const pageManager = createPageManager();
    const scopedFormData = pageManager.setFormData({}, 'reimburse_form');
    pageManager.reactiveStateMap['items.0:type'] = { hidden: true };
    pageManager.reactiveStateMap['reimburse_form:type'] = { disabled: true };

    const wrapper = mount(AigenNode, {
      global: {
        provide: {
          [FIELD_PATH_PREFIX_KEY as symbol]: ['items', 0],
          [FORM_CONTEXT_KEY as symbol]: scopedFormData,
          [FORM_NAME_KEY as symbol]: computed(() => 'reimburse_form'),
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: {
          field: 'type',
          id: 'coexist_type_node',
          input: true,
          noFormItem: true,
          props: {},
          type: 'test-coexist-scope-input',
        },
      },
    });
    await nextTick();

    const input = wrapper.find('.mock-coexist-scope-input');
    expect(input.exists()).toBe(true);
    expect(input.attributes('data-disabled')).toBe('true');

    const dynamicItem = wrapper.findComponent({ name: 'dynamicFormItem' });
    expect(dynamicItem.exists()).toBe(true);
    expect(dynamicItem.props('formItemProps')?.field).toEqual([
      'items',
      0,
      'type',
    ]);

    wrapper.unmount();
  });
});
