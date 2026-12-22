<script lang="ts" setup>
import type { SkillDefinition, SkillSource } from '@aigen-designer/types';

import type { SkillStoreOperationResult } from '../skills/types';

import { computed, reactive, ref } from 'vue';

import { isValidSkillId, normalizeSkillId } from '../skills/frontmatter';
import { MAX_SKILL_BODY_CHARS } from '../skills/types';
import AiIcon from './components/AiIcon.vue';
import AiSwitch from './components/AiSwitch.vue';

defineOptions({ name: 'AiSkillsPanel' });

const props = defineProps<{
  disabledSkillIds: string[];
  skills: SkillDefinition[];
}>();

const emit = defineEmits<{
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

type PanelView = 'editor' | 'import' | 'list' | 'preview';

const SOURCE_GROUPS: Array<{ label: string; source: SkillSource }> = [
  { label: '内置', source: 'builtin' },
  { label: '宿主', source: 'host' },
  { label: '自定义', source: 'user' },
];

const SOURCE_LABELS: Record<SkillSource, string> = {
  builtin: '内置',
  host: '宿主',
  user: '自定义',
};

const view = ref<PanelView>('list');
const keyword = ref('');
const feedback = ref<null | { message: string; type: 'error' | 'success' }>(
  null,
);
const previewSkillId = ref<null | string>(null);
const expandedResources = ref<Set<string>>(new Set());
const copiedBody = ref(false);
const confirmDeleteId = ref<null | string>(null);

// 新建/编辑表单状态
const editingExistingId = ref<null | string>(null);
const formError = ref('');
const formState = reactive({
  allowedToolsText: '',
  body: '',
  description: '',
  disableModelInvocation: false,
  id: '',
  name: '',
  summary: '',
  userInvocable: true,
  whenToUse: '',
});

// 导入状态
const importText = ref('');
const importError = ref('');
const fileInputRef = ref<HTMLInputElement | null>(null);

const disabledSet = computed(() => new Set(props.disabledSkillIds));

const groupedSkills = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  const buckets = new Map<SkillSource, SkillDefinition[]>([
    ['builtin', []],
    ['host', []],
    ['user', []],
  ]);

  for (const skill of props.skills) {
    if (kw) {
      const hay = [
        skill.id,
        skill.manifest.name,
        skill.manifest.description,
        skill.manifest.whenToUse ?? '',
        ...(skill.keywords ?? []),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(kw)) continue;
    }
    const list = buckets.get(skill.source);
    if (list) list.push(skill);
  }

  return SOURCE_GROUPS.map((group) => ({
    ...group,
    items: buckets.get(group.source) ?? [],
  })).filter((group) => group.items.length > 0);
});

const previewSkill = computed(() => {
  if (!previewSkillId.value) return null;
  return props.skills.find((s) => s.id === previewSkillId.value) ?? null;
});

const previewResources = computed(() => {
  const resources = previewSkill.value?.resources;
  if (!resources) return [];
  return Object.entries(resources);
});

const bodyCharCount = computed(() => formState.body.length);
const isBodyTooLarge = computed(
  () => bodyCharCount.value > MAX_SKILL_BODY_CHARS,
);

const importPlaceholder = `---
id: my-custom-skill
name: 自定义规范
description: 描述此技能的用途
when-to-use: 当用户需要xxx时触发
disable-model-invocation: false
user-invocable: true
---

# 规范正文

在这里编写面向模型的 Markdown 指令。`;

function isEnabled(id: string): boolean {
  return !disabledSet.value.has(id);
}

function setFeedback(type: 'error' | 'success', message: string) {
  feedback.value = { message, type };
}

function openPreview(skill: SkillDefinition) {
  feedback.value = null;
  confirmDeleteId.value = null;
  previewSkillId.value = skill.id;
  expandedResources.value = new Set();
  copiedBody.value = false;
  view.value = 'preview';
}

function toggleResource(key: string) {
  const next = new Set(expandedResources.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  expandedResources.value = next;
}

async function copyPreviewBody() {
  const body = previewSkill.value?.body;
  if (!body) return;
  try {
    await navigator.clipboard.writeText(body);
    copiedBody.value = true;
    window.setTimeout(() => {
      copiedBody.value = false;
    }, 1500);
  } catch {
    setFeedback('error', '复制失败，请手动选中文本复制');
  }
}

function handleExport(skill: SkillDefinition) {
  emit('exportSkill', skill.id, (markdown) => {
    if (!markdown) {
      setFeedback('error', `无法导出技能「${skill.manifest.name}」`);
      return;
    }
    try {
      const blob = new Blob([markdown], {
        type: 'text/markdown;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${skill.id}.SKILL.md`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setFeedback('success', `已导出 ${skill.id}.SKILL.md`);
    } catch {
      setFeedback('error', '浏览器不支持导出下载');
    }
  });
}

function openCreateEditor() {
  feedback.value = null;
  confirmDeleteId.value = null;
  editingExistingId.value = null;
  formError.value = '';
  formState.id = '';
  formState.name = '';
  formState.description = '';
  formState.whenToUse = '';
  formState.summary = '';
  formState.allowedToolsText = '';
  formState.disableModelInvocation = false;
  formState.userInvocable = true;
  formState.body = '';
  view.value = 'editor';
}

function openEditEditor(skill: SkillDefinition) {
  feedback.value = null;
  confirmDeleteId.value = null;
  editingExistingId.value = skill.id;
  formError.value = '';
  formState.id = skill.id;
  formState.name = skill.manifest.name;
  formState.description = skill.manifest.description;
  formState.whenToUse = skill.manifest.whenToUse ?? '';
  formState.summary = skill.summary ?? '';
  formState.allowedToolsText = (skill.manifest.allowedTools ?? []).join(', ');
  formState.disableModelInvocation = Boolean(
    skill.manifest.disableModelInvocation,
  );
  formState.userInvocable = skill.manifest.userInvocable !== false;
  formState.body = skill.body;
  view.value = 'editor';
}

function handleSaveSkill() {
  formError.value = '';
  const rawId = editingExistingId.value ?? formState.id.trim();
  const resolvedId =
    editingExistingId.value ??
    (isValidSkillId(rawId) ? rawId : normalizeSkillId(rawId));

  if (!resolvedId || !isValidSkillId(resolvedId)) {
    formError.value =
      '技能 ID 非法（仅允许字母、数字、-、_，以字母或数字开头，长度 1–64）';
    return;
  }
  const name = formState.name.trim();
  const description = formState.description.trim();
  if (!name) {
    formError.value = '请填写技能名称';
    return;
  }
  if (!description) {
    formError.value = '请填写技能简介';
    return;
  }
  if (formState.body.length > MAX_SKILL_BODY_CHARS) {
    formError.value = `正文长度 ${formState.body.length} 字符超出上限 ${MAX_SKILL_BODY_CHARS} 字符`;
    return;
  }

  const existing = editingExistingId.value
    ? props.skills.find((s) => s.id === editingExistingId.value)
    : undefined;

  const allowedTools = formState.allowedToolsText
    .split(/[,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const skill: SkillDefinition = {
    body: formState.body.trim(),
    id: resolvedId,
    keywords: existing?.keywords ? [...existing.keywords] : undefined,
    manifest: {
      ...existing?.manifest,
      allowedTools: allowedTools.length > 0 ? allowedTools : undefined,
      description,
      disableModelInvocation: formState.disableModelInvocation,
      name,
      userInvocable: formState.userInvocable,
      whenToUse: formState.whenToUse.trim() || undefined,
    },
    resources: existing?.resources,
    source: 'user',
    summary: formState.summary.trim() || undefined,
  };

  emit('upsertSkill', skill, (result) => {
    if (!result.ok) {
      formError.value = result.error?.message || '保存技能失败，请检查输入';
      return;
    }
    const isEdit = Boolean(editingExistingId.value);
    view.value = 'list';
    setFeedback(
      'success',
      result.persisted === false
        ? `已${isEdit ? '更新' : '创建'}技能「${name}」（当前环境使用内存暂存）`
        : `已${isEdit ? '更新' : '创建'}技能「${name}」`,
    );
  });
}

function handleDeleteSkill(skill: SkillDefinition) {
  if (confirmDeleteId.value !== skill.id) {
    confirmDeleteId.value = skill.id;
    return;
  }
  confirmDeleteId.value = null;
  emit('removeSkill', skill.id, (ok) => {
    if (!ok) {
      setFeedback('error', `删除技能「${skill.manifest.name}」失败`);
      return;
    }
    if (previewSkillId.value === skill.id) {
      previewSkillId.value = null;
      view.value = 'list';
    }
    setFeedback('success', `已删除自定义技能「${skill.manifest.name}」`);
  });
}

function openImportView() {
  feedback.value = null;
  confirmDeleteId.value = null;
  importError.value = '';
  view.value = 'import';
}

function triggerFilePick() {
  fileInputRef.value?.click();
}

function handleFileChange(event: Event) {
  const input = event.target as HTMLInputElement | null;
  const file = input?.files?.[0];
  if (!file) return;
  importError.value = '';
  const reader = new FileReader();
  reader.addEventListener('load', () => {
    importText.value = typeof reader.result === 'string' ? reader.result : '';
  });
  reader.addEventListener('error', () => {
    importError.value = '读取本地文件失败，请直接粘贴 SKILL.md 内容';
  });
  reader.readAsText(file, 'utf8');
  // 清空 value 以允许重复选择同一文件
  if (input) input.value = '';
}

function handleImportSubmit() {
  importError.value = '';
  const raw = importText.value.trim();
  if (!raw) {
    importError.value = '请先粘贴 SKILL.md 内容或选择本地 .md/.txt 文件';
    return;
  }
  emit('importSkill', raw, (result) => {
    if (!result.ok) {
      importError.value =
        result.error?.message || '导入失败，请检查 frontmatter 格式';
      return;
    }
    importText.value = '';
    view.value = 'list';
    setFeedback(
      'success',
      result.persisted === false
        ? '已导入技能（当前环境使用内存暂存）'
        : '已成功导入自定义技能',
    );
  });
}

function backToList() {
  view.value = 'list';
  formError.value = '';
  importError.value = '';
  confirmDeleteId.value = null;
}
</script>

<template>
  <div class="skills-panel">
    <!-- 全局内联反馈条 -->
    <div
      v-if="feedback && view === 'list'"
      class="skills-banner"
      :class="`is-${feedback.type}`"
      role="status"
    >
      <AiIcon
        :name="feedback.type === 'success' ? 'circle-check' : 'triangle-alert'"
        :size="13"
      />
      <span class="skills-banner__text">{{ feedback.message }}</span>
      <button
        type="button"
        class="skills-banner__close"
        aria-label="关闭提示"
        @click="feedback = null"
      >
        <AiIcon name="x" :size="11" />
      </button>
    </div>

    <!-- 列表视图 -->
    <template v-if="view === 'list'">
      <div class="skills-toolbar">
        <div class="ai-search-wrap skills-search">
          <AiIcon name="search" :size="13" class="ai-search-icon" />
          <input
            v-model="keyword"
            class="ai-input ai-search-input"
            placeholder="搜索技能名、ID 或用途…"
          />
        </div>
        <button
          type="button"
          class="btn-ghost skills-tool-btn"
          title="导入 SKILL.md"
          @click="openImportView"
        >
          <AiIcon name="file-json" :size="13" />
          <span>导入</span>
        </button>
        <button
          type="button"
          class="btn-primary skills-tool-btn"
          title="新建自定义技能"
          @click="openCreateEditor"
        >
          <AiIcon name="plus" :size="13" />
          <span>新建</span>
        </button>
      </div>

      <div v-if="groupedSkills.length === 0" class="ai-empty-mini">
        <AiIcon name="sparkles" :size="18" />
        <span>{{ keyword.trim() ? '未找到匹配的技能' : '暂无可用技能' }}</span>
      </div>

      <div
        v-for="group in groupedSkills"
        :key="group.source"
        class="skill-group"
      >
        <div class="skill-group__title">
          <span>{{ group.label }}</span>
          <span class="skill-group__count">{{ group.items.length }}</span>
        </div>

        <div v-for="skill in group.items" :key="skill.id" class="skill-row">
          <div class="skill-row__main">
            <div class="skill-row__top">
              <span class="skill-row__name">{{ skill.manifest.name }}</span>
              <span
                class="skill-badge"
                :class="
                  skill.manifest.disableModelInvocation
                    ? 'is-manual'
                    : 'is-auto'
                "
              >
                {{
                  skill.manifest.disableModelInvocation ? '仅手动' : '模型自动'
                }}
              </span>
              <span
                v-if="skill.manifest.userInvocable === false"
                class="skill-badge is-muted"
              >
                禁手动
              </span>
            </div>
            <div class="skill-row__id">
              <code>{{ skill.id }}</code>
            </div>
            <div class="skill-row__desc">
              {{ skill.manifest.whenToUse || skill.manifest.description }}
            </div>
            <div class="skill-row__ops">
              <button
                type="button"
                class="skill-op-btn"
                title="预览详情"
                @click="openPreview(skill)"
              >
                <AiIcon name="eye" :size="12" />
                <span>预览</span>
              </button>
              <button
                v-if="skill.source === 'user'"
                type="button"
                class="skill-op-btn"
                title="编辑技能"
                @click="openEditEditor(skill)"
              >
                <AiIcon name="code-2" :size="12" />
                <span>编辑</span>
              </button>
              <button
                v-if="skill.source === 'user'"
                type="button"
                class="skill-op-btn is-danger"
                :class="{
                  'is-confirm': confirmDeleteId === skill.id,
                }"
                :title="
                  confirmDeleteId === skill.id ? '再次点击确认删除' : '删除技能'
                "
                @click="handleDeleteSkill(skill)"
              >
                <AiIcon name="trash-2" :size="12" />
                <span>{{
                  confirmDeleteId === skill.id ? '确认删除' : '删除'
                }}</span>
              </button>
              <button
                v-if="skill.source === 'user' && confirmDeleteId === skill.id"
                type="button"
                class="skill-op-btn"
                @click="confirmDeleteId = null"
              >
                <span>取消</span>
              </button>
            </div>
          </div>

          <AiSwitch
            :aria-label="`切换技能 ${skill.manifest.name}`"
            :model-value="isEnabled(skill.id)"
            @update:model-value="emit('toggleSkill', skill.id, $event)"
          />
        </div>
      </div>
    </template>

    <!-- 只读详情预览视图 -->
    <template v-else-if="view === 'preview' && previewSkill">
      <div class="skills-subbar">
        <button type="button" class="skill-back-btn" @click="backToList">
          <AiIcon name="chevron-left" :size="14" />
          <span>返回列表</span>
        </button>
        <div class="skills-subbar__actions">
          <button
            v-if="previewSkill.source === 'user'"
            type="button"
            class="btn-ghost skills-tool-btn"
            @click="openEditEditor(previewSkill)"
          >
            <AiIcon name="code-2" :size="12" />
            <span>编辑</span>
          </button>
          <button
            type="button"
            class="btn-primary skills-tool-btn"
            @click="handleExport(previewSkill)"
          >
            <AiIcon name="download" :size="12" />
            <span>导出 SKILL.md</span>
          </button>
        </div>
      </div>

      <div class="skill-detail-card">
        <div class="skill-detail-head">
          <div class="skill-detail-title">{{ previewSkill.manifest.name }}</div>
          <span
            class="skill-badge"
            :class="
              previewSkill.manifest.disableModelInvocation
                ? 'is-manual'
                : 'is-auto'
            "
          >
            {{
              previewSkill.manifest.disableModelInvocation
                ? '仅手动'
                : '模型自动'
            }}
          </span>
        </div>

        <div class="skill-meta-grid">
          <span class="skill-meta-label">ID</span>
          <code class="skill-meta-val">{{ previewSkill.id }}</code>

          <span class="skill-meta-label">来源</span>
          <span class="skill-meta-val">{{
            SOURCE_LABELS[previewSkill.source]
          }}</span>

          <span class="skill-meta-label">用户调用</span>
          <span class="skill-meta-val">{{
            previewSkill.manifest.userInvocable === false ? '禁用' : '允许'
          }}</span>

          <template v-if="previewSkill.manifest.license">
            <span class="skill-meta-label">许可证</span>
            <span class="skill-meta-val">{{
              previewSkill.manifest.license
            }}</span>
          </template>

          <template v-if="previewSkill.manifest.compatibility">
            <span class="skill-meta-label">兼容性</span>
            <span class="skill-meta-val">{{
              previewSkill.manifest.compatibility
            }}</span>
          </template>

          <span class="skill-meta-label">简介</span>
          <span class="skill-meta-val">{{
            previewSkill.manifest.description
          }}</span>

          <template v-if="previewSkill.manifest.whenToUse">
            <span class="skill-meta-label">触发时机</span>
            <span class="skill-meta-val">{{
              previewSkill.manifest.whenToUse
            }}</span>
          </template>

          <template v-if="previewSkill.summary">
            <span class="skill-meta-label">摘要</span>
            <span class="skill-meta-val">{{ previewSkill.summary }}</span>
          </template>

          <template
            v-if="
              previewSkill.manifest.allowedTools &&
              previewSkill.manifest.allowedTools.length > 0
            "
          >
            <span class="skill-meta-label">推荐工具</span>
            <div class="skill-chip-list">
              <code
                v-for="toolName in previewSkill.manifest.allowedTools"
                :key="toolName"
                class="skill-mini-chip"
              >
                {{ toolName }}
              </code>
            </div>
          </template>

          <template
            v-if="previewSkill.keywords && previewSkill.keywords.length > 0"
          >
            <span class="skill-meta-label">关键词</span>
            <div class="skill-chip-list">
              <span
                v-for="kw in previewSkill.keywords"
                :key="kw"
                class="skill-mini-chip"
              >
                {{ kw }}
              </span>
            </div>
          </template>
        </div>
      </div>

      <div class="skill-section">
        <div class="skill-section__head">
          <span>正文内容（{{ previewSkill.body.length }} 字符）</span>
          <button type="button" class="skill-op-btn" @click="copyPreviewBody">
            <AiIcon :name="copiedBody ? 'check' : 'copy'" :size="12" />
            <span>{{ copiedBody ? '已复制' : '复制' }}</span>
          </button>
        </div>
        <pre class="skill-pre">{{ previewSkill.body }}</pre>
      </div>

      <div v-if="previewResources.length > 0" class="skill-section">
        <div class="skill-section__head">
          <span>内联资源（{{ previewResources.length }}）</span>
        </div>
        <div
          v-for="[resKey, res] in previewResources"
          :key="resKey"
          class="skill-res-item"
        >
          <button
            type="button"
            class="skill-res-head"
            :aria-expanded="expandedResources.has(resKey)"
            @click="toggleResource(resKey)"
          >
            <AiIcon
              :name="
                expandedResources.has(resKey) ? 'chevron-down' : 'chevron-right'
              "
              :size="13"
            />
            <span class="skill-res-title">{{ res.title || resKey }}</span>
            <span class="skill-badge is-muted">
              {{ res.kind === 'template' ? '模板' : '参考' }}
            </span>
          </button>
          <pre
            v-if="expandedResources.has(resKey)"
            class="skill-pre is-nested"
            v-text="res.content"
          ></pre>
        </div>
      </div>
    </template>

    <!-- 新建/编辑表单视图 -->
    <template v-else-if="view === 'editor'">
      <div class="skills-subbar">
        <button type="button" class="skill-back-btn" @click="backToList">
          <AiIcon name="chevron-left" :size="14" />
          <span>取消</span>
        </button>
        <span class="skills-subbar__title">
          {{ editingExistingId ? '编辑自定义技能' : '新建自定义技能' }}
        </span>
      </div>

      <div v-if="formError" class="skills-banner is-error" role="alert">
        <AiIcon name="triangle-alert" :size="13" />
        <span class="skills-banner__text">{{ formError }}</span>
      </div>

      <form class="skill-form" @submit.prevent="handleSaveSkill">
        <label class="skill-field">
          <span class="skill-field__label">技能 ID *</span>
          <input
            v-model="formState.id"
            class="ai-input is-mono"
            :disabled="Boolean(editingExistingId)"
            placeholder="例如 order-form-rules"
          />
        </label>

        <label class="skill-field">
          <span class="skill-field__label">名称 *</span>
          <input
            v-model="formState.name"
            class="ai-input"
            placeholder="例如 订单表单规范"
          />
        </label>

        <label class="skill-field">
          <span class="skill-field__label">简介 *</span>
          <input
            v-model="formState.description"
            class="ai-input"
            placeholder="简短描述此技能解决的问题"
          />
        </label>

        <label class="skill-field">
          <span class="skill-field__label">触发时机（whenToUse）</span>
          <input
            v-model="formState.whenToUse"
            class="ai-input"
            placeholder="例如 当需要创建或修改订单表单时加载"
          />
        </label>

        <label class="skill-field">
          <span class="skill-field__label">摘要（压缩降级兜底）</span>
          <input
            v-model="formState.summary"
            class="ai-input"
            placeholder="可选，超预算时仅注入该摘要"
          />
        </label>

        <label class="skill-field">
          <span class="skill-field__label">推荐工具（逗号分隔）</span>
          <input
            v-model="formState.allowedToolsText"
            class="ai-input is-mono"
            placeholder="例如 get_page_overview, update_node"
          />
        </label>

        <div class="skill-switch-row">
          <div>
            <div class="skill-switch-row__title">仅手动调用</div>
            <div class="skill-switch-row__desc">
              开启后不会出现在模型自动技能目录中
            </div>
          </div>
          <AiSwitch
            aria-label="仅手动调用"
            :model-value="formState.disableModelInvocation"
            @update:model-value="formState.disableModelInvocation = $event"
          />
        </div>

        <div class="skill-switch-row">
          <div>
            <div class="skill-switch-row__title">允许用户调用</div>
            <div class="skill-switch-row__desc">
              开启后可通过 /skills 与 @ 菜单挂载
            </div>
          </div>
          <AiSwitch
            aria-label="允许用户调用"
            :model-value="formState.userInvocable"
            @update:model-value="formState.userInvocable = $event"
          />
        </div>

        <label class="skill-field">
          <span class="skill-field__label-row">
            <span class="skill-field__label">技能正文（Markdown）</span>
            <span
              class="skill-char-count"
              :class="{ 'is-over': isBodyTooLarge }"
            >
              {{ bodyCharCount }} / {{ MAX_SKILL_BODY_CHARS }}
            </span>
          </span>
          <textarea
            v-model="formState.body"
            rows="9"
            class="skill-textarea"
            placeholder="输入面向 AI 的规范说明、示例或约束条目…"
          ></textarea>
        </label>

        <div class="skill-form__ops">
          <button type="button" class="btn-ghost" @click="backToList">
            取消
          </button>
          <button type="submit" class="btn-primary" :disabled="isBodyTooLarge">
            <AiIcon name="check" :size="13" />
            <span>保存技能</span>
          </button>
        </div>
      </form>
    </template>

    <!-- SKILL.md 导入视图 -->
    <template v-else-if="view === 'import'">
      <div class="skills-subbar">
        <button type="button" class="skill-back-btn" @click="backToList">
          <AiIcon name="chevron-left" :size="14" />
          <span>返回列表</span>
        </button>
        <span class="skills-subbar__title">导入 SKILL.md</span>
      </div>

      <div v-if="importError" class="skills-banner is-error" role="alert">
        <AiIcon name="triangle-alert" :size="13" />
        <span class="skills-banner__text">{{ importError }}</span>
      </div>

      <div class="skill-form">
        <div class="skill-import-head">
          <span class="skill-import-tip">
            支持标准 YAML frontmatter 的 SKILL.md 文本
          </span>
          <button
            type="button"
            class="btn-ghost skills-tool-btn"
            @click="triggerFilePick"
          >
            <AiIcon name="file-json" :size="12" />
            <span>选择本地文件</span>
          </button>
          <input
            ref="fileInputRef"
            type="file"
            accept=".md,.markdown,.txt"
            hidden
            @change="handleFileChange"
          />
        </div>

        <textarea
          v-model="importText"
          rows="12"
          class="skill-textarea"
          :placeholder="importPlaceholder"
        ></textarea>

        <div class="skill-form__ops">
          <button
            type="button"
            class="btn-ghost"
            :disabled="!importText"
            @click="
              importText = '';
              importError = '';
            "
          >
            清空
          </button>
          <button
            type="button"
            class="btn-primary"
            :disabled="!importText.trim()"
            @click="handleImportSubmit"
          >
            <AiIcon name="check" :size="13" />
            <span>校验并导入</span>
          </button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.skills-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.skills-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
}

.skills-search {
  flex: 1;
  min-width: 0;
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
  height: 30px;
  padding: 0 9px;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-sm);
  background-color: var(--ai-surface);
  color: var(--ai-text);
  font-size: 12px;
  box-sizing: border-box;
}

.ai-input:disabled {
  background-color: var(--ai-surface-subtle);
  color: var(--ai-text-muted);
  cursor: not-allowed;
}

.ai-input.is-mono {
  font-family: var(--ai-font-mono);
  font-size: 11.5px;
}

.ai-search-input {
  padding-left: 28px;
}

.skills-tool-btn {
  height: 30px;
  padding: 0 9px;
  white-space: nowrap;
  flex-shrink: 0;
  font-size: 11.5px;
}

.skills-banner {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 7px 9px;
  border-radius: var(--ai-radius-sm);
  font-size: 11.5px;
  line-height: 1.45;
  border: 1px solid transparent;
}

.skills-banner.is-success {
  color: var(--ai-success);
  background: var(--ai-success-soft);
  border-color: color-mix(in oklch, var(--ai-success) 30%, transparent);
}

.skills-banner.is-error {
  color: var(--ai-danger);
  background: var(--ai-danger-soft);
  border-color: var(--ai-danger-border);
}

.skills-banner__text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}

.skills-banner__close {
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  background: transparent;
  color: currentColor;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  opacity: 0.7;
}

.skills-banner__close:hover {
  opacity: 1;
}

.skill-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.skill-group__title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-weight: 600;
  color: var(--ai-text-muted);
}

.skill-group__count {
  padding: 0 5px;
  line-height: 15px;
  border-radius: 999px;
  background: var(--ai-surface-subtle);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.skill-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 10px;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  background: var(--ai-surface-chrome);
}

.skill-row__main {
  flex: 1;
  min-width: 0;
}

.skill-row__top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.skill-row__name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ai-text);
}

.skill-row__id {
  margin-top: 2px;
}

.skill-row__id code {
  font-family: var(--ai-font-mono);
  font-size: 10.5px;
  color: var(--ai-text-muted);
}

.skill-row__desc {
  margin-top: 4px;
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--ai-text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.skill-row__ops {
  margin-top: 6px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.skill-op-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 22px;
  padding: 0 6px;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-xs);
  background: var(--ai-surface);
  color: var(--ai-text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.skill-op-btn:hover {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}

.skill-op-btn.is-danger {
  color: var(--ai-danger);
  border-color: var(--ai-danger-border);
  background: transparent;
}

.skill-op-btn.is-confirm {
  background: var(--ai-danger-soft);
  font-weight: 600;
}

.skill-badge {
  font-size: 10px;
  padding: 0 5px;
  line-height: 16px;
  border-radius: var(--ai-radius-xs);
  white-space: nowrap;
}

.skill-badge.is-auto {
  color: var(--ai-primary);
  background: var(--ai-primary-soft);
}

.skill-badge.is-manual {
  color: var(--ai-warning);
  background: var(--ai-warning-soft);
}

.skill-badge.is-muted {
  color: var(--ai-text-muted);
  background: var(--ai-surface-subtle);
}

.skills-subbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.skills-subbar__title {
  font-size: 12px;
  font-weight: 600;
  color: var(--ai-text);
}

.skills-subbar__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.skill-back-btn {
  height: 28px;
  padding: 0 6px 0 2px;
  border: 0;
  border-radius: var(--ai-radius-xs);
  background: transparent;
  color: var(--ai-text-secondary);
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  cursor: pointer;
}

.skill-back-btn:hover {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}

.skill-detail-card {
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  background: var(--ai-surface-chrome);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.skill-detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.skill-detail-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--ai-text);
}

.skill-meta-grid {
  display: grid;
  grid-template-columns: 62px 1fr;
  gap: 5px 8px;
  font-size: 11.5px;
  line-height: 1.45;
}

.skill-meta-label {
  color: var(--ai-text-muted);
}

.skill-meta-val {
  color: var(--ai-text-secondary);
  word-break: break-word;
}

.skill-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.skill-mini-chip {
  padding: 0 6px;
  line-height: 18px;
  border-radius: var(--ai-radius-xs);
  background: var(--ai-surface-subtle);
  color: var(--ai-text-secondary);
  font-family: var(--ai-font-mono);
  font-size: 10.5px;
}

.skill-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.skill-section__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ai-text-secondary);
}

.skill-pre {
  margin: 0;
  padding: 9px 10px;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  background: var(--ai-code-bg);
  color: var(--ai-text);
  font-family: var(--ai-font-mono);
  font-size: 11px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 280px;
  overflow-y: auto;
}

.skill-pre.is-nested {
  border-top: 0;
  border-radius: 0 0 var(--ai-radius-sm) var(--ai-radius-sm);
}

.skill-res-item {
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-sm);
  overflow: hidden;
}

.skill-res-head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 9px;
  border: 0;
  background: var(--ai-surface-chrome);
  color: var(--ai-text);
  font-size: 11.5px;
  cursor: pointer;
  text-align: left;
}

.skill-res-head:hover {
  background: var(--ai-surface-hover);
}

.skill-res-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.skill-form {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.skill-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.skill-field__label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.skill-field__label {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--ai-text-secondary);
}

.skill-char-count {
  font-size: 11px;
  color: var(--ai-text-muted);
  font-variant-numeric: tabular-nums;
}

.skill-char-count.is-over {
  color: var(--ai-danger);
  font-weight: 600;
}

.skill-textarea {
  width: 100%;
  padding: 8px 9px;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-sm);
  background: var(--ai-surface);
  color: var(--ai-text);
  font-family: var(--ai-font-mono);
  font-size: 11.5px;
  line-height: 1.5;
  resize: vertical;
  box-sizing: border-box;
}

.skill-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 9px;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-sm);
  background: var(--ai-surface-chrome);
}

.skill-switch-row__title {
  font-size: 12px;
  font-weight: 500;
  color: var(--ai-text);
}

.skill-switch-row__desc {
  font-size: 11px;
  color: var(--ai-text-muted);
}

.skill-import-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.skill-import-tip {
  font-size: 11.5px;
  color: var(--ai-text-muted);
}

.skill-form__ops {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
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

.btn-primary,
.btn-ghost {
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

.btn-ghost:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
