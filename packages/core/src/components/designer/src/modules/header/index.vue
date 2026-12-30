<script lang="ts" setup>
import { computed } from 'vue';

import { AigenIcon } from '@aigen-designer/base-ui';
import { useDesignerContext } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';

const emits = defineEmits(['save', 'reset', 'preview']);
const Button = pluginManager.component.get('button');
const AigenAiHeaderAction = pluginManager.component.get('aigenAiHeaderAction');
const designerProps = useDesignerContext().props;

const leftActions = computed(() =>
  (pluginManager.panel.headerActions?.value ?? []).filter(
    (item) => item.placement === 'left',
  ),
);
const rightPrefixActions = computed(() =>
  (pluginManager.panel.headerActions?.value ?? []).filter(
    (item) => (item.placement ?? 'right-prefix') === 'right-prefix',
  ),
);
const rightActionItems = computed(() =>
  (pluginManager.panel.headerActions?.value ?? []).filter(
    (item) => item.placement === 'right-action',
  ),
);
const rightSuffixActions = computed(() =>
  (pluginManager.panel.headerActions?.value ?? []).filter(
    (item) => item.placement === 'right-suffix',
  ),
);

/**
 * 预览
 */
function handlePreview() {
  emits('preview');
}

/**
 * 触发保存操作
 */
function handleSave() {
  emits('save');
}
</script>
<template>
  <header class="aigen-header relative">
    <div class="aigen-header-item flex flex-1 items-center">
      <slot name="prefix">
        <a
          class="decoration-none flex items-center"
          href="https://github.com/haoguodong09-svg/aigen-designer"
          target="_blank"
        >
          <img
            src="../../../../../static/logo.png"
            class="w-18px h-18px"
            alt=""
            srcset=""
          />
          <span class="ml-3">AigenDesigner</span>
        </a>
        <component
          v-for="action in leftActions"
          :key="action.id"
          :is="action.component"
        />
      </slot>
    </div>

    <div class="aigen-header-item text-12px flex flex-1 justify-center">
      <slot name="title">
        {{ designerProps.title }}
      </slot>
    </div>
    <div class="aigen-header-item flex flex-1 items-center justify-end">
      <slot name="right-prefix">
        <component
          v-for="action in rightPrefixActions"
          :key="action.id"
          :is="action.component"
        />
        <component v-if="AigenAiHeaderAction" :is="AigenAiHeaderAction" />
      </slot>
      <slot name="right-action">
        <div>
          <Button size="small" @click="handlePreview">
            <span class="flex! h-full items-center">
              <AigenIcon name="icon--aigen--eye" class="mr-4px" />
              预览
            </span>
          </Button>
        </div>
        <div class="ml-2">
          <Button size="small" @click="handleSave">
            <span class="flex! h-full items-center">
              <AigenIcon
                name="icon--aigen--save-outline-rounded"
                class="mr-4px"
              />
              保存
            </span>
          </Button>
        </div>
        <component
          v-for="action in rightActionItems"
          :key="action.id"
          :is="action.component"
        />
      </slot>
      <slot name="right-suffix">
        <component
          v-for="action in rightSuffixActions"
          :key="action.id"
          :is="action.component"
        />
      </slot>
    </div>
  </header>
</template>
