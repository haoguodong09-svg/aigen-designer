<script lang="ts" setup>
import type { ActivitybarModel } from '@aigen-designer/types';

import { computed, nextTick, ref, shallowRef, watch } from 'vue';

import { AigenIcon, AigenTooltip } from '@aigen-designer/base-ui';
import { pluginManager } from '@aigen-designer/manager';

defineOptions({
  name: 'AigenActivityBar',
});
const activityBars = computed(() => {
  return pluginManager.panel.activityBars.value
    .filter((item) => item.visible)
    .sort((a, b) => {
      return a.sort! - b.sort!;
    });
});

const activityBarCheckedIndex = ref<null | number>(0);

const sidebarComponent = shallowRef<any>(null);
const sidebarRef = ref<any>(null);
const pendingLeaveAction = ref<(() => void) | null>(null);
const cancelButtonRef = ref<HTMLButtonElement | null>(null);
let previousFocusEl: HTMLElement | null = null;
// 空列表保护：无 activityBar 时不取第一个元素的 component，避免崩溃
sidebarComponent.value = activityBars.value[0]?.component ?? null;

function restoreFocus() {
  const target = previousFocusEl;
  previousFocusEl = null;
  if (target && typeof target.focus === 'function') {
    target.focus();
  }
}

function requestPanelLeave(action: () => void) {
  if (
    typeof sidebarRef.value?.hasUnsavedChanges === 'function' &&
    sidebarRef.value.hasUnsavedChanges()
  ) {
    if (!pendingLeaveAction.value) {
      previousFocusEl =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    }
    pendingLeaveAction.value = action;
    nextTick(() => cancelButtonRef.value?.focus());
    return;
  }
  action();
}

function cancelPanelLeave() {
  const hadDialog = Boolean(pendingLeaveAction.value);
  pendingLeaveAction.value = null;
  if (hadDialog) restoreFocus();
}

function confirmPanelLeave() {
  const action = pendingLeaveAction.value;
  pendingLeaveAction.value = null;
  try {
    action?.();
  } finally {
    restoreFocus();
  }
}

function handleDialogKeydown(event: KeyboardEvent) {
  event.stopPropagation();
  if (event.key === 'Escape') {
    event.preventDefault();
    cancelPanelLeave();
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

function handleClick(item: ActivitybarModel, index: number) {
  if (activityBarCheckedIndex.value === index) {
    requestPanelLeave(() => {
      sidebarRef.value?.discardChanges?.();
      activityBarCheckedIndex.value = null;
    });
    return false;
  }
  requestPanelLeave(() => {
    sidebarComponent.value = item.component;
    activityBarCheckedIndex.value = index;
  });
}

watch(
  () => pluginManager.panel.activityActivateNonce.value,
  () => {
    const targetId = pluginManager.panel.activeActivitybarId.value;
    const index = activityBars.value.findIndex((item) => item.id === targetId);
    if (index === -1) return;
    const target = activityBars.value[index];
    if (activityBarCheckedIndex.value === index) return;
    requestPanelLeave(() => {
      sidebarComponent.value = target.component;
      activityBarCheckedIndex.value = index;
    });
  },
);
</script>
<template>
  <div class="relative flex h-full">
    <div class="aigen-action-bar">
      <ul class="aigen-actions-container flex-center flex-col gap-1">
        <AigenTooltip
          placement="right"
          :content="item.title"
          v-for="(item, index) in activityBars"
          :key="index"
        >
          <li
            class="aigen-action-item flex-center h-8 w-8 text-[16px]"
            :class="{ checked: activityBarCheckedIndex === index }"
            :title="item.title"
            :aria-label="item.title"
            @click="handleClick(item, index)"
          >
            <AigenIcon :name="item.icon" />
            <!-- <div class="text-14px">
            {{ item.title }}
          </div> -->
          </li>
        </AigenTooltip>
      </ul>
    </div>
    <div
      v-if="sidebarComponent"
      class="aigen-left-sidebar"
      :class="{ hide: activityBarCheckedIndex === null }"
    >
      <div class="aigen-sidebar-container">
        <component :is="sidebarComponent" ref="sidebarRef" />
      </div>
    </div>
    <Teleport to="body">
      <div
        v-if="pendingLeaveAction"
        class="aigen-leave-confirm-mask"
        @click.self="cancelPanelLeave"
        @keydown="handleDialogKeydown"
      >
        <div
          class="aigen-leave-confirm-dialog"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="aigen-leave-confirm-title"
          aria-describedby="aigen-leave-confirm-content"
        >
          <div id="aigen-leave-confirm-title" class="aigen-leave-confirm-title">
            放弃未保存的修改？
          </div>
          <div
            id="aigen-leave-confirm-content"
            class="aigen-leave-confirm-content"
          >
            页面 Schema 有未保存的修改，离开后当前草稿将丢失。
          </div>
          <div class="aigen-leave-confirm-actions">
            <button
              ref="cancelButtonRef"
              type="button"
              class="aigen-leave-confirm-btn"
              @click="cancelPanelLeave"
            >
              取消
            </button>
            <button
              type="button"
              class="aigen-leave-confirm-btn is-danger"
              @click="confirmPanelLeave"
            >
              放弃并离开
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
