<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import { computed, nextTick, onUnmounted, ref, watch } from 'vue';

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
const linkMode = useLinkMode();
const canvasDrag = useCanvasDrag();
const canvasModal = useCanvasModalContext();
const domRevision = ref(0);
const designerProps = designer.props;
const pageSchema = designer.pageSchema;
const selectorRef = ref<HTMLDivElement | null>(null);
const hoverWidgetRef = ref<HTMLDivElement | null>(null);
const actionBoxRef = ref<HTMLDivElement | null>(null);

const showSelector = ref(false);
const selectorTransition = ref(true);

const selectorPosition = ref<'bottom' | 'center' | 'top'>('top');

const { canvasScale, disabledZoom } = useStore();

let aigenEditRange: HTMLDivElement | null = null;
const cachedEditRangeOffset = ref<null | {
  left: number;
  scrollLeft: number;
  scrollTop: number;
  top: number;
}>(null);

function readEditRangeOffset() {
  if (!aigenEditRange) {
    return null;
  }
  const rect = aigenEditRange.getBoundingClientRect();
  return {
    left: rect.left,
    scrollLeft: aigenEditRange.scrollLeft ?? 0,
    scrollTop: aigenEditRange.scrollTop ?? 0,
    top: rect.top,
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
// 记录编辑区滚动监听与选中元素 resize 延时句柄，便于卸载时清理
let scrollHandler: (() => void) | null = null;
let resizeStyleTimer: null | number = null;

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
  // 没有id不可编辑
  if (!schemas?.id) return false;
  // 判断当前节点类型是否允许拖拽删除
  if (
    designerProps.lockDefaultSchemaEdit &&
    pageManager.defaultComponentIds.value.includes(schemas?.id)
  ) {
    // 禁止拖拽删除
    return false;
  }
  return true;
});

/**
 * 获取组件DOM元素的通用函数
 */
const getComponentElement = (node: ComponentSchema) => {
  const id = node.id;

  // 组件隐藏状态
  if (node.props?.hidden) {
    return null;
  }
  const componentConfig =
    pluginManager.component.getConfigByType(node.type!) ?? null;
  if (!id || !pageManager.findInstance(id)) {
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
    return pageManager.findInstance(`${id}_formItem`)?.vnode.el as HTMLElement;
  }

  const componentInstance = pageManager.findInstance(id);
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
 * 获取选中组件DOM元素
 */
const getSelectComponentElement = computed<HTMLElement | null>(() => {
  void domRevision.value;
  if (!designer.state.selectedNode) return null;
  return getComponentElement(designer.state.selectedNode);
});

/**
 * 获取悬停组件DOM元素
 */
const getHoverComponentElement = computed<HTMLElement | null>(() => {
  void domRevision.value;
  if (!designer.state.hoverNode) return null;
  if (designer.state.hoverNode.id === pageSchema.schemas[0].id) return null;
  return getComponentElement(designer.state.hoverNode);
});

const {
  cancelSchedule: cancelSelectorObserve,
  mutationObserver,
  observerConfig: DocumentObserverConfig,
  schedule: scheduleSelectorStyle,
} = initObserve(setSeletorStyle);

const { startTimedQuery, stopTimedQuery } = useTimedQuery(setSeletorStyle);

// 监听选中DOM元素变化
watch(
  () => getSelectComponentElement.value,
  (selectComponentElement) => {
    if (selectComponentElement) {
      showSelector.value = true;
      // 先断开旧元素的观察，避免持续观察已卸载的 DOM 造成监听器泄漏
      mutationObserver.disconnect();
      // 监听DOM元素及子元素的变化
      mutationObserver.observe(selectComponentElement, DocumentObserverConfig);

      // 切换选中节点时，先移除旧的拖拽监听，避免重复添加
      clearDragListeners();
      const parentNode = selectComponentElement.parentNode as HTMLElement;
      if (parentNode) {
        dragListenerParent = parentNode;
        onDragStartHandler = () => {
          selectorTransition.value = false;
          startTimedQuery();
        };
        onDragEndHandler = () => {
          selectorTransition.value = true;
          stopTimedQuery();
        };
        parentNode.addEventListener('dragstart', onDragStartHandler);
        parentNode.addEventListener('dragend', onDragEndHandler);
      }
      scheduleSelectorStyle();
    } else {
      showSelector.value = false;
      // 取消选中时断开观察并清理监听
      cancelSelectorObserve();
      mutationObserver.disconnect();
      clearDragListeners();
      stopTimedQuery();
    }
  },
);

const {
  cancelSchedule: cancelHoverObserve,
  mutationObserver: hoverMutationObserver,
  observerConfig: hoverObserverConfig,
  schedule: scheduleHoverStyle,
} = initObserve(setHoverStyle);

// 监听悬停DOM元素变化
watch(
  () => getHoverComponentElement.value,
  (hoverComponentElement) => {
    if (hoverComponentElement) {
      // 先断开旧元素的观察，避免观察器持续观察已卸载的 DOM
      hoverMutationObserver.disconnect();
      // 监听DOM元素及子元素的变化
      hoverMutationObserver.observe(hoverComponentElement, hoverObserverConfig);
      scheduleHoverStyle();
    } else {
      // 悬停元素已不存在（如节点被删除），断开观察并清空虚线框，
      // 避免删除节点后悬停虚线框残留
      cancelHoverObserve();
      hoverMutationObserver.disconnect();
      if (hoverWidgetRef.value) {
        hoverWidgetRef.value.style.width = '0px';
        hoverWidgetRef.value.style.height = '0px';
        hoverWidgetRef.value.style.top = '0px';
        hoverWidgetRef.value.style.left = '0px';
      }
    }
  },
);

let oldScrollTop = 0;
let oldScrollLeft = 0;
/**
 * 设置选择部件 样式 定位 宽高
 */
function setSeletorStyle() {
  const element = getSelectComponentElement.value;
  if (!element || !aigenEditRange) return;

  const editRangeRect = aigenEditRange.getBoundingClientRect();
  const { left: offsetX, top: offsetY } = editRangeRect;

  let rect = element.getBoundingClientRect?.();
  if (!rect && element.nextElementSibling) {
    // 如果第一个元素是文本节点/注释节点，则获取第二个元素的位置信息
    rect = element.nextElementSibling.getBoundingClientRect();
  }
  if (!rect) return;
  const { height, left, top, width } = rect;

  const scale = disabledZoom.value ? 1 : canvasScale.value;
  // 计算选择器部件位置
  const selectorTop = top - offsetY + (aigenEditRange?.scrollTop ?? 0) * scale;
  const selectorLeft =
    left - offsetX + (aigenEditRange?.scrollLeft ?? 0) * scale;

  const selectorRefHeight = height / scale;

  if (selectorRef.value) {
    selectorRef.value.style.width = `${width / scale}px`;
    selectorRef.value.style.height = `${selectorRefHeight}px`;
    selectorRef.value.style.top = `${selectorTop / scale}px`;
    selectorRef.value.style.left = `${selectorLeft / scale}px`;
    scrollIntoView(selectorTop, selectorLeft, editRangeRect, rect);
  }

  // 调整操作调位置 start
  // 判断actionBoxRef是否有值
  if (!actionBoxRef.value) {
    return;
  }

  // 判断actionBoxRef位置是否应该置于底部 距离顶部45px 高度800px
  if (selectorTop < 45 && selectorRefHeight < 800) {
    actionBoxRef.value.style.top = '';
    actionBoxRef.value.style.bottom = '-32px';
    actionBoxRef.value.style['border-radius' as any] = '4px';
    selectorPosition.value = 'bottom';
  } else if (selectorTop < 45) {
    // 判断actionBoxRef位置置于中间
    actionBoxRef.value.style.top = '0px';
    actionBoxRef.value.style['border-radius' as any] = '0px 0px 4px 0';
    selectorPosition.value = 'center';
  } else {
    // actionBoxRef位置置于顶部
    actionBoxRef.value.style.top = '-32px';
    actionBoxRef.value.style['border-radius' as any] = '4px';
    selectorPosition.value = 'top';
  }
  // 调整操作调位置 end
}

/**
 * 滚动进入可视区（直接复用已测量的边界框，消除重复强制布局读取）
 */
function scrollIntoView(
  selectorTop: number,
  selectorLeft: number,
  rect2: DOMRect,
  elementRect: DOMRect,
) {
  if (pageSchema.schemas[0].id === designer.state.selectedNode?.id) return;
  if (!aigenEditRange) return;
  const { height, width } = elementRect;

  const scale = disabledZoom.value ? 1 : canvasScale.value;

  // 使selectComponentElement位于可见区域内
  // 计算新的滚动位置：将选中元素的顶部位置(selectorTop)转换为缩放后的坐标，
  // 然后减去容器顶部位置(rect2.top)，确保元素在容器可视区域内居中显示
  const newScrollTop = selectorTop / scale - rect2.top;
  // 计算水平滚动位置：将选中元素的左侧位置(selectorLeft)转换为缩放后的坐标，
  // 减去容器左侧位置(rect2.left)，再加上元素宽度(width)的缩放值，确保元素水平居中
  let newScrollLeft = selectorLeft / scale - rect2.left + width / scale;
  // 边界检查：如果计算出的左侧滚动位置小于容器宽度，则将其置为0，防止元素滚出可视区域
  newScrollLeft < rect2.width && (newScrollLeft = 0);

  // 计算组件底部位置：组件顶部位置加上组件高度，用于判断组件底部是否在可视区域内
  const selectorBottom = selectorTop + height;
  // 计算组件右侧位置：组件左侧位置加上组件宽度，用于判断组件右侧是否在可视区域内
  const selectorRight = selectorLeft + width;

  // 判断定位误差是否小于10px，小于则不处理
  if (
    Math.abs(newScrollTop - oldScrollTop) < 10 &&
    Math.abs(newScrollLeft - oldScrollLeft) < 10
  )
    return;
  oldScrollTop = newScrollTop;
  oldScrollLeft = newScrollLeft;
  // 计算容器可视区域的绝对边界（相对于当前滚动位置）
  const containerTop = aigenEditRange.scrollTop;
  const containerBottom = aigenEditRange.scrollTop + rect2.height;
  const containerLeft = aigenEditRange.scrollLeft;
  const containerRight = aigenEditRange.scrollLeft + rect2.width;

  // 计算组件在容器坐标系中的实际位置
  const elementTop = selectorTop / scale;
  const elementBottom = selectorBottom / scale;
  const elementLeft = selectorLeft / scale;
  const elementRight = selectorRight / scale;

  // 判断组件是否在可视区域内
  // 如果组件已经在可视区域内，则不需要滚动，避免高组件频繁滚动到顶部
  const isVisible =
    elementBottom > containerTop && // 组件底部在容器顶部之下
    elementTop < containerBottom && // 组件顶部在容器底部之上
    elementRight > containerLeft && // 组件右侧在容器左侧之右
    elementLeft < containerRight; // 组件左侧在容器右侧之左

  if (isVisible) return;

  aigenEditRange.scrollTop = newScrollTop;
  aigenEditRange.scrollLeft = newScrollLeft;
  // 自动滚动到元素可视区域 end
}

/**
 * 设置悬停部件 样式 定位 宽高
 */
function setHoverStyle() {
  const element = getHoverComponentElement.value;

  if (!element || !aigenEditRange) return;
  const { left: offsetX, top: offsetY } =
    aigenEditRange.getBoundingClientRect();

  let rect = element.getBoundingClientRect?.();
  if (!rect && element.nextElementSibling) {
    // 如果第一个元素是文本节点/注释节点，则获取第二个元素的位置信息
    rect = element.nextElementSibling.getBoundingClientRect();
  }
  const { height, left, top, width } = rect;
  const scale = disabledZoom.value ? 1 : canvasScale.value;

  // 计算选择器部件位置
  const hoverTop = top - offsetY + (aigenEditRange.scrollTop ?? 0) * scale;
  const hoverLeft = left - offsetX + (aigenEditRange.scrollLeft ?? 0) * scale;

  if (hoverWidgetRef.value) {
    hoverWidgetRef.value.style.width = `${width / scale}px`;
    hoverWidgetRef.value.style.height = `${height / scale}px`;
    hoverWidgetRef.value.style.top = `${hoverTop / scale}px`;
    hoverWidgetRef.value.style.left = `${hoverLeft / scale}px`;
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

  const editOffset = cachedEditRangeOffset.value ?? readEditRangeOffset();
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

/**
 * 实例化观察者对象（rAF 合并多次微任务变更，避免每帧重复触发强制布局）
 */
function initObserve(func: () => void) {
  const MutationObserver = window.MutationObserver;

  const observerConfig = {
    attributes: true,
    childList: true,
    subtree: true,
  };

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

  // 初始化观察者实例
  const mutationObserver = new MutationObserver(schedule);

  return {
    cancelSchedule,
    mutationObserver,
    observerConfig,
    schedule,
  };
}

/**
 * 判断是否存在可向上选择的父级节点
 */
const hasParentNode = computed(() => {
  const matched = designer.state.matched;
  return matched.length > 1;
});

/**
 * 选择父节点（对标 TinyEngine selectParent）
 */
function handleSelectParentNode() {
  const currentId = designer.state.selectedNode?.id ?? 'root';
  const matched = designer.state.matched;
  const currentIndex = matched.findIndex((item: any) => item.id === currentId);
  if (currentIndex > 0) {
    const parentNode = matched[currentIndex - 1];
    if (parentNode && parentNode.id !== 'root') {
      designer.setSelectedNode(parentNode);
      return true;
    }
  }

  const data = findSchemaInfoById(pageSchema.schemas, currentId);
  if (!data) {
    return false;
  }
  const { parentSchema } = data;
  designer.setSelectedNode(parentSchema);
  return true;
}

function handleWindowResize() {
  if (canvasDrag.dragState.isDragging) {
    refreshEditRangeOffset();
  }
}

// 初始化函数，传入一个指向 Aigen 编辑范围的引用
function handleInit(aigenEditRangeRef: HTMLDivElement | null) {
  aigenEditRange = aigenEditRangeRef;
  scrollHandler = () => {
    if (canvasDrag.dragState.isDragging) {
      refreshEditRangeOffset();
    }
    scheduleSelectorStyle();
  };
  aigenEditRange?.addEventListener('scroll', scrollHandler);
  window.addEventListener('resize', handleWindowResize, { passive: true });

  useResizeObserver(aigenEditRangeRef, () => {
    if (canvasDrag.dragState.isDragging) {
      refreshEditRangeOffset();
    }
  });
  // 监听选中元素视窗变化，合并到单帧 rAF 更新高亮选框
  useResizeObserver(getSelectComponentElement, scheduleSelectorStyle);
  // 监听悬停元素视窗变化
  useResizeObserver(getHoverComponentElement, scheduleHoverStyle);
}

// 选中节点变化、模态框展开/收起或拖拽释放时，合并重算选框位置
watch(
  () => [
    designer.state.selectedNode?.id,
    designer.state.selectedNode?.id
      ? canvasModal?.isModalOpen(designer.state.selectedNode.id)
      : false,
    canvasDrag.dragState.isDragging,
  ],
  () => {
    domRevision.value++;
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
  // 统一清理观察者与事件监听，避免监听器泄漏
  cancelSelectorObserve();
  cancelHoverObserve();
  mutationObserver.disconnect();
  hoverMutationObserver.disconnect();
  clearDragListeners();
  stopTimedQuery();
  if (resizeStyleTimer !== null) {
    window.clearTimeout(resizeStyleTimer);
    resizeStyleTimer = null;
  }
  if (scrollHandler) {
    aigenEditRange?.removeEventListener('scroll', scrollHandler);
    scrollHandler = null;
  }
  window.removeEventListener('resize', handleWindowResize);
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
      !linkMode.isActive.value
    "
    ref="selectorRef"
    class="aigen-selected-widget z-999 pointer-events-none absolute"
    :class="`${selectorPosition} ${selectorTransition ? 'transition-all' : ''}`"
  >
    <div ref="actionBoxRef" class="aigen-widget-action-box">
      <div class="aigen-widget-action-item whitespace-nowrap">
        <!-- {{ designer.state.selectedNode?.type }} -->
        {{
          pluginManager.component.getConfigByType(
            designer.state.selectedNode?.type ?? '',
          )?.defaultSchema.label
        }}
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
          @click="handleSelectParentNode"
        >
          <AigenIcon name="icon--aigen--upward" />
        </div>
        <div
          title="复制"
          class="aigen-widget-action-item pointer-events-auto"
          @click="designer.handleDuplicate"
        >
          <AigenIcon name="icon--aigen--copy-all-outline-rounded" />
        </div>
        <div
          title="删除"
          class="aigen-widget-action-item pointer-events-auto"
          @click="designer.handleDelete"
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
      !linkMode.isActive.value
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
