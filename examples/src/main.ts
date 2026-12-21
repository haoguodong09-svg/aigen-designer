import { createApp } from 'vue';

import { setupAiAssistant } from '@aigen-designer/ai';
import { pluginManager } from '@aigen-designer/manager';

import App from './App.vue';
import router from './router';

import 'virtual:uno.css';
import './style.less';

setupAiAssistant(pluginManager, {
  proxyUrl: '/api/ai/proxy',
});

createApp(App).use(router).mount('#app');
