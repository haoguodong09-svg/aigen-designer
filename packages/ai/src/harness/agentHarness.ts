import type {
  AiAuditEntry,
  AiMode,
  AiProviderConfig,
  AiSchemaPatchProposal,
  CanonicalMessage,
  CanonicalToolCall,
  HarnessPlanStep,
  HarnessRunTrace,
  PageSchema,
} from '@aigen-designer/types';

import type { ComponentKnowledgeBase } from '../context/componentKnowledge';
import type { ProviderAdapterRegistry } from '../providers/registry';
import type {
  AiToolExecutionContext,
  ToolRegistry,
} from '../tools/toolRegistry';
import type { CheckpointManager } from './checkpointManager';
import type { PermissionEngine } from './permissionEngine';
import type { TraceCollector } from './traceCollector';
import type {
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
import { redactSecrets, summarizeRedactedArgs } from '../security/redactor';
import { verifyWorkspaceSchema } from './workspaceVerifier';

export interface AgentHarnessOptions {
  checkpoints: CheckpointManager;
  dataDictionary?: import('@aigen-designer/types').AiAssistantOptions['dataDictionary'];
  getComponentConfig: (
    type: string,
  ) => import('@aigen-designer/types').ComponentConfigModel | undefined;
  getOverview: () => import('@aigen-designer/types').PageContextOverview;
  getPageSchema: () => PageSchema;
  getSelectedNode: () => import('@aigen-designer/types').ComponentSchema | null;
  hooks?: HarnessHooks;
  knowledgeBase: ComponentKnowledgeBase;
  maxConsecutiveErrors?: number;
  maxRepairRounds?: number;
  maxToolRounds?: number;
  permissions: PermissionEngine;
  providerRegistry: ProviderAdapterRegistry;
  requestApproval: (
    request: ApprovalRequest,
    signal: AbortSignal,
  ) => Promise<ApprovalResponse>;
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

/**
 * 标准 Agent Harness 核心运行时（框架无关）：
 * Plan -> Stream -> Permission Gate -> Execute -> Observe -> Checkpoint -> Verify -> Repair
 */
export class AgentHarness {
  private abortController: AbortController | null = null;
  private readonly listeners = new Set<EventListener>();
  private readonly maxConsecutiveErrors: number;
  private readonly maxRepairRounds: number;
  private readonly maxToolRounds: number;
  private planSteps: HarnessPlanStep[] = [];
  private status: HarnessStatus = 'idle';
  private readonly toolTimeoutMs: number;

  constructor(private readonly options: AgentHarnessOptions) {
    this.maxToolRounds = options.maxToolRounds ?? 8;
    this.toolTimeoutMs = options.toolTimeoutMs ?? 15_000;
    this.maxConsecutiveErrors = options.maxConsecutiveErrors ?? 3;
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
   * 运行一次完整 Harness 回合（就地更新并返回一个全新的历史消息数组）
   */
  async runTurn(params: {
    input: string;
    messages: CanonicalMessage[];
    mode: AiMode;
    model: string;
    provider: AiProviderConfig;
  }): Promise<{
    messages: CanonicalMessage[];
    patch?: AiSchemaPatchProposal;
    trace: HarnessRunTrace;
  }> {
    this.abort();
    const controller = new AbortController();
    this.abortController = controller;

    const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const trace: HarnessRunTrace = {
      compactions: 0,
      id: runId,
      mode: params.mode,
      model: params.model,
      protocol: params.provider.protocol,
      startedAt: Date.now(),
      status: 'running',
      toolCallCount: 0,
      turnCount: 0,
      usage: { completionTokens: 0, promptTokens: 0, totalTokens: 0 },
      verificationWarnings: [],
    };
    this.options.traceCollector.recordTrace(trace);
    this.emit({ runId, trace: { ...trace }, type: 'run_started' });
    this.setStatus(runId, 'planning');
    await this.options.hooks?.beforeRun?.({
      input: params.input,
      mode: params.mode,
    });

    const conversation: CanonicalMessage[] = [...params.messages];
    const userMessage: CanonicalMessage = {
      content: params.input,
      createdAt: Date.now(),
      id: `user_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
    };
    conversation.push(userMessage);
    this.emit({ message: userMessage, type: 'message_added' });

    const modelMeta = params.provider.fetchedModels.find(
      (m) => m.id === params.model,
    );
    const budget = resolveTokenBudget(modelMeta?.capabilities.contextWindow);
    const seenCallFingerprints = new Set<string>();
    let consecutiveErrors = 0;
    let mutatedInRun = false;
    let repairAttempts = 0;
    let verificationFeedback: string[] | undefined;
    let createdCheckpointId: string | undefined;
    let proposedPatch: AiSchemaPatchProposal | undefined;

    try {
      if (params.mode === 'schema-patch') {
        proposedPatch = await this.executeSchemaPatchFlow({
          controller,
          conversation,
          params,
          runId,
          trace,
        });
        trace.status = 'completed';
        trace.endedAt = Date.now();
        this.options.traceCollector.recordTrace(trace);
        this.setStatus(runId, 'completed');
        this.emit({ trace: { ...trace }, type: 'run_finished' });
        await this.options.hooks?.afterRun?.(trace);
        return { messages: conversation, patch: proposedPatch, trace };
      }

      // ── 标准 Agent / Ask ReAct 循环 ──
      const adapter = this.options.providerRegistry.get(
        params.provider.protocol,
      );
      const tools = this.options.toolRegistry.toProviderTools(params.mode);

      while (trace.turnCount < this.maxToolRounds) {
        if (controller.signal.aborted) {
          throw new DOMException('已中止', 'AbortError');
        }

        trace.turnCount += 1;
        this.options.traceCollector.recordTrace(trace);

        // 上下文预算检查与自动压缩
        if (shouldCompactContext(conversation, budget)) {
          const compacted = compactConversationMessages(conversation, {
            keepRecentTurns: 3,
          });
          if (compacted.compacted) {
            conversation.length = 0;
            conversation.push(...compacted.messages);
            trace.compactions += 1;
            this.emit({
              droppedCount: compacted.droppedCount,
              savedTokens: compacted.savedTokens,
              type: 'compaction_triggered',
            });
          }
        }

        const systemPrompt = buildSystemPrompt({
          currentPlan: this.planSteps,
          dataDictionary: this.options.dataDictionary,
          knowledgeBase: this.options.knowledgeBase,
          mode: params.mode,
          overview: this.options.getOverview(),
          verificationFeedback,
        });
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
          messages: requestMessages,
          model: params.model,
          provider: params.provider,
          signal: controller.signal,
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
              assistantMessage.usage = evt.usage;
              this.options.traceCollector.addUsage(trace, evt.usage);

              break;
            }
            // No default
          }
        }

        if (!assistantMessage.reasoningContent) {
          delete assistantMessage.reasoningContent;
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

        // 无工具调用：若本轮发生过修改则触发写后自检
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

        // 执行工具调用链（含风险门禁、重复熔断、超时与严格 role='tool' 持久化）
        for (const tc of toolCalls) {
          if (controller.signal.aborted) {
            throw new DOMException('已中止', 'AbortError');
          }

          const fingerprint = `${tc.name}::${canonicalizeArgs(tc.arguments)}`;
          if (seenCallFingerprints.has(fingerprint)) {
            const loopErr = `检测到重复工具调用 (${tc.name})，已触发循环熔断`;
            const toolMsg: CanonicalMessage = {
              content: JSON.stringify({ error: loopErr, ok: false }),
              createdAt: Date.now(),
              id: `tool_${tc.id}`,
              role: 'tool',
              toolCallId: tc.id,
              toolDurationMs: 0,
              toolError: true,
              toolName: tc.name,
            };
            conversation.push(toolMsg);
            this.emit({ message: toolMsg, type: 'message_added' });
            throw new Error(loopErr);
          }
          seenCallFingerprints.add(fingerprint);

          const toolDef = this.options.toolRegistry.get(tc.name);
          const startedAt = Date.now();
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = tc.arguments
              ? (JSON.parse(tc.arguments) as Record<string, unknown>)
              : {};
          } catch {
            const errText = `工具 ${tc.name} 参数 JSON 解析失败`;
            const toolMsg: CanonicalMessage = {
              content: JSON.stringify({ error: errText, ok: false }),
              createdAt: Date.now(),
              id: `tool_${tc.id}`,
              role: 'tool',
              toolCallId: tc.id,
              toolDurationMs: 0,
              toolError: true,
              toolName: tc.name,
            };
            conversation.push(toolMsg);
            this.emit({ message: toolMsg, type: 'message_added' });
            consecutiveErrors += 1;
            continue;
          }

          if (!toolDef || !this.options.toolRegistry.isEnabled(tc.name)) {
            const errText = `工具不存在或已禁用: ${tc.name}`;
            const toolMsg: CanonicalMessage = {
              content: JSON.stringify({ error: errText, ok: false }),
              createdAt: Date.now(),
              id: `tool_${tc.id}`,
              role: 'tool',
              toolCallId: tc.id,
              toolDurationMs: 0,
              toolError: true,
              toolName: tc.name,
            };
            conversation.push(toolMsg);
            this.emit({ message: toolMsg, type: 'message_added' });
            consecutiveErrors += 1;
            continue;
          }

          const validationError = this.options.toolRegistry.validateArgs(
            toolDef,
            parsedArgs,
          );
          if (validationError) {
            const toolMsg: CanonicalMessage = {
              content: JSON.stringify({ error: validationError, ok: false }),
              createdAt: Date.now(),
              id: `tool_${tc.id}`,
              role: 'tool',
              toolCallId: tc.id,
              toolDurationMs: 0,
              toolError: true,
              toolName: tc.name,
            };
            conversation.push(toolMsg);
            this.emit({ message: toolMsg, type: 'message_added' });
            consecutiveErrors += 1;
            continue;
          }

          const execCtx: AiToolExecutionContext = {
            getOverview: this.options.getOverview,
            getPageSchema: this.options.getPageSchema,
            getSelectedNode: this.options.getSelectedNode,
            knowledgeBase: this.options.knowledgeBase,
            mode: params.mode,
            onUpdatePlan: (steps) => {
              this.planSteps = steps;
              this.emit({ steps: [...steps], type: 'plan_updated' });
            },
            signal: controller.signal,
          };

          // 权限评估与审批门禁
          const decision = this.options.permissions.evaluate(
            params.mode,
            toolDef.name,
            toolDef.riskLevel,
          );
          let approvalTag: AiAuditEntry['approval'] = 'allowed-policy';

          if (decision === 'deny') {
            const denyEntry: AiAuditEntry = {
              approval: 'denied',
              argsSummary: summarizeRedactedArgs(parsedArgs),
              durationMs: 0,
              error: `当前模式 (${params.mode}) 或权限规则禁止执行 ${toolDef.name}`,
              id: `audit_${Date.now()}_${tc.id}`,
              mode: params.mode,
              riskLevel: toolDef.riskLevel,
              status: 'denied',
              timestamp: Date.now(),
              toolCallId: tc.id,
              toolName: toolDef.name,
            };
            this.options.traceCollector.recordAudit(denyEntry);
            const toolMsg: CanonicalMessage = {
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
            };
            conversation.push(toolMsg);
            this.emit({ message: toolMsg, type: 'message_added' });
            this.emit({
              entry: denyEntry,
              resultText: toolMsg.content,
              type: 'tool_finished',
            });
            continue;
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
            const answer = await this.options.requestApproval(
              req,
              controller.signal,
            );
            this.emit({
              decision: answer,
              requestId: req.id,
              type: 'approval_resolved',
            });

            if (answer === 'deny') {
              const denyEntry: AiAuditEntry = {
                approval: 'denied',
                argsSummary: summarizeRedactedArgs(parsedArgs),
                durationMs: Date.now() - startedAt,
                error: '用户已拒绝本次操作',
                id: `audit_${Date.now()}_${tc.id}`,
                mode: params.mode,
                riskLevel: toolDef.riskLevel,
                status: 'denied',
                timestamp: Date.now(),
                toolCallId: tc.id,
                toolName: tc.name,
              };
              this.options.traceCollector.recordAudit(denyEntry);
              const toolMsg: CanonicalMessage = {
                content: JSON.stringify({
                  error: '用户已拒绝执行该操作，请停止重试并说明已取消',
                  ok: false,
                  rejected: true,
                }),
                createdAt: Date.now(),
                id: `tool_${tc.id}`,
                role: 'tool',
                toolCallId: tc.id,
                toolDurationMs: denyEntry.durationMs,
                toolError: true,
                toolName: tc.name,
              };
              conversation.push(toolMsg);
              this.emit({ message: toolMsg, type: 'message_added' });
              this.emit({
                entry: denyEntry,
                resultText: toolMsg.content,
                type: 'tool_finished',
              });
              continue;
            }
            if (answer === 'allow-session') {
              this.options.permissions.allowForSession(toolDef.name);
              approvalTag = 'allowed-session';
            } else {
              approvalTag = 'allowed-user';
            }
          }

          // 首次写操作前创建事务检查点
          if (toolDef.riskLevel !== 'read' && !createdCheckpointId) {
            const ckpt = this.options.checkpoints.create(
              this.options.getPageSchema(),
              params.input.slice(0, 28) || 'AI 修改前',
              assistantId,
              `执行 ${toolDef.name} 前快照`,
            );
            createdCheckpointId = ckpt.id;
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

          try {
            const result = await runWithTimeout(
              Promise.resolve(toolDef.execute(parsedArgs, execCtx)),
              this.toolTimeoutMs,
              controller.signal,
            );
            if (result.mutated) mutatedInRun = true;
            if (result.ok) {
              consecutiveErrors = 0;
            } else {
              toolError = true;
              status = 'failed';
              errMsg = result.error;
              consecutiveErrors += 1;
            }
            serializedResult = JSON.stringify(result);
          } catch (error) {
            toolError = true;
            consecutiveErrors += 1;
            const rawErr =
              error instanceof Error ? error.message : String(error);
            if (rawErr.startsWith('TOOL_TIMEOUT')) {
              status = 'timeout';
            } else if (rawErr === 'TOOL_ABORTED') {
              status = 'aborted';
            } else {
              status = 'failed';
            }
            errMsg = redactSecrets(rawErr);
            serializedResult = JSON.stringify({ error: errMsg, ok: false });
          }

          const truncated = truncateToolOutput(serializedResult);
          const durationMs = Date.now() - startedAt;

          const auditEntry: AiAuditEntry = {
            approval: approvalTag,
            argsSummary: summarizeRedactedArgs(parsedArgs),
            durationMs,
            error: errMsg,
            id: `audit_${Date.now()}_${tc.id}`,
            mode: params.mode,
            riskLevel: toolDef.riskLevel,
            status,
            timestamp: Date.now(),
            toolCallId: tc.id,
            toolName: toolDef.name,
          };
          this.options.traceCollector.recordAudit(auditEntry);
          await this.options.hooks?.afterToolCall?.(auditEntry);

          const toolMsg: CanonicalMessage = {
            content: truncated.text,
            createdAt: Date.now(),
            id: `tool_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            toolDurationMs: durationMs,
            toolError,
            toolName: tc.name,
          };
          conversation.push(toolMsg);
          this.emit({ message: toolMsg, type: 'message_added' });
          this.emit({
            entry: auditEntry,
            resultText: truncated.text,
            type: 'tool_finished',
          });

          if (consecutiveErrors >= this.maxConsecutiveErrors) {
            throw new Error(
              `连续 ${consecutiveErrors} 次工具调用失败，已触发错误熔断`,
            );
          }
        }
      }

      trace.status = 'completed';
      trace.endedAt = Date.now();
      this.options.traceCollector.recordTrace(trace);
      this.setStatus(runId, 'completed');
      this.emit({ trace: { ...trace }, type: 'run_finished' });
      await this.options.hooks?.afterRun?.(trace);
      return { messages: conversation, trace };
    } catch (error) {
      const isAbort =
        controller.signal.aborted ||
        (error instanceof Error && error.name === 'AbortError');
      const errObj = error instanceof Error ? error : new Error(String(error));

      trace.status = isAbort ? 'aborted' : 'failed';
      trace.endedAt = Date.now();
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
      return { messages: conversation, trace };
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
    controller: AbortController;
    conversation: CanonicalMessage[];
    params: {
      input: string;
      mode: AiMode;
      model: string;
      provider: AiProviderConfig;
    };
    runId: string;
    trace: HarnessRunTrace;
  }): Promise<AiSchemaPatchProposal> {
    const adapter = this.options.providerRegistry.get(
      args.params.provider.protocol,
    );
    const systemPrompt = buildSystemPrompt({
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
      messages: requestMessages,
      model: args.params.model,
      provider: args.params.provider,
      signal: args.controller.signal,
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
      // 最多自动修复一次
      const fixPrompt = buildJsonFixPrompt(
        assistantMsg.content,
        firstError instanceof Error ? firstError.message : String(firstError),
      );
      let fixedText = '';
      for await (const evt of adapter.streamChat({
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

  private setStatus(runId: string, next: HarnessStatus): void {
    this.status = next;
    this.emit({ runId, status: next, type: 'status_changed' });
  }
}
