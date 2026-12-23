import { mount } from '@vue/test-utils';
import { h, nextTick, reactive } from 'vue';

import { DatePicker, Input, Select } from 'ant-design-vue';
import { describe, expect, it, vi } from 'vitest';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import { PAGE_MANAGER_KEY } from '@aigen-designer/hooks';

import AigenDatePicker from '../date-picker/date-picker';
import AigenFormItem from '../form-item/formItem.vue';
import AigenForm from '../form/form.vue';
import AigenSelect from '../select/select.vue';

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

describe('antd UI wrapper contracts', () => {
  it('supports isolated multi-form validation, regex pattern check, and resetData()', async () => {
    ensureMatchMedia();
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

    const mountForm = (id: string, name: string) =>
      mount(AigenForm, {
        attrs: { model: pageFormData },
        global: { provide: { [PAGE_MANAGER_KEY as symbol]: mockPageManager } },
        props: {
          componentSchema: { id, props: { name }, type: 'form' },
        },
        slots: {
          'edit-node': () => [
            h(
              AigenFormItem,
              {
                field: 'phone',
                label: '手机号',
                rules: [
                  { message: '请输入手机号', required: true },
                  {
                    message: '请输入正确的 11 位手机号',
                    pattern: String.raw`^1[3-9]\d{9}$`,
                  },
                ],
              },
              { default: () => h(Input) },
            ),
          ],
        },
      });

    const formA = mountForm('form_a', 'formA');
    const formB = mountForm('form_b', 'formB');
    await nextTick();

    const apiA = formA.vm as unknown as {
      getData: () => Record<string, unknown>;
      resetData: () => void;
      setData: (d: Record<string, unknown>) => void;
      validate: () => Promise<Record<string, unknown>>;
    };
    const apiB = formB.vm as unknown as {
      getData: () => Record<string, unknown>;
      setData: (d: Record<string, unknown>) => void;
      validate: () => Promise<Record<string, unknown>>;
    };

    // formA 合法、formB 非法正则 → 互不串扰
    apiA.setData({ phone: '13800138000' });
    apiB.setData({ phone: '123' });

    await expect(apiA.validate()).resolves.toEqual({ phone: '13800138000' });
    await expect(apiB.validate()).rejects.toMatchObject({
      errorFields: [
        expect.objectContaining({
          errors: ['请输入正确的 11 位手机号'],
        }),
      ],
    });

    // resetData 只清空 formA，不影响 formB
    apiA.resetData();
    await nextTick();
    expect(apiA.getData().phone).toBeUndefined();
    expect(apiB.getData().phone).toBe('123');

    formA.unmount();
    formB.unmount();
  });

  it('normalizes DatePicker change to single call with formatted string and clears to null', async () => {
    const onChange = vi.fn();
    const wrapper = mount(AigenDatePicker, {
      props: {
        format: 'YYYY-MM-DD HH:mm:ss',
        onChange,
        showTime: true,
        type: 'date',
        valueFormat: 'YYYY-MM-DD HH:mm:ss',
      },
    });
    const picker = wrapper.findComponent(DatePicker);
    const fakeDayjs = { format: () => '2026-12-22 09:00:00' };
    picker.vm.$emit('update:value', fakeDayjs);
    picker.vm.$emit('change', fakeDayjs, '2026-12-22 09:00:00');
    await nextTick();

    picker.vm.$emit('update:value', null);
    picker.vm.$emit('change', null, '');
    await nextTick();

    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenNthCalledWith(1, '2026-12-22 09:00:00');
    expect(onChange).toHaveBeenNthCalledWith(2, null);
    wrapper.unmount();
  });

  it('R3-O3：AigenSelect 绑定 onChange 时不触发 Vue prop 数组类型警告并正确透传变更事件', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onChange = vi.fn();
    try {
      const wrapper = mount(AigenSelect, {
        attrs: {
          onChange,
        },
        props: {
          options: [
            { label: '差旅交通', value: 'travel' },
            { label: '住宿费', value: 'hotel' },
          ],
        },
      });
      const innerSelect = wrapper.findComponent(Select);
      const selectedOption = { label: '住宿费', value: 'hotel' };
      innerSelect.vm.$emit('change', 'hotel', selectedOption);
      await nextTick();

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith('hotel', selectedOption);
      const hasOnChangeArrayWarn = warnSpy.mock.calls.some((args) =>
        args
          .join(' ')
          .includes('Invalid prop: type check failed for prop "onChange"'),
      );
      expect(hasOnChangeArrayWarn).toBe(false);
      wrapper.unmount();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
