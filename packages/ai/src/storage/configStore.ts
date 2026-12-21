import type {
  AiConfirmPolicy,
  AiMode,
  AiProviderConfig,
} from '@aigen-designer/types';

import type { ExternalMcpServerConfig } from '../tools/externalMcpAdapter';

import { PROVIDER_PRESETS } from '../providers/presets';

export interface PersistedAiSettings {
  activeModel: string;
  activeProviderId: string;
  confirmPolicy: AiConfirmPolicy;
  disabledTools: string[];
  mcpServers?: ExternalMcpServerConfig[];
  mode: AiMode;
  providers: AiProviderConfig[];
  thinkingEnabled?: boolean;
  version: 1;
}

const SETTINGS_STORAGE_KEY = 'aigen-ai-settings-v1';

function getSafeStorage() {
  if (globalThis.localStorage === undefined) return null;
  return globalThis.localStorage;
}

export function createDefaultSettings(
  defaultProxyUrl = '',
): PersistedAiSettings {
  const initialProviders: AiProviderConfig[] = [
    'scnet',
    'deepseek',
    'dashscope',
    'openai',
    'anthropic',
    'gemini',
    'ollama',
  ]
    .map((id) => PROVIDER_PRESETS.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => p !== undefined)
    .map((preset) => ({
      apiKeyVaultId: `provider:${preset.id}`,
      baseUrl: preset.defaultBaseUrl,
      enabled: preset.id === 'scnet' || preset.id === 'deepseek',
      fetchedModels: [],
      id: preset.id,
      model:
        preset.id === 'scnet'
          ? 'GLM-5.3-Flash'
          : preset.id === 'deepseek'
            ? 'deepseek-chat'
            : preset.id === 'dashscope'
              ? 'qwen-plus'
              : preset.id === 'openai'
                ? 'gpt-4o-mini'
                : preset.id === 'anthropic'
                  ? 'claude-3-5-sonnet-latest'
                  : preset.id === 'gemini'
                    ? 'gemini-2.5-flash'
                    : 'qwen3:8b',
      name: preset.name,
      presetId: preset.id,
      protocol: preset.protocol,
      proxyUrl: defaultProxyUrl || undefined,
      useProxy: Boolean(defaultProxyUrl),
    }));

  return {
    activeModel: 'GLM-5.3-Flash',
    activeProviderId: 'scnet',
    confirmPolicy: 'ask-destructive',
    disabledTools: [],
    mcpServers: [],
    mode: 'agent',
    providers: initialProviders,
    thinkingEnabled: false,
    version: 1,
  };
}

export function loadAiSettings(defaultProxyUrl = ''): PersistedAiSettings {
  const storage = getSafeStorage();
  if (!storage) return createDefaultSettings(defaultProxyUrl);
  try {
    const raw = storage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return createDefaultSettings(defaultProxyUrl);
    const parsed = JSON.parse(raw) as PersistedAiSettings;
    if (parsed?.version !== 1 || !Array.isArray(parsed.providers)) {
      return createDefaultSettings(defaultProxyUrl);
    }
    const hasScnet = parsed.providers.some(
      (p) => p.id === 'scnet' || p.presetId === 'scnet',
    );
    if (!hasScnet) {
      const scnetPreset = PROVIDER_PRESETS.find((p) => p.id === 'scnet');
      if (scnetPreset) {
        parsed.providers.unshift({
          apiKeyVaultId: 'provider:scnet',
          baseUrl: scnetPreset.defaultBaseUrl,
          enabled: true,
          fetchedModels: [],
          id: 'scnet',
          model: 'GLM-5.3-Flash',
          name: scnetPreset.name,
          presetId: 'scnet',
          protocol: scnetPreset.protocol,
          proxyUrl: defaultProxyUrl || undefined,
          useProxy: Boolean(defaultProxyUrl),
        });
      }
    }
    return parsed;
  } catch {
    return createDefaultSettings(defaultProxyUrl);
  }
}

/**
 * 持久化设置时强制剥离任何明文 apiKey（密钥一律由 KeyVault 加密存储）
 */
export function saveAiSettings(settings: PersistedAiSettings): void {
  const storage = getSafeStorage();
  if (!storage) return;
  const sanitized: PersistedAiSettings = {
    ...settings,
    providers: settings.providers.map((p) => {
      const { apiKey: _strip, ...rest } = p;
      return rest;
    }),
  };
  storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitized));
}
