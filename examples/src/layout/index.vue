<script lang="ts" setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';

import { useTheme } from '@aigen-designer/hooks';
import { ConfigProvider, Layout, LayoutContent, theme } from 'ant-design-vue';
import zhCN from 'ant-design-vue/es/locale/zh_CN';

import AigenHeader from './components/Header/index.vue';
import Main from './components/Main/index.vue';

const { isDark } = useTheme();
const route = useRoute();
const isStandalone = computed(() => Boolean(route.meta?.standalone));
</script>
<template>
  <ConfigProvider
    :locale="zhCN"
    :theme="{
      algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    }"
  >
    <router-view v-if="isStandalone" />
    <Layout v-else class="maximize aigen-scoped">
      <AigenHeader />
      <Layout>
        <LayoutContent>
          <Main />
        </LayoutContent>
      </Layout>
    </Layout>
  </ConfigProvider>
</template>
