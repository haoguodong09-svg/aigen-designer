<script lang="ts" setup>
import { computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { frameworkRoutes } from '@/router';
import { useTheme } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';
import { useStorage } from '@vueuse/core';
import {
  Divider,
  Select,
  SelectOptGroup,
  SelectOption,
  Switch,
} from 'ant-design-vue';

import 'ant-design-vue/dist/reset.css';

const { isDark } = useTheme();
const aigenDarkMode = useStorage<boolean>('aigen-dark-mode', false);
isDark.value = aigenDarkMode.value;
watch(
  () => isDark.value,
  () => {
    aigenDarkMode.value = isDark.value;
  },
);

const links = [
  {
    title: '文档',
    url: 'https://github.com/haoguodong09-svg/aigen-designer',
  },
  {
    title: '更新日志',
    url: 'https://github.com/haoguodong09-svg/aigen-designer/blob/develop/docs/updateLog.md',
  },
];

const selectOptions = [
  {
    label: 'antDesigneVue',
    value: 'ant-designe-vue',
  },
  {
    label: 'elementPlus',
    value: 'element-plus',
  },
  {
    label: 'naiveUi',
    value: 'naive-ui',
  },
];
const SUPPORTED_UIS = new Set(selectOptions.map((item) => item.value));

function resolveUiFromLocation(): string {
  if (typeof window === 'undefined') return 'ant-designe-vue';
  const firstSegment = window.location.pathname.split('/').find(Boolean);
  return firstSegment && SUPPORTED_UIS.has(firstSegment)
    ? firstSegment
    : 'ant-designe-vue';
}

const router = useRouter();
const route = useRoute();

const currentDemoName = computed({
  get() {
    return (route.name as string) || 'basic';
  },
  set(name: string) {
    if (name && name !== route.name) {
      router.push({ name });
    }
  },
});

const selectValue = computed({
  get() {
    const paramUi = route.params.ui as string | undefined;
    return paramUi && SUPPORTED_UIS.has(paramUi)
      ? paramUi
      : resolveUiFromLocation();
  },
  set(ui) {
    router.push({
      params: {
        ui,
      },
    });
    void switchUI(ui);
  },
});

let switchSeq = 0;
let currentLoadedUi: null | string = null;
let inFlightUi: null | string = null;

/**
 * 按需异步切换 UI 适配器及样式，避免首屏同时加载全部三套 UI 库
 */
async function switchUI(ui: string) {
  if (!SUPPORTED_UIS.has(ui)) return;
  if (currentLoadedUi === ui && pluginManager.designer.initialized.value) {
    return;
  }
  if (inFlightUi === ui) {
    return;
  }

  const seq = ++switchSeq;
  inFlightUi = ui;
  pluginManager.component.removeBaseComponents();
  pluginManager.designer.initialized.value = false;

  try {
    if (ui === 'ant-designe-vue') {
      const { setupAntd } = await import('@aigen-designer/antd');
      if (seq !== switchSeq) return;
      setupAntd(pluginManager);
      currentLoadedUi = ui;
      return;
    }

    if (ui === 'element-plus') {
      const [{ setupElementPlus }] = await Promise.all([
        import('@aigen-designer/element-plus'),
        import('element-plus/dist/index.css'),
        import('element-plus/theme-chalk/dark/css-vars.css'),
      ]);
      if (seq !== switchSeq) return;
      setupElementPlus(pluginManager);
      currentLoadedUi = ui;
      return;
    }

    if (ui === 'naive-ui') {
      const { setupNaiveUi } = await import('@aigen-designer/naive-ui');
      if (seq !== switchSeq) return;
      setupNaiveUi(pluginManager);
      currentLoadedUi = ui;
    }
  } finally {
    if (seq === switchSeq) {
      inFlightUi = null;
    }
  }
}

onMounted(() => {
  void switchUI(selectValue.value);
});

watch(
  () => route.params.ui,
  (ui) => {
    if (typeof ui === 'string' && SUPPORTED_UIS.has(ui)) {
      void switchUI(ui);
    }
  },
);
</script>
<template>
  <div class="aigen-demo-header h-64px flex items-center justify-between px-6">
    <div class="aigen-demo-header-left flex items-center">
      <a
        class="decoration-none flex items-center"
        href="https://github.com/haoguodong09-svg/aigen-designer"
        target="_blank"
      >
        <img
          src="@/assets/logo.png"
          width="22"
          height="22"
          class="w-22px h-22px"
          alt=""
        />
        <span class="text-16px ml-4 font-bold">AigenDesigner低代码设计器</span>
      </a>
      <Divider type="vertical" class="mx-4" />
      <Select
        v-model:value="currentDemoName"
        class="w-190px"
        size="small"
        option-label-prop="label"
        placeholder="选择功能示例"
      >
        <SelectOptGroup
          v-for="group in frameworkRoutes"
          :key="group.name"
          :label="group.meta?.title"
        >
          <SelectOption
            v-for="item in group.children"
            :key="item.name"
            :value="item.name"
            :label="`${group.meta?.title} / ${item.meta?.title}`"
          >
            {{ item.meta?.title }}
          </SelectOption>
        </SelectOptGroup>
      </Select>
    </div>

    <div class="aigen-demo-header-right flex items-center">
      <a
        v-for="(item, index) in links"
        :key="index"
        class="mr-6"
        :href="item.url"
        >{{ item.title }}
      </a>
      <Select
        v-model:value="selectValue"
        class="w-116px"
        size="small"
        :options="selectOptions"
      />
      <Divider type="vertical" class="mx-3" />
      <Switch v-model:checked="isDark">
        <template #checkedChildren> Dark </template>
        <template #unCheckedChildren> Light </template>
      </Switch>
      <Divider type="vertical" class="mx-3" />
      <a
        class="w-26px"
        href="https://github.com/haoguodong09-svg/aigen-designer"
        target="_blank"
        rel="noopener"
        data-v-b354ede9=""
        data-v-82c704e6=""
      >
        <svg role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
          <title>GitHub</title>
          <path
            fill="currentColor"
            d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
          />
        </svg>
      </a>
    </div>
  </div>
</template>
