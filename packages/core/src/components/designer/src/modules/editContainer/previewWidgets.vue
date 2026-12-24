<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import { computed, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue';

import { AigenIcon } from '@aigen-designer/base-ui';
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
import { findSchemaInfoById } from '@aigen-designer/utils';
import { useResizeObserver } from '@vueuse/core';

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
const flashParity = ref(false);
const hasSelectedOnce = ref(false);

const selectorPosition = ref<'bottom' | 'center' | 'top'>('top');
let lastActionPlacement: '' | 'bottom' | 'center' | 'top' = '';

const { canvasScale, disabledZoom } = useStore();

let aigenEditRange: HTMLDivElement | null = null;
const editRangeElRef = shallowRef<HTMLDivElement | null>(null);
const cachedEditRangeOffset = ref<null | {
  height: number;
  left: number;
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
    scrollLeft: aigenEditRange.scrollLeft ?? 0,
    scrollTop: aigenEditRange.scrollTop ?? 0,
    top: rect.top,
    width: rect.width,
  };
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
let scrollHandler: (() => void) | null = null;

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
  if (componentConfig?.editConstraints?.isModal) {
    if (canvasModal && !canvasModal.isModalOpen(id)) {
      return null;
    }
    const modalCard = aigenEditRange?.querySelector(
      `[data-aigen-id="${id}"] [data-aigen-modal-card]`,
    ) as HTMLElement | null;
    if (modalCard) {
      return modalCard;
    }
  }

  if (componentConfig?.defaultSchema.input && node?.noFormItem !== true) {
    const formItemEl = findNodeInstance(`${id}_formItem`)?.vnode.el as
      | HTMLElement
      | undefined;
    if (formItemEl) {
      return formItemEl;
    }
  }

  const dom = componentInstance?.vnode.el;
  if (dom && typeof dom.getBoundingClientRect === 'function') {
    return dom as HTMLElement;
  }
  if (
    dom?.nextElementSibling &&
    typeof dom.nextElementSibling.getBoundingClientRect === 'function'
  ) {
    return dom.nextElementSibling as HTMLElement;
  }
  return (
    (aigenEditRange?.querySelector(
      `[data-aigen-id="${id}"]`,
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
  mutationObserver,
  observerConfig: selectorObserverConfig,
  schedule: scheduleSelectorStyle,
} = initObserve(setSeletorStyle, {
  attributeFilter: ['style', 'class'],
  attributes: true,
  subtree: false,
});

const { startTimedQuery, stopTimedQuery } = useTimedQuery(setSeletorStyle);

// 监听选中DOM元素变化：DOM 已就绪时当帧同步定位（post flush），不再多等下一轮 rAF 造成滞后
watch(
  () => getSelectComponentElement.value,
  (selectComponentElement) => {
    if (selectComponentElement) {
      showSelector.value = true;
      mutationObserver.disconnect();
      mutationObserver.observe(selectComponentElement, selectorObserverConfig);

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
      setSeletorStyle();
    } else {
      showSelector.value = false;
      cancelSelectorObserve();
      mutationObserver.disconnect();
      clearDragListeners();
      stopTimedQuery();
    }
  },
  { flush: 'post' },
);

const {
  cancelSchedule: cancelHoverObserve,
  mutationObserver: hoverMutationObserver,
  observerConfig: hoverObserverConfig,
  schedule: scheduleHoverStyle,
} = initObserve(setHoverStyle, {
  attributeFilter: ['style', 'class'],
  attributes: true,
  subtree: false,
});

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
      hoverMutationObserver.disconnect();
      hoverMutationObserver.observe(hoverComponentElement, hoverObserverConfig);
      scheduleHoverStyle();
    } else {
      cancelHoverObserve();
      hoverMutationObserver.disconnect();
      if (hoverWidgetRef.value) {
        hoverWidgetRef.value.style.width = '0px';
        hoverWidgetRef.value.style.height = '0px';
        hoverWidgetRef.value.style.transform = 'translate3d(0px, 0px, 0)';
      }
    }
  },
);

let oldScrollTop = 0;
let oldScrollLeft = 0;

/**
 * 测量并更新选中框坐标：严格先读后写，位置改用 translate3d 合成层定位避免触发布局动画
 */
function setSeletorStyle() {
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

  const scale = disabledZoom.value ? 1 : canvasScale.value;
  const scrollTop = aigenEditRange.scrollTop ?? 0;
  const scrollLeft = aigenEditRange.scrollLeft ?? 0;

  // 若目标元素不在可视区，先计算并写入滚动偏移，再统一写选框定位
  const initialSelectorTop = rect.top - offsetY + scrollTop * scale;
  const initialSelectorLeft = rect.left - offsetX + scrollLeft * scale;
  const didScroll = scrollIntoViewIfNeeded(
    initialSelectorTop,
    initialSelectorLeft,
    editRangeRect,
    rect,
    scale,
  );

  let finalTop = initialSelectorTop;
  let finalLeft = initialSelectorLeft;
  let finalWidth = rect.width;
  let finalHeight = rect.height;

  if (didScroll) {
    const nextRect = element.getBoundingClientRect?.() ?? rect;
    const nextScrollTop = aigenEditRange.scrollTop ?? 0;
    const nextScrollLeft = aigenEditRange.scrollLeft ?? 0;
    finalTop = nextRect.top - offsetY + nextScrollTop * scale;
    finalLeft = nextRect.left - offsetX + nextScrollLeft * scale;
    finalWidth = nextRect.width;
    finalHeight = nextRect.height;
  }

  const selectorRefHeight = finalHeight / scale;
  const targetX = finalLeft / scale;
  const targetY = finalTop / scale;

  // Phase 2: 集中写入样式（绝不在写入后继续读几何属性）
  if (selectorRef.value) {
    const style = selectorRef.value.style;
    style.width = `${finalWidth / scale}px`;
    style.height = `${selectorRefHeight}px`;
    style.transform = `translate3d(${targetX}px, ${targetY}px, 0)`;
  }

  if (!actionBoxRef.value) {
    return;
  }

  let nextPlacement: 'bottom' | 'center' | 'top' = 'top';
  if (finalTop < 45 && selectorRefHeight < 800) {
    nextPlacement = 'bottom';
  } else if (finalTop < 45) {
    nextPlacement = 'center';
  }

  if (nextPlacement !== lastActionPlacement) {
    lastActionPlacement = nextPlacement;
    selectorPosition.value = nextPlacement;
    const actionStyle = actionBoxRef.value.style;
    if (nextPlacement === 'bottom') {
      actionStyle.top = '';
      actionStyle.bottom = '-32px';
      actionStyle.borderRadius = '4px';
    } else if (nextPlacement === 'center') {
      actionStyle.top = '0px';
      actionStyle.bottom = '';
      actionStyle.borderRadius = '0px 0px 4px 0';
    } else {
      actionStyle.top = '-32px';
      actionStyle.bottom = '';
      actionStyle.borderRadius = '4px';
    }
  }
}

/**
 * 仅当元素处于可视区外时才执行滚动，返回是否发生了滚动写入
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
  const { height, width } = elementRect;

  const newScrollTop = selectorTop / scale - rect2.top;
  let newScrollLeft = selectorLeft / scale - rect2.left + width / scale;
  if (newScrollLeft < rect2.width) {
    newScrollLeft = 0;
  }

  if (
    Math.abs(newScrollTop - oldScrollTop) < 10 &&
    Math.abs(newScrollLeft - oldScrollLeft) < 10
  ) {
    return false;
  }
  oldScrollTop = newScrollTop;
  oldScrollLeft = newScrollLeft;

  const containerTop = aigenEditRange.scrollTop;
  const containerBottom = containerTop + rect2.height;
  const containerLeft = aigenEditRange.scrollLeft;
  const containerRight = containerLeft + rect2.width;

  const elementTop = selectorTop / scale;
  const elementBottom = (selectorTop + height) / scale;
  const elementLeft = selectorLeft / scale;
  const elementRight = (selectorLeft + width) / scale;

  const isVisible =
    elementBottom > containerTop &&
    elementTop < containerBottom &&
    elementRight > containerLeft &&
    elementLeft < containerRight;

  if (isVisible) return false;

  aigenEditRange.scrollTop = newScrollTop;
  aigenEditRange.scrollLeft = newScrollLeft;
  return true;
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

  const { height, left, top, width } = rect;
  const scale = disabledZoom.value ? 1 : canvasScale.value;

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
  const scale = disabledZoom.value ? 1 : canvasScale.value;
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
  attributes: true,
  childList: true,
  subtree: true,
};

/**
 * 实例化观察者对象（rAF 合并多次微任务变更，避免每帧重复触发强制布局）
 */
function initObserve(
  func: () => void,
  observerConfig: MutationObserverInit = DEFAULT_OBSERVER_CONFIG,
) {
  const MutationObserver = window.MutationObserver;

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

  const mutationObserver = new MutationObserver(schedule);

  return {
    cancelSchedule,
    mutationObserver,
    observerConfig,
    schedule,
  };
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

function handleWindowResize() {
  refreshEditRangeOffset();
}

useResizeObserver(editRangeElRef, () => {
  refreshEditRangeOffset();
});
useResizeObserver(getSelectComponentElement, scheduleSelectorStyle);
useResizeObserver(getHoverComponentElement, scheduleHoverStyle);

// 初始化函数，传入一个指向 Aigen 编辑范围的引用
function handleInit(aigenEditRangeRef: HTMLDivElement | null) {
  aigenEditRange = aigenEditRangeRef;
  editRangeElRef.value = aigenEditRangeRef;
  refreshEditRangeOffset();
  scrollHandler = () => {
    if (canvasDrag.dragState.isDragging) {
      refreshEditRangeOffset();
    } else if (cachedEditRangeOffset.value && aigenEditRange) {
      cachedEditRangeOffset.value.scrollLeft = aigenEditRange.scrollLeft ?? 0;
      cachedEditRangeOffset.value.scrollTop = aigenEditRange.scrollTop ?? 0;
    }
    scheduleSelectorStyle();
  };
  aigenEditRange?.addEventListener('scroll', scrollHandler, { passive: true });
  window.addEventListener('resize', handleWindowResize, { passive: true });

  if (getSelectComponentElement.value) {
    showSelector.value = true;
    setSeletorStyle();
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
  mutationObserver.disconnect();
  hoverMutationObserver.disconnect();
  clearDragListeners();
  stopTimedQuery();
  if (scrollHandler) {
    aigenEditRange?.removeEventListener('scroll', scrollHandler);
    scrollHandler = null;
  }
  window.removeEventListener('resize', handleWindowResize);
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
    v-show="
      showSelector &&
      designer.state.selectedNode?.id !== 'root' &&
      !linkMode.isActive.value &&
      !pageManager.isInteractiveMode?.value
    "
    ref="selectorRef"
    class="aigen-selected-widget z-999 pointer-events-none absolute"
    :class="[
      selectorPosition,
      hasSelectedOnce ? (flashParity ? 'is-flash-a' : 'is-flash-b') : '',
    ]"
  >
    <div ref="actionBoxRef" class="aigen-widget-action-box" @click.stop>
      <div class="aigen-widget-action-item whitespace-nowrap">
        {{ selectedNodeLabel }}
      </div>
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
    class="aigen-hover-widget z-998 pointer-events-none absolute"
  ></div>
  <!-- 悬停效果 end  -->
  <!-- 拖拽落点指示图层 (Drop Indicator Overlay) start -->
  <div
    v-show="canvasDrag.lineState.position && canvasDrag.lineState.id"
    class="aigen-drop-indicator z-1000 pointer-events-none absolute"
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
