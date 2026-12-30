<script lang="ts" setup>
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue';

import { AigenIcon } from '@aigen-designer/base-ui';
import { useDesignerContext } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';

import {
  findSchemaLine,
  formatPageSchema,
  parsePageSchemaDraft,
} from './schemaCodec';

const MonacoEditor = pluginManager.component.get('monacoEditor');
const monacoEditorRef = ref<any>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const designer = useDesignerContext();
const designerProps = designer.props;
const revoke = designer.revoke;

const savedText = ref(formatPageSchema(designer.pageSchema));
const draftText = ref(savedText.value);
const parseError = ref('');
const conflict = ref(false);
const followCanvas = ref(false);
const moreMenuOpen = ref(false);
const moreMenuRef = ref<HTMLElement | null>(null);
const moreButtonRef = ref<HTMLButtonElement | null>(null);

let highlightDecorationIds: string[] = [];
let externalSyncTimer: null | number = null;
let activeFileReader: FileReader | null = null;
let isUnmounted = false;
let moreMenuOpenedByHover = false;

const isReadonly = computed(() => Boolean(designerProps.sourceCodeReadOnly));
const isDirty = computed(() => draftText.value !== savedText.value);
const selectedNodeId = computed(() => {
  const id = designer.state.selectedNode?.id;
  return typeof id === 'string' && id ? id : '';
});

function getCurrentText() {
  return monacoEditorRef.value?.getEditor?.()?.getValue?.() ?? draftText.value;
}

function setEditorValue(nextText: string) {
  draftText.value = nextText;
  const editorValue = monacoEditorRef.value?.getEditor?.()?.getValue?.();
  if (editorValue !== nextText) {
    monacoEditorRef.value?.setValue?.(nextText);
  }
}

function clearHighlight() {
  const editor = monacoEditorRef.value?.getEditor?.();
  if (!editor || typeof editor.deltaDecorations !== 'function') return;
  highlightDecorationIds = editor.deltaDecorations(highlightDecorationIds, []);
}

function applyFollowHighlight() {
  const editor = monacoEditorRef.value?.getEditor?.();
  if (!editor || typeof editor.deltaDecorations !== 'function') return;

  clearHighlight();
  if (!followCanvas.value || !selectedNodeId.value) return;

  const model = editor.getModel?.();
  const line = findSchemaLine(editor.getValue?.() ?? '', selectedNodeId.value);
  if (!model || !line) return;

  highlightDecorationIds = editor.deltaDecorations(highlightDecorationIds, [
    {
      options: {
        className: 'aigen-schema-current-line',
        isWholeLine: true,
      },
      range: {
        endColumn: model.getLineMaxColumn(line),
        endLineNumber: line,
        startColumn: 1,
        startLineNumber: line,
      },
    },
  ]);
  editor.revealLineInCenter?.(line);
}

function syncFromPageSchema(force = false) {
  const nextText = formatPageSchema(designer.pageSchema);
  if (!force && isDirty.value) {
    // 外部变更与当前草稿完全一致：视为已同步（例如清空/撤销后画布恰好回到草稿内容）
    if (nextText === draftText.value) {
      conflict.value = false;
      parseError.value = '';
      savedText.value = nextText;
      return;
    }
    // 外部文本与草稿不同（即使回退到旧基线 savedText）仍需提示覆盖冲突
    conflict.value = true;
    return;
  }

  conflict.value = false;
  parseError.value = '';
  savedText.value = nextText;
  setEditorValue(nextText);
  nextTick(() => applyFollowHighlight());
}

function scheduleExternalSync() {
  if (externalSyncTimer !== null) {
    window.clearTimeout(externalSyncTimer);
  }
  externalSyncTimer = window.setTimeout(() => {
    externalSyncTimer = null;
    syncFromPageSchema(false);
  }, 120);
}

function handleEditorChange(value: string) {
  draftText.value = value ?? '';
  parseError.value = '';
}

function handleSave() {
  if (isReadonly.value) return;

  const text = getCurrentText();
  draftText.value = text;
  // 快捷键/外部调用 save 时避免“干净草稿”重复导入、清空选中态并写入重复历史记录
  if (text === savedText.value) return;

  const result = parsePageSchemaDraft(text);
  if (!result.ok) {
    parseError.value = result.error;
    pluginManager.global.$message?.error?.(result.error);
    return;
  }

  try {
    designer.importSchema(result.schema, {
      historyLabel: '保存页面 Schema',
      immediateHistory: true,
    });
  } catch (error) {
    const message = `页面 Schema 保存失败：${(error as Error).message}`;
    parseError.value = message;
    pluginManager.global.$message?.error?.(message);
    return;
  }

  const canonicalText = formatPageSchema(designer.pageSchema);
  conflict.value = false;
  parseError.value = '';
  savedText.value = canonicalText;
  setEditorValue(canonicalText);
  pluginManager.global.$message?.success?.('页面 Schema 已保存');
  nextTick(() => applyFollowHighlight());
}

function handleReloadFromSchema() {
  syncFromPageSchema(true);
  pluginManager.global.$message?.success?.('已重新加载当前页面 Schema');
}

function handleImportClick() {
  if (isReadonly.value) return;
  fileInputRef.value?.click();
}

function toggleMoreMenu() {
  // 鼠标移入已展开时，点击按钮保持展开，避免悬停菜单被误收起
  if (moreMenuOpenedByHover) return;
  moreMenuOpen.value = !moreMenuOpen.value;
}

function closeMoreMenu(restoreFocus = false) {
  if (!moreMenuOpen.value) return;
  moreMenuOpen.value = false;
  moreMenuOpenedByHover = false;
  if (restoreFocus) {
    nextTick(() => moreButtonRef.value?.focus());
  }
}

function handleMorePointerEnter(event: PointerEvent) {
  if (event.pointerType && event.pointerType !== 'mouse') return;
  if (moreMenuOpen.value) return;
  moreMenuOpen.value = true;
  moreMenuOpenedByHover = true;
}

function handleMorePointerLeave(event: PointerEvent) {
  if (event.pointerType && event.pointerType !== 'mouse') return;
  if (!moreMenuOpenedByHover) return;
  closeMoreMenu();
}

function handleMoreAction(action: 'copy' | 'export' | 'import') {
  closeMoreMenu();
  if (action === 'import') {
    handleImportClick();
  } else if (action === 'copy') {
    void handleCopy();
  } else {
    handleExport();
  }
}

function handleDocumentPointerdown(event: Event) {
  if (!moreMenuOpen.value) return;
  const target = event.target as Node | null;
  if (target && moreMenuRef.value?.contains(target)) return;
  closeMoreMenu();
}

function handleMoreKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !moreMenuOpen.value) return;
  event.preventDefault();
  event.stopPropagation();
  closeMoreMenu(true);
}

function handleFileSelected(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  input.value = '';

  activeFileReader?.abort();
  const reader = new FileReader();
  activeFileReader = reader;

  reader.addEventListener('load', () => {
    if (activeFileReader !== reader) return;
    activeFileReader = null;
    if (isUnmounted || isReadonly.value) return;
    const rawContent = typeof reader.result === 'string' ? reader.result : '';
    const content = rawContent.startsWith('\uFEFF')
      ? rawContent.slice(1)
      : rawContent;
    parseError.value = '';
    setEditorValue(content);
    pluginManager.global.$message?.success?.('已导入文件内容，点击保存后生效');
    nextTick(() => applyFollowHighlight());
  });
  reader.addEventListener('error', () => {
    if (activeFileReader !== reader) return;
    activeFileReader = null;
    if (isUnmounted) return;
    parseError.value = '读取导入文件失败';
    pluginManager.global.$message?.error?.('读取导入文件失败');
  });
  reader.readAsText(file);
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  const clipboard =
    typeof navigator === 'undefined' ? undefined : navigator.clipboard;
  if (clipboard?.writeText) {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // 剪贴板 API 不可用或被拒绝时尝试降级方案
    }
  }

  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.opacity = '0';
  document.body.append(textarea);
  textarea.select();
  try {
    return (
      typeof document.execCommand === 'function' && document.execCommand('copy')
    );
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

async function handleCopy() {
  const copied = await copyTextToClipboard(getCurrentText());
  if (copied) {
    pluginManager.global.$message?.success?.('复制成功');
  } else {
    pluginManager.global.$message?.error?.('复制失败');
  }
}

function handleExport() {
  const text = getCurrentText();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.startsWith('\uFEFF') ? text.slice(1) : text);
  } catch {
    pluginManager.global.$message?.error?.('当前草稿不是合法的 JSON，无法导出');
    return;
  }

  const content = formatPageSchema(parsed);
  const link = document.createElement('a');
  link.setAttribute('download', 'aigen-data.json');
  link.style.display = 'none';

  // Blob URL 避免较大 PageSchema 触发 data URI 长度限制
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const blob = new Blob([content], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL?.(url), 0);
    return;
  }

  const encodedUri = `data:text/json;charset=utf-8,${encodeURIComponent(content)}`;
  link.setAttribute('href', encodedUri);
  link.click();
}

function handleKeydown(event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  handleSave();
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
  () => [
    designer.pageSchema.canvas,
    designer.pageSchema.css,
    designer.pageSchema.methods,
    designer.pageSchema.vars,
    designer.pageSchema.reactiveRules,
    designer.pageSchema.schemas,
  ],
  () => scheduleExternalSync(),
  { deep: true },
);

watch(
  [followCanvas, selectedNodeId],
  () => {
    nextTick(() => applyFollowHighlight());
  },
  { immediate: true },
);

watch(isReadonly, (readonly) => {
  monacoEditorRef.value?.getEditor?.()?.updateOptions?.({ readOnly: readonly });
});

onMounted(() => {
  document.addEventListener('pointerdown', handleDocumentPointerdown, true);
  nextTick(() => applyFollowHighlight());
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handleDocumentPointerdown, true);
  isUnmounted = true;
  if (externalSyncTimer !== null) {
    window.clearTimeout(externalSyncTimer);
    externalSyncTimer = null;
  }
  activeFileReader?.abort();
  activeFileReader = null;
  clearHighlight();
});

defineExpose({
  discardChanges: () => syncFromPageSchema(true),
  hasUnsavedChanges: () => isDirty.value,
  save: handleSave,
});
</script>
<template>
  <div class="aigen-page-schema-panel" @keydown.capture="handleKeydown">
    <div class="aigen-page-schema-toolbar">
      <label class="aigen-page-schema-follow">
        <input v-model="followCanvas" type="checkbox" />
        <span>跟随画布</span>
      </label>
      <div class="aigen-page-schema-actions">
        <span
          v-if="isDirty"
          class="aigen-page-schema-dirty-dot"
          title="有未保存修改"
        ></span>
        <div
          ref="moreMenuRef"
          class="aigen-page-schema-more"
          @keydown="handleMoreKeydown"
          @pointerenter="handleMorePointerEnter"
          @pointerleave="handleMorePointerLeave"
        >
          <button
            ref="moreButtonRef"
            type="button"
            class="aigen-page-schema-btn aigen-page-schema-more-toggle"
            :aria-expanded="moreMenuOpen"
            aria-haspopup="menu"
            @click="toggleMoreMenu"
          >
            更多
            <AigenIcon
              class="aigen-page-schema-caret"
              :class="{ 'is-open': moreMenuOpen }"
              name="icon--aigen--arrow-forward-ios-rounded"
              aria-hidden="true"
            />
          </button>
          <div
            v-if="moreMenuOpen"
            class="aigen-page-schema-more-menu"
            role="menu"
            aria-label="更多操作"
          >
            <button
              type="button"
              role="menuitem"
              class="aigen-page-schema-more-item"
              :disabled="isReadonly"
              title="从 JSON / TXT 文件导入到草稿，保存后生效"
              @click="handleMoreAction('import')"
            >
              导入
            </button>
            <button
              type="button"
              role="menuitem"
              class="aigen-page-schema-more-item"
              title="复制当前草稿"
              @click="handleMoreAction('copy')"
            >
              复制
            </button>
            <button
              type="button"
              role="menuitem"
              class="aigen-page-schema-more-item"
              title="导出当前草稿为 JSON 文件"
              @click="handleMoreAction('export')"
            >
              导出
            </button>
          </div>
        </div>
        <button
          v-if="conflict"
          type="button"
          class="aigen-page-schema-btn"
          @click="handleReloadFromSchema"
        >
          重新加载
        </button>
        <button
          type="button"
          class="aigen-page-schema-btn is-primary"
          :disabled="isReadonly || !isDirty"
          @click="handleSave"
        >
          保存
        </button>
      </div>
    </div>

    <input
      v-show="false"
      ref="fileInputRef"
      type="file"
      accept=".json,.txt"
      @change="handleFileSelected"
    />

    <div v-if="conflict" class="aigen-page-schema-conflict" role="status">
      画布已更新，当前草稿尚未保存；保存将覆盖画布最新内容。
    </div>

    <div class="aigen-source-code-content">
      <MonacoEditor
        v-if="MonacoEditor"
        ref="monacoEditorRef"
        auto-toggle-theme
        class="aigen-editor"
        :model-value="draftText"
        :read-only="isReadonly"
        line-numbers="on"
        language="json"
        @update:model-value="handleEditorChange"
      />
    </div>

    <div v-if="parseError" class="aigen-page-schema-error" role="alert">
      {{ parseError }}
    </div>
  </div>
</template>
