<script lang="ts" setup>
import type { SkillDefinition } from '@aigen-designer/types';

import type { AiRuntimeController } from '../runtime';
import type { SkillStoreOperationResult } from '../skills/types';
import type { AiToolDefinition } from '../tools/toolRegistry';

import { computed, ref } from 'vue';

import AiSkillsPanel from './AiSkillsPanel.vue';
import AiIcon from './components/AiIcon.vue';
import AiSelect from './components/AiSelect.vue';
import AiSubViewHeader from './components/AiSubViewHeader.vue';
import AiSwitch from './components/AiSwitch.vue';

const props = defineProps<{
  disabledSkillIds?: string[];
  runtime: AiRuntimeController;
  skills?: SkillDefinition[];
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'exportSkill', id: string, done: (markdown: null | string) => void): void;
  (
    e: 'importSkill',
    raw: string,
    done: (result: SkillStoreOperationResult) => void,
  ): void;
  (e: 'removeSkill', id: string, done: (ok: boolean) => void): void;
  (e: 'toggleSkill', id: string, enabled: boolean): void;
  (
    e: 'upsertSkill',
    skill: SkillDefinition,
    done: (result: SkillStoreOperationResult) => void,
  ): void;
}>();

const tab = ref<'builtin' | 'mcp' | 'skills'>('builtin');
const effectiveSkills = computed(
  () => props.skills ?? props.runtime.skills.value,
);
const effectiveDisabledSkillIds = computed(
  () => props.disabledSkillIds ?? props.runtime.disabledSkillIds.value,
);
const keyword = ref('');
const serverName = ref('');
const serverUrl = ref('');
const serverTransport = ref<'sse' | 'streamable-http'>('streamable-http');
const serverUseProxy = ref(true);

const transportOptions = [
  { label: 'StreamableHTTP', value: 'streamable-http' },
  { label: 'SSE', value: 'sse' },
];

const domainLabels: Record<string, string> = {
  canvas: '画布节点',
  designer: '设计器控制',
  interaction: '人机协作',
  knowledge: '物料知识',
  linkage: '联动规则',
  methods: '页面 JS',
  overview: '页面概览',
  plan: '任务规划',
  skill: '技能按需加载',
  vars: '状态变量',
};

const riskLabels: Record<string, string> = {
  destructive: '危险',
  read: '只读',
  write: '写入',
};

const allTools = computed(() => props.runtime.toolRegistry.list());
const totalToolCount = computed(() => allTools.value.length);
const enabledToolCount = computed(
  () =>
    allTools.value.filter((tool) =>
      props.runtime.isToolEffectivelyEnabled(tool),
    ).length,
);

const groupedTools = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  const map = new Map<string, AiToolDefinition[]>();
  for (const tool of allTools.value) {
    if (
      kw &&
      !tool.name.toLowerCase().includes(kw) &&
      !tool.description.toLowerCase().includes(kw)
    ) {
      continue;
    }
    const arr = map.get(tool.domain) ?? [];
    arr.push(tool);
    map.set(tool.domain, arr);
  }
  return Array.from(map.entries());
});

function getSkillDisabledReason(tool: AiToolDefinition): null | string {
  const reason = props.runtime.getToolDisabledReason(tool);
  if (!reason || reason === '已手动停用') return null;
  return reason;
}

function isSkillDisabledTool(tool: AiToolDefinition): boolean {
  return Boolean(getSkillDisabledReason(tool));
}

async function handleAddMcp() {
  const name = serverName.value.trim();
  const url = serverUrl.value.trim();
  if (!name || !url) return;
  await props.runtime.addMcpServer({
    enabled: true,
    id: `srv_${Date.now().toString(36)}`,
    name,
    proxyUrl:
      props.runtime.settings.value.providers[0]?.proxyUrl || '/api/ai/proxy',
    transport: serverTransport.value,
    url,
    useProxy: serverUseProxy.value,
  });
  serverName.value = '';
  serverUrl.value = '';
}
</script>

<template>
  <div class="ai-subview">
    <AiSubViewHeader title="工具与外部 MCP" @back="emit('close')">
      <template #actions>
        <span class="tools-count-badge" data-testid="tools-header-count">
          {{ enabledToolCount }}/{{ totalToolCount }}
        </span>
      </template>
    </AiSubViewHeader>

    <div class="ai-tabs" role="tablist">
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'builtin'"
        :class="{ active: tab === 'builtin' }"
        @click="tab = 'builtin'"
      >
        内置工具（{{ enabledToolCount }}/{{ totalToolCount }}）
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'mcp'"
        :class="{ active: tab === 'mcp' }"
        @click="tab = 'mcp'"
      >
        外部 MCP（{{ runtime.mcpStates.value.length }}）
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'skills'"
        :class="{ active: tab === 'skills' }"
        @click="tab = 'skills'"
      >
        技能（{{ effectiveSkills.length }}）
      </button>
    </div>

    <div class="ai-subview__body">
      <template v-if="tab === 'builtin'">
        <div class="ai-search-wrap">
          <AiIcon name="search" :size="13" class="ai-search-icon" />
          <input
            v-model="keyword"
            class="ai-input ai-search-input"
            placeholder="搜索工具名或用途…"
          />
        </div>

        <div
          v-for="[domain, tools] in groupedTools"
          :key="domain"
          class="tool-group"
        >
          <div class="tool-group__title">
            {{ domainLabels[domain] || domain }}
          </div>
          <div
            v-for="tool in tools"
            :key="tool.name"
            class="tool-row"
            :class="{ 'is-skill-disabled': isSkillDisabledTool(tool) }"
          >
            <div class="tool-row__info">
              <div class="tool-row__top">
                <code>{{ tool.name }}</code>
                <span class="risk-tag" :class="`is-${tool.riskLevel}`">
                  {{ riskLabels[tool.riskLevel] }}
                </span>
                <span
                  v-if="getSkillDisabledReason(tool)"
                  class="skill-disabled-tag"
                >
                  {{ getSkillDisabledReason(tool) }}
                </span>
              </div>
              <div class="tool-row__desc">{{ tool.description }}</div>
            </div>
            <AiSwitch
              :aria-label="`切换 ${tool.name}`"
              :disabled="isSkillDisabledTool(tool)"
              :model-value="runtime.isToolEffectivelyEnabled(tool)"
              :title="getSkillDisabledReason(tool) ?? undefined"
              @update:model-value="runtime.setToolEnabled(tool.name, $event)"
            />
          </div>
        </div>
      </template>

      <AiSkillsPanel
        v-else-if="tab === 'skills'"
        :disabled-skill-ids="effectiveDisabledSkillIds"
        :skills="effectiveSkills"
        @export-skill="(id, done) => emit('exportSkill', id, done)"
        @import-skill="(raw, done) => emit('importSkill', raw, done)"
        @remove-skill="(id, done) => emit('removeSkill', id, done)"
        @toggle-skill="(id, enabled) => emit('toggleSkill', id, enabled)"
        @upsert-skill="(skill, done) => emit('upsertSkill', skill, done)"
      />

      <template v-else>
        <div class="mcp-form">
          <input
            v-model="serverName"
            class="ai-input"
            placeholder="服务名称（如 ERP 业务工具）"
          />
          <input
            v-model="serverUrl"
            class="ai-input is-mono"
            placeholder="https://example.com/mcp"
          />
          <div class="mcp-form__row">
            <AiSelect
              :model-value="serverTransport"
              :options="transportOptions"
              aria-label="选择 MCP 传输协议"
              @update:model-value="
                serverTransport = $event as 'sse' | 'streamable-http'
              "
            />
            <div class="mcp-proxy-toggle">
              <span>代理转发</span>
              <AiSwitch
                aria-label="MCP 走代理转发"
                :model-value="serverUseProxy"
                @update:model-value="serverUseProxy = $event"
              />
            </div>
          </div>
          <button
            type="button"
            class="btn-primary"
            :disabled="!serverName.trim() || !serverUrl.trim()"
            @click="handleAddMcp"
          >
            <AiIcon name="plug" :size="13" />
            <span>添加并连接</span>
          </button>
        </div>

        <div v-if="runtime.mcpStates.value.length === 0" class="ai-empty-mini">
          <AiIcon name="plug" :size="18" />
          <span>尚未接入外部 MCP Server</span>
        </div>

        <div
          v-for="item in runtime.mcpStates.value"
          :key="item.config.id"
          class="mcp-card"
        >
          <div class="mcp-card__top">
            <span class="mcp-dot" :class="`is-${item.status}`"></span>
            <strong>{{ item.config.name }}</strong>
            <span class="mcp-status">{{ item.status }}</span>
          </div>
          <div class="mcp-card__url">{{ item.config.url }}</div>
          <div class="mcp-card__meta">
            {{ item.config.transport }} · 已发现
            {{ item.toolNames.length }} 个工具
          </div>
          <div v-if="item.error" class="mcp-card__err">{{ item.error }}</div>
          <div class="mcp-card__ops">
            <button
              v-if="item.status !== 'connected'"
              type="button"
              class="btn-ghost"
              @click="runtime.connectMcpServer(item.config.id)"
            >
              连接
            </button>
            <button
              v-else
              type="button"
              class="btn-ghost"
              @click="runtime.disconnectMcpServer(item.config.id)"
            >
              断开
            </button>
            <button
              type="button"
              class="btn-danger-ghost"
              @click="runtime.removeMcpServer(item.config.id)"
            >
              移除
            </button>
          </div>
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

.ai-search-input {
  padding-left: 28px;
}

.tool-group__title {
  font-size: 11px;
  font-weight: 600;
  color: var(--ai-text-muted);
  margin-bottom: 6px;
}

.tool-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  background: var(--ai-surface-chrome);
  margin-bottom: 6px;
}

.tool-row.is-skill-disabled {
  opacity: 0.78;
}

.tools-count-badge {
  font-size: 11px;
  font-weight: 500;
  padding: 0 7px;
  line-height: 18px;
  border-radius: 999px;
  background: var(--ai-surface-subtle);
  color: var(--ai-text-muted);
  font-variant-numeric: tabular-nums;
}

.skill-disabled-tag {
  font-size: 10px;
  padding: 0 5px;
  line-height: 16px;
  border-radius: var(--ai-radius-xs);
  color: var(--ai-text-muted);
  background: var(--ai-surface-subtle);
  border: 1px solid var(--ai-border);
  white-space: nowrap;
}

.tool-row__info {
  flex: 1;
  min-width: 0;
}

.tool-row__top {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.tool-row__top code {
  font-family: var(--ai-font-mono);
  font-weight: 500;
  color: var(--ai-text);
}

.tool-row__desc {
  font-size: 11px;
  line-height: 1.45;
  color: var(--ai-text-muted);
  margin-top: 3px;
}

.risk-tag {
  font-size: 10px;
  padding: 0 5px;
  line-height: 16px;
  border-radius: var(--ai-radius-xs);
  background: var(--ai-surface-subtle);
}

.risk-tag.is-read {
  color: var(--ai-primary);
  background: var(--ai-primary-soft);
}

.risk-tag.is-write {
  color: var(--ai-warning);
  background: var(--ai-warning-soft);
}

.risk-tag.is-destructive {
  color: var(--ai-danger);
  background: var(--ai-danger-soft);
}

.mcp-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 11px;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  background: var(--ai-surface-chrome);
}

.mcp-form__row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.mcp-proxy-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--ai-text-secondary);
  white-space: nowrap;
}

.ai-empty-mini {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 28px 0;
  color: var(--ai-text-muted);
  font-size: 12px;
}

.mcp-card {
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  padding: 10px;
  font-size: 11.5px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.mcp-card__top {
  display: flex;
  align-items: center;
  gap: 6px;
}

.mcp-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ai-text-muted);
}

.mcp-dot.is-connected {
  background: var(--ai-success);
}

.mcp-dot.is-error {
  background: var(--ai-danger);
}

.mcp-dot.is-connecting {
  background: var(--ai-primary);
}

.mcp-status {
  margin-left: auto;
  font-size: 10.5px;
  color: var(--ai-text-muted);
}

.mcp-card__url,
.mcp-card__meta {
  color: var(--ai-text-muted);
  word-break: break-all;
}

.mcp-card__err {
  color: var(--ai-danger);
}

.mcp-card__ops {
  display: flex;
  gap: 6px;
  margin-top: 4px;
}

.btn-primary,
.btn-ghost,
.btn-danger-ghost {
  height: 28px;
  padding: 0 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border-radius: var(--ai-radius-sm);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.btn-primary {
  border: 1px solid var(--ai-primary);
  background: var(--ai-primary);
  color: var(--ai-primary-fg);
}

.btn-primary:disabled {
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
</style>
