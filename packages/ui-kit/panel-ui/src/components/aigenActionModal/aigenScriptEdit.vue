<script lang="ts" setup>
import { computed } from 'vue';

import { AigenIcon } from '@aigen-designer/base-ui';
import { usePageManager } from '@aigen-designer/hooks';

const props = withDefaults(
  defineProps<{
    /** 是否展示编辑器内标题（嵌入动作抽屉时由外层统一提供标题） */
    showHeader?: boolean;
  }>(),
  {
    showHeader: true,
  },
);

const pageManager = usePageManager();

const hasScriptError = computed(() => pageManager.scriptError.value !== null);
const errorMessage = computed(() => {
  const error = pageManager.scriptError.value;
  if (!error) return '';
  return error instanceof Error ? error.message : String(error);
});
</script>

<template>
  <div class="aigen-script-editor">
    <div v-if="props.showHeader" class="aigen-script-editor__head">
      <span class="aigen-script-editor__title">
        <AigenIcon name="icon--behavior--file-text" />
        页面脚本
      </span>
      <span class="aigen-script-editor__hint">
        请使用左侧「页面 JS」面板维护 pageSchema.methods
      </span>
    </div>
    <div
      class="aigen-script-editor__body"
      style="padding: 12px; font-size: 12px; color: var(--aigen-text-helper)"
    >
      已迁移至 TinyEngine 页面 JS
      模型（pageSchema.methods），请在左侧活动栏「页面
      JS」面板中编辑并保存函数。
    </div>
    <div v-if="hasScriptError" class="aigen-script-editor__error">
      <AigenIcon name="icon--behavior--warning-circle" />
      脚本异常：{{ errorMessage }}
    </div>
  </div>
</template>

<style scoped>
.aigen-script-editor {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
}

.aigen-script-editor__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  background: var(--aigen-secondary);
  border-bottom: 1px solid var(--aigen-border);
}

.aigen-script-editor__title {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--aigen-text-sm);
  font-weight: 500;
  color: var(--aigen-text-main);
}

.aigen-script-editor__title .iconfont {
  color: var(--aigen-primary);
}

.aigen-script-editor__hint {
  overflow: hidden;
  font-size: 11px;
  color: var(--aigen-text-helper);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aigen-script-editor__body {
  flex: 1;
  min-height: 0;
}

.aigen-script-editor__error {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  font-size: 11px;
  color: var(--aigen-destructive);
  background: color-mix(in oklab, var(--aigen-destructive) 6%, transparent);
  border-top: 1px solid var(--aigen-border);
}
</style>
