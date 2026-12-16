<script lang="ts" setup>
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { useRoute } from 'vue-router';

import { AigenDesignerLoader } from '@aigen-designer/base-ui';
import { AigenPreviewPage } from '@aigen-designer/core';
import { useTheme } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';

const SUPPORTED_UIS = new Set(['ant-designe-vue', 'element-plus', 'naive-ui']);

const route = useRoute();
const { isDark } = useTheme();

// 首屏冷启动即同步解析 ?theme=dark|light，消除暗黑模式独立预览页加载 UI 适配器期间的短暂白屏闪烁
const initialThemeParam =
  typeof route.query.theme === 'string' ? route.query.theme : undefined;
if (initialThemeParam === 'dark' || initialThemeParam === 'light') {
  const dark = initialThemeParam === 'dark';
  isDark.value = dark;
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', dark);
  }
}

const uiReady = ref(false);
const naiveConfigProvider = shallowRef<any>(null);
const naiveDarkTheme = shallowRef<any>(null);

const currentUi = computed(() => {
  const paramUi = route.params.ui as string | undefined;
  return paramUi && SUPPORTED_UIS.has(paramUi) ? paramUi : 'ant-designe-vue';
});

const sessionId = computed(() => {
  const raw = route.query.session;
  return typeof raw === 'string' ? raw : undefined;
});

let loadSeq = 0;

/**
 * 独立预览页按需初始化目标 UI 适配器，不加载设计器面板与演示外壳依赖
 */
async function ensureUiAdapter(ui: string) {
  const seq = ++loadSeq;
  uiReady.value = false;
  naiveConfigProvider.value = null;
  naiveDarkTheme.value = null;
  pluginManager.component.removeBaseComponents();
  pluginManager.designer.initialized.value = false;

  switch (ui) {
    case 'ant-designe-vue': {
      const [{ setupAntd }] = await Promise.all([
        import('@aigen-designer/antd'),
        import('ant-design-vue/dist/reset.css'),
      ]);
      if (seq !== loadSeq) return;
      setupAntd(pluginManager);

      break;
    }
    case 'element-plus': {
      const [{ setupElementPlus }] = await Promise.all([
        import('@aigen-designer/element-plus'),
        import('element-plus/dist/index.css'),
        import('element-plus/theme-chalk/dark/css-vars.css'),
      ]);
      if (seq !== loadSeq) return;
      setupElementPlus(pluginManager);

      break;
    }
    case 'naive-ui': {
      const [{ setupNaiveUi }, naiveUi] = await Promise.all([
        import('@aigen-designer/naive-ui'),
        import('naive-ui'),
      ]);
      if (seq !== loadSeq) return;
      naiveConfigProvider.value = naiveUi.NConfigProvider;
      naiveDarkTheme.value = naiveUi.darkTheme;
      setupNaiveUi(pluginManager);

      break;
    }
    // No default
  }

  uiReady.value = true;
}

onMounted(() => {
  void ensureUiAdapter(currentUi.value);
});

watch(currentUi, (ui) => {
  void ensureUiAdapter(ui);
});
</script>

<template>
  <component
    :is="naiveConfigProvider"
    v-if="uiReady && naiveConfigProvider"
    :theme="isDark ? naiveDarkTheme : null"
  >
    <AigenPreviewPage :session-id="sessionId" />
  </component>
  <AigenPreviewPage v-else-if="uiReady" :session-id="sessionId" />
  <div
    v-else
    class="aigen-loading-box aigen-scoped h-screen w-screen"
    style="background: var(--aigen-background)"
  >
    <AigenDesignerLoader />
  </div>
</template>
