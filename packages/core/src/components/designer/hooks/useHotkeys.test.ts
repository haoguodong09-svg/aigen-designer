import { mount } from '@vue/test-utils';
import { defineComponent, reactive } from 'vue';

import { afterEach, describe, expect, it, vi } from 'vitest';

// 先初始化 manager 单例，避免通过 hooks barrel 触发循环依赖
import '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import { useHotkeys } from './useHotkeys';

let wrapper: null | ReturnType<typeof mount> = null;

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  window.getSelection()?.removeAllRanges();
  document.body.innerHTML = '';
});

function selectElementText(element: Element) {
  const selection = window.getSelection();
  if (!selection) throw new Error('window.getSelection unavailable');
  const range = document.createRange();
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
}

function dispatchKeydown(
  target: EventTarget,
  init: KeyboardEventInit,
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

function mountHotkeys(
  options: {
    schemas?: any[];
    target?: Document | HTMLElement;
  } = {},
) {
  const handleDelete = vi.fn();
  const emit = vi.fn();
  const pageSchema = reactive({
    schemas: options.schemas ?? ([] as any[]),
  });
  const state = reactive<{ hoverNode: any; selectedNode: any }>({
    hoverNode: null,
    selectedNode: options.schemas?.[0] ?? { id: 'node-1' },
  });
  const setSelectedNode = vi.fn((node?: any) => {
    state.selectedNode = node ?? null;
  });
  const target = options.target ?? document;

  const Host = defineComponent({
    setup() {
      const { setTarget } = useHotkeys({
        emit: emit as any,
        handleDelete: () => {
          handleDelete();
          return undefined;
        },
        pageSchema: pageSchema as any,
        revoke: { push: vi.fn(), redo: vi.fn(), undo: vi.fn() } as any,
        setSelectedNode,
        state: state as any,
      });
      setTarget(target);
      return () => null;
    },
  });

  wrapper = mount(Host);
  return { emit, handleDelete, pageSchema, setSelectedNode, state };
}

describe('设计器全局快捷键', () => {
  it('模态确认框打开时屏蔽 Delete / Ctrl+S 等画布快捷键', () => {
    const { emit, handleDelete } = mountHotkeys();

    document.body.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Delete',
      }),
    );
    expect(handleDelete).toHaveBeenCalledTimes(1);

    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('role', 'alertdialog');
    document.body.append(dialog);

    dialog.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Delete',
      }),
    );
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        key: 's',
      }),
    );
    expect(handleDelete).toHaveBeenCalledTimes(1);
    expect(emit).not.toHaveBeenCalledWith('save', expect.anything());

    dialog.remove();
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Delete',
      }),
    );
    expect(handleDelete).toHaveBeenCalledTimes(2);
  });

  it('AI 助手面板内选中文本后 Ctrl+C / Cmd+C 不拦截浏览器原生复制', () => {
    mountHotkeys();

    const panel = document.createElement('div');
    panel.className = 'aigen-ai-scope';
    const message = document.createElement('p');
    message.textContent = 'AI 消息正文内容';
    panel.append(message);
    document.body.append(panel);
    selectElementText(message);
    expect(window.getSelection()?.toString()).toBe('AI 消息正文内容');

    const ctrlC = dispatchKeydown(message, { ctrlKey: true, key: 'c' });
    expect(ctrlC.defaultPrevented).toBe(false);

    const cmdC = dispatchKeydown(document.body, { key: 'c', metaKey: true });
    expect(cmdC.defaultPrevented).toBe(false);
  });

  it('AI 助手面板内选中文本时 Delete/Backspace 不删除画布选中组件', () => {
    const { handleDelete } = mountHotkeys();

    const panel = document.createElement('div');
    panel.className = 'aigen-ai-scope';
    const toolOutput = document.createElement('pre');
    toolOutput.textContent = '{"ok":true}';
    panel.append(toolOutput);
    document.body.append(panel);
    selectElementText(toolOutput);

    const deleteEvent = dispatchKeydown(toolOutput, { key: 'Delete' });
    expect(deleteEvent.defaultPrevented).toBe(false);
    expect(handleDelete).not.toHaveBeenCalled();
  });

  it('AI 助手面板内 Ctrl/Cmd+S 仍可保存页面且不触发浏览器默认保存', () => {
    const { emit } = mountHotkeys();

    const panel = document.createElement('div');
    panel.className = 'aigen-ai-scope';
    document.body.append(panel);

    const saveEvent = dispatchKeydown(panel, { ctrlKey: true, key: 's' });
    expect(saveEvent.defaultPrevented).toBe(true);
    expect(emit).toHaveBeenCalledWith('save', expect.anything());
  });

  it('非 AI 面板的普通可划选文本选区同样保留原生 Ctrl+C 复制', () => {
    mountHotkeys();

    const sidebar = document.createElement('div');
    const text = document.createElement('span');
    text.textContent = '右侧属性说明';
    sidebar.append(text);
    document.body.append(sidebar);
    selectElementText(text);

    const copyEvent = dispatchKeydown(text, { ctrlKey: true, key: 'c' });
    expect(copyEvent.defaultPrevented).toBe(false);
  });

  it('画布无文本选区时 Ctrl+C 仍复制选中组件并阻止浏览器默认行为', () => {
    mountHotkeys();

    const copyEvent = dispatchKeydown(document.body, {
      ctrlKey: true,
      key: 'c',
    });
    expect(copyEvent.defaultPrevented).toBe(true);
  });

  it('designerRef 作为 target 且选区在 AI 面板内时 Ctrl+C 不阻止默认且不会复制画布组件', () => {
    const designerEl = document.createElement('div');
    designerEl.setAttribute('tabindex', '0');
    const panel = document.createElement('div');
    panel.className = 'aigen-ai-scope';
    const message = document.createElement('p');
    message.textContent = 'AI 消息正文内容';
    panel.append(message);
    designerEl.append(panel);
    document.body.append(designerEl);

    const { pageSchema } = mountHotkeys({
      schemas: [{ id: 'node-1', props: {}, type: 'button' }],
      target: designerEl,
    });
    designerEl.focus();
    selectElementText(message);
    expect(window.getSelection()?.toString()).toBe('AI 消息正文内容');

    const copyEvent = dispatchKeydown(designerEl, {
      ctrlKey: true,
      key: 'c',
    });
    expect(copyEvent.defaultPrevented).toBe(false);

    // 清除选区后在画布触发 Ctrl+V，若前面误复制了组件则会新增节点
    window.getSelection()?.removeAllRanges();
    const pasteEvent = dispatchKeydown(designerEl, {
      ctrlKey: true,
      key: 'v',
    });
    expect(pasteEvent.defaultPrevented).toBe(true);
    expect(pageSchema.schemas).toHaveLength(1);
    expect(pageSchema.schemas.map((node: any) => node.id)).toEqual(['node-1']);
  });

  it('画布无文本选区时在有效 pageSchema.schemas 下 Ctrl+C + Ctrl+V 能复制并粘贴新组件', () => {
    const designerEl = document.createElement('div');
    designerEl.setAttribute('tabindex', '0');
    document.body.append(designerEl);

    const { pageSchema } = mountHotkeys({
      schemas: [{ id: 'node-1', props: {}, type: 'button' }],
      target: designerEl,
    });
    designerEl.focus();
    window.getSelection()?.removeAllRanges();

    const copyEvent = dispatchKeydown(designerEl, {
      ctrlKey: true,
      key: 'c',
    });
    expect(copyEvent.defaultPrevented).toBe(true);
    expect(pageSchema.schemas).toHaveLength(1);

    const pasteEvent = dispatchKeydown(designerEl, {
      ctrlKey: true,
      key: 'v',
    });
    expect(pasteEvent.defaultPrevented).toBe(true);
    expect(pageSchema.schemas).toHaveLength(2);
    expect(pageSchema.schemas[0].id).toBe('node-1');
    expect(pageSchema.schemas[1].id).not.toBe('node-1');
    expect(pageSchema.schemas[1].type).toBe('button');
  });
});
