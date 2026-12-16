<script lang="ts" setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';

import { AigenDesignerLoader } from '@aigen-designer/base-ui';
import { pluginManager } from '@aigen-designer/manager';

const route = useRoute();
const uiKey = computed(() => {
  return (route.params.ui as string) || 'ant-designe-vue';
});
const isBuilderRoute = computed(() =>
  route.matched.some((record) => record.name === 'builder'),
);
const canRenderView = computed(
  () => !isBuilderRoute.value || pluginManager.designer.initialized.value,
);
</script>
<template>
  <div :key="uiKey" class="aigen-page-container">
    <router-view v-slot="{ Component }">
      <component :is="Component" v-if="Component && canRenderView" />
      <div v-else class="aigen-loading-box h-full w-full">
        <AigenDesignerLoader v-if="!isBuilderRoute" />
        <span v-else class="text-sm text-gray-400">正在加载示例...</span>
      </div>
    </router-view>
  </div>
</template>
