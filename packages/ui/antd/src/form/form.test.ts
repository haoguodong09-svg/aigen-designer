import { mount } from '@vue/test-utils';
import { h, nextTick, reactive, ref, toRaw } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import { createPageManager } from '@aigen-designer/manager';
import { Input } from 'ant-design-vue';
import { describe, expect, it, vi } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import { FORM_INSTANCES_KEY, PAGE_MANAGER_KEY } from '@aigen-designer/hooks';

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

  it('auto-scopes unnamed multi-form instances via effectiveFormName and cleans up formInstances on unmount', async () => {
    const pageManager = createPageManager();
    const formInstances = ref<Record<string, any>>({});
    const queryFormSchema = { id: 'form_query', props: {}, type: 'form' };
    const orderFormSchema = { id: 'form_order', props: {}, type: 'form' };
    pageManager.setPageSchema({
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [queryFormSchema, orderFormSchema],
        },
      ],
    });

    const mountUnnamed = (schema: typeof queryFormSchema) =>
      mount(AigenForm, {
        global: {
          provide: {
            [FORM_INSTANCES_KEY as symbol]: formInstances,
            [PAGE_MANAGER_KEY as symbol]: pageManager,
          },
        },
        props: { componentSchema: schema },
        slots: {
          'edit-node': () =>
            h(
              AigenFormItem,
              { field: 'orderNo', label: '订单编号' },
              { default: () => h(Input) },
            ),
        },
      });

    const wQuery = mountUnnamed(queryFormSchema);
    const wOrder = mountUnnamed(orderFormSchema);
    await nextTick();

    // 两个未命名表单自动按 id 隔离到独立作用域与 formInstances 键
    expect(Object.keys(formInstances.value).sort()).toEqual([
      'form_order',
      'form_query',
    ]);
    (wQuery.vm as any).setData({ orderNo: 'Q-001' });
    (wOrder.vm as any).setData({ orderNo: 'SO-999' });
    expect((wQuery.vm as any).getData().orderNo).toBe('Q-001');
    expect((wOrder.vm as any).getData().orderNo).toBe('SO-999');

    // 卸载时清理自身 formInstances 槽位，不影响另一表单
    wOrder.unmount();
    expect(formInstances.value.form_order).toBeUndefined();
    expect(formInstances.value.form_query).toBeDefined();

    // 若槽位已被更新实例替换，旧实例卸载不得误删新实例
    const replacementSentinel = { sentinel: true };
    formInstances.value.form_query = replacementSentinel;
    wQuery.unmount();
    expect(toRaw(formInstances.value.form_query)).toBe(replacementSentinel);
  });

  it('非 replace setData 走 pageManager.setFormData 克隆隔离，外部修改源数组不污染 formData', async () => {
    const pageManager = createPageManager();
    const formSchema = {
      id: 'form_clone',
      props: { name: 'cloneForm' },
      type: 'form',
    };
    pageManager.setPageSchema({
      schemas: [{ id: 'root', type: 'page', children: [formSchema] }],
    });

    const wrapper = mount(AigenForm, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: { componentSchema: formSchema },
    });
    await nextTick();

    const sourceItems = [{ name: 'SKU-1', qty: 2 }];
    (wrapper.vm as any).setData({ items: sourceItems });
    sourceItems.push({ name: 'SKU-2', qty: 5 });

    expect((wrapper.vm as any).getData().items).toEqual([
      { name: 'SKU-1', qty: 2 },
    ]);
    wrapper.unmount();
  });
});
