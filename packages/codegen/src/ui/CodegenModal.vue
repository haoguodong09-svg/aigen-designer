<script lang="ts" setup>
import type {
  CodegenLang,
  CodegenMode,
  CodegenResult,
  CodegenTargetUi,
  PageSchema,
  VirtualFile,
  VirtualFileLanguage,
} from '@aigen-designer/types';

import type { VirtualTreeNode } from '../core/virtualFs';
import type { HighlightLine } from './highlighter';

import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { detectTargetUi } from '../core/codeGenerator';

/* eslint-disable perfectionist/sort-imports */
import { pluginManager } from '@aigen-designer/manager';
import { useDesignerContext, useTheme } from '@aigen-designer/hooks';
/* eslint-enable perfectionist/sort-imports */

import {
  buildVirtualFileTree,
  getFullVirtualFilePath,
} from '../core/virtualFs';
import { exportVirtualFiles, supportsFileSystemAccess } from '../fs/writer';
import { generateCode } from '../generate';
import { buildPlainHighlightLines, highlightCodeToLines } from './highlighter';
import { getInstalledCodegenOptions, useCodegenModalState } from './runtime';

import './styles/codegen-tokens.css';

defineOptions({ name: 'AigenCodegenModal' });

const modalState = useCodegenModalState();
const designerCtx = useDesignerContext();
const { isDark } = useTheme();
const installed = getInstalledCodegenOptions();

const mode = ref<CodegenMode>(installed.defaultMode ?? 'project');
const targetUi = ref<CodegenTargetUi>(
  installed.defaultTargetUi ?? detectTargetUi(pluginManager),
);
const lang = ref<CodegenLang>(installed.defaultLang ?? 'ts');
const scopedCss = ref<boolean>(installed.defaultScopedCss ?? false);
const pageName = ref<string>(installed.defaultPageName ?? 'GeneratedPage');
const projectName = ref<string>(
  installed.defaultProjectName ?? 'aigen-generated-app',
);

const loading = ref(false);
const exporting = ref(false);
const copied = ref(false);
const isFullscreen = ref(false);
const fileSearch = ref('');
const collapsedDirs = ref<Set<string>>(new Set());
const result = ref<CodegenResult | null>(null);
const generationError = ref('');
const activeFilePath = ref('');
const selectedPaths = ref<Set<string>>(new Set());
const showDiagnostics = ref(true);
const highlightedLines = ref<HighlightLine[]>([]);

const canWriteDir = computed(() => supportsFileSystemAccess());
const showExplorer = computed(() => mode.value === 'project');

const files = computed<VirtualFile[]>(() => result.value?.files ?? []);
const fileTree = computed<VirtualTreeNode[]>(() =>
  buildVirtualFileTree(files.value),
);

interface FlatTreeRow {
  depth: number;
  node: VirtualTreeNode;
}

function collectLeafPaths(node: VirtualTreeNode): string[] {
  if (!node.isDir) return [node.path];
  const out: string[] = [];
  for (const child of node.children ?? []) {
    out.push(...collectLeafPaths(child));
  }
  return out;
}

const dirLeafMap = computed(() => {
  const map = new Map<string, string[]>();
  const walk = (nodes: VirtualTreeNode[]) => {
    for (const node of nodes) {
      if (node.isDir) {
        map.set(node.path, collectLeafPaths(node));
        if (node.children) walk(node.children);
      }
    }
  };
  walk(fileTree.value);
  return map;
});

const allDirPaths = computed(() => [...dirLeafMap.value.keys()]);
const allDirsCollapsed = computed(
  () =>
    allDirPaths.value.length > 0 &&
    allDirPaths.value.every((dir) => collapsedDirs.value.has(dir)),
);

const flatTreeRows = computed<FlatTreeRow[]>(() => {
  const keyword = fileSearch.value.trim().toLowerCase();
  const rows: FlatTreeRow[] = [];

  const matchesFilter = (node: VirtualTreeNode): boolean => {
    if (!keyword) return true;
    if (!node.isDir) {
      return (
        node.name.toLowerCase().includes(keyword) ||
        node.path.toLowerCase().includes(keyword)
      );
    }
    return (node.children ?? []).some(matchesFilter);
  };

  const walk = (nodes: VirtualTreeNode[], depth: number) => {
    for (const node of nodes) {
      if (!matchesFilter(node)) continue;
      rows.push({ depth, node });
      if (node.isDir && node.children) {
        const forceOpen = Boolean(keyword);
        if (forceOpen || !collapsedDirs.value.has(node.path)) {
          walk(node.children, depth + 1);
        }
      }
    }
  };
  walk(fileTree.value, 0);
  return rows;
});

const activeFile = computed<null | VirtualFile>(() => {
  if (!activeFilePath.value) return files.value[0] ?? null;
  return (
    files.value.find(
      (f) => getFullVirtualFilePath(f) === activeFilePath.value,
    ) ??
    files.value[0] ??
    null
  );
});

const activeBreadcrumbs = computed(() => {
  if (!activeFile.value) return [];
  return getFullVirtualFilePath(activeFile.value).split('/').filter(Boolean);
});

const activeLineCount = computed(() => {
  const text = activeFile.value?.fileContent ?? '';
  return text ? text.split('\n').length : 0;
});

function computeByteSize(text: string): number {
  if (!text) return 0;
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 100 ? `${kb.toFixed(1)} KB` : `${Math.round(kb)} KB`;
}

const activeFileSizeLabel = computed(() =>
  formatBytes(computeByteSize(activeFile.value?.fileContent ?? '')),
);

const selectedFiles = computed(() =>
  files.value.filter((f) => selectedPaths.value.has(getFullVirtualFilePath(f))),
);

const selectedTotalSizeLabel = computed(() => {
  const total = selectedFiles.value.reduce(
    (sum, f) => sum + computeByteSize(f.fileContent ?? ''),
    0,
  );
  return formatBytes(total);
});

const allSelected = computed(
  () =>
    files.value.length > 0 && selectedFiles.value.length === files.value.length,
);

const partiallySelected = computed(
  () =>
    selectedFiles.value.length > 0 &&
    selectedFiles.value.length < files.value.length,
);

const diagnostics = computed(() => result.value?.diagnostics ?? []);
const warningCount = computed(
  () => diagnostics.value.filter((d) => d.level === 'warning').length,
);
const errorCount = computed(
  () => diagnostics.value.filter((d) => d.level === 'error').length,
);
const infoCount = computed(
  () => diagnostics.value.filter((d) => d.level === 'info').length,
);
const hasEntryPage = computed(() => {
  const entry = result.value?.entryFile?.replace(/^\/+/, '');
  if (!entry) return false;
  return files.value.some((f) => getFullVirtualFilePath(f) === entry);
});
const hasBlockingErrors = computed(
  () =>
    Boolean(generationError.value) ||
    (Boolean(result.value) && (errorCount.value > 0 || !hasEntryPage.value)),
);
const exportBlockedReason = computed(() => {
  if (generationError.value) {
    return `出码失败：${generationError.value}`;
  }
  if (!result.value) return '尚未生成源码';
  if (errorCount.value > 0) {
    return `存在 ${errorCount.value} 个编译错误，已阻止导出，请先查看诊断并修复`;
  }
  if (!hasEntryPage.value) {
    return `缺少入口页面文件（${result.value.entryFile || `${pageName.value}.vue`}），已阻止导出`;
  }
  return '';
});

function getDirSelectionState(dirPath: string): 'all' | 'none' | 'partial' {
  const leaves = dirLeafMap.value.get(dirPath) ?? [];
  if (leaves.length === 0) return 'none';
  let count = 0;
  for (const leaf of leaves) {
    if (selectedPaths.value.has(leaf)) count++;
  }
  if (count === 0) return 'none';
  if (count === leaves.length) return 'all';
  return 'partial';
}

function toggleDirSelection(dirPath: string) {
  const leaves = dirLeafMap.value.get(dirPath) ?? [];
  if (leaves.length === 0) return;
  const state = getDirSelectionState(dirPath);
  const next = new Set(selectedPaths.value);
  if (state === 'all') {
    for (const leaf of leaves) next.delete(leaf);
  } else {
    for (const leaf of leaves) next.add(leaf);
  }
  selectedPaths.value = next;
}

function toggleDirCollapse(dirPath: string) {
  const next = new Set(collapsedDirs.value);
  if (next.has(dirPath)) {
    next.delete(dirPath);
  } else {
    next.add(dirPath);
  }
  collapsedDirs.value = next;
}

function toggleCollapseAllDirs() {
  collapsedDirs.value = allDirsCollapsed.value
    ? new Set()
    : new Set(allDirPaths.value);
}

function getFileIconKind(fileName: string): VirtualFileLanguage {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.vue')) return 'vue';
  if (
    lower.endsWith('.ts') ||
    lower.endsWith('.mts') ||
    lower.endsWith('.d.ts')
  )
    return 'ts';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs'))
    return 'js';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.css') || lower.endsWith('.less')) return 'css';
  if (lower.endsWith('.html')) return 'html';
  if (lower.endsWith('.md')) return 'markdown';
  return 'text';
}

let highlightSeq = 0;

async function updateHighlight() {
  const file = activeFile.value;
  if (!file) {
    highlightedLines.value = [];
    return;
  }
  const code = file.fileContent ?? '';
  const fileLang = file.language ?? getFileIconKind(file.fileName);
  // 立即渲染纯文本占位，零闪烁且不阻塞主线程
  highlightedLines.value = buildPlainHighlightLines(code);
  const seq = ++highlightSeq;
  const lines = await highlightCodeToLines(code, fileLang, isDark.value);
  if (seq === highlightSeq) {
    highlightedLines.value = lines;
  }
}

watch(
  [
    () => activeFile.value?.fileContent,
    () => activeFile.value?.fileName,
    () => activeFile.value?.language,
    isDark,
  ],
  () => {
    void updateHighlight();
  },
  { immediate: true },
);

let generationSeq = 0;

async function runGeneration() {
  if (!modalState.isOpen.value) return;
  const seq = ++generationSeq;
  loading.value = true;
  generationError.value = '';
  try {
    const currentInstalled = getInstalledCodegenOptions();
    const pageSchema: PageSchema = designerCtx.pageSchema;
    const nextResult = await generateCode(pageSchema, {
      customAdapters: currentInstalled.customAdapters,
      format: true,
      lang: lang.value,
      mode: mode.value,
      pageName: pageName.value || 'GeneratedPage',
      pluginManager,
      plugins: currentInstalled.plugins,
      projectName: projectName.value || 'aigen-generated-app',
      scopedCss: scopedCss.value,
      targetUi: targetUi.value,
    });
    if (seq !== generationSeq) return;
    result.value = nextResult;

    const allPaths = nextResult.files.map(getFullVirtualFilePath);
    selectedPaths.value = new Set(allPaths);
    if (!allPaths.includes(activeFilePath.value)) {
      activeFilePath.value = nextResult.entryFile || allPaths[0] || '';
    }
  } catch (error) {
    if (seq !== generationSeq) return;
    result.value = null;
    selectedPaths.value = new Set();
    activeFilePath.value = '';
    const msg = error instanceof Error ? error.message : String(error);
    generationError.value = msg;
    pluginManager.global.$message?.error?.(`出码失败：${msg}`);
  } finally {
    if (seq === generationSeq) {
      loading.value = false;
    }
  }
}

// 弹窗打开时自动检测当前画布 UI 框架并生成代码
watch(
  () => modalState.isOpen.value,
  (open) => {
    if (open) {
      const currentInstalled = getInstalledCodegenOptions();
      if (!currentInstalled.defaultTargetUi) {
        targetUi.value = detectTargetUi(pluginManager);
      }
      void runGeneration();
    } else {
      isFullscreen.value = false;
    }
  },
  { immediate: true },
);

// 任一配置项切换后实时重新编译
watch([mode, targetUi, lang, scopedCss, pageName, projectName], () => {
  if (modalState.isOpen.value) {
    void runGeneration();
  }
});

function toggleSelectAll() {
  selectedPaths.value = allSelected.value
    ? new Set()
    : new Set(files.value.map(getFullVirtualFilePath));
}

function toggleFileSelection(fullPath: string) {
  const next = new Set(selectedPaths.value);
  if (next.has(fullPath)) {
    next.delete(fullPath);
  } else {
    next.add(fullPath);
  }
  selectedPaths.value = next;
}

function jumpToDiagnosticFile(filePath?: string) {
  if (!filePath) return;
  const normalized = filePath.replace(/^\/+/, '');
  const matched = files.value.find(
    (f) => getFullVirtualFilePath(f) === normalized,
  );
  if (matched) {
    activeFilePath.value = getFullVirtualFilePath(matched);
  }
}

async function handleCopyActive() {
  const text = activeFile.value?.fileContent;
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    copied.value = true;
    pluginManager.global.$message?.success?.('已复制当前文件源码');
    window.setTimeout(() => {
      copied.value = false;
    }, 1600);
  } catch {
    pluginManager.global.$message?.warning?.('剪贴板不可用，请手动选中复制');
  }
}

async function handleExport(strategy: 'directory' | 'single' | 'zip') {
  if (hasBlockingErrors.value || !result.value) {
    pluginManager.global.$message?.error?.(exportBlockedReason.value);
    return;
  }
  const targetFiles = selectedFiles.value;
  if (targetFiles.length === 0) {
    pluginManager.global.$message?.warning?.('请至少勾选一个要导出的文件');
    return;
  }
  exporting.value = true;
  try {
    const res = await exportVirtualFiles(targetFiles, {
      fileName: `${projectName.value || 'aigen-generated-app'}.zip`,
      strategy,
    });
    if (res.cancelled) return;
    if (res.method === 'directory') {
      pluginManager.global.$message?.success?.(
        `已写入 ${res.writtenFiles.length} 个文件到本地目录${res.directoryName ? `「${res.directoryName}」` : ''}`,
      );
    } else if (res.method === 'single-file') {
      pluginManager.global.$message?.success?.(`已下载 ${res.writtenFiles[0]}`);
    } else {
      pluginManager.global.$message?.success?.(
        `已打包下载 ${res.writtenFiles.length} 个文件（ZIP）`,
      );
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    pluginManager.global.$message?.error?.(`导出失败：${msg}`);
  } finally {
    exporting.value = false;
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && modalState.isOpen.value) {
    if (isFullscreen.value) {
      isFullscreen.value = false;
    } else {
      modalState.close();
    }
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
});
</script>

<template>
  <Teleport to="body">
    <Transition name="aigen-cg-modal">
      <div
        v-if="modalState.isOpen.value"
        class="aigen-cg-scope aigen-cg-backdrop"
        :class="{ 'is-dark': isDark, 'is-fullscreen': isFullscreen }"
        role="dialog"
        aria-modal="true"
        aria-label="源码直出"
        @click.self="modalState.close()"
      >
        <div class="aigen-cg-modal" :class="{ 'is-fullscreen': isFullscreen }">
          <!-- Minimal Atmospheric Header -->
          <header class="aigen-cg-header">
            <div class="aigen-cg-header__left">
              <span class="aigen-cg-header__icon" aria-hidden="true">
                <svg
                  viewBox="0 0 24 24"
                  width="15"
                  height="15"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <polyline points="16 18 22 12 16 6" />
                  <polyline points="8 6 2 12 8 18" />
                </svg>
              </span>
              <h3 class="aigen-cg-header__title">源码直出</h3>
              <span v-if="result" class="aigen-cg-header__meta">
                {{
                  mode === 'project'
                    ? `${result.files.length} 个文件`
                    : '单页 SFC'
                }}
                <span class="aigen-cg-dot" aria-hidden="true">·</span>
                {{ result.meta.componentCount }} 个节点
                <template v-if="hasBlockingErrors">
                  <span class="aigen-cg-dot" aria-hidden="true">·</span>
                  <span class="aigen-cg-diag__pill is-err">导出已阻止</span>
                </template>
              </span>
            </div>

            <div class="aigen-cg-header__right">
              <button
                type="button"
                class="aigen-cg-icon-btn"
                :title="isFullscreen ? '退出全屏 (Esc)' : '全屏预览'"
                :aria-label="isFullscreen ? '退出全屏' : '全屏预览'"
                @click="isFullscreen = !isFullscreen"
              >
                <svg
                  v-if="!isFullscreen"
                  viewBox="0 0 24 24"
                  width="15"
                  height="15"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="15 3 21 3 21 9" />
                  <polyline points="9 21 3 21 3 15" />
                  <line x1="21" y1="3" x2="14" y2="10" />
                  <line x1="3" y1="21" x2="10" y2="14" />
                </svg>
                <svg
                  v-else
                  viewBox="0 0 24 24"
                  width="15"
                  height="15"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="4 14 10 14 10 20" />
                  <polyline points="20 10 14 10 14 4" />
                  <line x1="14" y1="10" x2="21" y2="3" />
                  <line x1="3" y1="21" x2="10" y2="14" />
                </svg>
              </button>
              <button
                type="button"
                class="aigen-cg-icon-btn"
                title="关闭 (Esc)"
                aria-label="关闭弹窗"
                @click="modalState.close()"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="16"
                  height="16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.85"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
          </header>

          <!-- 3-Column Enterprise Workbench: Configure -> Browse -> Inspect -->
          <main class="aigen-cg-workbench">
            <!-- Column 1: Persistent Configuration Panel -->
            <aside class="aigen-cg-config" aria-label="出码配置">
              <div class="aigen-cg-config__section">
                <div class="aigen-cg-field__label">导出形态</div>
                <div class="aigen-cg-seg" role="group" aria-label="导出形态">
                  <button
                    type="button"
                    :class="{ 'is-active': mode === 'project' }"
                    :aria-pressed="mode === 'project'"
                    @click="mode = 'project'"
                  >
                    完整 Vite 工程
                  </button>
                  <button
                    type="button"
                    :class="{ 'is-active': mode === 'sfc' }"
                    :aria-pressed="mode === 'sfc'"
                    @click="mode = 'sfc'"
                  >
                    单页 SFC
                  </button>
                </div>
              </div>

              <div class="aigen-cg-config__section">
                <div class="aigen-cg-field__label">目标组件库</div>
                <div class="aigen-cg-seg" role="group" aria-label="目标组件库">
                  <button
                    type="button"
                    :class="{ 'is-active': targetUi === 'element-plus' }"
                    :aria-pressed="targetUi === 'element-plus'"
                    @click="targetUi = 'element-plus'"
                  >
                    Element Plus
                  </button>
                  <button
                    type="button"
                    :class="{ 'is-active': targetUi === 'antd' }"
                    :aria-pressed="targetUi === 'antd'"
                    @click="targetUi = 'antd'"
                  >
                    Ant Design Vue
                  </button>
                </div>
              </div>

              <div class="aigen-cg-config__section">
                <div class="aigen-cg-field__label">脚本语言</div>
                <div class="aigen-cg-seg" role="group" aria-label="脚本语言">
                  <button
                    type="button"
                    :class="{ 'is-active': lang === 'ts' }"
                    :aria-pressed="lang === 'ts'"
                    @click="lang = 'ts'"
                  >
                    TypeScript
                  </button>
                  <button
                    type="button"
                    :class="{ 'is-active': lang === 'js' }"
                    :aria-pressed="lang === 'js'"
                    @click="lang = 'js'"
                  >
                    JavaScript
                  </button>
                </div>
              </div>

              <div class="aigen-cg-divider"></div>

              <div class="aigen-cg-config__section">
                <label class="aigen-cg-field__label" for="aigen-cg-page-name">
                  页面组件名
                </label>
                <div class="aigen-cg-input-box">
                  <input
                    id="aigen-cg-page-name"
                    v-model.trim="pageName"
                    type="text"
                    class="aigen-cg-input-box__field"
                    placeholder="GeneratedPage"
                    spellcheck="false"
                  />
                  <span class="aigen-cg-input-box__suffix">.vue</span>
                </div>
              </div>

              <div v-if="mode === 'project'" class="aigen-cg-config__section">
                <label
                  class="aigen-cg-field__label"
                  for="aigen-cg-project-name"
                >
                  工程包名
                </label>
                <div class="aigen-cg-input-box">
                  <input
                    id="aigen-cg-project-name"
                    v-model.trim="projectName"
                    type="text"
                    class="aigen-cg-input-box__field"
                    placeholder="aigen-generated-app"
                    spellcheck="false"
                  />
                </div>
              </div>

              <div class="aigen-cg-config__section">
                <label class="aigen-cg-switch-row">
                  <span class="aigen-cg-switch-row__text">
                    <span class="aigen-cg-switch-row__title">CSS scoped</span>
                    <span class="aigen-cg-switch-row__desc">
                      为页面样式附加组件作用域
                    </span>
                  </span>
                  <span class="aigen-cg-switch" :class="{ 'is-on': scopedCss }">
                    <input
                      v-model="scopedCss"
                      type="checkbox"
                      class="aigen-cg-switch__input"
                      aria-label="CSS scoped"
                    />
                    <span class="aigen-cg-switch__thumb"></span>
                  </span>
                </label>

                <p v-if="scopedCss" class="aigen-cg-inline-note">
                  已开启 <code>&lt;style scoped&gt;</code>：若页面 CSS
                  覆盖组件库内部类名或 Teleport 弹窗，需配合
                  <code>:deep(...)</code>。
                </p>
              </div>
            </aside>

            <!-- Column 2: File Explorer (auto-hidden in single-file SFC mode) -->
            <aside
              v-if="showExplorer"
              class="aigen-cg-explorer"
              aria-label="工程文件树"
            >
              <div class="aigen-cg-explorer__search">
                <svg
                  class="aigen-cg-explorer__search-icon"
                  viewBox="0 0 24 24"
                  width="13"
                  height="13"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  v-model="fileSearch"
                  type="text"
                  class="aigen-cg-explorer__search-input"
                  placeholder="过滤文件…"
                  aria-label="过滤工程文件"
                />
                <button
                  v-if="fileSearch"
                  type="button"
                  class="aigen-cg-explorer__clear"
                  aria-label="清空过滤"
                  @click="fileSearch = ''"
                >
                  ×
                </button>
              </div>

              <div class="aigen-cg-explorer__head">
                <label class="aigen-cg-check-label">
                  <span
                    class="aigen-cg-check"
                    :class="{
                      'is-checked': allSelected,
                      'is-indeterminate': partiallySelected,
                    }"
                  >
                    <input
                      type="checkbox"
                      :checked="allSelected"
                      :indeterminate="partiallySelected"
                      class="aigen-cg-check__native"
                      @change="toggleSelectAll"
                    />
                    <svg
                      v-if="allSelected"
                      viewBox="0 0 12 12"
                      width="10"
                      height="10"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <polyline points="2.5 6.2 5 8.6 9.5 3.4" />
                    </svg>
                    <svg
                      v-else-if="partiallySelected"
                      viewBox="0 0 12 12"
                      width="10"
                      height="10"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      aria-hidden="true"
                    >
                      <line x1="2.5" y1="6" x2="9.5" y2="6" />
                    </svg>
                  </span>
                  <span class="aigen-cg-explorer__count">
                    文件树 · {{ selectedFiles.length }}/{{ files.length }}
                  </span>
                </label>

                <button
                  v-if="allDirPaths.length > 0"
                  type="button"
                  class="aigen-cg-micro-btn"
                  :title="allDirsCollapsed ? '展开全部目录' : '折叠全部目录'"
                  :aria-label="
                    allDirsCollapsed ? '展开全部目录' : '折叠全部目录'
                  "
                  @click="toggleCollapseAllDirs"
                >
                  <svg
                    viewBox="0 0 24 24"
                    width="13"
                    height="13"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.85"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <template v-if="allDirsCollapsed">
                      <polyline points="7 15 12 20 17 15" />
                      <polyline points="7 9 12 4 17 9" />
                    </template>
                    <template v-else>
                      <polyline points="7 20 12 15 17 20" />
                      <polyline points="7 4 12 9 17 4" />
                    </template>
                  </svg>
                </button>
              </div>

              <ul v-if="flatTreeRows.length > 0" class="aigen-cg-tree">
                <li
                  v-for="row in flatTreeRows"
                  :key="row.node.path"
                  class="aigen-cg-tree__item"
                  :class="{
                    'is-dir': row.node.isDir,
                    'is-active':
                      !row.node.isDir && activeFilePath === row.node.path,
                  }"
                  :style="{ paddingLeft: `${10 + row.depth * 14}px` }"
                  @click="
                    row.node.isDir
                      ? toggleDirCollapse(row.node.path)
                      : (activeFilePath = row.node.path)
                  "
                >
                  <template v-if="row.node.isDir">
                    <svg
                      class="aigen-cg-tree__chevron"
                      :class="{
                        'is-open':
                          Boolean(fileSearch.trim()) ||
                          !collapsedDirs.has(row.node.path),
                      }"
                      viewBox="0 0 24 24"
                      width="12"
                      height="12"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <polyline points="9 18 15 12 9 6" />
                    </svg>
                    <span
                      class="aigen-cg-check"
                      :class="{
                        'is-checked':
                          getDirSelectionState(row.node.path) === 'all',
                        'is-indeterminate':
                          getDirSelectionState(row.node.path) === 'partial',
                      }"
                      @click.stop
                    >
                      <input
                        type="checkbox"
                        :checked="getDirSelectionState(row.node.path) === 'all'"
                        :indeterminate="
                          getDirSelectionState(row.node.path) === 'partial'
                        "
                        class="aigen-cg-check__native"
                        :aria-label="`勾选目录 ${row.node.name}`"
                        @change="toggleDirSelection(row.node.path)"
                      />
                      <svg
                        v-if="getDirSelectionState(row.node.path) === 'all'"
                        viewBox="0 0 12 12"
                        width="10"
                        height="10"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        <polyline points="2.5 6.2 5 8.6 9.5 3.4" />
                      </svg>
                      <svg
                        v-else-if="
                          getDirSelectionState(row.node.path) === 'partial'
                        "
                        viewBox="0 0 12 12"
                        width="10"
                        height="10"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        aria-hidden="true"
                      >
                        <line x1="2.5" y1="6" x2="9.5" y2="6" />
                      </svg>
                    </span>
                    <svg
                      class="aigen-cg-tree__folder-icon"
                      viewBox="0 0 24 24"
                      width="14"
                      height="14"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.8"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path
                        d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"
                      />
                    </svg>
                    <span class="aigen-cg-tree__name" :title="row.node.path">
                      {{ row.node.name }}
                    </span>
                  </template>

                  <template v-else>
                    <span
                      class="aigen-cg-check"
                      :class="{
                        'is-checked': selectedPaths.has(row.node.path),
                      }"
                      @click.stop
                    >
                      <input
                        type="checkbox"
                        :checked="selectedPaths.has(row.node.path)"
                        class="aigen-cg-check__native"
                        :aria-label="`勾选文件 ${row.node.name}`"
                        @change="toggleFileSelection(row.node.path)"
                      />
                      <svg
                        v-if="selectedPaths.has(row.node.path)"
                        viewBox="0 0 12 12"
                        width="10"
                        height="10"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        <polyline points="2.5 6.2 5 8.6 9.5 3.4" />
                      </svg>
                    </span>
                    <span
                      class="aigen-cg-file-icon"
                      :class="`is-${getFileIconKind(row.node.name)}`"
                      aria-hidden="true"
                    >
                      <svg
                        v-if="getFileIconKind(row.node.name) === 'vue'"
                        viewBox="0 0 24 24"
                        width="13"
                        height="13"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.9"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      >
                        <polygon points="2 4 12 21 22 4 17.5 4 12 13.5 6.5 4" />
                      </svg>
                      <svg
                        v-else
                        viewBox="0 0 24 24"
                        width="13"
                        height="13"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      >
                        <path
                          d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
                        />
                        <polyline points="14 2 14 8 20 8" />
                      </svg>
                    </span>
                    <span class="aigen-cg-tree__name" :title="row.node.path">
                      {{ row.node.name }}
                    </span>
                  </template>
                </li>
              </ul>

              <div v-else class="aigen-cg-explorer__empty">
                未匹配到「{{ fileSearch }}」相关文件
              </div>
            </aside>

            <!-- Column 3: Shiki Syntax-Highlighted Code Viewport -->
            <section class="aigen-cg-viewer" aria-label="源码预览">
              <div class="aigen-cg-viewer__bar">
                <div class="aigen-cg-breadcrumbs">
                  <template v-if="activeBreadcrumbs.length > 0">
                    <template
                      v-for="(seg, idx) in activeBreadcrumbs"
                      :key="`${idx}-${seg}`"
                    >
                      <svg
                        v-if="idx > 0"
                        class="aigen-cg-breadcrumbs__sep"
                        viewBox="0 0 24 24"
                        width="12"
                        height="12"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        <polyline points="9 18 15 12 9 6" />
                      </svg>
                      <span
                        class="aigen-cg-breadcrumbs__item"
                        :class="{
                          'is-leaf': idx === activeBreadcrumbs.length - 1,
                        }"
                      >
                        {{ seg }}
                      </span>
                    </template>
                  </template>
                  <span v-else class="aigen-cg-breadcrumbs__item">
                    未选择文件
                  </span>
                </div>

                <div class="aigen-cg-viewer__actions">
                  <span v-if="activeFile" class="aigen-cg-viewer__stats">
                    {{ activeLineCount }} 行 · {{ activeFileSizeLabel }}
                  </span>
                  <span v-if="activeFile?.language" class="aigen-cg-lang-tag">
                    {{ activeFile.language.toUpperCase() }}
                  </span>
                  <button
                    type="button"
                    class="aigen-cg-copy-btn"
                    :class="{ 'is-copied': copied }"
                    :disabled="!activeFile"
                    @click="handleCopyActive"
                  >
                    <svg
                      v-if="!copied"
                      viewBox="0 0 24 24"
                      width="13"
                      height="13"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.85"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                      <path
                        d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"
                      />
                    </svg>
                    <svg
                      v-else
                      viewBox="0 0 24 24"
                      width="13"
                      height="13"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2.1"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    <span>{{ copied ? '已复制' : '复制代码' }}</span>
                  </button>
                </div>
              </div>

              <div class="aigen-cg-code-stage">
                <div
                  v-if="loading"
                  class="aigen-cg-progress-bar"
                  aria-label="正在重新编译源码"
                ></div>

                <div v-if="!activeFile && loading" class="aigen-cg-loading">
                  正在编译与格式化源码…
                </div>

                <div v-else class="aigen-cg-code-wrap">
                  <pre class="aigen-cg-code"><code><span
                    v-for="(line, lineIdx) in highlightedLines"
                    :key="lineIdx"
                    class="aigen-cg-code__line"
                  ><span class="aigen-cg-code__ln">{{ lineIdx + 1 }}</span><span class="aigen-cg-code__txt"><template v-if="line.length === 0"> </template><span
                    v-for="(token, tokIdx) in line"
                    :key="tokIdx"
                    :style="{
                      color: token.color,
                      fontStyle: token.fontStyle === 1 ? 'italic' : undefined,
                      fontWeight: token.fontStyle === 2 ? '600' : undefined,
                    }"
                  >{{ token.content }}</span></span></span></code></pre>
                </div>
              </div>

              <!-- Non-Intrusive Diagnostics Drawer -->
              <div v-if="diagnostics.length > 0" class="aigen-cg-diag">
                <button
                  type="button"
                  class="aigen-cg-diag__toggle"
                  @click="showDiagnostics = !showDiagnostics"
                >
                  <span class="aigen-cg-diag__summary">
                    <svg
                      viewBox="0 0 24 24"
                      width="13"
                      height="13"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <circle cx="12" cy="12" r="10" />
                      <line x1="12" y1="8" x2="12" y2="12" />
                      <line x1="12" y1="16" x2="12.01" y2="16" />
                    </svg>
                    <span>编译诊断（{{ diagnostics.length }}）</span>
                    <span
                      v-if="errorCount > 0"
                      class="aigen-cg-diag__pill is-err"
                    >
                      错误 {{ errorCount }}
                    </span>
                    <span
                      v-if="warningCount > 0"
                      class="aigen-cg-diag__pill is-warn"
                    >
                      提示 {{ warningCount }}
                    </span>
                    <span
                      v-if="infoCount > 0"
                      class="aigen-cg-diag__pill is-info"
                    >
                      信息 {{ infoCount }}
                    </span>
                  </span>
                  <svg
                    class="aigen-cg-diag__chevron"
                    :class="{ 'is-open': showDiagnostics }"
                    viewBox="0 0 24 24"
                    width="13"
                    height="13"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="18 15 12 9 6 15" />
                  </svg>
                </button>

                <ul v-if="showDiagnostics" class="aigen-cg-diag__list">
                  <li
                    v-for="(item, idx) in diagnostics"
                    :key="idx"
                    class="aigen-cg-diag__row"
                    :class="[
                      `is-${item.level}`,
                      { 'is-clickable': Boolean(item.filePath) },
                    ]"
                    @click="jumpToDiagnosticFile(item.filePath)"
                  >
                    <span class="aigen-cg-diag__code">{{ item.code }}</span>
                    <span class="aigen-cg-diag__msg">{{ item.message }}</span>
                    <span v-if="item.filePath" class="aigen-cg-diag__file">
                      {{ item.filePath }}
                    </span>
                  </li>
                </ul>
              </div>
            </section>
          </main>

          <!-- Focused Delivery Action Footer -->
          <footer class="aigen-cg-footer">
            <div class="aigen-cg-footer__status">
              <span v-if="hasBlockingErrors" class="aigen-cg-diag__pill is-err">
                {{ exportBlockedReason }}
              </span>
              <span v-else-if="mode === 'project'">
                已选
                <strong>{{ selectedFiles.length }}/{{ files.length }}</strong>
                个文件
                <span class="aigen-cg-dot" aria-hidden="true">·</span>
                {{ selectedTotalSizeLabel }}
              </span>
              <span v-else-if="activeFile">
                单页 SFC
                <span class="aigen-cg-dot" aria-hidden="true">·</span>
                <code>{{ activeFile.fileName }}</code>
                <span class="aigen-cg-dot" aria-hidden="true">·</span>
                {{ activeFileSizeLabel }}
              </span>
            </div>

            <div class="aigen-cg-footer__actions">
              <button
                type="button"
                class="aigen-cg-btn aigen-cg-btn--ghost"
                @click="modalState.close()"
              >
                关闭
              </button>

              <button
                v-if="mode === 'sfc' && selectedFiles.length === 1"
                type="button"
                class="aigen-cg-btn aigen-cg-btn--primary"
                :disabled="
                  exporting || loading || hasBlockingErrors || !activeFile
                "
                :title="exportBlockedReason || undefined"
                @click="handleExport('single')"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="14"
                  height="14"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.9"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                <span>{{ exporting ? '正在导出…' : '下载 .vue 文件' }}</span>
              </button>

              <template v-else>
                <button
                  type="button"
                  class="aigen-cg-btn aigen-cg-btn--secondary"
                  :disabled="
                    exporting ||
                    loading ||
                    selectedFiles.length === 0 ||
                    hasBlockingErrors
                  "
                  :title="exportBlockedReason || undefined"
                  @click="handleExport('zip')"
                >
                  <svg
                    viewBox="0 0 24 24"
                    width="14"
                    height="14"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.85"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                  <span>下载 ZIP</span>
                </button>

                <button
                  type="button"
                  class="aigen-cg-btn aigen-cg-btn--primary"
                  :disabled="
                    exporting ||
                    loading ||
                    selectedFiles.length === 0 ||
                    hasBlockingErrors
                  "
                  :title="
                    exportBlockedReason ||
                    (canWriteDir
                      ? '通过浏览器本地文件系统直接写入项目目录'
                      : '当前浏览器不支持直写本地目录，点击将自动打包为 ZIP 下载')
                  "
                  @click="handleExport('directory')"
                >
                  <svg
                    v-if="canWriteDir"
                    viewBox="0 0 24 24"
                    width="14"
                    height="14"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.9"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path
                      d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"
                    />
                  </svg>
                  <svg
                    v-else
                    viewBox="0 0 24 24"
                    width="14"
                    height="14"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.9"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                  <span>
                    {{
                      exporting
                        ? '正在写入…'
                        : canWriteDir
                          ? '写入本地目录'
                          : '导出工程 (ZIP)'
                    }}
                  </span>
                </button>
              </template>
            </div>
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
/* Enter / Exit Transition */
.aigen-cg-modal-enter-active,
.aigen-cg-modal-leave-active {
  transition: opacity 0.18s var(--cg-ease);
}

.aigen-cg-modal-enter-active .aigen-cg-modal,
.aigen-cg-modal-leave-active .aigen-cg-modal {
  transition:
    transform 0.2s var(--cg-ease),
    opacity 0.18s var(--cg-ease);
}

.aigen-cg-modal-enter-from,
.aigen-cg-modal-leave-to {
  opacity: 0;
}

.aigen-cg-modal-enter-from .aigen-cg-modal,
.aigen-cg-modal-leave-to .aigen-cg-modal {
  opacity: 0;
  transform: translateY(6px) scale(0.988);
}

/* Backdrop & Shell */
.aigen-cg-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: var(--cg-backdrop);
  backdrop-filter: blur(4px);
}

.aigen-cg-backdrop.is-fullscreen {
  padding: 0;
}

.aigen-cg-modal {
  display: flex;
  flex-direction: column;
  width: min(1320px, 94vw);
  height: min(820px, 90vh);
  background: var(--cg-surface);
  color: var(--cg-text);
  border-radius: var(--cg-radius-lg);
  box-shadow: var(--cg-shadow-modal);
  overflow: hidden;
  font-size: 13px;
}

.aigen-cg-modal.is-fullscreen {
  width: 100vw;
  height: 100vh;
  border-radius: 0;
  box-shadow: none;
}

/* Header */
.aigen-cg-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 52px;
  padding: 0 16px 0 18px;
  flex-shrink: 0;
  background: var(--cg-surface);
  border-bottom: 1px solid var(--cg-border);
}

.aigen-cg-header__left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.aigen-cg-header__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: var(--cg-radius-sm);
  background: var(--cg-primary-soft);
  color: var(--cg-primary);
  flex-shrink: 0;
}

.aigen-cg-header__title {
  margin: 0;
  font-size: 14.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--cg-text);
}

.aigen-cg-header__meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--cg-text-muted);
  background: var(--cg-surface-subtle);
  border-radius: 999px;
}

.aigen-cg-dot {
  opacity: 0.55;
}

.aigen-cg-header__right {
  display: flex;
  align-items: center;
  gap: 4px;
}

.aigen-cg-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: none;
  border-radius: var(--cg-radius-sm);
  background: transparent;
  color: var(--cg-text-muted);
  cursor: pointer;
  transition:
    background-color 0.15s var(--cg-ease),
    color 0.15s var(--cg-ease);
}

.aigen-cg-icon-btn:hover {
  background: var(--cg-surface-hover);
  color: var(--cg-text);
}

/* 3-Column Workbench */
.aigen-cg-workbench {
  flex: 1;
  min-height: 0;
  display: flex;
}

/* Column 1: Configuration Panel */
.aigen-cg-config {
  width: 256px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 16px;
  overflow-y: auto;
  background: var(--cg-surface-chrome);
  border-right: 1px solid var(--cg-border);
}

.aigen-cg-config__section {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.aigen-cg-field__label {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--cg-text-muted);
  letter-spacing: 0.01em;
}

.aigen-cg-divider {
  height: 1px;
  background: var(--cg-border-subtle);
  margin: 2px 0;
}

/* Soft Elevated Segmented Control (Linear / Vercel style) */
.aigen-cg-seg {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3px;
  padding: 3px;
  background: var(--cg-surface-subtle);
  border-radius: var(--cg-radius-md);
  border: 1px solid var(--cg-border-subtle);
}

.aigen-cg-seg button {
  position: relative;
  border: none;
  background: transparent;
  color: var(--cg-text-muted);
  height: 28px;
  padding: 0 8px;
  font-size: 12px;
  font-weight: 500;
  border-radius: 5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  transition:
    background-color 0.16s var(--cg-ease),
    color 0.16s var(--cg-ease),
    box-shadow 0.16s var(--cg-ease);
}

.aigen-cg-seg button:hover:not(.is-active) {
  color: var(--cg-text);
}

.aigen-cg-seg button.is-active {
  background: var(--cg-surface-elevated);
  color: var(--cg-text);
  box-shadow: var(--cg-shadow-seg-thumb);
}

/* Hairline Input Box */
.aigen-cg-input-box {
  display: flex;
  align-items: center;
  height: 32px;
  padding: 0 10px;
  border-radius: var(--cg-radius-sm);
  border: 1px solid var(--cg-border);
  background: var(--cg-surface);
  transition:
    border-color 0.15s var(--cg-ease),
    box-shadow 0.15s var(--cg-ease);
}

.aigen-cg-input-box:focus-within {
  border-color: var(--cg-primary);
  box-shadow: 0 0 0 3px var(--cg-primary-soft);
}

.aigen-cg-input-box__field {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: none;
  outline: none !important;
  background: transparent;
  color: var(--cg-text);
  font-family: var(--cg-font-mono);
  font-size: 12px;
}

.aigen-cg-input-box__field::placeholder {
  color: var(--cg-text-muted);
  opacity: 0.7;
}

.aigen-cg-input-box__suffix {
  font-family: var(--cg-font-mono);
  font-size: 11.5px;
  color: var(--cg-text-muted);
  margin-left: 4px;
  user-select: none;
}

/* Custom Toggle Switch */
.aigen-cg-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  cursor: pointer;
  user-select: none;
}

.aigen-cg-switch-row__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.aigen-cg-switch-row__title {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--cg-text);
}

.aigen-cg-switch-row__desc {
  font-size: 11px;
  color: var(--cg-text-muted);
  line-height: 1.35;
}

.aigen-cg-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 34px;
  height: 20px;
  padding: 2px;
  border-radius: 999px;
  background: var(--cg-border-strong);
  flex-shrink: 0;
  transition: background-color 0.18s var(--cg-ease);
}

.aigen-cg-switch.is-on {
  background: var(--cg-primary);
}

.aigen-cg-switch__input {
  position: absolute;
  inset: 0;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

.aigen-cg-switch__thumb {
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: #ffffff;
  box-shadow: 0 1px 2px rgb(15 23 42 / 0.24);
  transform: translateX(0);
  transition: transform 0.18s var(--cg-ease);
  pointer-events: none;
}

.aigen-cg-switch.is-on .aigen-cg-switch__thumb {
  transform: translateX(14px);
}

.aigen-cg-inline-note {
  margin: 4px 0 0;
  padding: 8px 10px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--cg-warning);
  background: var(--cg-warning-soft);
  border: 1px solid var(--cg-warning-border);
  border-radius: var(--cg-radius-sm);
}

.aigen-cg-inline-note code {
  font-family: var(--cg-font-mono);
  font-size: 11px;
}

/* Column 2: File Explorer */
.aigen-cg-explorer {
  width: 244px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--cg-surface);
  border-right: 1px solid var(--cg-border);
}

.aigen-cg-explorer__search {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 42px;
  padding: 0 10px 0 12px;
  border-bottom: 1px solid var(--cg-border-subtle);
  flex-shrink: 0;
}

.aigen-cg-explorer__search-icon {
  color: var(--cg-text-muted);
  flex-shrink: 0;
}

.aigen-cg-explorer__search-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none !important;
  background: transparent;
  font-size: 12px;
  color: var(--cg-text);
}

.aigen-cg-explorer__search-input::placeholder {
  color: var(--cg-text-muted);
  opacity: 0.75;
}

.aigen-cg-explorer__clear {
  border: none;
  background: transparent;
  color: var(--cg-text-muted);
  font-size: 14px;
  line-height: 1;
  padding: 2px 4px;
  border-radius: 4px;
  cursor: pointer;
}

.aigen-cg-explorer__clear:hover {
  color: var(--cg-text);
  background: var(--cg-surface-hover);
}

.aigen-cg-explorer__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 10px 7px 12px;
  border-bottom: 1px solid var(--cg-border-subtle);
  flex-shrink: 0;
}

.aigen-cg-check-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  user-select: none;
}

.aigen-cg-explorer__count {
  font-size: 11.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--cg-text-muted);
}

.aigen-cg-micro-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: var(--cg-radius-xs);
  background: transparent;
  color: var(--cg-text-muted);
  cursor: pointer;
  transition:
    background-color 0.14s var(--cg-ease),
    color 0.14s var(--cg-ease);
}

.aigen-cg-micro-btn:hover {
  background: var(--cg-surface-hover);
  color: var(--cg-text);
}

/* Custom Enterprise Checkbox */
.aigen-cg-check {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  border-radius: 3.5px;
  border: 1px solid var(--cg-border-strong);
  background: var(--cg-surface);
  color: var(--cg-primary-fg);
  flex-shrink: 0;
  transition:
    background-color 0.14s var(--cg-ease),
    border-color 0.14s var(--cg-ease);
}

.aigen-cg-check.is-checked,
.aigen-cg-check.is-indeterminate {
  background: var(--cg-primary);
  border-color: var(--cg-primary);
}

.aigen-cg-check__native {
  position: absolute;
  inset: -4px;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

/* Tree */
.aigen-cg-tree {
  flex: 1;
  overflow: auto;
  list-style: none;
  margin: 0;
  padding: 6px;
}

.aigen-cg-tree__item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 29px;
  padding-right: 10px;
  border-radius: var(--cg-radius-sm);
  cursor: pointer;
  font-size: 12.5px;
  color: var(--cg-text-secondary);
  white-space: nowrap;
  transition:
    background-color 0.12s var(--cg-ease),
    color 0.12s var(--cg-ease);
}

.aigen-cg-tree__item.is-dir {
  color: var(--cg-text);
  font-weight: 500;
}

.aigen-cg-tree__item:hover {
  background: var(--cg-surface-hover);
  color: var(--cg-text);
}

.aigen-cg-tree__item.is-active {
  background: var(--cg-surface-active);
  color: var(--cg-primary);
  font-weight: 500;
}

.aigen-cg-tree__chevron {
  color: var(--cg-text-muted);
  flex-shrink: 0;
  transition: transform 0.15s var(--cg-ease);
}

.aigen-cg-tree__chevron.is-open {
  transform: rotate(90deg);
}

.aigen-cg-tree__folder-icon {
  color: var(--cg-text-muted);
  flex-shrink: 0;
}

.aigen-cg-file-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--cg-text-muted);
}

.aigen-cg-file-icon.is-vue {
  color: oklch(0.6 0.16 156);
}

.aigen-cg-file-icon.is-ts {
  color: oklch(0.58 0.17 252);
}

.aigen-cg-file-icon.is-js {
  color: oklch(0.66 0.16 82);
}

.aigen-cg-file-icon.is-json {
  color: oklch(0.62 0.14 68);
}

.aigen-cg-file-icon.is-css {
  color: oklch(0.58 0.17 295);
}

.aigen-cg-file-icon.is-html {
  color: oklch(0.62 0.17 38);
}

.aigen-cg-tree__name {
  overflow: hidden;
  text-overflow: ellipsis;
}

.aigen-cg-explorer__empty {
  padding: 28px 16px;
  text-align: center;
  font-size: 12px;
  color: var(--cg-text-muted);
}

/* Column 3: Code Viewport */
.aigen-cg-viewer {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--cg-code-bg);
}

.aigen-cg-viewer__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: 42px;
  padding: 0 14px 0 16px;
  flex-shrink: 0;
  background: var(--cg-surface);
  border-bottom: 1px solid var(--cg-border-subtle);
}

.aigen-cg-breadcrumbs {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
  font-family: var(--cg-font-mono);
  font-size: 12px;
}

.aigen-cg-breadcrumbs__sep {
  color: var(--cg-text-muted);
  opacity: 0.5;
  flex-shrink: 0;
}

.aigen-cg-breadcrumbs__item {
  color: var(--cg-text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.aigen-cg-breadcrumbs__item.is-leaf {
  color: var(--cg-text);
  font-weight: 500;
}

.aigen-cg-viewer__actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.aigen-cg-viewer__stats {
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--cg-text-muted);
}

.aigen-cg-lang-tag {
  font-family: var(--cg-font-mono);
  font-size: 10.5px;
  font-weight: 500;
  padding: 2px 6px;
  border-radius: var(--cg-radius-xs);
  background: var(--cg-surface-subtle);
  color: var(--cg-text-muted);
  letter-spacing: 0.03em;
}

.aigen-cg-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  font-size: 12px;
  font-weight: 500;
  color: var(--cg-text-secondary);
  background: var(--cg-surface);
  border: 1px solid var(--cg-border);
  border-radius: var(--cg-radius-sm);
  cursor: pointer;
  transition:
    background-color 0.15s var(--cg-ease),
    border-color 0.15s var(--cg-ease),
    color 0.15s var(--cg-ease);
}

.aigen-cg-copy-btn:hover:not(:disabled) {
  color: var(--cg-text);
  border-color: var(--cg-border-strong);
  background: var(--cg-surface-hover);
}

.aigen-cg-copy-btn.is-copied {
  color: var(--cg-success);
  border-color: color-mix(in oklch, var(--cg-success) 35%, transparent);
  background: var(--cg-success-soft);
}

.aigen-cg-copy-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* Code Stage */
.aigen-cg-code-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

@keyframes aigen-cg-indeterminate {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(300%);
  }
}

.aigen-cg-progress-bar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  overflow: hidden;
  z-index: 2;
  background: var(--cg-primary-soft);
}

.aigen-cg-progress-bar::after {
  content: '';
  display: block;
  width: 34%;
  height: 100%;
  background: var(--cg-primary);
  animation: aigen-cg-indeterminate 1.1s var(--cg-ease) infinite;
}

.aigen-cg-loading {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12.5px;
  color: var(--cg-text-muted);
}

.aigen-cg-code-wrap {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: var(--cg-code-bg);
}

.aigen-cg-code {
  margin: 0;
  padding: 12px 0;
  min-width: max-content;
  font-family: var(--cg-font-mono);
  font-size: 12.5px;
  line-height: 1.68;
  tab-size: 2;
}

.aigen-cg-code__line {
  display: flex;
  padding-right: 20px;
}

.aigen-cg-code__line:hover {
  background: var(--cg-code-line-hover);
}

.aigen-cg-code__ln {
  width: 52px;
  flex-shrink: 0;
  padding-right: 14px;
  margin-right: 14px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: var(--cg-code-ln);
  background: var(--cg-code-gutter-bg);
  border-right: 1px solid var(--cg-border-subtle);
  user-select: none;
}

.aigen-cg-code__txt {
  white-space: pre;
}

/* Diagnostics Drawer */
.aigen-cg-diag {
  flex-shrink: 0;
  border-top: 1px solid var(--cg-border);
  background: var(--cg-surface-chrome);
}

.aigen-cg-diag__toggle {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 34px;
  padding: 0 14px;
  border: none;
  background: transparent;
  font-size: 12px;
  font-weight: 500;
  color: var(--cg-text-secondary);
  cursor: pointer;
}

.aigen-cg-diag__toggle:hover {
  background: var(--cg-surface-hover);
}

.aigen-cg-diag__summary {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.aigen-cg-diag__pill {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.aigen-cg-diag__pill.is-warn {
  color: var(--cg-warning);
  background: var(--cg-warning-soft);
}

.aigen-cg-diag__pill.is-err {
  color: var(--cg-danger);
  background: var(--cg-danger-soft);
}

.aigen-cg-diag__pill.is-info {
  color: var(--cg-primary);
  background: var(--cg-primary-soft);
}

.aigen-cg-diag__chevron {
  color: var(--cg-text-muted);
  transition: transform 0.16s var(--cg-ease);
}

.aigen-cg-diag__chevron.is-open {
  transform: rotate(180deg);
}

.aigen-cg-diag__list {
  max-height: 128px;
  overflow: auto;
  margin: 0;
  padding: 2px 10px 10px;
  list-style: none;
}

.aigen-cg-diag__row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 4px 6px;
  border-radius: var(--cg-radius-xs);
  font-size: 12px;
  line-height: 1.45;
}

.aigen-cg-diag__row.is-clickable {
  cursor: pointer;
}

.aigen-cg-diag__row.is-clickable:hover {
  background: var(--cg-surface-hover);
}

.aigen-cg-diag__row.is-warning .aigen-cg-diag__code {
  color: var(--cg-warning);
}

.aigen-cg-diag__row.is-error .aigen-cg-diag__code {
  color: var(--cg-danger);
}

.aigen-cg-diag__row.is-info .aigen-cg-diag__code {
  color: var(--cg-primary);
}

.aigen-cg-diag__code {
  font-family: var(--cg-font-mono);
  font-size: 11px;
  font-weight: 600;
  flex-shrink: 0;
}

.aigen-cg-diag__msg {
  flex: 1;
  color: var(--cg-text-secondary);
}

.aigen-cg-diag__file {
  font-family: var(--cg-font-mono);
  font-size: 11px;
  color: var(--cg-text-muted);
  flex-shrink: 0;
}

/* Footer */
.aigen-cg-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 54px;
  padding: 0 18px;
  flex-shrink: 0;
  background: var(--cg-surface);
  border-top: 1px solid var(--cg-border);
}

.aigen-cg-footer__status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--cg-text-muted);
}

.aigen-cg-footer__status > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.aigen-cg-footer__status strong {
  color: var(--cg-text);
  font-weight: 600;
}

.aigen-cg-footer__status code {
  font-family: var(--cg-font-mono);
  font-size: 11.5px;
  color: var(--cg-text-secondary);
}

.aigen-cg-footer__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.aigen-cg-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 13px;
  font-size: 12.5px;
  font-weight: 500;
  border-radius: var(--cg-radius-sm);
  border: 1px solid transparent;
  cursor: pointer;
  transition:
    background-color 0.15s var(--cg-ease),
    border-color 0.15s var(--cg-ease),
    color 0.15s var(--cg-ease),
    opacity 0.15s var(--cg-ease);
}

.aigen-cg-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.aigen-cg-btn--ghost {
  background: transparent;
  color: var(--cg-text-secondary);
}

.aigen-cg-btn--ghost:hover:not(:disabled) {
  background: var(--cg-surface-hover);
  color: var(--cg-text);
}

.aigen-cg-btn--secondary {
  background: var(--cg-surface);
  border-color: var(--cg-border);
  color: var(--cg-text);
}

.aigen-cg-btn--secondary:hover:not(:disabled) {
  border-color: var(--cg-border-strong);
  background: var(--cg-surface-hover);
}

.aigen-cg-btn--primary {
  background: var(--cg-primary);
  border-color: var(--cg-primary);
  color: var(--cg-primary-fg);
}

.aigen-cg-btn--primary:hover:not(:disabled) {
  filter: brightness(1.06);
}

.aigen-cg-btn--primary:active:not(:disabled) {
  filter: brightness(0.96);
}

/* Refined Thin Scrollbars */
.aigen-cg-config::-webkit-scrollbar,
.aigen-cg-tree::-webkit-scrollbar,
.aigen-cg-code-wrap::-webkit-scrollbar,
.aigen-cg-diag__list::-webkit-scrollbar {
  width: 7px;
  height: 7px;
}

.aigen-cg-config::-webkit-scrollbar-track,
.aigen-cg-tree::-webkit-scrollbar-track,
.aigen-cg-code-wrap::-webkit-scrollbar-track,
.aigen-cg-diag__list::-webkit-scrollbar-track {
  background: transparent;
}

.aigen-cg-config::-webkit-scrollbar-thumb,
.aigen-cg-tree::-webkit-scrollbar-thumb,
.aigen-cg-code-wrap::-webkit-scrollbar-thumb,
.aigen-cg-diag__list::-webkit-scrollbar-thumb {
  background: var(--cg-scrollbar-thumb);
  border-radius: 999px;
}

.aigen-cg-config::-webkit-scrollbar-thumb:hover,
.aigen-cg-tree::-webkit-scrollbar-thumb:hover,
.aigen-cg-code-wrap::-webkit-scrollbar-thumb:hover,
.aigen-cg-diag__list::-webkit-scrollbar-thumb:hover {
  background: var(--cg-scrollbar-thumb-hover);
}

/* Responsive graceful narrowing */
@media (max-width: 960px) {
  .aigen-cg-config {
    width: 224px;
    padding: 12px;
  }

  .aigen-cg-explorer {
    width: 204px;
  }
}
</style>
