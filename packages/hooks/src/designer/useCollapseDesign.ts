import type { ComponentSchema } from '@aigen-designer/types';

import type { InjectionKey, Ref } from 'vue';

import { inject, provide, ref, watch } from 'vue';

import { useCanvasDrag } from './useCanvasDrag';
import { useInEditCanvas } from './useCanvasModal';
import { DESIGNER_CONTEXT_KEY } from './useDesignerContext';

export interface CollapseDesignContext {
  activeKeys: Ref<string[]>;
  expandPanel: (panelId: string) => void;
  setActiveKeys: (keys: (number | string)[] | number | string) => void;
}

export const COLLAPSE_DESIGN_KEY: InjectionKey<CollapseDesignContext> =
  Symbol('collapseDesign');

/**
 * 从 #edit-node 插槽返回值中递归抽取带有 schema 属性的 AigenNodeItem VNode，
 * 使复合容器组件（Collapse / Tabs 等）可直接识别并透传子项配置。
 */
export function findSchemaVNodes(nodes: any[]): any[] {
  const result: any[] = [];
  for (const node of nodes) {
    if (!node) continue;
    if (node.props?.schema) {
      result.push(node);
    } else if (Array.isArray(node.children)) {
      result.push(...findSchemaVNodes(node.children));
    }
  }
  return result;
}

/**
 * 在复合折叠容器中解析并过滤合法的 collapse-item 设计态子节点 VNode
 */
export function resolveCollapseEditItems(
  rawNodes: any[],
  configureItem?: (item: any, schema: ComponentSchema) => void,
): any[] {
  const schemaNodes = findSchemaVNodes(rawNodes);
  return schemaNodes
    .filter((item: any) => item.props?.schema?.type === 'collapse-item')
    .map((item: any) => {
      item.props = item.props || {};
      configureItem?.(item, item.props.schema);
      return item;
    });
}

/**
 * 两端折叠面板共享设计态与运行态展开控制器：
 * 1. 维护 activeKeys 并在初次挂载时默认展开首个合法面板项；
 * 2. 设计态下选中折叠项或其内部子节点（如大纲树/面包屑点选）时自动展开对应面板；
 * 3. 提供 COLLAPSE_DESIGN_KEY，供子面板在拖拽悬停标题栏时自动展开。
 */
function resolveCollapsePanelKey(item: ComponentSchema): string | undefined {
  const p = item.props ?? {};
  if (p.key !== undefined && p.key !== null && p.key !== '') {
    return String(p.key);
  }
  if (p.name !== undefined && p.name !== null && p.name !== '') {
    return String(p.name);
  }
  return item.id ? String(item.id) : undefined;
}

export function useCollapseDesign(
  getSchema: () => ComponentSchema | undefined,
): CollapseDesignContext {
  const inEditCanvas = useInEditCanvas();
  const designerContext = inEditCanvas
    ? inject(DESIGNER_CONTEXT_KEY, null)
    : null;
  const activeKeys = ref<string[]>([]);

  function getPanelItems(): ComponentSchema[] {
    return (getSchema()?.children ?? []).filter(
      (item) =>
        item?.type === 'collapse-item' &&
        Boolean(resolveCollapsePanelKey(item)),
    );
  }

  function getPanelIds(): string[] {
    const ids: string[] = [];
    for (const item of getPanelItems()) {
      const key = resolveCollapsePanelKey(item);
      if (key) ids.push(key);
    }
    return ids;
  }

  function expandPanel(panelId: string) {
    if (!panelId) return;
    if (getSchema()?.props?.accordion) {
      if (activeKeys.value.length !== 1 || activeKeys.value[0] !== panelId) {
        activeKeys.value = [panelId];
      }
      return;
    }
    if (!activeKeys.value.includes(panelId)) {
      activeKeys.value = [...activeKeys.value, panelId];
    }
  }

  function setActiveKeys(keys: (number | string)[] | number | string) {
    const normalized = Array.isArray(keys)
      ? keys
      : keys === undefined || keys === null
        ? []
        : [keys];
    activeKeys.value = normalized.map(String);
  }

  watch(
    () => getPanelIds().join(','),
    () => {
      const ids = getPanelIds();
      const idSet = new Set(ids);
      const validActive = activeKeys.value.filter((k) => idSet.has(k));
      if (validActive.length !== activeKeys.value.length) {
        activeKeys.value = validActive;
      }
      if (activeKeys.value.length === 0 && ids.length > 0) {
        activeKeys.value = [ids[0]];
      }
    },
    { immediate: true },
  );

  // 大纲树/面包屑选中某折叠项或其内部节点时，自动展开对应面板项
  if (inEditCanvas && designerContext) {
    watch(
      () => designerContext.state.matched,
      (matched) => {
        if (!Array.isArray(matched) || matched.length === 0) return;
        const panels = getPanelItems();
        const keyById = new Map<string, string>();
        const keySet = new Set<string>();
        for (const panel of panels) {
          const panelKey = resolveCollapsePanelKey(panel);
          if (!panelKey) continue;
          keySet.add(panelKey);
          if (panel.id) keyById.set(panel.id, panelKey);
        }
        for (const node of matched) {
          if (!node?.id) continue;
          const mappedKey = keyById.get(node.id);
          if (mappedKey) {
            expandPanel(mappedKey);
          } else if (keySet.has(node.id)) {
            expandPanel(node.id);
          }
        }
      },
      { immediate: true },
    );
  }

  const context: CollapseDesignContext = {
    activeKeys,
    expandPanel,
    setActiveKeys,
  };

  provide(COLLAPSE_DESIGN_KEY, context);
  return context;
}

/**
 * 折叠面板子项（collapse-item）设计态拖拽自动展开钩子：
 * 拖着组件经过未展开的面板标题栏时，立即展开该面板以便直接投入内容区。
 */
export function useCollapseItemDesign(getPanelId: () => string | undefined) {
  const collapseCtx = inject(COLLAPSE_DESIGN_KEY, null);
  const inEditCanvas = useInEditCanvas();
  const canvasDrag = inEditCanvas ? useCanvasDrag() : null;

  function handleDragAutoExpand() {
    if (!inEditCanvas || !collapseCtx || !canvasDrag?.dragState.isDragging) {
      return;
    }
    const panelId = getPanelId();
    if (!panelId) return;
    const dragType = canvasDrag.dragState.dragData?.type;
    if (
      dragType === 'collapse-item' ||
      canvasDrag.dragState.dragData?.id === panelId
    ) {
      return;
    }
    collapseCtx.expandPanel(panelId);
  }

  return {
    onDragenter: handleDragAutoExpand,
    onDragover: handleDragAutoExpand,
  };
}
