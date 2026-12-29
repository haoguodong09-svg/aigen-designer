import type { PageSchema } from '@aigen-designer/types';

import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';

import { setupAntd } from '@aigen-designer/antd';
import { createPageManager, pluginManager } from '@aigen-designer/manager';
import { describe, expect, it, vi } from 'vitest';

import AigenBuilder from '../src/builder.vue';

function ensureMatchMedia() {
  if (typeof window.matchMedia === 'function') return;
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

describe('cross-layer Schema -> AigenBuilder runtime integration', () => {
  it('validates leave form, computes duration via this.vars, and handles reactiveRules hidden required', async () => {
    ensureMatchMedia();
    setupAntd(pluginManager);
    pluginManager.designer.initialized.value = true;

    const schema: PageSchema = {
      methods: {
        calcLeaveDuration: {
          type: 'JSFunction',
          value: `function calcLeaveDuration() {
            const form = this.find('leave_form');
            const data = form ? form.getData() : {};
            if (!data.startDate || !data.endDate) {
              this.vars.leaveDuration = 0;
              return;
            }
            const s = new Date(String(data.startDate).replace(/-/g, '/')).getTime();
            const e = new Date(String(data.endDate).replace(/-/g, '/')).getTime();
            const diff = e - s;
            this.vars.leaveDuration = (!Number.isFinite(diff) || diff < 0)
              ? 0
              : Math.round((diff / 3600000) * 100) / 100;
          }`,
        },
      },
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [
              { field: 'customerType', operator: '==', value: 'company' },
            ],
          },
          effects: { hidden: false, required: true },
          elseEffects: { hidden: true, required: false },
          enabled: true,
          id: 'rule_tax_id',
          targetField: 'field_tax_id',
        },
      ],
      schemas: [
        {
          id: 'root',
          label: '页面',
          props: {},
          type: 'page',
          children: [
            {
              id: 'leave_form',
              label: '请假表单',
              props: {
                labelLayout: 'fixed',
                labelWidth: '100px',
                name: 'leaveForm',
              },
              type: 'form',
              children: [
                {
                  field: 'name',
                  id: 'field_name',
                  input: true,
                  label: '姓名',
                  props: {},
                  rules: [{ message: '请输入姓名', required: true }],
                  type: 'input',
                },
                {
                  field: 'phone',
                  id: 'field_phone',
                  input: true,
                  label: '手机号',
                  props: {},
                  rules: [
                    { message: '请输入手机号', required: true },
                    {
                      message: '请输入正确的 11 位手机号',
                      pattern: String.raw`^1[3-9]\d{9}$`,
                    },
                  ],
                  type: 'input',
                },
                {
                  field: 'startDate',
                  id: 'field_start',
                  input: true,
                  label: '开始时间',
                  on: {
                    change: [
                      { methodName: 'calcLeaveDuration', type: 'custom' },
                    ],
                  },
                  props: {
                    format: 'YYYY-MM-DD HH:mm:ss',
                    showTime: true,
                    type: 'date',
                    valueFormat: 'YYYY-MM-DD HH:mm:ss',
                  },
                  rules: [{ message: '请选择开始时间', required: true }],
                  type: 'date',
                },
                {
                  field: 'endDate',
                  id: 'field_end',
                  input: true,
                  label: '结束时间',
                  on: {
                    change: [
                      { methodName: 'calcLeaveDuration', type: 'custom' },
                    ],
                  },
                  props: {
                    format: 'YYYY-MM-DD HH:mm:ss',
                    showTime: true,
                    type: 'date',
                    valueFormat: 'YYYY-MM-DD HH:mm:ss',
                  },
                  rules: [{ message: '请选择结束时间', required: true }],
                  type: 'date',
                },
                {
                  field: 'customerType',
                  id: 'field_customer_type',
                  input: true,
                  label: '客户类型',
                  props: {
                    defaultValue: 'personal',
                    options: [
                      { label: '个人', value: 'personal' },
                      { label: '企业', value: 'company' },
                    ],
                  },
                  type: 'select',
                },
                {
                  field: 'taxId',
                  id: 'field_tax_id',
                  input: true,
                  label: '税号',
                  props: {},
                  rules: [{ message: '请输入税号', required: true }],
                  type: 'input',
                },
              ],
            },
          ],
        },
      ],
      vars: {
        leaveDuration: 0,
      },
    };

    const wrapper = mount(AigenBuilder, {
      props: {
        pageSchema: schema,
      },
    });
    const vm = wrapper.vm as unknown as {
      pageManager: ReturnType<typeof createPageManager>;
      setData: (d: Record<string, unknown>, name?: string) => void;
      validate: (name?: string) => Promise<Record<string, unknown>>;
    };
    const pm = vm.pageManager;

    // 等待 Suspense + 异步组件（form/input/select/date）挂载完成并暴露 validate
    for (let i = 0; i < 60; i++) {
      await flushPromises();
      await nextTick();
      if (
        typeof pm.findInstance('leave_form')?.exposed?.validate ===
          'function' &&
        pm.findInstance('field_name') &&
        pm.findInstance('field_start')
      ) {
        break;
      }
      await new Promise((r) => setTimeout(r, 20));
    }

    // 1. 首屏 personal：税号被隐藏且不阻塞校验
    pm.setFormData(
      {
        endDate: '2026-12-23 18:00:00',
        name: '张三',
        phone: '13800138000',
        startDate: '2026-12-22 09:00:00',
      },
      'leaveForm',
    );
    await nextTick();

    const formProxy = pm.find('leave_form');
    await expect(formProxy.validate()).resolves.toMatchObject({
      name: '张三',
      phone: '13800138000',
    });

    // 2. 通过无 receiver 动作执行 calcLeaveDuration → this.vars 更新为 33 小时
    await pm.doActions([{ methodName: 'calcLeaveDuration', type: 'custom' }]);
    expect(pm.getVar('leaveDuration')).toBe(33);

    // 3. 结束早于开始 → 归零
    pm.setFormData({ endDate: '2026-12-21 09:00:00' }, 'leaveForm');
    await pm.doActions([{ methodName: 'calcLeaveDuration', type: 'custom' }]);
    expect(pm.getVar('leaveDuration')).toBe(0);

    // 4. 切换为 company → 税号显示并强制必填
    pm.setFormData({ customerType: 'company' }, 'leaveForm');
    await flushPromises();
    await nextTick();
    await expect(formProxy.validate()).rejects.toBeDefined();

    // 5. 填入税号 → 校验通过
    pm.setFormData({ taxId: '91110000MA00000000' }, 'leaveForm');
    await expect(formProxy.validate()).resolves.toMatchObject({
      taxId: '91110000MA00000000',
    });

    wrapper.unmount();
  });

  it('scopes fieldStates by formName and resolves forms.<name>.<field> JSExpression across duplicate field names', async () => {
    ensureMatchMedia();
    setupAntd(pluginManager);
    pluginManager.designer.initialized.value = true;

    const schema: PageSchema = {
      methods: {},
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'query_form',
              props: { name: 'queryForm' },
              type: 'form',
              children: [
                {
                  field: 'orderNo',
                  id: 'query_order_no',
                  input: true,
                  label: '查询订单号',
                  props: { defaultValue: 'Q-100' },
                  type: 'input',
                },
              ],
            },
            {
              id: 'order_form',
              props: { name: 'orderForm' },
              type: 'form',
              children: [
                {
                  field: 'orderNo',
                  id: 'order_order_no',
                  input: true,
                  label: '编辑订单号',
                  props: {
                    defaultValue: 'E-200',
                    placeholder: {
                      type: 'JSExpression',
                      value: '"来源:" + (forms.queryForm?.orderNo || "")',
                    },
                  },
                  type: 'input',
                },
              ],
            },
          ],
        },
      ],
    };

    const wrapper = mount(AigenBuilder, {
      props: {
        fieldStates: [
          {
            field: 'orderNo',
            formName: 'queryForm',
            state: 'DISABLED',
          },
        ],
        pageSchema: schema,
      },
    });
    const vm = wrapper.vm as unknown as {
      pageManager: ReturnType<typeof createPageManager>;
    };
    const pm = vm.pageManager;

    for (let i = 0; i < 60; i++) {
      await flushPromises();
      await nextTick();
      if (
        pm.findInstance('query_order_no') &&
        pm.findInstance('order_order_no')
      ) {
        break;
      }
      await new Promise((r) => setTimeout(r, 20));
    }

    const inputs = wrapper.findAll('input');
    expect(inputs.length).toBe(2);
    // 仅 queryForm.orderNo 被禁用，orderForm.orderNo 不受影响
    expect((inputs[0].element as HTMLInputElement).disabled).toBe(true);
    expect((inputs[1].element as HTMLInputElement).disabled).toBe(false);
    // orderForm.orderNo 的 placeholder 表达式正确读取 forms.queryForm.orderNo
    expect(inputs[1].attributes('placeholder')).toBe('来源:Q-100');

    wrapper.unmount();
  });
});
