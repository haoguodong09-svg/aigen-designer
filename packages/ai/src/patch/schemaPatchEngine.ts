import type {
  AiSchemaPatchProposal,
  ComponentSchema,
  PageSchema,
} from '@aigen-designer/types';
import type { DiffOp } from '@aigen-designer/utils';

import {
  applyPatch,
  deepClone,
  normalizeImportedPageSchema,
} from '@aigen-designer/utils';

const DANGEROUS_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const FORM_INPUT_TYPES = new Set([
  'cascader',
  'checkbox',
  'color-picker',
  'date',
  'input',
  'number',
  'radio',
  'rate',
  'select',
  'slider',
  'switch',
  'textarea',
  'time',
  'tree-select',
  'upload-file',
  'upload-image',
]);

function normalizeSingleNode(
  node: ComponentSchema,
  warnings: string[],
): ComponentSchema {
  if (node.type === 'button' && node.props && typeof node.props === 'object') {
    const rawText = node.props.text;
    if (typeof rawText === 'string' && rawText.trim()) {
      const currentLabel = String(node.label ?? '').trim();
      if (
        !currentLabel ||
        currentLabel === '按钮' ||
        currentLabel === '提交按钮' ||
        currentLabel === 'Button'
      ) {
        node.label = rawText.trim();
      }
      delete node.props.text;
      warnings.push(
        `已将按钮 ${node.id ?? ''} 的 props.text 自动迁移到顶层 label`,
      );
    }
  }

  if (FORM_INPUT_TYPES.has(node.type)) {
    if (node.input !== true) {
      node.input = true;
    }
    if (node.props && typeof node.props === 'object') {
      if (!node.field && typeof node.props.name === 'string') {
        const liftedField = node.props.name.trim();
        if (liftedField) {
          node.field = liftedField;
        }
      }
      if (Array.isArray(node.props.rules)) {
        const existingRules = Array.isArray(node.rules) ? node.rules : [];
        node.rules =
          existingRules.length > 0 ? existingRules : node.props.rules;
        delete node.props.rules;
        warnings.push(
          `已将 ${node.type}#${node.id ?? ''} 的 props.rules 提升至顶层 rules（确保画布必填标识与校验生效）`,
        );
      }
    }
  }

  if (
    node.type === 'form' &&
    node.props &&
    typeof node.props === 'object' &&
    node.props.labelWidth !== undefined &&
    !node.props.labelLayout
  ) {
    node.props.labelLayout = 'fixed';
  }

  if (Array.isArray(node.children)) {
    node.children = normalizeAiNodeList(node.children, warnings);
  }
  if (node.slots && typeof node.slots === 'object') {
    for (const [slotName, list] of Object.entries(node.slots)) {
      if (Array.isArray(list)) {
        node.slots[slotName] = normalizeAiNodeList(list, warnings);
      }
    }
  }
  return node;
}

/**
 * 规整大模型生成的组件树：
 * - 展开设计器内部封装节点 form-item / formItem（其组件本身不渲染 children）
 * - 将按钮 props.text 迁移到顶层 label
 * - 为表单输入组件补齐 input: true 并从 props.name 回填 field
 */
export function normalizeAiNodeList(
  nodes: ComponentSchema[],
  warnings: string[] = [],
): ComponentSchema[] {
  const result: ComponentSchema[] = [];
  for (const raw of nodes) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.type === 'form-item' || raw.type === 'formItem') {
      const children = Array.isArray(raw.children) ? raw.children : [];
      if (children.length > 0) {
        const wrapperLabel =
          typeof raw.props?.label === 'string' && raw.props.label.trim()
            ? raw.props.label.trim()
            : typeof raw.label === 'string' && raw.label.trim()
              ? raw.label.trim()
              : undefined;
        const wrapperField =
          typeof raw.field === 'string' && raw.field.trim()
            ? raw.field.trim()
            : typeof raw.props?.prop === 'string' && raw.props.prop.trim()
              ? raw.props.prop.trim()
              : undefined;
        const wrapperRequired = raw.props?.required === true;

        for (const child of children) {
          if (!child || typeof child !== 'object') continue;
          const lifted = deepClone(child);
          if (
            wrapperLabel &&
            (!lifted.label ||
              lifted.label.endsWith('输入框') ||
              lifted.label.endsWith('选择'))
          ) {
            lifted.label = wrapperLabel;
          }
          if (
            wrapperField &&
            !lifted.field &&
            FORM_INPUT_TYPES.has(lifted.type)
          ) {
            lifted.field = wrapperField;
          }
          if (
            wrapperRequired &&
            FORM_INPUT_TYPES.has(lifted.type) &&
            !Array.isArray(lifted.rules)
          ) {
            lifted.rules = [
              {
                message: `${lifted.label || '该项'}不能为空`,
                required: true,
              },
            ];
          }
          result.push(normalizeSingleNode(lifted, warnings));
        }
        warnings.push(
          `已自动展开内部节点 ${raw.type}#${raw.id ?? ''}，将子控件直接挂载到父容器（避免画布空白）`,
        );
        continue;
      }
      warnings.push(
        `已跳过空的内部节点 ${raw.type}#${raw.id ?? ''}（不会渲染 children）`,
      );
      continue;
    }
    result.push(normalizeSingleNode(raw, warnings));
  }
  return result;
}

function ensureContainer(
  root: Record<string, unknown>,
  segments: string[],
  fallback: Record<string, unknown> | unknown[],
): void {
  if (segments.length === 0) return;
  let cursor: unknown = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    if (DANGEROUS_SEGMENTS.has(seg) || !cursor || typeof cursor !== 'object') {
      return;
    }
    cursor =
      Array.isArray(cursor) && /^\d+$/.test(seg)
        ? cursor[Number(seg)]
        : (cursor as Record<string, unknown>)[seg];
  }
  const last = segments[segments.length - 1];
  if (DANGEROUS_SEGMENTS.has(last) || !cursor || typeof cursor !== 'object') {
    return;
  }
  const container = cursor as Record<string, unknown>;
  if (container[last] === undefined) {
    container[last] = Array.isArray(fallback) ? [] : {};
  }
}

export type Rfc6902Op = {
  op: 'add' | 'remove' | 'replace';
  path: string;
  value?: unknown;
};

/**
 * 从模型输出中提取 JSON Patch 数组（兼容 markdown 代码块包裹）
 */
export function extractJsonPatchOps(rawText: string): Rfc6902Op[] {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('模型返回内容为空');
  }
  const fenceStart = trimmed.indexOf('```');
  let candidate = trimmed;
  if (fenceStart !== -1) {
    const contentStart = trimmed.indexOf('\n', fenceStart + 3);
    const fenceEnd =
      contentStart === -1 ? -1 : trimmed.indexOf('```', contentStart + 1);
    if (contentStart !== -1 && fenceEnd !== -1) {
      candidate = trimmed.slice(contentStart + 1, fenceEnd).trim();
    }
  }
  const parsed = JSON.parse(candidate) as unknown;
  if (!Array.isArray(parsed)) {
    throw new TypeError('JSON Patch 必须是数组');
  }

  return parsed.map((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`第 ${idx} 项不是合法的 Patch 对象`);
    }
    const obj = item as Record<string, unknown>;
    const op = obj.op;
    const path = obj.path;
    if (op !== 'add' && op !== 'remove' && op !== 'replace') {
      throw new Error(`第 ${idx} 项不支持的 op: ${String(op)}`);
    }
    if (typeof path !== 'string' || !path.startsWith('/')) {
      throw new Error(`第 ${idx} 项 path 必须是以 / 开头的 JSON Pointer`);
    }
    if (
      path
        .split('/')
        .filter(Boolean)
        .some((seg) => DANGEROUS_SEGMENTS.has(seg))
    ) {
      throw new Error(`第 ${idx} 项包含危险键名，已拒绝应用: ${path}`);
    }
    if ((op === 'add' || op === 'replace') && !('value' in obj)) {
      throw new Error(`第 ${idx} 项 ${op} 操作缺少 value 字段`);
    }
    return op === 'remove' ? { op, path } : { op, path, value: obj.value };
  });
}

/**
 * 基于既有 diff.ts 安全 applyPatch 计算变更提案（绝不污染原 Schema）
 */
export function buildSchemaPatchProposal(
  baseSchema: PageSchema,
  rawModelOutput: string,
): AiSchemaPatchProposal {
  const ops = extractJsonPatchOps(rawModelOutput);
  const prevSchema = deepClone(baseSchema);
  const draft = deepClone(baseSchema) as unknown as Record<string, unknown>;

  const adaptedOps: DiffOp[] = ops.map((item) => {
    if (item.op === 'remove') {
      return { oldValue: undefined, op: 'remove', path: item.path };
    }
    if (item.op === 'replace') {
      return {
        oldValue: undefined,
        op: 'replace',
        path: item.path,
        value: deepClone(item.value),
      };
    }
    return { op: 'add', path: item.path, value: deepClone(item.value) };
  });

  // 预补全常见缺失集合容器（如空白根节点的 children: []、vars/methods/reactiveRules），
  // 避免模型输出 "/schemas/0/children/-" 时因父节点未显式初始化而失败
  for (const op of adaptedOps) {
    if (op.op !== 'add') continue;
    const segs = op.path.slice(1).split('/');
    if (segs.length >= 2) {
      const parentKey = segs[segs.length - 2];
      if (parentKey === 'children' || parentKey === 'reactiveRules') {
        ensureContainer(draft, segs.slice(0, -1), []);
      } else if (parentKey === 'vars' || parentKey === 'methods') {
        ensureContainer(draft, segs.slice(0, -1), {});
      }
    }
  }

  applyPatch(draft, adaptedOps);

  const warnings: string[] = [];
  if ('script' in draft) {
    warnings.push('检测到已废弃的 script 字段，已自动剥离');
  }
  if (Array.isArray(draft.schemas)) {
    draft.schemas = normalizeAiNodeList(
      draft.schemas as ComponentSchema[],
      warnings,
    );
  }
  const normalized = normalizeImportedPageSchema(draft);

  const addedOps = ops.filter((o) => o.op === 'add').length;
  const removedOps = ops.filter((o) => o.op === 'remove').length;
  const replacedOps = ops.filter((o) => o.op === 'replace').length;
  const touchedPaths = Array.from(new Set(ops.map((o) => o.path))).slice(0, 20);

  return {
    diffSummary: {
      addedOps,
      removedOps,
      replacedOps,
      touchedPaths,
    },
    nextSchema: normalized,
    ops,
    prevSchema,
    status: 'pending',
    warnings,
  };
}
