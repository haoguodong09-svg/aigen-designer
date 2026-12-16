<script lang="ts" setup>
import { onMounted, ref, watch, watchEffect } from 'vue';
import { useRoute } from 'vue-router';

import { pluginManager } from '@aigen-designer/manager';
import { setupPanel } from '@aigen-designer/panel-ui';
import { useClipboard } from '@vueuse/core';
import { Button, message } from 'ant-design-vue';

setupPanel(pluginManager);
// 按需加载 builder 目录下的 Vue 文件源码，避免首屏打包/读取全部示例源码
const files = import.meta.glob<{ default: string }>(
  '@/views/builder/**/*.vue',
  {
    query: '?raw',
  },
);
// 从插件管理器获取 Monaco 编辑器组件
const MonacoEditor = pluginManager.component.get('monacoEditor');
const route = useRoute();
const monacoEditorRef = ref<any>(null);
const pageSFC = ref('');

watch(
  () => route.fullPath,
  async (fullPath) => {
    const path = fullPath.split('/').pop();
    const loader = files[`/src/views/builder/${path}/index.vue`];
    if (!loader) {
      pageSFC.value = '';
      return;
    }
    const mod = await loader();
    pageSFC.value = mod?.default ?? '';
  },
  { immediate: true },
);

const { copy, isSupported } = useClipboard({ source: pageSFC });
const copyCode = async (content: string) => {
  if (!isSupported) {
    message.error('当前浏览器不支持复制功能！');
    return;
  }
  // 调用剪贴板复制函数
  copy(content);
  message.success('代码已复制到剪贴板！');
};

// 监听 pageSFC 的变化，实时更新 Monaco 编辑器内容
watchEffect(() => {
  monacoEditorRef.value?.setValue(pageSFC.value);
});

onMounted(() => {
  import('./highlight').then((r) => r.registerHighlighter());
});
</script>
<template>
  <div class="aigen-page-main flex h-full">
    <div class="flex-1 overflow-y-auto p-2">
      <h2 class="text-24px block pl-8 pt-4">
        {{ route.meta.title }}
      </h2>
      <router-view />
    </div>
    <div class="relative w-0 flex-1">
      <MonacoEditor
        ref="monacoEditorRef"
        :model-value="pageSFC"
        class="h-full"
        theme="vs-dark"
        language="vue"
        read-only
      />
      <Button
        type="primary"
        class="absolute bottom-3 right-4"
        @click="copyCode(pageSFC)"
      >
        一键复制
      </Button>
    </div>
  </div>
</template>
