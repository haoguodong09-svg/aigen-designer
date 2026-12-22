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

  it('syncs data-field onto outer .ant-form-item and clears stale error on setData() (REG-002)', async () => {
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
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: mockPageManager,
        },
      },
      props: {
        componentSchema: {
          id: 'link_form',
          props: { name: 'linkForm' },
          type: 'form',
        },
      },
      slots: {
        'edit-node': () =>
          h(
            AigenFormItem,
            {
              field: 'city',
              label: '工作城市',
              rules: [{ message: '请选择工作城市', required: true }],
            },
            {
              default: () => h(Input),
            },
          ),
      },
    });
    await nextTick();

    const exposed = wrapper.vm as unknown as {
      setData: (d: Record<string, unknown>) => void;
      validate: () => Promise<Record<string, unknown>>;
    };

    // data-field 必须同步到承载 .ant-form-item-has-error 的外层 .ant-form-item
    const outerItem = wrapper.find('.ant-form-item');
    expect(outerItem.attributes('data-field')).toBe('city');

    await expect(exposed.validate()).rejects.toBeDefined();
    await nextTick();
    expect(outerItem.classes()).toContain('ant-form-item-has-error');

    // 批量 setData 赋值后应自动触发该错误字段的重校验并立即清除红框错误
    exposed.setData({ city: '北京' });
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 30));
    await nextTick();
    expect(outerItem.classes()).not.toContain('ant-form-item-has-error');

    wrapper.unmount();
  });
});
