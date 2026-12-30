<script lang="ts" setup>
import { computed, nextTick, ref } from 'vue';

import { AigenIcon, AigenTooltip } from '@aigen-designer/base-ui';
import {
  useDesignerContext,
  useLinkMode,
  useStore,
} from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';

const Select = pluginManager.component.get('select');

const { canvasScale, disabledZoom, showEventBadges } = useStore();
const designer = useDesignerContext();
const linkMode = useLinkMode();
const pageSchema = designer.pageSchema;
const revoke = designer.revoke;

const deviceOptions = [
  {
    icon: 'icon--aigen--computer-outline-rounded',
    key: 'desktop',
    title: 'pc',
  },
  {
    icon: 'icon--aigen--tablet-android-outline-rounded',
    key: 'tablet',
    title: '平板',
  },
  {
    icon: 'icon--aigen--phone-iphone-outline-sharp',
    key: 'mobile',
    title: '手机',
  },
];

const actionOptions = computed(() => {
  return [
    {
      icon: 'icon--aigen--trash',
      on: requestReset,
      title: '清空',
    },
    {
      disabled: revoke.recordList.value.length === 0,
      divider: true,
      icon: 'icon--aigen--undo',
      on: handleUndo,
      title: '撤销',
    },
    {
      disabled: revoke.undoList.value.length === 0,
      icon: 'icon--aigen--redo',
      on: handleRedo,
      title: '重做',
    },
    {
      divider: true,
      icon: 'icon--aigen--account-tree-outline-rounded',
      isActive: () => linkMode.isActive.value,
      on: () => linkMode.toggle(),
      title: '关联模式（快捷键 L）',
    },
    {
      icon: 'icon--behavior--thunderbolt',
      isActive: () => showEventBadges.value,
      on: () => {
        showEventBadges.value = !showEventBadges.value;
      },
      title: showEventBadges.value
        ? '关闭画布行为角标透视'
        : '行为透视：在画布上临时显示所有事件/联动角标',
    },
    {
      divider: true,
      icon: 'icon--aigen--eye',
      on: designer.preview,
      show: () => designer.props.hiddenHeader,
      title: '预览',
    },
    {
      icon: 'icon--aigen--save-outline-rounded',
      on: designer.save,
      show: () => designer.props.hiddenHeader,
      title: '保存',
    },
  ];
});

// 兼容旧数据的映射关系
const legacyModeMap = {
  mobile: 'mobile',
  pad: 'tablet',
  pc: 'desktop',
} as const;

const canvasConfigs: Record<
  'desktop' | 'mobile' | 'pad' | 'pc' | 'tablet',
  { mode?: 'desktop' | 'mobile' | 'tablet'; width?: string }
> = {
  desktop: {},
  mobile: {
    mode: 'mobile',
    width: '390px',
  },
  // 保留旧配置以兼容旧数据
  pad: {
    mode: 'tablet',
    width: '780px',
  },
  pc: {
    mode: 'desktop',
  },
  tablet: {
    mode: 'tablet',
    width: '780px',
  },
};

// 规范化模式值，将旧模式枚举转换为新模式枚举
function normalizeMode(
  mode: string | undefined,
): 'desktop' | 'mobile' | 'tablet' {
  if (!mode) return 'desktop';

  // 如果是旧模式枚举，转换为新模式枚举
  if (mode in legacyModeMap) {
    return legacyModeMap[mode as keyof typeof legacyModeMap];
  }

  // 如果已经是新模式枚举，直接返回
  if (['desktop', 'mobile', 'tablet'].includes(mode)) {
    return mode as 'desktop' | 'mobile' | 'tablet';
  }

  // 默认返回 desktop
  return 'desktop';
}

const selectedKey = computed({
  get() {
    const currentMode = pageSchema.canvas?.mode;
    return normalizeMode(currentMode);
  },
  set(type: string) {
    designer.handleToggleDeviceMode(type);
    // 展开为新对象后再赋值，避免直接引用共享配置对象造成相互污染
    pageSchema.canvas = {
      ...canvasConfigs[type as keyof typeof canvasConfigs],
    };
  },
});

const canvasScaleComuted = computed({
  get() {
    return `${(canvasScale.value * 100).toFixed(0)}%`;
  },
  set(value) {
    const percentage = Number.parseFloat(value);
    canvasScale.value = percentage / 100;
  },
});

const canvasScaleOptions = [
  {
    label: '60%',
    value: '60%',
  },
  {
    label: '80%',
    value: '80%',
  },
  {
    label: '100%',
    value: '100%',
  },
  {
    label: '120%',
    value: '120%',
  },
  {
    label: '140%',
    value: '140%',
  },
];

function isShow(show: any) {
  // show属性为function类型则执行
  if (typeof show === 'function') {
    return show();
  }

  return true;
}

/**
 * 重置页面数据前先做二次确认，避免误触清空画布
 */
const showResetConfirm = ref(false);
const resetCancelButtonRef = ref<HTMLButtonElement | null>(null);
let previousFocusEl: HTMLElement | null = null;

function restoreFocus() {
  const target = previousFocusEl;
  previousFocusEl = null;
  target?.focus?.();
}

function requestReset() {
  previousFocusEl =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  showResetConfirm.value = true;
  nextTick(() => resetCancelButtonRef.value?.focus());
}

function cancelReset() {
  if (!showResetConfirm.value) return;
  showResetConfirm.value = false;
  restoreFocus();
}

function confirmReset() {
  showResetConfirm.value = false;
  try {
    designer.reset();
  } finally {
    restoreFocus();
  }
}

function handleResetDialogKeydown(event: KeyboardEvent) {
  event.stopPropagation();
  if (event.key === 'Escape') {
    event.preventDefault();
    cancelReset();
    return;
  }
  if (event.key !== 'Tab') return;

  const dialog = event.currentTarget as HTMLElement | null;
  const buttons = Array.from(
    dialog?.querySelectorAll<HTMLElement>('button') ?? [],
  );
  if (buttons.length === 0) return;
  const first = buttons[0];
  const last = buttons[buttons.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function handleUndo() {
  revoke.undo();
}

/**
 * 重做操作
 */
function handleRedo() {
  revoke.redo();
}

/**
 * 设置画布宽高
 * @param type
 */
function handleSetCanvas(type: string) {
  designer.handleToggleDeviceMode(type);
  selectedKey.value = type;
}
</script>
<template>
  <!-- 工具条 start  -->
  <div class="aigen-edit-toolbar flex items-center justify-between px-2">
    <!-- 操作按钮 start  -->
    <div class="flex h-full flex-1 items-center">
      <template v-for="(action, index) in actionOptions" :key="index">
        <div
          v-if="action.divider && isShow(action.show)"
          class="aigen-divider"
        ></div>
        <AigenTooltip :content="action.title">
          <div
            v-if="isShow(action.show)"
            class="aigen-action-item h-90% px-10px flex cursor-pointer items-center text-base"
            :class="{
              disabled: action.disabled,
              'aigen-action-item--active': Boolean(action.isActive?.()),
            }"
            @click="action.on"
          >
            <AigenIcon :name="action.icon" />
          </div>
        </AigenTooltip>
      </template>
    </div>
    <!-- 操作按钮 end  -->

    <div class="flex h-full flex-1 items-center justify-end">
      <!-- 缩放操作 start  -->
      <div v-if="!disabledZoom" class="ml-12px flex items-center">
        <div class="pr-8px w-82px cursor-pointer">
          <Select
            v-model:value="canvasScaleComuted"
            :options="canvasScaleOptions"
            size="small"
          />
        </div>
      </div>
      <!-- 缩放操作 end  -->
      <!-- 画布类型切换 start -->
      <div
        class="aigen-device h-28px p-2px flex items-center gap-1 rounded-md border"
      >
        <template v-for="item in deviceOptions" :key="item.key">
          <div
            :title="item.title"
            class="aigen-device-item rounded-$aigen-radius flex h-full cursor-pointer items-center px-1 text-base transition-colors"
            :class="{ checked: item.key === selectedKey }"
            @click="handleSetCanvas(item.key)"
          >
            <AigenIcon :name="item.icon" />
          </div>
        </template>
      </div>
      <!-- 画布类型切换 end -->
    </div>
  </div>
  <!-- 工具条 end  -->
  <Teleport to="body">
    <div
      v-if="showResetConfirm"
      class="aigen-leave-confirm-mask"
      @click.self="cancelReset"
    >
      <div
        class="aigen-leave-confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="aigen-reset-confirm-title"
        aria-describedby="aigen-reset-confirm-content"
        @keydown="handleResetDialogKeydown"
      >
        <div id="aigen-reset-confirm-title" class="aigen-leave-confirm-title">
          清空画布
        </div>
        <div
          id="aigen-reset-confirm-content"
          class="aigen-leave-confirm-content"
        >
          确定要清空当前画布吗？页面中的组件、变量、方法、联动规则与样式将被重置，可通过撤销恢复。
        </div>
        <div class="aigen-leave-confirm-actions">
          <button
            ref="resetCancelButtonRef"
            type="button"
            class="aigen-leave-confirm-btn"
            @click="cancelReset"
          >
            取消
          </button>
          <button
            type="button"
            class="aigen-leave-confirm-btn is-danger"
            @click="confirmReset"
          >
            确认清空
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
<style scoped>
/* 「关联」开关激活态高亮 */
.aigen-action-item--active {
  color: var(--aigen-primary);
  background: var(--aigen-primary-faded);
}
</style>
