import { mount } from '@vue/test-utils';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive, ref } from 'vue';

import '@aigen-designer/manager';
import { AigenNode } from '@aigen-designer/base-ui';
import { BUILDER_KEY, PAGE_MANAGER_KEY } from '@aigen-designer/hooks';
import { createPageManager, pluginManager } from '@aigen-designer/manager';
import { Switch } from 'ant-design-vue';

import { setupAntd } from '../index';
import AigenSwitch from '../switch/switch';

beforeAll(async () => {
  if (!window.matchMedia) {
    window.matchMedia = () =>
      ({
        addEventListener: () => {},
        addListener: () => {},
        dispatchEvent: () => false,
        matches: false,
        media: '',
        onchange: null,
        removeEventListener: () => {},
        removeListener: () => {},
      }) as MediaQueryList;
  }
  setupAntd(pluginManager);
  await Promise.all([
    pluginManager.component.preload('form-item'),
    pluginManager.component.preload('switch'),
  ]);
});

async function flush() {
  await nextTick();
  await new Promise((r) => setTimeout(r, 30));
  await nextTick();
}

function getSwitchWarnings(calls: unknown[][]) {
  return calls.filter((args) =>
    args.some((arg) => String(arg).includes('[ant-design-vue: Switch]')),
  );
}

describe('AigenSwitch (antd)', () => {
  it('strips invalid value / defaultChecked attrs and never triggers AntD Switch warnings', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const wrapperWithValue = mount(AigenSwitch, {
        attrs: {
          value: true,
        },
      });
      await flush();
      expect(wrapperWithValue.findComponent(Switch).attributes('value')).toBe(
        undefined,
      );
      expect(wrapperWithValue.find('button').attributes('aria-checked')).toBe(
        'true',
      );
      wrapperWithValue.unmount();

      const wrapperWithUndefValue = mount(AigenSwitch, {
        attrs: {
          value: undefined,
        },
      });
      await flush();
      expect(
        'value' in wrapperWithUndefValue.findComponent(Switch).vm.$attrs,
      ).toBe(false);
      wrapperWithUndefValue.unmount();

      const wrapperWithDefaultChecked = mount(AigenSwitch, {
        attrs: {
          defaultChecked: true,
        },
      });
      await flush();
      expect(
        wrapperWithDefaultChecked.find('button').attributes('aria-checked'),
      ).toBe('true');
      wrapperWithDefaultChecked.unmount();

      expect(getSwitchWarnings(errorSpy.mock.calls)).toEqual([]);
      expect(getSwitchWarnings(warnSpy.mock.calls)).toEqual([]);
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it('prefers explicit checked over fallback value and emits zero Switch warnings via AigenNode (preview & designer)', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      for (const isDesign of [false, true]) {
        const pageManager = createPageManager();
        pageManager.setDesignMode(isDesign);
        const schema = {
          field: 'enabled',
          id: isDesign ? 'sw_design' : 'sw_preview',
          input: true,
          label: '启用',
          props: {
            defaultValue: false,
            value: true,
          },
          type: 'switch',
        };
        pageManager.setPageSchema({ schemas: [schema] });

        const wrapper = mount(AigenNode, {
          global: {
            provide: {
              [BUILDER_KEY as symbol]: {
                fieldStateMap: ref({}),
                formData: reactive({}),
                slots: {},
              },
              [PAGE_MANAGER_KEY as symbol]: pageManager,
            },
          },
          props: { componentSchema: schema },
        });
        await flush();

        // v-model:checked 传入的 defaultValue=false 应优先于残留 props.value=true
        expect(wrapper.find('button').attributes('aria-checked')).toBe('false');
        expect(wrapper.findComponent(Switch).attributes('value')).toBe(
          undefined,
        );
        wrapper.unmount();
      }

      // isProperty 模式（属性面板/动作参数）同样不得产生 Switch value 告警
      const pmProp = createPageManager();
      pmProp.setDesignMode(true);
      const propSchema = {
        field: 'props.defaultValue',
        id: 'sw_prop',
        label: '默认值',
        props: { value: true },
        type: 'switch',
      };
      pmProp.setPageSchema({ schemas: [propSchema] });
      const propWrapper = mount(AigenNode, {
        global: {
          provide: {
            [BUILDER_KEY as symbol]: {
              fieldStateMap: ref({}),
              formData: reactive({}),
              slots: {},
            },
            [PAGE_MANAGER_KEY as symbol]: pmProp,
          },
        },
        props: {
          componentSchema: propSchema,
          isProperty: true,
          modelValue: false,
        },
      });
      await flush();
      expect(propWrapper.find('button').attributes('aria-checked')).toBe(
        'false',
      );
      propWrapper.unmount();

      expect(getSwitchWarnings(errorSpy.mock.calls)).toEqual([]);
      expect(getSwitchWarnings(warnSpy.mock.calls)).toEqual([]);
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});
