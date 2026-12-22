import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化
import { createPageManager, pluginManager } from '@aigen-designer/manager';
import { describe, expect, it, vi } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import { FORM_CONTEXT_KEY, PAGE_MANAGER_KEY } from '@aigen-designer/hooks';

import AigenNode from '../node/node.vue';

function registerStubs() {
  if (!pluginManager.component.get('number')) {
    pluginManager.component.register({
      bindModel: 'value',
      component: defineComponent({
        name: 'NumberStub',
        props: { value: { default: undefined, type: [Number, String] } },
        setup(props) {
          return () => h('input', { value: props.value ?? '' });
        },
      }),
      config: { attribute: [] },
      defaultSchema: { input: true, label: '数字', type: 'number' },
      groupName: '表单',
    });
  }
  if (!pluginManager.component.get('form-item')) {
    const FormItemStub = defineComponent({
      name: 'FormItemStub',
      props: {
        field: { default: undefined, type: String },
        rules: { default: () => [], type: Array },
      },
      setup(_props, { slots }) {
        return () => h('div', { class: 'fi-stub' }, slots.default?.());
      },
    });
    pluginManager.component.add('form-item', FormItemStub);
    pluginManager.component.add('FormItem', FormItemStub);
  }
}

describe('AigenNode 自定义 validator 规则编译与兜底', () => {
  it('编译内联 JSFunction callback 型 validator（支持 1 / 50000 通过、-100 / 0 报错）', async () => {
    registerStubs();
    const pageManager = createPageManager();
    pageManager.setDesignMode(false);
    const wrapper = mount(AigenNode, {
      global: {
        provide: {
          [FORM_CONTEXT_KEY as symbol]: { amount: 1 },
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: {
          field: 'amount',
          id: 'f_amount',
          input: true,
          label: '购入估值(元)',
          props: { precision: 2 },
          rules: [
            {
              message: '请输入购入估值',
              required: true,
              trigger: 'blur',
            },
            {
              message: '购入估值必须大于 0',
              trigger: 'blur',
              validator: {
                type: 'JSFunction',
                value:
                  "function validateAmount(rule, value, callback) { var num = Number(value); if (value === '' || value === null || value === undefined || isNaN(num)) { callback(new Error('请输入有效的购入估值')); } else if (num <= 0) { callback(new Error('购入估值必须大于 0')); } else { callback(); } }",
              } as any,
            },
          ],
          type: 'number',
        },
      },
    });
    await nextTick();
    const formItem = wrapper.findComponent({ name: 'FormItemStub' });
    const rules = formItem.props('rules') as Array<{
      validator?: (
        r: unknown,
        v: unknown,
        cb: (err?: Error | string) => void,
      ) => unknown;
    }>;
    expect(rules).toHaveLength(2);
    const validator = rules[1]?.validator;
    expect(typeof validator).toBe('function');

    const runCheck = (val: unknown) =>
      new Promise<Error | string | undefined>((resolve) => {
        validator!({}, val, (err) => resolve(err));
      });

    expect(await runCheck(1)).toBeUndefined();
    expect(await runCheck(50_000)).toBeUndefined();
    expect(await runCheck(-100)).toBeInstanceOf(Error);
    expect(((await runCheck(0)) as Error).message).toBe('购入估值必须大于 0');
    wrapper.unmount();
  });

  it('缺失方法名或语法错误的 JSFunction validator 会丢弃整条规则，避免空壳 { message } 按 string 误拒数字', async () => {
    registerStubs();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const pageManager = createPageManager();
      pageManager.setDesignMode(false);
      const wrapper = mount(AigenNode, {
        global: {
          provide: {
            [FORM_CONTEXT_KEY as symbol]: { amount: 1 },
            [PAGE_MANAGER_KEY as symbol]: pageManager,
          },
        },
        props: {
          componentSchema: {
            field: 'amount',
            id: 'f_amount_bad',
            input: true,
            label: '购入估值',
            props: {},
            rules: [
              { message: '必填', required: true },
              {
                message: '缺失方法',
                validator: 'nonExistentMethod',
              } as any,
              {
                message: '语法错误',
                validator: {
                  type: 'JSFunction',
                  value: 'function broken( {',
                },
              } as any,
            ],
            type: 'number',
          },
        },
      });
      await nextTick();
      const formItem = wrapper.findComponent({ name: 'FormItemStub' });
      const rules = formItem.props('rules') as Array<{ message?: string }>;
      expect(rules).toHaveLength(1);
      expect(rules[0]?.message).toBe('必填');
      const ruleWarnings = warnSpy.mock.calls.filter((args) =>
        String(args[0]).includes('[Aigen:校验规则]'),
      );
      expect(
        ruleWarnings.some((args) =>
          String(args[0]).includes('nonExistentMethod'),
        ),
      ).toBe(true);
      expect(
        ruleWarnings.some((args) => String(args[0]).includes('编译失败')),
      ).toBe(true);
      wrapper.unmount();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
