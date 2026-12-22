import { flushPromises, mount } from '@vue/test-utils';
import { h, nextTick, reactive } from 'vue';

import { ElDatePicker, ElInput, ElTimePicker } from 'element-plus';
import { describe, expect, it, vi } from 'vitest';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import { PAGE_MANAGER_KEY } from '@aigen-designer/hooks';

import EpDatePicker from '../date-picker/date-picker.vue';
import EpForm from '../form/form.vue';
import EpFormItem from '../formItem/formItem.vue';
import EpTimePicker from '../time-picker/time-picker.vue';

describe('elementPlus UI wrapper contracts', () => {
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
});
