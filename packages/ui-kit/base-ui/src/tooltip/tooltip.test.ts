import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';

import { afterEach, describe, expect, it, vi } from 'vitest';

import AigenTooltip from './tooltip.vue';

describe('AigenTooltip hover 移入气泡交互', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('interactive=true 时鼠标从触发器移入气泡本体保持显示，移出气泡后再关闭', async () => {
    vi.useFakeTimers();

    const wrapper = mount(AigenTooltip, {
      attachTo: document.body,
      props: {
        content: '行为摘要提示',
        interactive: true,
        mouseEnterDelay: 100,
        mouseLeaveDelay: 100,
        placement: 'top',
      },
      slots: {
        default: '<button class="trigger-btn">1</button>',
      },
    });

    const trigger = wrapper.find('.aigen-tooltip-trigger');
    await trigger.trigger('mouseenter');
    vi.advanceTimersByTime(100);
    await nextTick();

    const tooltipEl = document.body.querySelector('.aigen-tooltip');
    expect(tooltipEl).not.toBeNull();
    expect(tooltipEl?.classList.contains('aigen-tooltip--interactive')).toBe(
      true,
    );

    // 离开触发器后在延迟内移入气泡本体 -> 取消关闭，保持显示
    await trigger.trigger('mouseleave');
    vi.advanceTimersByTime(50);
    tooltipEl?.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(500);
    await nextTick();

    expect(document.body.querySelector('.aigen-tooltip')).not.toBeNull();

    // 移出气泡本体并越过延迟 -> 正常关闭
    tooltipEl?.dispatchEvent(new MouseEvent('mouseleave'));
    vi.advanceTimersByTime(250);
    await nextTick();

    expect(document.body.querySelector('.aigen-tooltip')).toBeNull();

    wrapper.unmount();
  });

  it('默认 interactive=false 时不挂载交互类且气泡本体不阻断关闭计时', async () => {
    vi.useFakeTimers();

    const wrapper = mount(AigenTooltip, {
      attachTo: document.body,
      props: {
        content: '普通工具栏提示',
        mouseEnterDelay: 0,
        mouseLeaveDelay: 100,
      },
      slots: {
        default: '<button class="plain-btn">btn</button>',
      },
    });

    const trigger = wrapper.find('.aigen-tooltip-trigger');
    await trigger.trigger('mouseenter');
    await nextTick();

    const tooltipEl = document.body.querySelector('.aigen-tooltip');
    expect(tooltipEl).not.toBeNull();
    expect(tooltipEl?.classList.contains('aigen-tooltip--interactive')).toBe(
      false,
    );

    await trigger.trigger('mouseleave');
    vi.advanceTimersByTime(50);
    tooltipEl?.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(250);
    await nextTick();

    expect(document.body.querySelector('.aigen-tooltip')).toBeNull();
    wrapper.unmount();
  });

  it('离开触发器后在隐藏计时期间重新移回触发器时取消关闭', async () => {
    vi.useFakeTimers();

    const wrapper = mount(AigenTooltip, {
      attachTo: document.body,
      props: {
        content: '提示内容',
        mouseEnterDelay: 0,
        mouseLeaveDelay: 100,
      },
      slots: {
        default: '<span class="trigger-span">badge</span>',
      },
    });

    const trigger = wrapper.find('.aigen-tooltip-trigger');
    await trigger.trigger('mouseenter');
    await nextTick();
    expect(document.body.querySelector('.aigen-tooltip')).not.toBeNull();

    await trigger.trigger('mouseleave');
    vi.advanceTimersByTime(50);
    await trigger.trigger('mouseenter');
    vi.advanceTimersByTime(500);
    await nextTick();

    expect(document.body.querySelector('.aigen-tooltip')).not.toBeNull();

    wrapper.unmount();
  });
});
