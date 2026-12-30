import type {
  AgentLoopBudget,
  AgentStopReason,
  AiAuditEntry,
  AiCompactionState,
  AiContextAttachment,
  AiContextPressure,
  AiContextRef,
  AiMode,
  AiProviderConfig,
  AiQueuedInput,
  AiSchemaPatchProposal,
  CanonicalMessage,
  CanonicalToolCall,
  HarnessPlanStep,
  HarnessRunTrace,
  PageSchema,
  SkillActivation,
  TokenUsage,
  UserDecisionRecord,
  UserDecisionRequest,
  UserDecisionResponse,
} from '@aigen-designer/types';

import type { ComponentKnowledgeBase } from '../context/componentKnowledge';
import type {
  TokenBudgetConfig,
  TokenUsageAnchor,
} from '../context/tokenBudget';
import type { ModelLimits } from '../providers/modelLimits';
import type { ProviderAdapterRegistry } from '../providers/registry';
import type { ProviderAdapter } from '../providers/types';
import type { SkillRegistry } from '../skills/skillRegistry';
import type {
  AiToolExecutionContext,
  ToolRegistry,
} from '../tools/toolRegistry';
import type { CheckpointManager } from './checkpointManager';
import type { LoopNudgeReason } from './loopGuard';
import type { PermissionEngine } from './permissionEngine';
import type { TraceCollector } from './traceCollector';
import type {
  ApprovalOutcome,
  ApprovalRequest,
  ApprovalResponse,
  HarnessEvent,
  HarnessHooks,
  HarnessStatus,
  RunTurnParams,
  RunTurnResult,
} from './types';

import {
  applyCompactionState,
  compactContextWithLlm,
  isCompactionSummaryMessage,
  pruneOldToolResults,
} from '../context/compactor';
import {
  ensureSafeErrorAssistantMessage,
  sanitizeMessagesForRequest,
} from '../context/messageSanitizer';
import {
  resolveToolOutputMaxChars,
  ToolOutputSpillStore,
  truncateToolOutput,
} from '../context/outputTruncator';
import {
  buildEphemeralTurnContext,
  buildJsonFixPrompt,
  buildSystemPrompt,
} from '../context/promptBuilder';
import {
  computeContextPressure,
  estimateAnchoredPromptTokens,
  estimateConversationTokens,
  estimateRequestOverheadTokens,
  resolveTokenBudget,
  shouldCompactContext,
} from '../context/tokenBudget';
import { buildSchemaPatchProposal } from '../patch/schemaPatchEngine';
import {
  classifyProviderError,
  isContextOverflowError,
  isRetryableProviderError,
  resolveHarnessTokenBudget,
  resolveModelLimits,
  resolveSafeMaxOutputTokens,
} from '../providers/modelLimits';
import { resolveThinkingProfile } from '../providers/thinkingProfile';
import {
  redactRawSecretFields,
  redactSecrets,
  summarizeRedactedArgs,
} from '../security/redactor';
import { LoopGuard, reconcilePlanSteps, resolveLoopBudget } from './loopGuard';
import { verifyWorkspaceSchema } from './workspaceVerifier';

const MAX_PARALLEL_TOOL_CALLS = 8;
const MAX_TRANSIENT_RETRIES = 2;
const MAX_RETRY_BACKOFF_MS = 10_000;
const TRANSIENT_BACKOFF_BASE_MS = [500, 1500] as const;
const LLM_COMPACTION_TIMEOUT_MS = 20_000;

export interface CompactNowOptions {
  activeSkillIds?: string[];
  compactionsCount?: number;
  compactionState?: AiCompactionState;
  model?: string;
  modelLimits?: ModelLimits;
  provider?: AiProviderConfig;
  signal?: AbortSignal;
  useLlm?: boolean;
}

export interface CompactNowResult {
  afterTokens?: number;
  beforeTokens?: number;
  compacted: boolean;
  compactionState?: AiCompactionState;
  messages: CanonicalMessage[];
  mode?: 'deterministic' | 'llm';
  prunedCount?: number;
  savedTokens?: number;
  summaryText?: string;
}

export interface AgentHarnessOptions {
  /** 标准多维运行预算 */
  budget?: AgentLoopBudget;
  checkpoints: CheckpointManager;
  /** 可选：提供后将单轮内多次写工具的历史快照合并为本轮结束一次性提交 */
  commitTurnHistory?: (label: string, immediate?: boolean) => void;
  dataDictionary?: import('@aigen-designer/types').AiAssistantOptions['dataDictionary'];
  /** 是否在自动压缩触发时调用当前模型生成结构化交接摘要（默认 false 以保持确定性，manual compactNow 仍默认尝试 LLM） */
  enableLlmCompaction?: boolean;
  getComponentConfig: (
    type: string,
  ) => import('@aigen-designer/types').ComponentConfigModel | undefined;
  getOverview: () => import('@aigen-designer/types').PageContextOverview;
  getPageSchema: () => PageSchema;
  getSelectedNode: () => import('@aigen-designer/types').ComponentSchema | null;
  hooks?: HarnessHooks;
  initialActiveSkills?: SkillActivation[];
  knowledgeBase: ComponentKnowledgeBase;
  maxConsecutiveErrors?: number;
  maxRepairRounds?: number;
  /** 兼容旧参数：映射到 budget.maxTurns */
  maxToolRounds?: number;
  onActiveSkillsChange?: (skills: SkillActivation[]) => void;
  permissions: PermissionEngine;
  pinnedSkillIds?: string[];
  providerRegistry: ProviderAdapterRegistry;
  requestApproval: (
    request: ApprovalRequest,
    signal: AbortSignal,
  ) => Promise<ApprovalOutcome | ApprovalResponse>;
  requestUserInput?: (
    request: UserDecisionRequest,
    signal: AbortSignal,
  ) => Promise<UserDecisionResponse>;
  skillRegistry?: SkillRegistry;
  toolRegistry: ToolRegistry;
  toolTimeoutMs?: number;
  traceCollector: TraceCollector;
}

type EventListener = (event: HarnessEvent) => void;

type PauseReason = {
  message: string;
  stopReason: Extract<
    AgentStopReason,
    'budget_exhausted' | 'loop_detected' | 'stalled'
  >;
};

type ExecutionBatch =
  | { call: CanonicalToolCall; kind: 'serial' }
  | { calls: CanonicalToolCall[]; kind: 'parallel' };

function canonicalizeArgs(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as unknown;
    const sortKeys = (val: unknown): unknown => {
      if (Array.isArray(val)) return val.map(sortKeys);
      if (val && typeof val === 'object') {
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(val as Record<string, unknown>).sort()) {
          out[k] = sortKeys((val as Record<string, unknown>)[k]);
        }
        return out;
      }
      return val;
    };
    return JSON.stringify(sortKeys(parsed));
  } catch {
    return raw.trim();
  }
}

function toHarnessNudgeReason(
  reason: LoopNudgeReason,
): Extract<HarnessEvent, { type: 'loop_nudge' }>['reason'] {
  if (
    reason === 'approaching_token_budget' ||
    reason === 'approaching_tool_budget'
  ) {
    return 'approaching_budget';
  }
  return reason;
}

function nowMs(): number {
  return typeof performance !== 'undefined' &&
    typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function appendEphemeralContext(
  requestMessages: CanonicalMessage[],
  ephemeralContext: string,
): CanonicalMessage[] {
  const trimmed = ephemeralContext.trim();
  if (!trimmed) return requestMessages;
  const out = [...requestMessages];
  const lastIdx = out.length - 1;
  const last = lastIdx >= 0 ? out[lastIdx] : undefined;
  if (last?.role === 'user') {
    out[lastIdx] = {
      ...last,
      content: last.content ? `${last.content}\n\n${trimmed}` : trimmed,
    };
    return out;
  }
  out.push({
    content: trimmed,
    createdAt: Date.now(),
    id: 'ephemeral_turn_ctx',
    role: 'user',
  });
  return out;
}

function fnv1aHash(str: string): string {
  let hash = 2_166_136_261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.codePointAt(i) ?? 0;
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(16);
}

function computeWorkspaceDigest(
  overview: import('@aigen-designer/types').PageContextOverview,
  planSteps: HarnessPlanStep[],
  pageSchema?: PageSchema,
): string {
  const planSig = planSteps.map((s) => `${s.id}:${s.status}`).join(',');
  let schemaHash = '';
  if (pageSchema) {
    try {
      schemaHash = fnv1aHash(JSON.stringify(pageSchema));
    } catch {
      schemaHash = 'unserializable';
    }
  }
  return `${overview.nodeCount}|${overview.varNames.length}|${overview.methodNames.length}|${overview.reactiveRuleCount}|${overview.cssLength}|${planSig}|${schemaHash}`;
}

/**
 * 带独立子 AbortController 的工具超时控制器：
 * 超时或父 signal 中止时均会真正触发 childSignal.abort()，使慢 HTTP/MCP 工具及时取消。
 */
function runWithTimeout<T>(
  executor: (childSignal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const childController = new AbortController();
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onParentAbort: (() => void) | undefined;

    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer);
      if (onParentAbort) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!childController.signal.aborted) {
        childController.abort(err);
      }
      reject(err);
    };

    timer = setTimeout(() => {
      fail(new Error(`TOOL_TIMEOUT: 超过 ${timeoutMs}ms`));
    }, timeoutMs);

    onParentAbort = () => {
      fail(new Error('TOOL_ABORTED'));
    };

    if (parentSignal.aborted) {
      onParentAbort();
      return;
    }
    parentSignal.addEventListener('abort', onParentAbort, { once: true });

    let promise: Promise<T>;
    try {
      promise = Promise.resolve(executor(childController.signal));
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)));
      return;
    }

    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      },
      (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      },
    );
  });
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('已中止', 'AbortError'));
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      if (timer !== undefined) clearTimeout(timer);
      reject(new DOMException('已中止', 'AbortError'));
    };
    timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const safeLimit = Math.max(1, Math.min(limit, items.length));
  let nextIdx = 0;
  const runners = Array.from({ length: safeLimit }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

interface ToolCallExecutionOutcome {
  auditEntry?: AiAuditEntry;
  errorSig?: string;
  madeProgress: boolean;
  mutated: boolean;
  nudgeMessage?: string;
  pauseDecision?: PauseReason;
  toolMsg: CanonicalMessage;
}

/**
 * 标准 Agent Harness 核心运行时（框架无关）：
 * Budget/Guard -> Plan -> Contiguous Batch (Bounded Read / Serial Barrier) -> Observe -> Checkpoint -> Verify -> Repair -> Wrap-Up
 */
export class AgentHarness {
  private abortController: AbortController | null = null;
  private readonly budget: Required<AgentLoopBudget>;
  private compactedInSession = false;
  private lastCompactionState: AiCompactionState | undefined;
  private lastContextPressure: AiContextPressure | undefined;
  private readonly listeners = new Set<EventListener>();
  private readonly maxRepairRounds: number;
  private planSteps: HarnessPlanStep[] = [];
  private queuedInputs: AiQueuedInput[] = [];
  private queueSeq = 0;
  private readonly spillStore = new ToolOutputSpillStore();
  private status: HarnessStatus = 'idle';
  private readonly toolTimeoutMs: number;

  constructor(private readonly options: AgentHarnessOptions) {
    this.budget = resolveLoopBudget(
      {
        ...(options.maxConsecutiveErrors === undefined
          ? {}
          : { maxConsecutiveErrors: options.maxConsecutiveErrors }),
        ...options.budget,
      },
      options.maxToolRounds,
    );
    this.toolTimeoutMs = options.toolTimeoutMs ?? 15_000;
    this.maxRepairRounds = options.maxRepairRounds ?? 2;
  }

  abort(): void {
    this.abortController?.abort();
  }

  cancelQueuedInput(id: string): boolean {
    const idx = this.queuedInputs.findIndex((item) => item.id === id);
    if (idx === -1) return false;
    this.queuedInputs.splice(idx, 1);
    this.emitQueueUpdated();
    return true;
  }

  clearQueuedInputs(): AiQueuedInput[] {
    if (this.queuedInputs.length === 0) return [];
    const removed = this.queuedInputs.map((item) => ({ ...item }));
    this.queuedInputs = [];
    this.emitQueueUpdated();
    return removed;
  }

  async compactNow(
    messages: CanonicalMessage[],
    opts?: CompactNowOptions,
  ): Promise<CompactNowResult> {
    const registry = this.options.skillRegistry;
    const rawSkillIds = opts?.activeSkillIds ?? [];
    const activeSkillIds = registry
      ? registry.filterEnabledSkillIds(rawSkillIds)
      : rawSkillIds;

    const modelLimits =
      opts?.modelLimits ??
      (opts?.model
        ? resolveModelLimits(
            opts.model,
            opts.provider?.fetchedModels.find((m) => m.id === opts.model)
              ?.capabilities,
          )
        : undefined);
    const safeMaxOutput = modelLimits
      ? resolveSafeMaxOutputTokens(modelLimits)
      : undefined;
    const tokenBudget = modelLimits
      ? resolveTokenBudget({
          contextWindow: modelLimits.contextWindow,
          maxOutputTokens: safeMaxOutput,
        })
      : undefined;

    const tools = this.options.toolRegistry.toProviderTools('agent');
    const toolSchemaChars = tools.length > 0 ? JSON.stringify(tools).length : 0;
    const overheadSystemPrompt = buildSystemPrompt({
      activeSkillsPrompt:
        activeSkillIds.length > 0 && registry
          ? registry.buildActiveSkillsSection(
              activeSkillIds.map((skillId) => ({
                loadedAt: Date.now(),
                mode: 'pinned',
                skillId,
              })),
              { afterCompaction: true },
            ) || undefined
          : undefined,
      dataDictionary: this.options.dataDictionary,
      knowledgeBase: this.options.knowledgeBase,
      mode: 'agent',
      omitVolatileBlocks: true,
      overview: this.options.getOverview(),
      skillCatalog: registry?.formatCatalogForPrompt() || undefined,
    });
    const overheadTokens = estimateRequestOverheadTokens(
      overheadSystemPrompt,
      toolSchemaChars,
    );

    const originalNonSystem = messages.filter((m) => m.role !== 'system');
    let workingMessages = [...messages];
    let baseCoveredCount = 0;
    let hasProjectedHeadSummary = false;
    if (opts?.compactionState) {
      const projected = applyCompactionState(messages, opts.compactionState);
      const origFirst = originalNonSystem[0];
      const appliedNewSummary =
        projected.length > 0 &&
        isCompactionSummaryMessage(projected[0]) &&
        !(origFirst && isCompactionSummaryMessage(origFirst));
      workingMessages = [...projected];
      if (appliedNewSummary) {
        baseCoveredCount = Math.max(
          0,
          originalNonSystem.length - (projected.length - 1),
        );
        hasProjectedHeadSummary = true;
      }
    }

    const beforeTokens =
      estimateConversationTokens(workingMessages) + overheadTokens;
    const isRecompacting =
      hasProjectedHeadSummary ||
      workingMessages.some(isCompactionSummaryMessage);
    const targetMaxTokens = tokenBudget
      ? Math.floor(tokenBudget.pressureBudgetTokens * 0.75)
      : undefined;
    const isOverTarget =
      targetMaxTokens !== undefined && beforeTokens > targetMaxTokens;

    const pruned = pruneOldToolResults(workingMessages, {
      keepRecentToolGroups: isRecompacting || isOverTarget ? 1 : 2,
      ...(isRecompacting || isOverTarget
        ? { maxCharsPerResult: 600, minCharsToPrune: 800 }
        : {}),
    });
    const prunedCount = pruned.prunedCount;
    workingMessages = pruned.messages;

    const optProvider = opts?.provider;
    const optModel = opts?.model;
    const shouldUseLlm =
      opts?.useLlm !== false && Boolean(optProvider && optModel);
    const summarize =
      shouldUseLlm && optProvider && optModel
        ? this.createLlmSummarizer({
            maxTokens: Math.min(2048, safeMaxOutput ?? 2048),
            model: optModel,
            provider: optProvider,
          })
        : undefined;

    const result = await compactContextWithLlm({
      activeSkillIds,
      compactionId: opts?.compactionState?.id ?? this.lastCompactionState?.id,
      forceOverflow: isRecompacting || isOverTarget,
      keepRecentToolGroups: isRecompacting || isOverTarget ? 1 : 2,
      keepRecentTurns: isRecompacting || isOverTarget ? 1 : 2,
      messages: workingMessages,
      pruneTailWhenOverTarget: true,
      signal: opts?.signal,
      summarize,
      targetMaxTokens,
      timeoutMs: LLM_COMPACTION_TIMEOUT_MS,
    });

    const didCompact = result.compacted || prunedCount > 0;
    const finalMessages = result.messages;
    const afterTokens =
      estimateConversationTokens(finalMessages) + overheadTokens;
    const savedTokens = Math.max(0, beforeTokens - afterTokens);
    const nextCompactionsCount =
      (opts?.compactionsCount ?? 0) + (didCompact ? 1 : 0);

    let adjustedState: AiCompactionState | undefined;
    if (didCompact) {
      this.compactedInSession = true;
      if (result.compactionState) {
        const prevHadProjectedHead =
          hasProjectedHeadSummary &&
          workingMessages.length > 0 &&
          isCompactionSummaryMessage(workingMessages[0]);
        const deltaCovered = prevHadProjectedHead
          ? Math.max(0, result.compactionState.coveredMessageCount - 1)
          : result.compactionState.coveredMessageCount;
        const adjustedCoveredCount = prevHadProjectedHead
          ? baseCoveredCount + deltaCovered
          : result.compactionState.coveredMessageCount;
        adjustedState = {
          ...result.compactionState,
          coveredMessageCount: adjustedCoveredCount,
          sourceMessageCount: Math.max(
            result.compactionState.sourceMessageCount,
            originalNonSystem.length,
          ),
        };
        this.lastCompactionState = { ...adjustedState };
        this.emit({
          state: { ...this.lastCompactionState },
          type: 'compaction_state',
        });
      }
      this.emit({
        droppedCount: result.droppedCount,
        savedTokens,
        type: 'compaction_triggered',
      });
    }

    if (tokenBudget) {
      this.updateContextPressure({
        compactions: nextCompactionsCount,
        messages: finalMessages,
        systemPrompt: overheadSystemPrompt,
        tokenBudget,
        toolSchemaChars,
      });
    }

    return {
      afterTokens,
      beforeTokens,
      compacted: didCompact,
      ...(adjustedState ? { compactionState: { ...adjustedState } } : {}),
      messages: finalMessages,
      mode: result.mode,
      prunedCount,
      savedTokens,
      ...(result.summaryText ? { summaryText: result.summaryText } : {}),
    };
  }

  drainFollowupInputs(): AiQueuedInput[] {
    const followups: AiQueuedInput[] = [];
    const remaining: AiQueuedInput[] = [];
    for (const item of this.queuedInputs) {
      if (item.mode === 'followup') {
        followups.push({ ...item });
      } else {
        remaining.push(item);
      }
    }
    if (followups.length > 0) {
      this.queuedInputs = remaining;
      this.emitQueueUpdated();
    }
    return followups;
  }

  followup(
    content: string,
    attachments?: AiContextAttachment[],
  ): AiQueuedInput {
    return this.enqueueInput('followup', content, attachments);
  }

  getContextPressure(): AiContextPressure | undefined {
    return this.lastContextPressure
      ? { ...this.lastContextPressure }
      : undefined;
  }

  getLastCompactionState(): AiCompactionState | undefined {
    return this.lastCompactionState
      ? { ...this.lastCompactionState }
      : undefined;
  }

  getPlan(): HarnessPlanStep[] {
    return [...this.planSteps];
  }

  getQueuedInputs(): AiQueuedInput[] {
    return this.queuedInputs.map((item) => ({ ...item }));
  }

  getStatus(): HarnessStatus {
    return this.status;
  }

  resetCompactionState(): void {
    this.lastCompactionState = undefined;
    this.compactedInSession = false;
    this.lastContextPressure = undefined;
  }

  resetPlan(): void {
    this.planSteps = [];
    this.emit({ steps: [], type: 'plan_updated' });
  }

  /**
   * 运行一次完整 Harness 回合（支持 isResume 保留既有 planSteps 断点续跑）
   */
  async runTurn(params: RunTurnParams): Promise<RunTurnResult> {
    this.abort();
    const controller = new AbortController();
    this.abortController = controller;

    if (!params.isResume && params.messages.length === 0) {
      this.planSteps = [];
      this.compactedInSession = false;
      this.lastCompactionState = undefined;
      this.lastContextPressure = undefined;
    }

    const startedAt = Date.now();
    const runId = `run_${startedAt}_${Math.random().toString(36).slice(2, 6)}`;
    const trace: HarnessRunTrace = {
      compactions: 0,
      id: runId,
      mode: params.mode,
      model: params.model,
      protocol: params.provider.protocol,
      recoveryNudges: 0,
      stallCount: 0,
      startedAt,
      status: 'running',
      toolCallCount: 0,
      turnCount: 0,
      usage: { completionTokens: 0, promptTokens: 0, totalTokens: 0 },
      verificationWarnings: [],
      wallClockMs: 0,
    };

    const modelMeta = params.provider.fetchedModels.find(
      (m) => m.id === params.model,
    );
    const modelLimits = resolveModelLimits(
      params.model,
      modelMeta?.capabilities,
    );
    const safeMaxOutputTokens = resolveSafeMaxOutputTokens(modelLimits);
    const toolOutputMaxChars = resolveToolOutputMaxChars(
      modelLimits.contextWindow,
    );
    const runBudget: Required<AgentLoopBudget> = {
      ...this.budget,
      ...(this.options.budget?.maxTotalTokens === undefined
        ? { maxTotalTokens: resolveHarnessTokenBudget(modelLimits) }
        : {}),
    };
    const guard = new LoopGuard({ budget: runBudget, now: startedAt });
    this.options.traceCollector.recordTrace(trace);
    this.emit({ runId, trace: { ...trace }, type: 'run_started' });
    this.setStatus(runId, 'planning');
    await this.options.hooks?.beforeRun?.({
      input: params.input,
      mode: params.mode,
    });

    // 非破坏性投影：绝不原地修改调用方传入的 params.messages
    const originalNonSystem = params.messages.filter(
      (m) => m.role !== 'system',
    );
    let conversation: CanonicalMessage[];
    let baseCoveredCount = 0;
    let hasProjectedHeadSummary = false;

    if (params.compactionState) {
      const projected = applyCompactionState(
        params.messages,
        params.compactionState,
      );
      conversation = [...projected];
      const origFirst = originalNonSystem[0];
      if (
        projected.length > 0 &&
        isCompactionSummaryMessage(projected[0]) &&
        !(origFirst && isCompactionSummaryMessage(origFirst))
      ) {
        baseCoveredCount = Math.max(
          0,
          originalNonSystem.length - (projected.length - 1),
        );
        hasProjectedHeadSummary = true;
        this.compactedInSession = true;
        this.lastCompactionState = { ...params.compactionState };
      } else if (projected.some(isCompactionSummaryMessage)) {
        this.compactedInSession = true;
        this.lastCompactionState = { ...params.compactionState };
      }
    } else {
      conversation = [...params.messages];
      if (!params.isResume) {
        this.compactedInSession = params.messages.some(
          isCompactionSummaryMessage,
        );
        this.lastCompactionState = undefined;
      }
    }

    const contextRefs: AiContextRef[] | undefined =
      params.contextAttachments && params.contextAttachments.length > 0
        ? params.contextAttachments.map(({ content: _c, ...meta }) => meta)
        : undefined;
    const nonSkillAttachments = params.contextAttachments?.filter(
      (a) => a.kind !== 'skill',
    );

    const skillRegistry = this.options.skillRegistry;
    const activeSkills = new Map<string, SkillActivation>();
    const rawSeedSkills =
      params.initialActiveSkills ?? this.options.initialActiveSkills ?? [];
    const allowedSeedIds = skillRegistry
      ? new Set(
          skillRegistry.filterEnabledSkillIds(
            rawSeedSkills.map((act) => act?.skillId ?? ''),
          ),
        )
      : null;
    for (const act of rawSeedSkills) {
      const id = act?.skillId?.trim();
      if (!id) continue;
      if (allowedSeedIds && !allowedSeedIds.has(id)) continue;
      activeSkills.set(id, { ...act, skillId: id });
    }
    const notifyActiveSkillsChange = () => {
      trace.loadedSkills = Array.from(activeSkills.keys());
      this.options.traceCollector.recordTrace(trace);
      const list = Array.from(activeSkills.values()).map((a) => ({ ...a }));
      params.onActiveSkillsChange?.(list);
      this.options.onActiveSkillsChange?.(list);
    };
    const rawPinnedIds = [
      ...(this.options.pinnedSkillIds ?? []),
      ...(params.pinnedSkillIds ?? []),
      ...(params.contextAttachments ?? [])
        .filter((a) => a.kind === 'skill')
        .map((a) => a.id),
    ];
    const enabledPinnedIds = skillRegistry
      ? skillRegistry.filterEnabledSkillIds(rawPinnedIds)
      : Array.from(
          new Set(rawPinnedIds.map((id) => id?.trim()).filter(Boolean)),
        );
    let pinnedChanged = false;
    for (const skillId of enabledPinnedIds) {
      const existing = activeSkills.get(skillId);
      if (existing?.mode !== 'pinned') {
        activeSkills.set(skillId, {
          loadedAt: Date.now(),
          mode: 'pinned',
          skillId,
        });
        pinnedChanged = true;
      }
      this.emit({ mode: 'pinned', skillId, type: 'skill_loaded' });
    }
    if (activeSkills.size > 0) {
      trace.loadedSkills = Array.from(activeSkills.keys());
    }
    if (pinnedChanged) {
      notifyActiveSkillsChange();
    }
    const handleSkillLoaded = (skillId: string) => {
      const trimmed = skillId?.trim();
      if (!trimmed) return;
      if (skillRegistry && !skillRegistry.isEnabled(trimmed)) return;
      const existing = activeSkills.get(trimmed);
      // 绝不把已固定的 pinned 技能降级为 loaded
      const nextMode: SkillActivation['mode'] =
        existing?.mode === 'pinned' ? 'pinned' : 'loaded';
      activeSkills.set(trimmed, {
        loadedAt: Date.now(),
        mode: nextMode,
        skillId: trimmed,
      });
      this.emit({ mode: nextMode, skillId: trimmed, type: 'skill_loaded' });
      notifyActiveSkillsChange();
    };
    const getSkillCatalog = () =>
      skillRegistry?.formatCatalogForPrompt() || undefined;
    const hasIntactLoadSkillResult = (skillId: string): boolean => {
      for (let i = conversation.length - 1; i >= 0; i--) {
        const msg = conversation[i];
        if (
          msg.role !== 'tool' ||
          msg.toolName !== 'load_skill' ||
          msg.toolError
        ) {
          continue;
        }
        if (
          msg.content.includes('... [JSON 已截断') ||
          msg.content.includes('... [输出已截断')
        ) {
          continue;
        }
        try {
          const parsed = JSON.parse(msg.content) as {
            data?: { body?: unknown; id?: unknown };
            ok?: unknown;
          };
          if (
            parsed?.ok === true &&
            parsed?.data?.id === skillId &&
            typeof parsed?.data?.body === 'string' &&
            parsed.data.body.length > 0
          ) {
            return true;
          }
        } catch {
          // 忽略非标准 JSON
        }
      }
      return false;
    };
    const getActiveSkillsPrompt = () => {
      // 压缩前，通过当前对话中未截断的 load_skill 工具返回已携带正文，避免在 messages[0] 重复注入破坏 Prompt Cache；
      // 但 pinned 技能、通过 initialActiveSkills 注入且历史中无工具返回的 loaded 技能，以及被剪枝/压缩后需重注入的技能必须保留在 system prompt。
      const activationsToInject = this.compactedInSession
        ? Array.from(activeSkills.values())
        : Array.from(activeSkills.values()).filter(
            (act) =>
              act.mode === 'pinned' || !hasIntactLoadSkillResult(act.skillId),
          );
      return (
        skillRegistry?.buildActiveSkillsSection(activationsToInject, {
          afterCompaction: this.compactedInSession,
        }) || undefined
      );
    };
    const getEnabledActiveSkillIds = () => {
      const ids = Array.from(activeSkills.keys());
      return skillRegistry ? skillRegistry.filterEnabledSkillIds(ids) : ids;
    };

    const userMessage: CanonicalMessage = {
      content: params.input,
      ...(contextRefs ? { contextRefs } : {}),
      createdAt: Date.now(),
      id: `user_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
    };
    conversation.push(userMessage);
    this.emit({ message: userMessage, type: 'message_added' });

    const tokenBudget = resolveTokenBudget({
      contextWindow: modelLimits.contextWindow,
      maxOutputTokens: safeMaxOutputTokens,
    });
    let mutatedInRun = false;
    let repairAttempts = 0;
    let overflowRetries = 0;
    let lastPromptTokens = 0;
    let tokenAnchor: TokenUsageAnchor | undefined;
    let verificationFeedback: string[] | undefined;
    let transientDirectives: string[] = [];
    let createdCheckpointId: string | undefined;
    let proposedPatch: AiSchemaPatchProposal | undefined;
    const seenNovelToolFingerprints = new Set<string>();

    const pushDirective = (msg?: string) => {
      const trimmed = msg?.trim();
      if (trimmed && !transientDirectives.includes(trimmed)) {
        transientDirectives.push(trimmed);
      }
    };

    const finalizePlan = (stopReason: AgentStopReason) => {
      const reconciled = reconcilePlanSteps(this.planSteps, stopReason);
      if (reconciled !== this.planSteps) {
        this.planSteps = reconciled;
        this.emit({ steps: [...this.planSteps], type: 'plan_updated' });
      }
    };

    const finishWithMetrics = (
      status: HarnessRunTrace['status'],
      stopReason: AgentStopReason,
    ) => {
      const metrics = guard.getMetrics();
      trace.status = status;
      trace.stopReason = stopReason;
      trace.endedAt = Date.now();
      trace.wallClockMs = trace.endedAt - startedAt;
      trace.stallCount = metrics.stallCount;
      trace.recoveryNudges = metrics.recoveryNudges;
      this.options.traceCollector.recordTrace(trace);
    };

    try {
      if (params.mode === 'schema-patch') {
        proposedPatch = await this.executeSchemaPatchFlow({
          activeSkillsPrompt: getActiveSkillsPrompt(),
          controller,
          conversation,
          maxTokens: safeMaxOutputTokens,
          params: {
            ...params,
            contextAttachments: nonSkillAttachments,
          },
          runId,
          trace,
        });
        finalizePlan('end_turn');
        finishWithMetrics('completed', 'end_turn');
        this.setStatus(runId, 'completed');
        this.emit({ trace: { ...trace }, type: 'run_finished' });
        await this.options.hooks?.afterRun?.(trace);
        return {
          ...(this.lastCompactionState
            ? { compactionState: { ...this.lastCompactionState } }
            : {}),
          ...(this.lastContextPressure
            ? { contextPressure: { ...this.lastContextPressure } }
            : {}),
          messages: conversation,
          patch: proposedPatch,
          stopReason: 'end_turn',
          trace,
        };
      }

      // ── 标准 Agent / Ask ReAct 循环 ──
      const adapter = this.options.providerRegistry.get(
        params.provider.protocol,
      );
      const thinkingProfile = resolveThinkingProfile(
        params.provider,
        params.model,
        modelMeta?.capabilities,
      );
      const isAlwaysOnThinking = thinkingProfile.mode === 'always-on';
      const isDeepSeekFamily =
        /deepseek/i.test(params.model) ||
        /deepseek/i.test(params.provider.baseUrl || '') ||
        /deepseek/i.test(params.provider.presetId || '');
      const resolveIncludeReasoningInPrompt = (turnThinking?: boolean) =>
        isDeepSeekFamily && (isAlwaysOnThinking || Boolean(turnThinking));
      const getCurrentTools = () =>
        this.options.toolRegistry.toProviderTools(params.mode, {
          activeSkillIds: new Set(getEnabledActiveSkillIds()),
        });
      const getToolSchemaChars = (
        currentTools: ReturnType<typeof getCurrentTools>,
      ) => (currentTools.length > 0 ? JSON.stringify(currentTools).length : 0);

      const composeSystemPrompt = () =>
        buildSystemPrompt({
          activeSkillsPrompt: getActiveSkillsPrompt(),
          contextAttachments: nonSkillAttachments,
          dataDictionary: this.options.dataDictionary,
          knowledgeBase: this.options.knowledgeBase,
          maxOutputTokens: safeMaxOutputTokens,
          mode: params.mode,
          omitVolatileBlocks: true,
          overview: this.options.getOverview(),
          skillCatalog: getSkillCatalog(),
        });

      const composeEphemeralContext = (opts?: {
        consumeTransient?: boolean;
      }) => {
        const block = buildEphemeralTurnContext({
          currentPlan: this.planSteps,
          overview: this.options.getOverview(),
          transientDirective:
            transientDirectives.length > 0
              ? transientDirectives.join('\n')
              : undefined,
          verificationFeedback,
        });
        if (opts?.consumeTransient) {
          transientDirectives = [];
          verificationFeedback = undefined;
        }
        return block;
      };

      const performCompaction = async (opts: {
        forceOverflow?: boolean;
        includeReasoning?: boolean;
        systemPrompt?: string;
        toolSchemaChars?: number;
      }): Promise<boolean> => {
        const activeSkillIds = getEnabledActiveSkillIds();
        const currentToolSchemaChars =
          opts.toolSchemaChars ?? getToolSchemaChars(getCurrentTools());
        const includeReasoning =
          opts.includeReasoning ??
          resolveIncludeReasoningInPrompt(params.thinkingEnabled);
        let didChange = false;

        if (!opts.forceOverflow) {
          const pruned = pruneOldToolResults(conversation, {
            exemptToolNames: new Set(['load_skill']),
            keepRecentToolGroups: 4,
          });
          if (pruned.prunedCount > 0) {
            conversation.length = 0;
            conversation.push(...pruned.messages);
            didChange = true;
            if (tokenAnchor) {
              tokenAnchor = {
                baseEstimatedTokens: Math.max(
                  0,
                  tokenAnchor.baseEstimatedTokens - pruned.savedTokens,
                ),
                realPromptTokens: Math.max(
                  0,
                  tokenAnchor.realPromptTokens - pruned.savedTokens,
                ),
              };
              lastPromptTokens = tokenAnchor.realPromptTokens;
            }
            const stillOver = shouldCompactContext(conversation, tokenBudget, {
              anchor: tokenAnchor,
              includeReasoning,
              realPromptTokens:
                lastPromptTokens > 0 ? lastPromptTokens : undefined,
              systemPrompt: opts.systemPrompt,
              toolSchemaChars: currentToolSchemaChars,
            });
            if (!stillOver) {
              this.updateContextPressure({
                anchor: tokenAnchor,
                cachedTokens: trace.usage.cachedTokens,
                compactions: trace.compactions,
                includeReasoning,
                messages: conversation,
                realPromptTokens:
                  lastPromptTokens > 0 ? lastPromptTokens : undefined,
                systemPrompt: opts.systemPrompt,
                tokenBudget,
                toolSchemaChars: currentToolSchemaChars,
              });
              return true;
            }
          }
        }

        const summarize = this.options.enableLlmCompaction
          ? this.createLlmSummarizer({
              maxTokens: Math.min(2048, safeMaxOutputTokens),
              model: params.model,
              provider: params.provider,
            })
          : undefined;

        const compacted = await compactContextWithLlm({
          activeSkillIds,
          compactionId: this.lastCompactionState?.id,
          forceOverflow: opts.forceOverflow,
          keepRecentToolGroups: opts.forceOverflow
            ? 1
            : lastPromptTokens > 0
              ? 4
              : 6,
          keepRecentTurns: opts.forceOverflow ? 1 : 3,
          messages: conversation,
          pruneTailWhenOverTarget: true,
          signal: controller.signal,
          summarize,
          targetMaxTokens: tokenBudget.thresholdTokens,
          timeoutMs: LLM_COMPACTION_TIMEOUT_MS,
        });

        if (compacted.compacted) {
          const prevHadProjectedHead =
            hasProjectedHeadSummary &&
            conversation.length > 0 &&
            isCompactionSummaryMessage(conversation[0]);
          conversation.length = 0;
          conversation.push(...compacted.messages);
          lastPromptTokens = 0;
          tokenAnchor = undefined;
          trace.compactions += 1;
          this.compactedInSession = true;
          didChange = true;

          if (compacted.compactionState) {
            const deltaCovered = prevHadProjectedHead
              ? Math.max(0, compacted.compactionState.coveredMessageCount - 1)
              : compacted.compactionState.coveredMessageCount;
            const adjustedCoveredCount = prevHadProjectedHead
              ? baseCoveredCount + deltaCovered
              : compacted.compactionState.coveredMessageCount;
            baseCoveredCount = adjustedCoveredCount;
            hasProjectedHeadSummary =
              compacted.messages.length > 0 &&
              isCompactionSummaryMessage(compacted.messages[0]);
            const adjustedState: AiCompactionState = {
              ...compacted.compactionState,
              coveredMessageCount: adjustedCoveredCount,
              sourceMessageCount: Math.max(
                compacted.compactionState.sourceMessageCount,
                originalNonSystem.length,
              ),
            };
            this.lastCompactionState = adjustedState;
            this.emit({
              state: { ...adjustedState },
              type: 'compaction_state',
            });
          }

          this.emit({
            droppedCount: compacted.droppedCount,
            savedTokens: compacted.savedTokens,
            type: 'compaction_triggered',
          });
          this.updateContextPressure({
            cachedTokens: trace.usage.cachedTokens,
            compactions: trace.compactions,
            includeReasoning,
            messages: conversation,
            systemPrompt: composeSystemPrompt(),
            tokenBudget,
            toolSchemaChars: currentToolSchemaChars,
          });
        }

        return didChange;
      };

      const drainSteerIntoConversation = (): boolean => {
        const steered = this.drainSteerInputs();
        if (steered.length === 0) return false;
        for (const item of steered) {
          const steerMsg: CanonicalMessage = {
            content: item.content,
            ...(item.attachments && item.attachments.length > 0
              ? {
                  contextRefs: item.attachments.map(
                    ({ content: _c, ...meta }) => meta,
                  ),
                }
              : {}),
            createdAt: item.createdAt,
            id: `steer_${item.id}`,
            role: 'user',
          };
          conversation.push(steerMsg);
          this.emit({ message: steerMsg, type: 'message_added' });
        }
        guard.resetRepeatCounts();
        guard.resetStallCount();
        return true;
      };

      let pauseReason: null | PauseReason = null;

      while (true) {
        if (controller.signal.aborted) {
          throw new DOMException('已中止', 'AbortError');
        }

        // 0. 每步前消费队列中的即时插话（steer）
        drainSteerIntoConversation();

        // 1. 多维预算与软上限预警检查
        const effectiveTokens = Math.max(
          0,
          trace.usage.totalTokens - (trace.usage.cachedTokens ?? 0),
        );
        const preCheck = guard.checkPreTurnBudget({
          suppressSoftWrapUp: Boolean(params.hasAutoContinueBudget),
          toolCallCount: trace.toolCallCount,
          totalTokens: effectiveTokens,
          turnCount: trace.turnCount,
        });
        if (preCheck.action === 'pause') {
          pauseReason = {
            message: preCheck.message,
            stopReason: preCheck.stopReason,
          };
          break;
        }
        if (preCheck.action === 'nudge') {
          pushDirective(preCheck.message);
          this.emit({
            message: preCheck.message,
            reason: toHarnessNudgeReason(preCheck.reason),
            type: 'loop_nudge',
          });
        }

        trace.turnCount += 1;
        this.options.traceCollector.recordTrace(trace);

        // 写后自检修复轮次自动关闭可切换模型的 thinking，消除机械修复的推理延迟；always-on 推理模型保持历史 reasoning_content 兼容
        const turnThinkingEnabled =
          repairAttempts > 0 && !isAlwaysOnThinking
            ? false
            : params.thinkingEnabled;
        const turnIncludeReasoning =
          resolveIncludeReasoningInPrompt(turnThinkingEnabled);

        // 2. 上下文预算检查与先剪后压（按当前已激活技能动态导出工具列表以门控技能专属工具 Schema）
        const tools = getCurrentTools();
        const toolSchemaChars = getToolSchemaChars(tools);
        const previewSystemPrompt = composeSystemPrompt();
        if (
          shouldCompactContext(conversation, tokenBudget, {
            anchor: tokenAnchor,
            includeReasoning: turnIncludeReasoning,
            realPromptTokens:
              lastPromptTokens > 0 ? lastPromptTokens : undefined,
            systemPrompt: previewSystemPrompt,
            toolSchemaChars,
          })
        ) {
          await performCompaction({
            includeReasoning: turnIncludeReasoning,
            systemPrompt: previewSystemPrompt,
            toolSchemaChars,
          });
        }

        const systemPrompt = composeSystemPrompt();
        const ephemeralContext = composeEphemeralContext({
          consumeTransient: true,
        });
        const requestMessages = appendEphemeralContext(
          sanitizeMessagesForRequest(conversation, systemPrompt),
          ephemeralContext,
        );

        await this.options.hooks?.beforeModelCall?.({
          messageCount: requestMessages.length,
          mode: params.mode,
          turn: trace.turnCount,
        });

        this.setStatus(runId, 'streaming');
        const assistantId = `asst_${Date.now()}_${trace.turnCount}_${Math.random().toString(36).slice(2, 5)}`;
        const assistantMessage: CanonicalMessage = {
          content: '',
          createdAt: Date.now(),
          id: assistantId,
          reasoningContent: '',
          role: 'assistant',
        };
        const toolCalls: CanonicalToolCall[] = [];
        let turnUsage: TokenUsage | undefined;
        let turnFinishReason: string | undefined;
        let hasEmittedVisibleContent = false;
        let assistantAdded = false;
        let transientRetries = 0;
        let needRestartTurnForOverflow = false;

        const ensureAssistantAdded = () => {
          if (!assistantAdded) {
            assistantAdded = true;
            conversation.push(assistantMessage);
            this.emit({
              message: { ...assistantMessage },
              type: 'message_added',
            });
          }
        };

        while (true) {
          try {
            for await (const evt of adapter.streamChat({
              maxTokens: safeMaxOutputTokens,
              messages: requestMessages,
              model: params.model,
              provider: params.provider,
              signal: controller.signal,
              thinkingEnabled: turnThinkingEnabled,
              tools,
            })) {
              switch (evt.type) {
                case 'done': {
                  turnFinishReason = evt.finishReason;
                  break;
                }
                case 'reasoning_delta': {
                  hasEmittedVisibleContent = true;
                  ensureAssistantAdded();
                  assistantMessage.reasoningContent =
                    (assistantMessage.reasoningContent ?? '') + evt.delta;
                  this.emit({
                    messageId: assistantId,
                    text: evt.delta,
                    type: 'reasoning_delta',
                  });
                  break;
                }
                case 'text_delta': {
                  hasEmittedVisibleContent = true;
                  ensureAssistantAdded();
                  assistantMessage.content += evt.delta;
                  this.emit({
                    messageId: assistantId,
                    text: evt.delta,
                    type: 'text_delta',
                  });
                  break;
                }
                case 'tool_call': {
                  hasEmittedVisibleContent = true;
                  ensureAssistantAdded();
                  toolCalls.push(evt.toolCall);
                  break;
                }
                case 'usage': {
                  turnUsage = evt.usage;
                  assistantMessage.usage = evt.usage;
                  this.options.traceCollector.addUsage(trace, evt.usage);
                  if (evt.usage.promptTokens > 0) {
                    lastPromptTokens = evt.usage.promptTokens;
                    const msgsForAnchor = assistantAdded
                      ? conversation.slice(0, -1)
                      : conversation;
                    const baseEstimatedTokens =
                      estimateConversationTokens(msgsForAnchor, {
                        includeReasoning: turnIncludeReasoning,
                      }) +
                      estimateRequestOverheadTokens(
                        systemPrompt,
                        toolSchemaChars,
                      );
                    tokenAnchor = {
                      baseEstimatedTokens,
                      realPromptTokens: evt.usage.promptTokens,
                    };
                  }
                  this.updateContextPressure({
                    anchor: tokenAnchor,
                    cachedTokens: evt.usage.cachedTokens,
                    compactions: trace.compactions,
                    includeReasoning: turnIncludeReasoning,
                    messages: assistantAdded
                      ? conversation.slice(0, -1)
                      : conversation,
                    realPromptTokens:
                      lastPromptTokens > 0 ? lastPromptTokens : undefined,
                    systemPrompt,
                    tokenBudget,
                    toolSchemaChars,
                  });
                  break;
                }
                // No default
              }
            }
            break;
          } catch (streamError) {
            if (
              controller.signal.aborted ||
              (streamError instanceof Error &&
                streamError.name === 'AbortError')
            ) {
              throw streamError;
            }

            if (isContextOverflowError(streamError) && overflowRetries < 1) {
              if (assistantAdded && !hasEmittedVisibleContent) {
                conversation.pop();
                assistantAdded = false;
              }
              overflowRetries += 1;
              const didCompact = await performCompaction({
                forceOverflow: true,
                includeReasoning: turnIncludeReasoning,
                systemPrompt,
                toolSchemaChars,
              });
              if (didCompact) {
                tokenAnchor = undefined;
                lastPromptTokens = 0;
                this.compactedInSession = true;
                needRestartTurnForOverflow = true;
                break;
              }
            }

            if (
              !hasEmittedVisibleContent &&
              isRetryableProviderError(streamError) &&
              transientRetries < MAX_TRANSIENT_RETRIES
            ) {
              const classified = classifyProviderError(streamError);
              const baseDelay =
                TRANSIENT_BACKOFF_BASE_MS[transientRetries] ?? 1500;
              const jitter = Math.floor(Math.random() * 150);
              const delayMs =
                classified.retryAfterMs === undefined
                  ? Math.min(MAX_RETRY_BACKOFF_MS, baseDelay + jitter)
                  : Math.min(MAX_RETRY_BACKOFF_MS, classified.retryAfterMs);
              transientRetries += 1;
              assistantMessage.content = '';
              assistantMessage.reasoningContent = '';
              toolCalls.length = 0;
              turnUsage = undefined;
              await sleepWithAbort(delayMs, controller.signal);
              continue;
            }

            throw streamError;
          }
        }

        if (needRestartTurnForOverflow) {
          continue;
        }

        ensureAssistantAdded();

        if (!assistantMessage.reasoningContent) {
          delete assistantMessage.reasoningContent;
        } else if (!turnThinkingEnabled && !isAlwaysOnThinking) {
          assistantMessage.reasoningImplicit = true;
        }
        if (toolCalls.length > 0) {
          assistantMessage.toolCalls = toolCalls;
        }
        this.emit({
          message: { ...assistantMessage },
          type: 'message_updated',
        });

        await this.options.hooks?.afterModelCall?.({
          mode: params.mode,
          turn: trace.turnCount,
          usage: turnUsage,
        });

        // 3. 无工具调用：若存在待消费的 steer 插话则继续；否则写后自检或自然结束
        if (toolCalls.length === 0) {
          if (drainSteerIntoConversation()) {
            continue;
          }
          if (mutatedInRun && repairAttempts < this.maxRepairRounds) {
            this.setStatus(runId, 'verifying');
            const warnings = verifyWorkspaceSchema(
              this.options.getPageSchema(),
              this.options.getComponentConfig,
              { uiLibrary: this.options.knowledgeBase.getUiLibrary() },
            );
            trace.verificationWarnings = warnings;
            this.emit({ type: 'verification_result', warnings });

            if (warnings.length > 0) {
              repairAttempts += 1;
              verificationFeedback = warnings;
              conversation.push({
                content: `写后自检发现以下问题，请尝试修复：\n${warnings.map((w) => `- ${w}`).join('\n')}`,
                createdAt: Date.now(),
                id: `verify_prompt_${Date.now()}`,
                role: 'user',
              });
              continue;
            }
          }
          break;
        }

        // 4. 按模型输出顺序连续分批：相邻只读免审批工具组成有限并发批次，写/删/审批工具构成顺序屏障
        const digestBefore = computeWorkspaceDigest(
          this.options.getOverview(),
          this.planSteps,
          this.options.getPageSchema(),
        );
        let turnMadeProgress = false;
        const resultsByCallId = new Map<string, ToolCallExecutionOutcome>();

        const batches: ExecutionBatch[] = [];
        for (const tc of toolCalls) {
          const toolDef = this.options.toolRegistry.get(tc.name);
          const isReadSafe = Boolean(
            toolDef &&
              this.options.toolRegistry.isEnabled(tc.name) &&
              toolDef.name !== 'ask_user' &&
              toolDef.riskLevel === 'read' &&
              this.options.permissions.evaluate(
                params.mode,
                toolDef.name,
                toolDef.riskLevel,
              ) === 'allow',
          );
          if (isReadSafe) {
            const last = batches.at(-1);
            if (last?.kind === 'parallel') {
              last.calls.push(tc);
            } else {
              batches.push({ calls: [tc], kind: 'parallel' });
            }
          } else {
            batches.push({ call: tc, kind: 'serial' });
          }
        }

        const deferredHistoryLabels: string[] = [];
        const deferHistoryPush = this.options.commitTurnHistory
          ? (label: string) => {
              deferredHistoryLabels.push(label);
            }
          : undefined;

        try {
          for (const batch of batches) {
            if (pauseReason) break;
            if (controller.signal.aborted) {
              throw new DOMException('已中止', 'AbortError');
            }

            if (batch.kind === 'parallel') {
              await runWithConcurrency(
                batch.calls,
                MAX_PARALLEL_TOOL_CALLS,
                async (tc) => {
                  const outcome = await this.executeSingleToolCall({
                    assistantId,
                    assistantMessage,
                    controller,
                    deferHistoryPush,
                    getCreatedCheckpointId: () => createdCheckpointId,
                    guard,
                    isResume: Boolean(params.isResume),
                    mode: params.mode,
                    onCheckpointCreated: (id) => {
                      createdCheckpointId = id;
                    },
                    onSkillLoaded: handleSkillLoaded,
                    paramsInput: params.input,
                    runId,
                    seenNovelToolFingerprints,
                    tc,
                    toolOutputMaxChars,
                    trace,
                    turnFinishReason,
                  });
                  resultsByCallId.set(tc.id, outcome);
                  if (!pauseReason && outcome.pauseDecision) {
                    pauseReason = outcome.pauseDecision;
                  }
                },
              );
              if (pauseReason) break;
            } else {
              const outcome = await this.executeSingleToolCall({
                assistantId,
                assistantMessage,
                controller,
                deferHistoryPush,
                getCreatedCheckpointId: () => createdCheckpointId,
                guard,
                isResume: Boolean(params.isResume),
                mode: params.mode,
                onCheckpointCreated: (id) => {
                  createdCheckpointId = id;
                },
                onSkillLoaded: handleSkillLoaded,
                paramsInput: params.input,
                runId,
                seenNovelToolFingerprints,
                tc: batch.call,
                toolOutputMaxChars,
                trace,
                turnFinishReason,
              });
              resultsByCallId.set(batch.call.id, outcome);
              if (outcome.pauseDecision) {
                pauseReason = outcome.pauseDecision;
                break;
              }
            }
          }
        } finally {
          if (
            deferredHistoryLabels.length > 0 &&
            this.options.commitTurnHistory
          ) {
            const coalescedLabel =
              deferredHistoryLabels.length === 1
                ? deferredHistoryLabels[0]
                : `AI 批量操作 (${deferredHistoryLabels.length} 项)`;
            this.options.commitTurnHistory(coalescedLabel, true);
          }
        }

        // 严格按原始 toolCalls 顺序写入 role='tool' 消息（未执行的后续调用补写 skipped 占位以保障配对）
        for (const tc of toolCalls) {
          const outcome = resultsByCallId.get(tc.id);
          if (!outcome) {
            if (pauseReason) {
              const skippedMsg: CanonicalMessage = {
                content: JSON.stringify({
                  error: '前序工具已触发暂停，未执行',
                  ok: false,
                  skipped: true,
                }),
                createdAt: Date.now(),
                id: `tool_${tc.id}`,
                role: 'tool',
                toolCallId: tc.id,
                toolDurationMs: 0,
                toolError: true,
                toolName: tc.name,
              };
              conversation.push(skippedMsg);
              this.emit({ message: skippedMsg, type: 'message_added' });
            }
            continue;
          }
          conversation.push(outcome.toolMsg);
          this.emit({ message: outcome.toolMsg, type: 'message_added' });
          if (outcome.auditEntry) {
            this.emit({
              entry: outcome.auditEntry,
              resultText: outcome.toolMsg.content,
              type: 'tool_finished',
            });
          }
          if (outcome.mutated) {
            mutatedInRun = true;
            guard.resetRepeatCounts();
          }
          if (outcome.madeProgress) turnMadeProgress = true;
          if (outcome.nudgeMessage) {
            pushDirective(outcome.nudgeMessage);
          }
          if (!pauseReason && outcome.pauseDecision) {
            pauseReason = outcome.pauseDecision;
          }
        }

        if (pauseReason) {
          break;
        }

        // 工具执行后如用户已插话纠偏，直接进入下一轮响应用户
        if (drainSteerIntoConversation()) {
          continue;
        }

        // 5. 评估本轮是否取得实质进展（避免无意义的重复/空转）
        const digestAfter = computeWorkspaceDigest(
          this.options.getOverview(),
          this.planSteps,
          this.options.getPageSchema(),
        );
        const progressDecision = guard.recordTurnProgress(
          turnMadeProgress || digestAfter !== digestBefore,
        );
        if (progressDecision.action === 'pause') {
          pauseReason = {
            message: progressDecision.message,
            stopReason: progressDecision.stopReason,
          };
          break;
        }
      }

      // 6. 暂停态：结算计划 + 若不再自动续跑则执行无工具优雅收束轮次
      if (pauseReason) {
        finalizePlan(pauseReason.stopReason);
        const willAutoContinue =
          Boolean(params.hasAutoContinueBudget) &&
          pauseReason.stopReason === 'budget_exhausted' &&
          trace.toolCallCount > 0 &&
          this.planSteps.some(
            (s) => s.status === 'pending' || s.status === 'blocked',
          );
        const summary = willAutoContinue
          ? pauseReason.message
          : await this.executeWrapUpTurn({
              activeSkillsPrompt: getActiveSkillsPrompt(),
              adapter,
              controller,
              conversation,
              maxTokens: safeMaxOutputTokens,
              params: {
                ...params,
                contextAttachments: nonSkillAttachments,
              },
              pauseMessage: pauseReason.message,
              runId,
              skillCatalog: getSkillCatalog(),
              stopReason: pauseReason.stopReason,
              trace,
            });
        finishWithMetrics('paused', pauseReason.stopReason);
        this.setStatus(runId, 'paused');
        this.emit({
          reason: pauseReason.stopReason,
          summary,
          type: 'run_paused',
        });
        this.emit({ trace: { ...trace }, type: 'run_finished' });
        await this.options.hooks?.afterRun?.(trace);
        return {
          ...(this.lastCompactionState
            ? { compactionState: { ...this.lastCompactionState } }
            : {}),
          ...(this.lastContextPressure
            ? { contextPressure: { ...this.lastContextPressure } }
            : {}),
          messages: conversation,
          stopReason: pauseReason.stopReason,
          trace,
        };
      }

      // 自然结束：同样结算模型遗忘关闭的悬空 in_progress 步骤
      finalizePlan('end_turn');
      finishWithMetrics('completed', 'end_turn');
      this.setStatus(runId, 'completed');
      this.emit({ trace: { ...trace }, type: 'run_finished' });
      await this.options.hooks?.afterRun?.(trace);
      return {
        ...(this.lastCompactionState
          ? { compactionState: { ...this.lastCompactionState } }
          : {}),
        ...(this.lastContextPressure
          ? { contextPressure: { ...this.lastContextPressure } }
          : {}),
        messages: conversation,
        stopReason: 'end_turn',
        trace,
      };
    } catch (error) {
      const isAbort =
        controller.signal.aborted ||
        (error instanceof Error && error.name === 'AbortError');
      const errObj = error instanceof Error ? error : new Error(String(error));
      const stopReason: AgentStopReason = isAbort ? 'aborted' : 'error';

      finalizePlan(stopReason);
      finishWithMetrics(isAbort ? 'aborted' : 'failed', stopReason);
      trace.error = isAbort ? '用户已中止' : redactSecrets(errObj.message);
      this.options.traceCollector.recordTrace(trace);

      if (!isAbort) {
        const safeErrMsg = ensureSafeErrorAssistantMessage(
          `err_${Date.now()}`,
          error,
        );
        const errInfo = safeErrMsg.error ?? { message: '未知错误' };
        safeErrMsg.error = {
          ...errInfo,
          message: redactSecrets(
            errInfo.message,
            params.provider.apiKey ? [params.provider.apiKey] : [],
          ),
        };
        conversation.push(safeErrMsg);
        this.emit({ message: safeErrMsg, type: 'message_added' });
        this.emit({
          message: safeErrMsg.error.message,
          status: safeErrMsg.error.status,
          type: 'error',
        });
        await this.options.hooks?.onError?.(errObj);
      }

      this.setStatus(runId, isAbort ? 'aborted' : 'failed');
      this.emit({ trace: { ...trace }, type: 'run_finished' });
      await this.options.hooks?.afterRun?.(trace);
      return {
        ...(this.lastCompactionState
          ? { compactionState: { ...this.lastCompactionState } }
          : {}),
        ...(this.lastContextPressure
          ? { contextPressure: { ...this.lastContextPressure } }
          : {}),
        messages: conversation,
        stopReason,
        trace,
      };
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }
  }

  steer(content: string, attachments?: AiContextAttachment[]): AiQueuedInput {
    return this.enqueueInput('steer', content, attachments);
  }

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private createLlmSummarizer(args: {
    maxTokens: number;
    model: string;
    provider: AiProviderConfig;
  }): (prompt: string, signal?: AbortSignal) => Promise<string> {
    const adapter = this.options.providerRegistry.get(args.provider.protocol);
    return async (prompt: string, signal?: AbortSignal): Promise<string> => {
      const requestMessages = sanitizeMessagesForRequest(
        [
          {
            content: prompt,
            createdAt: Date.now(),
            id: `compact_req_${Date.now()}`,
            role: 'user',
          },
        ],
        '你是精准的上下文压缩助手。请仅输出结构化交接摘要正文，禁止调用任何工具。',
      );
      let summary = '';
      for await (const evt of adapter.streamChat({
        maxTokens: args.maxTokens,
        messages: requestMessages,
        model: args.model,
        provider: args.provider,
        signal,
        thinkingEnabled: false,
      })) {
        if (evt.type === 'text_delta') {
          summary += evt.delta;
        }
      }
      return summary;
    };
  }

  private drainSteerInputs(): AiQueuedInput[] {
    const steers: AiQueuedInput[] = [];
    const remaining: AiQueuedInput[] = [];
    for (const item of this.queuedInputs) {
      if (item.mode === 'steer') {
        steers.push({ ...item });
      } else {
        remaining.push(item);
      }
    }
    if (steers.length > 0) {
      this.queuedInputs = remaining;
      this.emitQueueUpdated();
    }
    return steers;
  }

  private emit(event: HarnessEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private emitQueueUpdated(): void {
    this.emit({
      type: 'queue_updated',
      items: this.getQueuedInputs(),
    });
  }

  private enqueueInput(
    mode: 'followup' | 'steer',
    content: string,
    attachments?: AiContextAttachment[],
  ): AiQueuedInput {
    const item: AiQueuedInput = {
      ...(attachments && attachments.length > 0
        ? { attachments: [...attachments] }
        : {}),
      content,
      createdAt: Date.now(),
      id: `queued_${Date.now()}_${++this.queueSeq}`,
      mode,
    };
    this.queuedInputs.push(item);
    this.emitQueueUpdated();
    return { ...item };
  }

  private async executeSchemaPatchFlow(args: {
    activeSkillsPrompt?: string;
    controller: AbortController;
    conversation: CanonicalMessage[];
    maxTokens: number;
    params: {
      contextAttachments?: AiContextAttachment[];
      input: string;
      mode: AiMode;
      model: string;
      provider: AiProviderConfig;
      thinkingEnabled?: boolean;
    };
    runId: string;
    trace: HarnessRunTrace;
  }): Promise<AiSchemaPatchProposal> {
    const adapter = this.options.providerRegistry.get(
      args.params.provider.protocol,
    );
    const systemPrompt = buildSystemPrompt({
      activeSkillsPrompt: args.activeSkillsPrompt,
      contextAttachments: args.params.contextAttachments,
      dataDictionary: this.options.dataDictionary,
      knowledgeBase: this.options.knowledgeBase,
      mode: 'schema-patch',
      overview: this.options.getOverview(),
      pageSchema: this.options.getPageSchema(),
    });
    const requestMessages = sanitizeMessagesForRequest(
      [
        {
          content: args.params.input,
          createdAt: Date.now(),
          id: `patch_req_${Date.now()}`,
          role: 'user',
        },
      ],
      systemPrompt,
    );

    this.setStatus(args.runId, 'streaming');
    const assistantId = `patch_asst_${Date.now()}`;
    const assistantMsg: CanonicalMessage = {
      content: '',
      createdAt: Date.now(),
      id: assistantId,
      reasoningContent: '',
      role: 'assistant',
    };
    args.conversation.push(assistantMsg);
    this.emit({ message: { ...assistantMsg }, type: 'message_added' });

    for await (const evt of adapter.streamChat({
      jsonMode: false,
      maxTokens: args.maxTokens,
      messages: requestMessages,
      model: args.params.model,
      provider: args.params.provider,
      signal: args.controller.signal,
      thinkingEnabled: args.params.thinkingEnabled,
    })) {
      switch (evt.type) {
        case 'reasoning_delta': {
          assistantMsg.reasoningContent =
            (assistantMsg.reasoningContent ?? '') + evt.delta;
          this.emit({
            messageId: assistantId,
            text: evt.delta,
            type: 'reasoning_delta',
          });
          break;
        }
        case 'text_delta': {
          assistantMsg.content += evt.delta;
          this.emit({
            messageId: assistantId,
            text: evt.delta,
            type: 'text_delta',
          });
          break;
        }
        case 'usage': {
          assistantMsg.usage = evt.usage;
          this.options.traceCollector.addUsage(args.trace, evt.usage);
          break;
        }
        // No default
      }
    }

    let proposal: AiSchemaPatchProposal;
    try {
      proposal = buildSchemaPatchProposal(
        this.options.getPageSchema(),
        assistantMsg.content,
      );
    } catch (firstError) {
      const fixPrompt = buildJsonFixPrompt(
        assistantMsg.content,
        firstError instanceof Error ? firstError.message : String(firstError),
      );
      let fixedText = '';
      for await (const evt of adapter.streamChat({
        maxTokens: args.maxTokens,
        messages: sanitizeMessagesForRequest(
          [
            {
              content: fixPrompt,
              createdAt: Date.now(),
              id: 'fix_1',
              role: 'user',
            },
          ],
          '你是严格的 RFC 6902 JSON Patch 修复器，只返回合法 JSON 数组。',
        ),
        model: args.params.model,
        provider: args.params.provider,
        signal: args.controller.signal,
      })) {
        if (evt.type === 'text_delta') fixedText += evt.delta;
        if (evt.type === 'usage') {
          this.options.traceCollector.addUsage(args.trace, evt.usage);
        }
      }
      proposal = buildSchemaPatchProposal(
        this.options.getPageSchema(),
        fixedText,
      );
    }

    assistantMsg.patch = proposal;
    assistantMsg.content = `已生成页面变更补丁：新增 ${proposal.diffSummary.addedOps}、修改 ${proposal.diffSummary.replacedOps}、删除 ${proposal.diffSummary.removedOps} 项操作，请预览后确认应用。`;
    this.emit({ message: { ...assistantMsg }, type: 'message_updated' });
    this.emit({ proposal, type: 'patch_proposed' });
    return proposal;
  }

  private async executeSingleToolCall(args: {
    assistantId: string;
    assistantMessage: CanonicalMessage;
    controller: AbortController;
    deferHistoryPush?: (label: string) => void;
    getCreatedCheckpointId: () => string | undefined;
    guard: LoopGuard;
    isResume?: boolean;
    mode: AiMode;
    onCheckpointCreated: (id: string) => void;
    onSkillLoaded?: (skillId: string) => void;
    paramsInput: string;
    runId: string;
    seenNovelToolFingerprints: Set<string>;
    tc: CanonicalToolCall;
    toolOutputMaxChars: number;
    trace: HarnessRunTrace;
    turnFinishReason?: string;
  }): Promise<ToolCallExecutionOutcome> {
    const {
      assistantId,
      assistantMessage,
      controller,
      guard,
      mode,
      paramsInput,
      runId,
      seenNovelToolFingerprints,
      tc,
      toolOutputMaxChars,
      trace,
      turnFinishReason,
    } = args;

    const canonicalArgStr = canonicalizeArgs(tc.arguments);
    const toolFingerprint = `${tc.name}::${canonicalArgStr}`;
    const recordEarlyFailureAudit = (params: {
      approval?: AiAuditEntry['approval'];
      argsSummary: string;
      error: string;
      riskLevel?: AiAuditEntry['riskLevel'];
    }): AiAuditEntry => {
      const entry: AiAuditEntry = {
        approval: params.approval ?? 'denied',
        argsSummary: params.argsSummary,
        durationMs: 0,
        error: params.error,
        id: `audit_${Date.now()}_${tc.id}`,
        mode,
        riskLevel: params.riskLevel ?? 'read',
        status: 'failed',
        timestamp: Date.now(),
        toolCallId: tc.id,
        toolName: tc.name,
      };
      this.options.traceCollector.recordAudit(entry);
      trace.toolCallCount += 1;
      return entry;
    };
    const summarizeRawArgStr = (): string => {
      const raw = tc.arguments ?? '';
      const redacted = redactRawSecretFields(raw);
      return redacted.length > 200 ? `${redacted.slice(0, 200)}…` : redacted;
    };

    const earlyToolDef = this.options.toolRegistry.get(tc.name);
    const repeatCheck = guard.checkToolCallRepeat(tc.name, canonicalArgStr);
    if (repeatCheck.action === 'nudge') {
      this.emit({
        message: repeatCheck.message,
        reason: toHarnessNudgeReason(repeatCheck.reason),
        type: 'loop_nudge',
      });
      const auditEntry = recordEarlyFailureAudit({
        argsSummary: summarizeRawArgStr(),
        error: repeatCheck.message,
        riskLevel: earlyToolDef?.riskLevel,
      });
      return {
        auditEntry,
        madeProgress: false,
        mutated: false,
        nudgeMessage: repeatCheck.message,
        toolMsg: {
          content: JSON.stringify({
            hint: repeatCheck.message,
            ok: false,
            repeated: true,
          }),
          createdAt: Date.now(),
          id: `tool_${tc.id}`,
          role: 'tool',
          toolCallId: tc.id,
          toolDurationMs: 0,
          toolError: true,
          toolName: tc.name,
        },
      };
    }
    if (repeatCheck.action === 'pause') {
      const auditEntry = recordEarlyFailureAudit({
        argsSummary: summarizeRawArgStr(),
        error: repeatCheck.message,
        riskLevel: earlyToolDef?.riskLevel,
      });
      return {
        auditEntry,
        madeProgress: false,
        mutated: false,
        pauseDecision: {
          message: repeatCheck.message,
          stopReason: repeatCheck.stopReason,
        },
        toolMsg: {
          content: JSON.stringify({
            error: repeatCheck.message,
            ok: false,
            paused: true,
          }),
          createdAt: Date.now(),
          id: `tool_${tc.id}`,
          role: 'tool',
          toolCallId: tc.id,
          toolDurationMs: 0,
          toolError: true,
          toolName: tc.name,
        },
      };
    }

    const toolDef = earlyToolDef;
    let parsedArgs: Record<string, unknown> = {};
    try {
      parsedArgs = tc.arguments
        ? (JSON.parse(tc.arguments) as Record<string, unknown>)
        : {};
    } catch {
      const rawLen = tc.arguments?.length ?? 0;
      const normalizedFinish = (turnFinishReason ?? '').toLowerCase();
      const likelyTruncated =
        normalizedFinish === 'length' ||
        normalizedFinish === 'max_tokens' ||
        (rawLen >= 1200 && !/[}\]]\s*$/.test(tc.arguments));
      const chunkHint =
        tc.name === 'batch_add_nodes'
          ? '请将节点按区块拆分为多次调用（单次 batch_add_nodes 控制在 6~8 个节点以内，避免一次性写入超大嵌套树）'
          : tc.name === 'batch_upsert_methods'
            ? '请拆分为多次调用（单次 batch_upsert_methods 控制在 4~5 个方法以内）'
            : '请缩小单次参数体积并拆分为多次小批量调用，切勿原样重发超大 JSON';
      const errText = likelyTruncated
        ? `工具 ${tc.name} 参数疑似因单轮输出上限被截断（已输出 ${rawLen} 字符，finishReason=${turnFinishReason || 'unknown'}），JSON 解析失败。${chunkHint}。`
        : `工具 ${tc.name} 参数 JSON 解析失败（长度 ${rawLen} 字符），请检查 JSON 语法并适当缩小单次参数体积后重试。`;
      const errDecision = guard.recordToolError(`json:${tc.name}`);
      const nudgeMessage =
        errDecision.action === 'nudge'
          ? errDecision.message
          : likelyTruncated
            ? `${tc.name} 上一次调用参数被截断。${chunkHint}。`
            : undefined;
      const auditEntry = recordEarlyFailureAudit({
        argsSummary: summarizeRawArgStr(),
        error: errText,
        riskLevel: toolDef?.riskLevel,
      });
      return {
        auditEntry,
        errorSig: `json:${tc.name}`,
        madeProgress: false,
        mutated: false,
        ...(nudgeMessage ? { nudgeMessage } : {}),
        ...(errDecision.action === 'pause'
          ? {
              pauseDecision: {
                message: errDecision.message,
                stopReason: errDecision.stopReason,
              },
            }
          : {}),
        toolMsg: {
          content: JSON.stringify({
            argChars: rawLen,
            error: errText,
            ok: false,
            ...(likelyTruncated
              ? { recoveryHint: chunkHint, truncated: true }
              : {}),
          }),
          createdAt: Date.now(),
          id: `tool_${tc.id}`,
          role: 'tool',
          toolCallId: tc.id,
          toolDurationMs: 0,
          toolError: true,
          toolName: tc.name,
        },
      };
    }

    if (!toolDef || !this.options.toolRegistry.isEnabled(tc.name)) {
      const errText = `工具不存在或已禁用: ${tc.name}`;
      const errDecision = guard.recordToolError(`disabled:${tc.name}`);
      const auditEntry = recordEarlyFailureAudit({
        argsSummary: summarizeRedactedArgs(parsedArgs),
        error: errText,
        riskLevel: toolDef?.riskLevel,
      });
      return {
        auditEntry,
        errorSig: `disabled:${tc.name}`,
        madeProgress: false,
        mutated: false,
        ...(errDecision.action === 'nudge'
          ? { nudgeMessage: errDecision.message }
          : {}),
        ...(errDecision.action === 'pause'
          ? {
              pauseDecision: {
                message: errDecision.message,
                stopReason: errDecision.stopReason,
              },
            }
          : {}),
        toolMsg: {
          content: JSON.stringify({ error: errText, ok: false }),
          createdAt: Date.now(),
          id: `tool_${tc.id}`,
          role: 'tool',
          toolCallId: tc.id,
          toolDurationMs: 0,
          toolError: true,
          toolName: tc.name,
        },
      };
    }

    const validationError = this.options.toolRegistry.validateArgs(
      toolDef,
      parsedArgs,
    );
    if (validationError) {
      const errDecision = guard.recordToolError(
        `validate:${tc.name}:${validationError.slice(0, 40)}`,
      );
      const auditEntry = recordEarlyFailureAudit({
        argsSummary: summarizeRedactedArgs(parsedArgs),
        error: validationError,
        riskLevel: toolDef.riskLevel,
      });
      return {
        auditEntry,
        errorSig: `validate:${tc.name}`,
        madeProgress: false,
        mutated: false,
        ...(errDecision.action === 'nudge'
          ? { nudgeMessage: errDecision.message }
          : {}),
        ...(errDecision.action === 'pause'
          ? {
              pauseDecision: {
                message: errDecision.message,
                stopReason: errDecision.stopReason,
              },
            }
          : {}),
        toolMsg: {
          content: JSON.stringify({ error: validationError, ok: false }),
          createdAt: Date.now(),
          id: `tool_${tc.id}`,
          role: 'tool',
          toolCallId: tc.id,
          toolDurationMs: 0,
          toolError: true,
          toolName: tc.name,
        },
      };
    }

    let capturedUserDecision: undefined | UserDecisionRecord;

    const requestUserInputFn = this.options.requestUserInput;
    const execCtx: AiToolExecutionContext = {
      ...(args.deferHistoryPush
        ? { deferHistoryPush: args.deferHistoryPush }
        : {}),
      getOverview: this.options.getOverview,
      getPageSchema: this.options.getPageSchema,
      getPlan: () => [...this.planSteps],
      getSelectedNode: this.options.getSelectedNode,
      isResume: Boolean(args.isResume),
      knowledgeBase: this.options.knowledgeBase,
      mode,
      onSkillLoaded: args.onSkillLoaded,
      onUpdatePlan: (steps) => {
        this.planSteps = steps;
        this.emit({ steps: [...steps], type: 'plan_updated' });
      },
      requestUserInput: requestUserInputFn
        ? async (req) => {
            const boundReq: UserDecisionRequest = {
              ...req,
              toolCallId: tc.id,
            };
            this.setStatus(runId, 'awaiting_input');
            this.emit({ request: boundReq, type: 'user_input_required' });
            const waitStart = Date.now();
            try {
              const response = await requestUserInputFn(
                boundReq,
                controller.signal,
              );
              this.emit({
                requestId: boundReq.id,
                response,
                type: 'user_input_resolved',
              });
              capturedUserDecision = { request: boundReq, response };
              return response;
            } finally {
              guard.addPausedDuration(Date.now() - waitStart);
            }
          }
        : undefined,
      signal: controller.signal,
      skillRegistry: this.options.skillRegistry,
    };

    const decision = this.options.permissions.evaluate(
      mode,
      toolDef.name,
      toolDef.riskLevel,
    );
    let approvalTag: AiAuditEntry['approval'] = 'allowed-policy';
    let approvalWaitMs = 0;

    if (decision === 'deny') {
      const denyEntry: AiAuditEntry = {
        approval: 'denied',
        argsSummary: summarizeRedactedArgs(parsedArgs),
        durationMs: 0,
        error: `当前模式 (${mode}) 或权限规则禁止执行 ${toolDef.name}`,
        id: `audit_${Date.now()}_${tc.id}`,
        mode,
        riskLevel: toolDef.riskLevel,
        status: 'denied',
        timestamp: Date.now(),
        toolCallId: tc.id,
        toolName: toolDef.name,
      };
      this.options.traceCollector.recordAudit(denyEntry);
      return {
        auditEntry: denyEntry,
        madeProgress: false,
        mutated: false,
        toolMsg: {
          content: JSON.stringify({
            error: denyEntry.error,
            ok: false,
            rejected: true,
          }),
          createdAt: Date.now(),
          id: `tool_${tc.id}`,
          role: 'tool',
          toolCallId: tc.id,
          toolDurationMs: 0,
          toolError: true,
          toolName: tc.name,
        },
      };
    }

    if (decision === 'ask') {
      this.setStatus(runId, 'awaiting_approval');
      const impact = toolDef.summarizeImpact?.(parsedArgs, execCtx) ?? {
        details: [summarizeRedactedArgs(parsedArgs)],
        headline: `执行 ${toolDef.name}`,
        riskLevel: toolDef.riskLevel,
      };
      const req: ApprovalRequest = {
        args: parsedArgs,
        id: `appr_${Date.now()}_${tc.id}`,
        impact,
        toolCallId: tc.id,
        toolName: toolDef.name,
      };
      this.emit({ request: req, type: 'approval_required' });
      const waitStart = Date.now();
      const rawAnswer = await this.options.requestApproval(
        req,
        controller.signal,
      );
      approvalWaitMs = Date.now() - waitStart;
      guard.addPausedDuration(approvalWaitMs);
      const answer: ApprovalResponse =
        typeof rawAnswer === 'string' ? rawAnswer : rawAnswer.decision;
      const approvalNote =
        typeof rawAnswer === 'string' ? undefined : rawAnswer.note?.trim();
      this.emit({
        decision: answer,
        requestId: req.id,
        type: 'approval_resolved',
      });

      if (answer === 'deny') {
        const denyEntry: AiAuditEntry = {
          approval: 'denied',
          approvalWaitMs,
          argsSummary: summarizeRedactedArgs(parsedArgs),
          durationMs: 0,
          error: approvalNote
            ? `用户已拒绝本次操作：${approvalNote}`
            : '用户已拒绝本次操作',
          id: `audit_${Date.now()}_${tc.id}`,
          mode,
          riskLevel: toolDef.riskLevel,
          status: 'denied',
          timestamp: Date.now(),
          toolCallId: tc.id,
          toolName: toolDef.name,
        };
        this.options.traceCollector.recordAudit(denyEntry);
        return {
          auditEntry: denyEntry,
          madeProgress: Boolean(approvalNote),
          mutated: false,
          toolMsg: {
            content: JSON.stringify({
              error: approvalNote
                ? `用户已拒绝执行该操作，并补充说明：${approvalNote}。请按用户说明改道处理，不要重复被拒操作。`
                : '用户已拒绝执行该操作，请停止重试并说明已取消',
              ...(approvalNote ? { note: approvalNote } : {}),
              ok: false,
              rejected: true,
            }),
            createdAt: Date.now(),
            id: `tool_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            toolDurationMs: 0,
            toolError: true,
            toolName: tc.name,
          },
        };
      }
      if (answer === 'allow-risk-session') {
        this.options.permissions.allowRiskForSession(toolDef.riskLevel);
        approvalTag = 'allowed-session';
      } else if (answer === 'allow-session') {
        this.options.permissions.allowForSession(toolDef.name);
        approvalTag = 'allowed-session';
      } else {
        approvalTag = 'allowed-user';
      }
    }

    // 首次写操作前创建事务检查点
    if (toolDef.riskLevel !== 'read' && !args.getCreatedCheckpointId()) {
      const ckpt = this.options.checkpoints.create(
        this.options.getPageSchema(),
        paramsInput.slice(0, 28) || 'AI 修改前',
        assistantId,
        `执行 ${toolDef.name} 前快照`,
      );
      args.onCheckpointCreated(ckpt.id);
      assistantMessage.checkpointId = ckpt.id;
      this.emit({
        message: { ...assistantMessage },
        type: 'message_updated',
      });
      this.emit({ checkpoint: ckpt, type: 'checkpoint_created' });
      await this.options.hooks?.onCheckpoint?.(ckpt);
    }

    this.setStatus(runId, 'executing_tools');
    trace.toolCallCount += 1;
    await this.options.hooks?.beforeToolCall?.({
      args: parsedArgs,
      toolName: toolDef.name,
    });
    this.emit({
      args: parsedArgs,
      toolCallId: tc.id,
      toolName: toolDef.name,
      type: 'tool_started',
    });

    let status: AiAuditEntry['status'] = 'succeeded';
    let serializedResult = '';
    let toolError = false;
    let errMsg: string | undefined;
    let mutated = false;
    let guardDecision: ReturnType<LoopGuard['recordToolError']> | undefined;

    const execStartedAt = nowMs();
    try {
      const result =
        toolDef.name === 'ask_user'
          ? await Promise.resolve(toolDef.execute(parsedArgs, execCtx))
          : await runWithTimeout(
              (childSignal) =>
                Promise.resolve(
                  toolDef.execute(parsedArgs, {
                    ...execCtx,
                    signal: childSignal,
                  }),
                ),
              this.toolTimeoutMs,
              controller.signal,
            );
      if (result.mutated) mutated = true;
      if (result.ok) {
        guard.recordToolSuccess();
        if (toolDef.name === 'ask_user') {
          guard.resetRepeatCounts();
        }
      } else {
        toolError = true;
        status = result.rejected ? 'denied' : 'failed';
        errMsg = result.error;
        if (!result.rejected) {
          guardDecision = guard.recordToolError(
            `exec:${toolDef.name}:${(errMsg ?? '').slice(0, 40)}`,
          );
        }
      }
      // 剥离内部回执副本，避免重复占用上下文 Token
      const payloadForModel =
        result.data &&
        typeof result.data === 'object' &&
        'decisionRecord' in (result.data as Record<string, unknown>)
          ? {
              ...result,
              data: Object.fromEntries(
                Object.entries(result.data as Record<string, unknown>).filter(
                  ([k]) => k !== 'decisionRecord',
                ),
              ),
            }
          : result;
      serializedResult = JSON.stringify(payloadForModel);
    } catch (error) {
      toolError = true;
      const rawErr = error instanceof Error ? error.message : String(error);
      if (rawErr.startsWith('TOOL_TIMEOUT')) {
        status = 'timeout';
      } else if (rawErr === 'TOOL_ABORTED') {
        status = 'aborted';
      } else {
        status = 'failed';
      }
      errMsg = redactSecrets(rawErr);
      guardDecision = guard.recordToolError(`throw:${toolDef.name}:${status}`);
      serializedResult = JSON.stringify({ error: errMsg, ok: false });
    }

    const truncated = truncateToolOutput(serializedResult, toolOutputMaxChars, {
      jsonAware: true,
    });
    if (truncated.truncated) {
      this.spillStore.save(toolDef.name, serializedResult);
    }
    const durationMs = Math.max(
      0,
      Math.round((nowMs() - execStartedAt) * 10) / 10,
    );

    const auditEntry: AiAuditEntry = {
      approval: approvalTag,
      ...(approvalWaitMs > 0 ? { approvalWaitMs } : {}),
      argsSummary: summarizeRedactedArgs(parsedArgs),
      durationMs,
      error: errMsg,
      id: `audit_${Date.now()}_${tc.id}`,
      mode,
      riskLevel: toolDef.riskLevel,
      status,
      timestamp: Date.now(),
      toolCallId: tc.id,
      toolName: toolDef.name,
    };
    this.options.traceCollector.recordAudit(auditEntry);
    await this.options.hooks?.afterToolCall?.(auditEntry);

    if (guardDecision?.action === 'nudge') {
      this.emit({
        message: guardDecision.message,
        reason: toHarnessNudgeReason(guardDecision.reason),
        type: 'loop_nudge',
      });
    }

    // 进展判定：写变更 / 计划或交互工具始终算进展；纯只读工具仅当本回合首次出现的新指纹才算新信息推进
    let madeProgress = false;
    if (!toolError) {
      if (
        mutated ||
        toolDef.riskLevel !== 'read' ||
        toolDef.name === 'update_plan' ||
        toolDef.name === 'ask_user' ||
        toolDef.name === 'load_skill' ||
        toolDef.name === 'read_skill_resource'
      ) {
        madeProgress = true;
      } else if (!seenNovelToolFingerprints.has(toolFingerprint)) {
        seenNovelToolFingerprints.add(toolFingerprint);
        madeProgress = true;
      }
    }

    return {
      auditEntry,
      madeProgress,
      mutated,
      ...(guardDecision?.action === 'nudge'
        ? { nudgeMessage: guardDecision.message }
        : {}),
      ...(guardDecision?.action === 'pause'
        ? {
            pauseDecision: {
              message: guardDecision.message,
              stopReason: guardDecision.stopReason,
            },
          }
        : {}),
      toolMsg: {
        content: truncated.text,
        createdAt: Date.now(),
        id: `tool_${tc.id}`,
        role: 'tool',
        toolCallId: tc.id,
        toolDurationMs: durationMs,
        toolError,
        toolName: tc.name,
        ...(capturedUserDecision ? { userDecision: capturedUserDecision } : {}),
      },
    };
  }

  private async executeWrapUpTurn(args: {
    activeSkillsPrompt?: string;
    adapter: ProviderAdapter;
    controller: AbortController;
    conversation: CanonicalMessage[];
    maxTokens: number;
    params: {
      contextAttachments?: AiContextAttachment[];
      mode: AiMode;
      model: string;
      provider: AiProviderConfig;
      thinkingEnabled?: boolean;
    };
    pauseMessage: string;
    runId: string;
    skillCatalog?: string;
    stopReason: Extract<
      AgentStopReason,
      'budget_exhausted' | 'loop_detected' | 'stalled'
    >;
    trace: HarnessRunTrace;
  }): Promise<string> {
    const {
      adapter,
      controller,
      conversation,
      params,
      pauseMessage,
      runId,
      stopReason,
      trace,
    } = args;

    this.setStatus(runId, 'wrapping_up');
    const wrapUpId = `wrapup_${Date.now()}`;
    const wrapUpMsg: CanonicalMessage = {
      content: '',
      createdAt: Date.now(),
      id: wrapUpId,
      role: 'assistant',
    };
    conversation.push(wrapUpMsg);
    this.emit({ message: { ...wrapUpMsg }, type: 'message_added' });

    const directive = [
      `本段运行已因「${stopReason}」暂停：${pauseMessage}`,
      '当前禁止调用任何工具。请基于已有工具输出和任务计划，简洁输出：',
      '1. 已完成的具体改动；',
      '2. 尚未完成或受阻的步骤；',
      '3. 点击「继续执行」后建议的下一步动作。',
    ].join('\n');

    try {
      const systemPrompt = buildSystemPrompt({
        activeSkillsPrompt: args.activeSkillsPrompt,
        contextAttachments: params.contextAttachments,
        dataDictionary: this.options.dataDictionary,
        knowledgeBase: this.options.knowledgeBase,
        mode: params.mode,
        omitVolatileBlocks: true,
        overview: this.options.getOverview(),
        skillCatalog: args.skillCatalog,
      });
      const ephemeralContext = buildEphemeralTurnContext({
        currentPlan: this.planSteps,
        overview: this.options.getOverview(),
        transientDirective: directive,
      });
      const requestMessages = appendEphemeralContext(
        sanitizeMessagesForRequest(conversation.slice(0, -1), systemPrompt),
        ephemeralContext,
      );

      for await (const evt of adapter.streamChat({
        maxTokens: args.maxTokens,
        messages: requestMessages,
        model: params.model,
        provider: params.provider,
        signal: controller.signal,
        thinkingEnabled: false,
      })) {
        if (evt.type === 'text_delta') {
          wrapUpMsg.content += evt.delta;
          this.emit({
            messageId: wrapUpId,
            text: evt.delta,
            type: 'text_delta',
          });
        } else if (evt.type === 'usage') {
          wrapUpMsg.usage = evt.usage;
          this.options.traceCollector.addUsage(trace, evt.usage);
        }
      }
    } catch {
      // 收束请求失败时优雅降级为确定性状态说明
    }

    if (!wrapUpMsg.content.trim()) {
      wrapUpMsg.content = `${pauseMessage}（已完成 ${trace.toolCallCount} 次工具操作，当前画布结果已保留，点击「继续执行」可接着完成剩余步骤。）`;
    }
    this.emit({ message: { ...wrapUpMsg }, type: 'message_updated' });
    return pauseMessage;
  }

  private setStatus(runId: string, next: HarnessStatus): void {
    this.status = next;
    this.emit({ runId, status: next, type: 'status_changed' });
  }

  private updateContextPressure(args: {
    anchor?: TokenUsageAnchor;
    cachedTokens?: number;
    compactions: number;
    includeReasoning?: boolean;
    messages: CanonicalMessage[];
    realPromptTokens?: number;
    systemPrompt?: string;
    tokenBudget: TokenBudgetConfig;
    toolSchemaChars?: number;
  }): void {
    const estimatedTokens = estimateAnchoredPromptTokens({
      anchor: args.anchor,
      includeReasoning: args.includeReasoning,
      messages: args.messages,
      systemPrompt: args.systemPrompt,
      toolSchemasJsonLength: args.toolSchemaChars,
    });
    const cachedRatio =
      args.realPromptTokens && args.realPromptTokens > 0 && args.cachedTokens
        ? Math.min(1, args.cachedTokens / args.realPromptTokens)
        : undefined;

    const pressure = computeContextPressure({
      budget: args.tokenBudget,
      cachedRatio,
      compactions: args.compactions,
      estimatedTokens,
      realPromptTokens: args.realPromptTokens,
    });
    this.lastContextPressure = pressure;
    this.emit({ pressure: { ...pressure }, type: 'context_pressure' });
  }
}
