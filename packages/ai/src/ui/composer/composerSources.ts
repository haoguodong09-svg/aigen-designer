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

export interface ComposerMenuOption {
  /** 可选右侧徽标或快捷键 */
  badge?: string;
  /** 分类键（@ 菜单筛选使用） */
  category?: AiContextRefKind;
  /** 当前是否处于选中/激活态 */
  checked?: boolean;
  /** 列表副标题/说明 */
  description?: string;
  /** 图标名称（对应 AiIcon） */
  icon: string;
  /** 图标色调类别 */
  iconTone?: 'amber' | 'blue' | 'emerald' | 'neutral' | 'rose' | 'violet';
  id: string;
  /** 参与模糊匹配的附加关键词 */
  keywords?: string[];
  /** 关联业务数据（供上层处理） */
  payload?: unknown;
  /** 右侧快捷键提示 (<kbd>) */
  shortcut?: string;
  /** 嵌套子菜单 */
  submenu?: ComposerMenuOption[];
  /** 子菜单顶部标题 */
  submenuTitle?: string;
  /** 展示标题 */
  title: string;
}

export interface BuildMentionOptionsInput {
  disabledSkillIds?: string[];
  knowledgeBase: ComponentKnowledgeBase;
  maxNodes?: number;
  pageSchema: PageSchema;
  selectedNode: ComponentSchema | null;
  skills?: SkillDefinition[];
  tools: AiToolDefinition[];
}

export interface MentionCategoryTab {
  id: 'all' | AiContextRefKind;
  label: string;
}

export const MENTION_CATEGORY_TABS: MentionCategoryTab[] = [
  { id: 'all', label: '全部' },
  { id: 'node', label: '节点' },
  { id: 'var', label: '变量' },
  { id: 'method', label: '方法' },
  { id: 'rule', label: '联动' },
  { id: 'component', label: '组件' },
  { id: 'tool', label: '工具' },
  { id: 'skill', label: '技能' },
];

const MAX_SERIALIZE_CHARS = 2000;

function safeStringify(value: unknown, maxChars = MAX_SERIALIZE_CHARS): string {
  try {
    const raw = JSON.stringify(value, null, 2);
    if (!raw) return '';
    return raw.length > maxChars
      ? `${raw.slice(0, maxChars)}\n...(已截断)`
      : raw;
  } catch {
    return String(value ?? '');
  }
}

function summarizeValuePreview(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') {
    const clipped = value.length > 24 ? `${value.slice(0, 24)}…` : value;
    return JSON.stringify(clipped);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) return `Array(${value.length})`;
  if (typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>);
    return `{ ${keys.slice(0, 3).join(', ')}${keys.length > 3 ? ', …' : ''} }`;
  }
  return typeof value;
}

function compactNodeForSnapshot(
  node: ComponentSchema,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: node.id,
    type: node.type,
  };
  if (node.label) out.label = node.label;
  if (node.field) out.field = node.field;
  if (node.input !== undefined) out.input = node.input;
  if (node.props && Object.keys(node.props).length > 0) out.props = node.props;
  if (node.rules && Array.isArray(node.rules) && node.rules.length > 0) {
    out.rules = node.rules;
  }
  if (Array.isArray(node.children) && node.children.length > 0) {
    out.childrenSummary = node.children.map((c) => ({
      id: c.id,
      label: c.label,
      type: c.type,
    }));
  }
  if (node.slots && Object.keys(node.slots).length > 0) {
    const slotsSummary: Record<string, number> = {};
    for (const [k, list] of Object.entries(node.slots)) {
      if (Array.isArray(list)) slotsSummary[k] = list.length;
    }
    out.slotsCount = slotsSummary;
  }
  return out;
}

function flattenNodes(
  list: ComponentSchema[] | undefined,
  maxNodes: number,
): ComponentSchema[] {
  const out: ComponentSchema[] = [];
  if (!Array.isArray(list)) return out;
  const stack: ComponentSchema[] = [...list];
  while (stack.length > 0 && out.length < maxNodes) {
    const current = stack.shift();
    if (!current) continue;
    out.push(current);
    if (Array.isArray(current.children)) {
      stack.push(...current.children);
    }
    if (current.slots) {
      for (const slotList of Object.values(current.slots)) {
        if (Array.isArray(slotList)) stack.push(...slotList);
      }
    }
  }
  return out;
}

/**
 * 构建 @ 上下文引用候选项（实时读取画布节点、变量、方法、联动规则、物料库与已启用工具/MCP）
 */
export function buildMentionOptions(
  input: BuildMentionOptionsInput,
): ComposerMenuOption[] {
  const {
    disabledSkillIds = [],
    knowledgeBase,
    maxNodes = 60,
    pageSchema,
    selectedNode,
    skills = [],
    tools,
  } = input;
  const disabledSkillSet = new Set(disabledSkillIds);
  const items: ComposerMenuOption[] = [];
  const seenNodeIds = new Set<string>();

  // 1. 当前选中节点置顶
  if (selectedNode?.id) {
    seenNodeIds.add(selectedNode.id);
    items.push({
      badge: '选中',
      category: 'node',
      description: `${selectedNode.type} · #${selectedNode.id}${selectedNode.field ? ` · field:${selectedNode.field}` : ''}`,
      icon: 'layers',
      iconTone: 'blue',
      id: `node:${selectedNode.id}`,
      keywords: [
        selectedNode.id,
        selectedNode.type,
        selectedNode.field ?? '',
        '当前',
        '选中',
        'node',
      ],
      payload: { kind: 'node', node: selectedNode },
      title: selectedNode.label || selectedNode.type,
    });
  }

  // 2. 画布节点树
  for (const node of flattenNodes(pageSchema.schemas, maxNodes)) {
    if (!node.id || seenNodeIds.has(node.id)) continue;
    seenNodeIds.add(node.id);
    items.push({
      badge: node.id === pageSchema.schemas?.[0]?.id ? '根' : undefined,
      category: 'node',
      description: `${node.type} · #${node.id}${node.field ? ` · field:${node.field}` : ''}`,
      icon: 'layers',
      iconTone: 'blue',
      id: `node:${node.id}`,
      keywords: [node.id, node.type, node.field ?? '', '节点', 'node'],
      payload: { kind: 'node', node },
      title: node.label || node.type,
    });
  }

  // 3. 状态变量
  for (const [name, value] of Object.entries(pageSchema.vars ?? {})) {
    items.push({
      badge: 'vars',
      category: 'var',
      description: summarizeValuePreview(value),
      icon: 'database',
      iconTone: 'emerald',
      id: `var:${name}`,
      keywords: [`vars.${name}`, name, '变量', 'var'],
      payload: { kind: 'var', name, value },
      title: name,
    });
  }

  // 4. 页面 JS 方法
  for (const [name, fnDef] of Object.entries(pageSchema.methods ?? {})) {
    items.push({
      badge: 'JS',
      category: 'method',
      description: `methods.${name}`,
      icon: 'code-2',
      iconTone: 'violet',
      id: `method:${name}`,
      keywords: [`methods.${name}`, name, '方法', '函数', 'method'],
      payload: { fnDef, kind: 'method', name },
      title: name,
    });
  }

  // 5. 声明式联动规则
  for (const rule of pageSchema.reactiveRules ?? []) {
    const rid = rule.id || `rule_${rule.targetField}`;
    items.push({
      badge: rule.enabled === false ? '停用' : '联动',
      category: 'rule',
      description: `目标字段: ${rule.targetField}`,
      icon: 'zap',
      iconTone: 'amber',
      id: `rule:${rid}`,
      keywords: [rid, rule.targetField, '联动', '规则', 'rule'],
      payload: { kind: 'rule', rule },
      title: rule.targetField || rid,
    });
  }

  // 6. 已注册组件物料
  for (const comp of knowledgeBase.getManifestSummary({ limit: 80 })) {
    items.push({
      badge: comp.isInput ? '表单' : comp.domain,
      category: 'component',
      description: `${comp.type} · ${comp.groupName}`,
      icon: 'box',
      iconTone: 'neutral',
      id: `component:${comp.type}`,
      keywords: [
        comp.type,
        comp.label,
        comp.domain,
        comp.groupName,
        ...comp.tags,
        '组件',
      ],
      payload: { comp, kind: 'component' },
      title: comp.label,
    });
  }

  // 7. 可用工具 & 外部 MCP
  for (const tool of tools) {
    const isMcp = tool.name.startsWith('mcp_');
    items.push({
      badge: isMcp
        ? 'MCP'
        : tool.riskLevel === 'destructive'
          ? '危险'
          : tool.riskLevel === 'write'
            ? '写入'
            : '只读',
      category: 'tool',
      description: tool.description,
      icon: isMcp ? 'plug' : 'wrench',
      iconTone: tool.riskLevel === 'destructive' ? 'rose' : 'neutral',
      id: `tool:${tool.name}`,
      keywords: [
        tool.name,
        tool.domain,
        tool.description,
        isMcp ? 'mcp' : 'tool',
        '工具',
      ],
      payload: { kind: 'tool', tool },
      title: tool.name,
    });
  }

  // 8. 已启用技能（仅传递轻量引用 ID，正文在 buildSystemPrompt 独立通道注入）
  for (const skill of skills) {
    if (disabledSkillSet.has(skill.id)) continue;
    if (skill.manifest.userInvocable === false) continue;
    items.push({
      badge:
        skill.source === 'user'
          ? '自定义'
          : skill.source === 'host'
            ? '宿主'
            : '技能',
      category: 'skill',
      description: skill.manifest.whenToUse || skill.manifest.description,
      icon: 'sparkles',
      iconTone: 'violet',
      id: `skill:${skill.id}`,
      keywords: [
        skill.id,
        skill.manifest.name,
        skill.manifest.description,
        skill.manifest.whenToUse ?? '',
        ...(skill.keywords ?? []),
        '技能',
        'skill',
      ],
      payload: { kind: 'skill', skill },
      title: skill.manifest.name,
    });
  }

  return items;
}

/**
 * 将选中的 @ 菜单项序列化为运行时 AiContextAttachment（含安全截断内容）
 */
export function serializeMentionAttachment(
  option: ComposerMenuOption,
  knowledgeBase: ComponentKnowledgeBase,
): AiContextAttachment | null {
  const payload = option.payload as Record<string, any> | undefined;
  if (!payload?.kind) return null;

  const kind = payload.kind as AiContextRefKind;
  const fence = '```';
  if (kind === 'node') {
    const node = payload.node as ComponentSchema;
    return {
      content: `${fence}json\n${safeStringify(compactNodeForSnapshot(node))}\n${fence}`,
      id: node.id || option.id,
      kind,
      label: node.label || node.type,
      subtitle: `${node.type} · #${node.id}`,
    };
  }

  if (kind === 'var') {
    return {
      content: `路径: vars.${payload.name}\n当前值:\n${fence}json\n${safeStringify(payload.value)}\n${fence}`,
      id: String(payload.name),
      kind,
      label: String(payload.name),
      subtitle: 'vars',
    };
  }

  if (kind === 'method') {
    const rawCode =
      typeof payload.fnDef === 'string'
        ? payload.fnDef
        : String(payload.fnDef?.value ?? safeStringify(payload.fnDef));
    const clipped =
      rawCode.length > MAX_SERIALIZE_CHARS
        ? `${rawCode.slice(0, MAX_SERIALIZE_CHARS)}\n// ...(已截断)`
        : rawCode;
    return {
      content: `路径: methods.${payload.name}\n${fence}js\n${clipped}\n${fence}`,
      id: String(payload.name),
      kind,
      label: String(payload.name),
      subtitle: 'methods',
    };
  }

  if (kind === 'rule') {
    const rule = payload.rule as Record<string, any>;
    return {
      content: `${fence}json\n${safeStringify(rule)}\n${fence}`,
      id: String(rule.id || rule.targetField),
      kind,
      label: String(rule.targetField || rule.id),
      subtitle: 'reactiveRule',
    };
  }

  if (kind === 'component') {
    const compType = String(payload.comp?.type ?? '');
    const detail = knowledgeBase.getComponentDetail(compType);
    const snapshot = detail
      ? {
          actions: detail.actions.map((a) => a.type),
          allowedChildren: detail.allowedChildren,
          allowedParents: detail.allowedParents,
          attributes: detail.attributes.slice(0, 16).map((a) => ({
            field: a.field,
            label: a.label,
            type: a.type,
          })),
          domain: detail.domain,
          events: detail.events.map((e) => e.type),
          isInput: detail.isInput,
          label: detail.label,
          slots: detail.slots,
          type: detail.type,
        }
      : payload.comp;
    return {
      content: `${fence}json\n${safeStringify(snapshot)}\n${fence}`,
      id: compType,
      kind,
      label: String(payload.comp?.label || compType),
      subtitle: compType,
    };
  }

  if (kind === 'tool') {
    const tool = payload.tool as AiToolDefinition;
    return {
      content: `请优先考虑使用工具 \`${tool.name}\`（${tool.description}）`,
      id: tool.name,
      kind,
      label: tool.name,
      subtitle: tool.name.startsWith('mcp_') ? 'MCP' : tool.domain,
    };
  }

  if (kind === 'skill') {
    const skill = payload.skill as SkillDefinition;
    // 仅序列化轻量引用存根，严禁内联完整正文（规避 MAX_SERIALIZE_CHARS=2000 截断）
    return {
      content: `[技能引用: ${skill.id}] ${skill.manifest.name}`,
      id: skill.id,
      kind,
      label: skill.manifest.name,
      subtitle: skill.manifest.disableModelInvocation
        ? `${skill.id} · 仅手动`
        : skill.id,
    };
  }

  return null;
}

export interface ProviderModelGroup {
  badge?: string;
  models: string[];
  providerId: string;
  providerName: string;
}

export interface BuildSlashCommandsInput {
  activeMode: AiMode;
  activeModel: string;
  activeProviderId?: string;
  availableModels: string[];
  disabledSkillIds?: string[];
  providerGroups?: ProviderModelGroup[];
  skills?: SkillDefinition[];
  thinkingEnabled: boolean;
  thinkingMode?: ThinkingControlMode;
}

export type SlashActionPayload =
  | { id: string; label: string; subtitle?: string; type: 'attach-skill' }
  | { mode: AiMode; type: 'set-mode' }
  | { model: string; providerId?: string; type: 'set-model' }
  | { prompt: string; submit?: boolean; type: 'insert-prompt' }
  | { type: 'compact-context' }
  | { type: 'new-conversation' }
  | { type: 'open-subview'; view: 'history' | 'settings' | 'tools' | 'trace' }
  | { type: 'preview-page' }
  | { type: 'toggle-thinking' }
  | { type: 'undo-canvas' };

/**
 * 构建 / 斜杠命令列表（含 ChatGPT 式 > 嵌套子菜单）
 */
export function buildSlashCommands(
  input: BuildSlashCommandsInput,
): ComposerMenuOption[] {
  const modeItems: ComposerMenuOption[] = [
    {
      checked: input.activeMode === 'agent',
      description: '可读写画布、变量、联动与页面方法',
      icon: 'sparkles',
      iconTone: 'blue',
      id: 'mode:agent',
      payload: { mode: 'agent', type: 'set-mode' } satisfies SlashActionPayload,
      title: 'Agent 构建',
    },
    {
      checked: input.activeMode === 'ask',
      description: '仅读取分析页面，拦截写入与删除',
      icon: 'info',
      iconTone: 'neutral',
      id: 'mode:ask',
      payload: { mode: 'ask', type: 'set-mode' } satisfies SlashActionPayload,
      title: '只读问答',
    },
    {
      checked: input.activeMode === 'schema-patch',
      description: '生成完整 Schema Patch 预览确认',
      icon: 'file-json',
      iconTone: 'violet',
      id: 'mode:schema-patch',
      payload: {
        mode: 'schema-patch',
        type: 'set-mode',
      } satisfies SlashActionPayload,
      title: '页面生成',
    },
  ];

  const modelItems: ComposerMenuOption[] =
    input.providerGroups && input.providerGroups.length > 0
      ? input.providerGroups.flatMap((group) =>
          group.models.map((modelId) => ({
            badge: group.badge,
            checked:
              (!input.activeProviderId ||
                group.providerId === input.activeProviderId) &&
              modelId === input.activeModel,
            description: group.providerName,
            icon: 'bot',
            iconTone: 'neutral' as const,
            id: `model:${group.providerId}:${modelId}`,
            keywords: [modelId, group.providerName, group.providerId],
            payload: {
              model: modelId,
              providerId: group.providerId,
              type: 'set-model',
            } satisfies SlashActionPayload,
            title: modelId,
          })),
        )
      : input.availableModels.map((modelId) => ({
          checked: modelId === input.activeModel,
          icon: 'bot',
          iconTone: 'neutral' as const,
          id: `model:${modelId}`,
          keywords: [modelId],
          payload: {
            model: modelId,
            type: 'set-model',
          } satisfies SlashActionPayload,
          title: modelId,
        }));

  const disabledSkillSet = new Set(input.disabledSkillIds ?? []);
  const skillItems: ComposerMenuOption[] = (input.skills ?? [])
    .filter(
      (skill) =>
        !disabledSkillSet.has(skill.id) &&
        skill.manifest.userInvocable !== false,
    )
    .map((skill) => ({
      badge:
        skill.source === 'user'
          ? '自定义'
          : skill.source === 'host'
            ? '宿主'
            : '内置',
      description: skill.manifest.whenToUse || skill.manifest.description,
      icon: 'sparkles',
      iconTone: 'violet' as const,
      id: `skill:${skill.id}`,
      keywords: [
        skill.id,
        skill.manifest.name,
        skill.manifest.description,
        skill.manifest.whenToUse ?? '',
        ...(skill.keywords ?? []),
        'skill',
        '技能',
      ],
      payload: {
        id: skill.id,
        label: skill.manifest.name,
        subtitle: skill.manifest.disableModelInvocation
          ? `${skill.id} · 仅手动`
          : skill.id,
        type: 'attach-skill',
      } satisfies SlashActionPayload,
      title: skill.manifest.name,
    }));

  const currentModeLabel =
    input.activeMode === 'agent'
      ? 'Agent 构建'
      : input.activeMode === 'ask'
        ? '只读问答'
        : '页面生成';

  return [
    {
      description: `当前：${currentModeLabel}`,
      icon: 'sliders-horizontal',
      iconTone: 'blue',
      id: 'cmd:mode',
      keywords: ['mode', '模式', 'agent', 'ask', 'patch', '切换'],
      submenu: modeItems,
      submenuTitle: '切换运行模式',
      title: '模式',
    },
    ...(skillItems.length > 0
      ? [
          {
            description: `挂载 ${skillItems.length} 个可用技能`,
            icon: 'sparkles',
            iconTone: 'violet' as const,
            id: 'cmd:skills',
            keywords: ['skills', 'skill', '技能'],
            submenu: skillItems,
            submenuTitle: '选择要挂载的技能',
            title: '技能',
          },
        ]
      : []),
    {
      description: input.activeModel
        ? `当前：${input.activeModel}`
        : '未选择模型',
      icon: 'box',
      iconTone: 'neutral',
      id: 'cmd:model',
      keywords: ['model', '模型', 'llm', '切换'],
      submenu: modelItems,
      submenuTitle: '切换模型',
      title: '模型',
    },
    ...(input.thinkingMode === undefined || input.thinkingMode === 'toggleable'
      ? [
          {
            badge: input.thinkingEnabled ? '已开启' : '已关闭',
            description: input.thinkingEnabled
              ? '点击显式关闭深度思考参数'
              : '开启模型深度思考/推理过程',
            icon: 'brain',
            iconTone: input.thinkingEnabled
              ? ('violet' as const)
              : ('neutral' as const),
            id: 'cmd:think',
            keywords: ['think', 'thinking', 'reasoning', '思考', '推理'],
            payload: { type: 'toggle-thinking' } satisfies SlashActionPayload,
            title: '思考',
          },
        ]
      : []),
    {
      description: '清空当前上下文并开始新对话',
      icon: 'message-square-plus',
      iconTone: 'emerald',
      id: 'cmd:new',
      keywords: ['new', 'clear', '新建', '新会话', '重置'],
      payload: { type: 'new-conversation' } satisfies SlashActionPayload,
      title: '新建会话',
    },
    {
      description: '将当前会话历史压缩为紧凑摘要以释放窗口空间',
      icon: 'minimize-2',
      iconTone: 'amber',
      id: 'cmd:compact',
      keywords: ['compact', 'compress', 'summarize', '压缩', '摘要', '上下文'],
      payload: { type: 'compact-context' } satisfies SlashActionPayload,
      title: '压缩上下文',
    },
    {
      description: '检查节点结构、变量、联动与可用组件',
      icon: 'search',
      iconTone: 'blue',
      id: 'cmd:overview',
      keywords: ['overview', 'analyze', '分析', '概览', '画布'],
      payload: {
        prompt: '查看当前页面概览和可用组件',
        submit: true,
        type: 'insert-prompt',
      } satisfies SlashActionPayload,
      title: '分析画布',
    },
    {
      description: '插入表单构建提示模板',
      icon: 'wand-sparkles',
      iconTone: 'violet',
      id: 'cmd:form',
      keywords: ['form', '表单', '生成'],
      payload: {
        prompt: '帮我搭建一个表单，包含以下字段与校验规则：',
        submit: false,
        type: 'insert-prompt',
      } satisfies SlashActionPayload,
      title: '生成表单',
    },
    {
      description: '排查 Schema、规则与未绑定变量',
      icon: 'shield-check',
      iconTone: 'emerald',
      id: 'cmd:verify',
      keywords: ['verify', 'check', '自检', '校验', '检查'],
      payload: {
        prompt:
          '请全面检查当前页面的节点结构、必填校验、联动规则和未使用变量，并列出改进建议',
        submit: true,
        type: 'insert-prompt',
      } satisfies SlashActionPayload,
      title: '自检页面',
    },
    {
      description: '打开当前画布运行预览',
      icon: 'eye',
      iconTone: 'neutral',
      id: 'cmd:preview',
      keywords: ['preview', '预览'],
      payload: { type: 'preview-page' } satisfies SlashActionPayload,
      title: '预览页面',
    },
    {
      description: '撤销画布上一步变更',
      icon: 'undo-2',
      iconTone: 'amber',
      id: 'cmd:undo',
      keywords: ['undo', '撤销', '回退'],
      payload: { type: 'undo-canvas' } satisfies SlashActionPayload,
      title: '撤销操作',
    },
    {
      description: '浏览或切换历史对话',
      icon: 'history',
      iconTone: 'neutral',
      id: 'cmd:history',
      keywords: ['history', '历史', '记录'],
      payload: {
        type: 'open-subview',
        view: 'history',
      } satisfies SlashActionPayload,
      title: '历史会话',
    },
    {
      description: '管理内置工具与外部 MCP 服务',
      icon: 'wrench',
      iconTone: 'neutral',
      id: 'cmd:tools',
      keywords: ['tools', 'mcp', '工具'],
      payload: {
        type: 'open-subview',
        view: 'tools',
      } satisfies SlashActionPayload,
      title: '工具与 MCP',
    },
    {
      description: '查看调用链路与审计日志',
      icon: 'activity',
      iconTone: 'neutral',
      id: 'cmd:trace',
      keywords: ['trace', 'audit', '审计', '日志'],
      payload: {
        type: 'open-subview',
        view: 'trace',
      } satisfies SlashActionPayload,
      title: '运行审计',
    },
    {
      description: '配置模型服务商与密钥保险库',
      icon: 'settings',
      iconTone: 'neutral',
      id: 'cmd:settings',
      keywords: ['settings', 'config', 'key', '设置', '密钥'],
      payload: {
        type: 'open-subview',
        view: 'settings',
      } satisfies SlashActionPayload,
      title: '模型设置',
    },
  ];
}

/**
 * 轻量筛选与排序：前缀命中 > 标题包含 > 副标题/关键词包含
 */
export function filterComposerOptions(
  options: ComposerMenuOption[],
  query: string,
  category: 'all' | AiContextRefKind = 'all',
): ComposerMenuOption[] {
  const q = query.trim().toLowerCase();
  const filteredByCategory =
    category === 'all'
      ? options
      : options.filter((opt) => opt.category === category);

  if (!q) return filteredByCategory;

  const scored: Array<{ opt: ComposerMenuOption; score: number }> = [];
  for (const opt of filteredByCategory) {
    const title = opt.title.toLowerCase();
    const desc = (opt.description ?? '').toLowerCase();
    const kw = (opt.keywords ?? []).join(' ').toLowerCase();
    const id = opt.id.toLowerCase();

    let score = 0;
    if (title === q || id === q) score = 100;
    else if (title.startsWith(q)) score = 80;
    else if (title.includes(q)) score = 60;
    else if (kw.includes(q)) score = 45;
    else if (desc.includes(q)) score = 30;
    else if (id.includes(q)) score = 20;

    if (score > 0) scored.push({ opt, score });
  }

  return scored.sort((a, b) => b.score - a.score).map((s) => s.opt);
}
