import type { HarnessPlanStep } from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_AGENT_LOOP_BUDGET,
  formatCompactCount,
  LoopGuard,
  reconcilePlanSteps,
} from './loopGuard';

describe('loopGuard', () => {
  it('enforces multi-dimensional budget and soft approaching nudge', () => {
    const guard = new LoopGuard({
      budget: {
        maxToolCalls: 10,
        maxTotalTokens: 1000,
        maxTurns: 5,
        maxWallClockMs: 60_000,
        softWrapUpTurnsLeft: 2,
      },
      now: 1000,
    });

    expect(
      guard.checkPreTurnBudget({
        now: 2000,
        toolCallCount: 1,
        totalTokens: 100,
        turnCount: 1,
      }),
    ).toEqual({ action: 'continue' });

    const soft = guard.checkPreTurnBudget({
      now: 2000,
      toolCallCount: 2,
      totalTokens: 200,
      turnCount: 3,
    });
    expect(soft.action).toBe('nudge');
    if (soft.action === 'nudge') expect(soft.reason).toBe('approaching_budget');

    const hitTurns = guard.checkPreTurnBudget({
      now: 2000,
      toolCallCount: 2,
      totalTokens: 200,
      turnCount: 5,
    });
    expect(hitTurns.action).toBe('pause');
    if (hitTurns.action === 'pause') {
      expect(hitTurns.stopReason).toBe('budget_exhausted');
      expect(hitTurns.message).toContain('已执行 5/5 轮');
      expect(hitTurns.message).toContain('工具调用 2/10 次');
    }

    const hitToolCalls = guard.checkPreTurnBudget({
      now: 2000,
      toolCallCount: 10,
      totalTokens: 200,
      turnCount: 2,
    });
    expect(hitToolCalls.action).toBe('pause');
    if (hitToolCalls.action === 'pause') {
      expect(hitToolCalls.stopReason).toBe('budget_exhausted');
      expect(hitToolCalls.message).toContain('已执行 2/5 轮');
      expect(hitToolCalls.message).toContain('工具调用 10/10 次');
    }

    const hitTokens = guard.checkPreTurnBudget({
      now: 2000,
      toolCallCount: 2,
      totalTokens: 1000,
      turnCount: 2,
    });
    expect(hitTokens.action).toBe('pause');
    if (hitTokens.action === 'pause') {
      expect(hitTokens.message).toContain('1K / 1K');
      expect(hitTokens.message).toContain('多轮累计，非单次上下文窗口上限');
      expect(hitTokens.message).toContain('已执行 2/5 轮');
      expect(hitTokens.message).toContain('工具调用 2/10 次');
    }

    const hitClock = guard.checkPreTurnBudget({
      now: 62_000,
      toolCallCount: 2,
      totalTokens: 100,
      turnCount: 2,
    });
    expect(hitClock.action).toBe('pause');
    if (hitClock.action === 'pause') {
      expect(hitClock.message).toContain('已执行 2/5 轮');
      expect(hitClock.message).toContain('工具调用 2/10 次');
      expect(hitClock.message).toContain('61/60 秒');
    }
  });

  it('defaults maxWallClockMs to 600s / maxTurns 48 / maxToolCalls 96, nudges before exhaustion, and supports suppressSoftWrapUp', () => {
    expect(DEFAULT_AGENT_LOOP_BUDGET.maxWallClockMs).toBe(600_000);
    expect(DEFAULT_AGENT_LOOP_BUDGET.maxTurns).toBe(48);
    expect(DEFAULT_AGENT_LOOP_BUDGET.maxToolCalls).toBe(96);
    expect(DEFAULT_AGENT_LOOP_BUDGET.maxTotalTokens).toBe(1_024_000);
    const guard = new LoopGuard({
      budget: {
        maxTurns: 48,
        maxWallClockMs: 600_000,
        softWrapUpTurnsLeft: 2,
      },
      now: 0,
    });

    // 当存在自动续跑预算（suppressSoftWrapUp=true）时，段末 15s 不应提前触发软收束提醒
    expect(
      guard.checkPreTurnBudget({
        now: 585_000,
        suppressSoftWrapUp: true,
        toolCallCount: 5,
        totalTokens: 1000,
        turnCount: 4,
      }),
    ).toEqual({ action: 'continue' });

    // 无自动续跑预算时在最后 20s 触发软收束提醒
    const softTime = guard.checkPreTurnBudget({
      now: 585_000,
      toolCallCount: 5,
      totalTokens: 1000,
      turnCount: 4,
    });
    expect(softTime.action).toBe('nudge');
    if (softTime.action === 'nudge') {
      expect(softTime.reason).toBe('approaching_budget');
      expect(softTime.message).toContain('totalVars/totalMethods');
    }

    // 到达硬上限时即使 suppressSoftWrapUp=true 仍须暂停分段
    const hardStop = guard.checkPreTurnBudget({
      now: 600_000,
      suppressSoftWrapUp: true,
      toolCallCount: 5,
      totalTokens: 1000,
      turnCount: 5,
    });
    expect(hardStop.action).toBe('pause');
  });

  it('nudges once on duplicate call before pausing with loop_detected', () => {
    const guard = new LoopGuard({ budget: { maxRepeatInterventions: 1 } });

    expect(guard.checkToolCallRepeat('get_vars', '{}').action).toBe('continue');

    const second = guard.checkToolCallRepeat('get_vars', '{}');
    expect(second.action).toBe('nudge');
    if (second.action === 'nudge') expect(second.reason).toBe('repeat_call');

    const third = guard.checkToolCallRepeat('get_vars', '{}');
    expect(third.action).toBe('pause');
    if (third.action === 'pause') {
      expect(third.stopReason).toBe('loop_detected');
    }

    // 写操作变更后清空重复计数，允许再次读取同一节点验证变更结果
    guard.resetRepeatCounts();
    expect(guard.checkToolCallRepeat('get_vars', '{}').action).toBe('continue');
  });

  it('nudges before pausing on consecutive errors and tracks stall turns', () => {
    const guard = new LoopGuard({
      budget: { maxConsecutiveErrors: 3, maxStallTurns: 2 },
    });

    expect(guard.recordToolError('e1').action).toBe('continue');
    expect(guard.recordToolError('e2').action).toBe('nudge');
    const pausedErr = guard.recordToolError('e3');
    expect(pausedErr.action).toBe('pause');
    if (pausedErr.action === 'pause') {
      expect(pausedErr.stopReason).toBe('stalled');
    }

    guard.recordToolSuccess();
    expect(guard.recordTurnProgress(false).action).toBe('continue');
    const stalled = guard.recordTurnProgress(false);
    expect(stalled.action).toBe('pause');
    if (stalled.action === 'pause') {
      expect(stalled.stopReason).toBe('stalled');
    }
  });

  it('reconciles dangling in_progress plan steps on termination', () => {
    const steps: HarnessPlanStep[] = [
      { id: '1', status: 'completed', title: '查组件' },
      { id: '2', status: 'in_progress', title: '搭建表单' },
      { id: '3', status: 'pending', title: '自检' },
    ];
    const next = reconcilePlanSteps(steps, 'budget_exhausted');
    expect(next[0].status).toBe('completed');
    expect(next[1].status).toBe('blocked');
    expect(next[1].note).toContain('预算上限');
    expect(next[2].status).toBe('pending');
  });

  it('formats compact counts and fires one-shot 85% soft nudges for tokens and tool calls', () => {
    expect(formatCompactCount(1_024_000)).toBe('1.02M');
    expect(formatCompactCount(10_000_000)).toBe('10M');
    expect(formatCompactCount(100_000)).toBe('100K');
    expect(formatCompactCount(90_000)).toBe('90K');
    expect(formatCompactCount(1000)).toBe('1K');
    expect(formatCompactCount(1500)).toBe('1.5K');
    expect(formatCompactCount(999)).toBe('999');

    const guard = new LoopGuard({
      budget: {
        maxToolCalls: 100,
        maxTotalTokens: 1_024_000,
        maxTurns: 48,
        maxWallClockMs: 420_000,
        softWrapUpTurnsLeft: 2,
      },
      now: 0,
    });

    const tokenNudge = guard.checkPreTurnBudget({
      now: 10_000,
      toolCallCount: 10,
      totalTokens: 880_000,
      turnCount: 5,
    });
    expect(tokenNudge.action).toBe('nudge');
    if (tokenNudge.action === 'nudge') {
      expect(tokenNudge.reason).toBe('approaching_token_budget');
      expect(tokenNudge.message).toContain('880K / 1.02M');
      expect(tokenNudge.message).toContain('多轮累计');
    }

    // 同一阈值不再重复触发 token 提醒
    expect(
      guard.checkPreTurnBudget({
        now: 10_000,
        toolCallCount: 10,
        totalTokens: 900_000,
        turnCount: 6,
      }),
    ).toEqual({ action: 'continue' });

    const toolNudge = guard.checkPreTurnBudget({
      now: 10_000,
      toolCallCount: 85,
      totalTokens: 900_000,
      turnCount: 7,
    });
    expect(toolNudge.action).toBe('nudge');
    if (toolNudge.action === 'nudge') {
      expect(toolNudge.reason).toBe('approaching_tool_budget');
      expect(toolNudge.message).toContain('85 / 100');
    }

    // 同一阈值不再重复触发 tool 提醒
    expect(
      guard.checkPreTurnBudget({
        now: 10_000,
        toolCallCount: 86,
        totalTokens: 900_000,
        turnCount: 8,
      }),
    ).toEqual({ action: 'continue' });

    const hardToken = guard.checkPreTurnBudget({
      now: 10_000,
      toolCallCount: 86,
      totalTokens: 1_024_000,
      turnCount: 9,
    });
    expect(hardToken.action).toBe('pause');
    if (hardToken.action === 'pause') {
      expect(hardToken.stopReason).toBe('budget_exhausted');
      expect(hardToken.message).toContain(
        '本段累计未缓存 Token 消耗 1.02M / 1.02M（多轮累计，非单次上下文窗口上限）',
      );
    }
  });
});
