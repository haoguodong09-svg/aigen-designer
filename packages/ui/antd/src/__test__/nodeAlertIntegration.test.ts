import { mount } from '@vue/test-utils';
import { beforeAll, describe, expect, it } from 'vitest';
import { defineComponent, h, nextTick, reactive, ref } from 'vue';

import '@aigen-designer/manager';
import { AigenNode } from '@aigen-designer/base-ui';
import { BUILDER_KEY, PAGE_MANAGER_KEY } from '@aigen-designer/hooks';
import { createPageManager, pluginManager } from '@aigen-designer/manager';

import { setupAntd } from '../index';

beforeAll(() => {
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
  // 注册内置 p 组件（生产环境由 panel-ui 注册）
  pluginManager.component.add(
    'p',
    defineComponent({
      props: ['componentSchema', 'text'],
      setup(props) {
        return () =>
          h(
            'p',
            { class: 'builtin-p' },
            props.text ?? props.componentSchema?.props?.text ?? '',
          );
      },
    }),
  );
});

describe('AigenNode -> AigenAlert 嵌套插槽链路集成测试 (V4-002 / V3-002)', () => {
  it('运行态不传 #edit-node 时，AigenNode 不向 AigenAlert 转发空插槽，children 文案完整渲染', async () => {
    const pageManager = createPageManager();
    pageManager.setDesignMode(false);
    const alertSchema = {
      id: 'success_alert',
      props: { message: '', type: 'success' },
      type: 'alert',
      children: [
        {
          id: 'success_text',
          props: { text: '提交成功' },
          type: 'p',
        },
      ],
    };
    pageManager.setPageSchema({
      schemas: [alertSchema],
    });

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
      props: {
        componentSchema: alertSchema,
      },
    });

    await nextTick();
    await new Promise((r) => setTimeout(r, 30));

    expect(wrapper.find('.ant-alert').exists()).toBe(true);
    expect(wrapper.find('.ant-alert-message').text()).toContain('提交成功');
    wrapper.unmount();
  });
});
