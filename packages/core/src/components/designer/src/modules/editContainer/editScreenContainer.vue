<script lang="ts" setup>
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  watch,
  watchEffect,
} from 'vue';

import {
  MAX_SCALE,
  MIN_SCALE,
  useCanvasDrag,
  useDesignerContext,
  useElementDrag,
  useElementZoom,
  useStore,
} from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';
import { debounce, isPointerOutsideElement } from '@aigen-designer/utils';
import { useElementSize, useResizeObserver, watchOnce } from '@vueuse/core';

import CanvasBreadcrumb from './CanvasBreadcrumb.vue';
import CanvasModalDock from './CanvasModalDock.vue';
import { cancelCanvasDragOver } from './dragDropHelper';
import Toolbar from './toolbar.vue';

const { pageSchema, props } = useDesignerContext();

const editScreenContainerRef = ref<HTMLDivElement | null>(null);
const draggableElRef = ref<HTMLDivElement | null>(null);
const sizeBoxRef = ref<HTMLDivElement | null>(null);

const { disabledZoom, pressSpace } = useStore();
const { handleElementDrag, handleElementDragEnd, handleElementDragStart } =
  useElementDrag(editScreenContainerRef);
const { height, width } = useElementSize(editScreenContainerRef);
const { canvasScale, handleZoom } = useElementZoom(draggableElRef);
const AigenContextMenu = pluginManager.component.get('aigenContextMenu');
const canvasDrag = useCanvasDrag();

let cachedEditRangeEl: HTMLElement | null = null;
let edgeScrollRafId: null | number = null;
let pendingEdgeScrollClientY = 0;

function cancelEdgeScrollCheck() {
  if (edgeScrollRafId !== null) {
    cancelAnimationFrame(edgeScrollRafId);
    edgeScrollRafId = null;
  }
}

/**
 * 获取画布实际承担纵向滚动的容器（仅当 .aigen-edit-range 自身存在纵向溢出时才允许滚动，
 * 避免回退到外层 editScreenContainerRef 导致拖拽组件时整个画布上下移动）
 */
function getVerticalScrollTarget(): HTMLElement | null {
  if (!editScreenContainerRef.value) return null;
  if (!cachedEditRangeEl || !cachedEditRangeEl.isConnected) {
    cachedEditRangeEl = editScreenContainerRef.value.querySelector(
      '.aigen-edit-range',
    ) as HTMLElement | null;
  }
  if (
    cachedEditRangeEl &&
    cachedEditRangeEl.scrollHeight > cachedEditRangeEl.clientHeight
  ) {
    return cachedEditRangeEl;
  }
  return null;
}

/**
 * 拖拽边缘自适应平滑滚动（对标 TinyEngine smoothScroll，合并至 rAF 节流）
 */
function handleContainerDragOver(event: DragEvent) {
  if (!canvasDrag.isDragging.value) return;
  pendingEdgeScrollClientY = event.clientY;
  if (edgeScrollRafId !== null) return;

  edgeScrollRafId = requestAnimationFrame(() => {
    edgeScrollRafId = null;
    if (!canvasDrag.isDragging.value) return;
    const scrollTarget = getVerticalScrollTarget();
    if (!scrollTarget) {
      canvasDrag.stopSmoothScroll();
      return;
    }

    const rect = scrollTarget.getBoundingClientRect();
    const y = pendingEdgeScrollClientY - rect.top;
    const threshold = 40;

    if (y >= 0 && y < threshold) {
      canvasDrag.startSmoothScroll(scrollTarget, 'up', 25);
    } else if (y <= rect.height && rect.height - y < threshold) {
      canvasDrag.startSmoothScroll(scrollTarget, 'down', 25);
    } else {
      canvasDrag.stopSmoothScroll();
    }
  });
}

function handleContainerDragLeave(event: DragEvent) {
  if (!editScreenContainerRef.value) return;
  if (isPointerOutsideElement(editScreenContainerRef.value, event)) {
    cancelEdgeScrollCheck();
    cancelCanvasDragOver();
    canvasDrag.stopSmoothScroll();
    canvasDrag.clearDragOver();
  }
}

const draggableComputed = computed(() => {
  return pressSpace.value && props.draggable;
});

// 拖拽组件期间锁定外层视口滚动位置，防止浏览器原生四边自动滚动带偏画布
let lockedContainerScroll: null | { left: number; top: number } = null;

watch(
  () => canvasDrag.isDragging.value,
  (dragging) => {
    lockedContainerScroll =
      dragging && editScreenContainerRef.value
        ? {
            left: editScreenContainerRef.value.scrollLeft,
            top: editScreenContainerRef.value.scrollTop,
          }
        : null;
  },
);

function handleContainerScroll() {
  if (
    canvasDrag.isDragging.value &&
    !draggableComputed.value &&
    lockedContainerScroll &&
    editScreenContainerRef.value
  ) {
    editScreenContainerRef.value.scrollLeft = lockedContainerScroll.left;
    editScreenContainerRef.value.scrollTop = lockedContainerScroll.top;
  }
}

const CANVAS_VIEWPORT_EDGE_GAP = 20;
const DESKTOP_AUTO_FIT_BREAKPOINT = 1024;
const DESKTOP_VIRTUAL_MIN_WIDTH = 1200;

let contentRectWidth = 0;
let contentRectHeight = 0;
let containerWidth = 0;
let containerHeight = 0;
let lastLayoutKey = '';

const scrollBoxStyle = ref<{
  height?: string;
  width?: string;
}>({ height: '100%', width: '100%' });
const canvasBoxStyle = ref<{
  height?: string;
  transform?: string;
  width?: string;
}>({ height: '100%', width: '100%' });
const sizeBoxStyle = ref<{
  height?: string;
  width?: string;
}>({});

// 定义一个响应式引用，用于存储画布属性（宽度和高度）。
const getCanvasAttribute = shallowRef<{
  height: number;
  width: number;
}>({ height: 0, width: 0 });

function isDesktopCanvasMode(): boolean {
  const mode = pageSchema.canvas?.mode ?? 'desktop';
  return mode === 'desktop' || mode === 'pc';
}

function resolveEffectiveCanvasWidth(): number {
  if (getCanvasAttribute.value.width > 0) {
    return getCanvasAttribute.value.width;
  }
  if (
    isDesktopCanvasMode() &&
    contentRectWidth > 0 &&
    contentRectWidth < DESKTOP_AUTO_FIT_BREAKPOINT
  ) {
    return DESKTOP_VIRTUAL_MIN_WIDTH;
  }
  return contentRectWidth;
}

// 监听 `pageSchema` 中画布尺寸的变化，当变化时调用 `updateSizeBoxStyle` 函数。
watchEffect(updateSizeBoxStyle);

// 监听 `sizeBoxStyle` 的变化，DOM 更新后调用 `updateCanvasAttribute` 函数。
onMounted(() => {
  cachedEditRangeEl = editScreenContainerRef.value?.querySelector(
    '.aigen-edit-range',
  ) as HTMLElement | null;
  computedScale(true);
  watch(
    sizeBoxStyle,
    () => {
      nextTick(updateCanvasAttribute);
    },
    { immediate: true },
  );
});

onUnmounted(() => {
  cancelEdgeScrollCheck();
  cachedEditRangeEl = null;
});

// 更新 `getCanvasAttribute`，将当前画布元素的大小赋值给它。
function updateCanvasAttribute() {
  // 如果 `sizeBoxRef` 未定义，则退出函数。
  if (!sizeBoxRef.value) return;

  // 更新 `getCanvasAttribute`。
  getCanvasAttribute.value = {
    height: sizeBoxRef.value.clientHeight,
    width: sizeBoxRef.value.clientWidth,
  };
}

// 根据新的尺寸更新 `sizeBoxStyle`。
function updateSizeBoxStyle() {
  sizeBoxStyle.value = {
    height: pageSchema.canvas?.height ?? '0',
    width: pageSchema.canvas?.width ?? '0',
  };
}

// 初始化页面样式
watchOnce(width, updateScrollBoxStyle);

// 监听画布尺寸（外部传入的值）变化，自动调整缩放与滚动容器样式以保持设计区域适配
watch(getCanvasAttribute, (newVal, oldVal) => {
  if (newVal.width === oldVal.width && newVal.height === oldVal.height) {
    return;
  }
  computedScale(true);
});

// 监听画布模式切换（desktop / tablet / mobile），及时切换虚拟桌面基准宽度与缩放
watch(
  () => pageSchema.canvas?.mode,
  () => {
    computedScale(true);
  },
);

// 监听用户手动缩放或禁用缩放切换，及时重算虚拟桌面高度补偿与滚动容器尺寸
watch([canvasScale, disabledZoom], () => {
  updateScrollBoxStyle();
});

/**
 * 更新滚动容器和画布的样式。
 *
 * 根据 `disabledZoom` 的值，决定是否禁用画布的缩放功能，
 * 并相应地更新滚动容器和画布的样式。
 */
function updateScrollBoxStyle() {
  // 获取画布的宽度和高度，桌面端窄画布启用虚拟桌面宽度（1200px）避免挤压溢出
  const canvasWidth = resolveEffectiveCanvasWidth();
  const activeScale =
    !disabledZoom.value && canvasScale.value > 0 && canvasScale.value < 1
      ? canvasScale.value
      : 1;
  const canvasHeight =
    getCanvasAttribute.value.height ||
    (canvasWidth > contentRectWidth && activeScale < 1
      ? Math.round(contentRectHeight / activeScale)
      : contentRectHeight);

  // 更新滚动容器的样式，画布的尺寸和额外的宽度/高度
  const viewportW = width.value || containerWidth;
  const viewportH = height.value || containerHeight;
  const nextLayoutKey = `${viewportW}|${viewportH}|${canvasWidth}|${canvasHeight}|${props.draggable}`;
  if (nextLayoutKey === lastLayoutKey) {
    return;
  }
  lastLayoutKey = nextLayoutKey;

  scrollBoxStyle.value = props.draggable
    ? {
        height: `${viewportH + canvasHeight}px`, // 滚动容器高度
        width: `${viewportW + canvasWidth}px`, // 滚动容器宽度
      }
    : {
        height: `${viewportH}px`, // 滚动容器高度
        width: `${viewportW}px`, // 滚动容器宽度
      };

  // 更新画布的样式，使用实际的画布尺寸
  canvasBoxStyle.value = {
    height: `${canvasHeight}px`, // 画布高度
    width: `${canvasWidth}px`, // 画布宽度
  };

  // 调整滚动容器的位置，以适应更新后的样式
  setScroll();
}

/**
 * 设置滚动条位置到画布中心
 *
 * 此函数在下一个DOM更新循环后执行，确保所有DOM操作完成后再设置滚动位置。
 * 使用getCanvasAttribute.value获取画布的宽度和高度，如果未设置则使用contentRectWidth和contentRectHeight作为默认值。
 * 计算画布中心的水平和垂直坐标，然后将编辑屏幕容器的滚动位置设置到这些坐标上。
 */
function setScroll() {
  // 在下一个DOM更新循环后执行，确保所有DOM操作完成
  nextTick(() => {
    // 获取或计算画布宽度
    const canvasWidth = resolveEffectiveCanvasWidth();
    const activeScale =
      !disabledZoom.value && canvasScale.value > 0 && canvasScale.value < 1
        ? canvasScale.value
        : 1;
    // 获取或计算画布高度
    const canvasHeight =
      getCanvasAttribute.value.height ||
      (canvasWidth > contentRectWidth && activeScale < 1
        ? Math.round(contentRectHeight / activeScale)
        : contentRectHeight);

    // 计算画布中心的垂直坐标
    const scrollTop = canvasHeight / 2;
    // 计算画布中心的水平坐标
    const scrollLeft = canvasWidth / 2;

    // 将编辑屏幕容器的滚动位置设置到画布中心
    editScreenContainerRef.value?.scrollTo(scrollLeft, scrollTop);
  });
}

// 使用 ResizeObserver 监听editScreenContainerRef编辑屏幕容器尺寸变化
useResizeObserver(editScreenContainerRef, () => computedScale());
useResizeObserver(draggableElRef, () => computedScale());

const debounceUpdateScrollBoxStyle = debounce(updateScrollBoxStyle, 10);

function computedScale(immediate = false) {
  if (!editScreenContainerRef.value) return;
  const contentRect = editScreenContainerRef.value.getBoundingClientRect();
  if (contentRect.width <= 0 || contentRect.height <= 0) return;

  // 使用内容区尺寸，避免横向滚动条占用高度后造成上下预留间距与左右不一致
  const viewportWidth = width.value || contentRect.width;
  const viewportHeight = height.value || contentRect.height;

  containerWidth = contentRect.width;
  containerHeight = contentRect.height;
  // 画布四周保留一致的视口间距
  contentRectWidth = Math.max(0, viewportWidth - CANVAS_VIEWPORT_EDGE_GAP * 2);
  contentRectHeight = Math.max(
    0,
    viewportHeight - CANVAS_VIEWPORT_EDGE_GAP * 2,
  );

  // 如果画布缩放未被禁用
  if (!disabledZoom.value) {
    const explicitWidth = getCanvasAttribute.value.width;
    const effectiveWidth = resolveEffectiveCanvasWidth();

    if (explicitWidth === 0) {
      if (effectiveWidth > contentRectWidth && effectiveWidth > 0) {
        // 桌面端窄视口（< 1024px）：按虚拟 1200px 桌面宽度等比缩放并钳制在 [MIN_SCALE, 1]
        const fitScale = (contentRectWidth - 20) / effectiveWidth;
        canvasScale.value = Number(
          Math.min(1, Math.max(MIN_SCALE, fitScale)).toFixed(4),
        );
      } else {
        // 宽屏桌面原生 100% 铺满
        canvasScale.value = 1;
      }
    } else {
      // 计算画布应该缩放的比例，使其适应容器的宽度
      // 减去20是为了留出一定的边距，防止内容紧贴容器边缘
      const scaleW = (contentRectWidth - 20) / explicitWidth;

      // 计算画布应该缩放的比例，使其适应容器的高度
      // 使用||运算符确保不会除以0，如果getCanvasAttribute.value.height不存在或为0，则使用draggableElRef.value的clientHeight或默认为1
      const scaleH =
        contentRectHeight /
        (getCanvasAttribute.value.height ||
          draggableElRef.value?.clientHeight ||
          1);

      // 判断scaleW和scaleH哪个更接近于1，这通常意味着画布更接近于其原始大小
      const isScaleWCloserTo1 = Math.abs(scaleW - 1) < Math.abs(scaleH - 1);
      let scale = 1; // 初始化scale为1，表示无缩放

      // 如果scaleW更接近于1，则使用scaleW作为缩放比例
      isScaleWCloserTo1 ? (scale = scaleW) : (scale = scaleH);

      // 如果scaleW或scaleH小于1，意味着画布至少在某个方向上需要缩小以适应容器
      // 在这种情况下，选择两者中最小的一个作为scale，确保画布完全可见
      if (scaleW < 1 || scaleH < 1) {
        scale = Math.min(scaleW, scaleH);
      }

      // 使用统一的 MIN_SCALE / MAX_SCALE 钳制缩放比例（修复 scale <= 0.5 被静默忽略的缺陷）
      canvasScale.value = Number(
        Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale)).toFixed(4),
      );
    }
  }
  // 更新滚动区域的样式，根据新的容器尺寸和画布缩放
  if (immediate) {
    updateScrollBoxStyle();
  } else {
    debounceUpdateScrollBoxStyle();
  }
}
</script>
<template>
  <div class="relative flex h-full flex-col">
    <!-- 工具条 start  -->
    <Toolbar />
    <!-- 工具条 end  -->

    <div
      ref="editScreenContainerRef"
      class="aigen-edit-screen-container flex-1 overflow-auto overflow-y-hidden"
      :class="{ 'cursor-grab': draggableComputed }"
      :draggable="draggableComputed"
      @wheel.passive="handleZoom"
      @dragstart="handleElementDragStart($event, draggableComputed)"
      @drag="handleElementDrag($event, draggableComputed)"
      @dragend="handleElementDragEnd"
      @dragover="handleContainerDragOver"
      @dragleave="handleContainerDragLeave"
      @scroll="handleContainerScroll"
    >
      <div
        id="canvasContainer"
        class="flex items-center justify-center"
        :style="scrollBoxStyle"
      >
        <div ref="draggableElRef" class="transition-transform">
          <div
            :class="{ 'pointer-events-none': draggableComputed }"
            :style="canvasBoxStyle"
          >
            <component v-if="AigenContextMenu" :is="AigenContextMenu">
              <slot></slot>
            </component>
            <slot v-else></slot>
          </div>
        </div>
      </div>
    </div>

    <!-- 画布底部企业级状态栏：左侧全路径面包屑 + 右侧极简弹窗切换组 -->
    <div class="aigen-canvas-footer-bar">
      <div class="aigen-canvas-footer-bar__left">
        <CanvasBreadcrumb />
      </div>
      <CanvasModalDock />
    </div>

    <!-- 画布宽高计算盒子 start -->
    <div
      ref="sizeBoxRef"
      class="pointer-events-none absolute top-0"
      :style="sizeBoxStyle"
    ></div>
    <!-- 画布宽高计算盒子 end -->
  </div>
</template>
