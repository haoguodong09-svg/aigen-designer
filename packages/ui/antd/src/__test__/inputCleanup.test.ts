import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h, reactive } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化触发 useFormSchema 未定义
import '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import { EVENT_BUS_KEY, FORM_CONTEXT_KEY } from '@aigen-designer/hooks';

import AigenInput from '../input/input.vue';

function createMockBus() {
  const listeners = new Map<string, Set<(...args: any[]) => void>>();
  const on = vi.fn((event: string, cb: (...args: any[]) => void) => {
    if (!listeners.has(event)) {
      listeners.set(event, new Set());
    }
    listeners.get(event)!.add(cb);
    return () => {
      listeners.get(event)?.delete(cb);
    };
  });
  const off = vi.fn((event: string, cb: (...args: any[]) => void) => {
    listeners.get(event)?.delete(cb);
  });
  const emit = (event: string, ...args: any[]) => {
    listeners.get(event)?.forEach((cb) => cb(...args));
  };
  return { emit, listeners, off, on };
}

describe('antd input eventBus 监听生命周期验证', () => {
  it('未开启 dataSelector 时不注册 dataSelector:selected 监听器', () => {
    const bus = createMockBus();
    const wrapper = mount(AigenInput, {
      global: {
        provide: {
          [EVENT_BUS_KEY as symbol]: bus,
          [FORM_CONTEXT_KEY as symbol]: reactive({}),
        },
        stubs: {
          Input: defineComponent({
            setup() {
              return () => h('input');
            },
          }),
        },
      },
      props: {
        componentSchema: { field: 'name', id: 'inp_1', type: 'input' },
        dataSelector: false,
      },
    });

    expect(bus.on).not.toHaveBeenCalled();
    expect(bus.listeners.get('dataSelector:selected')?.size ?? 0).toBe(0);
    wrapper.unmount();
  });

  it('开启 dataSelector 时响应回填并在卸载时彻底清理监听器', () => {
    const bus = createMockBus();
    const formData = reactive<Record<string, any>>({});
    const wrapper = mount(AigenInput, {
      global: {
        provide: {
          [EVENT_BUS_KEY as symbol]: bus,
          [FORM_CONTEXT_KEY as symbol]: formData,
        },
        stubs: {
          Input: defineComponent({
            setup(_, { slots }) {
              return () => h('div', [slots.suffix?.()]);
            },
          }),
        },
      },
      props: {
        componentSchema: {
          field: 'userId',
          id: 'inp_ds_1',
          props: {
            dataFieldMap: [{ dataField: 'id', formField: 'userId' }],
          },
          type: 'input',
        },
        dataSelector: true,
      },
    });

    expect(bus.on).toHaveBeenCalledTimes(1);
    expect(bus.listeners.get('dataSelector:selected')?.size).toBe(1);

    bus.emit('dataSelector:selected', {
      nodeId: 'inp_ds_1',
      record: { id: 'u_100' },
    });
    expect(formData.userId).toBe('u_100');

    wrapper.unmount();
    expect(bus.off).toHaveBeenCalledTimes(1);
    expect(bus.listeners.get('dataSelector:selected')?.size ?? 0).toBe(0);
  });
});
