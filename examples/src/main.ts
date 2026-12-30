import { createApp } from 'vue';

import { setupAiAssistant } from '@aigen-designer/ai';
import { setupCodegen } from '@aigen-designer/codegen';
import { pluginManager } from '@aigen-designer/manager';
import dayjs from 'dayjs';

import App from './App.vue';
import router from './router';

import 'dayjs/locale/zh-cn';

import 'virtual:uno.css';
import './style.less';

// 全局启用中文日期语言包，解决日期面板显示 Dec / Mar 等英文缩写
dayjs.locale('zh-cn');

// 仅在演示工程中注入本地 Mock 上传适配器，避免无后端时附件/图片上传报错阻断表单提交
pluginManager.global.customUploadRequest = (options: {
  file: Blob & { name?: string };
  onProgress?: (event: { percent: number }) => void;
  onSuccess?: (response: { data: { name?: string; url: string } }) => void;
}) => {
  const file = options.file;
  const previewUrl =
    typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      ? URL.createObjectURL(file)
      : `mock://upload/${encodeURIComponent(file?.name || 'file')}`;
  options.onProgress?.({ percent: 100 });
  window.setTimeout(() => {
    options.onSuccess?.({
      data: {
        name: file?.name || 'file',
        url: previewUrl,
      },
    });
  }, 80);
};

setupAiAssistant(pluginManager, {
  proxyUrl: '/api/ai/proxy',
});
setupCodegen(pluginManager);

createApp(App).use(router).mount('#app');
