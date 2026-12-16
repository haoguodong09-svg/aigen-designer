<script lang="ts" setup>
import type { PageSchema } from '@aigen-designer/types';

import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';

import { AigenDesigner } from '@aigen-designer/core';

const route = useRoute();
const designerRef = ref<InstanceType<typeof AigenDesigner>>();
const previewUrl = computed(() => {
  const ui = (route.params.ui as string) || 'ant-designe-vue';
  return `/${ui}/preview`;
});
/**
 * 点击保存按钮操作
 * @param e
 */
function handleSubmit(e: PageSchema) {
  console.log(e);
}
</script>
<template>
  <AigenDesigner
    ref="designerRef"
    :preview-url="previewUrl"
    title="AigenDesigner基础用法示例"
    @save="handleSubmit"
  >
    <template #header-prefix>
      <div>欢迎使用AigenDesigner设计器</div>
    </template>
  </AigenDesigner>
</template>
