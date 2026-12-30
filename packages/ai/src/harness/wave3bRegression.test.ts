import type {
  AiAuditEntry,
  AiMode,
  AiProviderConfig,
  ComponentConfigModelRecords,
  HarnessPlanStep,
  PageContextOverview,
  PageSchema,
} from '@aigen-designer/types';

import type { ProviderAdapterRegistry } from '../providers/registry';
import type {
  ProviderAdapter,
  ProviderChatRequest,
  ProviderStreamEvent,
} from '../providers/types';
import type { AiRuntimeController } from '../runtime';
import type { PersistedAiSettings } from '../storage/configStore';
import type {
  AiToolDefinition,
  AiToolExecutionContext,
} from '../tools/toolRegistry';
import type { TurnStep } from '../ui/turnGrouper';

import { mount } from '@vue/test-utils';
import { computed, nextTick, ref } from 'vue';

import { describe, expect, it, vi } from 'vitest';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
/* eslint-disable perfectionist/sort-imports */
import '@aigen-designer/manager';
import * as hooksMod from '@aigen-designer/hooks';
/* eslint-enable perfectionist/sort-imports */

import {
  ANTD_ONLY_COMPONENT_TYPES,
  ComponentKnowledgeBase,
  normalizeUiLibraryName,
} from '../context/componentKnowledge';
import { buildSystemPrompt } from '../context/promptBuilder';
import * as runtimeMod from '../runtime';
import { KeyVault } from '../security/keyVault';
import { SkillRegistry } from '../skills/skillRegistry';
import { createBuiltinTools } from '../tools/builtinTools';
import { ToolRegistry } from '../tools/toolRegistry';
import AiAssistantDrawer from '../ui/AiAssistantDrawer.vue';
import AiMessageList from '../ui/AiMessageList.vue';
import AiSettingsModal from '../ui/AiSettingsModal.vue';
import AiTraceDrawer from '../ui/AiTraceDrawer.vue';
import AiTurnSteps from '../ui/components/AiTurnSteps.vue';
import { AgentHarness } from './agentHarness';
import { CheckpointManager } from './checkpointManager';
import { PermissionEngine } from './permissionEngine';
import { TraceCollector } from './traceCollector';
import { verifyWorkspaceSchema } from './workspaceVerifier';

const baseOverview: PageContextOverview = {
  canvasMode: 'desktop',
  cssLength: 0,
  methodNames: [],
  nodeCount: 1,
  reactiveRuleCount: 0,
  selectedNode: null,
  varNames: [],
};

const noopConfig = () => undefined;

function createMockAdapter(
  turnScripts: Array<(req: ProviderChatRequest) => ProviderStreamEvent[]>,
) {
  let idx = 0;
  const adapter: ProviderAdapter = {
    protocol: 'openai-chat',
    async *streamChat(params) {
      const script = turnScripts[idx] ?? turnScripts.at(-1);
      idx += 1;
      for (const evt of script ? script(params) : [{ type: 'done' as const }]) {
        yield evt;
      }
    },
    async listModels() {
      return [];
    },
  };
  return adapter;
}

function createHarnessWithScript(
  turnScripts: Array<(req: ProviderChatRequest) => ProviderStreamEvent[]>,
  options?: {
    disabledTools?: string[];
    extraTools?: AiToolDefinition[];
    uiLibrary?: string;
  },
) {
  const pageSchema: PageSchema = {
    methods: {},
    reactiveRules: [],
    schemas: [{ id: 'root', label: '页面', type: 'page', children: [] }],
    vars: {},
  };
  const provider: AiProviderConfig = {
    baseUrl: 'https://mock.local/v1',
    enabled: true,
    fetchedModels: [],
    id: 'mock',
    model: 'mock-model',
    name: 'Mock',
    protocol: 'openai-chat',
    useProxy: false,
  };
  const bridge = {
    getComponentConfig: noopConfig,
    pageSchema,
    pushHistory: vi.fn(),
    setSelectedNode: vi.fn(),
    state: { selectedNode: null },
  };
  const toolRegistry = new ToolRegistry();
  toolRegistry.registerAll(createBuiltinTools(bridge));
  if (options?.extraTools) {
    toolRegistry.registerAll(options.extraTools);
  }
  if (options?.disabledTools) {
    toolRegistry.setDisabledNames(options.disabledTools);
  }
  const adapter = createMockAdapter(turnScripts);
  const providerRegistry = {
    get: () => adapter,
  } as unknown as ProviderAdapterRegistry;
  const traceCollector = new TraceCollector();
  const knowledgeBase = new ComponentKnowledgeBase(
    () => ({}),
    options?.uiLibrary ? () => options.uiLibrary : undefined,
  );
  const harness = new AgentHarness({
    checkpoints: new CheckpointManager(),
    getComponentConfig: noopConfig,
    getOverview: () => baseOverview,
    getPageSchema: () => pageSchema,
    getSelectedNode: () => null,
    knowledgeBase,
    permissions: new PermissionEngine('ask-destructive'),
    providerRegistry,
    requestApproval: async () => ({ decision: 'allow-once' }),
    skillRegistry: new SkillRegistry({ builtinSkills: [] }),
    toolRegistry,
    traceCollector,
  });
  return { harness, provider, traceCollector };
}

function createMemoryStorage(): Pick<
  Storage,
  'getItem' | 'removeItem' | 'setItem'
> {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    removeItem: (k) => {
      map.delete(k);
    },
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

function createMockKeyPair(): Promise<CryptoKey> {
  return globalThis.crypto.subtle.generateKey(
    { length: 256, name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function createSettingsRuntime(initialHasKey = false) {
  let cachedDeviceKey: CryptoKey | null = null;
  const vault = new KeyVault({
    deviceKeyStore: {
      load: async () => cachedDeviceKey,
      save: async (k) => {
        cachedDeviceKey = k;
      },
    },
    storage: createMemoryStorage(),
  });
  const vaultRevision = ref(0);
  vault.subscribe(() => {
    vaultRevision.value += 1;
  });

  if (initialHasKey) {
    cachedDeviceKey = await createMockKeyPair();
    await vault.setSecret('provider:p1', 'sk-initial-key-123456');
  }

  const settings = ref<PersistedAiSettings>({
    activeModel: 'gpt-4o-mini',
    activeProviderId: 'p1',
    confirmPolicy: 'ask-destructive',
    disabledTools: [],
    mcpServers: [],
    mode: 'agent',
    providers: [
      {
        apiKeyVaultId: 'provider:p1',
        baseUrl: 'https://api.example.com/v1',
        enabled: true,
        fetchedModels: [],
        id: 'p1',
        model: 'gpt-4o-mini',
        name: 'Test Provider',
        protocol: 'openai-chat',
        useProxy: false,
      },
    ],
    thinkingEnabled: false,
    version: 1,
  });

  const audits = ref<AiAuditEntry[]>([]);
  const traces = ref([]);

  const runtime = {
    audits,
    clearAuditsAndTraces: vi.fn(() => {
      audits.value = [];
      traces.value = [];
    }),
    deleteProvider: vi.fn(),
    discoverModelsForProvider: vi.fn(async () => []),
    saveProviderApiKey: vi.fn(async (providerId: string, plainKey: string) => {
      await vault.setSecret(`provider:${providerId}`, plainKey.trim());
      const provider = settings.value.providers.find(
        (p) => p.id === providerId,
      );
      if (provider) {
        provider.apiKeyVaultId = `provider:${providerId}`;
        settings.value = { ...settings.value };
      }
    }),
    setConfirmPolicy: vi.fn(),
    settings,
    traces,
    updateSettings: vi.fn(),
    upsertProvider: vi.fn(),
    vault,
    vaultRevision,
  } as unknown as AiRuntimeController;

  return { audits, runtime, vault };
}

describe('Wave 3B AI regression suite (P2-10~P2-13, P3)', () => {
  it('P2-10: workspaceVerifier aligns this.$* and this.state.* wording with usePageContextTemplate', () => {
    const schema = {
      methods: {
        badApis: {
          type: 'JSFunction',
          value:
            'function badApis() { this.$message.success("ok"); this.$form.validate(); this.$notification.open({}); this.$refs.x; this.state.myVar = 1; this.state.$message.info("hi"); this.state.$confirm("ok"); }',
        },
      },
      reactiveRules: [],
      schemas: [{ id: 'root', type: 'page', children: [] }],
      vars: {
        $confirm: null,
        $message: null,
        myVar: 0,
      },
    } as unknown as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    const apiWarning = warnings.find((w) => w.includes('this.$message'));
    expect(apiWarning).toBeTruthy();
    expect(apiWarning).toContain('this.state.$message');
    expect(apiWarning).toContain('this.find(id)');
    expect(apiWarning).toContain('this.$confirm');

    const stateWarning = warnings.find(
      (w) => w.includes('this.state') && w.includes('myVar'),
    );
    expect(stateWarning).toBeTruthy();
    expect(stateWarning).toContain('this.state.$message');
    expect(stateWarning).toContain('this.state.$confirm');
    expect(stateWarning).not.toContain('($message');
    expect(stateWarning).not.toContain('($confirm');

    // upsert_method tool description aligns with P2-10
    const upsertMethodTool = createBuiltinTools({
      getComponentConfig: noopConfig,
      pageSchema: schema,
      pushHistory: vi.fn(),
      setSelectedNode: vi.fn(),
      state: { selectedNode: null },
    }).find((t) => t.name === 'upsert_method');
    expect(upsertMethodTool?.description).toContain('this.state.$message');
    expect(upsertMethodTool?.description).toContain('this.$confirm');
    expect(upsertMethodTool?.description).toContain('this.$notification');
  });

  it('P2-11: promptBuilder & verifier declare active UI framework and dynamic EP gaps', () => {
    expect(normalizeUiLibraryName('antd')).toBe('ant-design-vue');
    expect(normalizeUiLibraryName('elementPlus')).toBe('element-plus');
    expect(normalizeUiLibraryName('ep')).toBe('element-plus');
    expect(normalizeUiLibraryName('unknown')).toBeUndefined();

    const makeConfigs = (types: string[]): ComponentConfigModelRecords => {
      const out: ComponentConfigModelRecords = {};
      for (const type of types) {
        out[type] = {
          component: {} as never,
          config: { attribute: [], event: [] },
          defaultSchema: { label: type, type },
          groupName: '表单',
        };
      }
      return out;
    };

    const epKb = new ComponentKnowledgeBase(
      () => makeConfigs(['input', 'table', 'button']),
      () => 'element-plus',
    );
    const antdKb = new ComponentKnowledgeBase(
      () => makeConfigs(['input', 'table', 'tag', 'alert']),
      () => 'antd',
    );

    for (const mode of ['agent', 'ask', 'schema-patch'] as AiMode[]) {
      const epPrompt = buildSystemPrompt({
        knowledgeBase: epKb,
        mode,
        overview: baseOverview,
      });
      expect(epPrompt).toContain('Element Plus (`element-plus`)');
      for (const missing of ANTD_ONLY_COMPONENT_TYPES) {
        expect(epPrompt).toContain(`\`${missing}\``);
      }

      const antdPrompt = buildSystemPrompt({
        knowledgeBase: antdKb,
        mode,
        overview: baseOverview,
      });
      expect(antdPrompt).toContain('Ant Design Vue (`ant-design-vue`)');
      expect(antdPrompt).not.toContain('严禁生成未注册的 Antd 专属组件');
    }

    // Dynamically disappears when EP registers `tag`
    const epWithTagKb = new ComponentKnowledgeBase(
      () => makeConfigs(['input', 'tag']),
      () => 'element-plus',
    );
    const epWithTagPrompt = buildSystemPrompt({
      knowledgeBase: epWithTagKb,
      mode: 'agent',
      overview: baseOverview,
    });
    expect(epWithTagPrompt).not.toContain('`tag`');
    expect(epWithTagPrompt).toContain('`alert`');

    // Verifier flags missing Antd-only type only when uiLibrary is element-plus and config is absent
    const epSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            { id: 't1', type: 'tag' },
            { id: 'a1', type: 'alert' },
          ],
        },
      ],
    } as unknown as PageSchema;

    const noLibWarnings = verifyWorkspaceSchema(epSchema, noopConfig);
    expect(
      noLibWarnings.some((w) => w.includes('Element Plus 画布中未注册')),
    ).toBe(false);

    const epWarnings = verifyWorkspaceSchema(
      epSchema,
      (type) => (type === 'tag' ? makeConfigs(['tag']).tag : undefined),
      { uiLibrary: 'element-plus' },
    );
    expect(epWarnings.some((w) => w.includes('tag#t1'))).toBe(false);
    expect(
      epWarnings.some(
        (w) =>
          w.includes('alert#a1') && w.includes('Element Plus 画布中未注册'),
      ),
    ).toBe(true);
  });

  it('P2-12 + P3: KeyVault subscription & AiSettingsModal reactive updates + form/a11y attributes', async () => {
    const { runtime, vault } = await createSettingsRuntime(false);
    let notifications = 0;
    const unsubscribe = vault.subscribe(() => {
      notifications += 1;
    });

    const wrapper = mount(AiSettingsModal, {
      props: { runtime },
    });

    // P3: API Key password input inside <form> with id, name, autocomplete
    const keyInput = wrapper.find('input#ai-provider-api-key');
    expect(keyInput.exists()).toBe(true);
    expect(keyInput.attributes('name')).toBe('apiKey');
    expect(keyInput.attributes('autocomplete')).toBe('new-password');
    expect(keyInput.element.closest('form')).not.toBeNull();
    expect(wrapper.find('label[for="ai-provider-api-key"]').exists()).toBe(
      true,
    );

    // Initially unconfigured
    expect(wrapper.text()).toContain('未配置');

    // Save key -> badge updates reactively immediately
    await keyInput.setValue('sk-live-secret-123456');
    const keyForm = keyInput.element.closest('form');
    if (!keyForm) throw new Error('API key form not found');
    keyForm.dispatchEvent(new Event('submit'));
    await vi.waitFor(
      () => {
        expect(notifications).toBeGreaterThan(0);
      },
      { timeout: 5000 },
    );
    await nextTick();
    expect(wrapper.text()).toContain('已加密保存');

    // Direct vault.deleteSecret -> badge reverts reactively immediately
    vault.deleteSecret('provider:p1');
    await nextTick();
    expect(wrapper.text()).toContain('未配置');

    // Switch to vault tab -> verify count reactivity + passphrase <form>/id/name/autocomplete
    const tabs = wrapper.findAll('[role="tab"]');
    await tabs[1].trigger('click');
    await nextTick();
    expect(wrapper.text()).toContain('已托管密钥数：0');

    const passInput = wrapper.find('input#ai-vault-passphrase');
    expect(passInput.exists()).toBe(true);
    expect(passInput.attributes('name')).toBe('passphrase');
    expect(passInput.attributes('autocomplete')).toBe('new-password');
    expect(passInput.element.closest('form')).not.toBeNull();
    expect(wrapper.find('label[for="ai-vault-passphrase"]').exists()).toBe(
      true,
    );

    await vault.setSecret('provider:p1', 'sk-second-key-999999');
    await nextTick();
    expect(wrapper.text()).toContain('已托管密钥数：1');

    vault.clearAll();
    await nextTick();
    expect(wrapper.text()).toContain('已托管密钥数：0');

    // Passphrase lock/unlock notifications
    const beforePass = notifications;
    await vault.enablePassphraseMode('secret-pass-1');
    await nextTick();
    expect(notifications).toBeGreaterThan(beforePass);
    expect(wrapper.text()).toContain('passphrase');

    vault.lock();
    await nextTick();
    expect(wrapper.text()).toContain('保险库已锁定');
    expect(
      wrapper.find('input#ai-vault-passphrase').attributes('autocomplete'),
    ).toBe('current-password');

    const beforeBadUnlock = notifications;
    const okBad = await vault.unlockWithPassphrase('wrong-pass');
    expect(okBad).toBe(false);
    expect(notifications).toBe(beforeBadUnlock);

    const okGood = await vault.unlockWithPassphrase('secret-pass-1');
    expect(okGood).toBe(true);
    await nextTick();
    expect(wrapper.text()).toContain('加密存储已就绪');

    await vault.switchToDeviceKeyMode();
    await nextTick();
    expect(wrapper.text()).toContain('device-key');

    const beforeUnsub = notifications;
    unsubscribe();
    vault.deleteSecret('provider:p1');
    expect(notifications).toBe(beforeUnsub);

    wrapper.unmount();
  });

  it('P2-13 (1): agentHarness records audits and emits tool_finished for all 4 early-return failure paths', async () => {
    const readTool: AiToolDefinition = {
      description: 'Read mock',
      domain: 'overview',
      execute: async () => ({ data: { ok: true }, ok: true }),
      name: 'mock_read',
      parameters: {
        properties: { key: { type: 'string' } },
        required: ['key'],
        type: 'object',
      },
      riskLevel: 'read',
    };

    const { harness, provider, traceCollector } = createHarnessWithScript(
      [
        // Turn 1: JSON.parse failure, unknown/disabled tool, validateArgs failure, valid read #1
        () => [
          {
            toolCall: {
              arguments: '{"apiKey":"custom-secret-value-98765',
              id: 'tc_json',
              name: 'mock_read',
            },
            type: 'tool_call',
          },
          {
            toolCall: {
              arguments: '{}',
              id: 'tc_unknown',
              name: 'nonexistent_tool',
            },
            type: 'tool_call',
          },
          {
            toolCall: {
              arguments: '{}',
              id: 'tc_validate',
              name: 'mock_read',
            },
            type: 'tool_call',
          },
          {
            toolCall: {
              arguments: '{"key":"same"}',
              id: 'tc_ok1',
              name: 'mock_read',
            },
            type: 'tool_call',
          },
          { type: 'done' },
        ],
        // Turn 2: repeatCheck nudge (2nd identical call)
        () => [
          {
            toolCall: {
              arguments: '{"key":"same"}',
              id: 'tc_rep_nudge',
              name: 'mock_read',
            },
            type: 'tool_call',
          },
          { type: 'done' },
        ],
        // Turn 3: repeatCheck pause (3rd identical call)
        () => [
          {
            toolCall: {
              arguments: '{"key":"same"}',
              id: 'tc_rep_pause',
              name: 'mock_read',
            },
            type: 'tool_call',
          },
          { type: 'done' },
        ],
        // Turn 4: 4th identical call triggers repeat pause if threshold is higher
        () => [
          {
            toolCall: {
              arguments: '{"key":"same"}',
              id: 'tc_rep_4',
              name: 'mock_read',
            },
            type: 'tool_call',
          },
          { type: 'done' },
        ],
        () => [{ delta: '结束', type: 'text_delta' }, { type: 'done' }],
      ],
      { extraTools: [readTool] },
    );

    const toolFinishedIds: string[] = [];
    harness.subscribe((evt) => {
      if (evt.type === 'tool_finished') {
        toolFinishedIds.push(evt.entry.toolCallId);
      }
    });

    const result = await harness.runTurn({
      input: '触发失败路径',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });

    const toolMsgs = result.messages.filter((m) => m.role === 'tool');
    const audits = traceCollector.listAudits();
    expect(audits.length).toBe(toolMsgs.length);
    expect(toolFinishedIds.length).toBe(toolMsgs.length);

    const jsonAudit = audits.find((a) => a.toolCallId === 'tc_json');
    expect(jsonAudit?.status).toBe('failed');
    expect(jsonAudit?.argsSummary).toContain('[REDACTED]');
    expect(jsonAudit?.argsSummary).not.toContain('custom-secret-value-98765');
    expect(audits.find((a) => a.toolCallId === 'tc_unknown')?.status).toBe(
      'failed',
    );
    expect(audits.find((a) => a.toolCallId === 'tc_validate')?.status).toBe(
      'failed',
    );
    expect(audits.find((a) => a.toolCallId === 'tc_ok1')?.status).toBe(
      'succeeded',
    );
  });

  it('P2-13 (1b): repeatCheck nudge and pause paths record failed audits', async () => {
    const readTool: AiToolDefinition = {
      description: 'Read mock',
      domain: 'overview',
      execute: async () => ({ data: { ok: true }, ok: true }),
      name: 'repeat_read',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'read',
    };

    const repeatedCall = (id: string): ProviderStreamEvent[] => [
      {
        toolCall: { arguments: '{}', id, name: 'repeat_read' },
        type: 'tool_call',
      },
      { type: 'done' },
    ];

    const { harness, provider, traceCollector } = createHarnessWithScript(
      [
        () => repeatedCall('r1'),
        () => repeatedCall('r2'),
        () => repeatedCall('r3'),
        () => repeatedCall('r4'),
        () => repeatedCall('r5'),
        () => repeatedCall('r6'),
        () => [{ delta: '停止', type: 'text_delta' }, { type: 'done' }],
      ],
      { extraTools: [readTool] },
    );

    const result = await harness.runTurn({
      input: '反复调用同一工具',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });

    const toolMsgs = result.messages.filter((m) => m.role === 'tool');
    const audits = traceCollector.listAudits();
    expect(audits.length).toBe(toolMsgs.length);
    const failedRepeatAudits = audits.filter((a) => a.status === 'failed');
    expect(failedRepeatAudits.length).toBeGreaterThanOrEqual(2);
    expect(result.trace.stopReason).toBe('loop_detected');
    // TraceCollector.recordAudit 使用 unshift，最新一条（pause）在 audits[0]
    expect(audits[0]?.status).toBe('failed');
  });

  it('P2-13 (2 & 3): AiTurnSteps distinguishes 0ms errors from skipped & AiTraceDrawer renders audit metadata', async () => {
    const steps: TurnStep[] = [
      {
        id: 's_err',
        message: {
          content: '{"ok":false,"error":"bad json"}',
          createdAt: 1,
          id: 'm1',
          role: 'tool',
          toolCallId: 'c1',
          toolDurationMs: 0,
          toolError: true,
          toolName: 'add_node',
        },
        rejected: false,
        rejectedWithNote: false,
        type: 'tool',
      },
      {
        id: 's_rej',
        message: {
          content: '{"ok":false,"rejected":true}',
          createdAt: 2,
          id: 'm2',
          role: 'tool',
          toolCallId: 'c2',
          toolDurationMs: 0,
          toolError: true,
          toolName: 'delete_node',
        },
        rejected: true,
        rejectedWithNote: false,
        type: 'tool',
      },
    ];

    const turnWrapper = mount(AiTurnSteps, {
      props: {
        stats: {
          hasError: true,
          hasReasoning: false,
          latestLabel: '添加节点',
          narrationCount: 0,
          reasoningCount: 0,
          reasoningImplicit: false,
          rejectedCount: 1,
          rejectedWithNoteCount: 0,
          toolCount: 2,
          totalMs: 0,
        },
        steps,
      },
    });

    await turnWrapper.find('.ai-run-steps__head').trigger('click');
    const stepRows = turnWrapper.findAll('.ai-step');
    expect(stepRows).toHaveLength(2);
    // 0ms error displays 失败 badge & 0ms with is-error class (NOT —)
    expect(stepRows[0].text()).toContain('失败');
    expect(stepRows[0].find('.ai-step__time').text()).toBe('0ms');
    expect(stepRows[0].find('.ai-step__time').classes()).toContain('is-error');
    // 0ms rejected displays 已拒绝 & — (NOT 失败)
    expect(stepRows[1].text()).toContain('已拒绝');
    expect(stepRows[1].text()).not.toContain('失败');
    expect(stepRows[1].find('.ai-step__time').text()).toBe('—');
    turnWrapper.unmount();

    const { audits, runtime } = await createSettingsRuntime(false);
    audits.value = [
      {
        approval: 'allowed-user',
        approvalWaitMs: 123,
        argsSummary: '{"id":"n1"}',
        durationMs: 4,
        id: 'a1',
        mode: 'agent',
        riskLevel: 'destructive',
        status: 'succeeded',
        timestamp: Date.now(),
        toolCallId: 'tc1',
        toolName: 'delete_node',
      },
    ];
    const traceWrapper = mount(AiTraceDrawer, {
      props: { runtime },
    });
    const tabs = traceWrapper.findAll('[role="tab"]');
    await tabs[1].trigger('click');
    await nextTick();
    const auditText = traceWrapper.text();
    expect(auditText).toContain('destructive');
    expect(auditText).toContain('mode: agent');
    expect(auditText).toContain('approval: allowed-user');
    expect(auditText).toContain('wait: 123ms');
    traceWrapper.unmount();
  });

  it('P3: update_plan supports merge/replace and defaults to merge on resume', () => {
    const bridge = {
      getComponentConfig: noopConfig,
      pageSchema: {
        schemas: [{ id: 'root', type: 'page', children: [] }],
      },
      pushHistory: vi.fn(),
      setSelectedNode: vi.fn(),
      state: { selectedNode: null },
    };
    const updatePlanTool = createBuiltinTools(bridge).find(
      (t) => t.name === 'update_plan',
    );
    if (!updatePlanTool) throw new Error('update_plan tool not found');

    let currentPlan: HarnessPlanStep[] = [
      { id: 's1', note: 'done early', status: 'completed', title: '步骤1' },
      { id: 's2', status: 'pending', title: '步骤2' },
      { id: 's3', status: 'pending', title: '步骤3' },
    ];
    const makeCtx = (isResume = false): AiToolExecutionContext => ({
      getOverview: () => baseOverview,
      getPageSchema: () => bridge.pageSchema,
      getPlan: () => currentPlan,
      getSelectedNode: () => null,
      isResume,
      knowledgeBase: new ComponentKnowledgeBase(() => ({})),
      mode: 'agent',
      onUpdatePlan: (steps) => {
        currentPlan = steps;
      },
      signal: new AbortController().signal,
    });

    // Resume without explicit mode defaults to merge and preserves untouched steps
    updatePlanTool.execute(
      { steps: [{ id: 's2', status: 'completed', title: '步骤2' }] },
      makeCtx(true),
    );
    expect(currentPlan).toHaveLength(3);
    expect(currentPlan[0]).toEqual({
      id: 's1',
      note: 'done early',
      status: 'completed',
      title: '步骤1',
    });
    expect(currentPlan[1].status).toBe('completed');
    expect(currentPlan[2].status).toBe('pending');

    // Merge with omitted title/status preserves previous title and status
    updatePlanTool.execute(
      {
        mode: 'merge',
        steps: [{ id: 's2', note: 'waiting review' }],
      },
      makeCtx(false),
    );
    expect(currentPlan[1]).toEqual({
      id: 's2',
      note: 'waiting review',
      status: 'completed',
      title: '步骤2',
    });

    updatePlanTool.execute(
      {
        mode: 'merge',
        steps: [{ id: 's2', status: 'blocked' }],
      },
      makeCtx(false),
    );
    expect(currentPlan[1]).toEqual({
      id: 's2',
      note: 'waiting review',
      status: 'blocked',
      title: '步骤2',
    });

    // Explicit merge matches by title when id is omitted and appends new step
    updatePlanTool.execute(
      {
        mode: 'merge',
        steps: [
          { status: 'completed', title: '步骤3' },
          { status: 'pending', title: '步骤4' },
        ],
      },
      makeCtx(false),
    );
    expect(currentPlan).toHaveLength(4);
    expect(currentPlan[2].id).toBe('s3');
    expect(currentPlan[2].status).toBe('completed');
    expect(currentPlan[3].title).toBe('步骤4');

    // Non-resume without mode replaces cleanly
    updatePlanTool.execute(
      { steps: [{ id: 'n1', status: 'in_progress', title: '新计划' }] },
      makeCtx(false),
    );
    expect(currentPlan).toHaveLength(1);
    expect(currentPlan[0].id).toBe('n1');
  });

  it('P2-13 (4): AiAssistantDrawer Escape denies pendingApproval without closing drawer', async () => {
    const resolveApproval = vi.fn();
    const resolveDecision = vi.fn();
    const closeDrawer = vi.fn();
    const isOpen = ref(true);
    const pendingApproval = ref<null | { id: string }>({ id: 'appr_1' });
    const pendingDecision = ref<null | { id: string }>(null);
    const harnessStatus = ref('awaiting_approval');
    const settings = ref({
      activeModel: 'm1',
      activeProviderId: 'p1',
      confirmPolicy: 'ask-destructive',
      disabledTools: [],
      mcpServers: [],
      mode: 'agent',
      providers: [],
      thinkingEnabled: false,
    });
    const activeConversation = computed(() => ({
      id: 'c1',
      messages: [],
      mode: 'agent',
      title: 'test',
      updatedAt: 0,
    }));

    const designerSpy = vi
      .spyOn(hooksMod, 'useDesignerContext')
      .mockReturnValue({
        importSchema: vi.fn(),
        pageSchema: { schemas: [{ id: 'root', type: 'page', children: [] }] },
        preview: vi.fn(),
        revoke: { push: vi.fn(), redo: vi.fn(), undo: vi.fn() },
        setSelectedNode: vi.fn(),
        state: { selectedNode: null },
      } as unknown as ReturnType<typeof hooksMod.useDesignerContext>);
    const pageManagerSpy = vi
      .spyOn(hooksMod, 'usePageManager')
      .mockReturnValue(
        {} as unknown as ReturnType<typeof hooksMod.usePageManager>,
      );
    let lockedFlag = false;
    const vaultRevision = ref(0);
    const runtimeSpy = vi.spyOn(runtimeMod, 'createAiRuntime').mockReturnValue({
      activeConversation,
      activeProvider: computed(() => undefined),
      availableCheckpointIds: ref(new Set()),
      closeDrawer,
      composerFocusRequestId: ref(0),
      consumePendingComposerAttachments: () => [],
      contextPressure: ref(null),
      conversations: ref([]),
      createConversation: vi.fn(),
      disabledSkillIds: ref([]),
      effectiveTools: computed(() => []),
      harnessStatus,
      isOpen,
      knowledgeBase: new ComponentKnowledgeBase(() => ({})),
      lastError: ref(null),
      liveNotice: ref(null),
      pausedRun: ref(null),
      pendingApproval,
      pendingComposerAttachments: ref([]),
      pendingDecision,
      planSteps: ref([]),
      queuedInputs: ref([]),
      resolveApproval,
      resolveDecision,
      settings,
      skills: ref([]),
      storageWarning: ref(null),
      vault: { hasSecret: () => false, isLocked: () => lockedFlag },
      vaultRevision,
    } as unknown as ReturnType<typeof runtimeMod.createAiRuntime>);

    try {
      const drawerWrapper = mount(AiAssistantDrawer, {
        global: {
          stubs: {
            AiChatComposer: {
              name: 'AiChatComposer',
              props: ['vaultLocked'],
              template:
                '<div class="stub-composer" :data-locked="vaultLocked" />',
            },
            AiMessageList: true,
            AiPlanBar: true,
            AiSettingsModal: true,
            AiToolsDrawer: true,
            AiTraceDrawer: true,
          },
        },
      });

      // Reactive vault-locked prop updates on vaultRevision change
      expect(
        drawerWrapper.find('.stub-composer').attributes('data-locked'),
      ).toBe('false');
      lockedFlag = true;
      vaultRevision.value += 1;
      await nextTick();
      expect(
        drawerWrapper.find('.stub-composer').attributes('data-locked'),
      ).toBe('true');

      // Opening subView overlay means Escape closes subView first instead of denying hidden pendingApproval
      await drawerWrapper
        .find('button[aria-label="模型与加密设置"]')
        .trigger('click');
      await nextTick();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await nextTick();
      expect(resolveApproval).not.toHaveBeenCalled();
      expect(closeDrawer).not.toHaveBeenCalled();

      // With subView closed, Escape denies pendingApproval without closing drawer
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await nextTick();

      expect(resolveApproval).toHaveBeenCalledTimes(1);
      expect(resolveApproval).toHaveBeenCalledWith('deny');
      expect(resolveDecision).not.toHaveBeenCalled();
      expect(closeDrawer).not.toHaveBeenCalled();

      drawerWrapper.unmount();

      // AiMessageList deny-note input consumes Escape and stops propagation instead of triggering global deny
      const msgWrapper = mount(AiMessageList, {
        attachTo: document.body,
        props: {
          availableCheckpointIds: new Set<string>(),
          isBusy: true,
          messages: [],
          pausedRun: null,
          pendingApproval: {
            args: {},
            id: 'appr_note',
            impact: {
              details: ['删除 node_1'],
              headline: '删除节点',
              riskLevel: 'destructive',
            },
            toolCallId: 'tc_note',
            toolName: 'delete_node',
          },
          pendingDecision: null,
        },
      });
      const altBtn = msgWrapper
        .findAll('button')
        .find((b) => b.text().includes('改方案'));
      if (!altBtn) throw new Error('改方案 button not found');
      await altBtn.trigger('click');
      await nextTick();
      const noteInput = msgWrapper.find('input.ai-approval__deny-input');
      expect(noteInput.exists()).toBe(true);
      const bubbleSpy = vi.fn();
      window.addEventListener('keydown', bubbleSpy);
      try {
        await noteInput.trigger('keydown', { key: 'Escape' });
        await nextTick();
      } finally {
        window.removeEventListener('keydown', bubbleSpy);
      }
      expect(bubbleSpy).not.toHaveBeenCalled();
      expect(msgWrapper.emitted('resolveApproval')).toBeUndefined();
      expect(msgWrapper.find('input.ai-approval__deny-input').exists()).toBe(
        false,
      );
      msgWrapper.unmount();
    } finally {
      designerSpy.mockRestore();
      pageManagerSpy.mockRestore();
      runtimeSpy.mockRestore();
    }
  });
});
