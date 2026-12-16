<script lang="ts" setup>
import type { PreviewViewport } from '@aigen-designer/preview';
import type { PageSchema } from '@aigen-designer/types';

import { computed, nextTick, onUnmounted, ref, shallowRef } from 'vue';

import { useDesignerContext } from '@aigen-designer/hooks';
import {
  AigenPreviewStage,
  hasActiveRuntimeOverlay,
  isEditableFocusTarget,
  normalizePreviewViewport,
} from '@aigen-designer/preview';
import { deepClone } from '@aigen-designer/utils';

import { AigenBuilder } from '../../../../builder';
import { usePreviewRuntime } from '../../../../preview/usePreviewRuntime';

const props = withDefaults(
  defineProps<{
    hideConfirm?: boolean;
    width?: string;
  }>(),
  {
    width: '900px',
  },
);

const { pageSchema, props: designerProps } = useDesignerContext();

// 同页全视口降级预览状态（未配置 previewUrl 时使用）
const visible = ref(false);
const overlayRootRef = ref<HTMLElement | null>(null);
const previewSchema = shallowRef<null | PageSchema>(null);

const {
  builderRef,
  clearRuntimeInspectionData,
  handleBuilderChange,
  handleBuilderReady,
  handleDebugModeChange,
  handleReadonlyChange,
  handleValidate,
  hasForms,
  isDebugMode,
  isReadonly,
  liveFormData,
  pageVars,
  renderKey,
  resetRuntime,
  validationState,
} = usePreviewRuntime({
  isActive: visible,
  previewSchema,
});

let previousBodyOverflow: null | string = null;
let previousActiveElement: HTMLElement | null = null;

const initialViewport = computed<PreviewViewport>(() =>
  normalizePreviewViewport(
    previewSchema.value?.canvas?.mode ?? designerProps.canvasMode,
  ),
);

function lockBodyScroll() {
  if (typeof document === 'undefined') return;
  if (previousBodyOverflow === null) {
    previousBodyOverflow = document.body.style.overflow;
  }
  document.body.style.overflow = 'hidden';
}

function restoreBodyScroll() {
  if (typeof document === 'undefined' || previousBodyOverflow === null) return;
  document.body.style.overflow = previousBodyOverflow;
  previousBodyOverflow = null;
}

function handleEscapeKey(event: KeyboardEvent) {
  if (!visible.value || event.key !== 'Escape') return;
  if (isEditableFocusTarget() || hasActiveRuntimeOverlay()) return;
  event.stopPropagation();
  handleClose();
}

function handleOpen() {
  if (typeof document !== 'undefined') {
    previousActiveElement =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  }
  isReadonly.value = false;
  isDebugMode.value = false;
  resetRuntime(deepClone(pageSchema));
  visible.value = true;
  lockBodyScroll();
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', handleEscapeKey, { capture: true });
  }
  void nextTick(() => {
    overlayRootRef.value?.focus({ preventScroll: true });
  });
}

function handleClose() {
  visible.value = false;
  isDebugMode.value = false;
  clearRuntimeInspectionData();
  restoreBodyScroll();
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleEscapeKey, { capture: true });
  }
  if (previousActiveElement?.isConnected) {
    previousActiveElement.focus({ preventScroll: true });
  }
  previousActiveElement = null;
}

function handleReset() {
  resetRuntime(deepClone(pageSchema));
}

onUnmounted(() => {
  restoreBodyScroll();
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleEscapeKey, { capture: true });
  }
  previousActiveElement = null;
});

defineExpose({
  handleClose,
  handleOpen,
});
</script>

<template>
  <Teleport to="body">
    <Transition name="aigen-preview-fade">
      <div
        v-if="visible"
        ref="overlayRootRef"
        class="aigen-preview-overlay-root"
        tabindex="-1"
      >
        <AigenPreviewStage
          :canvas-padding="designerProps.canvasPadding"
          :form-data="liveFormData"
          :has-forms="hasForms"
          :hide-confirm="props.hideConfirm"
          :initial-viewport="initialViewport"
          :page-vars="pageVars"
          :schema="previewSchema"
          :standalone="false"
          :title="designerProps.title || '页面预览'"
          :validation-state="validationState"
          @close="handleClose"
          @debug-mode-change="handleDebugModeChange"
          @readonly-change="handleReadonlyChange"
          @reset="handleReset"
          @validate="handleValidate"
        >
          <AigenBuilder
            v-if="previewSchema"
            :key="renderKey"
            ref="builderRef"
            :page-schema="previewSchema"
            :readonly="isReadonly"
            @change="handleBuilderChange"
            @ready="handleBuilderReady"
          />
        </AigenPreviewStage>
      </div>
    </Transition>
  </Teleport>
</template>
