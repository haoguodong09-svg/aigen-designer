import type { SkillDefinition } from '@aigen-designer/types';

import type { AiToolExecutionContext } from '../tools/toolRegistry';
import type { SyncStorageLike } from './skillStore';

import { describe, expect, it, vi } from 'vitest';

import { ComponentKnowledgeBase } from '../context/componentKnowledge';
import { estimateTextTokens } from '../context/tokenBudget';
import { ToolRegistry } from '../tools/toolRegistry';
import { BUILTIN_SKILLS } from './builtin';
import {
  isValidSkillId,
  normalizeSkillId,
  parseSkillMarkdown,
  serializeSkillMarkdown,
} from './frontmatter';
import { filterEnabledSkillIds, SkillRegistry } from './skillRegistry';
import { SkillStore } from './skillStore';
import { createSkillTools } from './skillTools';
import { MAX_SKILL_BODY_CHARS, SKILLS_STORAGE_KEY } from './types';
import { createUiUxProMaxTools } from './uiUxProMax/tools';

function createMemoryStorage(
  initial?: Record<string, string>,
): SyncStorageLike & {
  data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

function createMockToolContext(
  registry: SkillRegistry,
  onSkillLoaded?: (id: string) => void,
): AiToolExecutionContext {
  return {
    getOverview: () => ({
      canvasMode: 'edit',
      cssLength: 0,
      methodNames: [],
      nodeCount: 1,
      reactiveRuleCount: 0,
      rootId: 'root',
      selectedNode: null,
      varNames: [],
    }),
    getPageSchema: () => ({
      canvas: { mode: 'desktop' },
      css: '',
      methods: {},
      reactiveRules: [],
      schemas: [],
      vars: {},
    }),
    getSelectedNode: () => null,
    knowledgeBase: new ComponentKnowledgeBase(() => ({})),
    mode: 'agent',
    onSkillLoaded,
    onUpdatePlan: () => {},
    signal: new AbortController().signal,
    skillRegistry: registry,
  };
}

describe('frontmatter parser & serializer', () => {
  it('parses scalars, booleans, aliases, inline/block arrays and metadata', () => {
    const raw = [
      '\uFEFF---',
      'id: custom-order',
      'name: 订单列表规范',
      'description: "订单查询与审批规范: 含状态流转"',
      'when_to_use: 构建订单列表或审批弹窗时使用',
      'allowed-tools: [batch_add_nodes, get_component_detail]',
      'disable_model_invocation: true',
      'user-invocable: false',
      'keywords:',
      '  - order',
      '  - 审批',
      'summary: >',
      '  订单必须绑定状态字典',
      '  且支持导出',
      'metadata:',
      '  category: domain',
      '  version: "1.2"',
      '---',
      '',
      '### 订单规则',
      '- 使用 `refreshTable()` 刷新列表',
    ].join('\r\n');

    const res = parseSkillMarkdown(raw);
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.id).toBe('custom-order');
    expect(res.manifest?.name).toBe('订单列表规范');
    expect(res.manifest?.description).toBe('订单查询与审批规范: 含状态流转');
    expect(res.manifest?.whenToUse).toBe('构建订单列表或审批弹窗时使用');
    expect(res.manifest?.allowedTools).toEqual([
      'batch_add_nodes',
      'get_component_detail',
    ]);
    expect(res.manifest?.disableModelInvocation).toBe(true);
    expect(res.manifest?.userInvocable).toBe(false);
    expect(res.manifest?.metadata).toEqual({
      category: 'domain',
      version: '1.2',
    });
    expect(res.keywords).toEqual(['order', '审批']);
    expect(res.summary).toBe('订单必须绑定状态字典 且支持导出');
    expect(res.body).toContain('refreshTable()');
  });

  it('round-trips SkillDefinition via serializeSkillMarkdown', () => {
    const skill: SkillDefinition = {
      body: '## 正文标题\n\n第一条规范\n第二条规范',
      id: 'round-trip-skill',
      keywords: ['alpha', 'beta'],
      manifest: {
        allowedTools: ['get_vars', 'batch_upsert_vars'],
        compatibility: 'aigen-designer >= 1.1',
        description: '测试: 含特殊字符 # 与 "引号"',
        disableModelInvocation: false,
        license: 'MIT',
        metadata: { author: 'qa', tier: '1' },
        name: '往返测试技能',
        userInvocable: true,
        whenToUse: '运行往返序列化测试时使用',
      },
      source: 'user',
      summary: '往返摘要要点',
    };

    const md = serializeSkillMarkdown(skill);
    const parsed = parseSkillMarkdown(md);
    expect(parsed.ok).toBe(true);
    expect(parsed.id).toBe(skill.id);
    expect(parsed.body).toBe(skill.body);
    expect(parsed.summary).toBe(skill.summary);
    expect(parsed.keywords).toEqual(skill.keywords);
    expect(parsed.manifest).toEqual(skill.manifest);
  });

  it('losslessly round-trips table-pagination resources via serializeSkillMarkdown', () => {
    const tableSkill = BUILTIN_SKILLS.find((s) => s.id === 'table-pagination');
    expect(tableSkill).toBeDefined();
    expect(tableSkill?.resources?.['refresh-table-template']).toBeDefined();
    if (!tableSkill) return;

    const md = serializeSkillMarkdown(tableSkill);
    expect(md).toContain('<!-- aigen-skill-resources -->');

    const parsed = parseSkillMarkdown(md);
    expect(parsed.ok).toBe(true);
    expect(parsed.body).toBe(tableSkill.body.trim());
    expect(parsed.resources).toEqual(tableSkill.resources);
    expect(parsed.resources?.['refresh-table-template']?.content).toContain(
      'aigenReady',
    );
    expect(parsed.resources?.['refresh-table-template']?.content).toContain(
      'onSelectionChange',
    );

    // 含特殊字符（反引号、换行、双引号）的资源也能无损往返
    const specialSkill: SkillDefinition = {
      body: '正文内容',
      id: 'special-res-skill',
      manifest: { description: 'desc', name: 'Special' },
      resources: {
        snippet: {
          content: '```js\nconst a = "hello";\n```',
          kind: 'reference',
        },
      },
      source: 'user',
    };
    const specialParsed = parseSkillMarkdown(
      serializeSkillMarkdown(specialSkill),
    );
    expect(specialParsed.ok).toBe(true);
    expect(specialParsed.resources).toEqual(specialSkill.resources);

    // 畸形资源块返回中文结构化错误而不抛异常
    const badRes = parseSkillMarkdown(
      [
        '---',
        'id: bad-res',
        'name: Bad',
        'description: desc',
        '---',
        '',
        'body',
        '',
        '<!-- aigen-skill-resources -->',
        '```json',
        '{invalid json',
        '```',
      ].join('\n'),
    );
    expect(badRes.ok).toBe(false);
    expect(badRes.errors[0].code).toBe('invalid_manifest');
    expect(badRes.errors[0].message).toContain('资源段');
  });

  it('returns structured Chinese errors without throwing on invalid inputs', () => {
    expect(parseSkillMarkdown('').ok).toBe(false);
    expect(parseSkillMarkdown('no frontmatter here').errors[0].code).toBe(
      'invalid_frontmatter',
    );
    expect(parseSkillMarkdown('---\nname: test\n').errors[0].message).toContain(
      '---',
    );

    const missingFields = parseSkillMarkdown('---\nfoo: bar\n---\nbody');
    expect(missingFields.ok).toBe(false);
    expect(missingFields.errors.some((e) => e.message.includes('name'))).toBe(
      true,
    );
    expect(
      missingFields.errors.some((e) => e.message.includes('description')),
    ).toBe(true);

    const badYaml = parseSkillMarkdown(
      '---\nname: ok\ndescription: "unclosed\n---\nbody',
    );
    expect(badYaml.ok).toBe(false);
    expect(badYaml.errors[0].code).toBe('invalid_yaml');

    const badBool = parseSkillMarkdown(
      '---\nname: ok\ndescription: desc\ndisable-model-invocation: yes\n---\nbody',
    );
    expect(badBool.ok).toBe(false);
    expect(badBool.errors[0].code).toBe('invalid_manifest');

    const badId = parseSkillMarkdown(
      '---\nid: "bad id!"\nname: ok\ndescription: desc\n---\nbody',
    );
    expect(badId.ok).toBe(false);
    expect(badId.errors[0].code).toBe('invalid_id');

    const tooLong = parseSkillMarkdown(
      `---\nname: ok\ndescription: desc\n---\n${'x'.repeat(MAX_SKILL_BODY_CHARS + 1)}`,
    );
    expect(tooLong.ok).toBe(false);
    expect(tooLong.errors[0].code).toBe('body_too_large');
  });

  it('normalizes and validates skill IDs', () => {
    expect(isValidSkillId('form-validation')).toBe(true);
    expect(isValidSkillId('custom_01')).toBe(true);
    expect(isValidSkillId('-bad')).toBe(false);
    expect(isValidSkillId('a b')).toBe(false);
    expect(normalizeSkillId('My Custom Skill!')).toBe('my-custom-skill');
    expect(normalizeSkillId('中文名称')).toBe('');
  });
});

describe('skillStore persistence, limits & fallback', () => {
  it('persists to independent key without touching configStore key', () => {
    const storage = createMemoryStorage({
      'aigen-ai-settings-v1': JSON.stringify({
        activeModel: 'deepseek-chat',
        version: 1,
      }),
    });
    const store = new SkillStore({ storage });

    const userSkill: SkillDefinition = {
      body: '自定义内容',
      id: 'my-skill',
      manifest: { description: '描述', name: '我的技能' },
      source: 'user',
    };

    const res = store.save({
      disabledSkillIds: ['modal-detail-ui'],
      userSkills: [userSkill],
      version: 1,
    });
    expect(res.ok).toBe(true);
    expect(res.persisted).toBe(true);
    expect(storage.data.has(SKILLS_STORAGE_KEY)).toBe(true);
    expect(storage.data.get('aigen-ai-settings-v1')).toBe(
      JSON.stringify({ activeModel: 'deepseek-chat', version: 1 }),
    );

    const reloaded = store.load();
    expect(reloaded.version).toBe(1);
    expect(reloaded.disabledSkillIds).toEqual(['modal-detail-ui']);
    expect(reloaded.userSkills[0].id).toBe('my-skill');
  });

  it('rejects body over limit and reports quota errors cleanly', async () => {
    const storage = createMemoryStorage();
    const store = new SkillStore({ maxBodyChars: 50, storage });

    const tooBig = store.save({
      disabledSkillIds: [],
      userSkills: [
        {
          body: 'a'.repeat(51),
          id: 'too-big',
          manifest: { description: 'desc', name: 'big' },
          source: 'user',
        },
      ],
      version: 1,
    });
    expect(tooBig.ok).toBe(false);
    expect(tooBig.error?.code).toBe('body_too_large');

    const totalStore = new SkillStore({ maxTotalChars: 80, storage });
    const tooTotal = await totalStore.saveAsync({
      disabledSkillIds: [],
      userSkills: [
        {
          body: 'a'.repeat(40),
          id: 'ok-body',
          manifest: { description: 'desc', name: 'ok' },
          source: 'user',
        },
      ],
      version: 1,
    });
    expect(tooTotal.ok).toBe(false);
    expect(tooTotal.error?.code).toBe('quota_exceeded');

    const quotaStorage: SyncStorageLike = {
      getItem: () => null,
      setItem: () => {
        const err = new Error('Quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      },
    };
    const quotaStore = new SkillStore({ storage: quotaStorage });
    const qRes = quotaStore.save({
      disabledSkillIds: ['x'],
      userSkills: [],
      version: 1,
    });
    expect(qRes.ok).toBe(false);
    expect(qRes.error?.code).toBe('quota_exceeded');
  });

  it('falls back to in-memory storage when localStorage is unavailable', () => {
    const store = new SkillStore({ storage: null });
    expect(store.isUsingMemoryFallback()).toBe(true);
    const saveRes = store.save({
      disabledSkillIds: ['a'],
      userSkills: [],
      version: 1,
    });
    expect(saveRes.ok).toBe(true);
    expect(saveRes.persisted).toBe(false);
    expect(store.load().disabledSkillIds).toEqual(['a']);
  });
});

describe('skillRegistry layers, safety guard & compaction budget', () => {
  it('merges builtin < host < user and guards disableModelInvocation when omitted', () => {
    const store = new SkillStore({ storage: createMemoryStorage() });
    const builtin: SkillDefinition = {
      body: 'builtin body',
      id: 'shared',
      manifest: {
        description: 'builtin desc',
        disableModelInvocation: true,
        name: 'Shared Builtin',
      },
      source: 'builtin',
    };
    const host: SkillDefinition = {
      body: 'host body',
      id: 'shared',
      manifest: {
        description: 'host desc',
        name: 'Shared Host',
      },
      source: 'host',
    };

    const registry = new SkillRegistry({ builtinSkills: [builtin], store });
    const listener = vi.fn();
    const unsubscribe = registry.subscribe(listener);

    registry.registerHostSkills([host]);
    const hostEffective = registry.get('shared');
    expect(hostEffective).toBeDefined();
    expect(hostEffective?.source).toBe('host');
    expect(hostEffective?.body).toBe('host body');
    // 高优先级未显式声明 disableModelInvocation 时，自动继承低层 true 限制
    expect(hostEffective?.manifest.disableModelInvocation).toBe(true);
    expect(hostEffective && registry.isModelInvocable(hostEffective)).toBe(
      false,
    );
    expect(listener).toHaveBeenCalledTimes(1);

    // 用户层覆盖并同样省略该字段 -> 依旧保持禁用自动触发
    const upsertRes = registry.upsertUserSkill({
      body: 'user body',
      id: 'shared',
      manifest: { description: 'user desc', name: 'Shared User' },
      source: 'user',
    });
    expect(upsertRes.ok).toBe(true);
    const userEffective = registry.get('shared');
    expect(userEffective?.source).toBe('user');
    expect(userEffective && registry.isModelInvocable(userEffective)).toBe(
      false,
    );

    // 显式设为 false 时允许覆盖
    registry.upsertUserSkill({
      body: 'user explicit body',
      id: 'shared',
      manifest: {
        description: 'user desc',
        disableModelInvocation: false,
        name: 'Shared User',
      },
      source: 'user',
    });
    const explicitEffective = registry.get('shared');
    expect(
      explicitEffective && registry.isModelInvocable(explicitEffective),
    ).toBe(true);

    // 移除用户层后回退到 host
    registry.removeUserSkill('shared');
    const fallbackEffective = registry.get('shared');
    expect(fallbackEffective?.source).toBe('host');
    expect(
      fallbackEffective && registry.isModelInvocable(fallbackEffective),
    ).toBe(false);

    // 删除仅存在于 user 层的已禁用技能时应清理 disabledIds，避免重建后静默禁用
    registry.upsertUserSkill({
      body: 'temp body',
      id: 'user-only-temp',
      manifest: { description: 'temp desc', name: 'Temp' },
      source: 'user',
    });
    registry.setEnabled('user-only-temp', false);
    expect(registry.isEnabled('user-only-temp')).toBe(false);
    registry.removeUserSkill('user-only-temp');
    registry.upsertUserSkill({
      body: 'recreated body',
      id: 'user-only-temp',
      manifest: { description: 'temp desc', name: 'Temp' },
      source: 'user',
    });
    expect(registry.isEnabled('user-only-temp')).toBe(true);

    // 取消订阅后不再收到通知
    unsubscribe();
    const callsBefore = listener.mock.calls.length;
    registry.setEnabled('shared', false);
    expect(listener).toHaveBeenCalledTimes(callsBefore);
  });

  it('formats compact catalog only for enabled & model-invocable skills', () => {
    const store = new SkillStore({ storage: createMemoryStorage() });
    const registry = new SkillRegistry({
      builtinSkills: [
        {
          body: 'b1',
          id: 'auto-ok',
          manifest: {
            description: '启用且允许模型调用',
            name: 'Auto OK',
            whenToUse: '非常非常长的单行触发描述'.repeat(12),
          },
          source: 'builtin',
        },
        {
          body: 'b2',
          id: 'manual-only',
          manifest: {
            description: '仅手动调用',
            disableModelInvocation: true,
            name: 'Manual Only',
          },
          source: 'builtin',
        },
        {
          body: 'b3',
          id: 'disabled-skill',
          manifest: { description: '将被禁用', name: 'Disabled' },
          source: 'builtin',
        },
      ],
      store,
    });

    registry.setEnabled('disabled-skill', false);
    const catalog = registry.formatCatalogForPrompt();
    expect(catalog).toContain('`auto-ok`');
    expect(catalog).not.toContain('manual-only');
    expect(catalog).not.toContain('disabled-skill');

    const lines = catalog.split('\n').filter((l) => l.startsWith('- '));
    expect(lines).toHaveLength(1);
    expect(lines[0].length).toBeLessThanOrEqual(120);
  });

  it('prioritizes pinned skills and downgrades overflowing loaded skills by LRU', () => {
    const store = new SkillStore({ storage: createMemoryStorage() });
    const pinnedSkill: SkillDefinition = {
      body: `PINNED_FULL_BODY ${'甲'.repeat(80)}`,
      id: 'pinned-one',
      manifest: { description: 'fixed desc', name: 'Pinned One' },
      source: 'builtin',
      summary: 'PINNED_SUMMARY',
    };
    const recentSkill: SkillDefinition = {
      body: `RECENT_FULL_BODY ${'乙'.repeat(80)}`,
      id: 'recent-loaded',
      manifest: { description: 'recent desc', name: 'Recent Loaded' },
      source: 'builtin',
      summary: 'RECENT_SUMMARY',
    };
    const oldSkill: SkillDefinition = {
      body: `OLD_FULL_BODY ${'丙'.repeat(80)}`,
      id: 'old-loaded',
      manifest: { description: 'old desc', name: 'Old Loaded' },
      source: 'builtin',
      summary: 'OLD_SUMMARY',
    };

    const registry = new SkillRegistry({
      builtinSkills: [pinnedSkill, recentSkill, oldSkill],
      store,
    });

    const twoFullBudget =
      estimateTextTokens(
        `### Skill: ${pinnedSkill.manifest.name} (\`${pinnedSkill.id}\`, 已固定)\n${pinnedSkill.body}`,
      ) +
      estimateTextTokens(
        `### Skill: ${recentSkill.manifest.name} (\`${recentSkill.id}\`, 已加载)\n${recentSkill.body}`,
      ) +
      20;

    const section = registry.buildActiveSkillsSection(
      [
        { loadedAt: 100, mode: 'loaded', skillId: 'old-loaded' },
        { loadedAt: 200, mode: 'loaded', skillId: 'recent-loaded' },
        { loadedAt: 50, mode: 'pinned', skillId: 'pinned-one' },
      ],
      twoFullBudget,
    );

    expect(section).toContain('PINNED_FULL_BODY');
    expect(section).toContain('RECENT_FULL_BODY');
    expect(section).not.toContain('OLD_FULL_BODY');
    expect(section).toContain('OLD_SUMMARY');
    expect(section).toContain('load_skill("old-loaded")');
    expect(section).toContain('勿连续重复调用');
  });

  it('keeps pinned full body and degrades loaded skills to summary after compaction', () => {
    const store = new SkillStore({ storage: createMemoryStorage() });
    const pinnedSkill: SkillDefinition = {
      body: `PINNED_AFTER_COMPACT_BODY ${'甲'.repeat(60)}`,
      id: 'pinned-compact',
      manifest: { description: 'pinned desc', name: 'Pinned Compact' },
      source: 'builtin',
      summary: 'PINNED_COMPACT_SUMMARY',
    };
    const loadedSkill: SkillDefinition = {
      body: `LOADED_AFTER_COMPACT_BODY ${'乙'.repeat(60)}`,
      id: 'loaded-compact',
      manifest: { description: 'loaded desc', name: 'Loaded Compact' },
      source: 'builtin',
      summary: 'LOADED_COMPACT_SUMMARY',
    };
    const manualLoadedSkill: SkillDefinition = {
      body: `MANUAL_AFTER_COMPACT_BODY ${'丙'.repeat(60)}`,
      id: 'manual-compact',
      manifest: {
        description: 'manual desc',
        disableModelInvocation: true,
        name: 'Manual Compact',
      },
      source: 'builtin',
      summary: 'MANUAL_COMPACT_SUMMARY',
    };

    const registry = new SkillRegistry({
      builtinSkills: [pinnedSkill, loadedSkill, manualLoadedSkill],
      store,
    });

    const activations = [
      { loadedAt: 100, mode: 'pinned' as const, skillId: 'pinned-compact' },
      { loadedAt: 200, mode: 'loaded' as const, skillId: 'loaded-compact' },
      { loadedAt: 300, mode: 'loaded' as const, skillId: 'manual-compact' },
    ];

    // 常规轮次（预算充足）：全部保留完整正文
    const normalSection = registry.buildActiveSkillsSection(activations, {
      afterCompaction: false,
      budgetTokens: 5000,
    });
    expect(normalSection).toContain('PINNED_AFTER_COMPACT_BODY');
    expect(normalSection).toContain('LOADED_AFTER_COMPACT_BODY');
    expect(normalSection).toContain('MANUAL_AFTER_COMPACT_BODY');

    // 压缩后：pinned 保留完整正文，loaded 即使预算充足也降级为摘要 + reload hint
    const compactSection = registry.buildActiveSkillsSection(activations, {
      afterCompaction: true,
      budgetTokens: 5000,
    });
    expect(compactSection).toContain('PINNED_AFTER_COMPACT_BODY');
    expect(compactSection).not.toContain('LOADED_AFTER_COMPACT_BODY');
    expect(compactSection).toContain('LOADED_COMPACT_SUMMARY');
    expect(compactSection).toContain('load_skill("loaded-compact")');
    expect(compactSection).not.toContain('MANUAL_AFTER_COMPACT_BODY');
    expect(compactSection).toContain('MANUAL_COMPACT_SUMMARY');
    expect(compactSection).toContain('仅支持手动');
  });

  it('filters enabled skill IDs cleanly via helper and registry method', () => {
    const store = new SkillStore({ storage: createMemoryStorage() });
    const registry = new SkillRegistry({
      builtinSkills: [
        {
          body: 'a',
          id: 'skill-a',
          manifest: { description: 'a', name: 'A' },
          source: 'builtin',
        },
        {
          body: 'b',
          id: 'skill-b',
          manifest: { description: 'b', name: 'B' },
          source: 'builtin',
        },
        {
          body: 'c',
          id: 'skill-c',
          manifest: { description: 'c', name: 'C' },
          source: 'builtin',
        },
      ],
      store,
    });

    registry.setEnabled('skill-b', false);

    const input = [' skill-a ', 'skill-b', 'missing', 'skill-c', 'skill-a', ''];
    expect(registry.filterEnabledSkillIds(input)).toEqual([
      'skill-a',
      'skill-c',
    ]);
    expect(filterEnabledSkillIds(input, registry)).toEqual([
      'skill-a',
      'skill-c',
    ]);
    expect(
      filterEnabledSkillIds(
        input,
        (id) => id === 'skill-b' || id === 'skill-c',
      ),
    ).toEqual(['skill-b', 'skill-c']);
  });

  it('imports and exports SKILL.md via registry', () => {
    const store = new SkillStore({ storage: createMemoryStorage() });
    const registry = new SkillRegistry({ builtinSkills: [], store });

    const imported = registry.importMarkdown(
      [
        '---',
        'id: imported-demo',
        'name: 导入示例',
        'description: 测试导入导出',
        '---',
        '',
        '这是导入正文',
      ].join('\n'),
    );
    expect(imported.ok).toBe(true);
    expect(registry.get('imported-demo')?.source).toBe('user');

    const exported = registry.exportMarkdown('imported-demo');
    expect(exported).toContain('id: imported-demo');
    expect(exported).toContain('这是导入正文');
    expect(registry.exportMarkdown('missing-id')).toBeNull();
  });
});

describe('skillTools & ToolRegistry integration', () => {
  it('executes load_skill and read_skill_resource as read-only tools', () => {
    const store = new SkillStore({ storage: createMemoryStorage() });
    const registry = new SkillRegistry({
      builtinSkills: [
        ...BUILTIN_SKILLS,
        {
          body: 'restricted body',
          id: 'restricted-skill',
          manifest: {
            description: '仅手动',
            disableModelInvocation: true,
            name: 'Restricted',
          },
          source: 'builtin',
        },
      ],
      store,
    });

    const toolRegistry = new ToolRegistry();
    toolRegistry.registerAll(createSkillTools());

    // ask 模式暴露 read 工具，schema-patch 不暴露任何工具
    expect(toolRegistry.toProviderTools('ask').map((t) => t.name)).toEqual([
      'load_skill',
      'read_skill_resource',
    ]);
    expect(toolRegistry.toProviderTools('agent').map((t) => t.name)).toEqual([
      'load_skill',
      'read_skill_resource',
    ]);
    expect(toolRegistry.toProviderTools('schema-patch')).toEqual([]);

    const loadedIds: string[] = [];
    const ctx = createMockToolContext(registry, (id) => loadedIds.push(id));

    const loadTool = toolRegistry.get('load_skill');
    expect(loadTool).toBeDefined();
    expect(loadTool?.domain).toBe('skill');
    expect(loadTool?.riskLevel).toBe('read');
    if (!loadTool) return;

    const loadRes = loadTool.execute({ name: 'table-pagination' }, ctx) as {
      data?: { allowedTools: string[]; body: string; resources: string[] };
      ok: boolean;
    };
    expect(loadRes.ok).toBe(true);
    expect(loadRes.data?.body).toContain('refreshTable()');
    expect(loadRes.data?.resources).toContain('refresh-table-template');
    expect(loadedIds).toEqual(['table-pagination']);

    const readTool = toolRegistry.get('read_skill_resource');
    expect(readTool).toBeDefined();
    if (!readTool) return;
    const readRes = readTool.execute(
      { name: 'table-pagination', resource: 'refresh-table-template' },
      ctx,
    ) as { data?: { content: string; kind: string }; ok: boolean };
    expect(readRes.ok).toBe(true);
    expect(readRes.data?.kind).toBe('template');
    expect(readRes.data?.content).toContain('function onPageChange');

    // 不存在的资源
    const badResource = readTool.execute(
      { name: 'table-pagination', resource: 'nope' },
      ctx,
    ) as { error?: string; ok: boolean };
    expect(badResource.ok).toBe(false);
    expect(badResource.error).toContain('refresh-table-template');

    // 禁用或受限 Skill 拒绝模型调用
    const restrictedRes = loadTool.execute(
      { name: 'restricted-skill' },
      ctx,
    ) as { error?: string; ok: boolean };
    expect(restrictedRes.ok).toBe(false);
    expect(restrictedRes.error).toContain('手动');

    registry.setEnabled('form-validation', false);
    const disabledRes = loadTool.execute({ name: 'form-validation' }, ctx) as {
      error?: string;
      ok: boolean;
    };
    expect(disabledRes.ok).toBe(false);
    expect(disabledRes.error).toContain('禁用');
  });

  it('hides and blocks ownerSkillId tools when their owning skill is disabled', () => {
    const store = new SkillStore({ storage: createMemoryStorage() });
    const skillRegistry = new SkillRegistry({
      builtinSkills: BUILTIN_SKILLS,
      store,
    });

    const toolRegistry = new ToolRegistry();
    toolRegistry.registerAll([
      ...createSkillTools(),
      ...createUiUxProMaxTools(),
    ]);

    // 未配置 resolver 时默认全部可用（向后兼容独立测试）
    expect(toolRegistry.has('ui_ux_search')).toBe(true);
    expect(toolRegistry.isToolAvailable('ui_ux_design_system')).toBe(true);
    expect(toolRegistry.getEnabledTools('ask').map((t) => t.name)).toEqual([
      'load_skill',
      'read_skill_resource',
      'ui_ux_search',
      'ui_ux_design_system',
    ]);

    // 绑定技能启用解析器：启用时可见，禁用时隐藏并阻止
    toolRegistry.setSkillEnabledResolver((id) => skillRegistry.isEnabled(id));
    expect(toolRegistry.toProviderTools('agent').map((t) => t.name)).toContain(
      'ui_ux_search',
    );
    expect(toolRegistry.toProviderTools('agent').map((t) => t.name)).toContain(
      'ui_ux_design_system',
    );

    skillRegistry.setEnabled('ui-ux-pro-max', false);
    expect(toolRegistry.has('ui_ux_search')).toBe(false);
    expect(toolRegistry.isEnabled('ui_ux_design_system')).toBe(false);
    expect(toolRegistry.isToolAvailable('ui_ux_search')).toBe(false);
    expect(toolRegistry.getEnabledTools('agent').map((t) => t.name)).toEqual([
      'load_skill',
      'read_skill_resource',
    ]);
    expect(toolRegistry.toProviderTools('ask').map((t) => t.name)).toEqual([
      'load_skill',
      'read_skill_resource',
    ]);

    // 重新启用后恢复暴露
    skillRegistry.setEnabled('ui-ux-pro-max', true);
    expect(toolRegistry.has('ui_ux_search')).toBe(true);
    expect(toolRegistry.isToolAvailable('ui_ux_design_system')).toBe(true);
  });

  it('links ui_ux tools to ui-ux-pro-max, calls onSkillLoaded, and guards read-only persist', async () => {
    const store = new SkillStore({ storage: createMemoryStorage() });
    const skillRegistry = new SkillRegistry({
      builtinSkills: BUILTIN_SKILLS,
      store,
    });
    const [searchTool, designSystemTool] = createUiUxProMaxTools();

    expect(searchTool.ownerSkillId).toBe('ui-ux-pro-max');
    expect(designSystemTool.ownerSkillId).toBe('ui-ux-pro-max');
    expect(searchTool.riskLevel).toBe('read');
    expect(designSystemTool.riskLevel).toBe('read');

    const loadedIds: string[] = [];
    const ctx = createMockToolContext(skillRegistry, (id) =>
      loadedIds.push(id),
    );

    const searchRes = await searchTool.execute(
      { maxResults: 2, query: 'minimalism dashboard' },
      ctx,
    );
    expect(searchRes.ok).toBe(true);
    expect(loadedIds).toEqual(['ui-ux-pro-max']);

    const dsRes = (await designSystemTool.execute(
      {
        format: 'markdown',
        persist: true,
        projectName: 'GuardCheck',
        query: 'SaaS analytics dashboard',
      },
      ctx,
    )) as {
      data?: { persistence: null; persistenceNotice?: string };
      ok: boolean;
    };
    expect(dsRes.ok).toBe(true);
    expect(dsRes.data?.persistence).toBeNull();
    expect(dsRes.data?.persistenceNotice).toContain('localStorage');
    expect(loadedIds).toEqual(['ui-ux-pro-max', 'ui-ux-pro-max']);
  });
});

describe('builtin skills integrity', () => {
  it('provides all 7 valid builtin skills under body, resource & catalog limits', () => {
    expect(BUILTIN_SKILLS.map((s) => s.id)).toEqual([
      'form-validation',
      'table-pagination',
      'page-methods-vars',
      'reactive-linkage',
      'modal-detail-ui',
      'frontend-design',
      'ui-ux-pro-max',
    ]);

    for (const skill of BUILTIN_SKILLS) {
      expect(isValidSkillId(skill.id)).toBe(true);
      expect(skill.source).toBe('builtin');
      expect(skill.body.length).toBeLessThanOrEqual(MAX_SKILL_BODY_CHARS);
      expect(skill.summary?.trim().length).toBeGreaterThan(0);

      // 确保 load_skill 序列化结果不会触发 outputTruncator (12,000 chars)
      const loadPayload = JSON.stringify({
        allowedTools: skill.manifest.allowedTools ?? [],
        body: skill.body,
        description: skill.manifest.description,
        id: skill.id,
        name: skill.manifest.name,
        resources: Object.keys(skill.resources ?? {}),
        source: skill.source,
        summary: skill.summary,
      });
      expect(loadPayload.length).toBeLessThan(11_500);

      // 确保每个 resource 序列化结果也不会触发 outputTruncator (12,000 chars)
      for (const [key, res] of Object.entries(skill.resources ?? {})) {
        const resPayload = JSON.stringify({
          content: res.content,
          kind: res.kind,
          resource: key,
          skillId: skill.id,
          title: res.title,
        });
        expect(resPayload.length).toBeLessThan(11_500);
      }
    }

    const store = new SkillStore({ storage: createMemoryStorage() });
    const registry = new SkillRegistry({
      builtinSkills: BUILTIN_SKILLS,
      store,
    });
    const catalog = registry.formatCatalogForPrompt();
    const lines = catalog.split('\n').filter((l) => l.startsWith('- '));
    expect(lines).toHaveLength(7);
    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(120);
    }
    // 内置目录体量显著低于原 6,698 字符 schemaContract
    expect(catalog.length).toBeLessThan(1100);
  });
});
