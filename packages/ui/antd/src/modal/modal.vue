<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import { computed, useAttrs, useSlots } from 'vue';

import { useModalAdapter } from '@aigen-designer/hooks';
import { Button, Modal, Space, version } from 'ant-design-vue';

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
    fixedHeight?: boolean;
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
    fixedHeight: true,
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
const versionArray = version.split('.');
const firstNumber = Number.parseInt(versionArray[0]);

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

const designerDialogStyle = {
  bottom: '30px',
  left: '150px',
  minHeight: '500px',
  minWidth: '700px',
  position: 'absolute',
  right: '150px',
  top: '56px',
  width: 'auto',
};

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

const getProps = computed<Record<string, any>>(() => {
  const {
    afterClose: propAfterClose,
    'cancel-button-props': _cancelBtnKebab,
    cancelButtonProps: _cancelBtnCamel,
    'data-aigen-id': _dataId,
    'destroy-on-close': _destroyKebab,
    destroyOnClose: _destroyCamel,
    'hide-cancel': _hideCancelKebab,
    'hide-confirm': _hideConfirmKebab,
    hideCancel: _hideCancelCamel,
    hideConfirm: _hideConfirmCamel,
    modelValue: _mv,
    'ok-button-props': _okBtnKebab,
    okButtonProps: _okBtnCamel,
    onAfterClose: _onAfterClose,
    open: _open,
    'show-cancel': _showCancelKebab,
    'show-ok': _showOkKebab,
    showCancel: _showCancelCamel,
    showOk: _showOkCamel,
    visible: _visible,
    ...restAttrs
  } = stripInternalWrapperAttrs(attrs);

  const handleAfterClose = () => {
    if (typeof propAfterClose === 'function') {
      propAfterClose();
    }
    emits('afterClose');
  };

  const baseProps: Record<string, any> = {
    ...restAttrs,
    afterClose: handleAfterClose,
    confirmLoading: confirmLoading.value,
    destroyOnClose: resolvedDestroyOnClose.value,
    footer: null,
    maskClosable: resolvedMaskClosable.value,
    'onUpdate:open': updateModelValue,
    'onUpdate:visible': updateModelValue,
    open: visible.value,
    title: resolvedTitle.value,
    visible: firstNumber > 3 ? undefined : visible.value,
  };

  if (isDesignerShell.value) {
    return {
      ...baseProps,
      // ant-design-vue 4.2.6 仍使用 bodyStyle，不存在 React antd 5.10 的 styles.body prop
      bodyStyle: {
        height: props.fixedHeight ? 'calc(100vh - 108px)' : 'auto',
        padding: 0,
      },
      dialogStyle: designerDialogStyle,
      style: props.fixedHeight ? 'top:20px' : '',
      wrapClassName: 'aigen-modal-ant',
    };
  }

  return {
    ...baseProps,
    bodyStyle: { padding: 0 },
    getContainer: isInteractiveCanvasMode.value
      ? () => teleportContainer.value || false
      : undefined,
    // 禁用依赖 vc-motion JS/rAF 状态机的缩放与淡入过渡，改由 index.less 纯 CSS keyframes 淡入，
    // 根除快速开关或后台节流时 ant-zoom-enter-start 停留在 opacity: 0 及进出场 class 叠加
    maskTransitionName: '',
    transitionName: '',
    width: resolvedWidth.value,
    wrapClassName: isInteractiveCanvasMode.value
      ? 'aigen-modal-ant aigen-modal-runtime aigen-modal-in-canvas-wrap'
      : 'aigen-modal-ant aigen-modal-runtime',
  };
});

const children = computed(() => props.componentSchema?.children ?? []);
const titleSlotNodes = computed(
  () => props.componentSchema?.slots?.title ?? [],
);
const footerSlotNodes = computed(
  () => props.componentSchema?.slots?.footer ?? [],
);
const hasTitleSlot = computed(() =>
  Boolean(slots.title || props.componentSchema?.slots?.title),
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
            <slot v-if="hasTitleSlot" name="title">
              <slot
                v-for="item in titleSlotNodes"
                name="node"
                :component-schema="item"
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
        <div class="aigen-canvas-modal-body aigen-scoped aigen-render-scope">
          <slot>
            <slot name="edit-node">
              <slot
                v-for="item in children"
                name="node"
                :component-schema="item"
              ></slot>
            </slot>
          </slot>
        </div>
        <div v-if="hasFooterSlot" class="aigen-canvas-modal-footer">
          <slot name="footer">
            <slot
              v-for="item in footerSlotNodes"
              name="node"
              :component-schema="item"
            ></slot>
          </slot>
        </div>
        <div
          v-else-if="resolvedShowFooter && resolvedFooter"
          class="aigen-canvas-modal-footer"
        >
          <Space align="end">
            <Button
              v-if="resolvedShowCancel"
              v-bind="resolvedCancelButtonProps"
            >
              {{ resolvedCancelText }}
            </Button>
            <Button
              v-if="resolvedShowOk"
              type="primary"
              v-bind="resolvedOkButtonProps"
            >
              {{ resolvedOkText }}
            </Button>
          </Space>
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
  <Modal v-else v-bind="getProps">
    <template v-if="hasTitleSlot" #title>
      <slot name="title">
        <slot
          v-for="item in titleSlotNodes"
          name="node"
          :component-schema="item"
        ></slot>
      </slot>
    </template>
    <div class="aigen-modal-main aigen-scoped aigen-render-scope">
      <slot>
        <slot name="edit-node">
          <slot
            v-for="item in children"
            name="node"
            :component-schema="item"
          ></slot>
        </slot>
      </slot>
    </div>
    <div v-if="hasFooterSlot" class="aigen-modal-footer">
      <slot name="footer">
        <slot
          v-for="item in footerSlotNodes"
          name="node"
          :component-schema="item"
        ></slot>
      </slot>
    </div>
    <div
      v-else-if="resolvedShowFooter && resolvedFooter"
      class="aigen-modal-footer"
    >
      <Space align="end">
        <Button
          v-if="resolvedShowCancel"
          v-bind="resolvedCancelButtonProps"
          @click="handleClose"
        >
          {{ resolvedCancelText }}
        </Button>
        <Button
          v-if="resolvedShowOk"
          :loading="confirmLoading"
          type="primary"
          v-bind="resolvedOkButtonProps"
          @click="handleOk"
        >
          {{ resolvedOkText }}
        </Button>
      </Space>
    </div>
  </Modal>
</template>
