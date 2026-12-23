<script lang="ts" setup>
import type { PageSchema } from '@aigen-designer/types';

import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';

import { AigenDesigner } from '@aigen-designer/core';
import { message } from 'ant-design-vue';

const route = useRoute();
const designerRef = ref<InstanceType<typeof AigenDesigner>>();
const previewUrl = computed(() => {
  const ui = (route.params.ui as string) || 'ant-designe-vue';
  return `/${ui}/preview`;
});
const draftKey = computed(() => {
  const ui = (route.params.ui as string) || 'ant-designe-vue';
  return route.path ? `aigen-designer:draft:${route.path}` : `${ui}:basic`;
});
/**
 * 点击保存按钮操作
 * @param e
 */
function handleSubmit(e: PageSchema) {
  console.log(e);
  message.success('保存成功（基础示例已在控制台输出 PageSchema）');
}
</script>
<template>
  <AigenDesigner
    ref="designerRef"
    :draft-key="draftKey"
    :preview-url="previewUrl"
    title="AigenDesigner基础用法示例"
    @save="handleSubmit"
  >
    <template #header-prefix>
      <div>欢迎使用AigenDesigner设计器</div>
    </template>
  </AigenDesigner>
</template>
