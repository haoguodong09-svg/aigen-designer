import type { CanonicalMessage } from '@aigen-designer/types';

import type { AiRuntimeController } from '../runtime';
import type { AiToolDefinition } from '../tools/toolRegistry';

import { mount } from '@vue/test-utils';
import { computed, nextTick, ref } from 'vue';

import { describe, expect, it, vi } from 'vitest';

import { SkillRegistry } from '../skills/skillRegistry';
import { ToolRegistry } from '../tools/toolRegistry';
import AiMessageList from './AiMessageList.vue';
import AiToolsDrawer from './AiToolsDrawer.vue';
import AiTurnSteps from './components/AiTurnSteps.vue';
import { getToolLabel } from './turnGrouper';

function makeTool(
  name: string,
  overrides: Partial<AiToolDefinition> = {},
): AiToolDefinition {
  return {
    description: `Mock tool ${name}`,
    domain: 'canvas',
    execute: async () => ({ ok: true }),
    name,
    parameters: { properties: {}, type: 'object' },
    riskLevel: 'read',
    ...overrides,
  };
}

function createMockRuntime(initialDisabledTools: string[] = []) {
  const skillRegistry = new SkillRegistry({
    builtinSkills: [
      {
        body: 'UI/UX skill guide',
        id: 'ui-ux-pro-max',
        keywords: ['ui', 'ux'],
        manifest: {
          description: 'UI/UX Pro Max skill',
          name: 'UI/UX Pro Max',
        },
        source: 'builtin',
      },
    ],
  });

  const toolRegistry = new ToolRegistry();
  toolRegistry.setSkillEnabledResolver((skillId) =>
    skillRegistry.isEnabled(skillId),
  );
  for (let i = 1; i <= 31; i += 1) {
    toolRegistry.register(makeTool(`builtin_tool_${i}`));
  }
  toolRegistry.register(
    makeTool('ui_ux_search', {
      domain: 'skill',
      ownerSkillId: 'ui-ux-pro-max',
    }),
  );
  toolRegistry.register(
    makeTool('ui_ux_design_system', {
      domain: 'skill',
      ownerSkillId: 'ui-ux-pro-max',
    }),
  );
  toolRegistry.setDisabledNames(initialDisabledTools);

  const disabledTools = ref<string[]>([...initialDisabledTools]);
  const disabledSkillIds = ref<string[]>(
    skillRegistry.snapshot().disabledSkillIds,
  );
  const skills = ref(skillRegistry.list());
  skillRegistry.subscribe((snap) => {
    skills.value = snap.effectiveSkills;
    disabledSkillIds.value = snap.disabledSkillIds;
  });

  const getToolDisabledReason = (tool: AiToolDefinition): null | string => {
    if (
      tool.ownerSkillId &&
      (disabledSkillIds.value.includes(tool.ownerSkillId) ||
        !skillRegistry.isEnabled(tool.ownerSkillId))
    ) {
      return `技能「${tool.ownerSkillId}」已停用`;
    }
    if (disabledTools.value.includes(tool.name)) {
      return '已手动停用';
    }
    return null;
  };

  const isToolEffectivelyEnabled = (tool: AiToolDefinition): boolean => {
    if (disabledTools.value.includes(tool.name)) return false;
    if (
      tool.ownerSkillId &&
      (disabledSkillIds.value.includes(tool.ownerSkillId) ||
        !skillRegistry.isEnabled(tool.ownerSkillId))
    ) {
      return false;
    }
    return true;
  };

  const effectiveTools = computed(() => {
    void disabledTools.value;
    void disabledSkillIds.value;
    return toolRegistry.list().filter((t) => isToolEffectivelyEnabled(t));
  });

  const setToolEnabled = vi.fn((name: string, enabled: boolean) => {
    toolRegistry.setEnabled(name, enabled);
    disabledTools.value = toolRegistry.getDisabledNames();
  });

  const setSkillEnabled = (id: string, enabled: boolean) => {
    skillRegistry.setEnabled(id, enabled);
  };

  const runtime = {
    disabledSkillIds,
    disabledTools,
    effectiveTools,
    getToolDisabledReason,
    isToolEffectivelyEnabled,
    mcpStates: ref([]),
    setSkillEnabled,
    settings: ref({ providers: [] }),
    setToolEnabled,
    skillRegistry,
    skills,
    toolRegistry,
  } as unknown as AiRuntimeController;

  return {
    disabledSkillIds,
    disabledTools,
    effectiveTools,
    runtime,
    setSkillEnabled,
    setToolEnabled,
  };
}

describe('aiToolsDrawer & effectiveTools (P2-03)', () => {
  it('updates header count to 31/33, disables skill-owned switches with badge, and preserves disabledTools on re-enable', async () => {
    const {
      disabledTools,
      effectiveTools,
      runtime,
      setSkillEnabled,
      setToolEnabled,
    } = createMockRuntime(['ui_ux_search']);

    const wrapper = mount(AiToolsDrawer, {
      props: { runtime },
    });

    // 初始状态下仅手动禁用了 ui_ux_search
    expect(wrapper.find('[data-testid="tools-header-count"]').text()).toBe(
      '32/33',
    );
    expect(effectiveTools.value).toHaveLength(32);

    // 停用技能 ui-ux-pro-max
    setSkillEnabled('ui-ux-pro-max', false);
    await nextTick();

    expect(wrapper.find('[data-testid="tools-header-count"]').text()).toBe(
      '31/33',
    );
    expect(effectiveTools.value).toHaveLength(31);
    expect(
      effectiveTools.value.some((t) => t.name === 'ui_ux_design_system'),
    ).toBe(false);

    const searchSwitch = wrapper.find('button[aria-label="切换 ui_ux_search"]');
    const dsSwitch = wrapper.find(
      'button[aria-label="切换 ui_ux_design_system"]',
    );
    expect(searchSwitch.attributes('disabled')).toBeDefined();
    expect(searchSwitch.attributes('aria-checked')).toBe('false');
    expect(dsSwitch.attributes('disabled')).toBeDefined();
    expect(dsSwitch.attributes('aria-checked')).toBe('false');

    const skillBadges = wrapper.findAll('.skill-disabled-tag');
    expect(skillBadges).toHaveLength(2);
    expect(skillBadges[0].text()).toBe('技能「ui-ux-pro-max」已停用');

    // 点击被禁用的开关不应触发 setToolEnabled 改动用户偏好
    await dsSwitch.trigger('click');
    expect(setToolEnabled).not.toHaveBeenCalled();
    expect(disabledTools.value).toEqual(['ui_ux_search']);

    // 重新启用技能 ui-ux-pro-max 后，ui_ux_design_system 恢复可用，ui_ux_search 保持用户手动禁用
    setSkillEnabled('ui-ux-pro-max', true);
    await nextTick();

    expect(wrapper.find('[data-testid="tools-header-count"]').text()).toBe(
      '32/33',
    );
    expect(effectiveTools.value).toHaveLength(32);
    expect(
      effectiveTools.value.some((t) => t.name === 'ui_ux_design_system'),
    ).toBe(true);
    expect(effectiveTools.value.some((t) => t.name === 'ui_ux_search')).toBe(
      false,
    );
    expect(wrapper.findAll('.skill-disabled-tag')).toHaveLength(0);
    expect(
      wrapper
        .find('button[aria-label="切换 ui_ux_search"]')
        .attributes('aria-checked'),
    ).toBe('false');
    expect(
      wrapper
        .find('button[aria-label="切换 ui_ux_search"]')
        .attributes('disabled'),
    ).toBeUndefined();
    expect(
      wrapper
        .find('button[aria-label="切换 ui_ux_design_system"]')
        .attributes('aria-checked'),
    ).toBe('true');
  });
});

describe('aiMessageList checkpoints & paused budget actions (P1-02 / P2-01)', () => {
  it('disables rollback button when checkpointId is missing from availableCheckpointIds and emits compactAndResume', async () => {
    const messages: CanonicalMessage[] = [
      {
        content: '帮我加个按钮',
        createdAt: 1,
        id: 'u1',
        role: 'user',
      },
      {
        checkpointId: 'ckpt_expired',
        content: '好的',
        createdAt: 2,
        id: 'a1',
        role: 'assistant',
      },
    ];

    const wrapper = mount(AiMessageList, {
      props: {
        availableCheckpointIds: new Set(['ckpt_other']),
        isBusy: false,
        messages,
        pausedRun: {
          reason: 'budget_exhausted',
          summary: '本段累计未缓存 Token 消耗 1.02M / 1.02M',
        },
        pendingApproval: null,
      },
    });

    const rollbackBtn = wrapper.find('.ai-action-chip.is-disabled');
    expect(rollbackBtn.exists()).toBe(true);
    expect(rollbackBtn.attributes('disabled')).toBeDefined();
    expect(rollbackBtn.text()).toContain('快照已过期');
    expect(rollbackBtn.attributes('title')).toBe('快照已过期');

    const compactResumeBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes('压缩后继续'));
    expect(compactResumeBtn).toBeDefined();
    await compactResumeBtn?.trigger('click');
    expect(wrapper.emitted('compactAndResume')).toHaveLength(1);
    expect(wrapper.find('.ai-paused-card__hint').text()).toContain(
      '单次请求上下文窗口独立',
    );
  });
});

describe('aiTurnSteps timing & TOOL_LABELS (P3-03)', () => {
  it('renders <1ms for fast executed tools, — for skipped/rejected 0ms tools, and Chinese labels', async () => {
    expect(getToolLabel('ui_ux_search')).toBe('检索 UI/UX 规范');
    expect(getToolLabel('ui_ux_design_system')).toBe('生成设计系统');
    expect(getToolLabel('load_skill')).toBe('加载技能');
    expect(getToolLabel('batch_upsert_vars')).toBe('批量保存状态变量');
    expect(getToolLabel('batch_delete_nodes')).toBe('批量删除节点');
    expect(getToolLabel('reset_canvas_content')).toBe('重置画布内容');

    const wrapper = mount(AiTurnSteps, {
      props: {
        isActive: false,
        stats: {
          hasError: false,
          hasReasoning: false,
          latestLabel: '检索 UI/UX 规范',
          narrationCount: 0,
          reasoningCount: 0,
          reasoningImplicit: false,
          rejectedCount: 1,
          rejectedWithNoteCount: 0,
          toolCount: 3,
          totalMs: 1200.4,
        },
        steps: [
          {
            id: 's1',
            message: {
              content: '{}',
              createdAt: 1,
              id: 'm1',
              role: 'tool',
              toolDurationMs: 0,
              toolName: 'ui_ux_search',
            },
            type: 'tool',
          },
          {
            id: 's2',
            message: {
              content: '{"rejected":true}',
              createdAt: 2,
              id: 'm2',
              role: 'tool',
              toolDurationMs: 0,
              toolError: true,
              toolName: 'batch_delete_nodes',
            },
            rejected: true,
            type: 'tool',
          },
          {
            id: 's3',
            message: {
              content: '{}',
              createdAt: 3,
              id: 'm3',
              role: 'tool',
              toolDurationMs: 1200,
              toolName: 'reset_canvas_content',
            },
            type: 'tool',
          },
        ],
      },
    });

    await wrapper.find('.ai-run-steps__head').trigger('click');
    const times = wrapper.findAll('.ai-step__time').map((n) => n.text());
    expect(times).toEqual(['<1ms', '—', '1.2s']);

    const skippedTurn = mount(AiTurnSteps, {
      props: {
        isActive: false,
        stats: {
          hasError: false,
          hasReasoning: false,
          latestLabel: '批量删除节点',
          narrationCount: 0,
          reasoningCount: 0,
          reasoningImplicit: false,
          rejectedCount: 1,
          rejectedWithNoteCount: 0,
          toolCount: 1,
          totalMs: 0,
        },
        steps: [
          {
            id: 's_skip',
            message: {
              content: '{"rejected":true}',
              createdAt: 1,
              id: 'm_skip',
              role: 'tool',
              toolDurationMs: 0,
              toolError: true,
              toolName: 'batch_delete_nodes',
            },
            rejected: true,
            type: 'tool',
          },
        ],
      },
    });
    expect(skippedTurn.find('.ai-run-steps__meta').text()).toBe('—');
  });
});
