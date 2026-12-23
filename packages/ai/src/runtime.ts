import type { PluginManager } from '@aigen-designer/manager';
import type {
  AgentStopReason,
  AiAssistantOptions,
  AiAuditEntry,
  AiCompactionState,
  AiConfirmPolicy,
  AiContextAttachment,
  AiContextPressure,
  AiMode,
  AiProviderConfig,
  AiQueuedInput,
  AiSchemaPatchProposal,
  CanonicalMessage,
  DiscoveredModel,
  HarnessCheckpoint,
  HarnessPlanStep,
  HarnessRunTrace,
  SkillDefinition,
  UserDecisionRequest,
  UserDecisionResponse,
} from '@aigen-designer/types';

import type {
  ApprovalOutcome,
  ApprovalRequest,
  ApprovalResponse,
  HarnessHooks,
  HarnessStatus,
} from './harness/types';
import type { NodeCopilotProposal } from './patch/nodeCopilot';
import type { SkillStoreOperationResult } from './skills/types';
import type { PersistedAiSettings } from './storage/configStore';
import type { AiConversation } from './storage/conversationStore';
import type { DesignerHostBridge } from './tools/builtinTools';
import type {
  ExternalMcpServerConfig,
  ExternalMcpServerState,
} from './tools/externalMcpAdapter';
import type { AiToolDefinition } from './tools/toolRegistry';

import { computed, ref } from 'vue';

import { deepClone } from '@aigen-designer/utils';

import { ComponentKnowledgeBase } from './context/componentKnowledge';
import { sanitizeMessagesForRequest } from './context/messageSanitizer';
import { AgentHarness } from './harness/agentHarness';
import { CheckpointManager } from './harness/checkpointManager';
import { formatCompactCount } from './harness/loopGuard';
import { PermissionEngine } from './harness/permissionEngine';
import { TraceCollector } from './harness/traceCollector';
import {
  buildNodeCopilotPrompt,
  parseNodeCopilotOutput,
  replaceNodeInPageSchema,
} from './patch/nodeCopilot';
import { resolveModelLimits } from './providers/modelLimits';
import { createDefaultProviderRegistry } from './providers/registry';
import { KeyVault } from './security/keyVault';
import { BUILTIN_SKILLS } from './skills/builtin';
import { SkillRegistry } from './skills/skillRegistry';
import { SkillStore } from './skills/skillStore';
import { createSkillTools } from './skills/skillTools';
import { createUiUxProMaxTools } from './skills/uiUxProMax/index';
import { defaultCheckpointStore } from './storage/checkpointStore';
import { loadAiSettings, saveAiSettings } from './storage/configStore';
import {
  createEmptyConversation,
  loadConversations,
  saveConversations,
} from './storage/conversationStore';
import { computePageOverview, createBuiltinTools } from './tools/builtinTools';
import { createHttpMcpClientAdapter } from './tools/externalMcpAdapter';
import { ToolRegistry } from './tools/toolRegistry';

export interface AiRuntimeOptions extends AiAssistantOptions {
  /** 可选 Harness 生命周期钩子 */
  hooks?: HarnessHooks;
}

export interface AiRuntimeController {
  acceptNodeCopilot: () => void;
  activeConversation: import('vue').ComputedRef<AiConversation>;
  activeProvider: import('vue').ComputedRef<AiProviderConfig | undefined>;
  addMcpServer: (config: ExternalMcpServerConfig) => Promise<void>;
  applyPatchProposal: (messageId: string) => void;
  audits: import('vue').Ref<AiAuditEntry[]>;
  availableCheckpointIds: import('vue').Ref<Set<string>>;
  cancelQueuedMessage: (id: string) => boolean;
  checkpoints: CheckpointManager;
  clearAuditsAndTraces: () => void;
  closeDrawer: () => void;
  closeNodeCopilot: () => void;
  compactAndResume: () => Promise<void>;
  compactConversation: () => Promise<boolean>;
  connectMcpServer: (serverId: string) => Promise<void>;
  contextPressure: import('vue').Ref<AiContextPressure | null>;
  conversations: import('vue').Ref<AiConversation[]>;
  createConversation: () => void;
  deleteConversation: (id: string) => void;
  deleteProvider: (id: string) => void;
  disabledSkillIds: import('vue').Ref<string[]>;
  disabledTools: import('vue').Ref<string[]>;
  disconnectMcpServer: (serverId: string) => Promise<void>;
  discoverModelsForProvider: (
    provider: AiProviderConfig,
  ) => Promise<DiscoveredModel[]>;
  dismissLiveNotice: () => void;
  dismissPausedRun: () => void;
  dismissStorageWarning: () => void;
  effectiveTools: import('vue').ComputedRef<AiToolDefinition[]>;
  exportSkillMarkdown: (id: string) => null | string;
  followupMessage: (
    text: string,
    attachments?: AiContextAttachment[],
  ) => AiQueuedInput | null;
  getSkills: () => SkillDefinition[];
  getToolDisabledReason: (tool: AiToolDefinition) => null | string;
  harnessStatus: import('vue').Ref<HarnessStatus>;
  importSkillMarkdown: (raw: string) => SkillStoreOperationResult;
  isOpen: import('vue').Ref<boolean>;
  isSkillEnabled: (id: string) => boolean;
  isToolEffectivelyEnabled: (tool: AiToolDefinition) => boolean;
  knowledgeBase: ComponentKnowledgeBase;
  lastError: import('vue').Ref<null | string>;
  liveNotice: import('vue').Ref<null | string>;
  mcpStates: import('vue').Ref<ExternalMcpServerState[]>;
  nodeCopilotBusy: import('vue').Ref<boolean>;
  nodeCopilotError: import('vue').Ref<null | string>;
  nodeCopilotProposal: import('vue').Ref<NodeCopilotProposal | null>;
  nodeCopilotTargetId: import('vue').Ref<null | string>;
  openDrawer: () => void;
  openNodeCopilot: (nodeId: string) => void;
  pausedRun: import('vue').Ref<null | {
    reason: AgentStopReason;
    summary: string;
  }>;
  pendingApproval: import('vue').Ref<ApprovalRequest | null>;
  pendingDecision: import('vue').Ref<null | UserDecisionRequest>;
  permissions: PermissionEngine;
  planSteps: import('vue').Ref<HarnessPlanStep[]>;
  previewNodeCopilot: () => void;
  previewPatchProposal: (messageId: string) => void;
  queuedInputs: import('vue').Ref<AiQueuedInput[]>;
  rejectNodeCopilot: () => void;
  rejectPatchProposal: (messageId: string) => void;
  removeMcpServer: (serverId: string) => Promise<void>;
  removeUserSkill: (id: string) => boolean;
  resolveApproval: (decision: ApprovalResponse, note?: string) => void;
  resolveDecision: (response: UserDecisionResponse) => void;
  restoreCheckpoint: (checkpointId: string) => Promise<boolean>;
  resumeRun: () => Promise<void>;
  runNodeCopilot: (instruction: string) => Promise<void>;
  saveProviderApiKey: (providerId: string, plainKey: string) => Promise<void>;
  sendMessage: (
    text: string,
    contextAttachments?: AiContextAttachment[],
  ) => Promise<void>;
  setConfirmPolicy: (policy: AiConfirmPolicy) => void;
  setMode: (mode: AiMode) => void;
  setSkillEnabled: (id: string, enabled: boolean) => void;
  setThinkingEnabled: (enabled: boolean) => void;
  settings: import('vue').Ref<PersistedAiSettings>;
  setToolEnabled: (name: string, enabled: boolean) => void;
  skillRegistry: SkillRegistry;
  skills: import('vue').Ref<SkillDefinition[]>;
  steerMessage: (
    text: string,
    attachments?: AiContextAttachment[],
  ) => AiQueuedInput | null;
  stopRun: () => void;
  storageWarning: import('vue').Ref<null | string>;
  switchConversation: (id: string) => void;
  toggleDrawer: () => void;
  toolRegistry: ToolRegistry;
  traces: import('vue').Ref<HarnessRunTrace[]>;
  updateSettings: (patch: Partial<PersistedAiSettings>) => void;
  upsertProvider: (provider: AiProviderConfig) => void;
  upsertUserSkill: (skill: SkillDefinition) => SkillStoreOperationResult;
  vault: KeyVault;
}

let activeRuntime: AiRuntimeController | null = null;
let installedOptions: AiRuntimeOptions = {};

export function setInstalledAiOptions(options: AiRuntimeOptions): void {
  installedOptions = { ...options };
}

export function getInstalledAiOptions(): AiRuntimeOptions {
  return installedOptions;
}

export function getAiRuntime(): AiRuntimeController | null {
  return activeRuntime;
}

export function createAiRuntime(
  pluginManager: PluginManager,
  host: {
    applyVarsSchema?: (vars?: Record<string, unknown>) => void;
    evaluateAllRules?: () => void;
    importSchema: (
      schema: import('@aigen-designer/types').PageSchema,
      options?: { historyLabel?: string; immediateHistory?: boolean },
    ) => void;
    pageSchema: import('@aigen-designer/types').PageSchema;
    preview?: () => void;
    pushHistory: (label: string, immediate?: boolean) => void;
    redo?: () => boolean;
    setPageMethods?: (
      methods: import('@aigen-designer/types').PageSchema['methods'],
      isRun?: boolean,
    ) => void;
    setSelectedNode: (
      schema?: import('@aigen-designer/types').ComponentSchema,
    ) => void;
    state: {
      selectedNode: import('@aigen-designer/types').ComponentSchema | null;
    };
    undo?: () => boolean;
  },
  options: AiRuntimeOptions = installedOptions,
): AiRuntimeController {
  const vault = new KeyVault({ externalKms: options.externalKms });
  const providerRegistry = createDefaultProviderRegistry();
  const initialSettings = loadAiSettings(options.proxyUrl ?? '');
  if (options.defaultMode) initialSettings.mode = options.defaultMode;
  if (options.confirmPolicy)
    initialSettings.confirmPolicy = options.confirmPolicy;

  const settings = ref<PersistedAiSettings>(initialSettings);
  const isOpen = ref(Boolean(options.defaultOpen));
  const lastError = ref<null | string>(null);
  const liveNotice = ref<null | string>(null);
  const storageWarning = ref<null | string>(null);
  const contextPressure = ref<AiContextPressure | null>(null);
  const queuedInputs = ref<AiQueuedInput[]>([]);
  const harnessStatus = ref<HarnessStatus>('idle');
  const planSteps = ref<HarnessPlanStep[]>([]);
  const pausedRun = ref<null | { reason: AgentStopReason; summary: string }>(
    null,
  );
  const pendingApproval = ref<ApprovalRequest | null>(null);
  const pendingDecision = ref<null | UserDecisionRequest>(null);
  const traces = ref<HarnessRunTrace[]>([]);
  const audits = ref<AiAuditEntry[]>([]);
  const disabledTools = ref<string[]>([...initialSettings.disabledTools]);
  const nodeCopilotTargetId = ref<null | string>(null);
  const nodeCopilotProposal = ref<NodeCopilotProposal | null>(null);
  const nodeCopilotBusy = ref(false);
  const nodeCopilotError = ref<null | string>(null);
  let liveNoticeTimer: null | ReturnType<typeof setTimeout> = null;

  function showLiveNotice(text: string, ttlMs = 5000): void {
    liveNotice.value = text;
    if (liveNoticeTimer) {
      clearTimeout(liveNoticeTimer);
      liveNoticeTimer = null;
    }
    if (ttlMs > 0) {
      liveNoticeTimer = setTimeout(() => {
        if (liveNotice.value === text) {
          liveNotice.value = null;
        }
        liveNoticeTimer = null;
      }, ttlMs);
    }
  }

  function dismissLiveNotice(): void {
    if (liveNoticeTimer) {
      clearTimeout(liveNoticeTimer);
      liveNoticeTimer = null;
    }
    liveNotice.value = null;
  }

  function dismissStorageWarning(): void {
    storageWarning.value = null;
  }

  const mcpAdapter = createHttpMcpClientAdapter();
  const mcpStates = ref<ExternalMcpServerState[]>(
    (initialSettings.mcpServers ?? []).map((config) => ({
      config,
      status: 'disconnected',
      toolNames: [],
    })),
  );

  let approvalResolver: ((outcome: ApprovalOutcome) => void) | null = null;
  let decisionResolver: ((response: UserDecisionResponse) => void) | null =
    null;
  let activeHarness: AgentHarness | null = null;
  const previewRollbackMap = new Map<
    string,
    import('@aigen-designer/types').PageSchema
  >();

  const bridge: DesignerHostBridge = {
    applyVarsSchema: host.applyVarsSchema,
    evaluateAllRules: host.evaluateAllRules,
    getComponentConfig: (type) => pluginManager.component.getConfigByType(type),
    pageSchema: host.pageSchema,
    preview: host.preview,
    pushHistory: host.pushHistory,
    redo: host.redo,
    setActiveActivitybar: (id) => pluginManager.panel.setActiveActivitybar(id),
    setActiveRightSidebar: (id) =>
      pluginManager.panel.setActiveRightSidebar(id),
    setPageMethods: host.setPageMethods,
    setSelectedNode: host.setSelectedNode,
    state: host.state,
    undo: host.undo,
  };

  const knowledgeBase = new ComponentKnowledgeBase(() =>
    pluginManager.component.getComponentConfigs(),
  );
  const skillRegistry = new SkillRegistry({
    builtinSkills: BUILTIN_SKILLS,
    hostSkills: options.skills,
    store: new SkillStore(),
  });
  const skills = ref<SkillDefinition[]>(skillRegistry.list());
  const disabledSkillIds = ref<string[]>(
    skillRegistry.snapshot().disabledSkillIds,
  );
  skillRegistry.subscribe((snap) => {
    skills.value = snap.effectiveSkills;
    disabledSkillIds.value = snap.disabledSkillIds;
  });

  const toolRegistry = new ToolRegistry();
  toolRegistry.setSkillEnabledResolver((skillId) =>
    skillRegistry.isEnabled(skillId),
  );
  toolRegistry.registerAll(createBuiltinTools(bridge));
  toolRegistry.registerAll(createSkillTools());
  toolRegistry.registerAll(createUiUxProMaxTools());
  toolRegistry.setDisabledNames(initialSettings.disabledTools);

  const permissions = new PermissionEngine(initialSettings.confirmPolicy);
  const checkpoints = new CheckpointManager();
  const availableCheckpointIds = ref<Set<string>>(new Set());
  const sessionCheckpointConvMap = new Map<string, string>();
  let checkpointHydrateSeq = 0;

  function hydrateCheckpointIds(convId: string): void {
    const seq = ++checkpointHydrateSeq;
    const localIds = new Set<string>();
    for (const [ckptId, ownerConvId] of sessionCheckpointConvMap.entries()) {
      if (ownerConvId === convId && checkpoints.get(ckptId)) {
        localIds.add(ckptId);
      }
    }
    availableCheckpointIds.value = localIds;

    void defaultCheckpointStore
      .listByConversation(convId)
      .then((persistedList) => {
        if (
          seq !== checkpointHydrateSeq ||
          // eslint-disable-next-line no-use-before-define -- checked asynchronously after setup completes
          activeConversationId.value !== convId
        ) {
          return;
        }
        const merged = new Set<string>(availableCheckpointIds.value);
        for (const item of persistedList) {
          merged.add(item.id);
        }
        availableCheckpointIds.value = merged;
      })
      .catch((error) => {
        console.warn('[ai-runtime] 恢复检查点索引失败:', error);
      });
  }

  const traceCollector = new TraceCollector((entry) => {
    audits.value = traceCollector.listAudits();
    options.onAuditEvent?.(entry);
  });

  const TAB_SESSION_STORAGE_KEY = 'aigen-ai-active-conv-tab-v1';
  const readTabActiveConvId = (): null | string => {
    try {
      return (
        globalThis.sessionStorage?.getItem(TAB_SESSION_STORAGE_KEY) ?? null
      );
    } catch {
      return null;
    }
  };
  const writeTabActiveConvId = (id: string): void => {
    try {
      globalThis.sessionStorage?.setItem(TAB_SESSION_STORAGE_KEY, id);
    } catch {
      // 忽略受限存储异常
    }
  };

  const loadedConvs = loadConversations();
  const tabConvId = readTabActiveConvId();
  const existingTabConv = tabConvId
    ? loadedConvs.find((c) => c.id === tabConvId)
    : undefined;
  // 标签页级会话隔离：新标签页默认启动干净空会话，历史会话仍可通过历史面板按需切换
  const initialConvs = existingTabConv
    ? loadedConvs
    : [createEmptyConversation(initialSettings.mode), ...loadedConvs];
  const conversations = ref<AiConversation[]>(initialConvs);
  const activeConversationId = ref(
    existingTabConv ? existingTabConv.id : initialConvs[0].id,
  );
  writeTabActiveConvId(activeConversationId.value);
  hydrateCheckpointIds(activeConversationId.value);

  const activeConversation = computed(
    () =>
      conversations.value.find((c) => c.id === activeConversationId.value) ??
      conversations.value[0],
  );

  const activeProvider = computed(() =>
    settings.value.providers.find(
      (p) => p.id === settings.value.activeProviderId,
    ),
  );

  const harness = new AgentHarness({
    budget: options.budget,
    checkpoints,
    dataDictionary: options.dataDictionary,
    enableLlmCompaction: true,
    getComponentConfig: bridge.getComponentConfig,
    getOverview: () => computePageOverview(bridge),
    getPageSchema: () => host.pageSchema,
    getSelectedNode: () => host.state.selectedNode,
    hooks: options.hooks,
    knowledgeBase,
    ...(options.maxToolRounds === undefined
      ? {}
      : { maxToolRounds: options.maxToolRounds }),
    permissions,
    providerRegistry,
    requestApproval(request, signal) {
      return new Promise<ApprovalOutcome>((resolve) => {
        pendingApproval.value = request;
        approvalResolver = (outcome) => {
          pendingApproval.value = null;
          approvalResolver = null;
          resolve(outcome);
        };
        signal.addEventListener(
          'abort',
          () => {
            if (approvalResolver) {
              approvalResolver({ decision: 'deny' });
            }
          },
          { once: true },
        );
      });
    },
    requestUserInput(request, signal) {
      return new Promise<UserDecisionResponse>((resolve) => {
        pendingDecision.value = request;
        decisionResolver = (response) => {
          pendingDecision.value = null;
          decisionResolver = null;
          resolve(response);
        };
        signal.addEventListener(
          'abort',
          () => {
            if (decisionResolver) {
              decisionResolver({ action: 'cancel', answers: {} });
            }
          },
          { once: true },
        );
      });
    },
    skillRegistry,
    toolRegistry,
    toolTimeoutMs: options.toolTimeoutMs ?? 15_000,
    traceCollector,
  });
  activeHarness = harness;

  function persistConversations(): boolean {
    const ok = saveConversations(conversations.value, {
      activeConversationId: activeConversationId.value,
      onSaveError: (err) => {
        storageWarning.value = `会话保存失败（本地空间不足）：${err.message}`;
      },
    });
    if (ok) {
      storageWarning.value = null;
    }
    return ok;
  }

  harness.subscribe((evt) => {
    const conv = activeConversation.value;
    switch (evt.type) {
      case 'checkpoint_created': {
        const ckpt = evt.checkpoint;
        const convId = activeConversationId.value;
        sessionCheckpointConvMap.set(ckpt.id, convId);
        const nextIds = new Set(availableCheckpointIds.value);
        nextIds.add(ckpt.id);
        availableCheckpointIds.value = nextIds;

        void defaultCheckpointStore
          .save({
            conversationId: convId,
            createdAt: ckpt.createdAt,
            id: ckpt.id,
            label: ckpt.label,
            schema: ckpt.snapshot,
          })
          .catch((error) => {
            console.warn('[ai-runtime] 持久化检查点失败:', error);
          });

        break;
      }
      case 'compaction_state': {
        conv.compactionState = evt.state as AiCompactionState;
        conv.updatedAt = Date.now();
        persistConversations();

        break;
      }
      case 'compaction_triggered': {
        const savedSuffix =
          evt.savedTokens > 0
            ? `（释放约 ${formatCompactCount(evt.savedTokens)} tokens）`
            : '';
        showLiveNotice(
          `已自动压缩 ${evt.droppedCount} 条历史消息${savedSuffix}`,
        );

        break;
      }
      case 'context_pressure': {
        contextPressure.value = evt.pressure;

        break;
      }
      case 'error': {
        lastError.value = evt.message;

        break;
      }
      case 'loop_nudge': {
        showLiveNotice(evt.message, 6000);

        break;
      }
      case 'message_added': {
        conv.messages.push(evt.message);

        break;
      }
      case 'message_updated': {
        const idx = conv.messages.findIndex((m) => m.id === evt.message.id);
        if (idx !== -1) conv.messages[idx] = { ...evt.message };

        break;
      }
      case 'plan_updated': {
        planSteps.value = evt.steps;

        break;
      }
      case 'queue_updated': {
        queuedInputs.value = [...evt.items];

        break;
      }
      case 'reasoning_delta': {
        const msg = conv.messages.find((m) => m.id === evt.messageId);
        if (msg) msg.reasoningContent = (msg.reasoningContent ?? '') + evt.text;

        break;
      }
      case 'run_finished': {
        traces.value = traceCollector.listTraces();
        audits.value = traceCollector.listAudits();
        conv.updatedAt = Date.now();
        persistConversations();

        break;
      }
      case 'run_paused': {
        pausedRun.value = { reason: evt.reason, summary: evt.summary };

        break;
      }
      case 'skill_loaded': {
        showLiveNotice(
          evt.mode === 'pinned'
            ? `已置顶技能：${evt.skillId}`
            : `已加载技能：${evt.skillId}`,
          3500,
        );

        break;
      }
      case 'status_changed': {
        harnessStatus.value = evt.status;

        break;
      }
      case 'text_delta': {
        const msg = conv.messages.find((m) => m.id === evt.messageId);
        if (msg) msg.content += evt.text;

        break;
      }
      case 'verification_result': {
        if (evt.warnings.length > 0) {
          showLiveNotice(`自检提示：发现 ${evt.warnings.length} 项警告`, 6000);
        }

        break;
      }
      // No default
    }
  });

  function persistSettings() {
    saveAiSettings(settings.value);
  }

  function updateSettings(patch: Partial<PersistedAiSettings>) {
    settings.value = { ...settings.value, ...patch };
    persistSettings();
  }

  function upsertProvider(provider: AiProviderConfig) {
    const idx = settings.value.providers.findIndex((p) => p.id === provider.id);
    if (idx === -1) {
      settings.value.providers.push({ ...provider });
    } else {
      settings.value.providers[idx] = { ...provider };
    }
    persistSettings();
  }

  function deleteProvider(id: string) {
    settings.value.providers = settings.value.providers.filter(
      (p) => p.id !== id,
    );
    vault.deleteSecret(`provider:${id}`);
    if (settings.value.activeProviderId === id) {
      const next = settings.value.providers[0];
      settings.value.activeProviderId = next?.id ?? '';
      settings.value.activeModel = next?.model ?? '';
    }
    persistSettings();
  }

  async function saveProviderApiKey(providerId: string, plainKey: string) {
    const cleanedKey = plainKey.trim().replace(/^Bearer\s+/i, '');
    await vault.setSecret(`provider:${providerId}`, cleanedKey);
    const provider = settings.value.providers.find((p) => p.id === providerId);
    if (provider) {
      provider.apiKeyVaultId = `provider:${providerId}`;
      settings.value = { ...settings.value };
      persistSettings();
    }
  }

  async function resolveRuntimeProvider(
    provider: AiProviderConfig,
  ): Promise<AiProviderConfig> {
    const vaultId = provider.apiKeyVaultId ?? `provider:${provider.id}`;
    const apiKey = await vault.getSecret(vaultId);
    return { ...provider, apiKey };
  }

  async function discoverModelsForProvider(
    provider: AiProviderConfig,
  ): Promise<DiscoveredModel[]> {
    const resolved = await resolveRuntimeProvider(provider);
    const list = await providerRegistry.discoverModels(resolved);
    const stored = settings.value.providers.find((p) => p.id === provider.id);
    if (stored) {
      const manualModels = stored.fetchedModels.filter(
        (m) => m.ownedBy === 'manual',
      );
      const merged = [...list];
      for (const manual of manualModels) {
        if (!merged.some((item) => item.id === manual.id)) {
          merged.push(manual);
        }
      }
      stored.fetchedModels = merged;
      if (!stored.model && merged[0]) {
        stored.model = merged[0].id;
      }
      persistSettings();
      return merged;
    }
    return list;
  }

  function setMode(mode: AiMode) {
    settings.value.mode = mode;
    activeConversation.value.mode = mode;
    persistSettings();
  }

  function setThinkingEnabled(enabled: boolean) {
    settings.value.thinkingEnabled = enabled;
    persistSettings();
  }

  function setConfirmPolicy(policy: AiConfirmPolicy) {
    settings.value.confirmPolicy = policy;
    permissions.setPolicy(policy);
    persistSettings();
  }

  function setToolEnabled(name: string, enabled: boolean) {
    toolRegistry.setEnabled(name, enabled);
    disabledTools.value = toolRegistry.getDisabledNames();
    settings.value.disabledTools = [...disabledTools.value];
    persistSettings();
  }

  function getToolDisabledReason(tool: AiToolDefinition): null | string {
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
  }

  function isToolEffectivelyEnabled(tool: AiToolDefinition): boolean {
    if (disabledTools.value.includes(tool.name)) {
      return false;
    }
    if (
      tool.ownerSkillId &&
      (disabledSkillIds.value.includes(tool.ownerSkillId) ||
        !skillRegistry.isEnabled(tool.ownerSkillId))
    ) {
      return false;
    }
    return true;
  }

  const effectiveTools = computed<AiToolDefinition[]>(() => {
    void disabledTools.value;
    void disabledSkillIds.value;
    return toolRegistry.list().filter((tool) => isToolEffectivelyEnabled(tool));
  });

  function getSkills(): SkillDefinition[] {
    return skillRegistry.list();
  }

  function isSkillEnabled(id: string): boolean {
    return skillRegistry.isEnabled(id);
  }

  function setSkillEnabled(id: string, enabled: boolean): void {
    skillRegistry.setEnabled(id, enabled);
  }

  function upsertUserSkill(skill: SkillDefinition): SkillStoreOperationResult {
    return skillRegistry.upsertUserSkill(skill);
  }

  function removeUserSkill(id: string): boolean {
    const existsAsUser = skillRegistry
      .list({ source: 'user' })
      .some((s) => s.id === id);
    if (!existsAsUser) return false;
    return skillRegistry.removeUserSkill(id).ok;
  }

  function importSkillMarkdown(raw: string): SkillStoreOperationResult {
    const res = skillRegistry.importMarkdown(raw);
    return {
      ...(res.error ? { error: res.error } : {}),
      ok: res.ok,
      ...(res.persisted === undefined ? {} : { persisted: res.persisted }),
    };
  }

  function exportSkillMarkdown(id: string): null | string {
    return skillRegistry.exportMarkdown(id);
  }

  function resetConversationScopedState() {
    harness.resetPlan();
    harness.resetCompactionState();
    harness.clearQueuedInputs();
    queuedInputs.value = harness.getQueuedInputs();
    contextPressure.value = null;
    planSteps.value = [];
    pausedRun.value = null;
    lastError.value = null;
    dismissLiveNotice();
  }

  function createConversation() {
    stopRun();
    const conv = createEmptyConversation(settings.value.mode);
    conversations.value.unshift(conv);
    activeConversationId.value = conv.id;
    writeTabActiveConvId(conv.id);
    resetConversationScopedState();
    hydrateCheckpointIds(conv.id);
    persistConversations();
  }

  function switchConversation(id: string) {
    if (activeConversationId.value === id) return;
    stopRun();
    activeConversationId.value = id;
    writeTabActiveConvId(id);
    const conv = conversations.value.find((c) => c.id === id);
    if (conv) settings.value.mode = conv.mode;
    resetConversationScopedState();
    hydrateCheckpointIds(id);
  }

  function deleteConversation(id: string) {
    const deletedActive = activeConversationId.value === id;
    if (deletedActive) stopRun();
    for (const [ckptId, ownerConvId] of sessionCheckpointConvMap.entries()) {
      if (ownerConvId === id) {
        sessionCheckpointConvMap.delete(ckptId);
      }
    }
    void defaultCheckpointStore.deleteByConversation(id).catch((error) => {
      console.warn('[ai-runtime] 清理会话检查点失败:', error);
    });
    conversations.value = conversations.value.filter((c) => c.id !== id);
    if (conversations.value.length === 0) {
      conversations.value.push(createEmptyConversation(settings.value.mode));
    }
    if (!conversations.value.some((c) => c.id === activeConversationId.value)) {
      activeConversationId.value = conversations.value[0].id;
      writeTabActiveConvId(activeConversationId.value);
    }
    if (deletedActive) {
      resetConversationScopedState();
      hydrateCheckpointIds(activeConversationId.value);
    }
    persistConversations();
  }

  function resolveApproval(decision: ApprovalResponse, note?: string) {
    approvalResolver?.({ decision, note });
  }

  function resolveDecision(response: UserDecisionResponse) {
    decisionResolver?.(response);
  }

  function stopRun() {
    activeHarness?.abort();
    if (approvalResolver) approvalResolver({ decision: 'deny' });
    if (decisionResolver) decisionResolver({ action: 'cancel', answers: {} });
  }

  function steerMessage(
    text: string,
    attachments?: AiContextAttachment[],
  ): AiQueuedInput | null {
    const trimmed = text.trim();
    if (!trimmed && (!attachments || attachments.length === 0)) return null;
    const item = harness.steer(trimmed, attachments);
    queuedInputs.value = harness.getQueuedInputs();
    showLiveNotice('已加入插话队列，将在下一步前注入', 3000);
    return item;
  }

  function followupMessage(
    text: string,
    attachments?: AiContextAttachment[],
  ): AiQueuedInput | null {
    const trimmed = text.trim();
    if (!trimmed && (!attachments || attachments.length === 0)) return null;
    const item = harness.followup(trimmed, attachments);
    queuedInputs.value = harness.getQueuedInputs();
    showLiveNotice('已加入排队列表，当前任务结束后自动执行', 3000);
    return item;
  }

  function cancelQueuedMessage(id: string): boolean {
    const ok = harness.cancelQueuedInput(id);
    queuedInputs.value = harness.getQueuedInputs();
    return ok;
  }

  async function compactConversation(): Promise<boolean> {
    const conv = activeConversation.value;
    if (!conv || conv.messages.length === 0) {
      showLiveNotice('当前会话暂无可压缩的消息', 3000);
      return false;
    }

    const provider = activeProvider.value;
    let runtimeProvider: AiProviderConfig | undefined;
    if (provider && !vault.isLocked()) {
      try {
        runtimeProvider = await resolveRuntimeProvider(provider);
      } catch {
        runtimeProvider = undefined;
      }
    }

    const model = settings.value.activeModel || provider?.model;
    const modelMeta = provider?.fetchedModels.find((m) => m.id === model);
    const modelLimits = model
      ? resolveModelLimits(model, modelMeta?.capabilities)
      : undefined;
    const activeSkillIds = (conv.activeSkillIds ?? []).map((s) => s.skillId);
    const prevNotice = liveNotice.value;

    const res = await harness.compactNow(conv.messages.slice(), {
      activeSkillIds,
      ...(conv.compactionState
        ? { compactionState: conv.compactionState }
        : {}),
      compactionsCount:
        contextPressure.value?.compactions ?? (conv.compactionState ? 1 : 0),
      ...(model ? { model } : {}),
      ...(modelLimits ? { modelLimits } : {}),
      ...(runtimeProvider ? { provider: runtimeProvider } : {}),
    });

    if (res.compactionState) {
      conv.compactionState = res.compactionState;
      conv.updatedAt = Date.now();
      persistConversations();
    }

    const latestPressure = harness.getContextPressure();
    if (latestPressure) {
      contextPressure.value = latestPressure;
    }

    if (res.compacted) {
      const hasTokenDetail =
        (typeof res.beforeTokens === 'number' &&
          typeof res.afterTokens === 'number') ||
        (typeof res.savedTokens === 'number' && res.savedTokens > 0);
      const noticeUpdatedByEvent =
        liveNotice.value !== prevNotice &&
        Boolean(liveNotice.value?.includes('tokens'));
      if (hasTokenDetail || !noticeUpdatedByEvent) {
        const modeLabel = res.mode === 'llm' ? '智能摘要' : '确定性摘要';
        const covered = res.compactionState?.coveredMessageCount ?? 0;
        const details: string[] = [modeLabel];
        if (
          typeof res.beforeTokens === 'number' &&
          typeof res.afterTokens === 'number'
        ) {
          details.push(
            `${formatCompactCount(res.beforeTokens)} → ${formatCompactCount(res.afterTokens)} tokens`,
          );
        } else if (typeof res.savedTokens === 'number' && res.savedTokens > 0) {
          details.push(`释放约 ${formatCompactCount(res.savedTokens)} tokens`);
        }
        if (typeof res.prunedCount === 'number' && res.prunedCount > 0) {
          details.push(`裁剪 ${res.prunedCount} 条旧工具输出`);
        } else if (covered > 0) {
          details.push(`覆盖 ${covered} 条历史消息`);
        }
        showLiveNotice(`上下文已压缩（${details.join(' · ')}）`, 5000);
      }
      return true;
    }

    showLiveNotice('当前上下文较短，无需压缩', 3000);
    return false;
  }

  async function executeSingleTurnChain(
    conv: AiConversation,
    provider: AiProviderConfig,
    runtimeProvider: AiProviderConfig,
    initialText: string,
    contextAttachments?: AiContextAttachment[],
    isResume = false,
  ): Promise<AgentStopReason> {
    if (conv.messages.length === 0) {
      conv.title = initialText.slice(0, 22);
    }

    const maxAutoContinues = isResume ? 0 : 1;
    let currentInput = initialText;
    let currentIsResume = isResume;
    let autoContinued = 0;
    let lastStopReason: AgentStopReason = 'end_turn';

    // 独立提取 @skill / /skills 引用 ID，绝不让 Skill 正文走 2000 字附件截断
    const pinnedSkillIds = (contextAttachments ?? [])
      .filter((a) => a.kind === 'skill')
      .map((a) => a.id);
    const sanitizedAttachments = contextAttachments?.map((a) =>
      a.kind === 'skill' ? { ...a, content: '' } : a,
    );

    while (true) {
      const historyBefore = conv.messages.slice();
      const result = await harness.runTurn({
        compactionState: conv.compactionState,
        contextAttachments: currentIsResume ? undefined : sanitizedAttachments,
        initialActiveSkills: conv.activeSkillIds ?? [],
        input: currentInput,
        isResume: currentIsResume,
        messages: historyBefore,
        mode: settings.value.mode,
        model: settings.value.activeModel || provider.model,
        onActiveSkillsChange: (nextSkills) => {
          conv.activeSkillIds = nextSkills;
        },
        pinnedSkillIds: currentIsResume ? undefined : pinnedSkillIds,
        provider: runtimeProvider,
        thinkingEnabled: Boolean(settings.value.thinkingEnabled),
      });

      if (result.compactionState) {
        conv.compactionState = result.compactionState;
        conv.updatedAt = Date.now();
        persistConversations();
      }
      if (result.contextPressure) {
        contextPressure.value = result.contextPressure;
      }
      lastStopReason = result.stopReason ?? 'end_turn';

      const hasUnfinishedPlan = harness
        .getPlan()
        .some((s) => s.status === 'pending' || s.status === 'blocked');
      const canAutoContinue =
        autoContinued < maxAutoContinues &&
        result.stopReason === 'budget_exhausted' &&
        result.trace.toolCallCount > 0 &&
        hasUnfinishedPlan;
      if (!canAutoContinue) break;

      autoContinued += 1;
      pausedRun.value = null;
      currentIsResume = true;
      currentInput = `[自动续跑 ${autoContinued}/${maxAutoContinues}] 上一段已达单段预算上限，请从当前画布状态与已有任务计划继续完成剩余步骤，不要重复已完成的改动。`;
    }

    return lastStopReason;
  }

  async function sendMessage(
    text: string,
    contextAttachments?: AiContextAttachment[],
    isResume = false,
  ) {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (trimmed.toLowerCase() === '/compact') {
      await compactConversation();
      return;
    }

    lastError.value = null;
    pausedRun.value = null;

    const provider = activeProvider.value;
    if (!provider) {
      lastError.value = '请先在设置中添加并选择一个模型服务商';
      return;
    }
    if (vault.isLocked()) {
      lastError.value = 'API Key 保险库已锁定，请先在设置中输入口令解锁';
      return;
    }

    const runtimeProvider = await resolveRuntimeProvider(provider);
    const requiresKey =
      !runtimeProvider.useProxy &&
      provider.protocol !== 'ollama-native' &&
      !provider.baseUrl.includes('localhost');
    if (requiresKey && !runtimeProvider.apiKey) {
      lastError.value = '请先在设置中配置加密保存的 API Key 或启用服务端代理';
      return;
    }

    const startConvId = activeConversationId.value;
    const conv = activeConversation.value;
    let stopReason = await executeSingleTurnChain(
      conv,
      provider,
      runtimeProvider,
      trimmed,
      contextAttachments,
      isResume,
    );

    // 正常结束后自动消费排队中的 follow-up 输入（按顺序逐条执行）
    while (
      stopReason === 'end_turn' &&
      activeConversationId.value === startConvId &&
      !pendingApproval.value &&
      !pendingDecision.value &&
      !pausedRun.value &&
      !lastError.value
    ) {
      const followups = harness.drainFollowupInputs();
      queuedInputs.value = harness.getQueuedInputs();
      if (followups.length === 0) break;

      for (const item of followups) {
        if (
          activeConversationId.value !== startConvId ||
          pendingApproval.value ||
          pendingDecision.value ||
          pausedRun.value ||
          lastError.value
        ) {
          break;
        }
        const latestProvider = activeProvider.value ?? provider;
        const latestRuntimeProvider =
          await resolveRuntimeProvider(latestProvider);
        stopReason = await executeSingleTurnChain(
          activeConversation.value,
          latestProvider,
          latestRuntimeProvider,
          item.content,
          item.attachments,
          false,
        );
        if (stopReason !== 'end_turn') break;
      }
    }
  }

  async function resumeRun() {
    if (!pausedRun.value) return;
    await sendMessage(
      '继续完成当前未完成的计划步骤（从当前画布状态与已有任务计划继续，不要重复已完成的改动）。',
      undefined,
      true,
    );
  }

  async function compactAndResume() {
    if (!pausedRun.value) return;
    await compactConversation();
    await resumeRun();
  }

  function dismissPausedRun() {
    pausedRun.value = null;
  }

  async function restoreCheckpoint(checkpointId: string): Promise<boolean> {
    const restored = checkpoints.restore(checkpointId, (snapshot, label) => {
      host.importSchema(snapshot, {
        historyLabel: label,
        immediateHistory: true,
      });
    });
    if (restored) {
      return true;
    }
    try {
      const persisted = await defaultCheckpointStore.get(checkpointId);
      if (!persisted) {
        if (availableCheckpointIds.value.has(checkpointId)) {
          const nextIds = new Set(availableCheckpointIds.value);
          nextIds.delete(checkpointId);
          availableCheckpointIds.value = nextIds;
        }
        showLiveNotice('该快照已过期或已被清理，无法回滚', 4000);
        return false;
      }
      host.importSchema(deepClone(persisted.schema), {
        historyLabel: `回滚至检查点: ${persisted.label}`,
        immediateHistory: true,
      });
      return true;
    } catch (error) {
      console.warn('[ai-runtime] 读取持久化检查点失败:', error);
      return false;
    }
  }

  function findPatchMessage(messageId: string): CanonicalMessage | undefined {
    return activeConversation.value.messages.find((m) => m.id === messageId);
  }

  function previewPatchProposal(messageId: string) {
    const msg = findPatchMessage(messageId);
    if (!msg?.patch || msg.patch.status === 'applied') return;
    if (!previewRollbackMap.has(messageId)) {
      previewRollbackMap.set(messageId, deepClone(host.pageSchema));
    }
    host.importSchema(deepClone(msg.patch.nextSchema), {
      historyLabel: 'AI 预览页面补丁',
      immediateHistory: false,
    });
    msg.patch = { ...msg.patch, status: 'previewing' };
  }

  function applyPatchProposal(messageId: string) {
    const msg = findPatchMessage(messageId);
    if (!msg?.patch) return;
    previewRollbackMap.delete(messageId);
    host.importSchema(deepClone(msg.patch.nextSchema), {
      historyLabel: 'AI 生成页面',
      immediateHistory: true,
    });
    msg.patch = {
      ...msg.patch,
      appliedAt: Date.now(),
      status: 'applied',
    } satisfies AiSchemaPatchProposal;
    persistConversations();
  }

  function rejectPatchProposal(messageId: string) {
    const msg = findPatchMessage(messageId);
    if (!msg?.patch) return;
    const rollback = previewRollbackMap.get(messageId) ?? msg.patch.prevSchema;
    if (msg.patch.status === 'previewing' && rollback?.schemas?.length) {
      host.importSchema(deepClone(rollback), {
        historyLabel: '取消 AI 补丁预览',
        immediateHistory: false,
      });
    }
    previewRollbackMap.delete(messageId);
    msg.patch = { ...msg.patch, status: 'rejected' };
    persistConversations();
  }

  function clearAuditsAndTraces() {
    traceCollector.clear();
    traces.value = [];
    audits.value = [];
  }

  function openNodeCopilot(nodeId: string) {
    nodeCopilotTargetId.value = nodeId;
    nodeCopilotProposal.value = null;
    nodeCopilotError.value = null;
    isOpen.value = true;
  }

  function closeNodeCopilot() {
    if (nodeCopilotProposal.value?.status === 'previewing') {
      rejectNodeCopilot();
    }
    nodeCopilotTargetId.value = null;
    nodeCopilotProposal.value = null;
    nodeCopilotError.value = null;
  }

  async function runNodeCopilot(instruction: string) {
    const nodeId = nodeCopilotTargetId.value;
    const trimmed = instruction.trim();
    if (!nodeId || !trimmed) return;
    nodeCopilotError.value = null;

    const provider = activeProvider.value;
    if (!provider) {
      nodeCopilotError.value = '请先在设置中选择模型服务商';
      return;
    }
    if (vault.isLocked()) {
      nodeCopilotError.value = '保险库已锁定，请先在设置中解锁';
      return;
    }

    const runtimeProvider = await resolveRuntimeProvider(provider);
    if (
      !runtimeProvider.useProxy &&
      provider.protocol !== 'ollama-native' &&
      !provider.baseUrl.includes('localhost') &&
      !runtimeProvider.apiKey
    ) {
      nodeCopilotError.value = '请先在设置中配置加密保存的 API Key 或启用代理';
      return;
    }

    if (nodeCopilotProposal.value?.status === 'previewing') {
      replaceNodeInPageSchema(
        host.pageSchema,
        nodeCopilotProposal.value.nodeId,
        nodeCopilotProposal.value.originalNode,
      );
    }

    nodeCopilotBusy.value = true;
    try {
      const { node: originalNode, systemPrompt } = buildNodeCopilotPrompt(
        host.pageSchema,
        nodeId,
      );
      const adapter = providerRegistry.get(runtimeProvider.protocol);
      let output = '';
      for await (const evt of adapter.streamChat({
        messages: sanitizeMessagesForRequest(
          [
            {
              content: trimmed,
              createdAt: Date.now(),
              id: `nc_${Date.now()}`,
              role: 'user',
            },
          ],
          systemPrompt,
        ),
        model: settings.value.activeModel || provider.model,
        provider: runtimeProvider,
      })) {
        if (evt.type === 'text_delta') {
          output += evt.delta;
        }
      }

      const nextNode = parseNodeCopilotOutput(output, originalNode);
      nodeCopilotProposal.value = {
        instruction: trimmed,
        nextNode,
        nodeId,
        originalNode,
        status: 'pending',
      };
      previewNodeCopilot();
    } catch (error) {
      nodeCopilotError.value =
        error instanceof Error ? error.message : String(error);
    } finally {
      nodeCopilotBusy.value = false;
    }
  }

  function previewNodeCopilot() {
    const p = nodeCopilotProposal.value;
    if (!p || p.status === 'applied') return;
    replaceNodeInPageSchema(host.pageSchema, p.nodeId, p.nextNode);
    nodeCopilotProposal.value = { ...p, status: 'previewing' };
  }

  function acceptNodeCopilot() {
    const p = nodeCopilotProposal.value;
    if (!p) return;
    replaceNodeInPageSchema(host.pageSchema, p.nodeId, p.nextNode);
    host.pushHistory('AI 局部修改组件', true);
    nodeCopilotProposal.value = { ...p, status: 'applied' };
  }

  function rejectNodeCopilot() {
    const p = nodeCopilotProposal.value;
    if (!p) return;
    if (p.status === 'previewing') {
      replaceNodeInPageSchema(host.pageSchema, p.nodeId, p.originalNode);
    }
    nodeCopilotProposal.value = { ...p, status: 'rejected' };
  }

  function syncMcpConfigsToSettings() {
    settings.value.mcpServers = mcpStates.value.map((s) => ({ ...s.config }));
    persistSettings();
  }

  async function disconnectMcpServer(serverId: string) {
    const stateItem = mcpStates.value.find((s) => s.config.id === serverId);
    if (!stateItem) return;
    for (const toolName of stateItem.toolNames) {
      toolRegistry.unregister(toolName);
    }
    await mcpAdapter.disconnect(serverId);
    stateItem.toolNames = [];
    stateItem.status = 'disconnected';
    stateItem.error = undefined;
  }

  async function connectMcpServer(serverId: string) {
    const stateItem = mcpStates.value.find((s) => s.config.id === serverId);
    if (!stateItem) return;
    await disconnectMcpServer(serverId);
    stateItem.status = 'connecting';
    stateItem.error = undefined;
    try {
      const tools = await mcpAdapter.connect(stateItem.config);
      for (const tool of tools) {
        toolRegistry.register(tool);
      }
      stateItem.toolNames = tools.map((t) => t.name);
      stateItem.status = 'connected';
    } catch (error) {
      stateItem.status = 'error';
      stateItem.error = error instanceof Error ? error.message : String(error);
    }
  }

  async function addMcpServer(config: ExternalMcpServerConfig) {
    const existingIdx = mcpStates.value.findIndex(
      (s) => s.config.id === config.id,
    );
    if (existingIdx === -1) {
      mcpStates.value.push({
        config: { ...config },
        status: 'disconnected',
        toolNames: [],
      });
    } else {
      mcpStates.value[existingIdx].config = { ...config };
    }
    syncMcpConfigsToSettings();
    if (config.enabled) {
      await connectMcpServer(config.id);
    }
  }

  async function removeMcpServer(serverId: string) {
    await disconnectMcpServer(serverId);
    mcpStates.value = mcpStates.value.filter((s) => s.config.id !== serverId);
    syncMcpConfigsToSettings();
  }

  const runtime: AiRuntimeController = {
    acceptNodeCopilot,
    activeConversation,
    activeProvider,
    addMcpServer,
    applyPatchProposal,
    audits,
    availableCheckpointIds,
    cancelQueuedMessage,
    checkpoints,
    clearAuditsAndTraces,
    closeDrawer: () => {
      isOpen.value = false;
    },
    closeNodeCopilot,
    compactAndResume,
    compactConversation,
    connectMcpServer,
    contextPressure,
    conversations,
    createConversation,
    deleteConversation,
    deleteProvider,
    disabledSkillIds,
    disabledTools,
    disconnectMcpServer,
    discoverModelsForProvider,
    dismissLiveNotice,
    dismissPausedRun,
    dismissStorageWarning,
    effectiveTools,
    exportSkillMarkdown,
    followupMessage,
    getSkills,
    getToolDisabledReason,
    harnessStatus,
    importSkillMarkdown,
    isOpen,
    isSkillEnabled,
    isToolEffectivelyEnabled,
    knowledgeBase,
    lastError,
    liveNotice,
    mcpStates,
    nodeCopilotBusy,
    nodeCopilotError,
    nodeCopilotProposal,
    nodeCopilotTargetId,
    openDrawer: () => {
      isOpen.value = true;
    },
    openNodeCopilot,
    pausedRun,
    pendingApproval,
    pendingDecision,
    permissions,
    planSteps,
    previewNodeCopilot,
    previewPatchProposal,
    queuedInputs,
    rejectNodeCopilot,
    rejectPatchProposal,
    removeMcpServer,
    removeUserSkill,
    resolveApproval,
    resolveDecision,
    restoreCheckpoint,
    resumeRun,
    runNodeCopilot,
    saveProviderApiKey,
    sendMessage,
    setConfirmPolicy,
    setMode,
    setSkillEnabled,
    setThinkingEnabled,
    settings,
    setToolEnabled,
    skillRegistry,
    skills,
    steerMessage,
    stopRun,
    storageWarning,
    switchConversation,
    toggleDrawer: () => {
      isOpen.value = !isOpen.value;
    },
    toolRegistry,
    traces,
    updateSettings,
    upsertProvider,
    upsertUserSkill,
    vault,
  };

  activeRuntime = runtime;
  return runtime;
}

export type { HarnessCheckpoint };
