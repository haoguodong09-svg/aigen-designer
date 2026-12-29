import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';

// 先加载 manager 以规避 hooks ↔ manager 循环依赖初始化顺序问题
import { createPageManager, pluginManager } from '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import { PAGE_MANAGER_KEY } from '@aigen-designer/hooks';
import { describe, expect, it } from 'vitest';

import AigenNode from '../node/node.vue';

describe('AigenNode class merging', () => {
  it('preserves component root class when className is unset or set', async () => {
    const TestComp = defineComponent({
      setup() {
        return () => h('div', { class: 'aigen-row-preset-editor' }, 'test');
      },
    });
    pluginManager.component.add('test-preset', TestComp);

    const pageManager = createPageManager();
    const wrapper = mount(AigenNode, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: {
          id: 'test_1',
          props: {},
          type: 'test-preset',
        },
        isProperty: true,
      },
    });

    await new Promise((r) => setTimeout(r, 50));
    expect(wrapper.find('.aigen-row-preset-editor').exists()).toBe(true);
  });

  it('merges custom className with component root class', async () => {
    const TestComp2 = defineComponent({
      setup() {
        return () => h('div', { class: 'ant-input' }, 'input');
      },
    });
    const direct = mount(TestComp2, { attrs: { class: ['my-custom-box'] } });
    console.log('DIRECT HTML:', direct.html());
    pluginManager.component.add('test-input-cls', TestComp2);

    const pageManager = createPageManager();
    const wrapper = mount(AigenNode, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: {
          id: 'test_2',
          props: {
            className: 'my-custom-box',
          },
          type: 'test-input-cls',
        },
        isProperty: true,
      },
    });

    await new Promise((r) => setTimeout(r, 50));
    const el = wrapper.find('.ant-input');
    expect(el.exists()).toBe(true);
    expect(el.classes()).toContain('my-custom-box');
  });

  it('normalizes string props.style on form inputs without numeric indexed style keys', async () => {
    let capturedFormItemStyle: Record<string, unknown> | undefined;
    let capturedInputStyle: Record<string, unknown> | undefined;

    const StubFormItem = defineComponent({
      inheritAttrs: false,
      setup(_props, { attrs, slots }) {
        return () => {
          capturedFormItemStyle = attrs.style as Record<string, unknown>;
          return h(
            'div',
            { class: 'stub-form-item', style: attrs.style as any },
            slots.default?.(),
          );
        };
      },
    });
    const StubInput = defineComponent({
      inheritAttrs: false,
      setup(_props, { attrs }) {
        return () => {
          capturedInputStyle = attrs.style as Record<string, unknown>;
          return h('input', {
            class: 'stub-input',
            style: attrs.style as any,
          });
        };
      },
    });

    pluginManager.component.add('form-item', StubFormItem);
    pluginManager.component.register({
      component: StubInput,
      config: {},
      defaultSchema: {
        field: 'query_order_no',
        input: true,
        label: '订单号',
        props: {},
        type: 'test-string-style-input',
      },
    });

    const pageManager = createPageManager();
    const wrapper = mount(AigenNode, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: {
          field: 'query_order_no',
          id: 'query_order_no',
          input: true,
          label: '订单号',
          props: {
            style: 'width: 180px; height: 40px; background-color: #fff',
          },
          type: 'test-string-style-input',
        },
      },
    });

    await new Promise((r) => setTimeout(r, 50));
    expect(wrapper.find('.stub-form-item').exists()).toBe(true);
    expect(wrapper.find('.stub-input').exists()).toBe(true);
    expect(capturedFormItemStyle).toEqual({
      backgroundColor: '#fff',
      height: '40px',
      width: '180px',
    });
    expect(
      Object.keys(capturedFormItemStyle ?? {}).some((k) => /^\d+$/.test(k)),
    ).toBe(false);
    expect(capturedInputStyle).toEqual({ height: '40px' });
    wrapper.unmount();
  });

  it('skips empty array slots in runtime mode while preserving them in design mode', async () => {
    const SlotProbe = defineComponent({
      setup(_props, { slots }) {
        return () =>
          h(
            'div',
            {
              class: 'slot-probe',
              'data-has-footer': String(Boolean(slots.footer)),
            },
            slots.footer ? slots.footer() : 'default-footer',
          );
      },
    });

    pluginManager.component.register({
      component: SlotProbe,
      config: {},
      defaultSchema: {
        label: '插槽探测组件',
        props: {},
        type: 'test-slot-probe',
      },
    });

    const schema = {
      id: 'probe_1',
      props: {},
      slots: { footer: [] },
      type: 'test-slot-probe',
    };

    // 运行态：空数组插槽不转发，默认 footer 正常渲染
    const runtimePm = createPageManager();
    runtimePm.setDesignMode(false);
    const runtimeWrapper = mount(AigenNode, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: runtimePm,
        },
      },
      props: { componentSchema: schema },
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(
      runtimeWrapper.find('.slot-probe').attributes('data-has-footer'),
    ).toBe('false');
    expect(runtimeWrapper.find('.slot-probe').text()).toBe('default-footer');
    runtimeWrapper.unmount();

    // 设计态：保留空数组插槽以便拖入占位区
    const designPm = createPageManager();
    designPm.setDesignMode(true);
    const designWrapper = mount(AigenNode, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: designPm,
        },
      },
      props: { componentSchema: schema },
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(
      designWrapper.find('.slot-probe').attributes('data-has-footer'),
    ).toBe('true');
    designWrapper.unmount();
  });
});
