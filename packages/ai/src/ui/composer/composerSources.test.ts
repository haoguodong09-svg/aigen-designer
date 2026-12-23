import type { PageSchema } from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import { ComponentKnowledgeBase } from '../../context/componentKnowledge';
import {
  buildMentionOptions,
  buildSlashCommands,
  filterComposerOptions,
  serializeMentionAttachment,
} from './composerSources';

function createKnowledgeBase() {
  return new ComponentKnowledgeBase(() => ({
    button: {
      component: {},
      config: { action: [], attribute: [], event: [], slots: {} },
      defaultSchema: { id: 'btn_tpl', label: '按钮', type: 'button' },
      groupName: '基础元素',
    },
    input: {
      component: {},
      config: {
        action: [],
        attribute: [
          { field: 'props.placeholder', label: '占位符', type: 'input' },
        ],
        event: [],
        slots: {},
      },
      defaultSchema: {
        id: 'inp_tpl',
        input: true,
        label: '输入框',
        type: 'input',
      },
      groupName: '表单',
    },
  }));
}

const sampleSchema: PageSchema = {
  methods: {
    onSubmit: {
      type: 'JSFunction',
      value: 'function onSubmit() { return true; }',
    },
  },
  reactiveRules: [
    {
      effects: { hidden: true },
      enabled: true,
      id: 'rule_1',
      targetField: 'reason',
    },
  ],
  schemas: [
    {
      id: 'root',
      label: '页面',
      type: 'page',
      children: [
        {
          field: 'username',
          id: 'inp_1',
          input: true,
          label: '用户名',
          props: { placeholder: '请输入' },
          type: 'input',
        },
        {
          id: 'btn_1',
          label: '提交',
          props: { type: 'primary' },
          type: 'button',
        },
      ],
    },
  ],
  vars: {
    greeting: 'hello',
    huge: 'x'.repeat(3000),
  },
};

describe('composerSources', () => {
  it('pins selected node at top and includes vars, methods, rules, components, and tools', () => {
    const kb = createKnowledgeBase();
    const selected = sampleSchema.schemas[0].children?.[1] ?? null;
    const items = buildMentionOptions({
      knowledgeBase: kb,
      pageSchema: sampleSchema,
      selectedNode: selected,
      tools: [
        {
          description: '新增组件节点',
          domain: 'canvas',
          execute: () => ({ ok: true }),
          name: 'add_node',
          parameters: {},
          riskLevel: 'write',
        },
      ],
    });

    expect(items[0].id).toBe('node:btn_1');
    expect(items[0].badge).toBe('选中');
    expect(items.some((i) => i.id === 'var:greeting')).toBe(true);
    expect(items.some((i) => i.id === 'method:onSubmit')).toBe(true);
    expect(items.some((i) => i.id === 'rule:rule_1')).toBe(true);
    expect(items.some((i) => i.id === 'component:input')).toBe(true);
    expect(items.some((i) => i.id === 'tool:add_node')).toBe(true);
  });

  it('truncates oversized attachment snapshots safely', () => {
    const kb = createKnowledgeBase();
    const items = buildMentionOptions({
      knowledgeBase: kb,
      pageSchema: sampleSchema,
      selectedNode: null,
      tools: [],
    });
    const hugeVar = items.find((i) => i.id === 'var:huge');
    expect(hugeVar).toBeDefined();
    if (!hugeVar) return;
    const serialized = serializeMentionAttachment(hugeVar, kb);
    expect(serialized?.kind).toBe('var');
    expect(serialized?.content).toContain('已截断');
    expect((serialized?.content ?? '').length).toBeLessThan(2200);
  });

  it('filters options by category and keyword priority', () => {
    const kb = createKnowledgeBase();
    const items = buildMentionOptions({
      knowledgeBase: kb,
      pageSchema: sampleSchema,
      selectedNode: null,
      tools: [],
    });
    const onlyVars = filterComposerOptions(items, '', 'var');
    expect(onlyVars.every((i) => i.category === 'var')).toBe(true);

    const byKw = filterComposerOptions(items, '用户名');
    expect(byKw[0].id).toBe('node:inp_1');
  });

  it('builds slash commands with mode/model submenus and thinking toggle state', () => {
    const cmds = buildSlashCommands({
      activeMode: 'ask',
      activeModel: 'gpt-4o-mini',
      availableModels: ['gpt-4o-mini', 'o3-mini'],
      thinkingEnabled: true,
    });
    const modeCmd = cmds.find((c) => c.id === 'cmd:mode');
    const modelCmd = cmds.find((c) => c.id === 'cmd:model');
    const thinkCmd = cmds.find((c) => c.id === 'cmd:think');

    expect(modeCmd?.submenu?.find((s) => s.id === 'mode:ask')?.checked).toBe(
      true,
    );
    expect(
      modelCmd?.submenu?.find((s) => s.id === 'model:gpt-4o-mini')?.checked,
    ).toBe(true);
    expect(thinkCmd?.badge).toBe('已开启');
  });

  it('excludes disabled and userInvocable: false skills from @ mention options', () => {
    const kb = createKnowledgeBase();
    const items = buildMentionOptions({
      disabledSkillIds: ['disabled-skill'],
      knowledgeBase: kb,
      pageSchema: sampleSchema,
      selectedNode: null,
      skills: [
        {
          body: 'body',
          id: 'invocable-skill',
          manifest: {
            description: '可手动引用',
            name: '表单规范',
          },
          source: 'builtin',
        },
        {
          body: 'body',
          id: 'hidden-skill',
          manifest: {
            description: '禁止手动引用',
            name: '内部规范',
            userInvocable: false,
          },
          source: 'builtin',
        },
        {
          body: 'body',
          id: 'disabled-skill',
          manifest: {
            description: '已禁用',
            name: '停用规范',
          },
          source: 'user',
        },
      ],
      tools: [],
    });

    const skillIds = items
      .filter((i) => i.category === 'skill')
      .map((i) => i.id);
    expect(skillIds).toEqual(['skill:invocable-skill']);
  });

  it('includes /compact slash command with compact-context payload', () => {
    const cmds = buildSlashCommands({
      activeMode: 'agent',
      activeModel: 'gpt-4o-mini',
      availableModels: ['gpt-4o-mini'],
      thinkingEnabled: false,
    });
    const compactCmd = cmds.find((c) => c.id === 'cmd:compact');
    expect(compactCmd).toBeDefined();
    expect(compactCmd?.title).toBe('压缩上下文');
    expect(compactCmd?.payload).toEqual({ type: 'compact-context' });

    const filtered = filterComposerOptions(cmds, 'compact');
    expect(filtered[0]?.id).toBe('cmd:compact');
  });
});
