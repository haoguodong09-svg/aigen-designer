import { mount } from '@vue/test-utils';

import { DatePicker } from 'ant-design-vue';
import { describe, expect, it, vi } from 'vitest';

import AigenDatePicker from './date-picker';

describe('aigenDatePicker', () => {
  it('normalizes type="datetime" to picker="date" with showTime=true', () => {
    const wrapper = mount(AigenDatePicker, {
      props: {
        format: 'YYYY-MM-DD HH:mm',
        type: 'datetime',
        valueFormat: 'YYYY-MM-DD HH:mm',
      },
    });

    const picker = wrapper.findComponent(DatePicker);
    expect(picker.exists()).toBe(true);
    expect(picker.props('picker')).toBe('date');
    expect(picker.props('showTime')).toBe(true);
  });

  it('normalizes type="datetimerange" to RangePicker with picker="date", array placeholder, and showTime=true', () => {
    const wrapper = mount(AigenDatePicker, {
      props: {
        type: 'datetimerange',
      },
    });

    const picker = wrapper.findComponent(DatePicker.RangePicker);
    expect(picker.exists()).toBe(true);
    expect(picker.props('picker')).toBe('date');
    expect(picker.props('showTime')).toBe(true);
    expect(picker.props('placeholder')).toEqual(['请选择', '请选择']);
  });

  it('keeps explicit showTime and standard picker types intact', () => {
    const wrapper = mount(AigenDatePicker, {
      props: {
        showTime: true,
        type: 'date',
      },
    });

    const picker = wrapper.findComponent(DatePicker);
    expect(picker.props('picker')).toBe('date');
    expect(picker.props('showTime')).toBe(true);

    const monthWrapper = mount(AigenDatePicker, {
      props: {
        type: 'month',
      },
    });
    expect(monthWrapper.findComponent(DatePicker).props('picker')).toBe(
      'month',
    );
    expect(monthWrapper.findComponent(DatePicker).props('showTime')).toBe(
      false,
    );
  });

  it('emits onChange only once without forwarding attrs.onChange to inner DatePicker', async () => {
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
    await wrapper.vm.$nextTick();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('2026-12-22 09:00:00');
  });
});
