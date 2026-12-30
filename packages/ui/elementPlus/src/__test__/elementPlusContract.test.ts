/* eslint-disable spaced-comment */
/// <reference types="vite/client" />
/* eslint-enable spaced-comment */

import type { ComponentConfigModel } from '@aigen-designer/types';

import { flushPromises, mount } from '@vue/test-utils';
import { h, nextTick, reactive } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import { createPluginManager } from '@aigen-designer/manager';
import { ElDatePicker, ElInput, ElTimePicker } from 'element-plus';
import { describe, expect, it, vi } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import { PAGE_MANAGER_KEY } from '@aigen-designer/hooks';

import EpCard from '../card/card';
import EpDatePickerConfig from '../date-picker';
import EpDatePicker from '../date-picker/date-picker.vue';
import EpForm from '../form/form.vue';
import EpFormItem from '../formItem/formItem.vue';
import { setupElementPlus } from '../index';
import EpInput from '../input/input.vue';
import EpStatistic from '../statistic/statistic.vue';
import EpTabs from '../tabs/tabs';
import EpTimePicker from '../time-picker/time-picker.vue';
import EpUploadFileConfig from '../upload-file';
import EpUploadFile from '../upload-file/uploadFile';
import EpUploadImageConfig from '../upload-image';
import EpUploadImage from '../upload-image/uploadImage';

const allEpConfigs = import.meta.glob('../**/index.ts', { eager: true });

describe('elementPlus UI wrapper contracts', () => {
  it('forbids mismatched control props across all Element Plus component configs', () => {
    const violations: string[] = [];
    for (const [path, mod] of Object.entries(allEpConfigs)) {
      const cfg = (mod as { default?: ComponentConfigModel })?.default;
      const type = cfg?.defaultSchema?.type;
      if (!type) continue;
      for (const item of cfg.config?.attribute ?? []) {
        if (
          item.type === 'radio' &&
          (item.props?.allowClear || item.props?.clearable)
        ) {
          violations.push(`${path} (${type}) ${item.field}: radio clear prop`);
        }
        if (item.type === 'select' && item.props?.allowClear) {
          violations.push(
            `${path} (${type}) ${item.field}: select allowClear (Antd prop)`,
          );
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('isolates form model from parent attrs.model, maps EpFormItem field -> prop, and delegates getData/setData', async () => {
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

    const wrapper = mount(EpForm, {
      attrs: { model: pageFormData },
      global: { provide: { [PAGE_MANAGER_KEY as symbol]: mockPageManager } },
      props: {
        componentSchema: {
          id: 'ep_form',
          props: { name: 'epForm' },
          type: 'form',
        },
      },
      slots: {
        'edit-node': () =>
          h(
            EpFormItem,
            {
              field: 'phone',
              label: '手机号',
              rules: [
                { message: '请输入手机号', required: true },
                {
                  message: '手机号格式错误',
                  pattern: /^1[3-9]\d{9}$/,
                },
              ],
            },
            { default: () => h(ElInput) },
          ),
      },
    });
    await flushPromises();
    await nextTick();

    const api = wrapper.vm as unknown as {
      getData: () => Record<string, unknown>;
      setData: (d: Record<string, unknown>) => void;
      validate: () => Promise<boolean>;
    };

    const formRef = wrapper.findComponent({ name: 'ElForm' });
    const formItemRef = wrapper.findComponent({ name: 'ElFormItem' });
    expect(formRef.exists()).toBe(true);
    expect(formItemRef.exists()).toBe(true);
    expect(formItemRef.props('prop')).toBe('phone');
    expect(wrapper.find('.el-form-item').classes()).toContain('is-required');
    // 关键契约：ElForm 的 model 必须指向 forms.epForm，而不是被父级空的 pageFormData 覆盖
    expect(formRef.props('model')).not.toBe(pageFormData);
    expect(formRef.props('model')).toBe(forms.epForm);

    api.setData({ phone: '13800138000' });
    expect(pageFormData.phone).toBeUndefined();
    expect(api.getData().phone).toBe('13800138000');
    await expect(api.validate()).resolves.toBe(true);

    // 注：element-plus 2.13 在 vitest/jsdom 下 ElFormItem.onMounted 与 ElForm.validate()
    // 的异步字段校验需真实浏览器环境验证（已在 S7 实测通过 required/pattern/dynamic toggle）。
    wrapper.unmount();
  });

  it('normalizes showTime + date to datetime and avoids double-firing onChange', async () => {
    const onDateChange = vi.fn();
    const dateWrapper = mount(EpDatePicker, {
      attrs: {
        format: 'YYYY-MM-DD HH:mm:ss',
        onChange: onDateChange,
        showTime: true,
        type: 'date',
        valueFormat: 'YYYY-MM-DD HH:mm:ss',
      },
    });
    const innerDate = dateWrapper.findComponent(ElDatePicker);
    expect(innerDate.props('type')).toBe('datetime');
    innerDate.vm.$emit('update:modelValue', '2026-12-22 09:00:00');
    innerDate.vm.$emit('change', '2026-12-22 09:00:00');
    await nextTick();

    expect(onDateChange).toHaveBeenCalledTimes(1);
    expect(onDateChange).toHaveBeenCalledWith('2026-12-22 09:00:00');
    dateWrapper.unmount();

    const onTimeChange = vi.fn();
    const timeWrapper = mount(EpTimePicker, {
      attrs: {
        onChange: onTimeChange,
        valueFormat: 'HH:mm:ss',
      },
    });
    const innerTime = timeWrapper.findComponent(ElTimePicker);
    innerTime.vm.$emit('update:modelValue', '09:30:00');
    innerTime.vm.$emit('change', '09:30:00');
    await nextTick();

    expect(onTimeChange).toHaveBeenCalledTimes(1);
    expect(onTimeChange).toHaveBeenCalledWith('09:30:00');
    timeWrapper.unmount();
  });

  it('strips string defaultValue before forwarding to ElDatePicker/ElTimePicker', () => {
    const dateWrapper = mount(EpDatePicker, {
      attrs: {
        defaultValue: '2026-12-22',
        type: 'date',
        valueFormat: 'YYYY-MM-DD',
      },
    });
    expect(
      dateWrapper.findComponent(ElDatePicker).props('defaultValue'),
    ).toBeUndefined();
    dateWrapper.unmount();

    const timeWrapper = mount(EpTimePicker, {
      attrs: {
        defaultValue: '09:00:00',
        valueFormat: 'HH:mm:ss',
      },
    });
    expect(
      timeWrapper.findComponent(ElTimePicker).props('defaultValue'),
    ).toBeUndefined();
    timeWrapper.unmount();
  });

  it('scopes date-picker props.defaultValue attribute editors by picker type', () => {
    const defaultValueItems =
      EpDatePickerConfig.config.attribute?.filter(
        (item) => item.field === 'props.defaultValue',
      ) ?? [];
    expect(defaultValueItems.length).toBeGreaterThanOrEqual(8);
    expect(
      defaultValueItems.every((item) => typeof item.show === 'function'),
    ).toBe(true);

    const byType = (type: string) =>
      defaultValueItems.filter(
        (item) =>
          typeof item.show === 'function' &&
          item.show({
            values: { props: { type } },
          } as never),
      );

    expect(byType('date')).toHaveLength(1);
    expect(byType('date')[0]?.props?.type).toBe('date');
    expect(byType('datetime')).toHaveLength(1);
    expect(byType('datetime')[0]?.props?.type).toBe('datetime');
    expect(byType('daterange')).toHaveLength(1);
    expect(byType('daterange')[0]?.props?.type).toBe('daterange');
  });

  it('keeps upload module singletons immutable and binds props.action show() per PluginManager instance', async () => {
    const pmA = createPluginManager();
    const pmB = createPluginManager();
    setupElementPlus(pmA, { uploadFile: '/a-file', uploadImage: '/a-img' });
    setupElementPlus(pmB, { uploadFile: '/b-file', uploadImage: '/b-img' });

    // 模块单例不得被 setupElementPlus 原地修改
    expect(EpUploadFileConfig.defaultSchema.props.action).toBe(
      '/api/common/upload',
    );
    expect(EpUploadImageConfig.defaultSchema.props.action).toBe(
      '/api/common/upload',
    );
    expect(
      EpUploadFileConfig.config.attribute?.find(
        (item) => item.field === 'props.action',
      )?.show,
    ).toBeUndefined();
    expect(
      EpUploadImageConfig.config.attribute?.find(
        (item) => item.field === 'props.action',
      )?.show,
    ).toBeUndefined();

    // 各实例注册的配置彼此隔离
    const fileA = pmA.component.getConfigByType('upload-file');
    const fileB = pmB.component.getConfigByType('upload-file');
    const imgA = pmA.component.getConfigByType('upload-image');
    const imgB = pmB.component.getConfigByType('upload-image');
    expect(fileA?.defaultSchema.props.action).toBe('/a-file');
    expect(fileB?.defaultSchema.props.action).toBe('/b-file');
    expect(imgA?.defaultSchema.props.action).toBe('/a-img');
    expect(imgB?.defaultSchema.props.action).toBe('/b-img');

    const showFileA = fileA?.config.attribute?.find(
      (item) => item.field === 'props.action',
    )?.show as (p: never) => boolean;
    const showFileB = fileB?.config.attribute?.find(
      (item) => item.field === 'props.action',
    )?.show as (p: never) => boolean;
    const dummyParams = { values: {} } as never;

    expect(showFileA(dummyParams)).toBe(true);
    expect(showFileB(dummyParams)).toBe(true);

    // 仅修改 pmA.global.uploadFile，不应影响 pmB 或模块单例
    pmA.global.uploadFile = '/global-a-file';
    await nextTick();
    expect(showFileA(dummyParams)).toBe(false);
    expect(showFileB(dummyParams)).toBe(true);

    // 清空后必须可逆恢复
    pmA.global.uploadFile = undefined;
    await nextTick();
    expect(showFileA(dummyParams)).toBe(true);
  });

  it('P1-14: Element Plus statistic / upload 包装组件禁止属性泄漏并保留布局属性', () => {
    const statWrapper = mount(EpStatistic, {
      attrs: {
        bindModel: 'value',
        class: 'custom-ep-stat',
        'data-aigen-id': 'ep_stat_1',
        hidden: false,
        isProperty: false,
        prefix: '$',
        ruleField: [],
        showHiddenItems: false,
        title: 'Revenue',
      },
      props: {
        componentSchema: {
          id: 'ep_stat_1',
          props: { prefix: '$', title: 'Revenue', value: 1234 },
          type: 'statistic',
        },
      },
    });
    const statEl = statWrapper.element as HTMLElement;
    expect(statEl.dataset.aigenId).toBe('ep_stat_1');
    expect(statEl.classList.contains('custom-ep-stat')).toBe(true);
    expect(statEl.getAttribute('prefix')).toBeNull();
    expect(statEl.getAttribute('componentschema')).toBeNull();
    expect(statEl.getAttribute('bindmodel')).toBeNull();
    expect(statEl.getAttribute('title')).toBe('$ 1,234');
    statWrapper.unmount();

    for (const UploadComp of [EpUploadFile, EpUploadImage]) {
      const upWrapper = mount(UploadComp, {
        attrs: {
          action: '/api/upload',
          bindModel: 'modelValue',
          class: 'custom-ep-upload',
          componentSchema: { id: 'ep_up_1', type: 'upload-file' },
          'data-aigen-id': 'ep_up_1',
          headers: { Authorization: 'Bearer token' },
          isProperty: false,
          ruleField: [],
          showHiddenItems: false,
        },
      });
      const rootEl = upWrapper.element as HTMLElement;
      expect(rootEl.dataset.aigenId).toBe('ep_up_1');
      expect(rootEl.classList.contains('custom-ep-upload')).toBe(true);
      expect(rootEl.getAttribute('action')).toBeNull();
      expect(rootEl.getAttribute('headers')).toBeNull();
      expect(rootEl.getAttribute('componentschema')).toBeNull();
      expect(rootEl.getAttribute('bindmodel')).toBeNull();
      upWrapper.unmount();
    }

    // 抽样挂载 EP date-picker / time-picker / card / input，禁止内部包装属性泄漏
    for (const { comp, label, props: compProps } of [
      { comp: EpDatePicker, label: 'date-picker' },
      { comp: EpTimePicker, label: 'time-picker' },
      {
        comp: EpCard,
        label: 'card',
        props: {
          componentSchema: {
            id: 'ep_card_1',
            label: 'EP卡片',
            props: {},
            type: 'card',
          },
        },
      },
      {
        comp: EpInput,
        label: 'input',
        props: {
          componentSchema: { id: 'ep_inp_1', props: {}, type: 'input' },
        },
      },
    ]) {
      const w = mount(comp, {
        attrs: {
          'bind-model': 'modelValue',
          bindModel: 'modelValue',
          class: 'ep-sample-cls',
          componentSchema: { id: 'ep_leak', type: 'sample' },
          'data-aigen-id': 'ep_sample_id',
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
      expect(w.find('.ep-sample-cls').exists(), `${label}: ${html}`).toBe(true);
      w.unmount();
    }

    // EP tabs 中 attrs 的派生/规范化属性不得被原始 schema.props 覆盖
    const tabsWrapper = mount(EpTabs, {
      attrs: {
        bindModel: 'modelValue',
        type: 'border-card',
      },
      props: {
        componentSchema: {
          id: 'ep_tabs_1',
          props: { type: 'card' },
          type: 'tabs',
        },
      },
    });
    expect(tabsWrapper.element.classList.contains('el-tabs--border-card')).toBe(
      true,
    );
    expect(
      (tabsWrapper.element as HTMLElement).getAttribute('bindmodel'),
    ).toBeNull();
    tabsWrapper.unmount();
  });
});
