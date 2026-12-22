import { mount } from '@vue/test-utils';
import { h, nextTick, reactive } from 'vue';

import { Input } from 'ant-design-vue';
import { describe, expect, it, vi } from 'vitest';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import { PAGE_MANAGER_KEY } from '@aigen-designer/hooks';

import AigenFormItem from '../form-item/formItem.vue';
import AigenForm from './form.vue';

describe('aigenForm model binding isolation', () => {
  it('ignores parent attrs.model so validate() checks the form own formData', async () => {
    if (!window.matchMedia) {
      Object.defineProperty(window, 'matchMedia', {
        value: vi.fn().mockImplementation((query: string) => ({
          addEventListener: vi.fn(),
          addListener: vi.fn(),
          dispatchEvent: vi.fn(),
          matches: false,
          media: query,
          onchange: null,
          removeEventListener: vi.fn(),
          removeListener: vi.fn(),
        })),
        writable: true,
      });
    }
    const forms: Record<string, Record<string, unknown>> = {};
    const pageFormData = reactive<Record<string, unknown>>({});
    const mockPageManager = {
      pageFormData,
      setFormData(data: Record<string, unknown>, name = 'default') {
        if (forms[name]) {
          Object.assign(forms[name], data);
        } else {
          forms[name] = reactive({ ...data });
        }
        return forms[name];
      },
    };

    const wrapper = mount(AigenForm, {
      attrs: {
        // 模拟 AigenNode 给外层 <form> 节点透传的空 pageFormData
        model: pageFormData,
      },
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: mockPageManager,
        },
      },
      props: {
        componentSchema: {
          id: 'leave_form',
          props: { name: 'leaveForm' },
          type: 'form',
        },
      },
      slots: {
        'edit-node': () =>
          h(
            AigenFormItem,
            {
              field: 'name',
              label: '姓名',
              rules: [{ message: '请输入姓名', required: true }],
            },
            {
              default: () => h(Input),
            },
          ),
      },
    });
    await nextTick();

    const exposed = wrapper.vm as unknown as {
      getData: () => Record<string, unknown>;
      setData: (d: Record<string, unknown>) => void;
      validate: () => Promise<Record<string, unknown>>;
    };

    // 空值应校验失败（证明真实 FormItem 已注册）
    await expect(exposed.validate()).rejects.toBeDefined();

    // 写入表单自身 formData（pageFormData 仍然为空 {}）
    exposed.setData({ name: '张三' });
    expect(pageFormData.name).toBeUndefined();

    const validated = await exposed.validate();
    expect(validated).toEqual({ name: '张三' });
    expect(exposed.getData().name).toBe('张三');

    wrapper.unmount();
  });
});
