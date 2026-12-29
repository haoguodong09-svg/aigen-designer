import type {
  AgentLoopBudget,
  AgentStopReason,
  HarnessPlanStep,
} from '@aigen-designer/types';

export const DEFAULT_AGENT_LOOP_BUDGET: Required<AgentLoopBudget> = {
  maxConsecutiveErrors: 3,
  maxRepeatInterventions: 1,
  maxStallTurns: 4,
  maxToolCalls: 96,
  maxTotalTokens: 1_024_000,
  maxTurns: 48,
  maxWallClockMs: 600_000,
  softWrapUpTurnsLeft: 2,
};

export function resolveLoopBudget(
  budget?: AgentLoopBudget,
  legacyMaxToolRounds?: number,
): Required<AgentLoopBudget> {
  return {
    ...DEFAULT_AGENT_LOOP_BUDGET,
    ...(legacyMaxToolRounds === undefined
      ? {}
      : { maxTurns: Math.max(1, legacyMaxToolRounds) }),
    ...budget,
  };
}

function stripTrailingZeros(value: string): string {
  return value.includes('.') ? value.replace(/\.?0+$/, '') : value;
}

/**
 * 紧凑数量格式化（如 `1024000 -> "1.02M"`，`90000 -> "90K"`，`999 -> "999"`）
 */
export function formatCompactCount(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    const val = abs / 1_000_000;
    const formatted = val >= 10 ? val.toFixed(1) : val.toFixed(2);
    return `${sign}${stripTrailingZeros(formatted)}M`;
  }
  if (abs >= 1000) {
    const val = abs / 1000;
    const formatted =
      abs >= 10_000 && Number.isInteger(val) ? String(val) : val.toFixed(1);
    return `${sign}${stripTrailingZeros(formatted)}K`;
  }
  return String(Math.round(n));
}

export type LoopNudgeReason =
  | 'approaching_budget'
  | 'approaching_token_budget'
  | 'approaching_tool_budget'
  | 'repeat_call'
  | 'repeat_error';

export type LoopGuardDecision =
  | { action: 'continue' }
  | {
      action: 'nudge';
      message: string;
      reason: LoopNudgeReason;
    }
  | {
      action: 'pause';
      message: string;
      stopReason: Extract<
        AgentStopReason,
        'budget_exhausted' | 'loop_detected' | 'stalled'
      >;
    };

/**
 * 标准 Agent Loop 护栏状态机：
 * - 多维预算（轮次、工具次数、Token、墙钟时长）
 * - 重复调用先软干预（nudge），再次重复才优雅暂停（loop_detected）
 * - 连续无有效进展 / 连续报错检测（stalled）
 * - 临近软上限注入收束提醒（approaching_budget）
 */
export class LoopGuard {
  readonly budget: Required<AgentLoopBudget>;
  private consecutiveErrors = 0;
  private lastErrorSig = '';
  private pausedDurationMs = 0;
  private recoveryNudges = 0;
  private readonly repeatCounts = new Map<string, number>();
  private readonly repeatInterventions = new Map<string, number>();
  private softBudgetNotified = false;
  private softTokenBudgetNotified = false;
  private softToolBudgetNotified = false;
  private stallCount = 0;
  private readonly startedAt: number;

  constructor(options?: {
    budget?: AgentLoopBudget;
    legacyMaxToolRounds?: number;
    now?: number;
  }) {
    this.budget = resolveLoopBudget(
      options?.budget,
      options?.legacyMaxToolRounds,
    );
    this.startedAt = options?.now ?? Date.now();
  }

  addPausedDuration(ms: number): void {
    if (ms > 0 && Number.isFinite(ms)) {
      this.pausedDurationMs += ms;
    }
  }

  checkPreTurnBudget(state: {
    now?: number;
    suppressSoftWrapUp?: boolean;
    toolCallCount: number;
    totalTokens: number;
    turnCount: number;
  }): LoopGuardDecision {
    const elapsedMs = Math.max(
      0,
      optionsNow(state.now) - this.startedAt - this.pausedDurationMs,
    );
    if (state.turnCount >= this.budget.maxTurns) {
      return {
        action: 'pause',
        message: `已达到本段最大执行轮数上限（已执行 ${state.turnCount}/${this.budget.maxTurns} 轮 · 工具调用 ${state.toolCallCount}/${this.budget.maxToolCalls} 次）`,
        stopReason: 'budget_exhausted',
      };
    }
    if (state.toolCallCount >= this.budget.maxToolCalls) {
      return {
        action: 'pause',
        message: `已达到本段最大工具调用次数上限（已执行 ${state.turnCount}/${this.budget.maxTurns} 轮 · 工具调用 ${state.toolCallCount}/${this.budget.maxToolCalls} 次）`,
        stopReason: 'budget_exhausted',
      };
    }
    if (state.totalTokens >= this.budget.maxTotalTokens) {
      return {
        action: 'pause',
        message: `本段累计未缓存 Token 消耗 ${formatCompactCount(state.totalTokens)} / ${formatCompactCount(this.budget.maxTotalTokens)}（多轮累计，非单次上下文窗口上限）（已执行 ${state.turnCount}/${this.budget.maxTurns} 轮 · 工具调用 ${state.toolCallCount}/${this.budget.maxToolCalls} 次 · 已耗时 ${Math.round(elapsedMs / 1000)}/${Math.round(this.budget.maxWallClockMs / 1000)} 秒）`,
        stopReason: 'budget_exhausted',
      };
    }
    if (elapsedMs >= this.budget.maxWallClockMs) {
      return {
        action: 'pause',
        message: `已达到本段最大执行时长上限（已执行 ${state.turnCount}/${this.budget.maxTurns} 轮 · 工具调用 ${state.toolCallCount}/${this.budget.maxToolCalls} 次 · 已耗时 ${Math.round(elapsedMs / 1000)}/${Math.round(this.budget.maxWallClockMs / 1000)} 秒）`,
        stopReason: 'budget_exhausted',
      };
    }

    if (
      !this.softTokenBudgetNotified &&
      this.budget.maxTotalTokens > 0 &&
      state.totalTokens >= this.budget.maxTotalTokens * 0.85
    ) {
      this.softTokenBudgetNotified = true;
      this.recoveryNudges += 1;
      const pct = Math.round(
        (state.totalTokens / this.budget.maxTotalTokens) * 100,
      );
      return {
        action: 'nudge',
        message: `本段累计未缓存 Token 消耗已达 ${formatCompactCount(state.totalTokens)} / ${formatCompactCount(this.budget.maxTotalTokens)}（约 ${pct}%，多轮累计而非单次上下文窗口上限）。请优先收束当前正在执行的步骤，调用 update_plan 如实更新进度，并基于工具返回的 totalNodes/totalVars/totalMethods/totalRules 汇总已完成内容与后续待办。`,
        reason: 'approaching_token_budget',
      };
    }
    if (
      !this.softToolBudgetNotified &&
      this.budget.maxToolCalls > 0 &&
      state.toolCallCount >= this.budget.maxToolCalls * 0.85
    ) {
      this.softToolBudgetNotified = true;
      this.recoveryNudges += 1;
      const pct = Math.round(
        (state.toolCallCount / this.budget.maxToolCalls) * 100,
      );
      return {
        action: 'nudge',
        message: `本段工具调用已达 ${state.toolCallCount} / ${this.budget.maxToolCalls} 次（约 ${pct}%）。请优先改用批量工具并收束当前步骤，调用 update_plan 如实更新进度，并基于工具返回的 totalNodes/totalVars/totalMethods/totalRules 汇总已完成内容与后续待办。`,
        reason: 'approaching_tool_budget',
      };
    }

    const turnsLeft = this.budget.maxTurns - state.turnCount;
    const msLeft = this.budget.maxWallClockMs - elapsedMs;
    const softTimeWindowMs = Math.min(20_000, this.budget.maxWallClockMs * 0.1);
    if (
      !state.suppressSoftWrapUp &&
      !this.softBudgetNotified &&
      this.budget.softWrapUpTurnsLeft > 0 &&
      turnsLeft <= this.budget.softWrapUpTurnsLeft
    ) {
      this.softBudgetNotified = true;
      this.recoveryNudges += 1;
      return {
        action: 'nudge',
        message: `本段仅剩 ${turnsLeft} 轮预算。请优先收束当前正在执行的步骤，调用 update_plan 如实更新进度，并在需要时汇总已完成内容与后续待办。`,
        reason: 'approaching_budget',
      };
    }
    if (
      !state.suppressSoftWrapUp &&
      !this.softBudgetNotified &&
      this.budget.maxWallClockMs > 0 &&
      msLeft <= softTimeWindowMs
    ) {
      this.softBudgetNotified = true;
      this.recoveryNudges += 1;
      return {
        action: 'nudge',
        message: `本段剩余执行时间不足 ${Math.max(1, Math.round(msLeft / 1000))} 秒。请优先收束当前正在执行的步骤，调用 update_plan 如实更新进度，并基于工具返回的 totalVars/totalMethods 汇总已完成内容与后续待办。`,
        reason: 'approaching_budget',
      };
    }

    return { action: 'continue' };
  }

  checkToolCallRepeat(
    toolName: string,
    canonicalArgs: string,
  ): LoopGuardDecision {
    const fp = `${toolName}::${canonicalArgs}`;
    const count = (this.repeatCounts.get(fp) ?? 0) + 1;
    this.repeatCounts.set(fp, count);

    if (count <= 1) {
      return { action: 'continue' };
    }

    const interventions = this.repeatInterventions.get(fp) ?? 0;
    if (interventions < this.budget.maxRepeatInterventions) {
      this.repeatInterventions.set(fp, interventions + 1);
      this.recoveryNudges += 1;
      return {
        action: 'nudge',
        message: `你已使用完全相同的参数调用过工具 ${toolName}。请直接复用上一次的观察结果，或调整参数/推进下一步，不要重复相同调用。`,
        reason: 'repeat_call',
      };
    }

    return {
      action: 'pause',
      message: `检测到重复调用工具 ${toolName}，为避免无效循环已暂停执行`,
      stopReason: 'loop_detected',
    };
  }

  getMetrics(): { recoveryNudges: number; stallCount: number } {
    return {
      recoveryNudges: this.recoveryNudges,
      stallCount: this.stallCount,
    };
  }

  recordToolError(errorSig: string): LoopGuardDecision {
    this.consecutiveErrors += 1;
    const isRepeated = errorSig && errorSig === this.lastErrorSig;
    this.lastErrorSig = errorSig;

    if (this.consecutiveErrors >= this.budget.maxConsecutiveErrors) {
      return {
        action: 'pause',
        message: `连续 ${this.consecutiveErrors} 次工具执行失败，已暂停等待确认`,
        stopReason: 'stalled',
      };
    }

    if (
      isRepeated ||
      this.consecutiveErrors === this.budget.maxConsecutiveErrors - 1
    ) {
      this.recoveryNudges += 1;
      return {
        action: 'nudge',
        message:
          '工具已连续报错。请先核对目标节点 ID、组件属性约束或参数格式，改用不同策略重试。',
        reason: 'repeat_error',
      };
    }

    return { action: 'continue' };
  }

  recordToolSuccess(): void {
    this.consecutiveErrors = 0;
    this.lastErrorSig = '';
  }

  recordTurnProgress(madeProgress: boolean): LoopGuardDecision {
    if (madeProgress) {
      this.stallCount = 0;
      return { action: 'continue' };
    }
    this.stallCount += 1;
    if (this.stallCount >= this.budget.maxStallTurns) {
      return {
        action: 'pause',
        message: `连续 ${this.stallCount} 轮未检测到画布变更、计划更新或新信息推进，已暂停`,
        stopReason: 'stalled',
      };
    }
    return { action: 'continue' };
  }

  /**
   * 写操作改变了画布/状态后清空重复调用计数，允许模型重新读取同一节点校验变更结果
   */
  resetRepeatCounts(): void {
    this.repeatCounts.clear();
    this.repeatInterventions.clear();
  }

  /**
   * 用户主动插话纠偏时重置连续停滞计数
   */
  resetStallCount(): void {
    this.stallCount = 0;
  }
}

function optionsNow(now?: number): number {
  return now ?? Date.now();
}

const RECONCILE_NOTES: Record<AgentStopReason, string> = {
  aborted: '已由用户中止',
  budget_exhausted: '已达本段预算上限，等待继续',
  end_turn: '运行已结束（未显式标记完成）',
  error: '执行异常中断',
  loop_detected: '检测到重复调用，已暂停',
  stalled: '连续无新进展，已暂停',
};

/**
 * 统一在 Run 结束/暂停时结算悬空的 in_progress 计划步骤，杜绝假转圈
 */
export function reconcilePlanSteps(
  steps: HarnessPlanStep[],
  stopReason: AgentStopReason,
): HarnessPlanStep[] {
  if (!steps.some((s) => s.status === 'in_progress')) {
    return steps;
  }
  const note = RECONCILE_NOTES[stopReason];
  return steps.map((step) =>
    step.status === 'in_progress'
      ? {
          ...step,
          note: step.note || note,
          status: 'blocked',
        }
      : step,
  );
}
