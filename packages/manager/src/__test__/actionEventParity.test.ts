import { describe, expect, it, vi } from 'vitest';

import { ActionExecutionEngine } from '../actionExecutionEngine';

describe('P2-06: ActionExecutionEngine event action 2-argument parity', () => {
  it('emits args[0] when args[0] !== eventName and args[1] when args[0] === eventName', async () => {
    const emit = vi.fn();
    const engine = new ActionExecutionEngine({
      pageEventBus: { emit },
    });

    await engine.executePipeline(
      [
        {
          args: JSON.stringify(['firstArg', 'secondArg']),
          methodName: 'orderUpdated',
          type: 'event',
        },
      ],
      {},
      'default',
    );
    expect(emit).toHaveBeenNthCalledWith(
      1,
      'orderUpdated',
      'firstArg',
      expect.any(Object),
    );

    await engine.executePipeline(
      [
        {
          args: JSON.stringify(['orderUpdated', 'secondArg']),
          methodName: 'orderUpdated',
          type: 'event',
        },
      ],
      {},
      'default',
    );
    expect(emit).toHaveBeenNthCalledWith(
      2,
      'orderUpdated',
      'secondArg',
      expect.any(Object),
    );

    // 未配置显式 args 且原始事件有多个参数时，应透传首个事件参数而非第二个参数
    await engine.executePipeline(
      [
        {
          methodName: 'tableChanged',
          type: 'event',
        },
      ],
      {},
      'default',
      { current: 2 },
      { status: ['open'] },
    );
    expect(emit).toHaveBeenNthCalledWith(
      3,
      'tableChanged',
      { current: 2 },
      expect.any(Object),
    );
  });
});
