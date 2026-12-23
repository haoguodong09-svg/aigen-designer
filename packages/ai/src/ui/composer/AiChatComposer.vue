<script lang="ts" setup>
import type {
  AiContextAttachment,
  AiContextRefKind,
  AiMode,
  ComponentSchema,
  PageSchema,
  SkillDefinition,
  ThinkingControlMode,
} from '@aigen-designer/types';

import type { ComponentKnowledgeBase } from '../../context/componentKnowledge';
import type { AiToolDefinition } from '../../tools/toolRegistry';
import type {
  ComposerMenuOption,
  ProviderModelGroup,
  SlashActionPayload,
} from './composerSources';
import type { ActiveTriggerMatch } from './triggerParser';

import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue';

import AiIcon from '../components/AiIcon.vue';
import AiSelect from '../components/AiSelect.vue';
import AiComposerMenu from './AiComposerMenu.vue';
import AiModelPicker from './AiModelPicker.vue';
import {
  buildMentionOptions,
  buildSlashCommands,
  filterComposerOptions,
  MENTION_CATEGORY_TABS,
  serializeMentionAttachment,
} from './composerSources';
import { detectActiveTrigger, replaceTriggerRange } from './triggerParser';

defineOptions({ name: 'AiChatComposer' });

const props = defineProps<{
  activeModel: string;
  activeProviderId?: string;
  availableModels: string[];
  disabledSkillIds?: string[];
  isBusy: boolean;
  knowledgeBase: ComponentKnowledgeBase;
  mode: AiMode;
  pageSchema: PageSchema;
  providerGroups?: ProviderModelGroup[];
  selectedNode: ComponentSchema | null;
  skills?: SkillDefinition[];
  thinkingEnabled: boolean;
  thinkingMode?: ThinkingControlMode;
  tools: AiToolDefinition[];
  vaultLocked: boolean;
}>();

const emit = defineEmits<{
  (e: 'compactContext'): void;
  (e: 'createConversation'): void;
  (
    e: 'followup',
    payload: { attachments: AiContextAttachment[]; text: string },
  ): void;
  (e: 'openSubview', view: 'history' | 'settings' | 'tools' | 'trace'): void;
  (e: 'previewPage'): void;
  (e: 'send', text: string, attachments: AiContextAttachment[]): void;
  (
    e: 'steer',
    payload: { attachments: AiContextAttachment[]; text: string },
  ): void;
  (e: 'stop'): void;
  (e: 'undoCanvas'): void;
  (e: 'updateMode', mode: AiMode): void;
  (e: 'updateModel', model: string): void;
  (e: 'updateProviderModel', providerId: string, model: string): void;
  (e: 'updateThinking', enabled: boolean): void;
}>();

const composerRootRef = ref<HTMLElement | null>(null);
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const modelPickerRef = ref<InstanceType<typeof AiModelPicker> | null>(null);
const inputText = ref('');
const attachments = ref<AiContextAttachment[]>([]);
const isExpanded = ref(false);
const isMultiline = ref(false);

const activeTrigger = ref<ActiveTriggerMatch | null>(null);
const plusMenuOpen = ref(false);
const submenuStack = ref<Array<{ items: ComposerMenuOption[]; title: string }>>(
  [],
);
const activeIndex = ref(0);
const mentionCategory = ref<'all' | AiContextRefKind>('all');

const KIND_ICONS: Record<AiContextRefKind, string> = {
  component: 'box',
  method: 'code-2',
  node: 'layers',
  rule: 'zap',
  skill: 'sparkles',
  tool: 'wrench',
  var: 'database',
};

const shortModeOptions = [
  {
    description: '可读写画布、变量、联动与页面方法',
    label: 'Agent',
    value: 'agent',
  },
  {
    description: '仅读取分析页面，拦截写入与删除',
    label: '只读',
    value: 'ask',
  },
  {
    description: '生成完整 Schema Patch 预览确认',
    label: '生成',
    value: 'schema-patch',
  },
];

const effectiveProviderGroups = computed<ProviderModelGroup[]>(() => {
  if (props.providerGroups && props.providerGroups.length > 0) {
    return props.providerGroups;
  }
  if (props.availableModels.length === 0) return [];
  return [
    {
      models: props.availableModels,
      providerId: props.activeProviderId ?? 'default',
      providerName: '当前服务商',
    },
  ];
});

const placeholderText = computed(() => {
  if (props.mode === 'schema-patch')
    return '描述要生成的页面结构，输入 @ 引用画布…';
  if (props.mode === 'ask') return '提问当前页面或组件，输入 @ 引用上下文…';
  return '描述你想修改的内容，输入 @ 引用或 / 指令…';
});

const menuMode = computed<'/' | '@' | 'none' | 'plus'>(() => {
  if (plusMenuOpen.value) return 'plus';
  if (activeTrigger.value?.trigger === '@') return '@';
  if (activeTrigger.value?.trigger === '/') return '/';
  return 'none';
});

const hasActiveMenu = computed(
  () => menuMode.value !== 'none' || Boolean(modelPickerRef.value?.isOpen),
);

const currentSubmenu = computed(() =>
  submenuStack.value.length > 0
    ? submenuStack.value[submenuStack.value.length - 1]
    : null,
);

const plusMenuItems = computed<ComposerMenuOption[]>(() => {
  const items: ComposerMenuOption[] = [
    {
      description: '节点、变量、方法、组件与工具',
      icon: 'at-sign',
      iconTone: 'blue',
      id: 'plus:mention',
      payload: { trigger: '@', type: 'insert-trigger' },
      shortcut: '@',
      title: '引用画布上下文',
    },
    {
      description: '模式、模型、思考与快捷动作',
      icon: 'terminal',
      iconTone: 'violet',
      id: 'plus:slash',
      payload: { trigger: '/', type: 'insert-trigger' },
      shortcut: '/',
      title: '打开斜杠指令',
    },
  ];
  if (props.selectedNode?.id) {
    items.push({
      badge: '选中',
      description: `${props.selectedNode.type} · #${props.selectedNode.id}`,
      icon: 'layers',
      iconTone: 'emerald',
      id: 'plus:selected-node',
      payload: { type: 'attach-selected' },
      title: `附加「${props.selectedNode.label || props.selectedNode.type}」`,
    });
  }
  const rootNode = props.pageSchema.schemas?.[0];
  if (rootNode?.id) {
    items.push({
      description: '附带当前页面节点数、变量与方法快照',
      icon: 'file-json',
      iconTone: 'amber',
      id: 'plus:page-overview',
      payload: { type: 'attach-overview' },
      title: '附加页面概览',
    });
  }
  return items;
});

const mentionOptionsAll = computed(() =>
  menuMode.value === '@'
    ? buildMentionOptions({
        disabledSkillIds: props.disabledSkillIds,
        knowledgeBase: props.knowledgeBase,
        pageSchema: props.pageSchema,
        selectedNode: props.selectedNode,
        skills: props.skills,
        tools: props.tools,
      })
    : [],
);

const slashOptionsAll = computed(() =>
  menuMode.value === '/'
    ? buildSlashCommands({
        activeMode: props.mode,
        activeModel: props.activeModel,
        activeProviderId: props.activeProviderId,
        availableModels: props.availableModels,
        disabledSkillIds: props.disabledSkillIds,
        providerGroups: effectiveProviderGroups.value,
        skills: props.skills,
        thinkingEnabled: props.thinkingEnabled,
        thinkingMode: props.thinkingMode,
      })
    : [],
);

const menuItems = computed<ComposerMenuOption[]>(() => {
  if (currentSubmenu.value) {
    const query = activeTrigger.value?.query ?? '';
    return filterComposerOptions(currentSubmenu.value.items, query);
  }
  if (menuMode.value === 'plus') return plusMenuItems.value;
  if (menuMode.value === '@') {
    return filterComposerOptions(
      mentionOptionsAll.value,
      activeTrigger.value?.query ?? '',
      mentionCategory.value,
    );
  }
  if (menuMode.value === '/') {
    return filterComposerOptions(
      slashOptionsAll.value,
      activeTrigger.value?.query ?? '',
    );
  }
  return [];
});

const menuAriaLabel = computed(() => {
  if (currentSubmenu.value) return currentSubmenu.value.title;
  if (menuMode.value === '@') return '引用画布上下文';
  if (menuMode.value === '/') return '斜杠命令';
  return '快捷操作';
});

const menuFooterHint = computed(() => {
  if (currentSubmenu.value) return '↑↓ 选择 · Enter 确认 · ← 返回';
  if (menuMode.value === '@')
    return '输入关键词筛选节点、变量、方法、组件、工具或技能';
  if (menuMode.value === '/') return '↑↓ 选择 · Enter 执行 · → 进入子菜单';
  return undefined;
});

const hasDraft = computed(
  () => Boolean(inputText.value.trim()) || attachments.value.length > 0,
);

const canSend = computed(() => !props.isBusy && hasDraft.value);

function adjustTextareaHeight(animate = true) {
  const el = textareaRef.value;
  if (!el) return;
  const maxH = isExpanded.value ? 320 : 148;
  const minH = isExpanded.value ? 180 : 36;
  const prevHeight = el.getBoundingClientRect().height;

  // 先瞬时测量目标高度（不破坏 CSS transition）
  el.style.transition = 'none';
  el.style.height = 'auto';
  const rawScrollH = el.scrollHeight;
  // 当 isExpanded 切换时目标高度至少为 180px，但不使用 CSS min-height 抢占动画起始帧
  const targetHeight = Math.max(minH, Math.min(rawScrollH, maxH));
  isMultiline.value = rawScrollH > 44 || inputText.value.includes('\n');

  if (animate && prevHeight > 0 && Math.abs(targetHeight - prevHeight) > 1) {
    el.style.height = `${prevHeight}px`;
    // 强制重排使浏览器识别起始帧
    void el.offsetHeight;
    el.style.transition = '';
    el.style.height = `${targetHeight}px`;
  } else {
    el.style.height = `${targetHeight}px`;
    el.style.transition = '';
  }
}

function syncTrigger() {
  const el = textareaRef.value;
  if (!el) return;
  const caret = el.selectionStart ?? inputText.value.length;
  const match = detectActiveTrigger(inputText.value, caret);
  if (match) {
    plusMenuOpen.value = false;
    if (match.trigger !== activeTrigger.value?.trigger) {
      submenuStack.value = [];
      mentionCategory.value = 'all';
    }
    activeTrigger.value = match;
    activeIndex.value = 0;
  } else {
    activeTrigger.value = null;
    submenuStack.value = [];
  }
}

function handleInput() {
  adjustTextareaHeight();
  syncTrigger();
}

function handleCompositionEnd() {
  void nextTick(() => {
    adjustTextareaHeight();
    syncTrigger();
  });
}

function closeMenu() {
  activeTrigger.value = null;
  plusMenuOpen.value = false;
  submenuStack.value = [];
  mentionCategory.value = 'all';
  modelPickerRef.value?.closeMenu();
}

function addAttachment(item: AiContextAttachment) {
  const key = `${item.kind}:${item.id}`;
  if (attachments.value.some((a) => `${a.kind}:${a.id}` === key)) return;
  attachments.value = [...attachments.value, item];
}

function removeAttachment(kind: AiContextRefKind, id: string) {
  attachments.value = attachments.value.filter(
    (a) => !(a.kind === kind && a.id === id),
  );
  void nextTick(() => textareaRef.value?.focus());
}

function consumeTriggerRange(replacement = '') {
  const match = activeTrigger.value;
  if (!match) return;
  const res = replaceTriggerRange(inputText.value, match, replacement);
  inputText.value = res.text;
  activeTrigger.value = null;
  submenuStack.value = [];
  void nextTick(() => {
    adjustTextareaHeight();
    const el = textareaRef.value;
    if (el) {
      el.focus();
      el.setSelectionRange(res.caret, res.caret);
    }
  });
}

function openTriggerFromButton(trigger: '/' | '@') {
  plusMenuOpen.value = false;
  submenuStack.value = [];
  mentionCategory.value = 'all';
  const el = textareaRef.value;
  const base = inputText.value;
  const pos = el?.selectionStart ?? base.length;
  const needsSpace = pos > 0 && !/\s/.test(base[pos - 1]);
  const insert = `${needsSpace ? ' ' : ''}${trigger}`;
  inputText.value = `${base.slice(0, pos)}${insert}${base.slice(pos)}`;
  const nextCaret = pos + insert.length;
  void nextTick(() => {
    adjustTextareaHeight();
    if (el) {
      el.focus();
      el.setSelectionRange(nextCaret, nextCaret);
    }
    syncTrigger();
  });
}

function attachSelectedNodeQuick() {
  if (!props.selectedNode?.id) return;
  const option: ComposerMenuOption = {
    icon: 'layers',
    id: `node:${props.selectedNode.id}`,
    payload: { kind: 'node', node: props.selectedNode },
    title: props.selectedNode.label || props.selectedNode.type,
  };
  const attachment = serializeMentionAttachment(option, props.knowledgeBase);
  if (attachment) addAttachment(attachment);
  plusMenuOpen.value = false;
  void nextTick(() => textareaRef.value?.focus());
}

function attachPageOverviewQuick() {
  const root = props.pageSchema.schemas?.[0];
  const varNames = Object.keys(props.pageSchema.vars ?? {});
  const methodNames = Object.keys(props.pageSchema.methods ?? {});
  const ruleCount = (props.pageSchema.reactiveRules ?? []).length;
  addAttachment({
    content: [
      `根容器: ${root ? `${root.type}#${root.id}` : '无'}`,
      `状态变量 (${varNames.length}): ${varNames.join(', ') || '无'}`,
      `页面方法 (${methodNames.length}): ${methodNames.join(', ') || '无'}`,
      `联动规则数: ${ruleCount}`,
    ].join('\n'),
    id: 'page-overview',
    kind: 'node',
    label: '页面概览快照',
    subtitle: `${varNames.length} 变量 · ${methodNames.length} 方法`,
  });
  plusMenuOpen.value = false;
  void nextTick(() => textareaRef.value?.focus());
}

function executeSlashPayload(payload: SlashActionPayload) {
  switch (payload.type) {
    case 'attach-skill': {
      addAttachment({
        content: `[技能引用: ${payload.id}] ${payload.label}`,
        id: payload.id,
        kind: 'skill',
        label: payload.label,
        subtitle: payload.subtitle ?? payload.id,
      });
      consumeTriggerRange('');
      return;
    }
    case 'compact-context': {
      consumeTriggerRange('');
      emit('compactContext');
      return;
    }
    case 'insert-prompt': {
      if (payload.submit) {
        consumeTriggerRange('');
        emit('send', payload.prompt, [...attachments.value]);
        attachments.value = [];
      } else {
        consumeTriggerRange(payload.prompt);
      }
      return;
    }
    case 'new-conversation': {
      consumeTriggerRange('');
      emit('createConversation');
      return;
    }
    case 'open-subview': {
      consumeTriggerRange('');
      emit('openSubview', payload.view);
      return;
    }
    case 'preview-page': {
      consumeTriggerRange('');
      emit('previewPage');
      return;
    }
    case 'set-mode': {
      consumeTriggerRange('');
      emit('updateMode', payload.mode);
      return;
    }
    case 'set-model': {
      consumeTriggerRange('');
      if (payload.providerId) {
        emit('updateProviderModel', payload.providerId, payload.model);
      } else {
        emit('updateModel', payload.model);
      }
      return;
    }
    case 'toggle-thinking': {
      consumeTriggerRange('');
      emit('updateThinking', !props.thinkingEnabled);
      return;
    }
    case 'undo-canvas': {
      consumeTriggerRange('');
      emit('undoCanvas');
    }
  }
}

function handleSelectOption(option: ComposerMenuOption) {
  if (option.submenu) {
    submenuStack.value = [
      ...submenuStack.value,
      {
        title: option.submenuTitle || option.title,
        items: option.submenu,
      },
    ];
    if (activeTrigger.value?.trigger === '/') {
      const match = activeTrigger.value;
      const res = replaceTriggerRange(inputText.value, match, '/');
      inputText.value = res.text;
      activeTrigger.value = {
        ...match,
        end: match.start + 1,
        query: '',
      };
      void nextTick(() => {
        adjustTextareaHeight();
        const el = textareaRef.value;
        if (el) {
          el.focus();
          el.setSelectionRange(match.start + 1, match.start + 1);
        }
      });
    }
    activeIndex.value = 0;
    return;
  }

  if (menuMode.value === 'plus') {
    const p = option.payload as Record<string, any> | undefined;
    switch (p?.type) {
      case 'attach-overview': {
        attachPageOverviewQuick();

        break;
      }
      case 'attach-selected': {
        attachSelectedNodeQuick();

        break;
      }
      case 'insert-trigger': {
        openTriggerFromButton(p.trigger as '/' | '@');

        break;
      }
      // No default
    }
    return;
  }

  if (menuMode.value === '@') {
    const attachment = serializeMentionAttachment(option, props.knowledgeBase);
    if (attachment) addAttachment(attachment);
    consumeTriggerRange('');
    return;
  }

  if (menuMode.value === '/' && option.payload) {
    executeSlashPayload(option.payload as SlashActionPayload);
  }
}

function handleBackSubmenu() {
  if (submenuStack.value.length === 0) return;
  submenuStack.value = submenuStack.value.slice(0, -1);
  activeIndex.value = 0;
}

function handleSelectCategory(cat: 'all' | AiContextRefKind) {
  mentionCategory.value = cat;
  activeIndex.value = 0;
  void nextTick(() => textareaRef.value?.focus());
}

function consumeDraftPayload(): null | {
  attachments: AiContextAttachment[];
  text: string;
} {
  if (!hasDraft.value) return null;
  const text = inputText.value.trim();
  const payloadText =
    text ||
    `请结合以上引用的上下文（${attachments.value.map((a) => a.label).join('、')}）进行分析或协助修改`;
  const sentAttachments = [...attachments.value];
  inputText.value = '';
  attachments.value = [];
  isExpanded.value = false;
  closeMenu();
  void nextTick(() => adjustTextareaHeight());
  return { attachments: sentAttachments, text: payloadText };
}

function handleSend() {
  if (!canSend.value) return;
  const payload = consumeDraftPayload();
  if (!payload) return;
  if (
    payload.text.toLowerCase() === '/compact' &&
    payload.attachments.length === 0
  ) {
    emit('compactContext');
    return;
  }
  emit('send', payload.text, payload.attachments);
}

function handleSteer() {
  const payload = consumeDraftPayload();
  if (!payload) return;
  if (
    payload.text.toLowerCase() === '/compact' &&
    payload.attachments.length === 0
  ) {
    emit('compactContext');
    return;
  }
  emit('steer', payload);
}

function handleFollowup() {
  const payload = consumeDraftPayload();
  if (!payload) return;
  if (
    payload.text.toLowerCase() === '/compact' &&
    payload.attachments.length === 0
  ) {
    emit('compactContext');
    return;
  }
  emit('followup', payload);
}

function handleKeydown(event: KeyboardEvent) {
  // 中文输入法组合期间绝不误触发发送或菜单确认
  if (event.isComposing) return;

  if (hasActiveMenu.value) {
    const list = menuItems.value;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (list.length > 0) {
        activeIndex.value = (activeIndex.value + 1) % list.length;
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.length > 0) {
        activeIndex.value = (activeIndex.value - 1 + list.length) % list.length;
      }
      return;
    }
    if (event.key === 'ArrowRight') {
      const current = list[activeIndex.value];
      if (current?.submenu) {
        event.preventDefault();
        handleSelectOption(current);
      }
      return;
    }
    if (event.key === 'ArrowLeft' && currentSubmenu.value) {
      event.preventDefault();
      handleBackSubmenu();
      return;
    }
    if ((event.key === 'Enter' || event.key === 'Tab') && list.length > 0) {
      event.preventDefault();
      const target = list[activeIndex.value];
      if (target) handleSelectOption(target);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (currentSubmenu.value) handleBackSubmenu();
      else closeMenu();
      return;
    }
  }

  // 输入为空且无弹出菜单时，退格键移除最后一个 @ 引用芯片
  if (
    event.key === 'Backspace' &&
    !inputText.value &&
    attachments.value.length > 0
  ) {
    attachments.value = attachments.value.slice(0, -1);
    return;
  }

  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    if (props.isBusy) {
      if (hasDraft.value) handleFollowup();
      return;
    }
    handleSend();
  }
}

function toggleExpand() {
  isExpanded.value = !isExpanded.value;
  void nextTick(() => {
    adjustTextareaHeight();
    textareaRef.value?.focus();
  });
}

function togglePlusMenu() {
  if (plusMenuOpen.value) {
    plusMenuOpen.value = false;
  } else {
    activeTrigger.value = null;
    submenuStack.value = [];
    plusMenuOpen.value = true;
    activeIndex.value = 0;
  }
}

function onPointerDownOutside(event: PointerEvent) {
  if (!hasActiveMenu.value) return;
  const target = event.target as Node | null;
  if (target && composerRootRef.value?.contains(target)) return;
  closeMenu();
}

watch(
  () => menuItems.value.length,
  (len) => {
    if (len === 0) activeIndex.value = 0;
    else if (activeIndex.value >= len) activeIndex.value = len - 1;
  },
);

watch(
  () => hasActiveMenu.value,
  (open) => {
    emitMenuState(open);
  },
);

const menuOpenModel = defineModel<boolean>('menuOpen', { default: false });
function emitMenuState(open: boolean) {
  menuOpenModel.value = open;
}

onMounted(() => {
  adjustTextareaHeight(false);
  window.addEventListener('pointerdown', onPointerDownOutside, true);
});

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onPointerDownOutside, true);
});

defineExpose({
  closeMenu,
  focus: () => textareaRef.value?.focus(),
  hasActiveMenu,
});
</script>

<template>
  <div ref="composerRootRef" class="ai-composer-wrap">
    <!-- 向上悬浮的 @ / / / + 菜单 -->
    <AiComposerMenu
      :active-category="mentionCategory"
      :active-index="activeIndex"
      :category-tabs="
        menuMode === '@' && !currentSubmenu ? MENTION_CATEGORY_TABS : undefined
      "
      :empty-text="
        menuMode === '@' ? '未找到匹配的节点、变量或组件' : '未找到匹配的指令'
      "
      :footer-hint="menuFooterHint"
      :items="menuItems"
      :menu-label="menuAriaLabel"
      :open="hasActiveMenu"
      :submenu-title="currentSubmenu?.title"
      @back-submenu="handleBackSubmenu"
      @hover-index="activeIndex = $event"
      @select="handleSelectOption"
      @select-category="handleSelectCategory"
    />

    <!-- ChatGPT 风格悬浮大圆角胶囊输入舱 -->
    <div
      class="ai-composer"
      :class="{
        'is-expanded': isExpanded,
        'is-menu-open': hasActiveMenu,
      }"
    >
      <!-- 右上角展开/收起按钮（多行或已展开时淡入出现） -->
      <Transition name="ai-expand-fade">
        <button
          v-if="isMultiline || isExpanded"
          type="button"
          class="ai-composer__expand"
          :title="isExpanded ? '收起编辑区' : '展开编辑区'"
          :aria-label="isExpanded ? '收起编辑区' : '展开编辑区'"
          @click="toggleExpand"
        >
          <AiIcon :name="isExpanded ? 'minimize-2' : 'maximize-2'" :size="13" />
        </button>
      </Transition>

      <!-- @ 引用上下文芯片栏（高度平滑展开/收起） -->
      <div
        class="ai-composer__chips-collapse"
        :class="{ 'is-open': attachments.length > 0 }"
      >
        <div class="ai-composer__chips-inner">
          <div class="ai-composer__chips">
            <span
              v-for="chip in attachments"
              :key="`${chip.kind}:${chip.id}`"
              class="ai-ctx-chip"
              :class="`is-${chip.kind}`"
              :title="
                chip.subtitle ? `${chip.label} (${chip.subtitle})` : chip.label
              "
            >
              <AiIcon :name="KIND_ICONS[chip.kind]" :size="11" />
              <span class="ai-ctx-chip__label">{{ chip.label }}</span>
              <button
                type="button"
                class="ai-ctx-chip__rm"
                :aria-label="`移除引用 ${chip.label}`"
                @click="removeAttachment(chip.kind, chip.id)"
              >
                <AiIcon name="x" :size="10" />
              </button>
            </span>
          </div>
        </div>
      </div>

      <!-- 主输入文本域 -->
      <textarea
        ref="textareaRef"
        v-model="inputText"
        rows="1"
        class="ai-composer__input ai-no-ring"
        :class="{ 'has-expand-btn': isMultiline || isExpanded }"
        :placeholder="placeholderText"
        @compositionend="handleCompositionEnd"
        @click="syncTrigger"
        @input="handleInput"
        @keydown="handleKeydown"
      ></textarea>

      <!-- 底部控制栏（+ / 模式 / 模型 / 思考 / 密钥状态 / 圆形发送） -->
      <div
        class="ai-composer__bar"
        :class="{ 'has-busy-actions': isBusy && hasDraft }"
      >
        <div class="ai-composer__controls">
          <button
            type="button"
            class="ai-circle-ghost"
            :class="{ 'is-open': plusMenuOpen }"
            title="引用上下文或快捷指令"
            aria-label="快捷上下文与指令"
            :aria-expanded="plusMenuOpen"
            @click="togglePlusMenu"
          >
            <AiIcon name="plus" :size="15" />
          </button>

          <AiSelect
            size="sm"
            variant="pill"
            :model-value="mode"
            :options="shortModeOptions"
            aria-label="选择运行模式"
            @change="emit('updateMode', $event as AiMode)"
          />

          <AiModelPicker
            ref="modelPickerRef"
            :active-model="activeModel"
            :active-provider-id="activeProviderId ?? ''"
            :groups="effectiveProviderGroups"
            @manage-providers="emit('openSubview', 'settings')"
            @select="
              (pid, mid) => {
                emit('updateProviderModel', pid, mid);
                emit('updateModel', mid);
              }
            "
          />

          <button
            v-if="(thinkingMode ?? 'toggleable') !== 'unsupported'"
            type="button"
            class="ai-think-pill"
            :class="{
              'is-active':
                thinkingMode === 'always-on' ? true : thinkingEnabled,
              'is-locked': thinkingMode === 'always-on',
            }"
            :disabled="thinkingMode === 'always-on'"
            :aria-pressed="
              thinkingMode === 'always-on' ? true : thinkingEnabled
            "
            :title="
              thinkingMode === 'always-on'
                ? '当前模型始终开启思考，不可关闭'
                : thinkingEnabled
                  ? '已开启深度思考（点击显式关闭）'
                  : '已关闭深度思考（点击开启）'
            "
            @click="
              thinkingMode === 'always-on'
                ? undefined
                : emit('updateThinking', !thinkingEnabled)
            "
          >
            <AiIcon name="brain" :size="13" />
            <span>{{
              thinkingMode === 'always-on' ? '始终思考' : '思考'
            }}</span>
          </button>
        </div>

        <div class="ai-composer__right">
          <button
            type="button"
            class="ai-vault-dot"
            :class="{ 'is-locked': vaultLocked }"
            :title="
              vaultLocked
                ? '密钥保险库已锁定，点击前往解锁'
                : 'API Key 已通过 AES-GCM-256 加密保护'
            "
            aria-label="查看密钥安全状态"
            @click="emit('openSubview', 'settings')"
          >
            <AiIcon :name="vaultLocked ? 'lock' : 'shield-check'" :size="13" />
          </button>

          <template v-if="isBusy">
            <div v-if="hasDraft" class="ai-busy-actions">
              <button
                type="button"
                class="ai-queue-btn is-steer"
                title="插话：在下一步执行前立即注入"
                aria-label="插话"
                @click="handleSteer"
              >
                插话
              </button>
              <button
                type="button"
                class="ai-queue-btn is-followup"
                title="排队：当前任务完成后自动执行"
                aria-label="排队"
                @click="handleFollowup"
              >
                排队
              </button>
            </div>
            <button
              type="button"
              class="ai-send-circle is-stop"
              title="停止生成"
              aria-label="停止生成"
              @click="emit('stop')"
            >
              <AiIcon name="square" :size="11" />
            </button>
          </template>
          <button
            v-else
            type="button"
            class="ai-send-circle"
            :disabled="!canSend"
            title="发送 (Enter)"
            aria-label="发送消息"
            @click="handleSend"
          >
            <AiIcon name="arrow-up" :size="15" />
          </button>
        </div>
      </div>
    </div>

    <div
      class="ai-composer__hint"
      :class="{ 'is-hidden': hasActiveMenu || isExpanded }"
    >
      {{
        isBusy && hasDraft
          ? '运行中：插话注入下一步 · 排队（Enter）完成后执行'
          : '输入 @ 引用画布 · / 执行指令 · Enter 发送'
      }}
    </div>
  </div>
</template>

<style scoped>
.ai-composer-wrap {
  position: relative;
}

.ai-composer {
  position: relative;
  border-radius: var(--ai-radius-composer);
  background: var(--ai-surface-composer);
  box-shadow: var(--ai-shadow-composer-float);
  padding: 6px 8px 6px 10px;
  transition:
    box-shadow 0.22s cubic-bezier(0.22, 1, 0.36, 1),
    background-color 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}

.ai-composer:focus-within,
.ai-composer.is-menu-open {
  box-shadow: var(--ai-shadow-composer-focus);
}

.ai-composer__expand {
  position: absolute;
  top: 8px;
  right: 9px;
  z-index: 2;
  width: 24px;
  height: 24px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ai-text-muted);
  cursor: pointer;
  transition:
    background-color 0.14s var(--ai-ease),
    color 0.14s var(--ai-ease);
}

.ai-composer__expand:hover {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}

.ai-composer__chips-collapse {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows 0.22s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.18s cubic-bezier(0.22, 1, 0.36, 1);
}

.ai-composer__chips-collapse.is-open {
  grid-template-rows: 1fr;
  opacity: 1;
}

.ai-composer__chips-inner {
  overflow: hidden;
}

.ai-composer__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding: 4px 28px 2px 4px;
}

.ai-expand-fade-enter-active,
.ai-expand-fade-leave-active {
  transition:
    opacity 0.16s cubic-bezier(0.22, 1, 0.36, 1),
    transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);
}

.ai-expand-fade-enter-from,
.ai-expand-fade-leave-to {
  opacity: 0;
  transform: scale(0.85);
}

.ai-ctx-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 180px;
  height: 22px;
  padding: 0 4px 0 7px;
  border-radius: 999px;
  border: 1px solid var(--ai-chip-border);
  background: var(--ai-chip-bg);
  color: var(--ai-text-secondary);
  font-size: 11px;
  font-weight: 500;
}

.ai-ctx-chip.is-node {
  color: var(--ai-primary);
  border-color: var(--ai-primary-border);
  background: var(--ai-primary-soft);
}

.ai-ctx-chip.is-var {
  color: var(--ai-success);
  border-color: color-mix(in oklch, var(--ai-success) 30%, transparent);
  background: var(--ai-success-soft);
}

.ai-ctx-chip.is-rule {
  color: var(--ai-warning);
  border-color: var(--ai-warning-border);
  background: var(--ai-warning-soft);
}

.ai-ctx-chip.is-skill {
  color: oklch(0.55 0.18 295);
  border-color: color-mix(in oklch, oklch(0.55 0.18 295) 30%, transparent);
  background: color-mix(in oklch, oklch(0.55 0.18 295) 10%, transparent);
}

.ai-ctx-chip__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-ctx-chip__rm {
  width: 15px;
  height: 15px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: currentColor;
  opacity: 0.65;
  cursor: pointer;
}

.ai-ctx-chip__rm:hover {
  opacity: 1;
  background: color-mix(in oklch, currentColor 14%, transparent);
}

.ai-composer__input {
  display: block;
  width: 100%;
  height: 36px;
  min-height: 36px;
  max-height: 148px;
  padding: 7px 6px 4px;
  resize: none;
  border: 0;
  background: transparent;
  color: var(--ai-text);
  font-family: var(--ai-font-sans);
  font-size: 13.5px;
  line-height: 1.5;
  box-sizing: border-box;
  outline: none !important;
  box-shadow: none !important;
  transition: height 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}

.ai-composer__input.has-expand-btn {
  padding-right: 30px;
}

.ai-composer.is-expanded .ai-composer__input {
  max-height: 320px;
}

.ai-composer__input::placeholder {
  color: var(--ai-text-muted);
}

.ai-composer__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-top: 2px;
}

.ai-composer__bar.has-busy-actions {
  flex-wrap: wrap;
}

.ai-busy-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.ai-queue-btn {
  height: 24px;
  padding: 0 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  font-family: var(--ai-font-sans);
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 0.14s var(--ai-ease),
    border-color 0.14s var(--ai-ease),
    color 0.14s var(--ai-ease);
}

.ai-queue-btn.is-steer {
  border: 1px solid var(--ai-primary-border);
  background: var(--ai-primary-soft);
  color: var(--ai-primary);
}

.ai-queue-btn.is-steer:hover {
  background: color-mix(in oklch, var(--ai-primary) 16%, transparent);
}

.ai-queue-btn.is-followup {
  border: 1px solid var(--ai-border);
  background: var(--ai-surface-subtle);
  color: var(--ai-text-secondary);
}

.ai-queue-btn.is-followup:hover {
  border-color: var(--ai-border-strong);
  color: var(--ai-text);
}

.ai-composer__controls {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.ai-circle-ghost {
  width: 28px;
  height: 28px;
  padding: 0;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ai-text-secondary);
  cursor: pointer;
  transition:
    background-color 0.14s var(--ai-ease),
    color 0.14s var(--ai-ease),
    transform 0.16s var(--ai-ease);
}

.ai-circle-ghost:hover {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}

.ai-circle-ghost.is-open {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
  transform: rotate(45deg);
}

.ai-think-pill {
  height: 28px;
  padding: 0 8px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--ai-text-muted);
  font-family: var(--ai-font-sans);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 0.14s var(--ai-ease),
    color 0.14s var(--ai-ease),
    border-color 0.14s var(--ai-ease);
}

.ai-think-pill:hover {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}

.ai-think-pill.is-active {
  border-color: var(--ai-primary-border);
  background: var(--ai-primary-soft);
  color: var(--ai-primary);
}

.ai-think-pill.is-locked {
  cursor: default;
  opacity: 0.85;
}

.ai-composer__right {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.ai-vault-dot {
  width: 26px;
  height: 26px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ai-text-muted);
  opacity: 0.55;
  cursor: pointer;
  transition:
    opacity 0.14s var(--ai-ease),
    background-color 0.14s var(--ai-ease),
    color 0.14s var(--ai-ease);
}

.ai-vault-dot:hover {
  opacity: 1;
  background: var(--ai-surface-hover);
  color: var(--ai-success);
}

.ai-vault-dot.is-locked {
  opacity: 1;
  color: var(--ai-warning);
  background: var(--ai-warning-soft);
}

.ai-send-circle {
  width: 30px;
  height: 30px;
  padding: 0;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 999px;
  background: var(--ai-primary);
  color: var(--ai-primary-fg);
  cursor: pointer;
  transition:
    opacity 0.14s var(--ai-ease),
    transform 0.12s var(--ai-ease),
    background-color 0.14s var(--ai-ease);
}

.ai-send-circle:hover:not(:disabled) {
  transform: scale(1.04);
}

.ai-send-circle:active:not(:disabled) {
  transform: scale(0.96);
}

.ai-send-circle:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.ai-send-circle.is-stop {
  background: var(--ai-text);
  color: var(--ai-surface);
}

.ai-composer__hint {
  margin-top: 6px;
  text-align: center;
  font-size: 10.5px;
  color: var(--ai-text-muted);
  transition: opacity 0.14s var(--ai-ease);
}

.ai-composer__hint.is-hidden {
  opacity: 0;
  pointer-events: none;
}
</style>
