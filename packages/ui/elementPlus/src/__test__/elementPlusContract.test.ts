/// <reference types="vite/client" />

import type { ComponentConfigModel } from '@aigen-designer/types';

import { flushPromises, mount } from '@vue/test-utils';
import { h, nextTick, reactive } from 'vue';

import { ElDatePicker, ElInput, ElTimePicker } from 'element-plus';
import { describe, expect, it, vi } from 'vitest';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import { createPluginManager } from '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import { PAGE_MANAGER_KEY } from '@aigen-designer/hooks';

import EpDatePickerConfig from '../date-picker';
import EpDatePicker from '../date-picker/date-picker.vue';
import EpForm from '../form/form.vue';
import EpFormItem from '../formItem/formItem.vue';
import { setupElementPlus } from '../index';
import EpTimePicker from '../time-picker/time-picker.vue';
import EpUploadFileConfig from '../upload-file';
import EpUploadImageConfig from '../upload-image';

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
});
