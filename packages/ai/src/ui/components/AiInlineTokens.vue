<script lang="ts" setup>
import type { InlineToken } from './markdownParser';

defineOptions({ name: 'AiInlineTokens' });

defineProps<{
  tokens: InlineToken[];
}>();
</script>

<template>
  <template v-for="(tok, ti) in tokens" :key="ti">
    <code v-if="tok.type === 'code'" class="ai-md__inline-code">{{
      tok.text
    }}</code>
    <a
      v-else-if="tok.type === 'link'"
      class="ai-md__link"
      :href="tok.href"
      target="_blank"
      rel="noopener noreferrer"
    >
      {{ tok.text }}
    </a>
    <strong v-else-if="tok.type === 'bold'">{{ tok.text }}</strong>
    <em v-else-if="tok.type === 'italic'">{{ tok.text }}</em>
    <del v-else-if="tok.type === 'strike'" class="ai-md__strike">{{
      tok.text
    }}</del>
    <template v-else>{{ tok.text }}</template>
  </template>
</template>
