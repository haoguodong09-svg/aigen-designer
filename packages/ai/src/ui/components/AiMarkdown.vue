<script lang="ts" setup>
import { computed, ref } from 'vue';

import { stripLeakedToolMarkup } from '../../providers/toolCallMarkupFilter';
import AiIcon from './AiIcon.vue';
import AiInlineTokens from './AiInlineTokens.vue';
import { parseMarkdownBlocks } from './markdownParser';

defineOptions({ name: 'AiMarkdown' });

const props = defineProps<{
  content: string;
}>();

const sanitized = computed(() => stripLeakedToolMarkup(props.content));
const blocks = computed(() => parseMarkdownBlocks(sanitized.value.cleaned));
const copiedIdx = ref<null | number>(null);

async function copyCode(code: string, idx: number) {
  try {
    await navigator.clipboard.writeText(code);
    copiedIdx.value = idx;
    window.setTimeout(() => {
      if (copiedIdx.value === idx) copiedIdx.value = null;
    }, 1600);
  } catch {
    // 忽略无剪贴板权限环境
  }
}
</script>

<template>
  <div class="ai-md">
    <template v-for="(block, idx) in blocks" :key="idx">
      <!-- 标题 h1–h4 -->
      <component
        :is="`h${block.level}`"
        v-if="block.type === 'heading'"
        class="ai-md__heading"
        :class="`is-h${block.level}`"
      >
        <AiInlineTokens :tokens="block.tokens" />
      </component>

      <!-- 分割线 -->
      <hr v-else-if="block.type === 'hr'" class="ai-md__hr" />

      <!-- 引用块 -->
      <blockquote v-else-if="block.type === 'blockquote'" class="ai-md__quote">
        <p
          v-for="(line, li) in block.lines"
          :key="li"
          class="ai-md__quote-line"
        >
          <AiInlineTokens :tokens="line" />
        </p>
      </blockquote>

      <!-- GFM 无外框横线表格 -->
      <div v-else-if="block.type === 'table'" class="ai-md__table-wrap">
        <table class="ai-md__table">
          <thead>
            <tr>
              <th
                v-for="(header, hi) in block.headers"
                :key="hi"
                :style="{ textAlign: block.alignments[hi] ?? 'left' }"
              >
                <AiInlineTokens :tokens="header" />
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, ri) in block.rows" :key="ri">
              <td
                v-for="(cell, ci) in row"
                :key="ci"
                :style="{ textAlign: block.alignments[ci] ?? 'left' }"
              >
                <AiInlineTokens :tokens="cell" />
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- 代码块卡片 -->
      <div v-else-if="block.type === 'code'" class="ai-md__codeblock">
        <div class="ai-md__codeblock-head">
          <span class="ai-md__codeblock-lang">{{ block.lang || 'text' }}</span>
          <button
            type="button"
            class="ai-md__copy-btn"
            @click="copyCode(block.code, idx)"
          >
            <AiIcon :name="copiedIdx === idx ? 'check' : 'copy'" :size="12" />
            <span>{{ copiedIdx === idx ? '已复制' : '复制' }}</span>
          </button>
        </div>
        <pre class="ai-md__codeblock-body" v-text="block.code"></pre>
      </div>

      <!-- 列表（支持一级与二级缩进） -->
      <component
        :is="block.ordered ? 'ol' : 'ul'"
        v-else-if="block.type === 'list'"
        class="ai-md__list"
        :class="{ 'is-ordered': block.ordered }"
      >
        <li
          v-for="(item, ii) in block.items"
          :key="ii"
          :class="{ 'is-nested': item.level === 1 }"
        >
          <AiInlineTokens :tokens="item.tokens" />
        </li>
      </component>

      <!-- 普通段落 -->
      <p v-else class="ai-md__p">
        <AiInlineTokens :tokens="block.tokens" />
      </p>
    </template>

    <div v-if="sanitized.hadMarkup" class="ai-md__markup-note" role="note">
      模型输出了未解析的工具调用标记，已自动隐藏。
    </div>
  </div>
</template>

<style scoped>
.ai-md {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 13.5px;
  line-height: 1.65;
  color: var(--ai-text);
  word-break: break-word;
}

.ai-md__p {
  margin: 0;
  white-space: pre-wrap;
}

.ai-md__heading {
  margin: 6px 0 0;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: -0.012em;
  color: var(--ai-text);
}

.ai-md__heading:first-child {
  margin-top: 0;
}

.ai-md__heading.is-h1 {
  font-size: 16px;
}

.ai-md__heading.is-h2 {
  font-size: 14.5px;
}

.ai-md__heading.is-h3 {
  font-size: 13.5px;
}

.ai-md__heading.is-h4 {
  font-size: 13px;
  color: var(--ai-text-secondary);
}

.ai-md__hr {
  border: 0;
  border-top: 1px solid var(--ai-table-border);
  margin: 4px 0;
}

.ai-md__quote {
  margin: 2px 0;
  padding: 2px 0 2px 12px;
  border-left: 2.5px solid var(--ai-rail-line);
  color: var(--ai-text-secondary);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ai-md__quote-line {
  margin: 0;
  white-space: pre-wrap;
}

.ai-md__list {
  margin: 0;
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.ai-md__list:not(.is-ordered) {
  list-style-type: disc;
}

.ai-md__list:not(.is-ordered) li.is-nested {
  margin-left: 16px;
  list-style-type: circle;
}

.ai-md__list.is-ordered li.is-nested {
  margin-left: 16px;
}

.ai-md__table-wrap {
  margin: 2px 0;
  width: 100%;
  overflow-x: auto;
  padding-bottom: 2px;
  -webkit-overflow-scrolling: touch;
}

.ai-md__table {
  width: max-content;
  min-width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
  line-height: 1.55;
}

.ai-md__table th,
.ai-md__table td {
  padding: 8px 12px;
  border-bottom: 1px solid var(--ai-table-border);
  vertical-align: top;
  word-break: normal;
  overflow-wrap: break-word;
  max-width: 240px;
}

.ai-md__table th:first-child,
.ai-md__table td:first-child {
  padding-left: 2px;
}

.ai-md__table th:last-child,
.ai-md__table td:last-child {
  padding-right: 2px;
}

.ai-md__table thead th {
  font-size: 12px;
  font-weight: 600;
  color: var(--ai-text-muted);
  white-space: nowrap;
}

.ai-md__table tbody td:first-child {
  font-weight: 500;
  color: var(--ai-text);
  white-space: nowrap;
}

.ai-md__table :deep(.ai-md__inline-code) {
  white-space: nowrap;
}

.ai-md__table tbody td:last-child {
  min-width: 160px;
}

.ai-md__table tbody tr:last-child td {
  border-bottom: 0;
}

:deep(.ai-md__inline-code) {
  padding: 1.5px 5px;
  border-radius: 5px;
  background: var(--ai-inline-code-bg);
  font-family: var(--ai-font-mono);
  font-size: 0.87em;
  color: var(--ai-text);
  word-break: break-word;
}

:deep(.ai-md__link) {
  color: var(--ai-primary);
  text-decoration: none;
}

:deep(.ai-md__link:hover) {
  text-decoration: underline;
  text-underline-offset: 2px;
}

:deep(.ai-md__strike) {
  color: var(--ai-text-muted);
  text-decoration: line-through;
}

.ai-md__codeblock {
  border: 1px solid var(--ai-table-border);
  border-radius: 12px;
  background: var(--ai-code-bg);
  overflow: hidden;
}

.ai-md__codeblock-head {
  height: 32px;
  padding: 0 8px 0 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: var(--ai-code-head-bg);
}

.ai-md__codeblock-lang {
  font-size: 11px;
  font-family: var(--ai-font-mono);
  color: var(--ai-text-muted);
}

.ai-md__copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 7px;
  border: 0;
  border-radius: var(--ai-radius-xs);
  background: transparent;
  color: var(--ai-text-muted);
  font-size: 11px;
  cursor: pointer;
  transition:
    background-color 0.14s var(--ai-ease),
    color 0.14s var(--ai-ease);
}

.ai-md__copy-btn:hover {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}

.ai-md__codeblock-body {
  margin: 0;
  padding: 12px;
  max-height: 260px;
  overflow: auto;
  font-family: var(--ai-font-mono);
  font-size: 12px;
  line-height: 1.55;
  color: var(--ai-text);
}

.ai-md__markup-note {
  margin-top: 2px;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--ai-inline-code-bg);
  color: var(--ai-text-muted);
  font-size: 12px;
  line-height: 1.5;
}
</style>
