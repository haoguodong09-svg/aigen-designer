import type {
  AiProviderConfig,
  DiscoveredModel,
  ModelProtocol,
} from '@aigen-designer/types';

import type { ProviderAdapter } from './types';

import { anthropicAdapter } from './adapters/anthropicAdapter';
import { geminiAdapter } from './adapters/geminiAdapter';
import { ollamaNativeAdapter } from './adapters/ollamaNativeAdapter';
import { openaiChatAdapter } from './adapters/openaiChatAdapter';
import { openaiResponsesAdapter } from './adapters/openaiResponsesAdapter';

/**
 * 多协议大模型适配器注册表
 */
export class ProviderAdapterRegistry {
  private readonly adapters = new Map<ModelProtocol, ProviderAdapter>();

  constructor() {
    this.register(openaiChatAdapter);
    this.register(openaiResponsesAdapter);
    this.register(anthropicAdapter);
    this.register(geminiAdapter);
    this.register(ollamaNativeAdapter);
  }

  async discoverModels(
    provider: AiProviderConfig,
    signal?: AbortSignal,
  ): Promise<DiscoveredModel[]> {
    const adapter = this.get(provider.protocol);
    return adapter.listModels(provider, signal);
  }

  get(protocol: ModelProtocol): ProviderAdapter {
    const adapter = this.adapters.get(protocol);
    if (!adapter) {
      throw new Error(`未注册的大模型协议适配器: ${protocol}`);
    }
    return adapter;
  }

  listProtocols(): ModelProtocol[] {
    return Array.from(this.adapters.keys());
  }

  register(adapter: ProviderAdapter): void {
    this.adapters.set(adapter.protocol, adapter);
  }
}

export function createDefaultProviderRegistry(): ProviderAdapterRegistry {
  return new ProviderAdapterRegistry();
}
