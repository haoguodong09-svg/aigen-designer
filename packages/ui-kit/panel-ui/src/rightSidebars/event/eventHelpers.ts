import type {
  ActionsModel,
  ComponentSchema,
  ConditionGroup,
  EventModel,
  ReactiveRule,
} from '@aigen-designer/types';

import { normalizeAction } from '@aigen-designer/utils';

export type LifecycleEventItem = {
  businessName: string;
  group: 'component' | 'page';
  subgroup?: '卸载' | '挂载' | '更新' | '错误';
  usage?: string;
} & EventModel;

export interface EventCatalogCategory {
  defaultExpanded: boolean;
  events: EventModel[];
  key: 'component' | 'lifecycle_component' | 'lifecycle_page';
  title: string;
}

export interface BoundEventEntry {
  actions: ActionsModel[];
  description?: string;
  enabled: boolean;
  label: string;
  type: string;
}

export const LIFECYCLE_EVENTS: LifecycleEventItem[] = [
  {
    businessName: '页面加载完成',
    description: '整个页面所有组件渲染完成后触发一次',
    group: 'page',
    type: 'aigenReady',
    usage: '初始化默认值、拉取首屏数据',
  },
  {
    businessName: '组件挂载前',
    description: '当前组件即将渲染到页面之前触发',
    group: 'component',
    subgroup: '挂载',
    type: 'vnodeBeforeMount',
  },
  {
    businessName: '组件挂载完成',
    description: '当前组件首次渲染完成后触发',
    group: 'component',
    subgroup: '挂载',
    type: 'vnodeMounted',
  },
  {
    businessName: '组件更新前',
    description: '组件属性或数据更新之前触发',
    group: 'component',
    subgroup: '更新',
    type: 'vnodeBeforeUpdate',
  },
  {
    businessName: '组件更新完成',
    description: '组件属性或数据更新完成后触发',
    group: 'component',
    subgroup: '更新',
    type: 'vnodeUpdated',
  },
  {
    businessName: '组件卸载前',
    description: '组件即将从页面移除前触发',
    group: 'component',
    subgroup: '卸载',
    type: 'vnodeBeforeUnmount',
  },
  {
    businessName: '组件卸载完成',
    description: '组件从页面移除后触发',
    group: 'component',
    subgroup: '卸载',
    type: 'vnodeUnmounted',
  },
  {
    businessName: '组件错误捕获',
    description: '组件内部渲染或运行出错时触发',
    group: 'component',
    subgroup: '错误',
    type: 'vnodeErrorCaptured',
  },
];

export function getEventDisplayLabel(event: {
  businessName?: string;
  describe?: string;
  description?: string;
  type: string;
}): string {
  return (
    event.businessName ?? event.describe ?? event.description ?? event.type
  );
}

/**
 * 构建「+ 绑定事件 ⌄」分类目录：组件事件 -> 页面级生命周期 -> 组件级生命周期
 */
export function buildEventCategories(
  componentEvents: EventModel[] = [],
): EventCatalogCategory[] {
  const categories: EventCatalogCategory[] = [];
  if (componentEvents.length > 0) {
    categories.push({
      defaultExpanded: true,
      events: componentEvents,
      key: 'component',
      title: '组件事件',
    });
  }
  categories.push(
    {
      defaultExpanded: true,
      events: LIFECYCLE_EVENTS.filter((item) => item.group === 'page'),
      key: 'lifecycle_page',
      title: '页面生命周期',
    },
    {
      defaultExpanded: false,
      events: LIFECYCLE_EVENTS.filter((item) => item.group === 'component'),
      key: 'lifecycle_component',
      title: '组件生命周期',
    },
  );
  return categories;
}

/**
 * 仅提取当前节点已配置至少 1 个动作的事件条目（按需展示，彻底告别空骨架噪音）
 */
export function getBoundEventEntries(
  onMap: Record<string, ActionsModel[]> | undefined,
  componentEvents: EventModel[] = [],
): BoundEventEntry[] {
  if (!onMap || typeof onMap !== 'object') {
    return [];
  }

  const metaByType = new Map<string, EventModel>();
  for (const ev of componentEvents) {
    metaByType.set(ev.type, ev);
  }
  for (const lc of LIFECYCLE_EVENTS) {
    if (!metaByType.has(lc.type)) {
      metaByType.set(lc.type, lc);
    }
  }

  const entries: BoundEventEntry[] = [];
  for (const [type, rawActions] of Object.entries(onMap)) {
    if (!Array.isArray(rawActions) || rawActions.length === 0) {
      continue;
    }
    const meta = metaByType.get(type);
    const label = meta ? getEventDisplayLabel(meta) : type;
    const enabled = rawActions.every(
      (action) => normalizeAction(action)?.enabled !== false,
    );
    entries.push({
      actions: rawActions,
      description: meta?.description,
      enabled,
      label,
      type,
    });
  }

  return entries;
}

function conditionMentionsNode(
  group: ConditionGroup | undefined,
  nodeId?: string,
  nodeField?: string,
): boolean {
  if (!group || !Array.isArray(group.items)) {
    return false;
  }
  return group.items.some((item) => {
    if ('logic' in item) {
      return conditionMentionsNode(item, nodeId, nodeField);
    }
    return (
      (Boolean(nodeId) && item.field === nodeId) ||
      (Boolean(nodeField) && item.field === nodeField)
    );
  });
}

/**
 * 判断联动规则是否与指定画布节点相关（用于「当前相关 | 全部」作用域过滤）
 */
export function doesRuleMatchNode(
  rule: ReactiveRule,
  node: ComponentSchema | null | undefined,
): boolean {
  if (!node || node.type === 'page') {
    return true;
  }
  const nodeId = node.id;
  const nodeField = node.field ? String(node.field) : undefined;
  if (nodeId && rule.targetField === nodeId) {
    return true;
  }
  if (nodeField && rule.targetField === nodeField) {
    return true;
  }
  return conditionMentionsNode(rule.condition, nodeId, nodeField);
}
