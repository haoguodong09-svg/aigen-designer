<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { ActiveLayoutTransitionMap } from './overlayHelper';

import { computed, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue';

import { AigenBehaviorBadge, AigenIcon } from '@aigen-designer/base-ui';
import {
  useCanvasDrag,
  useCanvasModalContext,
  useDesignerContext,
  useLinkMode,
  usePageManager,
  useStore,
  useTimedQuery,
} from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';
import {
  findRelatedReactiveRules,
  findSchemaInfoById,
} from '@aigen-designer/utils';
import { useResizeObserver } from '@vueuse/core';

import {
  deleteLayoutTransition,
  escapeSelectorAttr,
  isIgnoredOverlayMutation,
  isLayoutTransitionProperty,
  pruneActiveLayoutTransitions,
  recordLayoutTransition,
} from './overlayHelper';

const pageManager = usePageManager();
const designer = useDesignerContext();
const AigenAiNodeAction = pluginManager.component.get('aigenAiNodeAction');
const linkMode = useLinkMode();
const canvasDrag = useCanvasDrag();
const canvasModal = useCanvasModalContext();
const selectorDomRevision = ref(0);
const designerProps = designer.props;
const pageSchema = designer.pageSchema;
const selectorRef = ref<HTMLDivElement | null>(null);
const hoverWidgetRef = ref<HTMLDivElement | null>(null);
const actionBoxRef = ref<HTMLDivElement | null>(null);

const showSelector = ref(false);
const selectorElementHidden = ref(false);
const flashParity = ref(false);
const hasSelectedOnce = ref(false);
let hasRetriedZeroActionBoxWidth = false;

const isSelectorVisible = computed(
  () =>
    showSelector.value &&
    !selectorElementHidden.value &&
    designer.state.selectedNode?.id !== 'root' &&
    !linkMode.isActive.value &&
    !pageManager.isInteractiveMode?.value,
);

const selectorPosition = ref<'bottom' | 'center' | 'top'>('top');
let lastActionStyle = {
  bottom: '',
  left: '',
  placement: '' as '' | 'bottom' | 'center' | 'top',
  radius: '',
  top: '',
};

const { canvasScale, disabledZoom } = useStore();

let aigenEditRange: HTMLDivElement | null = null;
const editRangeElRef = shallowRef<HTMLDivElement | null>(null);
const cachedEditRangeOffset = ref<null | {
  height: number;
  left: number;
  offsetWidth: number;
  scrollLeft: number;
  scrollTop: number;
  top: number;
  width: number;
}>(null);

function readEditRangeOffset() {
  if (!aigenEditRange) {
    return null;
  }
  const rect = aigenEditRange.getBoundingClientRect();
  return {
    height: rect.height,
    left: rect.left,
    offsetWidth: aigenEditRange.offsetWidth ?? 0,
    scrollLeft: aigenEditRange.scrollLeft ?? 0,
    scrollTop: aigenEditRange.scrollTop ?? 0,
    top: rect.top,
    width: rect.width,
  };
}

/**
 * 解析画布实时缩放比例（优先取容器渲染宽与布局宽比值，避免缩放过渡动画期间读到目标值导致偏移）
 */
function resolveCanvasScale(
  editRangeRect: { width: number },
  offsetWidth = aigenEditRange?.offsetWidth ?? 0,
): number {
  const fallback = (disabledZoom.value ? 1 : canvasScale.value) || 1;
  if (offsetWidth > 0 && editRangeRect.width > 0) {
    const liveScale = editRangeRect.width / offsetWidth;
    if (Number.isFinite(liveScale) && liveScale > 0) {
      return liveScale;
    }
  }
  return fallback;
}

function refreshEditRangeOffset() {
  const next = readEditRangeOffset();
  cachedEditRangeOffset.value = next;
  return next;
}

watch(
  () => canvasDrag.dragState.isDragging,
  (dragging) => {
    if (dragging) {
      refreshEditRangeOffset();
    } else {
      cachedEditRangeOffset.value = null;
    }
  },
  { flush: 'sync' },
);

// 记录选中元素挂载的拖拽监听，便于切换选中或卸载时移除，避免监听器堆积
let dragListenerParent: HTMLElement | null = null;
let onDragStartHandler: (() => void) | null = null;
let onDragEndHandler: (() => void) | null = null;
let scrollHandler: ((event: Event) => void) | null = null;
let transitionStartHandler: ((event: TransitionEvent) => void) | null = null;
let transitionEndHandler: ((event: TransitionEvent) => void) | null = null;
let transitionHostEl: HTMLElement | null = null;
let transitionTrackRafId: null | number = null;
const activeLayoutTransitions: ActiveLayoutTransitionMap = new Map();
let canvasMutationObserver: MutationObserver | null = null;
let ancestorResizeObserver: null | ResizeObserver = null;

function stopTransitionTracking() {
  activeLayoutTransitions.clear();
  if (
    transitionTrackRafId !== null &&
    typeof cancelAnimationFrame === 'function'
  ) {
    cancelAnimationFrame(transitionTrackRafId);
  }
  transitionTrackRafId = null;
}

/**
 * 移除上一次挂载的拖拽监听
 */
function clearDragListeners() {
  if (dragListenerParent && onDragStartHandler && onDragEndHandler) {
    dragListenerParent.removeEventListener('dragstart', onDragStartHandler);
    dragListenerParent.removeEventListener('dragend', onDragEndHandler);
  }
  dragListenerParent = null;
  onDragStartHandler = null;
  onDragEndHandler = null;
}

/**
 * 判断组件是否可移动和可拖拽删除
 */
const isRemovableAndDraggable = computed(() => {
  const schemas = designer.state.selectedNode;
  if (!schemas?.id) return false;
  if (
    designerProps.lockDefaultSchemaEdit &&
    pageManager.defaultComponentIds.value.includes(schemas?.id)
  ) {
    return false;
  }
  return true;
});

const selectedNodeLabel = computed(() => {
  const type = designer.state.selectedNode?.type;
  if (!type) return '';
  return pluginManager.component.getConfigByType(type)?.defaultSchema.label;
});

/**
 * 按节点 ID 查找组件实例（优先默认作用域，未命中时回退至具名表单等其他作用域）
 */
function findNodeInstance(id: string) {
  const direct = pageManager.findInstance(id);
  if (direct) return direct;
  const scopedMap = pageManager.componentInstances?.value?.[id];
  if (scopedMap) {
    const scopedInstance = Object.values(scopedMap).find(Boolean);
    if (scopedInstance) return scopedInstance;
  }
  return null;
}

function isRenderableElement(el: unknown): el is HTMLElement {
  if (!el || typeof (el as HTMLElement).getBoundingClientRect !== 'function') {
    return false;
  }
  if (
    aigenEditRange?.isConnected &&
    (el as HTMLElement).isConnected === false
  ) {
    return false;
  }
  return true;
}

/**
 * 获取组件DOM元素的通用函数
 */
const getComponentElement = (node: ComponentSchema) => {
  const id = node.id;

  if (node.props?.hidden) {
    return null;
  }
  const componentConfig =
    pluginManager.component.getConfigByType(node.type!) ?? null;
  const componentInstance = id ? findNodeInstance(id) : null;
  if (!id || !componentInstance) {
    return null;
  }

  // 对标 TinyEngine rootSelector：模态框收起时隐藏选框，展开时紧贴内部卡片本体
  const escapedId = escapeSelectorAttr(id);
  if (componentConfig?.editConstraints?.isModal) {
    if (canvasModal && !canvasModal.isModalOpen(id)) {
      return null;
    }
    const modalCard = aigenEditRange?.querySelector(
      `[data-aigen-id="${escapedId}"] [data-aigen-modal-card]`,
    ) as HTMLElement | null;
    if (modalCard) {
      return modalCard;
    }
  }

  if (componentConfig?.defaultSchema.input && node?.noFormItem !== true) {
    const formItemEl = findNodeInstance(`${id}_formItem`)?.vnode.el as
      | HTMLElement
      | undefined;
    if (isRenderableElement(formItemEl)) {
      return formItemEl;
    }
  }

  const dom = componentInstance?.vnode.el;
  if (isRenderableElement(dom)) {
    return dom;
  }
  if (isRenderableElement(dom?.nextElementSibling)) {
    return dom.nextElementSibling;
  }
  return (
    (aigenEditRange?.querySelector(
      `[data-aigen-id="${escapedId}"]`,
    ) as HTMLElement | null) ?? null
  );
};

/**
 * 获取选中组件DOM元素（独立 revision，避免干扰 hover 计算）
 */
const getSelectComponentElement = computed<HTMLElement | null>(() => {
  void selectorDomRevision.value;
  if (!designer.state.selectedNode) return null;
  return getComponentElement(designer.state.selectedNode);
});

/**
 * 获取悬停组件DOM元素
 */
const getHoverComponentElement = computed<HTMLElement | null>(() => {
  if (!designer.state.hoverNode) return null;
  if (designer.state.hoverNode.id === pageSchema.schemas[0].id) return null;
  return getComponentElement(designer.state.hoverNode);
});

const {
  cancelSchedule: cancelSelectorObserve,
  schedule: scheduleSelectorStyle,
} = createRafScheduler(() => setSeletorStyle(false));

const { startTimedQuery, stopTimedQuery } = useTimedQuery(() =>
  setSeletorStyle(false),
);

function observeSelectAncestors(el: HTMLElement | null) {
  ancestorResizeObserver?.disconnect();
  if (!el || !aigenEditRange || typeof ResizeObserver === 'undefined') {
    return;
  }
  if (
    typeof aigenEditRange.contains === 'function' &&
    !aigenEditRange.contains(el)
  ) {
    return;
  }
  if (!ancestorResizeObserver) {
    ancestorResizeObserver = new ResizeObserver(() => {
      if (showSelector.value && getSelectComponentElement.value) {
        scheduleSelectorStyle();
      }
    });
  }
  let current: HTMLElement | null = el.parentElement;
  while (current && current !== aigenEditRange) {
    ancestorResizeObserver.observe(current);
    current = current.parentElement;
  }
}

// 监听选中DOM元素变化：DOM 已就绪时当帧同步定位（post flush），不再多等下一轮 rAF 造成滞后
watch(
  () => getSelectComponentElement.value,
  (selectComponentElement) => {
    if (selectComponentElement) {
      showSelector.value = true;
      observeSelectAncestors(selectComponentElement);

      clearDragListeners();
      const parentNode = selectComponentElement.parentNode as HTMLElement;
      if (parentNode) {
        dragListenerParent = parentNode;
        onDragStartHandler = () => {
          startTimedQuery();
        };
        onDragEndHandler = () => {
          stopTimedQuery();
        };
        parentNode.addEventListener('dragstart', onDragStartHandler);
        parentNode.addEventListener('dragend', onDragEndHandler);
      }
      cancelSelectorObserve();
      setSeletorStyle(true);
    } else {
      showSelector.value = false;
      selectorElementHidden.value = false;
      hasRetriedZeroActionBoxWidth = false;
      cancelSelectorObserve();
      ancestorResizeObserver?.disconnect();
      clearDragListeners();
      stopTimedQuery();
    }
  },
  { flush: 'post' },
);

// v-show 由 false 切换为 true（冷启动首次选中、root 切回子节点、退出关联/演练模式、隐藏面板展开）
// 使用 nextTick 确保组件 render（v-show 移除 display:none）已真正写入 DOM 后再重新测量
watch(
  isSelectorVisible,
  (visible) => {
    if (visible) {
      nextTick(() => {
        cancelSelectorObserve();
        if (isSelectorVisible.value && getSelectComponentElement.value) {
          setSeletorStyle(false);
        }
      });
    } else {
      hasRetriedZeroActionBoxWidth = false;
    }
  },
  { flush: 'post' },
);

const { cancelSchedule: cancelHoverObserve, schedule: scheduleHoverStyle } =
  createRafScheduler(setHoverStyle);

// 监听悬停DOM元素变化
watch(
  () => getHoverComponentElement.value,
  (hoverComponentElement) => {
    if (hoverComponentElement) {
      if (
        designer.state.hoverNode?.id &&
        designer.state.hoverNode.id === designer.state.selectedNode?.id
      ) {
        return;
      }
      scheduleHoverStyle();
    } else {
      cancelHoverObserve();
      if (hoverWidgetRef.value) {
        hoverWidgetRef.value.style.width = '0px';
        hoverWidgetRef.value.style.height = '0px';
        hoverWidgetRef.value.style.transform = 'translate3d(0px, 0px, 0)';
      }
    }
  },
);

const ACTION_BAR_HEIGHT = 28;
const ACTION_BAR_OFFSET = 32;
const ACTION_BAR_CLEARANCE = 34;
const ACTION_BAR_TOP_HEADROOM = 40;

function isElementHiddenInLayout(el: HTMLElement, rect: DOMRect): boolean {
  if (rect.width > 0 || rect.height > 0) {
    return false;
  }
  return (
    typeof el.getClientRects === 'function' && el.getClientRects().length === 0
  );
}

function isScrollableAxis(
  overflow: string,
  scrollSize: number,
  clientSize: number,
): boolean {
  return (
    (overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay') &&
    scrollSize > clientSize
  );
}

function getStickyAxesBefore(
  el: HTMLElement,
  stopAt: HTMLElement,
): { x: boolean; y: boolean } {
  let x = false;
  let y = false;
  let cur: HTMLElement | null = el;
  while (cur && cur !== stopAt) {
    const cs = window.getComputedStyle(cur);
    if (cs.position === 'sticky') {
      if (cs.left !== 'auto' || cs.right !== 'auto') x = true;
      if (cs.top !== 'auto' || cs.bottom !== 'auto') y = true;
    }
    cur = cur.parentElement;
  }
  return { x, y };
}

/**
 * 选中节点时最小化滚动其内部的滚动容器（如表格 .ant-table-body/.ant-table-content、弹窗内容区）
 */
function scrollInnerContainersIfNeeded(
  element: HTMLElement,
  scale: number,
): boolean {
  if (
    !aigenEditRange ||
    typeof window === 'undefined' ||
    typeof window.getComputedStyle !== 'function'
  ) {
    return false;
  }
  if (
    typeof aigenEditRange.contains === 'function' &&
    !aigenEditRange.contains(element)
  ) {
    return false;
  }
  const safeScale = scale > 0 && Number.isFinite(scale) ? scale : 1;
  const sticky = getStickyAxesBefore(element, aigenEditRange);
  let scrolledAny = false;
  let ancestor: HTMLElement | null = element.parentElement;

  while (ancestor && ancestor !== aigenEditRange) {
    const style = window.getComputedStyle(ancestor);
    const canScrollY =
      !sticky.y &&
      isScrollableAxis(
        style.overflowY,
        ancestor.scrollHeight,
        ancestor.clientHeight,
      );
    const canScrollX =
      !sticky.x &&
      isScrollableAxis(
        style.overflowX,
        ancestor.scrollWidth,
        ancestor.clientWidth,
      );

    if (canScrollY || canScrollX) {
      const ancestorRect = ancestor.getBoundingClientRect();
      const elRect = element.getBoundingClientRect();
      if (canScrollY) {
        const visibleTop = ancestorRect.top + ancestor.clientTop * safeScale;
        const visibleBottom = visibleTop + ancestor.clientHeight * safeScale;
        const prevTop = ancestor.scrollTop;
        if (elRect.top < visibleTop) {
          ancestor.scrollTop = Math.max(
            0,
            prevTop + (elRect.top - visibleTop) / safeScale,
          );
        } else if (elRect.height >= visibleBottom - visibleTop) {
          if (elRect.top >= visibleBottom) {
            ancestor.scrollTop = Math.max(
              0,
              prevTop + (elRect.top - visibleTop) / safeScale,
            );
          }
        } else if (elRect.bottom > visibleBottom) {
          ancestor.scrollTop = Math.max(
            0,
            prevTop + (elRect.bottom - visibleBottom) / safeScale,
          );
        }
        if (ancestor.scrollTop !== prevTop) {
          scrolledAny = true;
        }
      }
      if (canScrollX) {
        const visibleLeft = ancestorRect.left + ancestor.clientLeft * safeScale;
        const visibleRight = visibleLeft + ancestor.clientWidth * safeScale;
        const prevLeft = ancestor.scrollLeft;
        if (elRect.left < visibleLeft) {
          ancestor.scrollLeft = Math.max(
            0,
            prevLeft + (elRect.left - visibleLeft) / safeScale,
          );
        } else if (elRect.width >= visibleRight - visibleLeft) {
          if (elRect.left >= visibleRight) {
            ancestor.scrollLeft = Math.max(
              0,
              prevLeft + (elRect.left - visibleLeft) / safeScale,
            );
          }
        } else if (elRect.right > visibleRight) {
          ancestor.scrollLeft = Math.max(
            0,
            prevLeft + (elRect.right - visibleRight) / safeScale,
          );
        }
        if (ancestor.scrollLeft !== prevLeft) {
          scrolledAny = true;
        }
      }
    }
    ancestor = ancestor.parentElement;
  }

  return scrolledAny;
}

/**
 * 测量并更新选中框坐标：严格先读后写，位置改用 translate3d 合成层定位避免触发布局动画
 */
function setSeletorStyle(autoScroll = false) {
  const element = getSelectComponentElement.value;
  if (!element || !aigenEditRange) return;

  // Phase 1: 批量读取所有几何信息
  const editRangeRect = aigenEditRange.getBoundingClientRect();
  const { left: offsetX, top: offsetY } = editRangeRect;

  let rect = element.getBoundingClientRect?.();
  if (!rect && element.nextElementSibling) {
    rect = element.nextElementSibling.getBoundingClientRect();
  }
  if (!rect) return;

  // 位于未激活 TabPane / 折叠面板等 display:none 区域时隐藏选框，避免落到负坐标或把画布滚回顶部
  if (isElementHiddenInLayout(element, rect)) {
    selectorElementHidden.value = true;
    hasRetriedZeroActionBoxWidth = false;
    return;
  }
  selectorElementHidden.value = false;

  const scale = resolveCanvasScale(editRangeRect);
  const actionBoxWidth = actionBoxRef.value?.offsetWidth ?? 0;

  if (autoScroll && scrollInnerContainersIfNeeded(element, scale)) {
    rect = element.getBoundingClientRect?.() ?? rect;
  }

  const scrollTop = aigenEditRange.scrollTop ?? 0;
  const scrollLeft = aigenEditRange.scrollLeft ?? 0;

  // 若目标元素不在可视区，先计算并写入滚动偏移，再统一写选框定位
  const initialSelectorTop = rect.top - offsetY + scrollTop * scale;
  const initialSelectorLeft = rect.left - offsetX + scrollLeft * scale;
  const didScrollEditRange = autoScroll
    ? scrollIntoViewIfNeeded(
        initialSelectorTop,
        initialSelectorLeft,
        editRangeRect,
        rect,
        scale,
      )
    : false;

  let finalTop = initialSelectorTop;
  let finalLeft = initialSelectorLeft;
  let finalWidth = rect.width;
  let finalHeight = rect.height;
  let finalScrollTop = scrollTop;
  let finalScrollLeft = scrollLeft;

  if (didScrollEditRange) {
    const nextRect = element.getBoundingClientRect?.() ?? rect;
    finalScrollTop = aigenEditRange.scrollTop ?? 0;
    finalScrollLeft = aigenEditRange.scrollLeft ?? 0;
    finalTop = nextRect.top - offsetY + finalScrollTop * scale;
    finalLeft = nextRect.left - offsetX + finalScrollLeft * scale;
    finalWidth = nextRect.width;
    finalHeight = nextRect.height;
  }

  const selectorWidth = finalWidth / scale;
  const selectorRefHeight = finalHeight / scale;
  const targetX = finalLeft / scale;
  const targetY = finalTop / scale;
  const viewportHeight =
    aigenEditRange.clientHeight > 0
      ? aigenEditRange.clientHeight
      : editRangeRect.height / scale;
  const viewportWidth =
    aigenEditRange.clientWidth > 0
      ? aigenEditRange.clientWidth
      : editRangeRect.width / scale;

  // Phase 2: 集中写入样式（绝不在写入后继续读几何属性）
  if (selectorRef.value) {
    const style = selectorRef.value.style;
    style.width = `${selectorWidth}px`;
    style.height = `${selectorRefHeight}px`;
    style.transform = `translate3d(${targetX}px, ${targetY}px, 0)`;
  }

  if (!actionBoxRef.value) {
    return;
  }

  // 按可视区相对坐标决定操作栏（「选择父节点」等按钮）停靠位置，避免滚动或靠近顶部/右边缘时被裁剪
  const viewportTop = targetY - finalScrollTop;
  const viewportBottom = viewportTop + selectorRefHeight;
  const hasRoomAbove = viewportTop >= ACTION_BAR_CLEARANCE;
  const hasRoomBelow =
    viewportHeight <= 0 ||
    viewportBottom + ACTION_BAR_CLEARANCE <= viewportHeight;

  let nextPlacement: 'bottom' | 'center' | 'top' = 'top';
  let nextTop = `-${ACTION_BAR_OFFSET}px`;
  let nextBottom = '';
  let nextRadius = '4px';

  if (viewportTop < 0 && viewportBottom > 0) {
    if (selectorRefHeight >= 80 && viewportBottom >= ACTION_BAR_CLEARANCE) {
      nextPlacement = 'center';
      const pinnedTop = Math.min(
        Math.max(0, -viewportTop),
        Math.max(0, selectorRefHeight - ACTION_BAR_HEIGHT - 4),
      );
      nextTop = `${pinnedTop}px`;
      nextRadius = '0px 0px 4px 0';
    } else if (hasRoomBelow) {
      nextPlacement = 'bottom';
      nextTop = '';
      nextBottom = `-${ACTION_BAR_OFFSET}px`;
    } else {
      nextPlacement = 'center';
      nextTop = '0px';
      nextRadius = '0px 0px 4px 0';
    }
  } else if (!hasRoomAbove && viewportTop >= 0) {
    if (hasRoomBelow && selectorRefHeight < 800) {
      nextPlacement = 'bottom';
      nextTop = '';
      nextBottom = `-${ACTION_BAR_OFFSET}px`;
    } else {
      nextPlacement = 'center';
      nextTop = '0px';
      nextRadius = '0px 0px 4px 0';
    }
  }

  let nextLeft = '';
  if (actionBoxWidth > 0 && viewportWidth > 0) {
    const actionBoxViewportLeft = targetX - finalScrollLeft + 2;
    const overflowRight =
      actionBoxViewportLeft + actionBoxWidth - viewportWidth;
    if (overflowRight > 0) {
      const clampedShift = Math.max(-actionBoxViewportLeft, -overflowRight);
      nextLeft = `${clampedShift}px`;
    } else if (
      actionBoxViewportLeft < 0 &&
      targetX - finalScrollLeft + selectorWidth > 0
    ) {
      const maxShift = Math.max(0, selectorWidth - 2 - actionBoxWidth);
      const shiftRight = Math.min(-actionBoxViewportLeft, maxShift);
      if (shiftRight > 0) {
        nextLeft = `${shiftRight}px`;
      }
    }
  }

  if (
    nextPlacement !== lastActionStyle.placement ||
    nextTop !== lastActionStyle.top ||
    nextBottom !== lastActionStyle.bottom ||
    nextLeft !== lastActionStyle.left ||
    nextRadius !== lastActionStyle.radius
  ) {
    lastActionStyle = {
      bottom: nextBottom,
      left: nextLeft,
      placement: nextPlacement,
      radius: nextRadius,
      top: nextTop,
    };
    selectorPosition.value = nextPlacement;
    const actionStyle = actionBoxRef.value.style;
    actionStyle.top = nextTop;
    actionStyle.bottom = nextBottom;
    actionStyle.left = nextLeft;
    actionStyle.borderRadius = nextRadius;
  }

  if (actionBoxWidth > 0) {
    hasRetriedZeroActionBoxWidth = false;
  } else if (!hasRetriedZeroActionBoxWidth && isSelectorVisible.value) {
    hasRetriedZeroActionBoxWidth = true;
    nextTick(scheduleSelectorStyle);
  }
}

/**
 * 仅当元素处于可视区外时才执行滚动，统一使用未缩放画布坐标，返回是否发生了滚动写入
 */
function scrollIntoViewIfNeeded(
  selectorTop: number,
  selectorLeft: number,
  rect2: DOMRect,
  elementRect: DOMRect,
  scale: number,
): boolean {
  if (pageSchema.schemas[0].id === designer.state.selectedNode?.id) {
    return false;
  }
  if (!aigenEditRange) return false;

  const safeScale = scale > 0 && Number.isFinite(scale) ? scale : 1;
  const prevScrollTop = aigenEditRange.scrollTop ?? 0;
  const prevScrollLeft = aigenEditRange.scrollLeft ?? 0;

  const viewportHeight =
    aigenEditRange.clientHeight > 0
      ? aigenEditRange.clientHeight
      : rect2.height / safeScale;
  const viewportWidth =
    aigenEditRange.clientWidth > 0
      ? aigenEditRange.clientWidth
      : rect2.width / safeScale;

  if (viewportHeight <= 0 && viewportWidth <= 0) {
    return false;
  }

  const elementTop = selectorTop / safeScale;
  const elementHeight = elementRect.height / safeScale;
  const elementBottom = elementTop + elementHeight;

  const elementLeft = selectorLeft / safeScale;
  const elementWidth = elementRect.width / safeScale;
  const elementRight = elementLeft + elementWidth;

  let nextScrollTop = prevScrollTop;
  if (viewportHeight > 0) {
    const containerBottom = prevScrollTop + viewportHeight;
    const verticallyVisible =
      elementBottom > prevScrollTop && elementTop < containerBottom;
    if (!verticallyVisible) {
      if (elementHeight >= viewportHeight) {
        nextScrollTop = Math.max(0, elementTop);
      } else if (elementTop < prevScrollTop) {
        const headroom =
          elementHeight + ACTION_BAR_TOP_HEADROOM <= viewportHeight
            ? ACTION_BAR_TOP_HEADROOM
            : 0;
        nextScrollTop = Math.max(0, elementTop - headroom);
      } else {
        nextScrollTop = Math.max(0, elementBottom - viewportHeight);
      }
    }
  }

  let nextScrollLeft = prevScrollLeft;
  const overflowX =
    typeof window !== 'undefined' &&
    typeof window.getComputedStyle === 'function'
      ? window.getComputedStyle(aigenEditRange).overflowX
      : '';
  const canScrollX =
    overflowX !== 'hidden' && aigenEditRange.scrollWidth > viewportWidth;
  if (canScrollX && viewportWidth > 0) {
    const containerRight = prevScrollLeft + viewportWidth;
    const horizontallyVisible =
      elementRight > prevScrollLeft && elementLeft < containerRight;
    if (!horizontallyVisible) {
      nextScrollLeft =
        elementWidth >= viewportWidth || elementLeft < prevScrollLeft
          ? Math.max(0, elementLeft)
          : Math.max(0, elementRight - viewportWidth);
    }
  }

  if (nextScrollTop === prevScrollTop && nextScrollLeft === prevScrollLeft) {
    return false;
  }

  if (nextScrollTop !== prevScrollTop) {
    aigenEditRange.scrollTop = nextScrollTop;
  }
  if (nextScrollLeft !== prevScrollLeft) {
    aigenEditRange.scrollLeft = nextScrollLeft;
  }

  return (
    (aigenEditRange.scrollTop ?? 0) !== prevScrollTop ||
    (aigenEditRange.scrollLeft ?? 0) !== prevScrollLeft
  );
}

/**
 * 设置悬停部件 样式 定位 宽高（合成层 translate3d 定位）
 */
function setHoverStyle() {
  const element = getHoverComponentElement.value;
  if (!element || !aigenEditRange) return;
  if (
    designer.state.hoverNode?.id &&
    designer.state.hoverNode.id === designer.state.selectedNode?.id
  ) {
    return;
  }

  const editOffset =
    (canvasDrag.dragState.isDragging ? cachedEditRangeOffset.value : null) ??
    readEditRangeOffset();
  if (!editOffset) return;

  let rect = element.getBoundingClientRect?.();
  if (!rect && element.nextElementSibling) {
    rect = element.nextElementSibling.getBoundingClientRect();
  }
  if (!rect) return;
  if (isElementHiddenInLayout(element, rect)) {
    if (hoverWidgetRef.value) {
      hoverWidgetRef.value.style.width = '0px';
      hoverWidgetRef.value.style.height = '0px';
      hoverWidgetRef.value.style.transform = 'translate3d(0px, 0px, 0)';
    }
    return;
  }

  const { height, left, top, width } = rect;
  const scale = resolveCanvasScale(editOffset, editOffset.offsetWidth);

  const hoverTop =
    top - editOffset.top + (aigenEditRange.scrollTop ?? 0) * scale;
  const hoverLeft =
    left - editOffset.left + (aigenEditRange.scrollLeft ?? 0) * scale;

  if (hoverWidgetRef.value) {
    const style = hoverWidgetRef.value.style;
    style.width = `${width / scale}px`;
    style.height = `${height / scale}px`;
    style.transform = `translate3d(${hoverLeft / scale}px, ${hoverTop / scale}px, 0)`;
  }
}

/**
 * 拖拽落点指示图层样式计算（对标 TinyEngine .hover-line 五向与容器高亮）
 */
const dropIndicatorStyle = computed(() => {
  const lineState = canvasDrag.lineState;
  if (!lineState.id || !lineState.position || !aigenEditRange) {
    return { display: 'none' };
  }

  const editOffset =
    (canvasDrag.dragState.isDragging ? cachedEditRangeOffset.value : null) ??
    readEditRangeOffset();
  if (!editOffset) {
    return { display: 'none' };
  }
  const { left: offsetX, scrollLeft, scrollTop, top: offsetY } = editOffset;
  const scale = resolveCanvasScale(editOffset, editOffset.offsetWidth);
  const rect = lineState.rect;

  const baseTop = (rect.top - offsetY + scrollTop * scale) / scale;
  const baseLeft = (rect.left - offsetX + scrollLeft * scale) / scale;
  const width = rect.width / scale;
  const height = rect.height / scale;

  if (lineState.position === 'top') {
    return {
      display: 'block',
      height: '2px',
      left: `${baseLeft}px`,
      top: `${baseTop - 1}px`,
      width: `${width}px`,
    };
  }
  if (lineState.position === 'bottom') {
    return {
      display: 'block',
      height: '2px',
      left: `${baseLeft}px`,
      top: `${baseTop + height - 1}px`,
      width: `${width}px`,
    };
  }
  if (lineState.position === 'left') {
    return {
      display: 'block',
      height: `${height}px`,
      left: `${baseLeft - 1}px`,
      top: `${baseTop}px`,
      width: '2px',
    };
  }
  if (lineState.position === 'right') {
    return {
      display: 'block',
      height: `${height}px`,
      left: `${baseLeft + width - 1}px`,
      top: `${baseTop}px`,
      width: '2px',
    };
  }
  if (lineState.position === 'in') {
    return {
      display: 'flex',
      height: `${height}px`,
      left: `${baseLeft}px`,
      top: `${baseTop}px`,
      width: `${width}px`,
    };
  }

  return { display: 'none' };
});

const DEFAULT_OBSERVER_CONFIG: MutationObserverInit = {
  attributeFilter: ['style', 'class'],
  attributes: true,
  childList: true,
  subtree: true,
};

function isSelectorActive(): boolean {
  return Boolean(
    showSelector.value &&
      designer.state.selectedNode?.id !== 'root' &&
      !linkMode.isActive.value &&
      !pageManager.isInteractiveMode?.value &&
      getSelectComponentElement.value,
  );
}

function isHoverActive(): boolean {
  return Boolean(
    designer.state.hoverNode &&
      !linkMode.isActive.value &&
      !pageManager.isInteractiveMode?.value &&
      getHoverComponentElement.value,
  );
}

/**
 * 合并同一帧内多次回调，避免每帧重复触发强制布局
 */
function createRafScheduler(func: () => void) {
  let rafId: null | number = null;
  const schedule = () => {
    if (rafId !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        rafId = null;
        func();
      });
    } else {
      func();
    }
  };

  const cancelSchedule = () => {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  return {
    cancelSchedule,
    schedule,
  };
}

function handleCanvasMutations(mutations: MutationRecord[]) {
  if (!isSelectorActive() && !isHoverActive()) return;
  for (const mutation of mutations) {
    if (!isIgnoredOverlayMutation(mutation.target)) {
      if (isSelectorActive()) {
        scheduleSelectorStyle();
      }
      if (isHoverActive()) {
        scheduleHoverStyle();
      }
      return;
    }
  }
}

function isNodeLocked(schema: ComponentSchema | null | undefined): boolean {
  if (!schema) return false;
  return Boolean(
    schema.status?.lock || pluginManager.component.getLocked(schema.type),
  );
}

/**
 * 解析当前选中节点可向上选中的最近非根（且未锁定）父级容器节点
 */
const selectableParentNode = computed<ComponentSchema | null>(() => {
  const rootId = pageSchema.schemas[0]?.id ?? 'root';
  const currentId = designer.state.selectedNode?.id;
  if (!currentId || currentId === rootId) return null;

  const matched = designer.state.matched;
  const currentIndex = matched.findIndex((item: any) => item.id === currentId);
  if (currentIndex > 0) {
    for (let i = currentIndex - 1; i >= 0; i--) {
      const candidate = matched[i];
      if (!candidate || candidate.id === rootId) continue;
      if (!isNodeLocked(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  try {
    const data = findSchemaInfoById(pageSchema.schemas, currentId);
    const parent = data?.parentSchema;
    if (parent && parent.id && parent.id !== rootId && !isNodeLocked(parent)) {
      return parent;
    }
  } catch {
    return null;
  }
  return null;
});

/**
 * 判断是否存在可向上选择的非根父级容器节点（直属页面 root 的顶层组件不展示此按钮）
 */
const hasParentNode = computed(() => Boolean(selectableParentNode.value));

/**
 * 选择父节点（对标 TinyEngine selectParent）：
 * 仅向上选择真实非根父容器，并清空悬停状态避免浮动栏消失后误高亮相邻兄弟组件
 */
function handleSelectParentNode() {
  const parentNode = selectableParentNode.value;
  if (!parentNode) {
    return false;
  }
  designer.setHoverNode(null);
  designer.setSelectedNode(parentNode);
  return true;
}

function syncOverlayAfterLayoutChange() {
  refreshEditRangeOffset();
  if (canvasDrag.dragState.isDragging) {
    refreshDropIndicatorRect(null);
  }
  if (isSelectorActive()) {
    scheduleSelectorStyle();
  }
  if (isHoverActive()) {
    scheduleHoverStyle();
  }
}

function handleWindowResize() {
  syncOverlayAfterLayoutChange();
}

useResizeObserver(editRangeElRef, () => {
  syncOverlayAfterLayoutChange();
});
useResizeObserver(getSelectComponentElement, () => {
  if (isSelectorActive()) {
    scheduleSelectorStyle();
  }
});
useResizeObserver(getHoverComponentElement, () => {
  if (isHoverActive()) {
    scheduleHoverStyle();
  }
});

watch(
  [canvasScale, disabledZoom],
  () => {
    syncOverlayAfterLayoutChange();
  },
  { flush: 'post' },
);

function refreshDropIndicatorRect(scrollTarget: EventTarget | null) {
  const lineState = canvasDrag.lineState;
  if (
    !canvasDrag.dragState.isDragging ||
    !lineState.id ||
    !lineState.position ||
    !aigenEditRange
  ) {
    return;
  }
  const escapedId = escapeSelectorAttr(lineState.id);
  const candidates = aigenEditRange.querySelectorAll(
    `[data-aigen-id="${escapedId}"]`,
  );
  if (candidates.length !== 1) {
    return;
  }
  const rawEl = candidates[0] as HTMLElement;
  const targetEl =
    (rawEl.querySelector('[data-aigen-modal-card]') as HTMLElement | null) ??
    rawEl;
  if (
    scrollTarget instanceof HTMLElement &&
    scrollTarget !== aigenEditRange &&
    !scrollTarget.contains(targetEl)
  ) {
    return;
  }
  const rect = targetEl.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) {
    return;
  }
  if (lineState.rect.top !== rect.top) {
    lineState.rect.top = rect.top;
  }
  if (lineState.rect.left !== rect.left) {
    lineState.rect.left = rect.left;
  }
  if (lineState.rect.width !== rect.width) {
    lineState.rect.width = rect.width;
  }
  if (lineState.rect.height !== rect.height) {
    lineState.rect.height = rect.height;
  }
}

function tickTransitionTracking() {
  transitionTrackRafId = null;
  pruneActiveLayoutTransitions(activeLayoutTransitions, Date.now());
  const hasOverlayWork =
    isSelectorActive() || isHoverActive() || canvasDrag.dragState.isDragging;
  if (!hasOverlayWork) {
    activeLayoutTransitions.clear();
    return;
  }
  refreshEditRangeOffset();
  if (canvasDrag.dragState.isDragging) {
    refreshDropIndicatorRect(null);
  }
  if (isSelectorActive()) {
    setSeletorStyle(false);
  }
  if (isHoverActive()) {
    setHoverStyle();
  }
  if (activeLayoutTransitions.size > 0) {
    transitionTrackRafId = requestAnimationFrame(tickTransitionTracking);
  }
}

function cleanupEditRangeListeners() {
  canvasMutationObserver?.disconnect();
  canvasMutationObserver = null;
  ancestorResizeObserver?.disconnect();
  stopTransitionTracking();
  if (scrollHandler) {
    aigenEditRange?.removeEventListener('scroll', scrollHandler, true);
    scrollHandler = null;
  }
  if (transitionStartHandler) {
    transitionHostEl?.removeEventListener(
      'transitionstart',
      transitionStartHandler,
    );
    transitionStartHandler = null;
  }
  if (transitionEndHandler) {
    transitionHostEl?.removeEventListener(
      'transitionend',
      transitionEndHandler,
    );
    transitionHostEl?.removeEventListener(
      'transitioncancel',
      transitionEndHandler,
    );
    transitionEndHandler = null;
  }
  transitionHostEl = null;
  window.removeEventListener('resize', handleWindowResize);
}

// 初始化函数，传入一个指向 Aigen 编辑范围的引用
function handleInit(aigenEditRangeRef: HTMLDivElement | null) {
  cleanupEditRangeListeners();
  aigenEditRange = aigenEditRangeRef;
  editRangeElRef.value = aigenEditRangeRef;
  refreshEditRangeOffset();
  if (!aigenEditRange) {
    return;
  }
  // 使用捕获阶段监听，确保表格横向/纵向滚动容器及弹窗内容区等内部滚动也能实时同步选框与悬停框
  scrollHandler = (event: Event) => {
    if (canvasDrag.dragState.isDragging) {
      refreshEditRangeOffset();
      refreshDropIndicatorRect(event.target);
    } else if (cachedEditRangeOffset.value && aigenEditRange) {
      cachedEditRangeOffset.value.scrollLeft = aigenEditRange.scrollLeft ?? 0;
      cachedEditRangeOffset.value.scrollTop = aigenEditRange.scrollTop ?? 0;
    }
    if (isSelectorActive()) {
      scheduleSelectorStyle();
    }
    if (isHoverActive()) {
      scheduleHoverStyle();
    }
  };
  aigenEditRange.addEventListener('scroll', scrollHandler, {
    capture: true,
    passive: true,
  });
  transitionHostEl =
    (aigenEditRange.closest?.('#canvasContainer') as HTMLElement | null) ??
    aigenEditRange;
  transitionStartHandler = (event: TransitionEvent) => {
    if (!isLayoutTransitionProperty(event.propertyName)) {
      return;
    }
    if (isIgnoredOverlayMutation(event.target)) {
      return;
    }
    const hasOverlayWork =
      isSelectorActive() || isHoverActive() || canvasDrag.dragState.isDragging;
    if (!hasOverlayWork || !event.target) {
      return;
    }
    recordLayoutTransition(
      activeLayoutTransitions,
      event.target,
      event.propertyName,
      Date.now(),
    );
    if (
      transitionTrackRafId === null &&
      typeof requestAnimationFrame === 'function'
    ) {
      transitionTrackRafId = requestAnimationFrame(tickTransitionTracking);
    }
  };
  transitionEndHandler = (event: TransitionEvent) => {
    if (!isLayoutTransitionProperty(event.propertyName)) {
      return;
    }
    if (isIgnoredOverlayMutation(event.target)) {
      return;
    }
    deleteLayoutTransition(
      activeLayoutTransitions,
      event.target,
      event.propertyName,
    );
    if (activeLayoutTransitions.size === 0 && transitionTrackRafId !== null) {
      cancelAnimationFrame(transitionTrackRafId);
      transitionTrackRafId = null;
    }
    syncOverlayAfterLayoutChange();
  };
  transitionHostEl.addEventListener('transitionstart', transitionStartHandler);
  transitionHostEl.addEventListener('transitionend', transitionEndHandler);
  transitionHostEl.addEventListener('transitioncancel', transitionEndHandler);
  if (window.MutationObserver !== undefined) {
    canvasMutationObserver = new window.MutationObserver(handleCanvasMutations);
    canvasMutationObserver.observe(aigenEditRange, DEFAULT_OBSERVER_CONFIG);
  }
  window.addEventListener('resize', handleWindowResize, { passive: true });

  if (getSelectComponentElement.value) {
    showSelector.value = true;
    observeSelectAncestors(getSelectComponentElement.value);
    setSeletorStyle(true);
  }
  if (getHoverComponentElement.value) {
    setHoverStyle();
  }
}

// 切换节点时更新轻量 opacity 闪烁状态；仅当目标节点 DOM 尚未挂载/弹窗切换/拖拽完成时才触发 selectorDomRevision 重算
watch(
  () => designer.state.selectedNode?.id,
  (nextId) => {
    if (nextId && nextId !== 'root') {
      hasSelectedOnce.value = true;
      flashParity.value = !flashParity.value;
    } else {
      hasSelectedOnce.value = false;
    }

    if (nextId && nextId !== 'root' && !getSelectComponentElement.value) {
      nextTick(() => {
        selectorDomRevision.value++;
      });
    }
  },
);

watch(
  () => [
    designer.state.selectedNode?.id
      ? canvasModal?.isModalOpen(designer.state.selectedNode.id)
      : false,
    canvasDrag.dragState.isDragging,
  ],
  () => {
    selectorDomRevision.value++;
    nextTick(scheduleSelectorStyle);
  },
);

const selectedBehaviorSummaryKey = computed(() => {
  const node = designer.state.selectedNode;
  if (!node?.id || node.id === 'root') return '';
  let actionCount = 0;
  if (node.on) {
    for (const list of Object.values(node.on)) {
      if (Array.isArray(list)) {
        actionCount += list.length;
      }
    }
  }
  const ruleCount = findRelatedReactiveRules(pageSchema, node).total;
  return `${node.id}:${actionCount}:${ruleCount}`;
});

watch(selectedBehaviorSummaryKey, () => {
  if (isSelectorVisible.value) {
    nextTick(scheduleSelectorStyle);
  }
});

const isSelectedModal = computed(() =>
  Boolean(
    designer.state.selectedNode?.type &&
      pluginManager.component.getConfigByType(designer.state.selectedNode.type)
        ?.editConstraints?.isModal,
  ),
);

function handleHideModal() {
  const id = designer.state.selectedNode?.id;
  if (!id) return;
  canvasModal?.closeModal(id);
  designer.setSelectedNode(pageSchema.schemas[0]);
}

onUnmounted(() => {
  cancelSelectorObserve();
  cancelHoverObserve();
  clearDragListeners();
  stopTimedQuery();
  cleanupEditRangeListeners();
  ancestorResizeObserver = null;
  editRangeElRef.value = null;
  aigenEditRange = null;
});

defineExpose({
  handleInit,
});
</script>
<template>
  <!-- 选中高亮 start  -->
  <div
    v-show="isSelectorVisible"
    ref="selectorRef"
    class="aigen-selected-widget z-1060 pointer-events-none absolute"
    :class="[
      selectorPosition,
      hasSelectedOnce ? (flashParity ? 'is-flash-a' : 'is-flash-b') : '',
    ]"
  >
    <div ref="actionBoxRef" class="aigen-widget-action-box" @click.stop>
      <div class="aigen-widget-action-item whitespace-nowrap">
        {{ selectedNodeLabel }}
      </div>
      <AigenBehaviorBadge
        v-if="designer.state.selectedNode"
        :schema="designer.state.selectedNode"
        variant="toolbar"
      />
      <!-- 操作按钮 start  -->
      <div v-if="isRemovableAndDraggable" class="flex items-center">
        <div
          v-if="isSelectedModal && canvasModal"
          title="在画布中收起弹窗（可在大纲树重新展开）"
          class="aigen-widget-action-item pointer-events-auto"
          @click.stop="handleHideModal"
        >
          <AigenIcon name="icon--aigen--visibility-off-outline-rounded" />
        </div>
        <div
          v-if="hasParentNode && !isSelectedModal"
          title="选择父节点 (Esc / Alt+↑)"
          class="aigen-widget-action-item pointer-events-auto"
          @click.stop="handleSelectParentNode"
        >
          <AigenIcon name="icon--aigen--upward" />
        </div>
        <component
          :is="AigenAiNodeAction"
          v-if="AigenAiNodeAction"
          :node="designer.state.selectedNode"
        />
        <div
          title="复制"
          class="aigen-widget-action-item pointer-events-auto"
          @click.stop="designer.handleDuplicate"
        >
          <AigenIcon name="icon--aigen--copy-all-outline-rounded" />
        </div>
        <div
          title="删除"
          class="aigen-widget-action-item pointer-events-auto"
          @click.stop="designer.handleDelete"
        >
          <AigenIcon name="icon--aigen--delete-outline-rounded" />
        </div>
      </div>
      <!-- 操作按钮 end  -->
    </div>
  </div>
  <!-- 选中高亮 end  -->
  <!-- 悬停效果 start  -->
  <div
    v-show="
      designer.state.hoverNode &&
      getHoverComponentElement &&
      designer.state.selectedNode?.id !== designer.state.hoverNode?.id &&
      !linkMode.isActive.value &&
      !pageManager.isInteractiveMode?.value
    "
    ref="hoverWidgetRef"
    class="aigen-hover-widget z-1055 pointer-events-none absolute"
  ></div>
  <!-- 悬停效果 end  -->
  <!-- 拖拽落点指示图层 (Drop Indicator Overlay) start -->
  <div
    v-show="canvasDrag.lineState.position && canvasDrag.lineState.id"
    class="aigen-drop-indicator z-1070 pointer-events-none absolute"
    :class="[
      `is-${canvasDrag.lineState.position}`,
      { 'is-forbidden': canvasDrag.lineState.forbidden },
    ]"
    :style="dropIndicatorStyle"
  >
    <!-- 容器穿透居中提示徽标 -->
    <div
      v-if="canvasDrag.lineState.position === 'in'"
      class="aigen-drop-in-badge"
    >
      <AigenIcon
        :name="
          canvasDrag.lineState.forbidden
            ? 'icon--aigen--error-outline-rounded'
            : 'icon--aigen--add-rounded'
        "
        class="shrink-0 text-[15px]"
      />
      <span>
        {{
          canvasDrag.lineState.forbidden
            ? canvasDrag.lineState.forbiddenReason || '不可放入自身或子节点内'
            : canvasDrag.lineState.slotName
              ? `放入「${canvasDrag.lineState.componentName || '容器'} · ${canvasDrag.lineState.slotName}」内`
              : `放入「${canvasDrag.lineState.componentName || '容器'}」内`
        }}
      </span>
    </div>
  </div>
  <!-- 拖拽落点指示图层 end -->
</template>
