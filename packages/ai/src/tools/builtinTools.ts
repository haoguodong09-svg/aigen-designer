import type {
  ComponentSchema,
  HarnessPlanStep,
  PageContextOverview,
  PageSchema,
  ReactiveRule,
  UserDecisionOption,
  UserDecisionRequest,
  UserQuestionItem,
} from '@aigen-designer/types';
import type { PositionType } from '@aigen-designer/utils';

import type { AiToolDefinition } from './toolRegistry';

import {
  countAllVariableRefs,
  deepClone,
  findSchemaById,
  findSchemaInfoById,
  getUUID,
  insertSchema,
  moveSchema,
  removeSchemaById,
  setValueByPath,
  validateAccessorCode,
} from '@aigen-designer/utils';

import { normalizeAiNodeList } from '../patch/schemaPatchEngine';

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const IDENTIFIER_REGEX = /^[a-z_$][\w$]*$/i;
const RESERVED_KEYWORDS = new Set([
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'import',
  'in',
  'instanceof',
  'let',
  'new',
  'null',
  'return',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'yield',
]);

export interface DesignerHostBridge {
  applyVarsSchema?: (vars?: Record<string, unknown>) => void;
  evaluateAllRules?: () => void;
  getComponentConfig: (
    type: string,
  ) => import('@aigen-designer/types').ComponentConfigModel | undefined;
  pageSchema: PageSchema;
  preview?: () => void;
  pushHistory: (label: string, immediate?: boolean) => void;
  redo?: () => boolean;
  setActiveActivitybar?: (id: string) => void;
  setActiveRightSidebar?: (id: string) => void;
  setPageMethods?: (methods: PageSchema['methods'], isRun?: boolean) => void;
  setSelectedNode: (schema?: ComponentSchema) => void;
  state: { selectedNode: ComponentSchema | null };
  undo?: () => boolean;
}

export function countSubtreeNodes(node?: ComponentSchema): number {
  if (!node) return 0;
  let total = 1;
  if (Array.isArray(node.children)) {
    for (const child of node.children) total += countSubtreeNodes(child);
  }
  if (node.slots) {
    for (const list of Object.values(node.slots)) {
      if (Array.isArray(list)) {
        for (const child of list) total += countSubtreeNodes(child);
      }
    }
  }
  return total;
}

export function computePageOverview(
  bridge: DesignerHostBridge,
): PageContextOverview {
  const schema = bridge.pageSchema;
  const nodeCount = (schema.schemas ?? []).reduce(
    (sum, node) => sum + countSubtreeNodes(node),
    0,
  );
  const selected = bridge.state.selectedNode;
  return {
    canvasMode: schema.canvas?.mode ?? 'desktop',
    cssLength: (schema.css ?? '').length,
    methodNames: Object.keys(schema.methods ?? {}),
    nodeCount,
    reactiveRuleCount: (schema.reactiveRules ?? []).length,
    rootId: schema.schemas?.[0]?.id,
    selectedNode: selected
      ? {
          field: selected.field,
          id: selected.id,
          label: selected.label,
          type: selected.type,
        }
      : null,
    varNames: Object.keys(schema.vars ?? {}),
  };
}

function coerceVarInitialValue(raw: unknown): unknown {
  if (typeof raw !== 'string') return deepClone(raw);
  const trimmed = raw.trim();
  if (trimmed === 'null') return null;
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      return raw;
    }
  }
  return raw;
}

function validateSubtreeTypes(
  node: ComponentSchema,
  path = 'node',
): null | string {
  if (!node || typeof node !== 'object') {
    return `${path} 必须是对象`;
  }
  if (!node.type || typeof node.type !== 'string' || !node.type.trim()) {
    const extraHint =
      'node' in (node as unknown as Record<string, unknown>)
        ? '（请勿在 children 内再包裹一层 node 对象）'
        : '';
    return `${path} 缺少合法的 type 字段${extraHint}`;
  }
  if (Array.isArray(node.children)) {
    for (const [i, child] of node.children.entries()) {
      const err = validateSubtreeTypes(child, `${path}.children[${i}]`);
      if (err) return err;
    }
  }
  if (node.slots && typeof node.slots === 'object') {
    for (const [slotName, list] of Object.entries(node.slots)) {
      if (!Array.isArray(list)) continue;
      for (const [i, child] of list.entries()) {
        const err = validateSubtreeTypes(
          child,
          `${path}.slots.${slotName}[${i}]`,
        );
        if (err) return err;
      }
    }
  }
  return null;
}

function assignIdsRecursively(node: ComponentSchema): void {
  if (!node.id) {
    node.id = `${node.type}_${getUUID(6)}`;
  }
  if (node.input && !node.field) {
    node.field = node.id;
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) assignIdsRecursively(child);
  }
  if (node.slots) {
    for (const list of Object.values(node.slots)) {
      if (Array.isArray(list)) {
        for (const child of list) assignIdsRecursively(child);
      }
    }
  }
}

function safeValidateChild(
  bridge: DesignerHostBridge,
  parent: ComponentSchema | null,
  child: ComponentSchema,
): boolean {
  if (!parent) return true;
  const parentCfg = bridge.getComponentConfig(parent.type);
  const childCfg = bridge.getComponentConfig(child.type);
  const childWhitelist = parentCfg?.editConstraints?.childWhitelist;
  if (childWhitelist?.length && !childWhitelist.includes(child.type)) {
    return false;
  }
  const parentWhitelist = childCfg?.editConstraints?.parentWhitelist;
  if (parentWhitelist?.length && !parentWhitelist.includes(parent.type)) {
    return false;
  }
  return true;
}

function hasDangerousSegment(path: string): boolean {
  return path
    .split(/[./[\]]/)
    .filter(Boolean)
    .some((seg) => DANGEROUS_KEYS.has(seg));
}

function validateJsFunctionCode(code: string): null | string {
  const trimmed = code.trim();
  if (!trimmed) return '方法代码不能为空';
  return validateAccessorCode(trimmed);
}

/**
 * 构建 20 个贴合 aigen-designer 单页设计器模型的内置工具
 */
export function createBuiltinTools(
  bridge: DesignerHostBridge,
): AiToolDefinition[] {
  return [
    // ── 1. 规划域 ──
    {
      description: '更新当前任务的结构化执行计划（用于多步任务进度跟踪）',
      domain: 'plan',
      execute(args, ctx) {
        const rawSteps = Array.isArray(args.steps) ? args.steps : [];
        const steps: HarnessPlanStep[] = rawSteps.map((s: any, idx) => ({
          id: String(s?.id ?? `step_${idx + 1}`),
          note: typeof s?.note === 'string' ? s.note : undefined,
          status:
            s?.status === 'in_progress' ||
            s?.status === 'completed' ||
            s?.status === 'blocked'
              ? s.status
              : 'pending',
          title: String(s?.title ?? `步骤 ${idx + 1}`),
        }));
        ctx.onUpdatePlan(steps);
        return { data: { count: steps.length, steps }, ok: true };
      },
      name: 'update_plan',
      parameters: {
        properties: {
          steps: {
            description: '完整任务步骤列表',
            type: 'array',
            items: {
              properties: {
                id: { type: 'string' },
                note: { type: 'string' },
                status: {
                  enum: ['pending', 'in_progress', 'completed', 'blocked'],
                  type: 'string',
                },
                title: { type: 'string' },
              },
              required: ['title', 'status'],
              type: 'object',
            },
          },
        },
        required: ['steps'],
        type: 'object',
      },
      riskLevel: 'read',
    },

    // ── 2. 页面概览域 ──
    {
      description:
        '获取当前页面概览（节点数、选中节点、vars/methods/reactiveRules 摘要）',
      domain: 'overview',
      execute() {
        return { data: computePageOverview(bridge), ok: true };
      },
      name: 'get_page_overview',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'read',
    },

    // ── 3. 画布节点域 ──
    {
      description: '读取指定节点 ID（或根节点）的 Schema 结构',
      domain: 'canvas',
      execute(args) {
        const targetId =
          typeof args.id === 'string' && args.id.trim()
            ? args.id.trim()
            : bridge.pageSchema.schemas?.[0]?.id;
        if (!targetId) return { error: '页面无根节点', ok: false };
        const node = findSchemaById(bridge.pageSchema.schemas, targetId);
        if (!node) return { error: `未找到节点: ${targetId}`, ok: false };
        return { data: deepClone(node), ok: true };
      },
      name: 'get_node_schema',
      parameters: {
        properties: {
          id: { description: '节点 ID，省略则返回根节点', type: 'string' },
        },
        type: 'object',
      },
      riskLevel: 'read',
    },
    {
      description: '获取当前画布选中的节点详情',
      domain: 'canvas',
      execute() {
        const selected = bridge.state.selectedNode;
        return {
          data: selected ? deepClone(selected) : null,
          ok: true,
        };
      },
      name: 'get_selected_node',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'read',
    },
    {
      description: '选中画布中的指定节点',
      domain: 'canvas',
      execute(args) {
        const id = String(args.id ?? '').trim();
        const node = findSchemaById(bridge.pageSchema.schemas, id);
        if (!node) return { error: `未找到节点: ${id}`, ok: false };
        bridge.setSelectedNode(node);
        return {
          data: { id: node.id, label: node.label, type: node.type },
          ok: true,
        };
      },
      name: 'select_node',
      parameters: {
        properties: { id: { type: 'string' } },
        required: ['id'],
        type: 'object',
      },
      riskLevel: 'read',
    },
    {
      description:
        '向指定目标节点内部或同级位置插入新组件节点（自动补全 id/field 并校验父子白名单）',
      domain: 'canvas',
      execute(args) {
        const targetId =
          typeof args.targetId === 'string' && args.targetId.trim()
            ? args.targetId.trim()
            : (bridge.pageSchema.schemas?.[0]?.id ?? 'root');
        const position = (
          args.position === 'top' ||
          args.position === 'bottom' ||
          args.position === 'left' ||
          args.position === 'right'
            ? args.position
            : 'in'
        ) as PositionType;
        const slotName =
          typeof args.slotName === 'string' && args.slotName.trim()
            ? args.slotName.trim()
            : undefined;

        let newNode: ComponentSchema;
        if (args.node && typeof args.node === 'object') {
          const normalizedList = normalizeAiNodeList([
            deepClone(args.node as ComponentSchema),
          ]);
          if (normalizedList.length === 0) {
            return {
              error:
                '不能插入空的 form-item 内部节点，请直接插入 input/select/button 等组件',
              ok: false,
            };
          }
          newNode = normalizedList[0];
        } else {
          const type = String(args.type ?? '').trim();
          const cfg = bridge.getComponentConfig(type);
          if (!cfg?.defaultSchema) {
            return {
              error: `未知组件类型: ${type}，请先调用 get_component_list`,
              ok: false,
            };
          }
          newNode = deepClone(cfg.defaultSchema);
          if (typeof args.label === 'string') newNode.label = args.label;
          if (typeof args.field === 'string') newNode.field = args.field;
          if (args.props && typeof args.props === 'object') {
            newNode.props = {
              ...newNode.props,
              ...(args.props as Record<string, unknown>),
            };
          }
        }
        const subtreeError = validateSubtreeTypes(newNode);
        if (subtreeError) {
          return { error: subtreeError, ok: false };
        }
        assignIdsRecursively(newNode);

        const ok = insertSchema(
          bridge.pageSchema.schemas,
          targetId,
          newNode,
          position,
          slotName,
          {
            validateChild: (parent, child) =>
              safeValidateChild(bridge, parent, child),
          },
        );
        if (!ok) {
          return {
            error: `插入失败：目标节点 ${targetId} 不存在、插槽非法或违反组件父子约束`,
            ok: false,
          };
        }
        bridge.setSelectedNode(newNode);
        bridge.pushHistory('AI 添加组件', true);
        return {
          data: {
            field: newNode.field,
            id: newNode.id,
            label: newNode.label,
            type: newNode.type,
          },
          mutated: true,
          ok: true,
        };
      },
      name: 'add_node',
      parameters: {
        properties: {
          field: { description: '表单字段名（可选）', type: 'string' },
          label: { description: '节点标题/文本（可选）', type: 'string' },
          node: {
            description: '完整的 ComponentSchema（可选，优先级高于 type）',
            type: 'object',
          },
          position: {
            description:
              'in=插入目标容器内部末尾（向表单/容器内追加子组件必须用 in）；top/bottom/left/right=插入到目标节点同级前后（会成为兄弟节点，而非容器子节点）',
            enum: ['in', 'top', 'bottom', 'left', 'right'],
            type: 'string',
          },
          props: { description: '覆盖的组件属性', type: 'object' },
          slotName: { description: '具名插槽（可选）', type: 'string' },
          targetId: { description: '目标节点 ID，默认为 root', type: 'string' },
          type: {
            description: '组件类型（如 input、button、form）',
            type: 'string',
          },
        },
        type: 'object',
      },
      riskLevel: 'write',
      summarizeImpact(args) {
        const nodeType =
          (args.node as ComponentSchema | undefined)?.type ??
          String(args.type ?? '组件');
        return {
          details: [
            `目标节点: ${String(args.targetId ?? 'root')}`,
            `插入方位: ${String(args.position ?? 'in')}`,
          ],
          headline: `新增组件 ${nodeType}`,
          riskLevel: 'write',
        };
      },
    },
    {
      description:
        '向同一目标节点批量插入多个组件节点（一次调用完成多字段搭建，仅产生一条撤销记录并返回逐项结果）',
      domain: 'canvas',
      execute(args) {
        const targetId =
          typeof args.targetId === 'string' && args.targetId.trim()
            ? args.targetId.trim()
            : (bridge.pageSchema.schemas?.[0]?.id ?? 'root');
        const position = (
          args.position === 'top' ||
          args.position === 'bottom' ||
          args.position === 'left' ||
          args.position === 'right'
            ? args.position
            : 'in'
        ) as PositionType;
        const slotName =
          typeof args.slotName === 'string' && args.slotName.trim()
            ? args.slotName.trim()
            : undefined;
        const rawItems = Array.isArray(args.items) ? args.items : [];
        if (rawItems.length === 0) {
          return { error: 'items 不能为空数组', ok: false };
        }

        const results: Array<{
          error?: string;
          field?: string;
          id?: string;
          index: number;
          ok: boolean;
          type?: string;
        }> = [];
        let addedCount = 0;
        let lastAdded: ComponentSchema | undefined;
        let cursorTargetId = targetId;

        for (const [index, raw] of rawItems.entries()) {
          const item = (raw ?? {}) as Record<string, unknown>;
          let newNode: ComponentSchema;

          if (item.node && typeof item.node === 'object') {
            const normalizedList = normalizeAiNodeList([
              deepClone(item.node as ComponentSchema),
            ]);
            if (normalizedList.length === 0) {
              results.push({
                error: '不能插入空的 form-item 节点，请直接插入输入控件',
                index,
                ok: false,
              });
              continue;
            }
            newNode = normalizedList[0];
          } else {
            const type = String(item.type ?? '').trim();
            const cfg = bridge.getComponentConfig(type);
            if (!cfg?.defaultSchema) {
              results.push({
                error: `未知组件类型: ${type}`,
                index,
                ok: false,
                type,
              });
              continue;
            }
            newNode = deepClone(cfg.defaultSchema);
            if (typeof item.id === 'string' && item.id.trim()) {
              newNode.id = item.id.trim();
            }
            if (typeof item.label === 'string') newNode.label = item.label;
            if (typeof item.field === 'string') newNode.field = item.field;
            if (Array.isArray(item.rules)) {
              newNode.rules = deepClone(item.rules) as ComponentSchema['rules'];
            }
            if (item.props && typeof item.props === 'object') {
              newNode.props = {
                ...newNode.props,
                ...(item.props as Record<string, unknown>),
              };
            }
            if (item.on && typeof item.on === 'object') {
              newNode.on = deepClone(item.on) as ComponentSchema['on'];
            }
            if (Array.isArray(item.children)) {
              const warnings: string[] = [];
              newNode.children = normalizeAiNodeList(
                deepClone(item.children) as ComponentSchema[],
                warnings,
              );
            }
          }

          const subtreeError = validateSubtreeTypes(newNode);
          if (subtreeError) {
            results.push({ error: subtreeError, index, ok: false });
            continue;
          }
          assignIdsRecursively(newNode);

          const ok = insertSchema(
            bridge.pageSchema.schemas,
            cursorTargetId,
            newNode,
            position,
            slotName,
            {
              validateChild: (parent, child) =>
                safeValidateChild(bridge, parent, child),
            },
          );
          if (!ok) {
            results.push({
              error: `插入失败：目标节点 ${cursorTargetId} 不存在或违反父子约束`,
              index,
              ok: false,
              type: newNode.type,
            });
            continue;
          }
          // 同级向后插入（bottom/right）时推进游标，保持 items 原始顺序不被反转
          if ((position === 'bottom' || position === 'right') && newNode.id) {
            cursorTargetId = newNode.id;
          }
          addedCount += 1;
          lastAdded = newNode;
          results.push({
            field: newNode.field,
            id: newNode.id,
            index,
            ok: true,
            type: newNode.type,
          });
        }

        if (addedCount > 0) {
          if (lastAdded) bridge.setSelectedNode(lastAdded);
          bridge.pushHistory(`AI 批量添加 ${addedCount} 个组件`, true);
        }

        const failedCount = rawItems.length - addedCount;
        return {
          data: {
            addedCount,
            failedCount,
            position,
            results,
            targetId,
          },
          ...(addedCount === 0 ? { error: '批量插入全部失败' } : {}),
          mutated: addedCount > 0,
          ok: addedCount > 0,
        };
      },
      name: 'batch_add_nodes',
      parameters: {
        properties: {
          position: {
            description:
              'in=插入目标容器内部末尾（向表单/容器内追加子组件必须用 in）；top/bottom/left/right=插入到目标节点同级前后（会成为兄弟节点，而非容器子节点）',
            enum: ['in', 'top', 'bottom', 'left', 'right'],
            type: 'string',
          },
          slotName: { type: 'string' },
          targetId: { description: '目标节点 ID，默认为 root', type: 'string' },
          items: {
            description:
              '待插入的节点数组，每项可传 id/type/label/field/props/rules/on/children 或完整 node 对象',
            type: 'array',
            items: {
              properties: {
                field: { type: 'string' },
                id: { type: 'string' },
                label: { type: 'string' },
                node: { type: 'object' },
                on: { type: 'object' },
                props: { type: 'object' },
                rules: { type: 'array' },
                type: { type: 'string' },
                children: { type: 'array' },
              },
              type: 'object',
            },
          },
        },
        required: ['items'],
        type: 'object',
      },
      riskLevel: 'write',
      summarizeImpact(args) {
        const items = Array.isArray(args.items) ? args.items : [];
        const types = items
          .map((item) => {
            const obj = item as Record<string, unknown>;
            return String(
              (obj?.node as ComponentSchema | undefined)?.type ??
                obj?.type ??
                '?',
            );
          })
          .slice(0, 8);
        return {
          details: [
            `目标节点: ${String(args.targetId ?? 'root')}`,
            `待插入数量: ${items.length}`,
            `组件列表: ${types.join(', ')}${items.length > 8 ? '…' : ''}`,
          ],
          headline: `批量新增 ${items.length} 个组件`,
          riskLevel: 'write',
        };
      },
    },
    {
      description:
        '更新指定节点的属性（支持 patch 对象按点路径合并，如 props.placeholder、label、rules）',
      domain: 'canvas',
      execute(args) {
        const id = String(args.id ?? '').trim();
        const updates = args.updates as Record<string, unknown>;
        const node = findSchemaById(bridge.pageSchema.schemas, id);
        if (!node) return { error: `未找到节点: ${id}`, ok: false };

        for (const [path, value] of Object.entries(updates)) {
          if (hasDangerousSegment(path)) {
            return { error: `禁止修改危险属性路径: ${path}`, ok: false };
          }
          if (path === 'id' || path === 'type') {
            return { error: `禁止通过此工具修改 ${path}`, ok: false };
          }
          setValueByPath(node, path, deepClone(value));
        }
        bridge.pushHistory('AI 修改组件属性', true);
        return {
          data: { id: node.id, updatedKeys: Object.keys(updates) },
          mutated: true,
          ok: true,
        };
      },
      name: 'update_node_props',
      parameters: {
        properties: {
          id: { description: '节点 ID', type: 'string' },
          updates: {
            description:
              '键值对映射，键支持点路径如 "props.placeholder"、"label"',
            type: 'object',
          },
        },
        required: ['id', 'updates'],
        type: 'object',
      },
      riskLevel: 'write',
    },
    {
      description:
        '将已有节点移动到目标节点内部或同级位置（含防环与父子约束校验）',
      domain: 'canvas',
      execute(args) {
        const sourceId = String(args.sourceId ?? '').trim();
        const targetId = String(args.targetId ?? '').trim();
        const position = (
          args.position === 'top' ||
          args.position === 'bottom' ||
          args.position === 'left' ||
          args.position === 'right'
            ? args.position
            : 'in'
        ) as PositionType;
        const ok = moveSchema(
          bridge.pageSchema.schemas,
          sourceId,
          targetId,
          position,
          typeof args.slotName === 'string' ? args.slotName : undefined,
          {
            validateChild: (parent, child) =>
              safeValidateChild(bridge, parent, child),
          },
        );
        if (!ok) {
          return {
            error: `移动失败：可能存在环引用、根节点不可移动或违反约束`,
            ok: false,
          };
        }
        bridge.pushHistory('AI 移动组件', true);
        return {
          data: { position, sourceId, targetId },
          mutated: true,
          ok: true,
        };
      },
      name: 'move_node',
      parameters: {
        properties: {
          position: {
            description:
              'in=移入目标容器内部末尾（放入表单/容器内必须用 in）；top/bottom/left/right=移至目标节点同级前后（会成为兄弟节点）',
            enum: ['in', 'top', 'bottom', 'left', 'right'],
            type: 'string',
          },
          slotName: { type: 'string' },
          sourceId: { type: 'string' },
          targetId: { type: 'string' },
        },
        required: ['sourceId', 'targetId'],
        type: 'object',
      },
      riskLevel: 'write',
    },
    {
      description:
        '删除指定节点及其子树（危险操作，禁止删除根节点 root，执行前需用户确认）',
      domain: 'canvas',
      execute(args) {
        const id = String(args.id ?? '').trim();
        if (!id || id === 'root' || id === bridge.pageSchema.schemas?.[0]?.id) {
          return { error: '禁止删除页面根节点', ok: false };
        }
        const removed = removeSchemaById(bridge.pageSchema.schemas, id);
        if (!removed) return { error: `未找到节点: ${id}`, ok: false };
        if (bridge.state.selectedNode?.id === id) {
          bridge.setSelectedNode(bridge.pageSchema.schemas[0]);
        }
        bridge.pushHistory('AI 删除组件', true);
        return {
          data: { removedCount: countSubtreeNodes(removed), removedId: id },
          mutated: true,
          ok: true,
        };
      },
      name: 'delete_node',
      parameters: {
        properties: { id: { description: '要删除的节点 ID', type: 'string' } },
        required: ['id'],
        type: 'object',
      },
      riskLevel: 'destructive',
      summarizeImpact(args) {
        const id = String(args.id ?? '');
        const info = (() => {
          try {
            return findSchemaInfoById(bridge.pageSchema.schemas, id);
          } catch {
            return null;
          }
        })();
        const count = countSubtreeNodes(info?.schema);
        return {
          details: [
            `节点 ID: ${id}`,
            info?.schema
              ? `组件类型: ${info.schema.type} (${info.schema.label ?? '无标题'})`
              : '节点当前未找到',
            `受影响节点总数（含子孙）: ${count}`,
          ],
          headline: `删除组件节点 ${id}（共 ${count} 个节点）`,
          riskLevel: 'destructive',
        };
      },
    },

    // ── 4. 物料知识域 ──
    {
      description:
        '查询当前设计器已注册的组件摘要列表（低 token，支持按领域或关键词筛选）',
      domain: 'knowledge',
      execute(args, ctx) {
        const items = ctx.knowledgeBase.getManifestSummary({
          domain: typeof args.domain === 'string' ? args.domain : undefined,
          keyword: typeof args.keyword === 'string' ? args.keyword : undefined,
          limit: typeof args.limit === 'number' ? args.limit : 50,
        });
        return { data: { count: items.length, items }, ok: true };
      },
      name: 'get_component_list',
      parameters: {
        properties: {
          domain: { type: 'string' },
          keyword: { type: 'string' },
          limit: { type: 'number' },
        },
        type: 'object',
      },
      riskLevel: 'read',
    },
    {
      description: '按组件类型查询完整属性、事件、动作、插槽与默认 Schema',
      domain: 'knowledge',
      execute(args, ctx) {
        const type = String(args.type ?? '').trim();
        const detail = ctx.knowledgeBase.getComponentDetail(type);
        if (!detail) return { error: `未找到组件配置: ${type}`, ok: false };
        return { data: detail, ok: true };
      },
      name: 'get_component_detail',
      parameters: {
        properties: { type: { type: 'string' } },
        required: ['type'],
        type: 'object',
      },
      riskLevel: 'read',
    },

    // ── 5. 状态变量域 ──
    {
      description: '读取页面全部状态变量（pageSchema.vars）',
      domain: 'vars',
      execute() {
        return { data: deepClone(bridge.pageSchema.vars ?? {}), ok: true };
      },
      name: 'get_vars',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'read',
    },
    {
      description: '新增或更新页面状态变量（校验 JS 标识符与保留关键字）',
      domain: 'vars',
      execute(args) {
        const name = String(args.name ?? '').trim();
        if (!IDENTIFIER_REGEX.test(name) || RESERVED_KEYWORDS.has(name)) {
          return {
            error: `非法变量名 "${name}"：需为有效 JS 标识符且非保留字`,
            ok: false,
          };
        }
        bridge.pageSchema.vars ??= {};
        const coercedValue = coerceVarInitialValue(args.value);
        bridge.pageSchema.vars[name] = deepClone(coercedValue);
        bridge.applyVarsSchema?.(bridge.pageSchema.vars);
        bridge.pushHistory('AI 修改变量', true);
        return {
          data: { name, value: coercedValue },
          mutated: true,
          ok: true,
        };
      },
      name: 'upsert_var',
      parameters: {
        properties: {
          name: { description: '变量名', type: 'string' },
          value: {
            description: 'JSON 初值或 JSExpression/StateAccessor 对象',
          },
        },
        required: ['name'],
        type: 'object',
      },
      riskLevel: 'write',
    },
    {
      description: '删除页面状态变量（危险操作，确认卡片会展示引用处数）',
      domain: 'vars',
      execute(args) {
        const name = String(args.name ?? '').trim();
        if (!bridge.pageSchema.vars || !(name in bridge.pageSchema.vars)) {
          return { error: `变量不存在: ${name}`, ok: false };
        }
        const refs = countAllVariableRefs(bridge.pageSchema)[name] ?? 0;
        delete bridge.pageSchema.vars[name];
        bridge.applyVarsSchema?.(bridge.pageSchema.vars);
        bridge.pushHistory('AI 删除变量', true);
        return {
          data: { deletedName: name, impactedRefs: refs },
          mutated: true,
          ok: true,
        };
      },
      name: 'delete_var',
      parameters: {
        properties: { name: { type: 'string' } },
        required: ['name'],
        type: 'object',
      },
      riskLevel: 'destructive',
      summarizeImpact(args) {
        const name = String(args.name ?? '');
        const refs = countAllVariableRefs(bridge.pageSchema)[name] ?? 0;
        return {
          details: [
            `变量路径: vars.${name}`,
            `当前被引用处数: ${refs} 处`,
            refs > 0
              ? '警告：删除后可能导致相关绑定或表达式失效！'
              : '当前无绑定引用。',
          ],
          headline: `删除状态变量 vars.${name}（${refs} 处引用）`,
          riskLevel: 'destructive',
        };
      },
    },

    // ── 6. 页面 JS 方法域 ──
    {
      description: '读取页面 JS 方法表（pageSchema.methods）',
      domain: 'methods',
      execute() {
        return { data: deepClone(bridge.pageSchema.methods ?? {}), ok: true };
      },
      name: 'get_methods',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'read',
    },
    {
      description:
        '新增或修改页面 JS 方法（强约束为 { type: "JSFunction", value: string }）。方法内 this 仅提供 find(id)/find(value, field)、state、pluginManager、publicMethods（严禁使用 this.$form / this.$message / this.$refs）；绑定事件请写入节点 node.on: { eventName: [{ type: "custom", methodName }] }',
      domain: 'methods',
      execute(args) {
        const name = String(args.name ?? '').trim();
        const code = String(args.code ?? '');
        if (!IDENTIFIER_REGEX.test(name) || RESERVED_KEYWORDS.has(name)) {
          return { error: `非法方法名 "${name}"`, ok: false };
        }
        const syntaxErr = validateJsFunctionCode(code);
        if (syntaxErr) {
          return { error: `方法语法错误: ${syntaxErr}`, ok: false };
        }
        bridge.pageSchema.methods ??= {};
        bridge.pageSchema.methods[name] = {
          type: 'JSFunction',
          value: code.trim(),
        };
        bridge.setPageMethods?.(bridge.pageSchema.methods, false);
        bridge.pushHistory('AI 修改页面 JS', true);
        return { data: { name }, mutated: true, ok: true };
      },
      name: 'upsert_method',
      parameters: {
        properties: {
          code: {
            description: 'JS 函数定义代码，如 function onSubmit() { ... }',
            type: 'string',
          },
          name: { description: '方法名', type: 'string' },
        },
        required: ['name', 'code'],
        type: 'object',
      },
      riskLevel: 'write',
    },
    {
      description: '删除页面 JS 方法（危险操作，需用户确认）',
      domain: 'methods',
      execute(args) {
        const name = String(args.name ?? '').trim();
        if (
          !bridge.pageSchema.methods ||
          !(name in bridge.pageSchema.methods)
        ) {
          return { error: `方法不存在: ${name}`, ok: false };
        }
        delete bridge.pageSchema.methods[name];
        bridge.setPageMethods?.(bridge.pageSchema.methods, false);
        bridge.pushHistory('AI 删除页面 JS', true);
        return { data: { deletedName: name }, mutated: true, ok: true };
      },
      name: 'delete_method',
      parameters: {
        properties: { name: { type: 'string' } },
        required: ['name'],
        type: 'object',
      },
      riskLevel: 'destructive',
      summarizeImpact(args) {
        return {
          details: [`方法名: methods.${String(args.name ?? '')}`],
          headline: `删除页面方法 ${String(args.name ?? '')}`,
          riskLevel: 'destructive',
        };
      },
    },

    // ── 7. 联动与页面元数据域 ──
    {
      description: '新增或更新声明式响应式联动规则（pageSchema.reactiveRules）',
      domain: 'linkage',
      execute(args) {
        const rule = args.rule as unknown as Record<string, unknown>;
        if (!rule?.targetField || !rule?.effects) {
          return { error: '联动规则缺少 targetField 或 effects', ok: false };
        }
        const ALLOWED_EFFECT_KEYS = new Set([
          'computedValue',
          'disabled',
          'hidden',
          'options',
          'readonly',
          'required',
        ]);
        const validateEffectsObj = (
          obj: unknown,
          label: string,
        ): null | string => {
          if (Array.isArray(obj) || typeof obj !== 'object' || obj === null) {
            return `${label} 必须是普通对象（如 { hidden: false, required: true }），不能是数组`;
          }
          for (const key of Object.keys(obj as Record<string, unknown>)) {
            if (!ALLOWED_EFFECT_KEYS.has(key)) {
              const hint =
                key === 'visible' ? '（请改用 hidden: !visible）' : '';
              return `${label} 包含不支持的键 "${key}"${hint}，合法键仅限: hidden/disabled/readonly/required/computedValue/options`;
            }
          }
          return null;
        };

        const effectsErr = validateEffectsObj(rule.effects, 'effects');
        if (effectsErr) return { error: effectsErr, ok: false };
        if (rule.elseEffects !== undefined) {
          const elseErr = validateEffectsObj(rule.elseEffects, 'elseEffects');
          if (elseErr) return { error: elseErr, ok: false };
        }
        if (rule.condition !== undefined) {
          const cond = rule.condition as Record<string, unknown>;
          if (
            !cond ||
            typeof cond !== 'object' ||
            Array.isArray(cond) ||
            !Array.isArray(cond.items)
          ) {
            return {
              error:
                'condition 格式非法：必须是 { logic: "AND" | "OR", items: [{ field, operator, value? }] }，不能是扁平 { field, operator, value } 对象',
              ok: false,
            };
          }
        }

        const typedRule = rule as unknown as ReactiveRule;
        const normalized: ReactiveRule = {
          ...deepClone(typedRule),
          enabled: typedRule.enabled ?? true,
          id: typedRule.id || `rule_${getUUID(6)}`,
        };
        bridge.pageSchema.reactiveRules ??= [];
        const idx = bridge.pageSchema.reactiveRules.findIndex(
          (r) => r.id === normalized.id,
        );
        if (idx === -1) {
          bridge.pageSchema.reactiveRules.push(normalized);
        } else {
          bridge.pageSchema.reactiveRules[idx] = normalized;
        }
        bridge.evaluateAllRules?.();
        bridge.pushHistory('AI 配置联动规则', true);
        return {
          data: { id: normalized.id, targetField: normalized.targetField },
          mutated: true,
          ok: true,
        };
      },
      name: 'upsert_reactive_rule',
      parameters: {
        properties: {
          rule: {
            description:
              'ReactiveRule 对象：{ id?, targetField: "字段或节点id", condition?: { logic: "AND" | "OR", items: [{ field, operator: "=="|"!="|">"|">="|"<"|"<="|"contains"|"in"|"empty"|"notEmpty", value? }] }, effects: { hidden?: boolean, disabled?: boolean, readonly?: boolean, required?: boolean, computedValue?: any, options?: array }, elseEffects?: 同 effects }（严禁传数组或 visible）',
            type: 'object',
          },
        },
        required: ['rule'],
        type: 'object',
      },
      riskLevel: 'write',
    },
    {
      description:
        '删除指定的声明式响应式联动规则（pageSchema.reactiveRules，危险操作需确认）',
      domain: 'linkage',
      execute(args) {
        const id = String(args.id ?? '').trim();
        if (!id) return { error: '请提供要删除的联动规则 id', ok: false };
        const rules = bridge.pageSchema.reactiveRules ?? [];
        const idx = rules.findIndex((r) => r.id === id);
        if (idx === -1) {
          return { error: `联动规则不存在: ${id}`, ok: false };
        }
        const [removed] = rules.splice(idx, 1);
        bridge.evaluateAllRules?.();
        bridge.pushHistory('AI 删除联动规则', true);
        return {
          data: { deletedId: removed.id, targetField: removed.targetField },
          mutated: true,
          ok: true,
        };
      },
      name: 'delete_reactive_rule',
      parameters: {
        properties: {
          id: { description: '要删除的联动规则 id', type: 'string' },
        },
        required: ['id'],
        type: 'object',
      },
      riskLevel: 'destructive',
      summarizeImpact(args) {
        const id = String(args.id ?? '');
        const rule = (bridge.pageSchema.reactiveRules ?? []).find(
          (r) => r.id === id,
        );
        return {
          details: [
            `规则 ID: ${id || '未指定'}`,
            ...(rule ? [`目标字段/节点: ${rule.targetField}`] : []),
            '删除后该规则驱动的显隐/必填/禁用/派生赋值将立即解除。',
          ],
          headline: `删除联动规则 ${id}`,
          riskLevel: 'destructive',
        };
      },
    },
    {
      description:
        '更新页面级 CSS 样式或画布设备模式（desktop / tablet / mobile）',
      domain: 'designer',
      execute(args) {
        const changed: string[] = [];
        if (typeof args.css === 'string') {
          bridge.pageSchema.css = args.css;
          changed.push('css');
        }
        if (
          args.canvasMode === 'desktop' ||
          args.canvasMode === 'tablet' ||
          args.canvasMode === 'mobile'
        ) {
          bridge.pageSchema.canvas = {
            ...bridge.pageSchema.canvas,
            mode: args.canvasMode,
          };
          changed.push('canvasMode');
        }
        if (changed.length === 0) {
          return { error: '未提供可更新的 css 或 canvasMode 字段', ok: false };
        }
        bridge.pushHistory('AI 更新页面设置', true);
        return { data: { changed }, mutated: true, ok: true };
      },
      name: 'update_page_meta',
      parameters: {
        properties: {
          canvasMode: { enum: ['desktop', 'tablet', 'mobile'], type: 'string' },
          css: { type: 'string' },
        },
        type: 'object',
      },
      riskLevel: 'write',
    },
    {
      description:
        '执行设计器级指令（切换左侧/右侧面板、撤销、重做、打开预览）',
      domain: 'designer',
      execute(args) {
        const command = String(args.command ?? '');
        if (
          command === 'switch_activitybar' &&
          typeof args.panelId === 'string'
        ) {
          bridge.setActiveActivitybar?.(args.panelId);
          return { data: { command, panelId: args.panelId }, ok: true };
        }
        if (
          command === 'switch_right_sidebar' &&
          typeof args.panelId === 'string'
        ) {
          bridge.setActiveRightSidebar?.(args.panelId);
          return { data: { command, panelId: args.panelId }, ok: true };
        }
        if (command === 'undo') {
          return { data: { command, ok: bridge.undo?.() ?? false }, ok: true };
        }
        if (command === 'redo') {
          return { data: { command, ok: bridge.redo?.() ?? false }, ok: true };
        }
        if (command === 'preview') {
          bridge.preview?.();
          return { data: { command }, ok: true };
        }
        return { error: `不支持的指令: ${command}`, ok: false };
      },
      name: 'designer_command',
      parameters: {
        properties: {
          command: {
            enum: [
              'switch_activitybar',
              'switch_right_sidebar',
              'undo',
              'redo',
              'preview',
            ],
            type: 'string',
          },
          panelId: { description: '切换面板时的目标 ID', type: 'string' },
        },
        required: ['command'],
        type: 'object',
      },
      riskLevel: 'read',
    },

    // ── 8. 人机协作决策域 ──
    {
      description:
        '当遇到互斥实现方案、需用户拍板的取舍（如直接删除替换 vs 隐藏保留）、或关键需求不明确时，弹出可点击选项与手动自定义输入的决策确认面板，收集选择后原回合继续执行',
      domain: 'interaction',
      async execute(args, ctx) {
        if (!ctx.requestUserInput) {
          return {
            error:
              '当前运行环境不支持交互决策面板，请直接说明选项并等待用户回复',
            ok: false,
          };
        }
        const rawQuestions = Array.isArray(args.questions)
          ? args.questions
          : [];
        const questions: UserQuestionItem[] = rawQuestions
          .slice(0, 4)
          .map((item, idx) => {
            const q = (item && typeof item === 'object' ? item : {}) as Record<
              string,
              unknown
            >;
            const rawOptions = Array.isArray(q.options) ? q.options : [];
            const options: UserDecisionOption[] = rawOptions
              .slice(0, 6)
              .map((rawOpt, optIdx) => {
                const o = (
                  rawOpt && typeof rawOpt === 'object' ? rawOpt : {}
                ) as Record<string, unknown>;
                return {
                  description:
                    typeof o.description === 'string' && o.description.trim()
                      ? o.description.trim()
                      : undefined,
                  id:
                    typeof o.id === 'string' && o.id.trim()
                      ? o.id.trim()
                      : `opt_${idx + 1}_${optIdx + 1}`,
                  label: String(o.label ?? `选项 ${optIdx + 1}`).trim(),
                  recommended: Boolean(o.recommended),
                };
              });
            const requestedMode =
              q.selectionMode === 'multi' || q.selectionMode === 'text'
                ? q.selectionMode
                : 'single';
            return {
              allowCustom: q.allowCustom !== false,
              header:
                typeof q.header === 'string' && q.header.trim()
                  ? q.header.trim()
                  : undefined,
              id:
                typeof q.id === 'string' && q.id.trim()
                  ? q.id.trim()
                  : `q_${idx + 1}`,
              options: options.length > 0 ? options : undefined,
              placeholder:
                typeof q.placeholder === 'string' && q.placeholder.trim()
                  ? q.placeholder.trim()
                  : undefined,
              prompt: String(q.prompt ?? '请选择处理方式').trim(),
              selectionMode: options.length === 0 ? 'text' : requestedMode,
            };
          });

        if (questions.length === 0) {
          return {
            error: 'questions 不能为空，至少需要 1 个问题',
            ok: false,
          };
        }

        const request: UserDecisionRequest = {
          id: `ask_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          questions,
          summary:
            typeof args.summary === 'string' && args.summary.trim()
              ? args.summary.trim()
              : undefined,
          toolCallId: '',
        };
        const response = await ctx.requestUserInput(request);
        if (response.action === 'cancel') {
          return {
            data: { action: 'cancel', answers: {} },
            error: '用户已取消本次决策',
            ok: false,
            rejected: true,
          };
        }
        return {
          data: {
            action: response.action,
            answers: response.answers,
            ...(response.customText ? { customText: response.customText } : {}),
            decisionRecord: { request, response },
          },
          ok: true,
        };
      },
      name: 'ask_user',
      parameters: {
        properties: {
          questions: {
            description: '需要用户决策的问题列表（1–4 个）',
            type: 'array',
            items: {
              properties: {
                allowCustom: {
                  description: '是否允许手动输入自定义方案，默认 true',
                  type: 'boolean',
                },
                header: {
                  description: '问题短标题（如 替换策略）',
                  type: 'string',
                },
                id: { description: '问题唯一 ID', type: 'string' },
                options: {
                  description: '可点击选项（2–6 个；text 模式可省略）',
                  type: 'array',
                  items: {
                    properties: {
                      description: {
                        description: '选项简要说明',
                        type: 'string',
                      },
                      id: { description: '选项 ID', type: 'string' },
                      label: { description: '选项文案', type: 'string' },
                      recommended: {
                        description: '是否为推荐默认方案',
                        type: 'boolean',
                      },
                    },
                    required: ['label'],
                    type: 'object',
                  },
                },
                placeholder: {
                  description: '手动输入框占位提示',
                  type: 'string',
                },
                prompt: { description: '完整问题说明', type: 'string' },
                selectionMode: {
                  description: '选择方式：single / multi / text',
                  enum: ['single', 'multi', 'text'],
                  type: 'string',
                },
              },
              required: ['prompt'],
              type: 'object',
            },
          },
          summary: {
            description: '本次需要用户拍板的背景一句话总结（可选）',
            type: 'string',
          },
        },
        required: ['questions'],
        type: 'object',
      },
      riskLevel: 'read',
    },
  ];
}
