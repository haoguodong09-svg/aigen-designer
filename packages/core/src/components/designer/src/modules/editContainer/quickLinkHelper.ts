import type { ComponentSchema } from '@aigen-designer/types';
import type { RuleBehavior, RuleOperator } from '@aigen-designer/utils';

import { findSchemaById } from '@aigen-designer/utils';

export interface MethodOption {
  describe: string;
  type: string;
}

export interface SmartPreset {
  behavior?: RuleBehavior;
  conditionValue?: any;
  eventName?: string;
  icon?: string;
  label: string;
  methodName?: string;
  operator?: RuleOperator;
  type: 'method' | 'rule';
}

export interface QuickLinkActionMeta {
  describe?: string;
  description?: string;
  type: string;
}

export interface QuickLinkEventMeta {
  description?: string;
  type: string;
}

const CLICK_TRIGGER_TYPES = new Set(['button', 'link', 'tag']);

export function isModalTarget(
  target: ComponentSchema | null | undefined,
  isModalConstraint?: boolean,
): boolean {
  if (!target) return false;
  return Boolean(
    isModalConstraint || ['dialog', 'drawer', 'modal'].includes(target.type),
  );
}

/**
 * 判断 nodeId 是否嵌套在 containerId 的子节点或插槽内
 */
export function isDescendantSchema(
  schemas: ComponentSchema[],
  containerId: string | undefined,
  nodeId: string | undefined,
): boolean {
  if (!containerId || !nodeId || containerId === nodeId) return false;
  const container = findSchemaById(schemas, containerId);
  if (!container) return false;
  const nestedPools: ComponentSchema[] = [];
  if (Array.isArray(container.children)) {
    nestedPools.push(...container.children);
  }
  if (container.slots) {
    for (const slotItems of Object.values(container.slots)) {
      if (Array.isArray(slotItems)) {
        nestedPools.push(...slotItems);
      }
    }
  }
  return Boolean(findSchemaById(nestedPools, nodeId));
}

export function resolveDefaultTriggerEvent(
  source: ComponentSchema | null | undefined,
  eventConfigs?: QuickLinkEventMeta[],
): string {
  if (!source) return 'click';
  if (eventConfigs?.some((ev) => ev.type === 'click')) {
    return 'click';
  }
  if (source.type === 'button' || source.type === 'link') {
    return 'click';
  }
  if (Array.isArray(eventConfigs) && eventConfigs.length > 0) {
    return eventConfigs[0].type;
  }
  if (source.input) {
    return 'change';
  }
  return 'click';
}

export function resolveTriggerEventOptions(
  eventConfigs?: QuickLinkEventMeta[],
): Array<{ label: string; value: string }> {
  const base: Array<{ label: string; value: string }> = [
    { label: '点击 (click)', value: 'click' },
    { label: '改变 (change)', value: 'change' },
  ];
  if (!Array.isArray(eventConfigs) || eventConfigs.length === 0) {
    return base;
  }
  const seen = new Set<string>();
  const options: Array<{ label: string; value: string }> = [];
  for (const ev of eventConfigs) {
    if (!ev?.type || seen.has(ev.type)) continue;
    seen.add(ev.type);
    options.push({
      label: ev.description ? `${ev.description} (${ev.type})` : ev.type,
      value: ev.type,
    });
  }
  for (const fallback of base) {
    if (!seen.has(fallback.value)) {
      seen.add(fallback.value);
      options.push(fallback);
    }
  }
  return options;
}

export function resolveTargetMethodOptions(
  target: ComponentSchema | null | undefined,
  actionConfigs?: QuickLinkActionMeta[],
): MethodOption[] {
  if (!target) return [];
  if (Array.isArray(actionConfigs) && actionConfigs.length > 0) {
    return actionConfigs.map((item) => ({
      describe: item.describe || item.description || item.type,
      type: item.type,
    }));
  }
  if (target.type === 'form') {
    return [
      { describe: '校验表单', type: 'validate' },
      { describe: '重置表单', type: 'reset' },
      { describe: '获取数据', type: 'getData' },
    ];
  }
  if (target.input) {
    return [
      { describe: '重置数据', type: 'reset' },
      { describe: '获取焦点', type: 'focus' },
    ];
  }
  if (['dialog', 'drawer', 'modal'].includes(target.type)) {
    return [
      { describe: '打开模态框', type: 'open' },
      { describe: '关闭模态框', type: 'close' },
      { describe: '切换显示状态', type: 'toggle' },
    ];
  }
  return [];
}

export function resolveQuickLinkDefaultMode(
  source: ComponentSchema | null | undefined,
  target: ComponentSchema | null | undefined,
  targetIsModal: boolean,
): 'method' | 'rule' {
  if (!source) return 'rule';
  if (CLICK_TRIGGER_TYPES.has(source.type)) {
    return 'method';
  }
  if (isModalTarget(target, targetIsModal) && !source.input) {
    return 'method';
  }
  return 'rule';
}

export function buildModalSmartPresets(options: {
  isSourceInsideTarget: boolean;
  triggerEvent: string;
}): SmartPreset[] {
  const openPreset: SmartPreset = {
    eventName: options.triggerEvent,
    icon: 'icon--behavior--eye',
    label: '打开弹窗',
    methodName: 'open',
    type: 'method',
  };
  const closePreset: SmartPreset = {
    eventName: options.triggerEvent,
    icon: 'icon--aigen--visibility-off-outline-rounded',
    label: '关闭弹窗',
    methodName: 'close',
    type: 'method',
  };
  const togglePreset: SmartPreset = {
    eventName: options.triggerEvent,
    icon: 'icon--aigen--toggle-off-outline',
    label: '切换弹窗显隐',
    methodName: 'toggle',
    type: 'method',
  };

  return options.isSourceInsideTarget
    ? [closePreset, openPreset, togglePreset]
    : [openPreset, closePreset, togglePreset];
}

export interface SourceOptionItem {
  label: string;
  value: any;
}

/**
 * 解析源组件的可选项列表，优先读取 props.options 并向后兼容旧版 componentProps.options
 */
export function resolveSourceOptions(
  source: ComponentSchema | null | undefined,
): SourceOptionItem[] {
  if (!source) return [];
  const options = source.props?.options ?? source.componentProps?.options;
  if (Array.isArray(options)) {
    return options.map((opt: any) => {
      if (typeof opt === 'string' || typeof opt === 'number') {
        return { label: String(opt), value: opt };
      }
      return {
        label: String(opt?.label ?? opt?.value ?? ''),
        value: opt?.value ?? opt?.label,
      };
    });
  }
  if (source.type === 'switch' || source.type === 'checkbox') {
    return [
      { label: '开启 / 选中 (true)', value: true },
      { label: '关闭 / 未选 (false)', value: false },
    ];
  }
  return [];
}
