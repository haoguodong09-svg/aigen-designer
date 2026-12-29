import type {
  AgentStopReason,
  AiAuditEntry,
  AiCompactionState,
  AiContextAttachment,
  AiContextPressure,
  AiMode,
  AiProviderConfig,
  AiQueuedInput,
  AiSchemaPatchProposal,
  AiToolRiskLevel,
  CanonicalMessage,
  HarnessCheckpoint,
  HarnessPlanStep,
  HarnessRunTrace,
  PageSchema,
  PermissionDecision,
  SkillActivation,
  TokenUsage,
  ToolImpactSummary,
  UserDecisionRequest,
  UserDecisionResponse,
} from '@aigen-designer/types';

export type HarnessStatus =
  | 'aborted'
  | 'awaiting_approval'
  | 'awaiting_input'
  | 'completed'
  | 'executing_tools'
  | 'failed'
  | 'idle'
  | 'paused'
  | 'planning'
  | 'streaming'
  | 'verifying'
  | 'wrapping_up';

export interface PermissionRule {
  decision: PermissionDecision;
  /** 可按具体工具名或风险等级匹配 */
  target: '*' | AiToolRiskLevel | string;
}

export interface ApprovalRequest {
  args: Record<string, unknown>;
  id: string;
  impact: ToolImpactSummary;
  toolCallId: string;
  toolName: string;
}

export type ApprovalResponse =
  | 'allow-once'
  | 'allow-risk-session'
  | 'allow-session'
  | 'deny';

export interface ApprovalOutcome {
  decision: ApprovalResponse;
  note?: string;
}

export interface HarnessHooks {
  afterModelCall?: (info: {
    mode: AiMode;
    turn: number;
    usage?: TokenUsage;
  }) => Promise<void> | void;
  afterRun?: (trace: HarnessRunTrace) => Promise<void> | void;
  afterToolCall?: (entry: AiAuditEntry) => Promise<void> | void;
  beforeModelCall?: (info: {
    messageCount: number;
    mode: AiMode;
    turn: number;
  }) => Promise<void> | void;
  beforeRun?: (info: { input: string; mode: AiMode }) => Promise<void> | void;
  beforeToolCall?: (info: {
    args: Record<string, unknown>;
    toolName: string;
  }) => Promise<void> | void;
  onCheckpoint?: (checkpoint: HarnessCheckpoint) => Promise<void> | void;
  onError?: (error: Error) => Promise<void> | void;
}

export type HarnessEvent =
  | {
      args: Record<string, unknown>;
      toolCallId: string;
      toolName: string;
      type: 'tool_started';
    }
  | { checkpoint: HarnessCheckpoint; type: 'checkpoint_created' }
  | { decision: ApprovalResponse; requestId: string; type: 'approval_resolved' }
  | { droppedCount: number; savedTokens: number; type: 'compaction_triggered' }
  | { entry: AiAuditEntry; resultText: string; type: 'tool_finished' }
  | { items: AiQueuedInput[]; type: 'queue_updated' }
  | { message: CanonicalMessage; type: 'message_added' }
  | { message: CanonicalMessage; type: 'message_updated' }
  | {
      message: string;
      reason: 'approaching_budget' | 'repeat_call' | 'repeat_error';
      type: 'loop_nudge';
    }
  | { message: string; status?: number; type: 'error' }
  | { messageId: string; text: string; type: 'reasoning_delta' }
  | { messageId: string; text: string; type: 'text_delta' }
  | { mode: 'loaded' | 'pinned'; skillId: string; type: 'skill_loaded' }
  | { pressure: AiContextPressure; type: 'context_pressure' }
  | { proposal: AiSchemaPatchProposal; type: 'patch_proposed' }
  | { reason: AgentStopReason; summary: string; type: 'run_paused' }
  | { request: ApprovalRequest; type: 'approval_required' }
  | { request: UserDecisionRequest; type: 'user_input_required' }
  | {
      requestId: string;
      response: UserDecisionResponse;
      type: 'user_input_resolved';
    }
  | { runId: string; status: HarnessStatus; type: 'status_changed' }
  | { runId: string; trace: HarnessRunTrace; type: 'run_started' }
  | { state: AiCompactionState; type: 'compaction_state' }
  | { steps: HarnessPlanStep[]; type: 'plan_updated' }
  | { trace: HarnessRunTrace; type: 'run_finished' }
  | { type: 'verification_result'; warnings: string[] };

export interface RunTurnParams {
  compactionState?: AiCompactionState;
  contextAttachments?: AiContextAttachment[];
  /** 调用方是否仍保留自动续跑预算；为 true 时跳过段末软收束提醒与冗余 wrap-up 回合 */
  hasAutoContinueBudget?: boolean;
  initialActiveSkills?: SkillActivation[];
  input: string;
  isResume?: boolean;
  messages: CanonicalMessage[];
  mode: AiMode;
  model: string;
  onActiveSkillsChange?: (skills: SkillActivation[]) => void;
  pinnedSkillIds?: string[];
  provider: AiProviderConfig;
  thinkingEnabled?: boolean;
}

export interface RunTurnResult {
  compactionState?: AiCompactionState;
  contextPressure?: AiContextPressure;
  messages: CanonicalMessage[];
  patch?: AiSchemaPatchProposal;
  stopReason?: AgentStopReason;
  trace: HarnessRunTrace;
}

export interface HarnessSnapshotPort {
  applySchema: (schema: PageSchema, historyLabel?: string) => void;
  getSchema: () => PageSchema;
}
