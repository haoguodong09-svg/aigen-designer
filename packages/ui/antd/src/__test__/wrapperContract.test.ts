import { mount } from '@vue/test-utils';
import { h, nextTick, reactive } from 'vue';

import { DatePicker, Input, Select } from 'ant-design-vue';
import { describe, expect, it, vi } from 'vitest';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import { PAGE_MANAGER_KEY } from '@aigen-designer/hooks';

import AigenAlert from '../alert/alert.vue';
import AigenBadge from '../badge/badge.vue';
import AigenCard from '../card/card';
import AigenDatePicker from '../date-picker/date-picker';
import AigenFormItem from '../form-item/formItem.vue';
import AigenForm from '../form/form.vue';
import AigenInput from '../input/input.vue';
import AigenSelect from '../select/select.vue';
import AigenStatistic from '../statistic/statistic.vue';
import AigenSwitch from '../switch/switch';
import AigenUploadFile from '../upload-file/uploadFile.vue';
import AigenUploadImage from '../upload-image/uploadImage.vue';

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

  it('P1-14: Antd statistic / upload / badge 包装组件禁止属性泄漏并保留布局属性', () => {
    const statWrapper = mount(AigenStatistic, {
      attrs: {
        bindModel: 'value',
        class: 'custom-stat',
        'data-aigen-id': 'stat_1',
        hidden: false,
        isProperty: false,
        prefix: '$',
        ruleField: [],
        showHiddenItems: false,
        title: 'Revenue',
      },
      props: {
        componentSchema: {
          id: 'stat_1',
          props: { prefix: '$', title: 'Revenue', value: 1234 },
          type: 'statistic',
        },
      },
    });
    const statEl = statWrapper.element as HTMLElement;
    expect(statEl.dataset.aigenId).toBe('stat_1');
    expect(statEl.classList.contains('custom-stat')).toBe(true);
    expect(statEl.getAttribute('prefix')).toBeNull();
    expect(statEl.getAttribute('componentschema')).toBeNull();
    expect(statEl.getAttribute('bindmodel')).toBeNull();
    expect(statEl.getAttribute('title')).toBe('$ 1,234');
    statWrapper.unmount();

    for (const UploadComp of [AigenUploadFile, AigenUploadImage]) {
      const upWrapper = mount(UploadComp, {
        attrs: {
          action: '/api/upload',
          bindModel: 'modelValue',
          class: 'custom-upload',
          componentSchema: { id: 'up_1', type: 'upload-file' },
          'data-aigen-id': 'up_1',
          headers: { Authorization: 'Bearer token' },
          isProperty: false,
          ruleField: [],
          showHiddenItems: false,
        },
      });
      const rootEl = upWrapper.element as HTMLElement;
      expect(rootEl.dataset.aigenId).toBe('up_1');
      expect(rootEl.classList.contains('custom-upload')).toBe(true);
      expect(rootEl.getAttribute('action')).toBeNull();
      expect(rootEl.getAttribute('headers')).toBeNull();
      expect(rootEl.getAttribute('componentschema')).toBeNull();
      expect(rootEl.getAttribute('bindmodel')).toBeNull();
      upWrapper.unmount();
    }

    const badgeWrapper = mount(AigenBadge, {
      attrs: {
        bindModel: 'value',
        class: 'custom-badge',
        'data-aigen-id': 'badge_1',
        status: '',
      },
      props: {
        componentSchema: {
          id: 'badge_1',
          props: { count: 5, status: '' },
          type: 'badge',
        },
      },
    });
    const badgeEl = badgeWrapper.element as HTMLElement;
    expect(badgeEl.dataset.aigenId).toBe('badge_1');
    expect(badgeEl.classList.contains('custom-badge')).toBe(true);
    expect(badgeEl.getAttribute('bindmodel')).toBeNull();
    expect(badgeEl.getAttribute('componentschema')).toBeNull();
    badgeWrapper.unmount();

    // 直接传入 status="success"（无 schema.props.status）时不得被误剥离
    const statusBadge = mount(AigenBadge, {
      attrs: {
        bindModel: 'value',
        status: 'success',
        text: '正常',
      },
    });
    expect(statusBadge.find('.ant-badge-status-success').exists()).toBe(true);
    expect(
      (statusBadge.element as HTMLElement).getAttribute('bindmodel'),
    ).toBeNull();
    statusBadge.unmount();

    // 抽样挂载其余封装（含 previously-RAW 的 date-picker / switch / alert）与 Group B（card / input）
    const sampleWrappers: Array<{
      comp: any;
      label: string;
      props?: Record<string, any>;
    }> = [
      { comp: AigenDatePicker, label: 'date-picker' },
      { comp: AigenSwitch, label: 'switch' },
      {
        comp: AigenAlert,
        label: 'alert',
        props: {
          componentSchema: {
            id: 'al_1',
            props: { message: '提示' },
            type: 'alert',
          },
        },
      },
      {
        comp: AigenCard,
        label: 'card',
        props: {
          componentSchema: {
            id: 'card_1',
            label: '卡片标题',
            props: {},
            type: 'card',
          },
        },
      },
      {
        comp: AigenInput,
        label: 'input',
        props: {
          componentSchema: { id: 'inp_1', props: {}, type: 'input' },
        },
      },
    ];
    for (const { comp, label, props: compProps } of sampleWrappers) {
      const w = mount(comp, {
        attrs: {
          'bind-model': 'value',
          bindModel: 'value',
          class: 'sample-cls',
          componentSchema: { id: 'leak_check', type: 'sample' },
          'data-aigen-id': 'sample_id',
          hidden: false,
          isProperty: false,
          ruleField: [],
          showHiddenItems: false,
        },
        props: compProps,
      });
      const html = w.html();
      for (const bad of [
        'bindmodel=',
        'bind-model=',
        'componentschema=',
        'isproperty=',
        'rulefield=',
        'showhiddenitems=',
        'hidden="false"',
      ]) {
        expect(html.toLowerCase(), `${label} ${bad}`).not.toContain(bad);
      }
      expect(w.find('.sample-cls').exists(), `${label}: ${html}`).toBe(true);
      w.unmount();
    }
  });
});
