import type { ComponentSchema } from '@aigen-designer/types';

import type { VueWrapper } from '@vue/test-utils';

import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AiNodeActionButton from './AiNodeActionButton.vue';

const addNodeToComposer = vi.fn(() => true);
const openDrawer = vi.fn();

vi.mock('../runtime', () => ({
  getAiRuntime: () => ({
    addNodeToComposer,
    openDrawer,
  }),
}));

const sampleNode: ComponentSchema = {
  id: 'btn_submit',
  label: '提交按钮',
  type: 'button',
};

const otherNode: ComponentSchema = {
  id: 'input_name',
  label: '姓名输入框',
  type: 'input',
};

describe('aiNodeActionButton', () => {
  let wrapper: null | VueWrapper = null;

  beforeEach(() => {
    addNodeToComposer.mockClear();
    openDrawer.mockClear();
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = '';
  });

  function mountButton(node: ComponentSchema | null = sampleNode) {
    const mounted = mount(AiNodeActionButton, {
      attachTo: document.body,
      props: { node },
    });
    wrapper = mounted;
    return mounted;
  }

  function getPopover(): HTMLElement | null {
    return document.body.querySelector<HTMLElement>(
      '.aigen-node-action-popover',
    );
  }

  function requirePopover(): HTMLElement {
    const popover = getPopover();
    if (!popover) {
      throw new Error('Expected popover to be mounted');
    }
    return popover;
  }

  function requireMenuItem(index: number): HTMLButtonElement {
    const items =
      requirePopover().querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    const item = items[index];
    if (!item) {
      throw new Error(`Expected menu item at index ${index}`);
    }
    return item;
  }

  function requireTextarea(): HTMLTextAreaElement {
    const textarea =
      requirePopover().querySelector<HTMLTextAreaElement>('textarea');
    if (!textarea) {
      throw new Error('Expected note textarea to be rendered');
    }
    return textarea;
  }

  it('hides the trigger button for root or missing node', () => {
    const mounted = mountButton({ id: 'root', label: '页面', type: 'page' });
    expect(mounted.find('button.aigen-ai-node-btn').exists()).toBe(false);
    expect(getPopover()).toBeNull();
  });

  it('opens the 2-item popover menu without calling openDrawer or addNodeToComposer', async () => {
    const mounted = mountButton();
    const trigger = mounted.find('button.aigen-ai-node-btn');

    expect(trigger.attributes('aria-label')).toBe('AI 引用 / 批注');
    expect(trigger.attributes('aria-haspopup')).toBe('menu');
    expect(trigger.attributes('aria-expanded')).toBe('false');

    await trigger.trigger('click');
    await nextTick();

    const popover = requirePopover();
    expect(popover.getAttribute('role')).toBe('menu');
    expect(popover.classList.contains('aigen-ai-scope')).toBe(true);
    const header = popover.querySelector('.aigen-node-action-popover__head');
    expect(header?.getAttribute('title')).toBe('button · #btn_submit');
    expect(header?.textContent).toContain('提交按钮');
    expect(header?.textContent).toContain('button');

    const items = popover.querySelectorAll('[role="menuitem"]');
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent?.trim()).toBe('添加到 AI 对话');
    expect(items[1]?.textContent?.trim()).toBe('添加修改说明');
    expect(items[0]?.querySelector('.icon--aigen--add-rounded')).not.toBeNull();
    expect(
      items[1]?.querySelector('.icon--aigen--border-color-outline-rounded'),
    ).not.toBeNull();
    expect(
      items[1]?.querySelector('.icon--aigen--arrow-forward-ios-rounded'),
    ).not.toBeNull();
    expect(trigger.attributes('aria-expanded')).toBe('true');

    expect(openDrawer).not.toHaveBeenCalled();
    expect(addNodeToComposer).not.toHaveBeenCalled();
  });

  it('calls addNodeToComposer(node) without note and closes when choosing 「添加到 AI 对话」', async () => {
    const mounted = mountButton();
    await mounted.find('button.aigen-ai-node-btn').trigger('click');
    await nextTick();

    requireMenuItem(0).click();
    await nextTick();

    expect(addNodeToComposer).toHaveBeenCalledTimes(1);
    expect(addNodeToComposer).toHaveBeenCalledWith(sampleNode);
    expect(getPopover()).toBeNull();
    expect(
      mounted.find('button.aigen-ai-node-btn').attributes('aria-expanded'),
    ).toBe('false');
  });

  it('switches to note view without adding node, disables save while empty, and saves via button and Ctrl+Enter', async () => {
    const mounted = mountButton();
    const trigger = mounted.find('button.aigen-ai-node-btn');

    await trigger.trigger('click');
    await nextTick();

    requireMenuItem(1).click();
    await nextTick();

    expect(openDrawer).not.toHaveBeenCalled();
    expect(addNodeToComposer).not.toHaveBeenCalled();

    const popover = requirePopover();
    expect(popover.getAttribute('role')).toBe('dialog');
    expect(
      popover
        .querySelector('.aigen-node-action-popover__note-title')
        ?.textContent?.trim(),
    ).toBe('修改说明');
    expect(
      popover
        .querySelector('.aigen-node-action-popover__tag')
        ?.textContent?.trim(),
    ).toBe('提交按钮');
    expect(
      popover.querySelector('.icon--aigen--arrow-back-ios-rounded'),
    ).not.toBeNull();
    expect(popover.querySelector('.icon--aigen--close')).not.toBeNull();
    const textarea = requireTextarea();
    expect(textarea.classList.contains('ai-no-ring')).toBe(true);
    expect(document.activeElement).toBe(textarea);

    const saveBtn = Array.from(
      popover.querySelectorAll<HTMLButtonElement>('button'),
    ).find((btn) => btn.textContent?.trim() === '保存');
    expect(saveBtn?.disabled).toBe(true);

    // 仅空白字符仍禁止保存
    textarea.value = '   ';
    textarea.dispatchEvent(new Event('input'));
    await nextTick();
    expect(saveBtn?.disabled).toBe(true);

    // 点击保存按钮
    textarea.value = '  把背景改成浅蓝色  ';
    textarea.dispatchEvent(new Event('input'));
    await nextTick();
    expect(saveBtn?.disabled).toBe(false);
    saveBtn?.click();
    await nextTick();

    expect(addNodeToComposer).toHaveBeenCalledTimes(1);
    expect(addNodeToComposer).toHaveBeenCalledWith(sampleNode, {
      note: '把背景改成浅蓝色',
    });
    expect(getPopover()).toBeNull();

    // 再次打开并用 Ctrl+Enter 保存（IME 组合态应忽略）
    await trigger.trigger('click');
    await nextTick();
    requireMenuItem(1).click();
    await nextTick();

    const secondTextarea = requireTextarea();
    secondTextarea.value = '文案改为立即提交';
    secondTextarea.dispatchEvent(new Event('input'));
    await nextTick();

    secondTextarea.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        isComposing: true,
        key: 'Enter',
      }),
    );
    await nextTick();
    expect(addNodeToComposer).toHaveBeenCalledTimes(1);

    secondTextarea.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        key: 'Enter',
      }),
    );
    await nextTick();

    expect(addNodeToComposer).toHaveBeenCalledTimes(2);
    expect(addNodeToComposer).toHaveBeenLastCalledWith(sampleNode, {
      note: '文案改为立即提交',
    });
    expect(getPopover()).toBeNull();
  });

  it('closes popover and resets draft on Escape, outside pointerdown, and node.id change', async () => {
    const mounted = mountButton();
    const trigger = mounted.find('button.aigen-ai-node-btn');

    const enterNoteWithDraft = async (text: string) => {
      await trigger.trigger('click');
      await nextTick();
      requireMenuItem(1).click();
      await nextTick();
      const textarea = requireTextarea();
      textarea.value = text;
      textarea.dispatchEvent(new Event('input'));
      await nextTick();
    };

    const verifyDraftClearedOnReopen = async () => {
      await trigger.trigger('click');
      await nextTick();
      requireMenuItem(1).click();
      await nextTick();
      expect(requireTextarea().value).toBe('');
      await trigger.trigger('click');
      await nextTick();
    };

    // 1. Escape closes and stops propagation
    await enterNoteWithDraft('未保存草稿 1');
    const escEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Escape',
    });
    const stopPropagationSpy = vi.spyOn(escEvent, 'stopPropagation');
    window.dispatchEvent(escEvent);
    await nextTick();

    expect(escEvent.defaultPrevented).toBe(true);
    expect(stopPropagationSpy).toHaveBeenCalledTimes(1);
    expect(getPopover()).toBeNull();
    await verifyDraftClearedOnReopen();

    // 2. Inside pointerdown does not close; outside pointerdown closes and clears draft
    await enterNoteWithDraft('未保存草稿 2');
    requirePopover().dispatchEvent(
      new Event('pointerdown', { bubbles: true, cancelable: true }),
    );
    await nextTick();
    expect(getPopover()).not.toBeNull();

    document.body.dispatchEvent(
      new Event('pointerdown', { bubbles: true, cancelable: true }),
    );
    await nextTick();
    expect(getPopover()).toBeNull();
    await verifyDraftClearedOnReopen();

    // 3. node.id change closes and clears draft
    await enterNoteWithDraft('未保存草稿 3');
    await mounted.setProps({ node: otherNode });
    await nextTick();
    expect(getPopover()).toBeNull();
    await verifyDraftClearedOnReopen();
  });
});
