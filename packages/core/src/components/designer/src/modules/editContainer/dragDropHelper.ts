import type { CanvasDrag } from '@aigen-designer/hooks';
import type { ComponentSchema } from '@aigen-designer/types';
import type { PositionType } from '@aigen-designer/utils';

import { pluginManager } from '@aigen-designer/manager';
import {
  findSchemaById,
  findSchemaInfoById,
  generateNewSchema,
  insertSchema,
  moveSchema,
  POSITION,
} from '@aigen-designer/utils';

/**
 * 解析组件类型对应的中文展示标签
 */
function getComponentDisplayLabel(type: string): string {
  const config = pluginManager.component.getConfigByType(type);
  return config?.defaultSchema?.label || type;
}

/**
 * 对标 TinyEngine configure.nestingRule：校验父容器与子节点的双向白名单约束
 * - childWhitelist 约束直接写入默认 children 的子组件类型（具名插槽除外）
 * - parentWhitelist 约束该组件只能放入指定父容器类型的默认 children 内
 */
export function validateParentChildNesting(
  targetParent: ComponentSchema | null | undefined,
  childSchema: ComponentSchema | null | undefined,
  slotName?: string,
): { allowed: boolean; reason?: string } {
  if (!childSchema) return { allowed: true };

  const parentConfig = targetParent?.type
    ? pluginManager.component.getConfigByType(targetParent.type)
    : undefined;
  const childConfig = pluginManager.component.getConfigByType(childSchema.type);

  const childWhitelist = parentConfig?.editConstraints?.childWhitelist;
  if (
    !slotName &&
    Array.isArray(childWhitelist) &&
    childWhitelist.length > 0 &&
    !childWhitelist.includes(childSchema.type)
  ) {
    const parentLabel =
      targetParent?.label ||
      (targetParent?.type
        ? getComponentDisplayLabel(targetParent.type)
        : '容器');
    const allowedLabels = childWhitelist
      .map((type) => `「${getComponentDisplayLabel(type)}」`)
      .join('、');
    return {
      allowed: false,
      reason: `「${parentLabel}」仅支持放入${allowedLabels}`,
    };
  }

  const parentWhitelist = childConfig?.editConstraints?.parentWhitelist;
  if (
    Array.isArray(parentWhitelist) &&
    parentWhitelist.length > 0 &&
    (slotName ||
      !targetParent?.type ||
      !parentWhitelist.includes(targetParent.type))
  ) {
    const allowedParents = parentWhitelist
      .map((type) => `「${getComponentDisplayLabel(type)}」`)
      .join('、');
    return {
      allowed: false,
      reason: `仅支持放入${allowedParents}内`,
    };
  }

  return { allowed: true };
}

/**
 * 结合碰撞方位（IN / 同级前后）与目标节点 ID，解析实际落点的父容器并校验嵌套规则
 */
export function resolveDropNestingValidation(
  pageSchemas: ComponentSchema[],
  targetId: string,
  dragSchema: ComponentSchema | null | undefined,
  position: PositionType,
  slotName?: string,
): { allowed: boolean; reason?: string } {
  if (!dragSchema) return { allowed: true };

  if (position === POSITION.IN) {
    const targetNode = findSchemaById(pageSchemas, targetId);
    return validateParentChildNesting(targetNode, dragSchema, slotName);
  }

  try {
    const info = findSchemaInfoById(pageSchemas, targetId);
    const parent =
      info.parentSchema && info.parentSchema.type ? info.parentSchema : null;
    let siblingSlotName: string | undefined;
    if (parent?.slots) {
      for (const [key, list] of Object.entries(parent.slots)) {
        if (list === info.list) {
          siblingSlotName = key;
          break;
        }
      }
    }
    return validateParentChildNesting(parent, dragSchema, siblingSlotName);
  } catch {
    return { allowed: true };
  }
}

/**
 * 校验目标组件是否合法支持指定具名插槽，防止误将父组件插槽名写进子容器
 */
export function isValidContainerSlot(
  targetSchema: ComponentSchema | null | undefined,
  slotName?: string,
): boolean {
  if (!slotName) return true;
  if (!targetSchema) return false;

  if (targetSchema.slots && slotName in targetSchema.slots) {
    return true;
  }

  const config = pluginManager.component.getConfigByType(targetSchema.type);
  if (config?.config?.slots && slotName in config.config.slots) {
    return true;
  }

  const columns = targetSchema.props?.columns;
  if (Array.isArray(columns)) {
    return columns.some((col: any) => {
      if (!col?.customSlot) return false;
      const colSlot = col.slotName || (col.key ? `cell_${col.key}` : '');
      return colSlot === slotName;
    });
  }

  return false;
}

export function isSchemaInline(schema: ComponentSchema): boolean {
  const display = schema.props?.style?.display;
  if (
    display === 'inline' ||
    display === 'inline-block' ||
    display === 'inline-flex' ||
    display === 'inline-grid'
  ) {
    return true;
  }
  if (display === 'block' || display === 'flex' || display === 'grid') {
    return false;
  }
  const config = pluginManager.component.getComponentConfigByType(schema.type);
  return Boolean(config?.editConstraints?.inline);
}

/**
 * 在容器 .aigen-draggable-range 内查找指定 id 的直接子组件真实 DOM 节点
 */
export function findDirectChildNodeEl(
  containerEl: HTMLElement,
  childId: string,
): HTMLElement | null {
  const direct = containerEl.querySelector(
    `:scope > [data-aigen-id="${childId}"]`,
  ) as HTMLElement | null;
  if (direct) return direct;

  const candidates = Array.from(
    containerEl.querySelectorAll(`[data-aigen-id="${childId}"]`),
  );
  for (const el of candidates) {
    if (el.closest('.aigen-draggable-range') === containerEl) {
      return el as HTMLElement;
    }
  }
  return (candidates[0] as HTMLElement | undefined) ?? null;
}

/**
 * 从拖拽事件 target 向上回溯，查找属于当前容器直接子节点层级的组件 DOM
 */
export function findDirectChildNodeElFromTarget(
  target: HTMLElement,
  currentContainerEl: HTMLElement,
  childIds: Set<string>,
): HTMLElement | null {
  let el = target.closest('[data-aigen-id]') as HTMLElement | null;
  while (el && currentContainerEl.contains(el)) {
    const id = el.dataset.aigenId;
    if (el !== currentContainerEl && id && childIds.has(id)) {
      return el;
    }
    el = el.parentElement?.closest('[data-aigen-id]') as HTMLElement | null;
  }
  return null;
}

/**
 * 获取容器的可测量边界矩形：当 .aigen-draggable-range 使用 display: contents 透传布局时，
 * 回退到真实宿主容器 [data-aigen-id] 或父元素进行几何测量。
 */
export function getContainerMeasureRect(
  containerEl: HTMLElement,
  containerId?: string,
): DOMRect {
  const style =
    typeof getComputedStyle === 'function'
      ? getComputedStyle(containerEl)
      : null;
  if (style?.display === 'contents') {
    const hostEl =
      (containerId
        ? (containerEl.closest(
            `[data-aigen-id="${containerId}"]`,
          ) as HTMLElement | null)
        : null) || containerEl.parentElement;
    if (hostEl) {
      return hostEl.getBoundingClientRect();
    }
  }
  return containerEl.getBoundingClientRect();
}

export interface ResolvedFallbackDropTarget {
  containerEl: HTMLElement;
  containerSchema: ComponentSchema;
  slotName?: string;
}

/**
 * 判断事件目标是否落在某容器 .aigen-draggable-range 内部的更深层组件节点 [data-aigen-id] 上
 */
function isTargetInsideRangeChildNode(
  targetEl: HTMLElement,
  rangeEl: HTMLElement,
  hostId: string,
): boolean {
  if (!rangeEl.contains(targetEl)) return false;
  const closestNode = targetEl.closest('[data-aigen-id]') as HTMLElement | null;
  if (!closestNode || !rangeEl.contains(closestNode)) return false;
  return closestNode.dataset.aigenId !== hostId;
}

/**
 * 在限定作用域 scopeEl 内解析局部兜底放置容器：
 * 1. [data-table-slot] 表格自定义列插槽空白区（排除落在其内部子组件节点上的情况）
 * 2. 具名插槽包装层（如 Card.extra / Modal.footer）空白区（排除落在其内部子组件节点上的情况）
 * 3. 非 excludeHostId 的 is-contents 容器（flex/grid Col/TabPane/CollapseItem/div）
 *    或 preserveDropBox 面板容器（Col/TabPane/CollapseItem）内边距空白区
 */
function resolveLocalFallbackDropTarget(
  targetEl: HTMLElement,
  scopeEl: HTMLElement,
  pageSchemas: ComponentSchema[],
  excludeHostId?: string,
): null | ResolvedFallbackDropTarget {
  if (!scopeEl.contains(targetEl)) {
    return null;
  }

  // 1. 表格自定义列插槽（[data-table-slot]）：非空时内部 .aigen-draggable-range 为 display: contents
  const tableSlotEl = targetEl.closest(
    '[data-table-slot]',
  ) as HTMLElement | null;
  if (tableSlotEl && scopeEl.contains(tableSlotEl)) {
    const slotName =
      tableSlotEl.dataset.tableSlot ||
      tableSlotEl.dataset.tableSlot ||
      undefined;
    const hostEl = tableSlotEl.closest('[data-aigen-id]') as HTMLElement | null;
    const hostId = hostEl?.dataset.aigenId;
    if (slotName && hostId && hostEl && scopeEl.contains(hostEl)) {
      const hostSchema = findSchemaById(pageSchemas, hostId);
      if (hostSchema) {
        const slotRangeEl = tableSlotEl.querySelector(
          `.aigen-draggable-range[data-container-id="${hostId}"][data-slot-name="${slotName}"]`,
        ) as HTMLElement | null;
        if (
          !slotRangeEl ||
          !isTargetInsideRangeChildNode(targetEl, slotRangeEl, hostId)
        ) {
          return {
            containerEl: slotRangeEl || tableSlotEl,
            containerSchema: hostSchema,
            slotName,
          };
        }
      }
    }
  }

  // 2. 沿 targetEl 向上查找作用域内最近的宿主组件 [data-aigen-id]
  let currentHost = targetEl.closest('[data-aigen-id]') as HTMLElement | null;
  while (currentHost && scopeEl.contains(currentHost)) {
    const hostId = currentHost.dataset.aigenId;
    if (hostId) {
      const hostSchema = findSchemaById(pageSchemas, hostId);
      if (hostSchema) {
        // 2a. 若指针落在具名插槽的包装层（如 Card.extra / Modal.footer）空白区，优先命中其直接具名插槽
        if (targetEl !== currentHost) {
          let cursor: HTMLElement | null = targetEl;
          while (cursor && cursor !== currentHost) {
            const directSlotRange = cursor.querySelector(
              `:scope > .aigen-draggable-range[data-container-id="${hostId}"][data-slot-name]`,
            ) as HTMLElement | null;
            if (directSlotRange?.dataset.slotName) {
              if (
                isTargetInsideRangeChildNode(targetEl, directSlotRange, hostId)
              ) {
                return null;
              }
              return {
                containerEl: directSlotRange,
                containerSchema: hostSchema,
                slotName: directSlotRange.dataset.slotName,
              };
            }
            cursor = cursor.parentElement;
          }
        }

        // 2b. 查找属于该宿主的默认子容器（排除具名插槽与被排除的顶层/直接子宿主）
        if (hostId !== excludeHostId) {
          const hostConfig = pluginManager.component.getConfigByType(
            hostSchema.type,
          );
          const isPreserveDropBoxHost = Boolean(
            hostConfig?.editConstraints?.preserveDropBox,
          );
          const defaultRangeEl = currentHost.querySelector(
            isPreserveDropBoxHost
              ? `.aigen-draggable-range[data-container-id="${hostId}"]:not([data-slot-name])`
              : `.aigen-draggable-range.is-contents[data-container-id="${hostId}"]:not([data-slot-name]), .aigen-draggable-range.aigen-panel-range[data-container-id="${hostId}"]:not([data-slot-name])`,
          ) as HTMLElement | null;
          if (defaultRangeEl) {
            if (
              isTargetInsideRangeChildNode(targetEl, defaultRangeEl, hostId)
            ) {
              return null;
            }
            return {
              containerEl: defaultRangeEl,
              containerSchema: hostSchema,
            };
          }
        }
      }
    }
    currentHost =
      (currentHost.parentElement?.closest(
        '[data-aigen-id]',
      ) as HTMLElement | null) ?? null;
  }

  return null;
}

/**
 * 供 nodes.vue 在命中当前容器直接子节点 childItemEl 前调用：
 * 检测指针是否落在 childItemEl 内部的深层兜底落点（如 [data-table-slot]、
 * 非空具名插槽宿主如 Card.extra、或 childImmovable 内的嵌套 is-contents / preserveDropBox 面板空白区）。
 */
export function resolveNestedFallbackDropTarget(
  target: EventTarget | null,
  childItemEl: HTMLElement,
  pageSchemas: ComponentSchema[],
): null | ResolvedFallbackDropTarget {
  const targetEl =
    target && typeof (target as HTMLElement).closest === 'function'
      ? (target as HTMLElement)
      : null;
  if (!targetEl) return null;
  return resolveLocalFallbackDropTarget(
    targetEl,
    childItemEl,
    pageSchemas,
    childItemEl.dataset.aigenId,
  );
}

/**
 * 兜底解析画布 dragover 命中的局部容器：
 * 当指针落在采用 display: contents 透传盒模型的非空具名插槽（如 [data-table-slot] 或卡片/弹窗插槽）、
 * 配置了 flex / grid 的容器或 preserveDropBox 面板空白/内边距处时，优先定位该局部宿主容器与 schema，避免误落到根画布 root。
 */
export function resolveFallbackDropTarget(
  target: EventTarget | null,
  rangeEl: HTMLElement,
  root: ComponentSchema,
  pageSchemas: ComponentSchema[] = [root],
): ResolvedFallbackDropTarget {
  const rootId = root.id || 'root';
  const rootDraggableRange =
    (rangeEl.querySelector(
      `.aigen-draggable-range[data-container-id="${rootId}"]:not([data-slot-name])`,
    ) as HTMLElement | null) ||
    (rangeEl.querySelector('[data-container-id="root"]') as HTMLElement | null);
  const fallback: ResolvedFallbackDropTarget = {
    containerEl: rootDraggableRange || rangeEl,
    containerSchema: root,
  };

  const targetEl =
    target && typeof (target as HTMLElement).closest === 'function'
      ? (target as HTMLElement)
      : null;
  if (!targetEl || !rangeEl.contains(targetEl)) {
    return fallback;
  }

  return (
    resolveLocalFallbackDropTarget(targetEl, rangeEl, pageSchemas, rootId) ??
    fallback
  );
}

/**
 * 容器空白区域 / 根画布边缘兜底碰撞更新：
 * - 非空容器：以最后一个子节点为参照物进行底部/末尾放置判定
 * - 空容器：锁定 POSITION.IN 穿透放置，防止边缘触发兄节点插入
 */
export function updateContainerFallbackDragOver(options: {
  canvasDrag: CanvasDrag;
  clientX: number;
  clientY: number;
  containerEl: HTMLElement | null;
  containerSchema: ComponentSchema;
  pageSchemas: ComponentSchema[];
  slotName?: string;
}) {
  const {
    canvasDrag,
    clientX,
    clientY,
    containerEl,
    containerSchema,
    pageSchemas,
    slotName,
  } = options;
  const containerId = containerSchema.id;
  if (!containerId) return;

  const config = pluginManager.component.getConfigByType(containerSchema.type);
  const children = slotName
    ? containerSchema.slots?.[slotName] || []
    : containerSchema.children || [];

  if (children.length > 0) {
    const lastChild = children[children.length - 1];
    if (lastChild?.id && containerEl) {
      const lastChildId = lastChild.id;
      const lastChildEl = findDirectChildNodeEl(containerEl, lastChildId);
      if (lastChildEl) {
        const lastRect = lastChildEl.getBoundingClientRect();
        const lastConfig = pluginManager.component.getConfigByType(
          lastChild.type,
        );
        const isHorizontalContainer = Boolean(
          slotName ||
            (containerSchema.type === 'flex-box' &&
              containerSchema.props?.flexDirection !== 'column'),
        );
        canvasDrag.updateDragOver(
          lastChild.id,
          {
            bottom: lastRect.bottom,
            height: lastRect.height,
            left: lastRect.left,
            right: lastRect.right,
            top: lastRect.top,
            width: lastRect.width,
          },
          { x: clientX, y: clientY },
          {
            componentName:
              lastConfig?.defaultSchema?.label ||
              lastChild.label ||
              lastChild.type,
            isContainer: false,
            isInline: isHorizontalContainer || isSchemaInline(lastChild),
            schemas: pageSchemas,
            slotName,
            validateNesting: (pos, resolvedSlot) =>
              resolveDropNestingValidation(
                pageSchemas,
                lastChildId,
                canvasDrag.dragState.dragData,
                pos,
                resolvedSlot,
              ),
          },
        );
        return;
      }
    }
  }

  if (!containerEl) return;
  const rect = getContainerMeasureRect(containerEl, containerId);
  canvasDrag.updateDragOver(
    containerId,
    {
      bottom: rect.bottom,
      height: rect.height,
      left: rect.left,
      right: rect.right,
      top: rect.top,
      width: rect.width,
    },
    { x: clientX, y: clientY },
    {
      componentName:
        config?.defaultSchema?.label ||
        containerSchema.label ||
        containerSchema.type,
      isContainer: true,
      isInline: false,
      onlyIn: true,
      schemas: pageSchemas,
      slotName,
      validateNesting: (pos, resolvedSlot) =>
        resolveDropNestingValidation(
          pageSchemas,
          containerId,
          canvasDrag.dragState.dragData,
          pos,
          resolvedSlot,
        ),
    },
  );
}

/**
 * 统一提交画布放置结果（原子化更新 Schema 树并记录撤销历史）
 */
export function commitCanvasDrop(
  canvasDrag: CanvasDrag,
  designer: {
    pageSchema: { schemas: ComponentSchema[] };
    revoke: { push: (type: string, isSave?: boolean) => void };
    setSelectedNode: (schema?: ComponentSchema | null) => void;
  },
) {
  const { dragData, dragType, lineState } = canvasDrag.endDrag();
  if (
    !dragData ||
    !lineState.id ||
    !lineState.position ||
    lineState.forbidden
  ) {
    return;
  }

  const requestedSlot = lineState.slotName || undefined;
  const targetSchema = findSchemaById(
    designer.pageSchema.schemas,
    lineState.id,
  );
  const targetConfig = targetSchema
    ? pluginManager.component.getConfigByType(targetSchema.type)
    : undefined;
  const targetAcceptsChildren = Boolean(
    targetSchema &&
      (targetSchema.children !== undefined ||
        targetConfig?.defaultSchema?.children !== undefined ||
        (targetConfig as any)?.isContainer),
  );
  // 二次防线：若目标组件本身不拥有 requestedSlot（如 div 等常规容器），且允许接收 children，则清洗后落入 children；
  // 否则交由 validateSlot 拦截，防止误写幽灵 slots
  const resolvedSlot =
    requestedSlot &&
    targetSchema &&
    !isValidContainerSlot(targetSchema, requestedSlot) &&
    targetAcceptsChildren
      ? undefined
      : requestedSlot;

  const insertOptions = {
    validateChild: (
      targetParent: ComponentSchema | null,
      child: ComponentSchema,
      slot?: string,
    ) => validateParentChildNesting(targetParent, child, slot).allowed,
    validateSlot: (target: ComponentSchema, slot: string) =>
      isValidContainerSlot(target, slot),
  };

  if (dragType === 'new') {
    const newSchema = generateNewSchema(dragData, designer.pageSchema.schemas);
    const success = insertSchema(
      designer.pageSchema.schemas,
      lineState.id,
      newSchema,
      lineState.position,
      resolvedSlot,
      insertOptions,
    );
    if (success) {
      designer.setSelectedNode(newSchema);
      designer.revoke.push('插入组件', true);
    }
  } else if (dragType === 'move' && dragData.id) {
    const success = moveSchema(
      designer.pageSchema.schemas,
      dragData.id,
      lineState.id,
      lineState.position,
      resolvedSlot,
      insertOptions,
    );
    if (success) {
      designer.setSelectedNode(dragData);
      designer.revoke.push('移动组件', true);
    }
  }
}

let sharedDragOverRafId: null | number = null;
let sharedPendingDragOverTask: (() => void) | null = null;
let lastSharedDragTarget: EventTarget | null = null;
let lastSharedClientX = Number.NaN;
let lastSharedClientY = Number.NaN;

/**
 * 判断 dragover 指针相对上次位置是否未实质移动（同目标且位移 <= 2px）
 */
export function shouldSkipDragOverEvent(event: DragEvent): boolean {
  const target = event.target;
  if (
    target === lastSharedDragTarget &&
    Math.abs(event.clientX - lastSharedClientX) <= 2 &&
    Math.abs(event.clientY - lastSharedClientY) <= 2
  ) {
    return true;
  }
  lastSharedDragTarget = target;
  lastSharedClientX = event.clientX;
  lastSharedClientY = event.clientY;
  return false;
}

/**
 * 全画布统一的 rAF dragover 调度器：后触发的容器自动覆盖先前未执行帧，消除嵌套容器间 rAF 竞争
 */
export function scheduleCanvasDragOver(task: () => void): void {
  sharedPendingDragOverTask = task;
  if (sharedDragOverRafId !== null) return;
  if (typeof requestAnimationFrame === 'function') {
    sharedDragOverRafId = requestAnimationFrame(() => {
      sharedDragOverRafId = null;
      const run = sharedPendingDragOverTask;
      sharedPendingDragOverTask = null;
      run?.();
    });
  } else {
    sharedPendingDragOverTask = null;
    task();
  }
}

/**
 * 在 drop 时立即同步冲刷挂起的 dragover 计算，避免丢帧导致落点偏差
 */
export function flushCanvasDragOver(): void {
  if (
    sharedDragOverRafId !== null &&
    typeof cancelAnimationFrame === 'function'
  ) {
    cancelAnimationFrame(sharedDragOverRafId);
  }
  sharedDragOverRafId = null;
  const run = sharedPendingDragOverTask;
  sharedPendingDragOverTask = null;
  lastSharedDragTarget = null;
  lastSharedClientX = Number.NaN;
  lastSharedClientY = Number.NaN;
  run?.();
}

/**
 * 取消全画布挂起的 dragover 任务并重置指针去重状态
 */
export function cancelCanvasDragOver(): void {
  if (
    sharedDragOverRafId !== null &&
    typeof cancelAnimationFrame === 'function'
  ) {
    cancelAnimationFrame(sharedDragOverRafId);
  }
  sharedDragOverRafId = null;
  sharedPendingDragOverTask = null;
  lastSharedDragTarget = null;
  lastSharedClientX = Number.NaN;
  lastSharedClientY = Number.NaN;
}
