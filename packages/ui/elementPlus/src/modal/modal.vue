<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import { computed, useAttrs, useSlots } from 'vue';

import { useModalAdapter } from '@aigen-designer/hooks';
import { ElButton, ElDialog } from 'element-plus';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
});

const props = withDefaults(
  defineProps<{
    cancelButtonProps?: Record<string, any>;
    cancelText?: null | string;
    componentSchema?: ComponentSchema;
    defaultOpen?: boolean;
    destroyOnClose?: boolean;
    footer?: boolean;
    hideCancel?: boolean;
    hideConfirm?: boolean;
    okButtonProps?: Record<string, any>;
    okText?: null | string;
    open?: boolean;
    showCancel?: boolean;
    showOk?: boolean;
    visible?: boolean;
    width?: string;
  }>(),
  {
    cancelButtonProps: undefined,
    cancelText: '关闭',
    componentSchema: () => ({
      type: 'modal',
    }),
    defaultOpen: undefined,
    destroyOnClose: undefined,
    footer: true,
    hideCancel: undefined,
    hideConfirm: undefined,
    okButtonProps: undefined,
    okText: '确定',
    open: undefined,
    showCancel: undefined,
    showOk: undefined,
    visible: undefined,
    width: undefined,
  },
);

const emits = defineEmits([
  'ok',
  'close',
  'afterClose',
  'update:modelValue',
  'update:open',
]);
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
  resolvedCancelButtonProps,
  resolvedCancelText,
  resolvedFooter,
  resolvedMaskClosable,
  resolvedOkButtonProps,
  resolvedOkText,
  resolvedShowCancel,
  resolvedShowFooter,
  resolvedShowOk,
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
  emit: emits,
  props,
  slots,
});

const resolvedDestroyOnClose = computed(() => {
  if (props.destroyOnClose !== undefined) {
    return props.destroyOnClose;
  }
  const attrVal = attrs.destroyOnClose ?? attrs['destroy-on-close'];
  if (typeof attrVal === 'boolean') {
    return attrVal;
  }
  const schemaVal =
    props.componentSchema?.props?.destroyOnClose ??
    props.componentSchema?.props?.['destroy-on-close'];
  if (typeof schemaVal === 'boolean') {
    return schemaVal;
  }
  return true;
});

function handleAfterClose() {
  const propAfterClose = (attrs as Record<string, any>).afterClose;
  if (typeof propAfterClose === 'function') {
    propAfterClose();
  }
  emits('afterClose');
}

const getProps = computed<Record<string, any>>(() => {
  const {
    afterClose: _afterClose,
    'cancel-button-props': _cancelBtnPropsKebab,
    'cancel-text': _cancelTextKebab,
    cancelButtonProps: _cancelBtnProps,
    cancelText: _cancelText,
    'data-aigen-id': _dataId,
    'destroy-on-close': _destroyKebab,
    destroyOnClose: _destroyCamel,
    'hide-cancel': _hideCancelKebab,
    'hide-confirm': _hideConfirmKebab,
    hideCancel: _hideCancel,
    hideConfirm: _hideConfirm,
    modelValue: _mv,
    'ok-button-props': _okBtnPropsKebab,
    'ok-text': _okTextKebab,
    okButtonProps: _okBtnProps,
    okText: _okText,
    onAfterClose: _onAfterClose,
    open: _open,
    'show-cancel': _showCancelKebab,
    'show-ok': _showOkKebab,
    showCancel: _showCancel,
    showOk: _showOk,
    visible: _visible,
    ...restAttrs
  } = stripInternalWrapperAttrs(attrs);

  const interactiveTarget = isInteractiveCanvasMode.value
    ? teleportContainer.value
    : undefined;

  return {
    ...restAttrs,
    'append-to': interactiveTarget || 'body',
    'append-to-body': !isInteractiveCanvasMode.value,
    class: isDesignerShell.value
      ? 'aigen-el-modal aigen-scoped aigen-render-scope'
      : 'aigen-el-modal-runtime aigen-scoped aigen-render-scope',
    'close-on-click-modal': resolvedMaskClosable.value,
    'destroy-on-close': resolvedDestroyOnClose.value,
    'modal-class': isInteractiveCanvasMode.value
      ? 'aigen-el-modal-overlay'
      : undefined,
    modelValue: visible.value,
    title: resolvedTitle.value,
    width: resolvedWidth.value,
  };
});

const children = computed(() => props.componentSchema?.children ?? []);
const headerSlotNodes = computed(
  () =>
    props.componentSchema?.slots?.header ??
    props.componentSchema?.slots?.title ??
    [],
);
const footerSlotNodes = computed(
  () => props.componentSchema?.slots?.footer ?? [],
);
const hasHeaderSlot = computed(() =>
  Boolean(
    slots.header ||
      slots.title ||
      props.componentSchema?.slots?.header ||
      props.componentSchema?.slots?.title,
  ),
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
      :style="{ zIndex: 1010 + Math.max(0, canvasModalDepth) }"
    >
      <div
        data-aigen-modal-card
        class="aigen-canvas-modal-card"
        :style="{ width: resolvedWidth || '520px' }"
      >
        <div class="aigen-canvas-modal-header">
          <div class="aigen-canvas-modal-title">
            <template v-if="hasHeaderSlot">
              <slot v-if="slots.header" name="header"></slot>
              <slot v-else-if="slots.title" name="title"></slot>
              <template v-else>
                <slot
                  v-for="node in headerSlotNodes"
                  name="node"
                  :component-schema="node"
                ></slot>
              </template>
            </template>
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
        <div class="aigen-canvas-modal-body aigen-scoped aigen-render-scope">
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
          <div class="aigen-el-modal-footer">
            <ElButton
              v-if="resolvedShowCancel"
              v-bind="resolvedCancelButtonProps"
            >
              {{ resolvedCancelText }}
            </ElButton>
            <ElButton
              v-if="resolvedShowOk"
              type="primary"
              v-bind="resolvedOkButtonProps"
            >
              {{ resolvedOkText }}
            </ElButton>
          </div>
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
  <ElDialog
    v-else
    v-bind="getProps"
    @closed="handleAfterClose"
    @update:model-value="updateModelValue"
  >
    <template v-if="hasHeaderSlot" #header>
      <slot v-if="slots.header" name="header"></slot>
      <slot v-else-if="slots.title" name="title"></slot>
      <template v-else>
        <slot
          v-for="node in headerSlotNodes"
          name="node"
          :component-schema="node"
        ></slot>
      </template>
    </template>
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
    <template v-if="resolvedShowFooter" #footer>
      <div class="aigen-el-modal-footer">
        <slot v-if="hasFooterSlot" name="footer">
          <slot
            v-for="node in footerSlotNodes"
            name="node"
            :component-schema="node"
          ></slot>
        </slot>
        <template v-else>
          <ElButton
            v-if="resolvedShowCancel"
            v-bind="resolvedCancelButtonProps"
            @click="handleClose"
          >
            {{ resolvedCancelText }}
          </ElButton>
          <ElButton
            v-if="resolvedShowOk"
            :loading="confirmLoading"
            type="primary"
            v-bind="resolvedOkButtonProps"
            @click="handleOk"
          >
            {{ resolvedOkText }}
          </ElButton>
        </template>
      </div>
    </template>
  </ElDialog>
</template>
