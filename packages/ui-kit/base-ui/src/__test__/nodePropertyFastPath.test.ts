import { defineComponent, h } from 'vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { createPageManager, pluginManager } from '@aigen-designer/manager';
import { PAGE_MANAGER_KEY } from '@aigen-designer/hooks';
import AigenNode from '../node/node.vue';

describe('AigenNode isProperty fast path', () => {
  it('supports v-model/props/events synchronously and skips mountMonitor & componentInstances registration', () => {
    const TestPropInput = defineComponent({
      name: 'TestPropInput',
      props: {
        disabled: Boolean,
        modelValue: { type: String, default: '' },
        placeholder: { type: String, default: '' },
      },
      emits: ['update:modelValue'],
      setup(props, { emit }) {
        return () =>
          h('input', {
            class: 'test-prop-input',
            disabled: props.disabled,
            placeholder: props.placeholder,
            value: props.modelValue,
            onInput: (e: Event) =>
              emit('update:modelValue', (e.target as HTMLInputElement).value),
          });
      },
    });
    pluginManager.component.add('test-prop-input', TestPropInput);

    const pageManager = createPageManager();
    const pushSpy = vi.spyOn(pageManager.mountMonitor, 'push');
    const popSpy = vi.spyOn(pageManager.mountMonitor, 'pop');
    const addInstanceSpy = vi.spyOn(pageManager, 'addComponentInstance');

    const schema = {
      id: 'prop_node_1',
      props: {
        className: 'custom-prop-cls',
        disabled: false,
        placeholder: '请输入标题',
      },
      type: 'test-prop-input',
    };

    const wrapper = mount(AigenNode, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: schema,
        isProperty: true,
        modelValue: '初始值',
      },
    });

    // 同步完成直出渲染，无需异步等待
    const inputEl = wrapper.find('.test-prop-input');
    expect(inputEl.exists()).toBe(true);
    expect((inputEl.element as HTMLInputElement).value).toBe('初始值');
    expect(inputEl.attributes('placeholder')).toBe('请输入标题');
    expect(inputEl.classes()).toContain('custom-prop-cls');

    // 不注册到 pageManager.mountMonitor 与 componentInstances
    expect(pushSpy).not.toHaveBeenCalled();
    expect(popSpy).not.toHaveBeenCalled();
    expect(addInstanceSpy).not.toHaveBeenCalled();
    expect(pageManager.findInstance('prop_node_1')).toBeNull();

    // 触发双向绑定与 change 事件
    inputEl.setValue('新标题');
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['新标题']);
    expect(wrapper.emitted('change')?.[0]).toEqual(['新标题']);

    wrapper.unmount();
  });
});
