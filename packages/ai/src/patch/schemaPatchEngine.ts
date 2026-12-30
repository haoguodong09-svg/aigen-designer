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
  normalizeStyleObject,
} from '@aigen-designer/utils';

const DANGEROUS_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const FORM_INPUT_TYPES = new Set([
  'cascader',
  'checkbox',
  'color-picker',
  'date',
  'date-picker',
  'input',
  'input-number',
  'number',
  'radio',
  'rate',
  'select',
  'slider',
  'switch',
  'textarea',
  'time',
  'time-picker',
  'tree-select',
  'upload-file',
  'upload-image',
]);

interface NormalizeNodeContext {
  shouldDefaultFormName: boolean;
}

function countDefaultScopeFormsInNodes(nodes: ComponentSchema[]): number {
  let count = 0;
  for (const raw of nodes) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.type === 'form') {
      const rawName =
        typeof raw.props?.name === 'string' ? raw.props.name.trim() : '';
      if (!rawName || rawName === 'default') {
        count += 1;
      }
    }
    if (Array.isArray(raw.children)) {
      count += countDefaultScopeFormsInNodes(raw.children);
    }
    if (raw.slots && typeof raw.slots === 'object') {
      for (const list of Object.values(raw.slots)) {
        if (Array.isArray(list)) {
          count += countDefaultScopeFormsInNodes(list);
        }
      }
    }
  }
  return count;
}

function normalizeSingleNode(
  node: ComponentSchema,
  warnings: string[],
  ctx: NormalizeNodeContext,
): ComponentSchema {
  if (
    node.props &&
    typeof node.props === 'object' &&
    typeof node.props.style === 'string'
  ) {
    const trimmedStyle = node.props.style.trim();
    if (trimmedStyle) {
      node.props.style = normalizeStyleObject(trimmedStyle);
    } else {
      delete node.props.style;
    }
  }

  if (node.type === 'button' && node.props && typeof node.props === 'object') {
    const rawText = node.props.text;
    if (typeof rawText === 'string' && rawText.trim()) {
      const currentLabel =
        typeof node.label === 'string' ? node.label.trim() : '';
      if (
        typeof node.label !== 'object' &&
        (!currentLabel ||
          currentLabel === '按钮' ||
          currentLabel === '提交按钮' ||
          currentLabel === 'Button')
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

  if (node.type === 'form') {
    if (
      node.props &&
      typeof node.props === 'object' &&
      node.props.labelWidth !== undefined &&
      !node.props.labelLayout
    ) {
      node.props.labelLayout = 'fixed';
    }
    // 多表单场景下自动为缺省/default 的 form 补齐 props.name = node.id，避免共享 'default' 表单作用域串数据；
    // 单表单页面保持 'default' 以完全兼容既有契约。
    if (ctx.shouldDefaultFormName && typeof node.id === 'string' && node.id) {
      const rawName =
        typeof node.props?.name === 'string' ? node.props.name.trim() : '';
      if (!rawName || rawName === 'default') {
        node.props =
          node.props && typeof node.props === 'object' ? node.props : {};
        node.props.name = node.id;
      }
    }
  }

  // 只读详情弹窗双关闭按钮零成本规整：未配置 on.ok 且 okText 与 cancelText（默认「关闭」）相同时自动 hideConfirm
  if (
    node.type === 'modal' &&
    node.props &&
    typeof node.props === 'object' &&
    node.props.footer !== false &&
    !(Array.isArray(node.slots?.footer) && node.slots.footer.length > 0) &&
    node.props.hideConfirm === undefined &&
    node.props.showOk !== false &&
    node.props.hideCancel !== true &&
    node.props.showCancel !== false &&
    !(Array.isArray(node.on?.ok) && node.on.ok.length > 0)
  ) {
    const cancelText =
      typeof node.props.cancelText === 'string' && node.props.cancelText.trim()
        ? node.props.cancelText.trim()
        : '关闭';
    const okText =
      typeof node.props.okText === 'string' && node.props.okText.trim()
        ? node.props.okText.trim()
        : '';
    if (okText && okText === cancelText) {
      node.props.hideConfirm = true;
      warnings.push(
        `已自动为只读弹窗 modal#${node.id ?? ''} 设置 props.hideConfirm=true（避免渲染两个「${cancelText}」按钮）`,
      );
    }
  }

  // 固定列表格防重叠零成本规整：补全固定列默认数值宽、scroll.x 与左侧勾选列固定对齐
  if (
    (node.type === 'table' || node.type === 'tree-table') &&
    node.props &&
    typeof node.props === 'object' &&
    Array.isArray(node.props.columns)
  ) {
    const cols = node.props.columns as Array<Record<string, unknown>>;
    let hasFixed = false;
    let hasFixedLeft = false;
    for (const col of cols) {
      if (!col || typeof col !== 'object') continue;
      if (col.fixed === 'left' || col.fixed === 'right') {
        hasFixed = true;
        if (col.fixed === 'left') hasFixedLeft = true;
        const w = col.width;
        const hasValidWidth =
          (typeof w === 'number' && Number.isFinite(w) && w > 0) ||
          (typeof w === 'string' && /^\d+(?:px)?$/.test(w.trim()));
        if (!hasValidWidth) {
          col.width =
            col.columnType === 'index' ? 64 : col.fixed === 'right' ? 160 : 140;
        }
      }
    }
    if (hasFixed) {
      const existingScroll =
        node.props.scroll &&
        typeof node.props.scroll === 'object' &&
        !Array.isArray(node.props.scroll)
          ? (node.props.scroll as Record<string, unknown>)
          : {};
      if (
        existingScroll.x === undefined ||
        existingScroll.x === null ||
        existingScroll.x === ''
      ) {
        node.props.scroll = { ...existingScroll, x: 'max-content' };
      }
      if (hasFixedLeft && node.props.rowSelectionEnabled === true) {
        const existingSel =
          node.props.rowSelectionConfig &&
          typeof node.props.rowSelectionConfig === 'object' &&
          !Array.isArray(node.props.rowSelectionConfig)
            ? (node.props.rowSelectionConfig as Record<string, unknown>)
            : {};
        const nextSel: Record<string, unknown> = { ...existingSel };
        if (nextSel.fixed === undefined || nextSel.fixed === '') {
          nextSel.fixed = 'left';
        }
        if (
          nextSel.columnWidth === undefined ||
          nextSel.columnWidth === null ||
          nextSel.columnWidth === ''
        ) {
          nextSel.columnWidth = 48;
        }
        node.props.rowSelectionConfig = nextSel;
      }
    }
  }

  if (Array.isArray(node.children)) {
    node.children = normalizeAiNodeListInternal(node.children, warnings, ctx);
  }
  if (node.slots && typeof node.slots === 'object') {
    for (const [slotName, list] of Object.entries(node.slots)) {
      if (Array.isArray(list)) {
        node.slots[slotName] = normalizeAiNodeListInternal(list, warnings, ctx);
      }
    }
  }
  return node;
}

function normalizeAiNodeListInternal(
  nodes: ComponentSchema[],
  warnings: string[],
  ctx: NormalizeNodeContext,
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
          const liftedLabel =
            typeof lifted.label === 'string' ? lifted.label : undefined;
          if (
            wrapperLabel &&
            (!lifted.label ||
              (liftedLabel !== undefined &&
                (liftedLabel.endsWith('输入框') ||
                  liftedLabel.endsWith('选择'))))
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
            const labelForMsg =
              typeof lifted.label === 'string' && lifted.label
                ? lifted.label
                : typeof lifted.label === 'number'
                  ? String(lifted.label)
                  : '该项';
            lifted.rules = [
              {
                message: `${labelForMsg}不能为空`,
                required: true,
              },
            ];
          }
          result.push(normalizeSingleNode(lifted, warnings, ctx));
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
    result.push(normalizeSingleNode(raw, warnings, ctx));
  }
  return result;
}

/**
 * 规整大模型生成的组件树：
 * - 展开设计器内部封装节点 form-item / formItem（其组件本身不渲染 children）
 * - 将按钮 props.text 迁移到顶层 label
 * - 为表单输入组件补齐 input: true 并从 props.name 回填 field
 * - 多表单页面自动补齐缺省 form.props.name；规整只读弹窗双关闭按钮与固定列表格安全默认值
 */
export function normalizeAiNodeList(
  nodes: ComponentSchema[],
  warnings: string[] = [],
  options?: { existingDefaultFormCount?: number },
): ComponentSchema[] {
  const defaultScopeForms =
    (options?.existingDefaultFormCount ?? 0) +
    countDefaultScopeFormsInNodes(nodes);
  return normalizeAiNodeListInternal(nodes, warnings, {
    shouldDefaultFormName: defaultScopeForms >= 2,
  });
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
