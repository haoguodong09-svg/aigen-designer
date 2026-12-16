import type { ComponentSchema, PageSchema } from '@aigen-designer/types';

import { findSchemas } from '@aigen-designer/utils';

export type PreviewViewport = 'desktop' | 'mobile' | 'tablet';

export interface PreviewViewportPreset {
  key: PreviewViewport;
  label: string;
  width: string;
  widthLabel: string;
}

export interface PreviewValidationState {
  message?: string;
  status: 'error' | 'idle' | 'success';
}

export interface PreviewFormDescriptor {
  id?: string;
  name: string;
}

export const PREVIEW_VIEWPORT_PRESETS: readonly PreviewViewportPreset[] = [
  {
    key: 'desktop',
    label: '桌面',
    width: '100%',
    widthLabel: '100%',
  },
  {
    key: 'tablet',
    label: '平板',
    width: '768px',
    widthLabel: '768px',
  },
  {
    key: 'mobile',
    label: '手机',
    width: '390px',
    widthLabel: '390px',
  },
] as const;

const LEGACY_MODE_MAP: Record<string, PreviewViewport> = {
  desktop: 'desktop',
  mobile: 'mobile',
  pad: 'tablet',
  pc: 'desktop',
  tablet: 'tablet',
};

/**
 * 规范化画布/视口模式值，兼容旧版 pc / pad 枚举
 */
export function normalizePreviewViewport(
  mode: string | undefined,
): PreviewViewport {
  if (!mode) return 'desktop';
  return LEGACY_MODE_MAP[mode] ?? 'desktop';
}

/**
 * 判断预览页面是否包含可渲染内容（避免把仅有空 root 的画布误判为已搭建）
 */
export function hasPreviewContent(
  schema: null | PageSchema | undefined,
): boolean {
  const roots = schema?.schemas;
  if (!Array.isArray(roots) || roots.length === 0) {
    return false;
  }
  return roots.some((node) => {
    if (!node) return false;
    if (node.type === 'page') {
      return Boolean(node.children && node.children.length > 0);
    }
    return true;
  });
}

/**
 * 判断页面中是否包含表单组件（兼容未显式配置 props.name 的默认表单）
 */
export function hasFormSchemas(schema: null | PageSchema | undefined): boolean {
  if (!schema?.schemas?.length) return false;
  const formSchemas = findSchemas(schema.schemas, (item) =>
    item.type.includes('form'),
  ) as ComponentSchema[];
  return formSchemas.length > 0;
}

/**
 * 提取页面中所有表单组件的描述（id 与规范化 name），兼容未显式配置 props.name 的默认表单
 */
export function extractFormDescriptors(
  schema: null | PageSchema | undefined,
): PreviewFormDescriptor[] {
  if (!schema?.schemas?.length) return [];
  const formSchemas = findSchemas(schema.schemas, (item) =>
    item.type.includes('form'),
  ) as ComponentSchema[];

  const descriptors: PreviewFormDescriptor[] = [];
  const seen = new Set<string>();
  for (const item of formSchemas) {
    const rawName = item.props?.name ?? (item as { name?: unknown }).name;
    const name =
      typeof rawName === 'string' && rawName.trim()
        ? rawName.trim()
        : 'default';
    const key = item.id ? `${item.id}:${name}` : name;
    if (seen.has(key)) continue;
    seen.add(key);
    descriptors.push({
      id: item.id,
      name,
    });
  }
  return descriptors;
}

/**
 * 提取页面中所有具名表单组件的 name 列表（去重）
 */
export function extractFormNames(
  schema: null | PageSchema | undefined,
): string[] {
  if (!schema?.schemas?.length) return [];
  const formSchemas = findSchemas(
    schema.schemas,
    (item) => item.type.includes('form') && Boolean(item.props?.name),
  ) as ComponentSchema[];

  const names: string[] = [];
  const seen = new Set<string>();
  for (const item of formSchemas) {
    const name = item.props?.name;
    if (typeof name === 'string' && name && !seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  }
  return names;
}

/**
 * 安全格式化预览 JSON 字符串（惰性调用，避免在关闭调试模式时消耗主线程）
 */
export function formatPreviewJson(value: unknown): string {
  if (value === undefined) return '{}';
  try {
    return JSON.stringify(value, null, 2) ?? '{}';
  } catch {
    return '{}';
  }
}

/**
 * 规范化画布内边距 CSS 值
 */
export function resolveCanvasPadding(
  padding: number | string | undefined,
): string | undefined {
  if (padding === undefined || padding === null || padding === '') {
    return undefined;
  }
  return typeof padding === 'number' ? `${padding}px` : padding;
}

const RUNTIME_OVERLAY_SELECTORS = [
  '.ant-modal-wrap',
  '.ant-drawer-open',
  '.el-overlay',
  '.n-modal-container',
  '.n-drawer',
];

/**
 * 检测当前 DOM 中是否存在可见的运行时 UI 弹层（Antd / ElementPlus / NaiveUI）
 * 用于在 Esc 快捷键退出预览前优先礼让页面内部弹窗关闭
 */
export function hasActiveRuntimeOverlay(): boolean {
  if (typeof document === 'undefined') return false;
  for (const selector of RUNTIME_OVERLAY_SELECTORS) {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
    for (const node of nodes) {
      if (node.style.display === 'none') continue;
      if (node.offsetParent !== null) return true;
      const computed = window.getComputedStyle(node);
      if (computed.display !== 'none' && computed.visibility !== 'hidden') {
        return true;
      }
    }
  }
  return false;
}

/**
 * 判断运行态 DOM 元素当前是否可见（排除未连接 DOM、自身或祖先处于 display: none / visibility: hidden 的节点，如已关闭的弹窗内部表单）
 */
export function isPreviewElementVisible(el: unknown): boolean {
  if (typeof HTMLElement === 'undefined' || !(el instanceof HTMLElement)) {
    return true;
  }
  if (!el.isConnected) return false;
  let current: HTMLElement | null = el;
  while (current && current !== document.documentElement) {
    if (
      current.style.display === 'none' ||
      current.style.visibility === 'hidden'
    ) {
      return false;
    }
    if (
      typeof window !== 'undefined' &&
      typeof window.getComputedStyle === 'function'
    ) {
      const style = window.getComputedStyle(current);
      if (style.display === 'none' || style.visibility === 'hidden') {
        return false;
      }
    }
    current = current.parentElement;
  }
  return true;
}

/**
 * 判断当前焦点是否处于可编辑输入元素内
 */
export function isEditableFocusTarget(): boolean {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement;
  if (!active) return false;
  return (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    active instanceof HTMLSelectElement ||
    (active instanceof HTMLElement && active.isContentEditable)
  );
}
