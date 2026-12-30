import type {
  ComponentConfigModel,
  ComponentConfigModelRecords,
  ComponentDetailItem,
  ComponentManifestItem,
  ComponentSchema,
} from '@aigen-designer/types';

function inferDomain(config: ComponentConfigModel, type: string): string {
  if (config.ai?.domain) return config.ai.domain;
  const g = (config.groupName ?? '').toLowerCase();
  if (config.defaultSchema.input || g.includes('表单')) return 'form';
  if (['button', 'link'].includes(type)) return 'action';
  if (
    ['col', 'form-item', 'formitem', 'row', 'space'].includes(type) ||
    g.includes('布局')
  ) {
    return 'layout';
  }
  if (['alert', 'modal', 'progress'].includes(type) || g.includes('反馈')) {
    return 'feedback';
  }
  if (
    [
      'breadcrumb',
      'collapse',
      'collapse-item',
      'pagination',
      'steps',
      'tab-pane',
      'tabs',
    ].includes(type) ||
    g.includes('导航')
  ) {
    return 'navigation';
  }
  if (type.includes('upload')) return 'upload';
  return 'data-display';
}

function inferDescription(config: ComponentConfigModel, type: string): string {
  if (config.ai?.description) return config.ai.description;
  const label = config.defaultSchema.label || type;
  const isInput = Boolean(config.defaultSchema.input);
  const slotNames = Object.keys(config.config.slots ?? {});
  const parts = [`${label}（${type}）`];
  if (isInput) parts.push('表单输入组件');
  if (slotNames.length > 0) parts.push(`支持插槽: ${slotNames.join('/')}`);
  return parts.join('，');
}

export type NormalizedUiLibrary = 'ant-design-vue' | 'element-plus';

/**
 * Ant Design Vue 已注册而 Element Plus (`setupElementPlus`) 未注册的 15 类组件类型。
 * 提示词与写后自检均会结合运行时 `getConfigs()` 动态过滤，避免未来 EP 补充注册后产生误报。
 */
export const ANTD_ONLY_COMPONENT_TYPES = [
  'alert',
  'badge',
  'breadcrumb',
  'descriptions',
  'divider',
  'empty',
  'link',
  'pagination',
  'progress',
  'rate',
  'space',
  'steps',
  'tag',
  'tree',
  'tree-select',
] as const;

export function normalizeUiLibraryName(
  raw?: string,
): NormalizedUiLibrary | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'antd' || normalized === 'ant-design-vue') {
    return 'ant-design-vue';
  }
  if (
    normalized === 'element-plus' ||
    normalized === 'elementplus' ||
    normalized === 'ep'
  ) {
    return 'element-plus';
  }
  return undefined;
}

/**
 * 组件知识库：优先读取 config.ai 元数据，缺省时从 ComponentConfigModel 自动推断
 */
export class ComponentKnowledgeBase {
  constructor(
    private readonly getConfigs: () => ComponentConfigModelRecords,
    private readonly getUiLibraryFn?: () => string | undefined,
  ) {}

  formatManifestForPrompt(maxItems = 50): string {
    const list = this.getManifestSummary({ limit: maxItems });
    if (list.length === 0) return '（当前未注册任何可用组件）';
    return list
      .map((item) => {
        const flags = [
          item.isInput ? 'input' : null,
          item.slots.length > 0 ? `slots:${item.slots.join(',')}` : null,
          item.allowedParents?.length
            ? `parents:${item.allowedParents.join(',')}`
            : null,
          item.allowedChildren?.length
            ? `children:${item.allowedChildren.join(',')}`
            : null,
        ].filter(Boolean);
        return `- ${item.type} (${item.label}) [${item.domain}]${flags.length ? ` {${flags.join('; ')}}` : ''}`;
      })
      .join('\n');
  }

  getComponentDetail(type: string): ComponentDetailItem | null {
    const configs = this.getConfigs();
    const config = configs[type];
    if (!config?.defaultSchema) return null;

    const base: ComponentManifestItem = {
      allowedChildren:
        config.ai?.relations?.allowedChildren ??
        config.editConstraints?.childWhitelist,
      allowedParents:
        config.ai?.relations?.allowedParents ??
        config.editConstraints?.parentWhitelist,
      dataType: config.ai?.dataType,
      description: inferDescription(config, type),
      domain: inferDomain(config, type),
      groupName: config.groupName ?? '未分组',
      isInput: Boolean(config.defaultSchema.input),
      label: config.defaultSchema.label || type,
      slots: Object.keys(config.config.slots ?? {}),
      tags: config.ai?.tags ?? (config.groupName ? [config.groupName] : []),
      type,
    };

    const attributes = (config.config.attribute ?? [])
      .slice(0, 32)
      .map((attr: ComponentSchema) => ({
        description: attr.description,
        field: attr.field,
        group: attr.group,
        label: attr.label,
        type: attr.type,
      }));

    const events = (config.config.event ?? []).map((evt) => ({
      description: evt.description || evt.describe || evt.type,
      type: evt.type,
    }));

    const actions = (config.config.action ?? []).map((act) => ({
      description: act.description || act.describe || act.type,
      type: act.type,
    }));

    return {
      ...base,
      actions,
      attributes,
      defaultSchema: config.defaultSchema,
      events,
    };
  }

  getManifestSummary(filter?: {
    domain?: string;
    keyword?: string;
    limit?: number;
  }): ComponentManifestItem[] {
    const configs = this.getConfigs();
    const keyword = filter?.keyword?.trim().toLowerCase();
    const domainFilter = filter?.domain?.trim().toLowerCase();
    const items: ComponentManifestItem[] = [];

    for (const [type, config] of Object.entries(configs)) {
      if (!config?.defaultSchema) continue;
      // 跳过仅内部编辑器使用的组件（如无 groupName 且无 ai 元数据且为 Aigen 前缀）
      if (!config.groupName && !config.ai && /^aigen/i.test(type)) continue;
      // 跳过设计器内部自动包裹的 form-item，避免大模型误将其当作容器嵌套导致 children 不渲染
      if (type === 'form-item' || type === 'formItem') continue;

      const domain = inferDomain(config, type);
      if (domainFilter && domain.toLowerCase() !== domainFilter) continue;

      const description = inferDescription(config, type);
      const label = config.defaultSchema.label || type;
      const tags =
        config.ai?.tags ?? (config.groupName ? [config.groupName] : []);

      if (keyword) {
        const synonyms = config.ai?.aliases?.synonyms ?? [];
        const enAliases = config.ai?.aliases?.en ?? [];
        const haystack = [
          type,
          label,
          description,
          domain,
          ...tags,
          ...synonyms,
          ...enAliases,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(keyword)) continue;
      }

      items.push({
        allowedChildren:
          config.ai?.relations?.allowedChildren ??
          config.editConstraints?.childWhitelist,
        allowedParents:
          config.ai?.relations?.allowedParents ??
          config.editConstraints?.parentWhitelist,
        dataType: config.ai?.dataType,
        description,
        domain,
        groupName: config.groupName ?? '未分组',
        isInput: Boolean(config.defaultSchema.input),
        label,
        slots: Object.keys(config.config.slots ?? {}),
        tags,
        type,
      });
    }

    items.sort(
      (a, b) =>
        a.domain.localeCompare(b.domain) || a.type.localeCompare(b.type),
    );
    return filter?.limit && filter.limit > 0
      ? items.slice(0, filter.limit)
      : items;
  }

  getUiLibrary(): NormalizedUiLibrary | undefined {
    return normalizeUiLibraryName(this.getUiLibraryFn?.());
  }

  getUnavailableTypes(candidates: readonly string[]): string[] {
    const configs = this.getConfigs();
    return candidates.filter((type) => !configs[type]?.defaultSchema);
  }

  hasComponent(type: string): boolean {
    return Boolean(this.getConfigs()[type]?.defaultSchema);
  }
}
