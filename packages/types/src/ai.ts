import type { ComponentSchema, PageSchema } from './aigen-designer';

/**
 * 思考模式控制能力语义
 */
export type ThinkingControlMode = 'always-on' | 'toggleable' | 'unsupported';

/**
 * 思考模式协议字段映射策略
 */
export type ThinkingWireStrategy =
  | 'anthropic-thinking'
  | 'dashscope-enable-thinking'
  | 'gemini-budget'
  | 'none'
  | 'ollama-think'
  | 'openai-chat-thinking'
  | 'openai-reasoning-effort'
  | 'openrouter-reasoning'
  | 'responses-reasoning';

/**
 * 单个模型的思考控制画像
 */
export interface ThinkingControlProfile {
  mode: ThinkingControlMode;
  strategy: ThinkingWireStrategy;
}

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
  maxOutputTokens?: number;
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
 * @ 上下文引用类型
 */
export type AiContextRefKind =
  | 'component'
  | 'method'
  | 'node'
  | 'rule'
  | 'skill'
  | 'tool'
  | 'var';

/**
 * 技能来源层级（优先级：builtin < host < user）
 */
export type SkillSource = 'builtin' | 'host' | 'user';

/**
 * 技能内联虚拟资源类型
 */
export type SkillResourceKind = 'reference' | 'template';

/**
 * 技能内联虚拟资源分片（替代浏览器不可用的文件系统目录）
 */
export interface SkillResource {
  content: string;
  kind: SkillResourceKind;
  title?: string;
}

/**
 * 兼容 agentskills.io 的 SKILL.md YAML frontmatter 元数据
 */
export interface SkillManifest {
  allowedTools?: string[];
  compatibility?: string;
  description: string;
  disableModelInvocation?: boolean;
  license?: string;
  metadata?: Record<string, string>;
  name: string;
  userInvocable?: boolean;
  whenToUse?: string;
}

/**
 * 标准 Skill 定义
 */
export interface SkillDefinition {
  body: string;
  id: string;
  keywords?: string[];
  manifest: SkillManifest;
  resources?: Record<string, SkillResource>;
  source: SkillSource;
  summary?: string;
}

/**
 * 会话内已激活的 Skill 记录（用于压缩存活与 LRU 预算重注入）
 */
export interface SkillActivation {
  loadedAt: number;
  mode: 'loaded' | 'pinned';
  skillId: string;
}

/**
 * 持久化在会话消息中的轻量 @ 引用元数据
 */
export interface AiContextRef {
  annotationId?: string;
  id: string;
  kind: AiContextRefKind;
  label: string;
  note?: string;
  subtitle?: string;
}

/**
 * 仅运行时传给 Prompt 组装器的 @ 引用完整内容（含截断后文本）
 */
export interface AiContextAttachment extends AiContextRef {
  content: string;
}

/**
 * HITL 决策选项（供 ask_user 交互确认面板使用）
 */
export interface UserDecisionOption {
  description?: string;
  id: string;
  label: string;
  recommended?: boolean;
}

/**
 * 单个结构化用户决策问题
 */
export interface UserQuestionItem {
  allowCustom?: boolean;
  header?: string;
  id: string;
  options?: UserDecisionOption[];
  placeholder?: string;
  prompt: string;
  selectionMode?: 'multi' | 'single' | 'text';
}

/**
 * Harness 向前端发起的用户决策请求
 */
export interface UserDecisionRequest {
  id: string;
  questions: UserQuestionItem[];
  summary?: string;
  toolCallId: string;
}

/**
 * 用户提交的结构化决策响应
 */
export interface UserDecisionResponse {
  action: 'cancel' | 'skip' | 'submit';
  answers: Record<string, string | string[]>;
  customText?: string;
}

/**
 * 持久化在 tool 消息上的已确认决策回执
 */
export interface UserDecisionRecord {
  request: UserDecisionRequest;
  response: UserDecisionResponse;
}

/**
 * 消息扩展元数据（用于标记非破坏性压缩摘要等内部语义）
 */
export interface AiMessageMeta {
  [key: string]: unknown;
  compactionId?: string;
  kind?: 'compaction_summary';
}

/**
 * 持久化压缩检查点状态（保持 conv.messages 完整展示的同时复用压缩前缀）
 */
export interface AiCompactionState {
  activeSkillIds?: string[];
  coveredMessageCount: number;
  coveredThroughMessageId?: string;
  createdAt: number;
  id: string;
  mode: 'deterministic' | 'llm';
  sourceMessageCount: number;
  summary: string;
}

/**
 * 运行中用户排队输入项（支持 steer 即时插话与 followup 结束后追问）
 */
export interface AiQueuedInput {
  attachments?: AiContextAttachment[];
  content: string;
  createdAt: number;
  id: string;
  mode: 'followup' | 'steer';
}

/**
 * 上下文窗口压力快照（供 UI 计量器与遥测展示）
 */
export interface AiContextPressure {
  /** 占可用压力预算的比例（usedTokens / usableBudgetTokens） */
  budgetRatio?: number;
  cachedRatio?: number;
  compactions: number;
  contextWindow: number;
  estimatedTokens: number;
  realPromptTokens?: number;
  reservedOutputTokens: number;
  thresholdTokens: number;
  /** 可用压力预算（pressureBudgetTokens = contextWindow - reserveOutput - headroom） */
  usableBudgetTokens?: number;
  /** 兼容字段：等同于 windowRatio（usedTokens / contextWindow） */
  usageRatio: number;
  /** 当前口径已使用 Token（优先 realPromptTokens，回退 estimatedTokens） */
  usedTokens?: number;
  /** 占总上下文窗口的比例（usedTokens / contextWindow） */
  windowRatio?: number;
}

/**
 * 协议无关的规范化消息结构（根治 BUG-001：tool_calls 与 role='tool' 强制成对持久化）
 */
export interface CanonicalMessage {
  /** 本消息关联的检查点 ID（支持一键回滚） */
  checkpointId?: string;
  /** 文本内容 */
  content: string;
  /** 用户通过 @ 显式引用的上下文摘要（供气泡展示与历史持久化） */
  contextRefs?: AiContextRef[];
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
  /** 可选：消息扩展元数据（如 compaction_summary 标记） */
  meta?: AiMessageMeta;
  /** 可选：schema-patch 模式的待确认/已应用补丁载荷 */
  patch?: AiSchemaPatchProposal;
  /** 思考过程（DeepSeek R1 / Claude thinking / Gemini thought） */
  reasoningContent?: string;
  /** 用户未开启思考时仍由模型默认返回的思考标记 */
  reasoningImplicit?: boolean;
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
  /** 可选：ask_user 决策回执（持久化供历史会话展示） */
  userDecision?: UserDecisionRecord;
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
  /** 人工确认等待耗时（毫秒，不计入工具真实执行耗时 durationMs） */
  approvalWaitMs?: number;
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
 * Agent Loop 显式终止原因（标准状态机语义）
 */
export type AgentStopReason =
  | 'aborted'
  | 'budget_exhausted'
  | 'end_turn'
  | 'error'
  | 'loop_detected'
  | 'stalled';

/**
 * 单段运行的多维安全预算
 */
export interface AgentLoopBudget {
  /** 连续失败上限（默认 3，前次先软提醒） */
  maxConsecutiveErrors?: number;
  /** 重复/震荡硬暂停前允许的软干预次数（默认 1） */
  maxRepeatInterventions?: number;
  /** 连续无有效进展轮次上限（默认 4） */
  maxStallTurns?: number;
  /** 单段最大工具调用总数（默认 96） */
  maxToolCalls?: number;
  /** 单段 Token 消耗上限（默认 1_024_000） */
  maxTotalTokens?: number;
  /** 单段最大模型轮数（安全兜底，默认 48） */
  maxTurns?: number;
  /** 单段最大墙钟时长毫秒（默认 420_000） */
  maxWallClockMs?: number;
  /** 距 maxTurns 剩余多少轮时注入软收束提示（默认 2） */
  softWrapUpTurnsLeft?: number;
}

/**
 * 单次 Harness 运行 Trace
 */
export interface HarnessRunTrace {
  compactions: number;
  endedAt?: number;
  error?: string;
  id: string;
  loadedSkills?: string[];
  mode: AiMode;
  model: string;
  protocol: ModelProtocol;
  recoveryNudges?: number;
  stallCount?: number;
  startedAt: number;
  status: 'aborted' | 'completed' | 'failed' | 'paused' | 'running';
  stopReason?: AgentStopReason;
  toolCallCount: number;
  turnCount: number;
  usage: TokenUsage;
  verificationWarnings: string[];
  wallClockMs?: number;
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
  /** 单段运行预算（推荐） */
  budget?: AgentLoopBudget;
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
  /** 宿主注入的业务领域 Skills */
  skills?: SkillDefinition[];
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
