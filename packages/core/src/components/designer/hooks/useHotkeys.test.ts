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
  document.body.innerHTML = '';
});

function mountHotkeys() {
  const handleDelete = vi.fn();
  const emit = vi.fn();
  const pageSchema = reactive({ schemas: [] as any[] });
  const state = reactive({
    hoverNode: null,
    selectedNode: { id: 'node-1' },
  });

  const Host = defineComponent({
    setup() {
      const { setTarget } = useHotkeys({
        emit: emit as any,
        handleDelete: () => {
          handleDelete();
          return undefined;
        },
        pageSchema: pageSchema as any,
        revoke: {} as any,
        setSelectedNode: vi.fn(),
        state: state as any,
      });
      setTarget(document);
      return () => null;
    },
  });

  wrapper = mount(Host);
  return { emit, handleDelete };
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
});
