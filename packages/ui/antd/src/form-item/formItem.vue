<script lang="ts" setup>
import type { VNode } from 'vue';

import { computed, onBeforeUnmount, onUpdated, ref, useAttrs } from 'vue';

import { FormItem } from 'ant-design-vue';

type FormItemCheckPayload = {
  message?: string;
  result?: boolean;
};

const props = defineProps<{
  checkPayload?: FormItemCheckPayload | null;
}>();

const rawAttrs = useAttrs();
const hostElRef = ref<HTMLElement | null>(null);
let boundHost: HTMLElement | null = null;
const syncedStyleValues = new Map<string, string>();

const onHostDragStart: EventListener = (e) =>
  (rawAttrs.onDragstart as EventListener | undefined)?.(e);
const onHostDragEnd: EventListener = (e) =>
  (rawAttrs.onDragend as EventListener | undefined)?.(e);
const onHostContextMenu: EventListener = (e) =>
  (rawAttrs.onContextmenu as EventListener | undefined)?.(e);

function cleanupHostListeners() {
  if (!boundHost) return;
  boundHost.removeEventListener('dragstart', onHostDragStart);
  boundHost.removeEventListener('dragend', onHostDragEnd);
  boundHost.removeEventListener('contextmenu', onHostContextMenu);
  boundHost = null;
}

// Ant Design Vue FormItem 会将非 class 的 $attrs 透传给内部 .ant-form-item-row，
// 此处将其中的定位/布局属性同步回外层 .ant-form-item 根节点，确保无壳直出语义一致
function syncAttrsToHost(el?: HTMLElement | null) {
  const host = el ?? hostElRef.value;
  if (!(host instanceof HTMLElement)) return;
  if (boundHost && boundHost !== host) {
    cleanupHostListeners();
  }
  hostElRef.value = host;
  if (boundHost !== host) {
    boundHost = host;
    host.addEventListener('dragstart', onHostDragStart);
    host.addEventListener('dragend', onHostDragEnd);
    host.addEventListener('contextmenu', onHostContextMenu);
  }

  const aigenId = rawAttrs['data-aigen-id'];
  if (typeof aigenId === 'string' && aigenId) {
    if (host.dataset.aigenId !== aigenId) {
      host.dataset.aigenId = aigenId;
    }
    const row = host.querySelector(':scope > .ant-form-item-row');
    if (row instanceof HTMLElement && row.dataset.aigenId === aigenId) {
      delete row.dataset.aigenId;
    }
  }

  const draggable = rawAttrs.draggable;
  if (draggable !== undefined && draggable !== null) {
    const nextDraggable = String(draggable);
    if (host.getAttribute('draggable') !== nextDraggable) {
      host.setAttribute('draggable', nextDraggable);
    }
  }

  const styleObj = rawAttrs.style as Record<string, any> | undefined;
  if (styleObj && typeof styleObj === 'object') {
    for (const [k, v] of Object.entries(styleObj)) {
      const nextVal =
        v !== undefined && v !== null && v !== '' ? String(v) : '';
      if (syncedStyleValues.get(k) !== nextVal) {
        if (nextVal) {
          syncedStyleValues.set(k, nextVal);
        } else {
          syncedStyleValues.delete(k);
        }
        (host.style as any)[k] = nextVal;
      }
    }
    for (const oldKey of Array.from(syncedStyleValues.keys())) {
      if (!(oldKey in styleObj)) {
        (host.style as any)[oldKey] = '';
        syncedStyleValues.delete(oldKey);
      }
    }
  } else if (syncedStyleValues.size > 0) {
    for (const oldKey of syncedStyleValues.keys()) {
      (host.style as any)[oldKey] = '';
    }
    syncedStyleValues.clear();
  }
}

function handleMounted(vnode: VNode) {
  syncAttrsToHost(vnode.el as HTMLElement | null);
}

onUpdated(() => {
  syncAttrsToHost();
});

onBeforeUnmount(() => {
  cleanupHostListeners();
  hostElRef.value = null;
});

const attrs = computed<any>(() => {
  const {
    draggable: _draggable,
    onContextmenu: _onContextmenu,
    onDragend: _onDragend,
    onDragstart: _onDragstart,
    style: _style,
    ...rest
  } = rawAttrs;
  if (!props.checkPayload) {
    return rest;
  }

  return {
    ...rest,
    help:
      props.checkPayload.message ??
      (props.checkPayload.result ? '校验通过' : '校验失败'),
    validateStatus: props.checkPayload.result ? 'success' : 'error',
  };
});
</script>
<template>
  <FormItem v-bind="attrs" :name="attrs.field" @vue:mounted="handleMounted">
    <slot></slot>
  </FormItem>
</template>
