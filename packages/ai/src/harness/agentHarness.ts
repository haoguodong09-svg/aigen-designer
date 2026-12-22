import type {
  AgentLoopBudget,
  AgentStopReason,
  AiAuditEntry,
  AiContextAttachment,
  AiContextRef,
  AiMode,
  AiProviderConfig,
  AiSchemaPatchProposal,
  CanonicalMessage,
  CanonicalToolCall,
  HarnessPlanStep,
  HarnessRunTrace,
  PageSchema,
  SkillActivation,
  UserDecisionRecord,
  UserDecisionRequest,
  UserDecisionResponse,
} from '@aigen-designer/types';

import type { ComponentKnowledgeBase } from '../context/componentKnowledge';
import type { ProviderAdapterRegistry } from '../providers/registry';
import type { ProviderAdapter } from '../providers/types';
import type { SkillRegistry } from '../skills/skillRegistry';
import type {
  AiToolExecutionContext,
  ToolRegistry,
} from '../tools/toolRegistry';
import type { CheckpointManager } from './checkpointManager';
import type { PermissionEngine } from './permissionEngine';
import type { TraceCollector } from './traceCollector';
import type {
  ApprovalOutcome,
  ApprovalRequest,
  ApprovalResponse,
  HarnessEvent,
  HarnessHooks,
  HarnessStatus,
} from './types';

import { compactConversationMessages } from '../context/compactor';
import {
  ensureSafeErrorAssistantMessage,
  sanitizeMessagesForRequest,
} from '../context/messageSanitizer';
import { truncateToolOutput } from '../context/outputTruncator';
import {
  buildJsonFixPrompt,
  buildSystemPrompt,
} from '../context/promptBuilder';
import {
  resolveTokenBudget,
  shouldCompactContext,
} from '../context/tokenBudget';
import { buildSchemaPatchProposal } from '../patch/schemaPatchEngine';
import {
  resolveHarnessTokenBudget,
  resolveModelLimits,
} from '../providers/modelLimits';
import { redactSecrets, summarizeRedactedArgs } from '../security/redactor';
import { LoopGuard, reconcilePlanSteps, resolveLoopBudget } from './loopGuard';
import { verifyWorkspaceSchema } from './workspaceVerifier';

export interface AgentHarnessOptions {
  /** 标准多维运行预算 */
  budget?: AgentLoopBudget;
  checkpoints: CheckpointManager;
  dataDictionary?: import('@aigen-designer/types').AiAssistantOptions['dataDictionary'];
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

function runWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`TOOL_TIMEOUT: 超过 ${timeoutMs}ms`));
    }, timeoutMs);

    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('TOOL_ABORTED'));
    };

    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });

    promise.then(
      (val) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (error) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

function computeWorkspaceDigest(
  overview: import('@aigen-designer/types').PageContextOverview,
  planSteps: HarnessPlanStep[],
): string {
  const planSig = planSteps.map((s) => `${s.id}:${s.status}`).join(',');
  return `${overview.nodeCount}|${overview.varNames.length}|${overview.methodNames.length}|${overview.reactiveRuleCount}|${overview.cssLength}|${planSig}`;
}

interface ToolCallExecutionOutcome {
  auditEntry?: AiAuditEntry;
  errorSig?: string;
  madeProgress: boolean;
  mutated: boolean;
  nudgeMessage?: string;
  pauseDecision?: {
    message: string;
    stopReason: Extract<
      AgentStopReason,
      'budget_exhausted' | 'loop_detected' | 'stalled'
    >;
  };
  toolMsg: CanonicalMessage;
}

/**
 * 标准 Agent Harness 核心运行时（框架无关）：
 * Budget/Guard -> Plan -> Parallel Read / Gated Write -> Observe -> Checkpoint -> Verify -> Repair -> Wrap-Up
 */
export class AgentHarness {
  private abortController: AbortController | null = null;
  private readonly budget: Required<AgentLoopBudget>;
  private readonly listeners = new Set<EventListener>();
  private readonly maxRepairRounds: number;
  private planSteps: HarnessPlanStep[] = [];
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

  getPlan(): HarnessPlanStep[] {
    return [...this.planSteps];
  }

  getStatus(): HarnessStatus {
    return this.status;
  }

  /**
   * 运行一次完整 Harness 回合（支持 isResume 保留既有 planSteps 断点续跑）
   */
  async runTurn(params: {
    contextAttachments?: AiContextAttachment[];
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
  }): Promise<{
    messages: CanonicalMessage[];
    patch?: AiSchemaPatchProposal;
    stopReason?: AgentStopReason;
    trace: HarnessRunTrace;
  }> {
    this.abort();
    const controller = new AbortController();
    this.abortController = controller;

    if (!params.isResume && params.messages.length === 0) {
      this.planSteps = [];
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

    const conversation: CanonicalMessage[] = [...params.messages];
    const contextRefs: AiContextRef[] | undefined =
      params.contextAttachments && params.contextAttachments.length > 0
        ? params.contextAttachments.map(({ content: _c, ...meta }) => meta)
        : undefined;
    const nonSkillAttachments = params.contextAttachments?.filter(
      (a) => a.kind !== 'skill',
    );
    const activeSkills = new Map<string, SkillActivation>();
    const seedActiveSkills =
      params.initialActiveSkills ?? this.options.initialActiveSkills ?? [];
    for (const act of seedActiveSkills) {
      if (!act?.skillId) continue;
      activeSkills.set(act.skillId, { ...act });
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
    let pinnedChanged = false;
    for (const rawId of rawPinnedIds) {
      const skillId = rawId?.trim();
      if (!skillId) continue;
      if (
        this.options.skillRegistry &&
        !this.options.skillRegistry.isEnabled(skillId)
      ) {
        continue;
      }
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
      this.options.skillRegistry?.formatCatalogForPrompt() || undefined;
    const getActiveSkillsPrompt = () =>
      this.options.skillRegistry?.buildActiveSkillsSection(
        Array.from(activeSkills.values()),
      ) || undefined;
    const userMessage: CanonicalMessage = {
      content: params.input,
      ...(contextRefs ? { contextRefs } : {}),
      createdAt: Date.now(),
      id: `user_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
    };
    conversation.push(userMessage);
    this.emit({ message: userMessage, type: 'message_added' });

    const tokenBudget = resolveTokenBudget(
      modelLimits.contextWindow,
      modelLimits.maxOutputTokens,
    );
    let mutatedInRun = false;
    let repairAttempts = 0;
    let lastPromptTokens = 0;
    let verificationFeedback: string[] | undefined;
    let transientDirective: string | undefined;
    let createdCheckpointId: string | undefined;
    let proposedPatch: AiSchemaPatchProposal | undefined;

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
          maxTokens: modelLimits.maxOutputTokens,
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
      const tools = this.options.toolRegistry.toProviderTools(params.mode);
      let pauseReason: null | {
        message: string;
        stopReason: Extract<
          AgentStopReason,
          'budget_exhausted' | 'loop_detected' | 'stalled'
        >;
      } = null;

      while (true) {
        if (controller.signal.aborted) {
          throw new DOMException('已中止', 'AbortError');
        }

        // 1. 多维预算与软上限预警检查
        // 多轮 Tool Calling 每轮会重发前缀缓存（cachedTokens），熔断预算按真实未缓存新增消耗计
        const effectiveTokens = Math.max(
          0,
          trace.usage.totalTokens - (trace.usage.cachedTokens ?? 0),
        );
        const preCheck = guard.checkPreTurnBudget({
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
          transientDirective = preCheck.message;
          this.emit({
            message: preCheck.message,
            reason: preCheck.reason,
            type: 'loop_nudge',
          });
        }

        trace.turnCount += 1;
        this.options.traceCollector.recordTrace(trace);

        // 2. 上下文预算检查与自动压缩（结合估算值与上游真实 promptTokens 双口径触发）
        const usableTokens =
          tokenBudget.contextWindow - tokenBudget.reserveOutputTokens;
        const hitRealPromptThreshold =
          lastPromptTokens >=
          usableTokens * tokenBudget.compactionThresholdRatio;
        if (
          hitRealPromptThreshold ||
          shouldCompactContext(conversation, tokenBudget)
        ) {
          const registry = this.options.skillRegistry;
          const activeSkillIds = registry
            ? Array.from(activeSkills.keys()).filter((id) =>
                registry.isEnabled(id),
              )
            : Array.from(activeSkills.keys());
          const compacted = compactConversationMessages(conversation, {
            activeSkillIds,
            keepRecentToolGroups: hitRealPromptThreshold ? 4 : 6,
            keepRecentTurns: 3,
          });
          if (compacted.compacted) {
            conversation.length = 0;
            conversation.push(...compacted.messages);
            lastPromptTokens = 0;
            trace.compactions += 1;
            this.emit({
              droppedCount: compacted.droppedCount,
              savedTokens: compacted.savedTokens,
              type: 'compaction_triggered',
            });
          }
        }

        const systemPrompt = buildSystemPrompt({
          activeSkillsPrompt: getActiveSkillsPrompt(),
          contextAttachments: nonSkillAttachments,
          currentPlan: this.planSteps,
          dataDictionary: this.options.dataDictionary,
          knowledgeBase: this.options.knowledgeBase,
          mode: params.mode,
          overview: this.options.getOverview(),
          skillCatalog: getSkillCatalog(),
          transientDirective,
          verificationFeedback,
        });
        // 本轮消费后重置瞬时调度指令
        transientDirective = undefined;

        const requestMessages = sanitizeMessagesForRequest(
          conversation,
          systemPrompt,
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
        conversation.push(assistantMessage);
        this.emit({ message: { ...assistantMessage }, type: 'message_added' });

        const toolCalls: CanonicalToolCall[] = [];
        let turnUsage;

        for await (const evt of adapter.streamChat({
          maxTokens: modelLimits.maxOutputTokens,
          messages: requestMessages,
          model: params.model,
          provider: params.provider,
          signal: controller.signal,
          thinkingEnabled: params.thinkingEnabled,
          tools,
        })) {
          switch (evt.type) {
            case 'reasoning_delta': {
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
              assistantMessage.content += evt.delta;
              this.emit({
                messageId: assistantId,
                text: evt.delta,
                type: 'text_delta',
              });

              break;
            }
            case 'tool_call': {
              toolCalls.push(evt.toolCall);

              break;
            }
            case 'usage': {
              turnUsage = evt.usage;
              if (evt.usage.promptTokens > 0) {
                lastPromptTokens = evt.usage.promptTokens;
              }
              assistantMessage.usage = evt.usage;
              this.options.traceCollector.addUsage(trace, evt.usage);

              break;
            }
            // No default
          }
        }

        if (!assistantMessage.reasoningContent) {
          delete assistantMessage.reasoningContent;
        } else if (!params.thinkingEnabled) {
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

        // 3. 无工具调用：写后自检或自然结束
        if (toolCalls.length === 0) {
          if (mutatedInRun && repairAttempts < this.maxRepairRounds) {
            this.setStatus(runId, 'verifying');
            const warnings = verifyWorkspaceSchema(
              this.options.getPageSchema(),
              this.options.getComponentConfig,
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

        // 4. 分离「纯只读且免审批」调用（可并行）与「写入/删除/审批」调用（顺序执行）
        const digestBefore = computeWorkspaceDigest(
          this.options.getOverview(),
          this.planSteps,
        );
        let turnMadeProgress = false;
        const resultsByCallId = new Map<string, ToolCallExecutionOutcome>();

        const parallelReads: CanonicalToolCall[] = [];
        const serialCalls: CanonicalToolCall[] = [];

        for (const tc of toolCalls) {
          const toolDef = this.options.toolRegistry.get(tc.name);
          const isReadAllowed =
            toolDef &&
            this.options.toolRegistry.isEnabled(tc.name) &&
            toolDef.name !== 'ask_user' &&
            toolDef.riskLevel === 'read' &&
            this.options.permissions.evaluate(
              params.mode,
              toolDef.name,
              toolDef.riskLevel,
            ) === 'allow';
          if (isReadAllowed) {
            parallelReads.push(tc);
          } else {
            serialCalls.push(tc);
          }
        }

        // 并行执行只读工具
        if (parallelReads.length > 0) {
          const readOutcomes = await Promise.all(
            parallelReads.map((tc) =>
              this.executeSingleToolCall({
                assistantId,
                assistantMessage,
                controller,
                getCreatedCheckpointId: () => createdCheckpointId,
                guard,
                mode: params.mode,
                onCheckpointCreated: (id) => {
                  createdCheckpointId = id;
                },
                onSkillLoaded: handleSkillLoaded,
                paramsInput: params.input,
                runId,
                tc,
                trace,
              }),
            ),
          );
          for (const [i, parallelRead] of parallelReads.entries()) {
            resultsByCallId.set(parallelRead.id, readOutcomes[i]);
          }
        }

        // 顺序执行写/删/需审批工具
        for (const tc of serialCalls) {
          if (controller.signal.aborted) {
            throw new DOMException('已中止', 'AbortError');
          }
          const outcome = await this.executeSingleToolCall({
            assistantId,
            assistantMessage,
            controller,
            getCreatedCheckpointId: () => createdCheckpointId,
            guard,
            mode: params.mode,
            onCheckpointCreated: (id) => {
              createdCheckpointId = id;
            },
            onSkillLoaded: handleSkillLoaded,
            paramsInput: params.input,
            runId,
            tc,
            trace,
          });
          resultsByCallId.set(tc.id, outcome);
          if (outcome.pauseDecision) {
            pauseReason = outcome.pauseDecision;
          }
        }

        // 严格按原始 toolCalls 顺序写入 role='tool' 消息，保障协议配对
        for (const tc of toolCalls) {
          const outcome = resultsByCallId.get(tc.id);
          if (!outcome) continue;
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
            transientDirective = outcome.nudgeMessage;
          }
          if (!pauseReason && outcome.pauseDecision) {
            pauseReason = outcome.pauseDecision;
          }
        }

        if (pauseReason) {
          break;
        }

        // 5. 评估本轮是否取得实质进展（避免无意义的重复/空转）
        const digestAfter = computeWorkspaceDigest(
          this.options.getOverview(),
          this.planSteps,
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

      // 6. 暂停态：结算计划 + 执行无工具优雅收束轮次
      if (pauseReason) {
        finalizePlan(pauseReason.stopReason);
        const summary = await this.executeWrapUpTurn({
          activeSkillsPrompt: getActiveSkillsPrompt(),
          adapter,
          controller,
          conversation,
          maxTokens: modelLimits.maxOutputTokens,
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
      return { messages: conversation, stopReason: 'end_turn', trace };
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
      return { messages: conversation, stopReason, trace };
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }
  }

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: HarnessEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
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
    getCreatedCheckpointId: () => string | undefined;
    guard: LoopGuard;
    mode: AiMode;
    onCheckpointCreated: (id: string) => void;
    onSkillLoaded?: (skillId: string) => void;
    paramsInput: string;
    runId: string;
    tc: CanonicalToolCall;
    trace: HarnessRunTrace;
  }): Promise<ToolCallExecutionOutcome> {
    const {
      assistantId,
      assistantMessage,
      controller,
      guard,
      mode,
      paramsInput,
      runId,
      tc,
      trace,
    } = args;

    const repeatCheck = guard.checkToolCallRepeat(
      tc.name,
      canonicalizeArgs(tc.arguments),
    );
    if (repeatCheck.action === 'nudge') {
      this.emit({
        message: repeatCheck.message,
        reason: repeatCheck.reason,
        type: 'loop_nudge',
      });
      return {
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
      return {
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

    const toolDef = this.options.toolRegistry.get(tc.name);
    let parsedArgs: Record<string, unknown> = {};
    try {
      parsedArgs = tc.arguments
        ? (JSON.parse(tc.arguments) as Record<string, unknown>)
        : {};
    } catch {
      const errText = `工具 ${tc.name} 参数 JSON 解析失败`;
      const errDecision = guard.recordToolError(`json:${tc.name}`);
      return {
        errorSig: `json:${tc.name}`,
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

    if (!toolDef || !this.options.toolRegistry.isEnabled(tc.name)) {
      const errText = `工具不存在或已禁用: ${tc.name}`;
      const errDecision = guard.recordToolError(`disabled:${tc.name}`);
      return {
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
      return {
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
      getOverview: this.options.getOverview,
      getPageSchema: this.options.getPageSchema,
      getSelectedNode: this.options.getSelectedNode,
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

    const execStartedAt = Date.now();
    try {
      const result =
        toolDef.name === 'ask_user'
          ? await Promise.resolve(toolDef.execute(parsedArgs, execCtx))
          : await runWithTimeout(
              Promise.resolve(toolDef.execute(parsedArgs, execCtx)),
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

    const truncated = truncateToolOutput(serializedResult);
    // 仅统计工具真实执行耗时，排除人工审批/提问等待时间（避免出现 15s~66s 失真指标）
    const durationMs = Math.max(0, Date.now() - execStartedAt);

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
        reason: guardDecision.reason,
        type: 'loop_nudge',
      });
    }

    return {
      auditEntry,
      madeProgress: !toolError,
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
        currentPlan: this.planSteps,
        dataDictionary: this.options.dataDictionary,
        knowledgeBase: this.options.knowledgeBase,
        mode: params.mode,
        overview: this.options.getOverview(),
        skillCatalog: args.skillCatalog,
        transientDirective: directive,
      });
      const requestMessages = sanitizeMessagesForRequest(
        conversation.slice(0, -1),
        systemPrompt,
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
}
