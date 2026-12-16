import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, nextTick } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import { createPageManager, pluginManager } from '@aigen-designer/manager';
import { describe, expect, it, vi } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import { PAGE_MANAGER_KEY } from '@aigen-designer/hooks';

import AigenNode from '../node/node.vue';

describe('AigenNode 运行时方法暴露与异步实例穿透', () => {
  it('输入组件默认暴露 reset 与 clear 方法，并同步更新表单数据', async () => {
    const TestInput = defineComponent({
      emits: ['update:modelValue'],
      name: 'TestRuntimeInput',
      props: {
        modelValue: { default: undefined, type: [String, Number] },
      },
      setup(props) {
        return () =>
          h('input', {
            class: 'test-runtime-input',
            value: props.modelValue ?? '',
          });
      },
    });

    pluginManager.component.add('test-runtime-input', TestInput, 999);
    const pageManager = createPageManager();
    const schema = {
      field: 'username',
      id: 'input_runtime_1',
      input: true,
      noFormItem: true,
      props: {
        defaultValue: '默认名称',
      },
      type: 'test-runtime-input',
    };

    const wrapper = mount(AigenNode, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: schema,
      },
    });
    await nextTick();

    const proxy = pageManager.find('input_runtime_1');
    expect(pageManager.pageFormData.username).toBe('默认名称');

    proxy.setValue('修改后的值');
    await nextTick();
    expect(pageManager.pageFormData.username).toBe('修改后的值');

    // reset 应恢复为 defaultValue
    proxy.reset();
    await nextTick();
    expect(pageManager.pageFormData.username).toBe('默认名称');

    // clear 应清空为 undefined
    proxy.clear();
    await nextTick();
    expect(pageManager.pageFormData.username).toBeUndefined();

    wrapper.unmount();
  });

  it('首次以异步组件挂载时，解析完成后穿透 AsyncComponentWrapper 保留子组件 defineExpose 方法', async () => {
    const openSpy = vi.fn();
    let resolveComp!: (mod: {
      default: ReturnType<typeof defineComponent>;
    }) => void;

    const AsyncModal = defineComponent({
      name: 'TestAsyncExposedModal',
      setup(_props, { expose }) {
        expose({
          open: openSpy,
        });
        return () => h('div', { class: 'test-async-exposed-modal' });
      },
    });

    pluginManager.component.add(
      'test-async-exposed-modal',
      () =>
        new Promise((resolve) => {
          resolveComp = resolve;
        }),
      999,
    );

    const pageManager = createPageManager();
    const schema = {
      id: 'modal_async_1',
      input: false,
      noFormItem: true,
      props: {},
      type: 'test-async-exposed-modal',
    };

    const wrapper = mount(AigenNode, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: schema,
      },
    });
    await nextTick();

    // 异步组件解析完成
    resolveComp({ default: AsyncModal });
    await flushPromises();
    await nextTick();

    expect(wrapper.find('.test-async-exposed-modal').exists()).toBe(true);
    const proxy = pageManager.find('modal_async_1');
    proxy.open();
    expect(openSpy).toHaveBeenCalledTimes(1);

    wrapper.unmount();
  });

  it('derivedState.required 优先级高于已有 schema.rules 且动态必填规则不硬编码 type:string', async () => {
    let capturedRules: any[] = [];
    const MockFormItem = defineComponent({
      name: 'MockFormItemRulesCapture',
      props: {
        rules: { default: () => [], type: Array },
      },
      setup(props, { slots }) {
        return () => {
          capturedRules = (props.rules as any[]) ?? [];
          return h('div', { class: 'mock-form-item' }, slots.default?.());
        };
      },
    });
    const MockNumber = defineComponent({
      name: 'MockNumberInput',
      setup() {
        return () => h('input', { type: 'number' });
      },
    });

    pluginManager.component.add('form-item', MockFormItem, 999);
    pluginManager.component.register({
      component: MockNumber,
      config: { attribute: [] },
      defaultSchema: {
        field: 'age',
        input: true,
        label: '年龄',
        type: 'test-num-req',
      },
    } as any);

    const pageManager = createPageManager();
    const schema = {
      field: 'age',
      id: 'num_req_1',
      input: true,
      props: {},
      rules: [{ message: '请填写年龄', required: true }],
      type: 'test-num-req',
    };

    const wrapper = mount(AigenNode, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: schema,
      },
    });
    await nextTick();
    expect(capturedRules[0]?.required).toBe(true);

    // OPTIONAL 规则（derivedState.required = false）应覆盖已有 schema.rules 的 required: true
    pageManager.reactiveStateMap['default:num_req_1'] = { required: false };
    await nextTick();
    expect(capturedRules[0]?.required).toBe(false);

    // 无初始 rules 时，REQUIRED 规则应注入不硬编码 type: 'string' 的必填校验项
    const wrapper2 = mount(AigenNode, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: {
          field: 'score',
          id: 'num_req_2',
          input: true,
          props: {},
          type: 'test-num-req',
        },
      },
    });
    pageManager.reactiveStateMap['default:num_req_2'] = { required: true };
    await nextTick();
    expect(capturedRules).toHaveLength(1);
    expect(capturedRules[0]?.required).toBe(true);
    expect(capturedRules[0]?.type).toBeUndefined();

    wrapper.unmount();
    wrapper2.unmount();
  });
});
