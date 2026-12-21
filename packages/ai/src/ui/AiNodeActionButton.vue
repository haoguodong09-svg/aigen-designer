<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import { getAiRuntime } from '../runtime';
import AiIcon from './components/AiIcon.vue';

defineOptions({ name: 'AigenAiNodeAction' });

const props = defineProps<{
  node?: ComponentSchema | null;
}>();

function handleOpenNodeCopilot() {
  const runtime = getAiRuntime();
  if (!runtime || !props.node?.id) return;
  runtime.openNodeCopilot(props.node.id);
}
</script>

<template>
  <div
    v-if="node?.id && node.id !== 'root'"
    title="AI 修改当前节点"
    aria-label="AI 修改当前节点"
    class="aigen-ai-scope aigen-widget-action-item aigen-ai-node-btn pointer-events-auto"
    @click.stop="handleOpenNodeCopilot"
  >
    <AiIcon name="wand-sparkles" :size="13" />
  </div>
</template>

<style scoped>
.aigen-ai-node-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ai-primary-fg);
}
</style>
