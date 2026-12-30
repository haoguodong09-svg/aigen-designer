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

import type { AiToolDefinition, AiToolExecutionContext } from './toolRegistry';

import {
  countAllVariableRefs,
  deepClone,
  findSchemaById,
  findSchemaInfoById,
  getUUID,
  insertSchema,
  isFormulaExpressionModel,
  isJSExpressionBinding,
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

export function getSchemaCounts(schema: PageSchema): {
  totalMethods: number;
  totalNodes: number;
  totalRules: number;
  totalVars: number;
} {
  return {
    totalMethods: Object.keys(schema.methods ?? {}).length,
    totalNodes: (schema.schemas ?? []).reduce(
      (sum, node) => sum + countSubtreeNodes(node),
      0,
    ),
    totalRules: (schema.reactiveRules ?? []).length,
    totalVars: Object.keys(schema.vars ?? {}).length,
  };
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
        ? '（请勿在 children 内再包裹一层 node 对象；正确示例：{ "type": "form", "id": "f1", "children": [{ "type": "input", "field": "name", "label": "姓名", "input": true }] }）'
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

function countDefaultScopeFormsInSchemaList(nodes?: ComponentSchema[]): number {
  if (!Array.isArray(nodes)) return 0;
  let count = 0;
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    if (node.type === 'form') {
      const rawName =
        typeof node.props?.name === 'string' ? node.props.name.trim() : '';
      if (!rawName || rawName === 'default') {
        count += 1;
      }
    }
    if (Array.isArray(node.children)) {
      count += countDefaultScopeFormsInSchemaList(node.children);
    }
    if (node.slots && typeof node.slots === 'object') {
      for (const list of Object.values(node.slots)) {
        if (Array.isArray(list)) {
          count += countDefaultScopeFormsInSchemaList(list);
        }
      }
    }
  }
  return count;
}

function commitMutationHistory(
  bridge: DesignerHostBridge,
  ctx: AiToolExecutionContext | undefined,
  label: string,
): void {
  if (ctx?.deferHistoryPush) {
    ctx.deferHistoryPush(label);
    return;
  }
  bridge.pushHistory(label, true);
}

/**
 * 写操作时的轻量即时结构告警（零额外 LLM 轮次，避免问题拖到全文总结后才被写后自检发现）
 */
function collectInlineNodeWarnings(node: ComponentSchema): string[] {
  const warnings: string[] = [];
  const visit = (n: ComponentSchema) => {
    if (!n || typeof n !== 'object') return;
    if (
      (n.type === 'table' || n.type === 'tree-table') &&
      Array.isArray(n.props?.columns)
    ) {
      const slotsObj =
        n.slots && typeof n.slots === 'object' ? n.slots : undefined;
      for (const rawCol of n.props.columns as unknown[]) {
        if (!rawCol || typeof rawCol !== 'object') continue;
        const col = rawCol as Record<string, unknown>;
        if (col.customSlot === true && typeof col.slotName === 'string') {
          const sn = col.slotName.trim();
          const list = sn ? slotsObj?.[sn] : undefined;
          if (sn && (!Array.isArray(list) || list.length === 0)) {
            warnings.push(
              `表格 ${n.type}#${n.id ?? '?'} 的自定义列插槽 "${sn}" 尚未填充 slots["${sn}"]（勿放 children）`,
            );
          }
        }
      }
    }
    if (Array.isArray(n.children)) {
      for (const ch of n.children) visit(ch);
    }
    if (n.slots && typeof n.slots === 'object') {
      for (const list of Object.values(n.slots)) {
        if (Array.isArray(list)) {
          for (const ch of list) visit(ch);
        }
      }
    }
  };
  visit(node);
  return warnings;
}

function isValidNodeLabel(val: unknown): boolean {
  return (
    typeof val === 'string' ||
    isJSExpressionBinding(val) ||
    isFormulaExpressionModel(val)
  );
}

/**
 * 将扁平化的 add_node / batch_add_nodes 参数字段统一合并到目标 ComponentSchema，
 * 保证 id / label(string|JSExpression|formula) / field / rules / props / on / slots / children 行为一致。
 */
function applyFlatNodeFields(
  targetNode: ComponentSchema,
  raw: Record<string, unknown>,
): null | string {
  if (
    raw.label !== undefined &&
    raw.label !== null &&
    !isValidNodeLabel(raw.label)
  ) {
    return 'label 须为字符串或 { type: "JSExpression", value: string } / { __isExpression__: true, content: string } 绑定对象';
  }
  if (typeof raw.id === 'string' && raw.id.trim()) {
    targetNode.id = raw.id.trim();
  }
  if (raw.label !== undefined && raw.label !== null) {
    targetNode.label = deepClone(raw.label) as ComponentSchema['label'];
  }
  if (typeof raw.field === 'string') {
    targetNode.field = raw.field;
  }
  if (Array.isArray(raw.rules)) {
    targetNode.rules = deepClone(raw.rules) as ComponentSchema['rules'];
  }
  if (raw.props && typeof raw.props === 'object' && !Array.isArray(raw.props)) {
    targetNode.props = {
      ...targetNode.props,
      ...deepClone(raw.props as Record<string, unknown>),
    };
  }
  if (raw.on && typeof raw.on === 'object' && !Array.isArray(raw.on)) {
    targetNode.on = deepClone(raw.on) as ComponentSchema['on'];
  }
  if (raw.slots && typeof raw.slots === 'object' && !Array.isArray(raw.slots)) {
    targetNode.slots = deepClone(raw.slots) as ComponentSchema['slots'];
  }
  if (Array.isArray(raw.children)) {
    targetNode.children = deepClone(raw.children) as ComponentSchema[];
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

function validateVarDefinition(
  name: string,
  value: unknown,
  knownVarNames: Set<string>,
): null | string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const obj = value as Record<string, unknown>;
  if ('spell' in obj) {
    return `变量 "${name}" 包含非标准 spell 字段（运行时不会执行 spell）。请改为：① 普通初值（如 [] / 0）并在 refreshTable() 方法中统一计算；或 ② 使用 { defaultValue, accessor: { getter: { type: "JSFunction", value: "function getter() { return ...; }" } } }`;
  }
  const exprObj =
    obj.type === 'JSExpression' && typeof obj.value === 'string'
      ? (obj as { type: 'JSExpression'; value: string })
      : obj.defaultValue &&
          typeof obj.defaultValue === 'object' &&
          !Array.isArray(obj.defaultValue) &&
          (obj.defaultValue as Record<string, unknown>).type ===
            'JSExpression' &&
          typeof (obj.defaultValue as Record<string, unknown>).value ===
            'string'
        ? (obj.defaultValue as { type: 'JSExpression'; value: string })
        : null;
  if (exprObj) {
    const stripped = exprObj.value.replaceAll(
      /(['"`])(?:\\.|(?!\1)[^\\])*\1/g,
      '""',
    );
    const bareHits: string[] = [];
    for (const candidate of knownVarNames) {
      if (candidate === name) continue;
      const bareRe = new RegExp(`(?<![.\\w$])${candidate}(?!\\s*[:\\w$])`);
      const prefixedRe = new RegExp(`(?<![.\\w$])vars\\.${candidate}\\b`);
      if (bareRe.test(stripped) && !prefixedRe.test(stripped)) {
        bareHits.push(candidate);
      }
    }
    if (bareHits.length > 0) {
      return `变量 "${name}" 的 JSExpression "${exprObj.value.slice(0, 60)}" 直接引用了裸标识符（${bareHits.join(', ')}）。表达式作用域必须加 vars. 前缀（如 vars.${bareHits[0]}），或改用普通初值 + refreshTable() 方法`;
    }
  }
  return null;
}

function validateJsFunctionCode(code: string): null | string {
  const trimmed = code.trim();
  if (!trimmed) return '方法代码不能为空';
  return validateAccessorCode(trimmed);
}

const ALLOWED_REACTIVE_EFFECT_KEYS = new Set([
  'computedValue',
  'disabled',
  'hidden',
  'options',
  'readonly',
  'required',
]);

function validateReactiveRuleInput(
  rule: unknown,
): { error: string; ok: false } | { ok: true; rule: ReactiveRule } {
  const r = rule as null | Record<string, unknown>;
  if (!r || typeof r !== 'object' || !r.targetField || !r.effects) {
    return {
      error:
        '联动规则缺少 targetField 或 effects；正确示例：{ "id": "r1", "targetField": "city", "condition": { "logic": "AND", "items": [{ "field": "dept", "operator": "==", "value": "研发部" }] }, "effects": { "hidden": false } }',
      ok: false,
    };
  }
  const validateEffectsObj = (obj: unknown, label: string): null | string => {
    if (Array.isArray(obj) || typeof obj !== 'object' || obj === null) {
      return `${label} 必须是普通对象（如 { hidden: false, required: true }），不能是数组`;
    }
    for (const key of Object.keys(obj as Record<string, unknown>)) {
      if (!ALLOWED_REACTIVE_EFFECT_KEYS.has(key)) {
        const hint = key === 'visible' ? '（请改用 hidden: !visible）' : '';
        return `${label} 包含不支持的键 "${key}"${hint}，合法键仅限: hidden/disabled/readonly/required/computedValue/options`;
      }
    }
    return null;
  };
  const effectsErr = validateEffectsObj(r.effects, 'effects');
  if (effectsErr) return { error: effectsErr, ok: false };
  if (r.elseEffects !== undefined) {
    const elseErr = validateEffectsObj(r.elseEffects, 'elseEffects');
    if (elseErr) return { error: elseErr, ok: false };
  }
  if (r.condition !== undefined) {
    const cond = r.condition as Record<string, unknown>;
    if (
      !cond ||
      typeof cond !== 'object' ||
      Array.isArray(cond) ||
      !Array.isArray(cond.items)
    ) {
      return {
        error:
          'condition 格式非法：必须是 { logic: "AND" | "OR", items: [{ field, operator, value? }] }，不能是扁平对象；示例：{ "logic": "AND", "items": [{ "field": "dept", "operator": "==", "value": "研发部" }] }（支持读取 formData 或 vars）',
        ok: false,
      };
    }
  }
  const typedRule = r as unknown as ReactiveRule;
  return {
    ok: true,
    rule: {
      ...deepClone(typedRule),
      enabled: typedRule.enabled ?? true,
      id: typedRule.id || `rule_${getUUID(6)}`,
    },
  };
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
      description:
        '更新当前任务的结构化执行计划（用于多步任务进度跟踪；支持 mode="merge" 局部合并或 mode="replace" 全量替换，续跑模式下默认 merge 保留既有步骤）',
      domain: 'plan',
      execute(args, ctx) {
        const rawSteps = Array.isArray(args.steps) ? args.steps : [];
        const incomingMeta = rawSteps.map((raw, idx) => {
          const s = (raw ?? {}) as Record<string, unknown>;
          const hasExplicitId =
            typeof s.id === 'string' && s.id.trim().length > 0;
          const hasExplicitTitle =
            typeof s.title === 'string' && s.title.trim().length > 0;
          const rawStatus = s.status;
          const hasExplicitStatus =
            rawStatus === 'in_progress' ||
            rawStatus === 'completed' ||
            rawStatus === 'blocked' ||
            rawStatus === 'pending';
          const step: HarnessPlanStep = {
            id: hasExplicitId ? String(s.id).trim() : `step_${idx + 1}`,
            note: typeof s.note === 'string' ? s.note : undefined,
            status: hasExplicitStatus ? rawStatus : 'pending',
            title: hasExplicitTitle ? String(s.title) : `步骤 ${idx + 1}`,
          };
          return {
            hasExplicitId,
            hasExplicitStatus,
            hasExplicitTitle,
            step,
          };
        });

        const existingSteps = ctx.getPlan?.() ?? [];
        const effectiveMode =
          args.mode === 'merge' || args.mode === 'replace'
            ? args.mode
            : ctx.isResume
              ? 'merge'
              : 'replace';

        let steps: HarnessPlanStep[];
        if (effectiveMode === 'merge' && existingSteps.length > 0) {
          steps = existingSteps.map((s) => ({ ...s }));
          for (const {
            hasExplicitId,
            hasExplicitStatus,
            hasExplicitTitle,
            step,
          } of incomingMeta) {
            const matchIdx = hasExplicitId
              ? steps.findIndex((item) => item.id === step.id)
              : steps.findIndex(
                  (item) => item.title.trim() === step.title.trim(),
                );
            if (matchIdx === -1) {
              if (!hasExplicitId) {
                const usedIds = new Set(steps.map((item) => item.id));
                let nextIdx = steps.length + 1;
                while (usedIds.has(`step_${nextIdx}`)) nextIdx += 1;
                step.id = `step_${nextIdx}`;
              }
              steps.push(step);
            } else {
              const prev = steps[matchIdx];
              const nextStatus = hasExplicitStatus ? step.status : prev.status;
              const staleAutoNote =
                prev.status === 'blocked' &&
                (nextStatus === 'in_progress' || nextStatus === 'completed') &&
                (prev.note === '执行异常中断' ||
                  prev.note === '已达本段预算上限，等待继续' ||
                  prev.note === '连续无新进展，已暂停' ||
                  prev.note === '检测到重复调用，已暂停' ||
                  prev.note === '运行已结束（未显式标记完成）');
              steps[matchIdx] = {
                ...prev,
                id: hasExplicitId ? step.id : prev.id,
                note: step.note ?? (staleAutoNote ? undefined : prev.note),
                status: nextStatus,
                title: hasExplicitTitle ? step.title : prev.title,
              };
            }
          }
        } else {
          steps = incomingMeta.map((item) => item.step);
        }

        ctx.onUpdatePlan(steps);
        return {
          data: { count: steps.length, mode: effectiveMode, steps },
          ok: true,
        };
      },
      name: 'update_plan',
      parameters: {
        properties: {
          mode: {
            description:
              '更新模式：merge 按 id/标题合并保留既有步骤，replace 全量替换；未传时续跑回合默认 merge，常规回合默认 replace',
            enum: ['merge', 'replace'],
            type: 'string',
          },
          steps: {
            description: '任务步骤列表（merge 模式下可仅传需新增或更新的步骤）',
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
      execute(args, ctx) {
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

        const inlineWarnings: string[] = [];
        const existingDefaultFormCount = countDefaultScopeFormsInSchemaList(
          bridge.pageSchema.schemas,
        );
        let newNode: ComponentSchema;
        if (args.node && typeof args.node === 'object') {
          const cloned = deepClone(args.node as ComponentSchema);
          assignIdsRecursively(cloned);
          const normalizedList = normalizeAiNodeList([cloned], inlineWarnings, {
            existingDefaultFormCount,
          });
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
          const flatErr = applyFlatNodeFields(newNode, args);
          if (flatErr) {
            return { error: flatErr, ok: false };
          }
          assignIdsRecursively(newNode);
          const normalizedList = normalizeAiNodeList(
            [newNode],
            inlineWarnings,
            { existingDefaultFormCount },
          );
          if (normalizedList.length > 0) {
            newNode = normalizedList[0];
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
        inlineWarnings.push(...collectInlineNodeWarnings(newNode));
        bridge.setSelectedNode(newNode);
        commitMutationHistory(bridge, ctx, 'AI 添加组件');
        return {
          data: {
            field: newNode.field,
            id: newNode.id,
            label: newNode.label,
            type: newNode.type,
            ...(inlineWarnings.length > 0 ? { warnings: inlineWarnings } : {}),
            ...getSchemaCounts(bridge.pageSchema),
          },
          mutated: true,
          ok: true,
        };
      },
      name: 'add_node',
      parameters: {
        properties: {
          field: { description: '表单字段名（可选）', type: 'string' },
          id: { description: '自定义节点 ID（可选）', type: 'string' },
          label: {
            description:
              '节点标题/文本（字符串，或 { type: "JSExpression", value: "..." } / { __isExpression__: true, content: "..." } 绑定对象）',
          },
          node: {
            description: '完整的 ComponentSchema（可选，优先级高于 type）',
            type: 'object',
          },
          on: { description: '事件动作配置对象（可选）', type: 'object' },
          position: {
            description:
              'in=插入目标容器内部末尾（向表单/容器内追加子组件必须用 in）；top/bottom/left/right=插入到目标节点同级前后（会成为兄弟节点，而非容器子节点）',
            enum: ['in', 'top', 'bottom', 'left', 'right'],
            type: 'string',
          },
          props: { description: '覆盖的组件属性', type: 'object' },
          rules: { description: '表单校验规则数组（可选）', type: 'array' },
          slotName: { description: '具名插槽（可选）', type: 'string' },
          slots: {
            description: '具名插槽节点映射对象（可选）',
            type: 'object',
          },
          targetId: { description: '目标节点 ID，默认为 root', type: 'string' },
          type: {
            description: '组件类型（如 input、button、form）',
            type: 'string',
          },
          children: { description: '子节点数组（可选）', type: 'array' },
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
      execute(args, ctx) {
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
        const inlineWarnings: string[] = [];
        const baseDefaultFormCount = countDefaultScopeFormsInSchemaList(
          bridge.pageSchema.schemas,
        );
        // 仅统计缺省/'default' 表单数量，按真实 default 作用域冲突判定是否自动补齐 props.name
        let batchDefaultFormEstimate = 0;
        for (const raw of rawItems) {
          const it = (raw ?? {}) as Record<string, unknown>;
          const candidate =
            it.node && typeof it.node === 'object'
              ? (it.node as ComponentSchema)
              : (it as unknown as ComponentSchema);
          batchDefaultFormEstimate += countDefaultScopeFormsInSchemaList([
            candidate,
          ]);
        }
        const existingDefaultFormCountHint =
          baseDefaultFormCount + Math.max(0, batchDefaultFormEstimate - 1);
        let addedCount = 0;
        let lastAdded: ComponentSchema | undefined;
        let cursorTargetId = targetId;

        for (const [index, raw] of rawItems.entries()) {
          const item = (raw ?? {}) as Record<string, unknown>;
          let newNode: ComponentSchema;

          if (item.node && typeof item.node === 'object') {
            const conflictingKeys = [
              'children',
              'field',
              'id',
              'label',
              'on',
              'props',
              'rules',
              'slots',
              'type',
            ].filter((k) => item[k] !== undefined);
            if (conflictingKeys.length > 0) {
              results.push({
                error: `参数冲突：传入了 node 的同时又传了顶层 [${conflictingKeys.join(', ')}]，请勿混用。请统一使用扁平结构：{ "type": "form", "id": "f1", "children": [{ "type": "input", "field": "name", "label": "姓名", "input": true }] }`,
                index,
                ok: false,
              });
              continue;
            }
            const cloned = deepClone(item.node as ComponentSchema);
            assignIdsRecursively(cloned);
            const normalizedList = normalizeAiNodeList(
              [cloned],
              inlineWarnings,
              { existingDefaultFormCount: existingDefaultFormCountHint },
            );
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
            const flatErr = applyFlatNodeFields(newNode, item);
            if (flatErr) {
              results.push({ error: flatErr, index, ok: false, type });
              continue;
            }
            assignIdsRecursively(newNode);
            const normalizedList = normalizeAiNodeList(
              [newNode],
              inlineWarnings,
              { existingDefaultFormCount: existingDefaultFormCountHint },
            );
            if (normalizedList.length > 0) {
              newNode = normalizedList[0];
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
          inlineWarnings.push(...collectInlineNodeWarnings(newNode));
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
          commitMutationHistory(
            bridge,
            ctx,
            `AI 批量添加 ${addedCount} 个组件`,
          );
        }

        const failedCount = rawItems.length - addedCount;
        return {
          data: {
            addedCount,
            failedCount,
            position,
            results,
            targetId,
            ...(inlineWarnings.length > 0 ? { warnings: inlineWarnings } : {}),
            ...getSchemaCounts(bridge.pageSchema),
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
              '待插入的节点数组（复杂页面按区块分批插入：高输出上限模型单次建议 15~25 个节点，低上限模型 6~10 个以防输出截断），每项可传 id/type/label/field/props/rules/on/slots/children 或完整 node 对象',
            type: 'array',
            items: {
              properties: {
                field: { type: 'string' },
                id: { type: 'string' },
                label: {
                  description:
                    '节点标题/文本（字符串，或 { type: "JSExpression", value: "..." } / { __isExpression__: true, content: "..." } 绑定对象）',
                },
                node: { type: 'object' },
                on: { type: 'object' },
                props: { type: 'object' },
                rules: { type: 'array' },
                slots: { type: 'object' },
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
      execute(args, ctx) {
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
        commitMutationHistory(bridge, ctx, 'AI 修改组件属性');
        return {
          data: {
            id: node.id,
            updatedKeys: Object.keys(updates),
            ...getSchemaCounts(bridge.pageSchema),
          },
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
        '批量更新多个节点的属性（一次调用完成多节点补丁，仅产生一条撤销记录并返回逐项结果）',
      domain: 'canvas',
      execute(args, ctx) {
        const rawItems = Array.isArray(args.items) ? args.items : [];
        if (rawItems.length === 0) {
          return { error: 'items 不能为空数组', ok: false };
        }
        const results: Array<{
          error?: string;
          id: string;
          index: number;
          ok: boolean;
          updatedKeys?: string[];
        }> = [];
        let updatedCount = 0;

        for (const [index, raw] of rawItems.entries()) {
          const item = (raw ?? {}) as Record<string, unknown>;
          const id = String(item.id ?? '').trim();
          const updates =
            item.updates &&
            typeof item.updates === 'object' &&
            !Array.isArray(item.updates)
              ? (item.updates as Record<string, unknown>)
              : null;
          if (!id || !updates) {
            results.push({
              error: '缺少合法的 id 或 updates 对象',
              id,
              index,
              ok: false,
            });
            continue;
          }
          const node = findSchemaById(bridge.pageSchema.schemas, id);
          if (!node) {
            results.push({
              error: `未找到节点: ${id}`,
              id,
              index,
              ok: false,
            });
            continue;
          }
          let invalidErr: null | string = null;
          for (const path of Object.keys(updates)) {
            if (hasDangerousSegment(path)) {
              invalidErr = `禁止修改危险属性路径: ${path}`;
              break;
            }
            if (path === 'id' || path === 'type') {
              invalidErr = `禁止通过此工具修改 ${path}`;
              break;
            }
          }
          if (invalidErr) {
            results.push({ error: invalidErr, id, index, ok: false });
            continue;
          }
          for (const [path, value] of Object.entries(updates)) {
            setValueByPath(node, path, deepClone(value));
          }
          updatedCount += 1;
          results.push({
            id,
            index,
            ok: true,
            updatedKeys: Object.keys(updates),
          });
        }

        if (updatedCount > 0) {
          commitMutationHistory(
            bridge,
            ctx,
            `AI 批量修改 ${updatedCount} 个组件属性`,
          );
        }
        return {
          data: {
            failedCount: rawItems.length - updatedCount,
            results,
            updatedCount,
            ...getSchemaCounts(bridge.pageSchema),
          },
          ...(updatedCount === 0 ? { error: '批量更新属性全部失败' } : {}),
          mutated: updatedCount > 0,
          ok: updatedCount > 0,
        };
      },
      name: 'batch_update_node_props',
      parameters: {
        properties: {
          items: {
            description: '待更新节点列表：[{ id, updates }]',
            type: 'array',
            items: {
              properties: {
                id: { description: '节点 ID', type: 'string' },
                updates: {
                  description: '点路径键值更新映射',
                  type: 'object',
                },
              },
              required: ['id', 'updates'],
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
        return {
          details: [
            `待更新节点数: ${items.length}`,
            `节点列表: ${items
              .slice(0, 8)
              .map((i) => String((i as Record<string, unknown>)?.id ?? '?'))
              .join(', ')}${items.length > 8 ? '…' : ''}`,
          ],
          headline: `批量修改 ${items.length} 个组件属性`,
          riskLevel: 'write',
        };
      },
    },
    {
      description:
        '将已有节点移动到目标节点内部或同级位置（含防环与父子约束校验）',
      domain: 'canvas',
      execute(args, ctx) {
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
        commitMutationHistory(bridge, ctx, 'AI 移动组件');
        return {
          data: {
            position,
            sourceId,
            targetId,
            ...getSchemaCounts(bridge.pageSchema),
          },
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
          data: {
            removedCount: countSubtreeNodes(removed),
            removedId: id,
            ...getSchemaCounts(bridge.pageSchema),
          },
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

    {
      description:
        '批量删除多个节点及其子树（危险操作，自动跳过根节点，单次确认并仅产生一条撤销记录）',
      domain: 'canvas',
      execute(args) {
        const rawIds = Array.isArray(args.ids) ? args.ids : [];
        const uniqueIds = Array.from(
          new Set(rawIds.map((v) => String(v ?? '').trim()).filter(Boolean)),
        );
        if (uniqueIds.length === 0) {
          return { error: 'ids 不能为空数组', ok: false };
        }
        const rootId = bridge.pageSchema.schemas?.[0]?.id;
        const deletedIds: string[] = [];
        const skipped: Array<{ id: string; reason: string }> = [];
        let totalRemoved = 0;

        for (const id of uniqueIds) {
          if (id === 'root' || (rootId && id === rootId)) {
            skipped.push({ id, reason: '禁止删除页面根节点' });
            continue;
          }
          const removed = removeSchemaById(bridge.pageSchema.schemas, id);
          if (!removed) {
            skipped.push({ id, reason: '节点不存在或已随父节点删除' });
            continue;
          }
          totalRemoved += countSubtreeNodes(removed);
          deletedIds.push(id);
        }

        if (
          deletedIds.length > 0 &&
          bridge.state.selectedNode?.id &&
          !findSchemaById(
            bridge.pageSchema.schemas,
            bridge.state.selectedNode.id,
          )
        ) {
          bridge.setSelectedNode(bridge.pageSchema.schemas[0]);
        }

        if (deletedIds.length > 0) {
          bridge.pushHistory(`AI 批量删除 ${deletedIds.length} 个组件`, true);
        }

        return {
          data: {
            deletedCount: deletedIds.length,
            deletedIds,
            skipped,
            totalRemovedNodes: totalRemoved,
            ...getSchemaCounts(bridge.pageSchema),
          },
          ...(deletedIds.length === 0 ? { error: '没有可删除的有效节点' } : {}),
          mutated: deletedIds.length > 0,
          ok: deletedIds.length > 0,
        };
      },
      name: 'batch_delete_nodes',
      parameters: {
        properties: {
          ids: {
            description: '待删除的节点 ID 列表',
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: ['ids'],
        type: 'object',
      },
      riskLevel: 'destructive',
      summarizeImpact(args) {
        const ids = Array.isArray(args.ids)
          ? args.ids.map(String).filter(Boolean)
          : [];
        return {
          details: [
            `待删除节点数: ${ids.length}`,
            `节点列表: ${ids.slice(0, 10).join(', ')}${ids.length > 10 ? '…' : ''}`,
          ],
          headline: `批量删除 ${ids.length} 个组件节点`,
          riskLevel: 'destructive',
        };
      },
    },
    {
      description:
        '一键清空旧页面业务内容（用于整页重构/替换非空画布，单次确认、单个检查点、级联清理节点/变量/方法/联动规则，保留根节点）',
      domain: 'canvas',
      execute(args) {
        const clearNodes = args.clearNodes !== false;
        const clearVars = args.clearVars !== false;
        const clearMethods = args.clearMethods !== false;
        const clearReactiveRules = args.clearReactiveRules !== false;

        const summary = {
          clearedMethods: 0,
          clearedNodes: 0,
          clearedRules: 0,
          clearedVars: 0,
        };

        const root = bridge.pageSchema.schemas?.[0];
        if (clearNodes && root) {
          summary.clearedNodes = Math.max(0, countSubtreeNodes(root) - 1);
          root.children = [];
          if (root.slots) {
            for (const key of Object.keys(root.slots)) {
              root.slots[key] = [];
            }
          }
          bridge.setSelectedNode(root);
        }
        if (clearVars && bridge.pageSchema.vars) {
          summary.clearedVars = Object.keys(bridge.pageSchema.vars).length;
          bridge.pageSchema.vars = {};
          bridge.applyVarsSchema?.(bridge.pageSchema.vars);
        }
        if (clearMethods && bridge.pageSchema.methods) {
          summary.clearedMethods = Object.keys(
            bridge.pageSchema.methods,
          ).length;
          bridge.pageSchema.methods = {};
          bridge.setPageMethods?.(bridge.pageSchema.methods, false);
        }
        if (
          clearReactiveRules &&
          Array.isArray(bridge.pageSchema.reactiveRules)
        ) {
          summary.clearedRules = bridge.pageSchema.reactiveRules.length;
          bridge.pageSchema.reactiveRules = [];
          bridge.evaluateAllRules?.();
        }

        const totalCleared =
          summary.clearedNodes +
          summary.clearedVars +
          summary.clearedMethods +
          summary.clearedRules;
        if (totalCleared > 0) {
          bridge.pushHistory('AI 清空旧页面内容', true);
        }

        return {
          data: {
            ...summary,
            ...getSchemaCounts(bridge.pageSchema),
          },
          mutated: totalCleared > 0,
          ok: true,
        };
      },
      name: 'reset_canvas_content',
      parameters: {
        properties: {
          clearMethods: {
            description: '是否清空 pageSchema.methods，默认 true',
            type: 'boolean',
          },
          clearNodes: {
            description: '是否清空根节点下的所有子节点，默认 true',
            type: 'boolean',
          },
          clearReactiveRules: {
            description: '是否清空 pageSchema.reactiveRules，默认 true',
            type: 'boolean',
          },
          clearVars: {
            description: '是否清空 pageSchema.vars，默认 true',
            type: 'boolean',
          },
        },
        type: 'object',
      },
      riskLevel: 'destructive',
      summarizeImpact(args) {
        const overview = computePageOverview(bridge);
        const parts: string[] = [];
        if (args.clearNodes !== false) {
          parts.push(`清空子节点: ${Math.max(0, overview.nodeCount - 1)} 个`);
        }
        if (args.clearVars !== false) {
          parts.push(`清空状态变量: ${overview.varNames.length} 个`);
        }
        if (args.clearMethods !== false) {
          parts.push(`清空页面方法: ${overview.methodNames.length} 个`);
        }
        if (args.clearReactiveRules !== false) {
          parts.push(`清空联动规则: ${overview.reactiveRuleCount} 条`);
        }
        return {
          details: parts.length > 0 ? parts : ['无待清空内容'],
          headline: '一键清空当前页面业务内容（保留根节点）',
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
      description:
        '新增或更新页面状态变量（校验 JS 标识符与保留关键字；严禁非标准 spell 字段，JSExpression 初值访问其他变量须加 vars. 前缀）',
      domain: 'vars',
      execute(args, ctx) {
        const name = String(args.name ?? '').trim();
        if (!IDENTIFIER_REGEX.test(name) || RESERVED_KEYWORDS.has(name)) {
          return {
            error: `非法变量名 "${name}"：需为有效 JS 标识符且非保留字`,
            ok: false,
          };
        }
        bridge.pageSchema.vars ??= {};
        const coercedValue = coerceVarInitialValue(args.value);
        const knownVarNames = new Set(Object.keys(bridge.pageSchema.vars));
        knownVarNames.add(name);
        const varErr = validateVarDefinition(name, coercedValue, knownVarNames);
        if (varErr) {
          return { error: varErr, ok: false };
        }
        bridge.pageSchema.vars[name] = deepClone(coercedValue);
        bridge.applyVarsSchema?.(bridge.pageSchema.vars);
        commitMutationHistory(bridge, ctx, 'AI 修改变量');
        return {
          data: {
            name,
            value: coercedValue,
            ...getSchemaCounts(bridge.pageSchema),
          },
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
      description:
        '批量新增或更新多个页面状态变量（一次调用完成全部变量初始化，仅触发一次 applyVarsSchema 与一条撤销记录；严禁 spell 字段与缺少 vars. 前缀的裸变量引用）',
      domain: 'vars',
      execute(args, ctx) {
        const rawItems = Array.isArray(args.items) ? args.items : [];
        if (rawItems.length === 0) {
          return { error: 'items 不能为空数组', ok: false };
        }
        bridge.pageSchema.vars ??= {};
        const knownVarNames = new Set(Object.keys(bridge.pageSchema.vars));
        for (const raw of rawItems) {
          const n = String(
            ((raw ?? {}) as Record<string, unknown>).name ?? '',
          ).trim();
          if (IDENTIFIER_REGEX.test(n) && !RESERVED_KEYWORDS.has(n)) {
            knownVarNames.add(n);
          }
        }
        const results: Array<{
          error?: string;
          name: string;
          ok: boolean;
        }> = [];
        let updatedCount = 0;
        for (const raw of rawItems) {
          const item = (raw ?? {}) as Record<string, unknown>;
          const name = String(item.name ?? '').trim();
          if (!IDENTIFIER_REGEX.test(name) || RESERVED_KEYWORDS.has(name)) {
            results.push({
              error: `非法变量名 "${name}"：需为有效 JS 标识符且非保留字`,
              name,
              ok: false,
            });
            continue;
          }
          const coercedValue = coerceVarInitialValue(item.value);
          const varErr = validateVarDefinition(
            name,
            coercedValue,
            knownVarNames,
          );
          if (varErr) {
            results.push({ error: varErr, name, ok: false });
            continue;
          }
          bridge.pageSchema.vars[name] = deepClone(coercedValue);
          updatedCount += 1;
          results.push({ name, ok: true });
        }
        if (updatedCount > 0) {
          bridge.applyVarsSchema?.(bridge.pageSchema.vars);
          commitMutationHistory(
            bridge,
            ctx,
            `AI 批量修改 ${updatedCount} 个变量`,
          );
        }
        return {
          data: {
            failedCount: rawItems.length - updatedCount,
            results,
            updatedCount,
            ...getSchemaCounts(bridge.pageSchema),
          },
          ...(updatedCount === 0 ? { error: '批量修改变量全部失败' } : {}),
          mutated: updatedCount > 0,
          ok: updatedCount > 0,
        };
      },
      name: 'batch_upsert_vars',
      parameters: {
        properties: {
          items: {
            description: '待写入的变量数组：[{ name, value }]',
            type: 'array',
            items: {
              properties: {
                name: { type: 'string' },
                value: {
                  description: 'JSON 初值或 JSExpression/StateAccessor 对象',
                },
              },
              required: ['name'],
              type: 'object',
            },
          },
        },
        required: ['items'],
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
          const existing = Object.keys(bridge.pageSchema.vars ?? {});
          return {
            data: { existingNames: existing },
            error: `变量不存在: ${name}${existing.length > 0 ? `（当前变量: ${existing.join(', ')}）` : '（当前无变量）'}`,
            ok: false,
          };
        }
        const refs = countAllVariableRefs(bridge.pageSchema)[name] ?? 0;
        delete bridge.pageSchema.vars[name];
        bridge.applyVarsSchema?.(bridge.pageSchema.vars);
        bridge.pushHistory('AI 删除变量', true);
        return {
          data: {
            deletedName: name,
            impactedRefs: refs,
            ...getSchemaCounts(bridge.pageSchema),
          },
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
        '新增或修改页面 JS 方法（强约束为 { type: "JSFunction", value: string }）。方法内 this 提供兄弟方法（如 this.refreshTable()）、this.vars、this.find(id)/find(value, field)、this.$confirm（等价 this.state.$confirm）、this.state（仅承载全局服务如 this.state.$message，勿存页面变量）、pluginManager、publicMethods（严禁使用 this.$form / this.$message / this.$notification / this.$refs）；绑定事件请写入节点 node.on: { eventName: [{ type: "custom", methodName }] }',
      domain: 'methods',
      execute(args, ctx) {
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
        commitMutationHistory(bridge, ctx, 'AI 修改页面 JS');
        return {
          data: {
            name,
            ...getSchemaCounts(bridge.pageSchema),
          },
          mutated: true,
          ok: true,
        };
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
      description:
        '批量新增或更新多个页面 JS 方法（一次调用完成全部方法定义并仅编译一次，大幅减少 CRUD 轮数；支持 this.<methodName>() 兄弟方法互调与 this.vars）',
      domain: 'methods',
      execute(args, ctx) {
        const rawItems = Array.isArray(args.items) ? args.items : [];
        if (rawItems.length === 0) {
          return { error: 'items 不能为空数组', ok: false };
        }
        bridge.pageSchema.methods ??= {};
        const results: Array<{
          error?: string;
          name: string;
          ok: boolean;
        }> = [];
        let updatedCount = 0;
        for (const raw of rawItems) {
          const item = (raw ?? {}) as Record<string, unknown>;
          const name = String(item.name ?? '').trim();
          const code = String(item.code ?? '');
          if (!IDENTIFIER_REGEX.test(name) || RESERVED_KEYWORDS.has(name)) {
            results.push({ error: `非法方法名 "${name}"`, name, ok: false });
            continue;
          }
          const syntaxErr = validateJsFunctionCode(code);
          if (syntaxErr) {
            results.push({
              error: `方法语法错误: ${syntaxErr}`,
              name,
              ok: false,
            });
            continue;
          }
          bridge.pageSchema.methods[name] = {
            type: 'JSFunction',
            value: code.trim(),
          };
          updatedCount += 1;
          results.push({ name, ok: true });
        }
        if (updatedCount > 0) {
          bridge.setPageMethods?.(bridge.pageSchema.methods, false);
          commitMutationHistory(
            bridge,
            ctx,
            `AI 批量修改 ${updatedCount} 个页面方法`,
          );
        }
        return {
          data: {
            failedCount: rawItems.length - updatedCount,
            results,
            updatedCount,
            ...getSchemaCounts(bridge.pageSchema),
          },
          ...(updatedCount === 0 ? { error: '批量修改方法全部失败' } : {}),
          mutated: updatedCount > 0,
          ok: updatedCount > 0,
        };
      },
      name: 'batch_upsert_methods',
      parameters: {
        properties: {
          items: {
            description: '待写入的方法数组：[{ name, code }]',
            type: 'array',
            items: {
              properties: {
                code: { type: 'string' },
                name: { type: 'string' },
              },
              required: ['name', 'code'],
              type: 'object',
            },
          },
        },
        required: ['items'],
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
          const existing = Object.keys(bridge.pageSchema.methods ?? {});
          return {
            data: { existingNames: existing },
            error: `方法不存在: ${name}${existing.length > 0 ? `（当前方法: ${existing.join(', ')}）` : '（当前无方法）'}`,
            ok: false,
          };
        }
        delete bridge.pageSchema.methods[name];
        bridge.setPageMethods?.(bridge.pageSchema.methods, false);
        bridge.pushHistory('AI 删除页面 JS', true);
        return {
          data: {
            deletedName: name,
            ...getSchemaCounts(bridge.pageSchema),
          },
          mutated: true,
          ok: true,
        };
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
      description:
        '读取页面全部声明式响应式联动规则（pageSchema.reactiveRules），返回每条规则的精确 ID、targetField、condition 与 effects',
      domain: 'linkage',
      execute() {
        const rules = bridge.pageSchema.reactiveRules ?? [];
        return {
          data: {
            count: rules.length,
            rules: deepClone(rules),
          },
          ok: true,
        };
      },
      name: 'get_reactive_rules',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'read',
    },
    {
      description: '新增或更新声明式响应式联动规则（pageSchema.reactiveRules）',
      domain: 'linkage',
      execute(args, ctx) {
        const checked = validateReactiveRuleInput(args.rule);
        if (!checked.ok) {
          return { error: checked.error, ok: false };
        }
        const normalized = checked.rule;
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
        commitMutationHistory(bridge, ctx, 'AI 配置联动规则');
        return {
          data: {
            id: normalized.id,
            targetField: normalized.targetField,
            ...getSchemaCounts(bridge.pageSchema),
          },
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
        '批量新增或更新多条声明式响应式联动规则（一次调用完成全部规则写入并仅重算一次）',
      domain: 'linkage',
      execute(args, ctx) {
        const rawRules = Array.isArray(args.rules) ? args.rules : [];
        if (rawRules.length === 0) {
          return { error: 'rules 不能为空数组', ok: false };
        }
        bridge.pageSchema.reactiveRules ??= [];
        const results: Array<{
          error?: string;
          id?: string;
          index: number;
          ok: boolean;
        }> = [];
        let updatedCount = 0;
        for (const [index, rawRule] of rawRules.entries()) {
          const checked = validateReactiveRuleInput(rawRule);
          if (!checked.ok) {
            results.push({ error: checked.error, index, ok: false });
            continue;
          }
          const normalized = checked.rule;
          const idx = bridge.pageSchema.reactiveRules.findIndex(
            (r) => r.id === normalized.id,
          );
          if (idx === -1) {
            bridge.pageSchema.reactiveRules.push(normalized);
          } else {
            bridge.pageSchema.reactiveRules[idx] = normalized;
          }
          updatedCount += 1;
          results.push({ id: normalized.id, index, ok: true });
        }
        if (updatedCount > 0) {
          bridge.evaluateAllRules?.();
          commitMutationHistory(
            bridge,
            ctx,
            `AI 批量配置 ${updatedCount} 条联动规则`,
          );
        }
        return {
          data: {
            failedCount: rawRules.length - updatedCount,
            results,
            updatedCount,
            ...getSchemaCounts(bridge.pageSchema),
          },
          ...(updatedCount === 0 ? { error: '批量配置联动规则全部失败' } : {}),
          mutated: updatedCount > 0,
          ok: updatedCount > 0,
        };
      },
      name: 'batch_upsert_reactive_rules',
      parameters: {
        properties: {
          rules: {
            description: 'ReactiveRule 对象数组',
            type: 'array',
            items: { type: 'object' },
          },
        },
        required: ['rules'],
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
          const existingIds = rules.map((r) => r.id).filter(Boolean);
          return {
            data: { existingIds },
            error: `联动规则不存在: ${id}${existingIds.length > 0 ? `（请先调用 get_reactive_rules；当前规则 ID: ${existingIds.join(', ')}）` : '（当前无联动规则）'}`,
            ok: false,
          };
        }
        const [removed] = rules.splice(idx, 1);
        bridge.evaluateAllRules?.();
        bridge.pushHistory('AI 删除联动规则', true);
        return {
          data: {
            deletedId: removed.id,
            targetField: removed.targetField,
            ...getSchemaCounts(bridge.pageSchema),
          },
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
      execute(args, ctx) {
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
        commitMutationHistory(bridge, ctx, 'AI 更新页面设置');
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
