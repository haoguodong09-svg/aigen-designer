import type { PluginManager } from '@aigen-designer/manager';
import type { AiAssistantOptions } from '@aigen-designer/types';

import { setInstalledAiOptions } from './runtime';

import './assets/icons/ai-icons.css';
import './ui/styles/ai-tokens.css';

export * from './context/compactor';
export * from './context/componentKnowledge';
export * from './context/messageSanitizer';
export * from './context/outputTruncator';
export * from './context/promptBuilder';
export * from './context/tokenBudget';
export * from './harness/agentHarness';
export * from './harness/checkpointManager';
export * from './harness/permissionEngine';
export * from './harness/traceCollector';
export * from './harness/types';
export * from './harness/workspaceVerifier';
export * from './patch/nodeCopilot';
export * from './patch/schemaPatchEngine';
export * from './providers/modelDiscovery';
export * from './providers/modelLimits';
export * from './providers/presets';
export * from './providers/registry';
export * from './providers/thinkingProfile';
export * from './providers/types';
export * from './runtime';
export * from './security/keyVault';
export * from './security/redactor';
export * from './skills/builtin';
export * from './skills/frontmatter';
export * from './skills/skillRegistry';
export * from './skills/skillStore';
export * from './skills/skillTools';
export * from './skills/types';
export * from './skills/uiUxProMax/index';
export * from './storage/checkpointStore';
export * from './storage/configStore';
export * from './storage/conversationStore';
export * from './tools/builtinTools';
export * from './tools/externalMcpAdapter';

/**
 * 安装并注册 AI 助手插件到设计器宿主（按需加载，未调用时核心包零体积开销）
 */
export function setupAiAssistant(
  pluginManager: PluginManager,
  options: AiAssistantOptions = {},
): void {
  setInstalledAiOptions(options);

  pluginManager.component.register({
    component: async () => await import('./ui/AiHeaderTrigger.vue'),
    config: {},
    defaultSchema: { label: 'AI 助手入口', type: 'aigenAiHeaderAction' },
  });

  pluginManager.component.register({
    component: async () => await import('./ui/AiAssistantDrawer.vue'),
    config: {},
    defaultSchema: { label: 'AI 助手面板', type: 'aigenAiDrawer' },
  });

  pluginManager.component.register({
    component: async () => await import('./ui/AiNodeActionButton.vue'),
    config: {},
    defaultSchema: { label: '节点 AI 修改', type: 'aigenAiNodeAction' },
  });
}

export * from './tools/toolRegistry';
