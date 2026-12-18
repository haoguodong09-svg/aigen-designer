<script lang="ts" setup>
import type { PageMethods } from '@aigen-designer/types';

import { onBeforeUnmount, ref, watch } from 'vue';

import { useDesignerContext, usePageManager } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';

import { usePageMethodsDraft } from './usePageMethodsDraft';

defineOptions({
  name: 'AigenPageScriptView',
});

const MonacoEditor = pluginManager.component.get('monacoEditor');
const monacoEditorRef = ref<any>(null);
const designer = useDesignerContext();
const pageManager = usePageManager();
const revoke = designer.revoke;

let externalSyncTimer: null | number = null;

const {
  conflict,
  draftScript,
  isDirty,
  isSaving,
  parseError,
  resetDraft,
  save,
  setDraft,
  syncFromPageSchema,
} = usePageMethodsDraft({
  onAfterSave(methods) {
    pageManager.setPageMethods(methods, false);
    revoke.push('保存页面 JS', true);
    pluginManager.global.$message?.success?.('页面 JS 已保存');
  },
  pageSchema: designer.pageSchema,
});

function getCurrentText() {
  return (
    monacoEditorRef.value?.getEditor?.()?.getValue?.() ?? draftScript.value
  );
}

function setEditorValue(nextText: string) {
  const editorValue = monacoEditorRef.value?.getEditor?.()?.getValue?.();
  if (editorValue !== nextText) {
    monacoEditorRef.value?.setValue?.(nextText);
  }
}

async function handleSave() {
  const saved = await save(getCurrentText());
  if (saved) {
    setEditorValue(draftScript.value);
  } else if (parseError.value) {
    pluginManager.global.$message?.error?.(parseError.value);
  }
}

function handleReloadFromSchema() {
  resetDraft();
  setEditorValue(draftScript.value);
  pluginManager.global.$message?.success?.('已重新加载当前页面 JS');
}

function handleEditorChange(value: string) {
  setDraft(value ?? '');
}

function handleKeydown(event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  void handleSave();
}

function scheduleExternalSync() {
  if (externalSyncTimer !== null) {
    window.clearTimeout(externalSyncTimer);
  }
  externalSyncTimer = window.setTimeout(() => {
    externalSyncTimer = null;
    syncFromPageSchema(false);
    if (!isDirty.value) {
      setEditorValue(draftScript.value);
    }
  }, 120);
}

watch(
  () => [
    revoke.currentRecord.value,
    revoke.recordList.value.length,
    revoke.undoList.value.length,
  ],
  () => scheduleExternalSync(),
);

watch(
  () => designer.pageSchema.methods,
  () => scheduleExternalSync(),
  { deep: true },
);

onBeforeUnmount(() => {
  if (externalSyncTimer !== null) {
    window.clearTimeout(externalSyncTimer);
    externalSyncTimer = null;
  }
});

function getMethods(): PageMethods {
  return { ...designer.pageSchema.methods };
}

function getMethodNameList(): string[] {
  return Object.keys(designer.pageSchema.methods ?? {});
}

async function saveMethod(): Promise<boolean> {
  const ok = await save(getCurrentText());
  if (ok) {
    setEditorValue(draftScript.value);
  }
  return ok;
}

function highlightMethod(methodName: string) {
  const editor = monacoEditorRef.value?.getEditor?.();
  const model = editor?.getModel?.();
  if (!editor || !model || !methodName) return;
  const text: string = editor.getValue?.() ?? '';
  const pattern = new RegExp(`\\bfunction\\s+${methodName}\\s*\\(`);
  const match = pattern.exec(text);
  if (!match) return;
  const line = text.slice(0, match.index).split('\n').length;
  editor.revealLineInCenter?.(line);
  editor.setPosition?.({ column: 1, lineNumber: line });
}

defineExpose({
  discardChanges: handleReloadFromSchema,
  getMethodNameList,
  getMethods,
  hasUnsavedChanges: () => isDirty.value,
  highlightMethod,
  save: handleSave,
  saveMethod,
});
</script>

<template>
  <div class="aigen-page-script-panel" @keydown.capture="handleKeydown">
    <div class="aigen-page-script-toolbar">
      <span class="aigen-page-script-title">页面 JS</span>
      <div class="aigen-page-script-actions">
        <span
          v-if="isDirty"
          class="aigen-page-script-dirty-dot"
          title="有未保存修改"
        ></span>
        <button
          v-if="conflict"
          type="button"
          class="aigen-page-script-btn"
          @click="handleReloadFromSchema"
        >
          重新加载
        </button>
        <button
          type="button"
          class="aigen-page-script-btn is-primary"
          :disabled="!isDirty || isSaving"
          @click="handleSave"
        >
          保存
        </button>
      </div>
    </div>

    <div class="aigen-page-script-hint">
      仅保存顶层命名函数声明到 pageSchema.methods（Ctrl / Command + S 保存）
    </div>

    <div v-if="conflict" class="aigen-page-script-conflict" role="status">
      页面方法已在外部更新，当前草稿尚未保存；保存将覆盖最新内容。
    </div>

    <div class="aigen-page-script-content">
      <MonacoEditor
        v-if="MonacoEditor"
        ref="monacoEditorRef"
        auto-toggle-theme
        class="aigen-page-script-editor"
        :model-value="draftScript"
        line-numbers="on"
        language="javascript"
        @update:model-value="handleEditorChange"
      />
    </div>

    <div v-if="parseError" class="aigen-page-script-error" role="alert">
      {{ parseError }}
    </div>
  </div>
</template>

<style lang="less" scoped>
@import './index.less';
</style>
