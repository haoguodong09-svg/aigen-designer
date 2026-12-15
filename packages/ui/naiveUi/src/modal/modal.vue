<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import { computed, useAttrs, useSlots } from 'vue';

import { useModalAdapter } from '@aigen-designer/hooks';
import { NButton, NModal, NSpace } from 'naive-ui';

defineOptions({
  inheritAttrs: false,
});

const props = withDefaults(
  defineProps<{
    cancelText?: string;
    componentSchema?: ComponentSchema;
    defaultOpen?: boolean;
    footer?: boolean;
    hideConfirm?: boolean;
    okText?: string;
    width?: string;
  }>(),
  {
    cancelText: '关闭',
    componentSchema: () => ({
      type: 'modal',
    }),
    defaultOpen: false,
    footer: true,
    okText: '确定',
    width: undefined,
  },
);

const emit = defineEmits(['ok', 'close', 'update:modelValue']);
const attrs = useAttrs();
const slots = useSlots();

const {
  canvasModalDepth,
  canvasTeleportContainer,
  close,
  collapseInCanvas,
  confirmLoading,
  handleClose,
  handleOk,
  isCanvasDesignMode,
  isCanvasModalExpanded,
  isDesignerShell,
  isInteractiveCanvasMode,
  open,
  resolvedCancelText,
  resolvedFooter,
  resolvedMaskClosable,
  resolvedOkText,
  resolvedTitle,
  resolvedWidth,
  setConfirmLoading,
  setTitle,
  teleportContainer,
  toggle,
  updateModelValue,
  visible,
} = useModalAdapter({
  attrs,
  emit,
  props,
});

const getProps = computed<Record<string, any>>(() => {
  const {
    'data-aigen-id': _dataId,
    modelValue: _mv,
    ...restAttrs
  } = attrs as Record<string, any>;

  const runtimeWidth = resolvedWidth.value || '520px';
  return {
    ...restAttrs,
    class: isDesignerShell.value
      ? 'aigen-modal-n aigen-scoped'
      : [
          'aigen-modal-n-runtime aigen-scoped',
          isInteractiveCanvasMode.value ? 'aigen-n-modal-in-canvas' : '',
        ]
          .filter(Boolean)
          .join(' '),
    maskClosable: resolvedMaskClosable.value,
    preset: 'card',
    show: visible.value,
    style: {
      width: isDesignerShell.value ? props.width || '900px' : runtimeWidth,
    },
    title: resolvedTitle.value,
    to:
      isInteractiveCanvasMode.value && teleportContainer.value
        ? teleportContainer.value
        : undefined,
  };
});

const children = computed(() => props.componentSchema?.children ?? []);
const headerSlotNodes = computed(
  () => props.componentSchema?.slots?.header ?? [],
);
const footerSlotNodes = computed(
  () => props.componentSchema?.slots?.footer ?? [],
);
const hasHeaderSlot = computed(() =>
  Boolean(slots.header || props.componentSchema?.slots?.header),
);
const hasFooterSlot = computed(() =>
  Boolean(slots.footer || props.componentSchema?.slots?.footer),
);

defineExpose({
  close,
  open,
  setConfirmLoading,
  setTitle,
  toggle,
});
</script>

<template>
  <!-- 画布设计态：展开态通过 Teleport 挂载到 .aigen-edit-range 并按嵌套深度逐层叠放 -->
  <Teleport
    v-if="isCanvasDesignMode && isCanvasModalExpanded"
    :to="canvasTeleportContainer"
    :disabled="!canvasTeleportContainer"
  >
    <div
      :data-aigen-id="attrs['data-aigen-id']"
      class="aigen-canvas-modal-backdrop"
      :style="{ zIndex: 50 + Math.max(0, canvasModalDepth) }"
    >
      <div
        data-aigen-modal-card
        class="aigen-canvas-modal-card"
        :style="{ width: resolvedWidth || '520px' }"
      >
        <div class="aigen-canvas-modal-header">
          <div class="aigen-canvas-modal-title">
            <slot v-if="hasHeaderSlot" name="header">
              <slot
                v-for="node in headerSlotNodes"
                name="node"
                :component-schema="node"
              ></slot>
            </slot>
            <span v-else>{{ resolvedTitle || '模态框' }}</span>
          </div>
          <button
            type="button"
            class="aigen-canvas-modal-close"
            title="在画布中收起弹窗（可在大纲树重新展开）"
            @click.stop="collapseInCanvas"
          >
            ×
          </button>
        </div>
        <div class="aigen-canvas-modal-body aigen-scoped">
          <slot>
            <slot name="edit-node">
              <template v-if="children.length > 0">
                <slot
                  v-for="node in children"
                  name="node"
                  :component-schema="node"
                ></slot>
              </template>
            </slot>
          </slot>
        </div>
        <div v-if="hasFooterSlot" class="aigen-canvas-modal-footer">
          <slot name="footer">
            <slot
              v-for="node in footerSlotNodes"
              name="node"
              :component-schema="node"
            ></slot>
          </slot>
        </div>
        <div v-else-if="resolvedFooter" class="aigen-canvas-modal-footer">
          <NSpace justify="end">
            <NButton>{{ resolvedCancelText }}</NButton>
            <NButton v-if="!props.hideConfirm" type="primary">
              {{ resolvedOkText }}
            </NButton>
          </NSpace>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- 画布设计态收起态：零占位隐藏，避免遮挡底层页面组件 -->
  <span
    v-else-if="isCanvasDesignMode"
    :data-aigen-id="attrs['data-aigen-id']"
    style="display: none"
    aria-hidden="true"
  ></span>

  <!-- 运行态 / 交互演练态 / 设计器内置弹窗壳 -->
  <NModal v-else v-bind="getProps" @update:show="updateModelValue">
    <template v-if="hasHeaderSlot" #header>
      <slot name="header">
        <slot
          v-for="node in headerSlotNodes"
          name="node"
          :component-schema="node"
        ></slot>
      </slot>
    </template>
    <div class="aigen-modal-main">
      <slot>
        <slot name="edit-node">
          <template v-if="children.length > 0">
            <slot
              v-for="node in children"
              name="node"
              :component-schema="node"
            ></slot>
          </template>
        </slot>
      </slot>
    </div>

    <div v-if="hasFooterSlot" class="aigen-modal-footer">
      <slot name="footer">
        <slot
          v-for="node in footerSlotNodes"
          name="node"
          :component-schema="node"
        ></slot>
      </slot>
    </div>
    <div v-else-if="resolvedFooter" class="aigen-modal-footer">
      <NSpace justify="end">
        <NButton @click="handleClose">{{ resolvedCancelText }}</NButton>
        <NButton
          v-if="!props.hideConfirm"
          :loading="confirmLoading"
          type="primary"
          @click="handleOk"
        >
          {{ resolvedOkText }}
        </NButton>
      </NSpace>
    </div>
  </NModal>
</template>
