import type { Revoke } from '@aigen-designer/manager';
import type { DesignerState, PageSchema } from '@aigen-designer/types';

import {
  getCurrentInstance,
  getCurrentScope,
  onScopeDispose,
  onUnmounted,
} from 'vue';

import { useClipboard } from '@aigen-designer/hooks';
import { deepClone, findSchemaById } from '@aigen-designer/utils';

interface DesignerHotkeysDeps {
  emit: (
    event: 'imported' | 'ready' | 'reset' | 'save' | 'toggleDeviceMode',
    ...args: any[]
  ) => void;
  handleDelete: () => false | undefined;
  pageSchema: PageSchema;
  revoke: Revoke;
  setSelectedNode: (node: any) => void;
  state: DesignerState;
}

export function useHotkeys(deps: DesignerHotkeysDeps) {
  let target: Document | HTMLElement = document;
  const { emit, handleDelete, pageSchema, revoke, setSelectedNode, state } =
    deps;

  // 使用封装的clipboard hook
  const { copy, cut, duplicate, paste } = useClipboard(
    pageSchema,
    setSelectedNode,
    (message) => revoke.push(message),
    () => {
      // 剪切后悬停节点可能已被移除，立即清理避免悬停虚线框残留
      if (
        state.hoverNode?.id &&
        !findSchemaById(pageSchema.schemas, state.hoverNode.id)
      ) {
        state.hoverNode = null;
      }
    },
  );

  // 判断指定元素是否属于可编辑区域（输入框 / contentEditable / Monaco 编辑器）
  const isEditableElement = (element: Element | null): boolean => {
    if (!element) return false;
    if (
      element.tagName === 'INPUT' ||
      element.tagName === 'TEXTAREA' ||
      (element instanceof HTMLElement && element.isContentEditable)
    ) {
      return true;
    }
    return Boolean(element.closest('.monaco-editor'));
  };

  // 判断当前焦点/事件目标是否在可编辑元素中
  const isInInput = (event?: KeyboardEvent) => {
    const eventTarget = event?.target instanceof Element ? event.target : null;
    return (
      isEditableElement(document.activeElement) ||
      isEditableElement(eventTarget)
    );
  };

  // 获取当前有效文本选区所在的元素；没有文本选区时返回 null
  const getTextSelectionElement = (): Element | null => {
    if (
      typeof window === 'undefined' ||
      typeof window.getSelection !== 'function'
    ) {
      return null;
    }
    const selection = window.getSelection();
    if (
      !selection ||
      selection.isCollapsed === true ||
      selection.rangeCount === 0
    ) {
      return null;
    }
    if (!selection.toString()) {
      return null;
    }
    let node: Node | null = null;
    if (
      typeof selection.getRangeAt === 'function' &&
      typeof selection.rangeCount === 'number' &&
      selection.rangeCount > 0
    ) {
      node = selection.getRangeAt(0)?.commonAncestorContainer ?? null;
    }
    node ??= selection.anchorNode ?? selection.focusNode ?? null;
    if (!node) {
      return null;
    }
    return node.nodeType === 1 ? (node as Element) : node.parentElement;
  };

  // 判断焦点、事件目标或文本选区是否位于 AI 助手面板内（面板内保留原生文本操作）
  const isInAiAssistant = (
    event: KeyboardEvent,
    selectionElement: Element | null,
  ): boolean => {
    const eventTarget = event.target instanceof Element ? event.target : null;
    const activeElement =
      typeof document === 'undefined' ? null : document.activeElement;
    return [activeElement, eventTarget, selectionElement].some((element) =>
      Boolean(element?.closest('.aigen-ai-scope')),
    );
  };

  const handleKeydown = (e: KeyboardEvent) => {
    // 长按按键会持续触发 keydown（e.repeat=true），直接忽略，避免 Delete 连删等副作用
    if (e.repeat) {
      return;
    }

    // 忽略输入框和可编辑元素
    if (isInInput(e)) {
      return;
    }

    // 模态确认框打开时屏蔽画布快捷键，避免 Delete / Ctrl+S 等穿透到背景画布
    if (
      typeof document !== 'undefined' &&
      document.querySelector(
        '[role="alertdialog"][aria-modal="true"], [role="dialog"][aria-modal="true"]',
      )
    ) {
      return;
    }

    const key = e.key.toLowerCase();
    const hasModifier = e.ctrlKey || e.metaKey;
    const selectionElement = getTextSelectionElement();

    // AI 助手面板内交互时，设计器画布快捷键应让位给面板内的原生文本操作
    // （复制 / 剪切 / 粘贴 / 删除等），仅保留 Ctrl/Cmd+S 保存页面
    if (isInAiAssistant(e, selectionElement)) {
      if (hasModifier && key === 's') {
        e.preventDefault();
        emit('save', deepClone(pageSchema));
      }
      return;
    }

    // 任意可划选区域存在有效文本选区时，Ctrl/Cmd+C/X/V 与 Delete/Backspace
    // 交由浏览器原生处理，避免拦截原生复制并误操作画布选中组件
    if (selectionElement) {
      const isNativeClipboardShortcut =
        hasModifier && ['c', 'v', 'x'].includes(key);
      const isNativeDeleteKey = key === 'delete' || key === 'backspace';
      if (isNativeClipboardShortcut || isNativeDeleteKey) {
        return;
      }
    }

    if ((key === 'delete' || key === 'backspace') && state.selectedNode) {
      e.preventDefault();
      handleDelete();
      return;
    }

    // 阻止Ctrl+S的默认行为(保存)
    if (!hasModifier) {
      return;
    }

    // 阻止默认行为(添加书签)
    if (['c', 'd', 's', 'v', 'x', 'y', 'z'].includes(key)) {
      e.preventDefault();
    }

    switch (key) {
      case 'c': {
        // 复制 (Ctrl+C 或 Cmd+C)
        if (state.selectedNode) {
          copy(state.selectedNode);
        }
        break;
      }

      case 'd': {
        // 复制并粘贴 (Ctrl+D 或 Cmd+D)
        if (state.selectedNode) {
          duplicate(state.selectedNode?.id);
        }
        break;
      }

      case 's': {
        // 保存 (Ctrl+S 或 Cmd+S) —— 与按钮路径保持一致，传深拷贝数据
        emit('save', deepClone(pageSchema));
        break;
      }

      case 'v': {
        // 粘贴 (Ctrl+V 或 Cmd+V)
        paste(state.selectedNode?.id);
        break;
      }

      case 'x': {
        // 剪切 (Ctrl+X 或 Cmd+X)
        if (state.selectedNode) {
          cut(state.selectedNode);
        }
        break;
      }

      case 'y': {
        // Ctrl+Y 重做
        revoke.redo();
        break;
      }

      case 'z': {
        // 撤销/重做 (Ctrl+Z/Cmd+Z 或 Ctrl+Shift+Z/Cmd+Shift+Z)
        if (e.shiftKey) {
          revoke.redo(); // 重做
        } else {
          revoke.undo(); // 撤销
        }
        break;
      }
    }
  };

  // 清理函数
  const cleanup = () => {
    target.removeEventListener('keydown', handleKeydown as EventListener, {
      capture: true,
    });
  };

  // 添加事件监听
  const setTarget = (newTarget: Document | HTMLElement) => {
    cleanup();
    target = newTarget;
    target.addEventListener('keydown', handleKeydown as EventListener, {
      capture: true,
    });
  };

  if (getCurrentInstance()) {
    onUnmounted(cleanup);
  } else if (getCurrentScope()) {
    onScopeDispose(cleanup);
  }

  return {
    cleanup,
    setTarget,
  };
}
