<script lang="ts" setup>
import type {
  AiConfirmPolicy,
  AiProviderConfig,
  ModelProtocol,
} from '@aigen-designer/types';

import type { AiRuntimeController } from '../runtime';

import { computed, onBeforeUnmount, ref } from 'vue';

import { normalizeDiscoveredModel } from '../providers/modelDiscovery';
import {
  formatTokenCountCompact,
  inferModelLimits,
  resolveHarnessTokenBudget,
  resolveModelLimits,
} from '../providers/modelLimits';
import { PROTOCOL_LABELS, PROVIDER_PRESETS } from '../providers/presets';
import AiIcon from './components/AiIcon.vue';
import AiSelect from './components/AiSelect.vue';
import AiSubViewHeader from './components/AiSubViewHeader.vue';
import AiSwitch from './components/AiSwitch.vue';

const props = defineProps<{
  runtime: AiRuntimeController;
}>();

const emit = defineEmits<{ (e: 'close'): void }>();

const tab = ref<'general' | 'providers' | 'vault'>('providers');
const editingId = ref<string>(props.runtime.settings.value.activeProviderId);
const apiKeyInput = ref('');
const showKeyPlain = ref(false);
const showPassphrasePlain = ref(false);
const fetching = ref(false);
const statusMsg = ref('');
const errorMsg = ref('');
const passphraseInput = ref('');
const modelSearch = ref('');
const newModelInput = ref('');
const editingLimitsModelId = ref<null | string>(null);
const draftContextWindow = ref('');
const draftMaxOutputTokens = ref('');

function isManual(ownedBy?: string): boolean {
  return ownedBy === 'manual';
}

function getModelLimitsSummary(
  modelId: string,
  capabilities?: { contextWindow?: number; maxOutputTokens?: number },
) {
  const limits = resolveModelLimits(modelId, capabilities);
  const harnessBudget = resolveHarnessTokenBudget(limits);
  return {
    badge: `${formatTokenCountCompact(limits.contextWindow)} / ${formatTokenCountCompact(limits.maxOutputTokens)}`,
    title: `上下文窗口 ${limits.contextWindow.toLocaleString()} · 单次最大输出 ${limits.maxOutputTokens.toLocaleString()} · Harness 循环预算 ${harnessBudget.toLocaleString()}（点击覆写）`,
  };
}

function toggleEditModelLimits(
  modelId: string,
  capabilities?: { contextWindow?: number; maxOutputTokens?: number },
) {
  if (editingLimitsModelId.value === modelId) {
    editingLimitsModelId.value = null;
    return;
  }
  const limits = resolveModelLimits(modelId, capabilities);
  editingLimitsModelId.value = modelId;
  draftContextWindow.value = String(limits.contextWindow);
  draftMaxOutputTokens.value = String(limits.maxOutputTokens);
}
let statusTimer: ReturnType<typeof setTimeout> | undefined;

function clearStatusTimer() {
  if (statusTimer !== undefined) {
    clearTimeout(statusTimer);
    statusTimer = undefined;
  }
}

function clearNotices() {
  clearStatusTimer();
  statusMsg.value = '';
  errorMsg.value = '';
}

function setStatus(msg: string) {
  clearStatusTimer();
  errorMsg.value = '';
  statusMsg.value = msg;
  statusTimer = setTimeout(() => {
    statusMsg.value = '';
    statusTimer = undefined;
  }, 3200);
}

function setError(msg: string) {
  clearStatusTimer();
  statusMsg.value = '';
  errorMsg.value = msg;
}

function switchTab(nextTab: 'general' | 'providers' | 'vault') {
  if (tab.value === nextTab) return;
  clearNotices();
  tab.value = nextTab;
}

function selectEditingProvider(id: string) {
  if (editingId.value === id) return;
  clearNotices();
  editingId.value = id;
}

onBeforeUnmount(() => {
  clearStatusTimer();
});

const providerOptions = computed(() =>
  props.runtime.settings.value.providers.map((p) => ({
    label: p.name,
    value: p.id,
  })),
);

const presetOptions = computed(() =>
  PROVIDER_PRESETS.map((preset) => ({
    label: preset.name,
    value: preset.id,
  })),
);

const protocolOptions = computed(() =>
  Object.entries(PROTOCOL_LABELS).map(([key, label]) => ({
    label,
    value: key,
  })),
);

const confirmPolicyOptions = [
  {
    description: '仅在删除或高风险操作前弹窗确认',
    label: '仅危险操作确认（推荐）',
    value: 'ask-destructive',
  },
  {
    description: '每次创建、修改或删除均需确认',
    label: '所有写入与危险操作均需确认',
    value: 'ask-writes',
  },
  {
    description: '写入自动执行，删除仍强制确认',
    label: '自动允许写入（删除仍强制确认）',
    value: 'auto-session',
  },
];

const selectedProvider = computed(() =>
  props.runtime.settings.value.providers.find((p) => p.id === editingId.value),
);

const providerModels = computed(() => {
  const provider = selectedProvider.value;
  if (!provider) return [];
  const list = [...provider.fetchedModels];
  const currentId = provider.model.trim();
  if (currentId && !list.some((m) => m.id === currentId)) {
    list.unshift(
      normalizeDiscoveredModel({ id: currentId, ownedBy: 'manual' }),
    );
  }
  return list;
});

const filteredModels = computed(() => {
  const list = providerModels.value;
  const kw = modelSearch.value.trim().toLowerCase();
  if (!kw) return list;
  return list.filter(
    (m) => m.id.toLowerCase().includes(kw) || m.name.toLowerCase().includes(kw),
  );
});

const hasStoredKey = computed(() => {
  void props.runtime.vaultRevision?.value;
  const id = selectedProvider.value?.id;
  if (!id) return false;
  return props.runtime.vault.hasSecret(`provider:${id}`);
});

const vaultIsLocked = computed(() => {
  void props.runtime.vaultRevision?.value;
  return props.runtime.vault.isLocked();
});

const vaultMode = computed(() => {
  void props.runtime.vaultRevision?.value;
  return props.runtime.vault.getMode();
});

const vaultSecretCount = computed(() => {
  void props.runtime.vaultRevision?.value;
  return props.runtime.vault.listSecretIds().length;
});

function addPresetProvider(presetId: string) {
  const preset = PROVIDER_PRESETS.find((p) => p.id === presetId);
  if (!preset) return;
  const id = `${preset.id}_${Date.now().toString(36)}`;
  const defaultProxy =
    props.runtime.settings.value.providers.find((p) => p.proxyUrl)?.proxyUrl ||
    '/api/ai/proxy';
  const created: AiProviderConfig = {
    apiKeyVaultId: `provider:${id}`,
    baseUrl: preset.defaultBaseUrl,
    enabled: true,
    fetchedModels: [],
    id,
    model: '',
    name: preset.name,
    presetId: preset.id,
    protocol: preset.protocol,
    proxyUrl: defaultProxy,
    useProxy: !preset.isLocal && Boolean(defaultProxy),
  };
  props.runtime.upsertProvider(created);
  editingId.value = id;
  setStatus(`已添加服务商「${preset.name}」`);
}

async function handleSaveKey() {
  if (!selectedProvider.value || !apiKeyInput.value.trim()) return;
  errorMsg.value = '';
  try {
    await props.runtime.saveProviderApiKey(
      selectedProvider.value.id,
      apiKeyInput.value.trim(),
    );
    apiKeyInput.value = '';
    showKeyPlain.value = false;
    setStatus('API Key 已使用 AES-GCM-256 加密保存');
  } catch (error) {
    setError(error instanceof Error ? error.message : String(error));
  }
}

async function handleFetchModels() {
  if (!selectedProvider.value) return;
  fetching.value = true;
  clearNotices();
  try {
    const models = await props.runtime.discoverModelsForProvider(
      selectedProvider.value,
    );
    setStatus(`已获取 ${models.length} 个可用模型`);
  } catch (error) {
    setError(
      `${error instanceof Error ? error.message : String(error)}（如遇 CORS 可开启代理转发）`,
    );
  } finally {
    fetching.value = false;
  }
}

function saveModelLimits(modelId: string, resetToDefault = false) {
  const provider = selectedProvider.value;
  if (!provider) return;
  const defaults = inferModelLimits(modelId);
  const nextCtx = resetToDefault
    ? defaults.contextWindow
    : Math.max(
        4096,
        Math.floor(Number(draftContextWindow.value) || defaults.contextWindow),
      );
  const nextOut = resetToDefault
    ? defaults.maxOutputTokens
    : Math.max(
        256,
        Math.min(
          Math.floor(nextCtx * 0.5),
          Math.floor(
            Number(draftMaxOutputTokens.value) || defaults.maxOutputTokens,
          ),
        ),
      );

  const nextModels = providerModels.value.map((m) =>
    m.id === modelId
      ? {
          ...m,
          capabilities: {
            ...m.capabilities,
            contextWindow: nextCtx,
            maxOutputTokens: nextOut,
          },
        }
      : m,
  );
  props.runtime.upsertProvider({
    ...provider,
    fetchedModels: nextModels,
  });
  editingLimitsModelId.value = null;
  setStatus(
    resetToDefault
      ? `已恢复「${modelId}」默认 Token 上限（${formatTokenCountCompact(nextCtx)} / ${formatTokenCountCompact(nextOut)}）`
      : `已更新「${modelId}」Token 上限（${formatTokenCountCompact(nextCtx)} / ${formatTokenCountCompact(nextOut)}）`,
  );
}

function handleAddManualModel() {
  const provider = selectedProvider.value;
  const modelId = newModelInput.value.trim();
  if (!provider || !modelId) return;

  const exists = provider.fetchedModels.some((m) => m.id === modelId);
  if (exists) {
    newModelInput.value = '';
    setStatus(`模型「${modelId}」已在列表中`);
    return;
  }

  const nextModels = [
    ...providerModels.value.filter((m) => m.id !== modelId),
    normalizeDiscoveredModel({ id: modelId, ownedBy: 'manual' }),
  ];
  const nextDefaultModel = provider.model.trim() || modelId;
  props.runtime.upsertProvider({
    ...provider,
    fetchedModels: nextModels,
    model: nextDefaultModel,
  });
  if (
    props.runtime.settings.value.activeProviderId === provider.id &&
    !props.runtime.settings.value.activeModel
  ) {
    props.runtime.updateSettings({ activeModel: nextDefaultModel });
  }
  newModelInput.value = '';
  setStatus(`已添加模型「${modelId}」`);
}

function handleRemoveModel(modelId: string) {
  const provider = selectedProvider.value;
  if (!provider) return;
  const nextModels = providerModels.value.filter((m) => m.id !== modelId);
  const nextDefaultModel =
    provider.model === modelId ? (nextModels[0]?.id ?? '') : provider.model;
  props.runtime.upsertProvider({
    ...provider,
    fetchedModels: nextModels,
    model: nextDefaultModel,
  });
  if (
    props.runtime.settings.value.activeProviderId === provider.id &&
    props.runtime.settings.value.activeModel === modelId
  ) {
    props.runtime.updateSettings({ activeModel: nextDefaultModel });
  }
  setStatus(`已移除模型「${modelId}」`);
}

function selectActiveModel(providerId: string, modelId: string) {
  const target = props.runtime.settings.value.providers.find(
    (p) => p.id === providerId,
  );
  if (target) {
    target.model = modelId;
    props.runtime.upsertProvider(target);
  }
  props.runtime.updateSettings({
    activeModel: modelId,
    activeProviderId: providerId,
  });
  setStatus(`当前默认模型已切换为 ${modelId}`);
}

function updateField<K extends keyof AiProviderConfig>(
  key: K,
  value: AiProviderConfig[K],
) {
  if (!selectedProvider.value) return;
  props.runtime.upsertProvider({
    ...selectedProvider.value,
    [key]: value,
  });
}

async function handleEnablePassphrase() {
  errorMsg.value = '';
  try {
    await props.runtime.vault.enablePassphraseMode(passphraseInput.value);
    passphraseInput.value = '';
    setStatus('已启用口令加密并重加密全部密钥');
  } catch (error) {
    setError(error instanceof Error ? error.message : String(error));
  }
}

async function handleUnlockPassphrase() {
  errorMsg.value = '';
  const ok = await props.runtime.vault.unlockWithPassphrase(
    passphraseInput.value,
  );
  passphraseInput.value = '';
  if (ok) {
    setStatus('密钥保险库已解锁');
  } else {
    setError('口令不正确，请重试');
  }
}

async function handleSwitchDeviceKey() {
  errorMsg.value = '';
  try {
    await props.runtime.vault.switchToDeviceKeyMode();
    setStatus('已切换至设备密钥加密模式');
  } catch (error) {
    setError(error instanceof Error ? error.message : String(error));
  }
}
</script>

<template>
  <div class="ai-subview">
    <AiSubViewHeader title="设置" @back="emit('close')" />

    <div class="ai-tabs" role="tablist">
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'providers'"
        :class="{ active: tab === 'providers' }"
        @click="switchTab('providers')"
      >
        模型服务
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'vault'"
        :class="{ active: tab === 'vault' }"
        @click="switchTab('vault')"
      >
        密钥安全
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'general'"
        :class="{ active: tab === 'general' }"
        @click="switchTab('general')"
      >
        执行策略
      </button>
    </div>

    <div class="ai-subview__body">
      <Transition name="ai-notice-fade">
        <div v-if="statusMsg" class="ai-notice is-ok">
          <AiIcon name="circle-check" :size="13" />
          <span class="ai-notice__text">{{ statusMsg }}</span>
          <button
            type="button"
            class="ai-notice__close"
            aria-label="关闭提示"
            @click="clearNotices"
          >
            <AiIcon name="x" :size="12" />
          </button>
        </div>
      </Transition>
      <Transition name="ai-notice-fade">
        <div v-if="errorMsg" class="ai-notice is-err" role="alert">
          <AiIcon name="circle-x" :size="13" />
          <span class="ai-notice__text">{{ errorMsg }}</span>
          <button
            type="button"
            class="ai-notice__close"
            aria-label="关闭错误提示"
            @click="clearNotices"
          >
            <AiIcon name="x" :size="12" />
          </button>
        </div>
      </Transition>

      <!-- 模型服务 -->
      <template v-if="tab === 'providers'">
        <div class="ai-form-row">
          <AiSelect
            :model-value="editingId"
            :options="providerOptions"
            aria-label="选择要编辑的服务商"
            @update:model-value="selectEditingProvider"
          />
          <AiSelect
            action-mode
            placeholder="+ 添加服务商"
            :options="presetOptions"
            aria-label="添加预置服务商"
            @change="addPresetProvider"
          />
        </div>

        <template v-if="selectedProvider">
          <div class="ai-section">
            <label class="ai-field" for="ai-provider-name">
              <span class="ai-field__label">显示名称</span>
              <input
                id="ai-provider-name"
                name="providerName"
                class="ai-input"
                :value="selectedProvider.name"
                @input="
                  updateField('name', ($event.target as HTMLInputElement).value)
                "
              />
            </label>

            <div class="ai-field">
              <span class="ai-field__label">接口协议</span>
              <AiSelect
                :model-value="selectedProvider.protocol"
                :options="protocolOptions"
                aria-label="选择接口协议"
                @change="updateField('protocol', $event as ModelProtocol)"
              />
            </div>

            <label class="ai-field" for="ai-provider-base-url">
              <span class="ai-field__label">Base URL</span>
              <input
                id="ai-provider-base-url"
                name="baseUrl"
                class="ai-input is-mono"
                :value="selectedProvider.baseUrl"
                placeholder="https://api.deepseek.com/v1"
                @input="
                  updateField(
                    'baseUrl',
                    ($event.target as HTMLInputElement).value,
                  )
                "
              />
            </label>

            <form class="ai-field" @submit.prevent="handleSaveKey">
              <input
                type="text"
                name="username"
                class="ai-sr-only"
                autocomplete="username"
                aria-hidden="true"
                tabindex="-1"
                readonly
                :value="selectedProvider.id"
              />
              <label class="ai-field__label" for="ai-provider-api-key">
                <span>API Key</span>
                <span
                  class="ai-inline-status"
                  :class="{ 'is-ready': hasStoredKey }"
                >
                  {{ hasStoredKey ? '已加密保存' : '未配置' }}
                </span>
              </label>
              <div class="ai-form-row">
                <div class="ai-pwd-wrap">
                  <input
                    id="ai-provider-api-key"
                    v-model="apiKeyInput"
                    name="apiKey"
                    :type="showKeyPlain ? 'text' : 'password'"
                    class="ai-input is-mono"
                    autocomplete="new-password"
                    :placeholder="
                      selectedProvider.useProxy
                        ? '优先使用此 Key（留空则回退服务端 AI_API_KEY）'
                        : '输入后加密存入本地保险库'
                    "
                  />
                  <button
                    type="button"
                    class="ai-pwd-toggle"
                    :aria-label="showKeyPlain ? '隐藏密钥' : '显示密钥'"
                    @click="showKeyPlain = !showKeyPlain"
                  >
                    <AiIcon
                      :name="showKeyPlain ? 'eye-off' : 'eye'"
                      :size="13"
                    />
                  </button>
                </div>
                <button
                  type="submit"
                  class="btn-primary"
                  :disabled="!apiKeyInput.trim()"
                >
                  保存
                </button>
              </div>
              <span class="ai-field__hint">
                同一服务商多把 Key 可点「+ 添加服务商」分别保存，互不覆盖。
              </span>
            </form>

            <div class="ai-switch-row">
              <div class="ai-switch-row__text">
                <strong>代理转发模式</strong>
                <span>解决跨域或网络拦截；代理会透传上方独立 Key</span>
              </div>
              <AiSwitch
                aria-label="切换代理转发模式"
                :model-value="selectedProvider.useProxy"
                @update:model-value="updateField('useProxy', $event)"
              />
            </div>

            <label
              v-if="selectedProvider.useProxy"
              class="ai-field"
              for="ai-provider-proxy-url"
            >
              <span class="ai-field__label">代理端点</span>
              <input
                id="ai-provider-proxy-url"
                name="proxyUrl"
                class="ai-input is-mono"
                :value="selectedProvider.proxyUrl ?? '/api/ai/proxy'"
                @input="
                  updateField(
                    'proxyUrl',
                    ($event.target as HTMLInputElement).value,
                  )
                "
              />
            </label>
          </div>

          <div class="ai-section">
            <div class="ai-field">
              <div class="ai-field__label">
                <span>模型管理（{{ providerModels.length }}）</span>
                <button
                  type="button"
                  class="btn-inline"
                  :disabled="fetching"
                  @click="handleFetchModels"
                >
                  <AiIcon name="refresh-cw" :size="12" :spin="fetching" />
                  <span>{{ fetching ? '拉取中' : '获取模型' }}</span>
                </button>
              </div>
              <div class="ai-form-row">
                <input
                  id="ai-new-model-id"
                  v-model="newModelInput"
                  name="modelId"
                  class="ai-input is-mono"
                  placeholder="输入模型 ID 回车添加，如 GLM-4.5"
                  @keydown.enter.prevent="handleAddManualModel"
                />
                <button
                  type="button"
                  class="btn-ghost"
                  :disabled="!newModelInput.trim()"
                  @click="handleAddManualModel"
                >
                  <AiIcon name="plus" :size="13" />
                  <span>添加</span>
                </button>
              </div>
            </div>

            <div v-if="providerModels.length > 0" class="ai-models">
              <div v-if="providerModels.length > 4" class="ai-search-wrap">
                <AiIcon name="search" :size="13" class="ai-search-icon" />
                <input
                  v-model="modelSearch"
                  class="ai-input ai-search-input"
                  placeholder="筛选模型…"
                />
              </div>
              <div class="ai-models__list">
                <template v-for="m in filteredModels" :key="m.id">
                  <div
                    class="ai-model-item"
                    :class="{
                      'is-selected':
                        runtime.settings.value.activeProviderId ===
                          selectedProvider.id &&
                        runtime.settings.value.activeModel === m.id,
                    }"
                    role="button"
                    tabindex="0"
                    @click="selectActiveModel(selectedProvider.id, m.id)"
                    @keydown.enter.prevent="
                      selectActiveModel(selectedProvider.id, m.id)
                    "
                  >
                    <span class="ai-model-item__id">{{ m.id }}</span>
                    <span class="ai-model-item__caps">
                      <i v-if="isManual(m.ownedBy)" class="is-manual">手动</i>
                      <button
                        type="button"
                        class="ai-model-item__limit"
                        :title="
                          getModelLimitsSummary(m.id, m.capabilities).title
                        "
                        @click.stop="
                          toggleEditModelLimits(m.id, m.capabilities)
                        "
                      >
                        {{ getModelLimitsSummary(m.id, m.capabilities).badge }}
                      </button>
                      <i v-if="m.capabilities.toolCalling">工具</i>
                      <i v-if="m.capabilities.thinking">推理</i>
                      <i v-if="m.capabilities.vision">视觉</i>
                      <button
                        type="button"
                        class="ai-model-item__remove"
                        :aria-label="`移除模型 ${m.id}`"
                        title="移除模型"
                        @click.stop="handleRemoveModel(m.id)"
                      >
                        <AiIcon name="x" :size="12" />
                      </button>
                    </span>
                  </div>
                  <div
                    v-if="editingLimitsModelId === m.id"
                    class="ai-model-limits-editor"
                    @click.stop
                  >
                    <label class="ai-model-limits-editor__field">
                      <span>上下文</span>
                      <input
                        v-model="draftContextWindow"
                        type="number"
                        min="4096"
                        step="1024"
                        class="ai-input is-mono"
                      />
                    </label>
                    <label class="ai-model-limits-editor__field">
                      <span>最大输出</span>
                      <input
                        v-model="draftMaxOutputTokens"
                        type="number"
                        min="256"
                        step="1024"
                        class="ai-input is-mono"
                      />
                    </label>
                    <button
                      type="button"
                      class="btn-inline"
                      @click="saveModelLimits(m.id, false)"
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      class="btn-inline is-muted"
                      @click="saveModelLimits(m.id, true)"
                    >
                      默认
                    </button>
                  </div>
                </template>
              </div>
            </div>
            <div v-else class="ai-models-empty">
              暂无模型，可手动输入模型 ID 添加或点击「获取模型」
            </div>
          </div>

          <div class="ai-footer-bar">
            <button
              type="button"
              class="btn-primary"
              :disabled="!selectedProvider.model"
              @click="
                selectActiveModel(selectedProvider.id, selectedProvider.model)
              "
            >
              设为当前默认
            </button>
            <button
              type="button"
              class="btn-danger-ghost"
              @click="
                runtime.deleteProvider(selectedProvider.id);
                editingId = runtime.settings.value.activeProviderId;
              "
            >
              <AiIcon name="trash-2" :size="13" />
              <span>删除</span>
            </button>
          </div>
        </template>
      </template>

      <!-- 密钥安全 -->
      <template v-else-if="tab === 'vault'">
        <div class="ai-vault-card">
          <div class="ai-vault-card__head">
            <AiIcon
              :name="vaultIsLocked ? 'lock' : 'shield-check'"
              :size="18"
              class="ai-vault-card__icon"
              :class="{ 'is-locked': vaultIsLocked }"
            />
            <div>
              <strong>
                {{ vaultIsLocked ? '保险库已锁定' : '加密存储已就绪' }}
              </strong>
              <span>AES-GCM-256 · {{ vaultMode }}</span>
            </div>
          </div>
          <div class="ai-vault-card__meta">
            <span>已托管密钥数：{{ vaultSecretCount }}</span>
            <span>localStorage 零明文</span>
          </div>
        </div>

        <form
          class="ai-vault-form"
          @submit.prevent="
            vaultIsLocked ? handleUnlockPassphrase() : handleEnablePassphrase()
          "
        >
          <input
            type="text"
            name="username"
            class="ai-sr-only"
            autocomplete="username"
            aria-hidden="true"
            tabindex="-1"
            readonly
            value="aigen-ai-vault"
          />
          <div class="ai-field">
            <label class="ai-field__label" for="ai-vault-passphrase">
              保险库口令（至少 6 位）
            </label>
            <div class="ai-pwd-wrap">
              <input
                id="ai-vault-passphrase"
                v-model="passphraseInput"
                name="passphrase"
                :type="showPassphrasePlain ? 'text' : 'password'"
                class="ai-input"
                :autocomplete="
                  vaultIsLocked ? 'current-password' : 'new-password'
                "
                placeholder="设置或输入解锁口令"
              />
              <button
                type="button"
                class="ai-pwd-toggle"
                :aria-label="showPassphrasePlain ? '隐藏口令' : '显示口令'"
                @click="showPassphrasePlain = !showPassphrasePlain"
              >
                <AiIcon
                  :name="showPassphrasePlain ? 'eye-off' : 'eye'"
                  :size="13"
                />
              </button>
            </div>
          </div>

          <div class="ai-btn-group">
            <button v-if="vaultIsLocked" type="submit" class="btn-primary">
              <AiIcon name="lock-open" :size="13" />
              <span>解锁</span>
            </button>
            <button
              :type="vaultIsLocked ? 'button' : 'submit'"
              class="btn-primary"
              :disabled="passphraseInput.length < 6"
              @click="vaultIsLocked ? handleEnablePassphrase() : undefined"
            >
              启用 / 更新口令
            </button>
            <button
              v-if="vaultMode === 'passphrase' && !vaultIsLocked"
              type="button"
              class="btn-ghost"
              @click="
                runtime.vault.lock();
                setStatus('已锁定并清空内存密钥');
              "
            >
              立即锁定
            </button>
            <button
              v-if="vaultMode === 'passphrase' && !vaultIsLocked"
              type="button"
              class="btn-ghost"
              @click="handleSwitchDeviceKey"
            >
              切回设备密钥
            </button>
          </div>
        </form>

        <div class="ai-danger-zone">
          <button
            type="button"
            class="btn-danger-ghost"
            @click="
              runtime.vault.clearAll();
              setStatus('已清空全部加密密钥');
            "
          >
            <AiIcon name="trash-2" :size="13" />
            <span>清空全部已存密钥</span>
          </button>
        </div>
      </template>

      <!-- 执行策略 -->
      <template v-else>
        <div class="ai-section">
          <div class="ai-field">
            <span class="ai-field__label">工具执行确认策略</span>
            <AiSelect
              :model-value="runtime.settings.value.confirmPolicy"
              :options="confirmPolicyOptions"
              aria-label="工具执行确认策略"
              @change="runtime.setConfirmPolicy($event as AiConfirmPolicy)"
            />
          </div>
          <p class="ai-helper">
            在「只读问答」模式下，权限引擎会物理拦截一切写入与删除工具，保障画布只读安全。
          </p>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.ai-subview {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  background: var(--ai-surface);
}

.ai-tabs {
  display: flex;
  padding: 0 12px;
  gap: 16px;
  border-bottom: 1px solid var(--ai-border);
  background: var(--ai-surface-chrome);
}

.ai-tabs button {
  position: relative;
  height: 36px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ai-text-muted);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.ai-tabs button.active {
  color: var(--ai-primary);
}

.ai-tabs button.active::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  background: var(--ai-primary);
}

.ai-subview__body {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: 12px;
}

.ai-notice {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 8px 7px 10px;
  border-radius: var(--ai-radius-sm);
  font-size: 11.5px;
  line-height: 1.4;
}

.ai-notice__text {
  flex: 1;
  min-width: 0;
}

.ai-notice__close {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--ai-radius-xs);
  background: transparent;
  color: currentColor;
  opacity: 0.7;
  cursor: pointer;
}

.ai-notice__close:hover {
  opacity: 1;
  background: color-mix(in oklch, currentColor 12%, transparent);
}

.ai-notice-fade-enter-active,
.ai-notice-fade-leave-active {
  transition:
    opacity 0.16s var(--ai-ease),
    transform 0.16s var(--ai-ease);
}

.ai-notice-fade-enter-from,
.ai-notice-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.ai-notice.is-ok {
  color: var(--ai-success);
  background: var(--ai-success-soft);
}

.ai-notice.is-err {
  color: var(--ai-danger);
  background: var(--ai-danger-soft);
}

.ai-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 11px;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  background: var(--ai-surface-chrome);
}

.ai-form-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ai-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin: 0;
}

.ai-vault-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 0;
}

.ai-field__label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--ai-text-secondary);
}

.ai-field__hint {
  font-size: 10.5px;
  line-height: 1.4;
  color: var(--ai-text-muted);
}

.ai-inline-status {
  font-size: 11px;
  font-weight: 400;
  color: var(--ai-text-muted);
}

.ai-inline-status.is-ready {
  color: var(--ai-success);
}

.ai-input {
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-sm);
  background-color: var(--ai-surface);
  color: var(--ai-text);
  font-size: 12px;
  box-sizing: border-box;
}

.ai-input.is-mono {
  font-family: var(--ai-font-mono);
  font-size: 11.5px;
}

.ai-pwd-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
}

.ai-pwd-wrap .ai-input {
  padding-right: 30px;
}

.ai-pwd-toggle {
  position: absolute;
  top: 50%;
  right: 4px;
  transform: translateY(-50%);
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  background: transparent;
  color: var(--ai-text-muted);
  cursor: pointer;
}

.ai-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 2px;
}

.ai-switch-row__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ai-switch-row__text strong {
  font-size: 12px;
  font-weight: 500;
}

.ai-switch-row__text span {
  font-size: 11px;
  color: var(--ai-text-muted);
}

.ai-models {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ai-search-wrap {
  position: relative;
}

.ai-search-icon {
  position: absolute;
  left: 9px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--ai-text-muted);
  pointer-events: none;
}

.ai-search-input {
  padding-left: 28px;
}

.ai-models__list {
  max-height: 176px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ai-model-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-sm);
  background: var(--ai-surface);
  color: var(--ai-text);
  cursor: pointer;
  font-size: 11.5px;
}

.ai-model-item.is-selected {
  border-color: var(--ai-primary-border);
  background: var(--ai-primary-soft);
}

.ai-model-item__id {
  font-family: var(--ai-font-mono);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-model-item__caps {
  display: flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}

.ai-model-item__caps i {
  font-style: normal;
  font-size: 10px;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--ai-surface-subtle);
  color: var(--ai-text-muted);
}

.ai-model-item__caps i.is-manual {
  background: var(--ai-primary-soft);
  color: var(--ai-primary);
}

.ai-model-item__limit {
  height: 17px;
  padding: 0 5px;
  border: 0;
  border-radius: 3px;
  background: var(--ai-surface-subtle);
  color: var(--ai-text-secondary);
  font-family: var(--ai-font-mono);
  font-size: 9.5px;
  line-height: 17px;
  cursor: pointer;
}

.ai-model-item__limit:hover {
  background: var(--ai-primary-soft);
  color: var(--ai-primary);
}

.ai-model-limits-editor {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  padding: 8px;
  border-top: 1px dashed var(--ai-border);
  background: var(--ai-surface-subtle);
}

.ai-model-limits-editor__field {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  color: var(--ai-text-muted);
  white-space: nowrap;
  flex: 1 1 130px;
  min-width: 0;
}

.ai-model-limits-editor__field .ai-input {
  height: 24px;
  padding: 0 6px;
  font-size: 11px;
  min-width: 0;
  flex: 1;
}

.btn-inline.is-muted {
  color: var(--ai-text-muted);
}

.ai-model-item__remove {
  width: 18px;
  height: 18px;
  margin-left: 2px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--ai-radius-xs);
  background: transparent;
  color: var(--ai-text-muted);
  cursor: pointer;
}

.ai-model-item__remove:hover {
  background: var(--ai-danger-soft);
  color: var(--ai-danger);
}

.ai-models-empty {
  padding: 10px 8px;
  border: 1px dashed var(--ai-border);
  border-radius: var(--ai-radius-sm);
  text-align: center;
  font-size: 11.5px;
  color: var(--ai-text-muted);
}

.btn-inline {
  height: 22px;
  padding: 0 6px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  border-radius: var(--ai-radius-xs);
  background: transparent;
  color: var(--ai-primary);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}

.btn-inline:hover:not(:disabled) {
  background: var(--ai-primary-soft);
}

.btn-inline:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ai-footer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.ai-vault-card {
  padding: 12px;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  background: var(--ai-surface-chrome);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ai-vault-card__head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.ai-vault-card__head > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ai-vault-card__head strong {
  font-size: 13px;
}

.ai-vault-card__head span {
  font-size: 11px;
  color: var(--ai-text-muted);
  font-family: var(--ai-font-mono);
}

.ai-vault-card__icon {
  color: var(--ai-success);
}

.ai-vault-card__icon.is-locked {
  color: var(--ai-warning);
}

.ai-vault-card__meta {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: var(--ai-text-muted);
  padding-top: 8px;
  border-top: 1px solid var(--ai-border);
}

.ai-btn-group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ai-danger-zone {
  padding-top: 12px;
  border-top: 1px solid var(--ai-border);
}

.ai-helper {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--ai-text-muted);
}

.btn-primary,
.btn-ghost,
.btn-danger-ghost {
  height: 30px;
  padding: 0 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border-radius: var(--ai-radius-sm);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.btn-primary {
  border: 1px solid var(--ai-primary);
  background: var(--ai-primary);
  color: var(--ai-primary-fg);
}

.btn-primary:disabled,
.btn-ghost:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.btn-ghost {
  border: 1px solid var(--ai-border);
  background: var(--ai-surface);
  color: var(--ai-text);
}

.btn-danger-ghost {
  border: 1px solid var(--ai-danger-border);
  background: transparent;
  color: var(--ai-danger);
}

.btn-danger-ghost:hover {
  background: var(--ai-danger-soft);
}

.ai-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
</style>
