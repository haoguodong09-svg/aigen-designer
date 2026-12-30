import type { HarnessPlanStep, PageSchema } from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import { PermissionEngine } from '../harness/permissionEngine';
import { TraceCollector } from '../harness/traceCollector';
import { createBuiltinTools } from '../tools/builtinTools';
import { ToolRegistry } from '../tools/toolRegistry';

describe('Wave 4 AI smoke regressions', () => {
  it('R-09: update_plan merge strips stale reconcile note when transitioning blocked -> completed/in_progress', () => {
    const schema: PageSchema = { schemas: [{ id: 'root', type: 'page' }] };
    const registry = new ToolRegistry();
    registry.registerAll(
      createBuiltinTools({
        getComponentConfig: () => undefined,
        pageSchema: schema,
        pushHistory: () => {},
        setSelectedNode: () => {},
        state: { selectedNode: null },
      }),
    );

    let plan: HarnessPlanStep[] = [
      {
        id: '1',
        note: '执行异常中断',
        status: 'blocked',
        title: '查询组件详情',
      },
      {
        id: '2',
        note: '手动备注保留',
        status: 'blocked',
        title: '搭建表单',
      },
    ];

    const updatePlan = registry.get('update_plan');
    expect(updatePlan).toBeDefined();
    if (!updatePlan) return;
    const res = updatePlan.execute(
      {
        mode: 'merge',
        steps: [
          { id: '1', status: 'completed' },
          { id: '2', status: 'in_progress' },
        ],
      },
      {
        getOverview: () => ({}) as any,
        getPageSchema: () => schema,
        getPlan: () => plan,
        getSelectedNode: () => null,
        knowledgeBase: {} as any,
        mode: 'agent',
        onUpdatePlan: (next) => {
          plan = next;
        },
        signal: new AbortController().signal,
      },
    );

    expect((res as any).ok).toBe(true);
    expect(plan[0].status).toBe('completed');
    expect(plan[0].note).toBeUndefined();
    expect(plan[1].status).toBe('in_progress');
    expect(plan[1].note).toBe('手动备注保留');
  });

  it('R-05 sanity: PermissionEngine / TraceCollector keep audit entries intact', () => {
    const collector = new TraceCollector();
    const permissions = new PermissionEngine('ask-destructive');
    expect(permissions.evaluate('agent', 'delete_node', 'destructive')).toBe(
      'ask',
    );
    expect(collector.listAudits()).toEqual([]);
  });
});
