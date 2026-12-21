import type { ComponentSchema, PageSchema } from './aigen-designer';

/**
 * 大模型协议类型（覆盖主流国内外厂商及本地引擎）
 */
export type ModelProtocol =
  | 'anthropic-messages'
  | 'google-gemini'
  | 'ollama-native'
  | 'openai-chat'
  | 'openai-responses';

/**
 * 模型能力标签（自动推断 + 用户可手动覆写）
 */
export interface ModelCapabilities {
  contextWindow?: number;
  jsonOutput: boolean;
  thinking: boolean;
  toolCalling: boolean;
  vision: boolean;
}

/**
 * 服务商自动发现或手动添加的模型条目
 */
export interface DiscoveredModel {
  capabilities: ModelCapabilities;
  description?: string;
  enabled?: boolean;
  id: string;
  name: string;
  ownedBy?: string;
  parameterSize?: string;
}

/**
 * 预置模型服务商模板
 */
export interface ProviderPreset {
  defaultBaseUrl: string;
  description?: string;
  docUrl?: string;
  id: string;
  isLocal?: boolean;
  name: string;
  protocol: ModelProtocol;
  requiresApiKey: boolean;
  supportsModelList: boolean;
}

/**
 * Key 加密保险库模式
 */
export type KeyVaultMode =
  | 'device-key'
  | 'external-kms'
  | 'passphrase'
  | 'proxy';

/**
 * 加密后的密钥信封（EKEY_v1: 前缀后的 JSON 载荷）
 */
export interface EncryptedSecretEnvelope {
  alg: 'AES-GCM';
  ct: string;
  iterations?: number;
  iv: string;
  kdf?: 'PBKDF2-SHA256';
  mode: Exclude<KeyVaultMode, 'proxy'>;
  salt?: string;
  version: 1;
}

/**
 * 单个模型服务商配置（持久化时不含明文 API Key）
 */
export interface AiProviderConfig {
  /** 仅运行时内存中或传入外部测试时存在，持久化前必须经 KeyVault 加密移除 */
  apiKey?: string;
  /** 关联到 KeyVault 的密文键名 */
  apiKeyVaultId?: string;
  baseUrl: string;
  /** 额外自定义请求头（严禁存敏感密钥） */
  customHeaders?: Record<string, string>;
  enabled: boolean;
  /** 发现或手动维护的模型列表 */
  fetchedModels: DiscoveredModel[];
  id: string;
  /** 当前默认选中的模型 ID */
  model: string;
  name: string;
  presetId?: string;
  protocol: ModelProtocol;
  /** 代理地址（如 /api/ai/proxy），开启 useProxy 时使用 */
  proxyUrl?: string;
  useProxy: boolean;
}

/**
 * AI 助手运行模式
 */
export type AiMode = 'agent' | 'ask' | 'node-copilot' | 'schema-patch';

/**
 * 工具风险等级
 */
export type AiToolRiskLevel = 'destructive' | 'read' | 'write';

/**
 * 权限策略判定结果
 */
export type PermissionDecision = 'allow' | 'ask' | 'deny';

/**
 * 权限确认策略预设
 */
export type AiConfirmPolicy = 'ask-destructive' | 'ask-writes' | 'auto-session';

/**
 * 协议无关的规范化工具调用
 */
export interface CanonicalToolCall {
  arguments: string;
  id: string;
  name: string;
}

/**
 * 协议无关的规范化消息结构（根治 BUG-001：tool_calls 与 role='tool' 强制成对持久化）
 */
export interface CanonicalMessage {
  /** 本消息关联的检查点 ID（支持一键回滚） */
  checkpointId?: string;
  /** 文本内容 */
  content: string;
  /** 创建时间戳 */
  createdAt: number;
  /** 错误详情（保留 HTTP 状态码与上游脱敏文案，根治 BUG-002） */
  error?: {
    code?: string;
    message: string;
    status?: number;
  };
  /** 消息唯一 ID */
  id: string;
  /** 可选：schema-patch 模式的待确认/已应用补丁载荷 */
  patch?: AiSchemaPatchProposal;
  /** 思考过程（DeepSeek R1 / Claude thinking / Gemini thought） */
  reasoningContent?: string;
  role: 'assistant' | 'system' | 'tool' | 'user';
  /** 对应的 tool_call_id（仅 tool 角色） */
  toolCallId?: string;
  /** 工具调用列表（仅 assistant 角色） */
  toolCalls?: CanonicalToolCall[];
  /** 工具执行耗时（毫秒，仅 tool 角色） */
  toolDurationMs?: number;
  /** 工具执行是否失败（仅 tool 角色） */
  toolError?: boolean;
  /** 工具名称（仅 tool 角色） */
  toolName?: string;
  /** 本条消息产生的 token 统计（可选） */
  usage?: TokenUsage;
}

/**
 * Token 用量统计
 */
export interface TokenUsage {
  cachedTokens?: number;
  completionTokens: number;
  promptTokens: number;
  reasoningTokens?: number;
  totalTokens: number;
}

/**
 * Harness 任务规划步骤
 */
export interface HarnessPlanStep {
  id: string;
  note?: string;
  status: 'blocked' | 'completed' | 'in_progress' | 'pending';
  title: string;
}

/**
 * 检查点记录（支持一键回滚到任意轮次之前）
 */
export interface HarnessCheckpoint {
  createdAt: number;
  id: string;
  label: string;
  messageId?: string;
  /** 变更前完整快照（仅内存/当前会话保留，限制数量） */
  snapshot: PageSchema;
  /** 简短变更摘要 */
  summary?: string;
}

/**
 * Schema Patch 变更提案
 */
export interface AiSchemaPatchProposal {
  appliedAt?: number;
  diffSummary: {
    addedOps: number;
    removedOps: number;
    replacedOps: number;
    touchedPaths: string[];
  };
  nextSchema: PageSchema;
  ops: Array<{
    op: 'add' | 'remove' | 'replace';
    path: string;
    value?: unknown;
  }>;
  prevSchema: PageSchema;
  status: 'applied' | 'pending' | 'previewing' | 'rejected';
  warnings: string[];
}

/**
 * 工具调用审计日志条目
 */
export interface AiAuditEntry {
  approval: 'allowed-policy' | 'allowed-session' | 'allowed-user' | 'denied';
  argsSummary: string;
  durationMs: number;
  error?: string;
  id: string;
  mode: AiMode;
  riskLevel: AiToolRiskLevel;
  status: 'aborted' | 'denied' | 'failed' | 'succeeded' | 'timeout';
  timestamp: number;
  toolCallId: string;
  toolName: string;
}

/**
 * 单次 Harness 运行 Trace
 */
export interface HarnessRunTrace {
  compactions: number;
  endedAt?: number;
  error?: string;
  id: string;
  mode: AiMode;
  model: string;
  protocol: ModelProtocol;
  startedAt: number;
  status: 'aborted' | 'completed' | 'failed' | 'running';
  toolCallCount: number;
  turnCount: number;
  usage: TokenUsage;
  verificationWarnings: string[];
}

/**
 * 工具影响摘要（供审批门禁展示）
 */
export interface ToolImpactSummary {
  details: string[];
  headline: string;
  riskLevel: AiToolRiskLevel;
}

/**
 * 外部 KMS 加密适配器（企业部署可选注入）
 */
export interface ExternalKmsAdapter {
  decryptSecret: (cipher: string) => Promise<string>;
  encryptSecret: (plain: string) => Promise<string>;
}

/**
 * setupAiAssistant 宿主配置项
 */
export interface AiAssistantOptions {
  /** 确认策略默认值 */
  confirmPolicy?: AiConfirmPolicy;
  /** 可选数据字典（向 AI 注入业务枚举） */
  dataDictionary?: Record<
    string,
    {
      description?: string;
      enum?: Array<{ label: string; value: number | string }>;
      name: string;
    }
  >;
  /** 默认模式 */
  defaultMode?: AiMode;
  /** 是否默认启用右侧停靠面板 */
  defaultOpen?: boolean;
  /** 企业 KMS 加密适配器 */
  externalKms?: ExternalKmsAdapter;
  /** 工具单次超时（毫秒） */
  maxToolRounds?: number;
  /** 审计事件回调 */
  onAuditEvent?: (entry: AiAuditEntry) => void;
  /** 默认开发/生产代理地址 */
  proxyUrl?: string;
  toolTimeoutMs?: number;
}

/**
 * 工具结果标准结构
 */
export interface AiToolResult<T = unknown> {
  data?: T;
  error?: string;
  /** 是否已修改页面 Schema（触发写后自检与检查点） */
  mutated?: boolean;
  ok: boolean;
  /** 拒绝标记（审批取消时使用） */
  rejected?: boolean;
}

/**
 * 页面上下文摘要（避免盲目发送全量 schema）
 */
export interface PageContextOverview {
  canvasMode: string;
  cssLength: number;
  methodNames: string[];
  nodeCount: number;
  reactiveRuleCount: number;
  rootId?: string;
  selectedNode: null | {
    field?: string;
    id?: string;
    label?: string;
    type: string;
  };
  varNames: string[];
}

/**
 * 组件能力摘要条目
 */
export interface ComponentManifestItem {
  allowedChildren?: string[];
  allowedParents?: string[];
  dataType?: string;
  description: string;
  domain: string;
  groupName: string;
  isInput: boolean;
  label: string;
  slots: string[];
  tags: string[];
  type: string;
}

/**
 * 组件详情条目（按需拉取）
 */
export interface ComponentDetailItem extends ComponentManifestItem {
  actions: Array<{ description: string; type: string }>;
  attributes: Array<{
    description?: string;
    field?: string;
    group?: string;
    label?: string;
    type: string;
  }>;
  defaultSchema: ComponentSchema;
  events: Array<{ description: string; type: string }>;
}
