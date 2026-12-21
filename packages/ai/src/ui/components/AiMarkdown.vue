<script lang="ts" setup>
import { computed, ref } from 'vue';

import AiIcon from './AiIcon.vue';
import { parseMarkdownBlocks } from './markdownParser';

defineOptions({ name: 'AiMarkdown' });

const props = defineProps<{
  content: string;
}>();

const blocks = computed(() => parseMarkdownBlocks(props.content));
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
      <component
        :is="`h${block.level}`"
        v-if="block.type === 'heading'"
        class="ai-md__heading"
        :class="`is-h${block.level}`"
      >
        <template v-for="(tok, ti) in block.tokens" :key="ti">
          <code v-if="tok.type === 'code'" class="ai-md__inline-code">{{
            tok.text
          }}</code>
          <strong v-else-if="tok.type === 'bold'">{{ tok.text }}</strong>
          <em v-else-if="tok.type === 'italic'">{{ tok.text }}</em>
          <template v-else>{{ tok.text }}</template>
        </template>
      </component>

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

      <component
        :is="block.ordered ? 'ol' : 'ul'"
        v-else-if="block.type === 'list'"
        class="ai-md__list"
        :class="{ 'is-ordered': block.ordered }"
      >
        <li v-for="(item, ii) in block.items" :key="ii">
          <template v-for="(tok, ti) in item" :key="ti">
            <code v-if="tok.type === 'code'" class="ai-md__inline-code">{{
              tok.text
            }}</code>
            <strong v-else-if="tok.type === 'bold'">{{ tok.text }}</strong>
            <em v-else-if="tok.type === 'italic'">{{ tok.text }}</em>
            <template v-else>{{ tok.text }}</template>
          </template>
        </li>
      </component>

      <p v-else class="ai-md__p">
        <template v-for="(tok, ti) in block.tokens" :key="ti">
          <code v-if="tok.type === 'code'" class="ai-md__inline-code">{{
            tok.text
          }}</code>
          <strong v-else-if="tok.type === 'bold'">{{ tok.text }}</strong>
          <em v-else-if="tok.type === 'italic'">{{ tok.text }}</em>
          <template v-else>{{ tok.text }}</template>
        </template>
      </p>
    </template>
  </div>
</template>

<style scoped>
.ai-md {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
  line-height: 1.62;
  color: var(--ai-text);
  word-break: break-word;
}

.ai-md__p {
  margin: 0;
  white-space: pre-wrap;
}

.ai-md__heading {
  margin: 2px 0 0;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.ai-md__heading.is-h1 {
  font-size: 15px;
}

.ai-md__heading.is-h2 {
  font-size: 14px;
}

.ai-md__heading.is-h3 {
  font-size: 13px;
}

.ai-md__list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ai-md__inline-code {
  padding: 1px 5px;
  border-radius: var(--ai-radius-xs);
  background: var(--ai-surface-subtle);
  border: 1px solid var(--ai-border);
  font-family: var(--ai-font-mono);
  font-size: 11.5px;
  color: var(--ai-text);
}

.ai-md__codeblock {
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  background: var(--ai-surface-chrome);
  overflow: hidden;
}

.ai-md__codeblock-head {
  height: 28px;
  padding: 0 8px 0 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--ai-border);
  background: var(--ai-surface-subtle);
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
  height: 20px;
  padding: 0 6px;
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
  padding: 10px;
  max-height: 240px;
  overflow: auto;
  font-family: var(--ai-font-mono);
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--ai-text);
}
</style>
