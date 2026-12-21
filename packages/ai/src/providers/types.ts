import type {
  AiProviderConfig,
  CanonicalMessage,
  CanonicalToolCall,
  DiscoveredModel,
  ModelProtocol,
  TokenUsage,
} from '@aigen-designer/types';

export interface CanonicalToolDefinition {
  description: string;
  name: string;
  parameters: Record<string, unknown>;
}

export interface ProviderChatRequest {
  jsonMode?: boolean;
  maxTokens?: number;
  messages: CanonicalMessage[];
  model: string;
  provider: AiProviderConfig;
  signal?: AbortSignal;
  temperature?: number;
  thinkingEnabled?: boolean;
  tools?: CanonicalToolDefinition[];
}

export type ProviderStreamEvent =
  | { delta: string; type: 'reasoning_delta' }
  | { delta: string; type: 'text_delta' }
  | { finishReason?: string; type: 'done' }
  | { toolCall: CanonicalToolCall; type: 'tool_call' }
  | { type: 'usage'; usage: TokenUsage };

export interface ProviderAdapter {
  listModels: (
    provider: AiProviderConfig,
    signal?: AbortSignal,
  ) => Promise<DiscoveredModel[]>;
  readonly protocol: ModelProtocol;
  streamChat: (
    request: ProviderChatRequest,
  ) => AsyncGenerator<ProviderStreamEvent>;
}

export class ProviderHttpError extends Error {
  readonly code?: string;
  readonly status: number;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ProviderHttpError';
    this.status = status;
    this.code = code;
  }
}
