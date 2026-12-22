import type {
  ComponentConfigModel,
  ComponentSchema,
  PageSchema,
} from '@aigen-designer/types';

import { normalizeImportedPageSchema } from '@aigen-designer/utils';

const VALID_ACTION_TYPES = new Set([
  'api',
  'component',
  'custom',
  'event',
  'navigate',
  'public',
]);

const HALLUCINATED_THIS_API_RE =
  /\bthis\.\$(form|message|notification|refs)\b/g;
const THIS_STATE_VAR_RE = /\bthis\.state\.([A-Za-z_$][\w$]*)\b/g;
const THIS_FIND_SINGLE_ARG_RE =
  /\bthis\.(find|findInstance|findAll|findInstanceAll)\(\s*(['"])([^'"]+)\2\s*\)/g;
const THIS_FIND_PROPS_NAME_RE =
  /\bthis\.(find|findInstance)\(\s*(['"])([^'"]+)\2\s*,\s*(['"])props\.name\4\s*\)/g;
const THIS_FIND_INSTANCE_METHOD_RE =
  /\bthis\.findInstance\([^)]*\)\s*(?:\?\.)?\.(getData|setData|validate|resetData|setValue|getValue)\s*\(/g;
const VALID_REACTIVE_EFFECT_KEYS = new Set([
  'computedValue',
  'disabled',
  'hidden',
  'options',
  'readonly',
  'required',
]);
const MUSTACHE_RE = /\{\{[\s\S]+\}\}/;
const JS_EXPR_VARS_REF_RE = /\bvars\.([A-Za-z_$][\w$]*)\b/g;
const DEFAULT_PLACEHOLDER_TAG_LABELS = new Set(['标签', '状态标签']);
const DEFAULT_PLACEHOLDER_MODAL_TITLES = new Set(['对话框', '弹窗', '模态框']);
const BARE_TABLE_ROW_ARG_RE =
  /^(?:row|record|rowIndex|text)(?:\.[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)?$/;
const COMMON_QUERY_FIELD_NAMES = new Set([
  'category',
  'faultType',
  'keyword',
  'name',
  'priority',
  'q',
  'query',
  'search',
  'status',
  'type',
]);

function isJSExpressionObj(
  val: unknown,
): val is { type: 'JSExpression'; value: string } {
  return (
    Boolean(val) &&
    typeof val === 'object' &&
    !Array.isArray(val) &&
    (val as Record<string, unknown>).type === 'JSExpression' &&
    typeof (val as Record<string, unknown>).value === 'string'
  );
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

/**
 * 写后自检钩子（Workspace Verifier）：
 * 自动检查 Schema 结构合法性、重复 ID、约束白名单、废弃 script 字段、
 * 事件绑定协议（node.on vs node.events）、方法体幻觉 API（this.$form 等）、
 * 悬挂联动规则及业务可运行语义契约（嵌套 {{ }}、未声明 vars、占位文本、
 * descriptions span、modal 可达性、table 分页闭环、number 钳制冲突）。
 */
export function verifyWorkspaceSchema(
  schema: PageSchema,
  getComponentConfig: (type: string) => ComponentConfigModel | undefined,
): string[] {
  const warnings: string[] = [];

  if ('script' in (schema as unknown as Record<string, unknown>)) {
    warnings.push('检测到已废弃的 script 字段，请迁入 methods');
  }

  try {
    normalizeImportedPageSchema(schema);
  } catch (error) {
    warnings.push(
      `Schema 规范化校验失败: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const methodsMap = schema.methods ?? {};
  const methodNames = new Set(Object.keys(methodsMap));
  const declaredVarNames = new Set(Object.keys(schema.vars ?? {}));

  for (const [name, def] of Object.entries(methodsMap)) {
    if (!def || def.type !== 'JSFunction' || typeof def.value !== 'string') {
      continue;
    }
    const hits = new Set<string>();
    for (const match of def.value.matchAll(HALLUCINATED_THIS_API_RE)) {
      hits.add(`this.$${match[1]}`);
    }
    if (hits.size > 0) {
      warnings.push(
        `方法 ${name} 调用了运行时不存在的上下文 API（${[...hits].join(', ')}），请改用 this.find(id) 操作表单/组件实例`,
      );
    }
    const wrongStateVars = new Set<string>();
    for (const match of def.value.matchAll(THIS_STATE_VAR_RE)) {
      if (declaredVarNames.has(match[1])) {
        wrongStateVars.add(match[1]);
      }
    }
    if (wrongStateVars.size > 0) {
      warnings.push(
        `方法 ${name} 通过 this.state 访问了页面变量（${[...wrongStateVars].join(', ')}）；this.state 指向全局非响应式对象，请改用 this.setVar/this.getVar 或 this.vars.xxx`,
      );
    }
  }

  const seenIds = new Set<string>();
  const nameToIds = new Map<string, string[]>();
  const fields = new Set<string>();
  const modalNodes: ComponentSchema[] = [];
  const paginationChangeMethods = new Set<string>();
  const queryForms: Array<{
    fields: string[];
    id: string;
    name: string;
    varsBoundFields: Set<string>;
  }> = [];
  const allActionRefs = new Set<string>();
  const allMethodCode = Object.values(methodsMap)
    .filter((d) => d && d.type === 'JSFunction' && typeof d.value === 'string')
    .map((d) => d.value)
    .join('\n');

  const verifyNodeEvents = (node: ComponentSchema, insideTableSlot = false) => {
    const nodeLabel = `${node.type}#${node.id ?? '?'}`;

    if ('events' in (node as unknown as Record<string, unknown>)) {
      warnings.push(
        `节点 ${nodeLabel} 使用了无效的 events 字段，运行时只监听 node.on，请改为 on: { [eventName]: [{ type: "custom", methodName: "..." }] }`,
      );
    }

    if (node.on && typeof node.on === 'object') {
      for (const [eventName, actions] of Object.entries(node.on)) {
        if (!Array.isArray(actions)) {
          warnings.push(
            `节点 ${nodeLabel} 的 on.${eventName} 必须是动作数组 ActionsModel[]`,
          );
          continue;
        }
        for (const action of actions) {
          if (!action || typeof action !== 'object') {
            warnings.push(
              `节点 ${nodeLabel} 的 on.${eventName} 存在非对象动作项`,
            );
            continue;
          }
          if (!VALID_ACTION_TYPES.has(String(action.type ?? ''))) {
            warnings.push(
              `节点 ${nodeLabel} 的 on.${eventName} 使用了无效动作 type "${String(action.type ?? '')}"（合法值: component/custom/public/api/event/navigate）`,
            );
            continue;
          }
          if (action.type === 'component') {
            const target = action.componentId || action.target;
            if (target) allActionRefs.add(String(target));
          }
          if (action.type === 'custom') {
            if (!action.methodName) {
              warnings.push(
                `节点 ${nodeLabel} 的 on.${eventName} 缺少 custom 动作的 methodName`,
              );
            } else if (!methodNames.has(action.methodName)) {
              warnings.push(
                `节点 ${nodeLabel} 的 on.${eventName} 引用了不存在的方法: ${action.methodName}`,
              );
            }
          }
          // 语义契约 7：表格插槽动作误将行变量写成裸字符串（如 args: ["row"]）
          if (
            insideTableSlot &&
            action.args !== undefined &&
            action.args !== null
          ) {
            let parsedArgs: unknown[] = [];
            if (Array.isArray(action.args)) {
              parsedArgs = action.args;
            } else if (typeof action.args === 'string') {
              try {
                const maybe = JSON.parse(action.args) as unknown;
                if (Array.isArray(maybe)) parsedArgs = maybe;
              } catch {
                // ignore invalid json here
              }
            }
            for (const [argIdx, argVal] of parsedArgs.entries()) {
              if (
                typeof argVal === 'string' &&
                BARE_TABLE_ROW_ARG_RE.test(argVal.trim())
              ) {
                const token = argVal.trim();
                warnings.push(
                  `表格插槽节点 ${nodeLabel} 的 on.${eventName} 参数 args[${argIdx}] 为裸字符串 "${token}"（不会按行数据求值），请改为 { "type": "JSExpression", "value": "${token}" }`,
                );
              }
            }
          }
        }
      }
    }
  };

  const walk = (
    node: ComponentSchema,
    parent: ComponentSchema | null,
    insideTableSlot = false,
  ) => {
    if (!node || !node.type) {
      warnings.push('存在缺少 type 的组件节点');
      return;
    }
    if (node.type === 'form-item' || node.type === 'formItem') {
      warnings.push(
        `检测到内部封装组件 ${node.type}#${node.id ?? '?'}：它不会渲染 children，请改为将输入控件直接放入 form.children`,
      );
    }
    if (
      node.type === 'date' &&
      (node.props?.type === 'datetime' || node.props?.type === 'datetimerange')
    ) {
      warnings.push(
        `节点 ${node.type}#${node.id ?? '?'} 使用了 props.type="${String(node.props.type)}"，请优先改为 props.type="date"（或 "daterange"）并配合 props.showTime=true`,
      );
    }
    if (node.id) {
      if (seenIds.has(node.id)) {
        warnings.push(`存在重复节点 ID: ${node.id}`);
      }
      seenIds.add(node.id);
      const rawName =
        typeof node.props?.name === 'string' && node.props.name.trim()
          ? node.props.name.trim()
          : typeof node.name === 'string' && node.name.trim()
            ? node.name.trim()
            : undefined;
      if (rawName) {
        const list = nameToIds.get(rawName) ?? [];
        list.push(node.id);
        nameToIds.set(rawName, list);
      }
    }
    if (node.field) fields.add(node.field);

    verifyNodeEvents(node, insideTableSlot);

    // 递归检查属性/数组中是否存在无效 {{ }} 模板或引用未声明的 vars.xxx
    const checkExpressionsRecursively = (fieldPath: string, value: unknown) => {
      if (typeof value === 'string') {
        if (MUSTACHE_RE.test(value)) {
          warnings.push(
            `节点 ${node.type}#${node.id ?? '?'} 的 ${fieldPath} 使用了无效的 Vue 插值语法 "{{ ... }}"，设计器不会求值，请改为 { type: "JSExpression", value: "..." }（页面变量用 vars.xxx）`,
          );
        }
        return;
      }
      if (isJSExpressionObj(value)) {
        if (declaredVarNames.size > 0) {
          for (const m of value.value.matchAll(JS_EXPR_VARS_REF_RE)) {
            const varName = m[1];
            if (!declaredVarNames.has(varName)) {
              warnings.push(
                `节点 ${node.type}#${node.id ?? '?'} 的 ${fieldPath} 引用了未声明的页面变量 vars.${varName}`,
              );
            }
          }
        }
        return;
      }
      if (Array.isArray(value)) {
        value.forEach((item, idx) =>
          checkExpressionsRecursively(`${fieldPath}[${idx}]`, item),
        );
        return;
      }
      if (isPlainObject(value)) {
        for (const [k, v] of Object.entries(value)) {
          checkExpressionsRecursively(`${fieldPath}.${k}`, v);
        }
      }
    };
    checkExpressionsRecursively('label', node.label);
    if (node.props && typeof node.props === 'object') {
      for (const [propKey, propVal] of Object.entries(node.props)) {
        checkExpressionsRecursively(`props.${propKey}`, propVal);
      }
    }

    // 语义契约 1：heading / p / 表格内 tag 遗留默认占位文本
    if (node.type === 'heading') {
      const textVal = node.props?.text;
      if (
        (textVal === '标题文本' || textVal === undefined || textVal === '') &&
        (!node.label || node.label === '标题')
      ) {
        warnings.push(
          `节点 heading#${node.id ?? '?'} 仍保留默认占位文案 "标题文本"，请将业务标题写入 props.text`,
        );
      }
    }
    if (node.type === 'p') {
      const textVal = node.props?.text;
      if (
        (textVal === '这是一段文本内容' ||
          textVal === undefined ||
          textVal === '') &&
        (!node.label || node.label === '段落')
      ) {
        warnings.push(
          `节点 p#${node.id ?? '?'} 仍保留默认占位文案 "这是一段文本内容"，请将实际内容写入 props.text`,
        );
      }
    }
    if (
      node.type === 'tag' &&
      insideTableSlot &&
      typeof node.label === 'string' &&
      DEFAULT_PLACEHOLDER_TAG_LABELS.has(node.label.trim())
    ) {
      warnings.push(
        `表格插槽内 tag#${node.id ?? '?'} 的 label 仍为静态占位 "${node.label}"，请改为 JSExpression 绑定 row 字段值`,
      );
    }

    // 语义契约 1.5：alert 提示文案缺失（空 message 且无 description，或仅放在 children 中）
    if (node.type === 'alert') {
      const msgVal = node.props?.message;
      const descVal = node.props?.description;
      const hasMsg =
        isJSExpressionObj(msgVal) ||
        (typeof msgVal === 'string' && msgVal.trim() !== '') ||
        (msgVal !== undefined && msgVal !== null && typeof msgVal !== 'string');
      const hasDesc =
        isJSExpressionObj(descVal) ||
        (typeof descVal === 'string' && descVal.trim() !== '');
      if (!hasMsg && !hasDesc) {
        const hasChildren =
          Array.isArray(node.children) && node.children.length > 0;
        warnings.push(
          hasChildren
            ? `提示条 alert#${node.id ?? '?'} 的 props.message 为空且把内容放在了 children 中，请将提示文案写入 props.message`
            : `提示条 alert#${node.id ?? '?'} 缺少 props.message 与 props.description 文案`,
        );
      }
    }

    // 语义契约 2：descriptions 行 span 累加与 column 一致性
    if (
      node.type === 'descriptions' &&
      Array.isArray(node.props?.items) &&
      typeof node.props?.column === 'number' &&
      node.props.column > 0
    ) {
      const colCount = node.props.column;
      let lineSpan = 0;
      for (const [idx, rawItem] of (node.props.items as unknown[]).entries()) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const itemSpan =
          typeof (rawItem as Record<string, unknown>).span === 'number'
            ? Number((rawItem as Record<string, unknown>).span)
            : 1;
        if (itemSpan > colCount) {
          warnings.push(
            `描述列表 descriptions#${node.id ?? '?'} 的 items[${idx}].span (${itemSpan}) 超过 column (${colCount})`,
          );
          lineSpan = 0;
          continue;
        }
        lineSpan += itemSpan;
        if (lineSpan > colCount) {
          warnings.push(
            `描述列表 descriptions#${node.id ?? '?'} 第 items[${idx}] 项导致行 span 之和 (${lineSpan}) 超过 column (${colCount})`,
          );
          lineSpan = itemSpan;
        } else if (lineSpan === colCount) {
          lineSpan = 0;
        }
      }
      if (lineSpan !== 0) {
        warnings.push(
          `描述列表 descriptions#${node.id ?? '?'} 末行 span 之和 (${lineSpan}) 未对齐 column (${colCount})`,
        );
      }
    }

    // 语义契约 3：table 分页闭环（设置受控 total 但缺少 on.change 事件）
    if (node.type === 'table' && node.props?.pagination !== false) {
      const pagCfg = node.props?.paginationConfig;
      const hasTotal =
        pagCfg && typeof pagCfg === 'object' && pagCfg.total !== undefined;
      const hasChangeEvent =
        Array.isArray(node.on?.change) && node.on.change.length > 0;
      if (hasTotal && !hasChangeEvent) {
        warnings.push(
          `表格 table#${node.id ?? '?'} 配置了 paginationConfig.total，但缺少 on.change 事件处理（会导致翻页高亮变化但数据未切片）`,
        );
      }
    }

    // 语义契约 4：number 硬性 min/max 钳制与校验规则冲突
    if (node.type === 'number' && Array.isArray(node.rules)) {
      const hasHardBound =
        typeof node.props?.max === 'number' ||
        typeof node.props?.min === 'number';
      const hasRangeRule = node.rules.some(
        (r) =>
          r &&
          (typeof r.max === 'number' ||
            typeof r.min === 'number' ||
            r.validator),
      );
      if (hasHardBound && hasRangeRule) {
        warnings.push(
          `数字框 number#${node.id ?? '?'} 同时配置了 props.min/max 与范围校验 rules，失焦会自动钳制导致校验提示不可达；如需展示越界错误提示请移除 props.min/max`,
        );
      }
    }

    // 收集独立 pagination 节点 on.change 绑定的自定义方法，用于参数签名契约检查
    if (node.type === 'pagination' && Array.isArray(node.on?.change)) {
      for (const act of node.on.change) {
        if (
          act &&
          act.type === 'custom' &&
          typeof act.methodName === 'string'
        ) {
          paginationChangeMethods.add(act.methodName);
        }
      }
    }

    // 收集 modal 节点用于全局可达性与重复标题/占位标题校验
    if (node.type === 'modal' && node.id) {
      modalNodes.push(node);
    }

    // 收集查询区 inline form 及其字段，用于检测 query form 与 vars 过滤状态断裂（V7-P1-01）
    if (
      node.type === 'form' &&
      node.id &&
      (node.props?.layout === 'inline' ||
        /query|search|filter/i.test(
          `${node.id} ${String(node.props?.name ?? '')}`,
        )) &&
      Array.isArray(node.children)
    ) {
      const formFields: string[] = [];
      const varsBoundFields = new Set<string>();
      const collectFields = (list: ComponentSchema[]) => {
        for (const ch of list) {
          if (!ch) continue;
          if (ch.input && typeof ch.field === 'string' && ch.field.trim()) {
            const fname = ch.field.trim();
            formFields.push(fname);
            const hasValueExpr = isJSExpressionObj(ch.props?.value);
            const hasChangeAction =
              Array.isArray(ch.on?.change) && ch.on.change.length > 0;
            if (hasValueExpr && hasChangeAction) {
              varsBoundFields.add(fname);
            }
          }
          if (Array.isArray(ch.children)) collectFields(ch.children);
        }
      };
      collectFields(node.children);
      if (
        formFields.some(
          (f) => COMMON_QUERY_FIELD_NAMES.has(f) || /filter|keyword/i.test(f),
        )
      ) {
        queryForms.push({
          fields: formFields,
          id: node.id,
          name: String(node.props?.name ?? ''),
          varsBoundFields,
        });
      }
    }

    if (parent) {
      const parentCfg = getComponentConfig(parent.type);
      const childCfg = getComponentConfig(node.type);
      const childWL = parentCfg?.editConstraints?.childWhitelist;
      if (childWL?.length && !childWL.includes(node.type)) {
        warnings.push(
          `组件 ${node.type}#${node.id ?? '?'} 不在父容器 ${parent.type} 的 childWhitelist 内`,
        );
      }
      const parentWL = childCfg?.editConstraints?.parentWhitelist;
      if (parentWL?.length && !parentWL.includes(parent.type)) {
        warnings.push(
          `组件 ${node.type}#${node.id ?? '?'} 不允许放置在父容器 ${parent.type} 内`,
        );
      }
    }

    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child, node, insideTableSlot);
    }
    if (node.slots) {
      const nextInsideTableSlot = insideTableSlot || node.type === 'table';
      for (const list of Object.values(node.slots)) {
        if (Array.isArray(list)) {
          for (const child of list) walk(child, node, nextInsideTableSlot);
        }
      }
    }
  };

  for (const root of schema.schemas ?? []) {
    walk(root, null);
  }

  for (const rule of schema.reactiveRules ?? []) {
    if (
      rule.targetField &&
      !fields.has(rule.targetField) &&
      !seenIds.has(rule.targetField)
    ) {
      warnings.push(
        `联动规则 ${rule.id} 指向了不存在的目标字段/ID: ${rule.targetField}`,
      );
    }
    const rawRule = rule as unknown as Record<string, unknown>;
    if (rawRule.condition !== undefined) {
      const cond = rawRule.condition as Record<string, unknown>;
      if (
        !cond ||
        typeof cond !== 'object' ||
        Array.isArray(cond) ||
        !Array.isArray(cond.items)
      ) {
        warnings.push(
          `联动规则 ${rule.id} 的 condition 格式非法，必须为 { logic: "AND"|"OR", items: [{ field, operator, value? }] }`,
        );
      }
    }
    for (const key of ['effects', 'elseEffects'] as const) {
      const val = rawRule[key];
      if (val === undefined) continue;
      if (Array.isArray(val) || typeof val !== 'object' || val === null) {
        warnings.push(
          `联动规则 ${rule.id} 的 ${key} 必须是普通对象（如 { hidden: false, required: true }），不能是数组`,
        );
        continue;
      }
      for (const effKey of Object.keys(val as Record<string, unknown>)) {
        if (!VALID_REACTIVE_EFFECT_KEYS.has(effKey)) {
          warnings.push(
            `联动规则 ${rule.id} 的 ${key} 包含非法键 "${effKey}"（请使用 hidden/disabled/readonly/required/computedValue/options）`,
          );
        }
      }
    }
  }

  for (const [name, def] of Object.entries(methodsMap)) {
    if (!def || def.type !== 'JSFunction' || typeof def.value !== 'string') {
      continue;
    }
    for (const match of def.value.matchAll(THIS_FIND_SINGLE_ARG_RE)) {
      const fnName = match[1];
      const target = match[3];
      if (seenIds.has(target)) continue;
      const mappedIds = nameToIds.get(target);
      if (mappedIds?.length) {
        warnings.push(
          `方法 ${name} 的 this.${fnName}("${target}") 传入的是 props.name 而非节点 id，请改为 this.find("${mappedIds[0]}") 或 this.find("${target}", "props.name")`,
        );
      } else {
        warnings.push(
          `方法 ${name} 的 this.${fnName}("${target}") 未匹配到任何节点 id`,
        );
      }
    }
    for (const match of def.value.matchAll(THIS_FIND_PROPS_NAME_RE)) {
      const fnName = match[1];
      const target = match[3];
      if (nameToIds.has(target)) continue;
      if (seenIds.has(target)) {
        warnings.push(
          `方法 ${name} 的 this.${fnName}("${target}", "props.name") 未匹配到 props.name（它是节点 id），请改为 this.find("${target}")`,
        );
      } else {
        warnings.push(
          `方法 ${name} 的 this.${fnName}("${target}", "props.name") 未匹配到任何表单 props.name`,
        );
      }
    }
    for (const match of def.value.matchAll(THIS_FIND_INSTANCE_METHOD_RE)) {
      warnings.push(
        `方法 ${name} 在 this.findInstance(...) 上直接调用了 .${match[1]}()；findInstance 返回的是原始 Vue 实例而非 exposed 代理，请改用 this.find(id)`,
      );
    }
  }

  for (const modal of modalNodes) {
    const modalId = modal.id;
    if (!modalId) continue;
    const hasDynamicVisibility =
      isJSExpressionObj(modal.props?.open) ||
      isJSExpressionObj(modal.props?.visible) ||
      isJSExpressionObj(modal.props?.modelValue) ||
      Boolean(modal.props?.defaultOpen);
    const hasComponentAction = allActionRefs.has(modalId);
    const hasMethodRef = allMethodCode.includes(modalId);
    if (!hasDynamicVisibility && !hasComponentAction && !hasMethodRef) {
      warnings.push(
        `弹窗 modal#${modalId} 未绑定动态 open/modelValue 且未被任何动作或方法调用（.open()/.toggle()），点击按钮将无法打开`,
      );
    }

    // 语义契约 9：业务弹窗仍保留默认占位标题（"模态框" / "对话框" / "弹窗"）
    const isDynamicTitle =
      isJSExpressionObj(modal.label) || isJSExpressionObj(modal.props?.title);
    const rawModalTitle =
      typeof modal.label === 'string' && modal.label.trim()
        ? modal.label.trim()
        : typeof modal.props?.title === 'string'
          ? modal.props.title.trim()
          : '';
    if (
      !isDynamicTitle &&
      (!rawModalTitle || DEFAULT_PLACEHOLDER_MODAL_TITLES.has(rawModalTitle))
    ) {
      warnings.push(
        `弹窗 modal#${modalId} 的标题仍为默认占位 "${rawModalTitle || '空'}"，请改为业务标题或动态 JSExpression（如 vars.formMode === 'edit' ? '编辑' : '新增'）`,
      );
    }

    // 语义契约 6：弹窗标题与正文顶部直接子节点标题重复
    if (rawModalTitle && Array.isArray(modal.children)) {
      const normalizedModalTitle = rawModalTitle.replaceAll(/\s+/g, '');
      for (const child of modal.children) {
        if (!child) continue;
        const childTitle =
          child.type === 'heading' && typeof child.props?.text === 'string'
            ? child.props.text.trim()
            : child.type === 'descriptions' &&
                typeof child.props?.title === 'string'
              ? child.props.title.trim()
              : '';
        if (
          childTitle &&
          childTitle.replaceAll(/\s+/g, '') === normalizedModalTitle
        ) {
          warnings.push(
            `弹窗 modal#${modalId} 的标题 "${rawModalTitle}" 与内部 ${child.type}#${child.id ?? '?'} 标题重复，建议仅保留一处标题`,
          );
          break;
        }
      }
    }
  }

  // 语义契约 5：独立 pagination 组件 on.change 回调参数签名错配检测
  for (const methodName of paginationChangeMethods) {
    const def = methodsMap[methodName];
    if (!def || def.type !== 'JSFunction' || typeof def.value !== 'string') {
      continue;
    }
    const sigMatch = def.value.match(
      /function\s*(?:[A-Z_$][\w$]*\s*)?\(\s*([A-Z_$][\w$]*)/i,
    );
    const firstParam = sigMatch?.[1];
    if (!firstParam) continue;
    const escapedParam = firstParam.replaceAll(
      /[.*+?^${}()|[\]\\]/g,
      String.raw`\$&`,
    );
    const readsPaginationObj = new RegExp(
      `\\b${escapedParam}\\s*(?:\\?\\.)?\\.(?:current|pageSize)\\b`,
    ).test(def.value);
    const checksNumberType = new RegExp(
      `typeof\\s+${escapedParam}\\s*===\\s*['"]number['"]`,
    ).test(def.value);
    if (readsPaginationObj && !checksNumberType) {
      warnings.push(
        `独立分页 pagination 的 on.change 方法 ${methodName}(${firstParam}) 按对象读取了 .current/.pageSize，但独立分页实际传入 (page, pageSize) 两个数字，请改为 function ${methodName}(page, pageSize) 或先判断 typeof ${firstParam} === 'number'`,
      );
    }
  }

  // 语义契约 8：查询表单 field 状态与 vars 过滤/重置方法断链检测（V7-P1-01）
  for (const qf of queryForms) {
    const unboundFields = qf.fields.filter((f) => !qf.varsBoundFields.has(f));
    if (unboundFields.length === 0) continue;
    const refsQueryForm =
      allMethodCode.includes(qf.id) ||
      Boolean(qf.name && allMethodCode.includes(qf.name));
    for (const [mName, def] of Object.entries(methodsMap)) {
      if (!def || def.type !== 'JSFunction' || typeof def.value !== 'string') {
        continue;
      }
      if (/search|query|filter/i.test(mName)) {
        const readsFormData = /\.getData\s*\(/.test(def.value);
        const readsMatchingVar = unboundFields.some((f) =>
          new RegExp(`\\bthis\\.vars\\.${f}(?:Filter)?\\b`).test(def.value),
        );
        if (readsMatchingVar && !readsFormData) {
          warnings.push(
            `查询方法 ${mName} 直接读取 this.vars.*，但查询表单 form#${qf.id} 字段（${unboundFields.join(', ')}）未绑定到 vars 且方法未调用 getData()，会导致查询不生效`,
          );
        }
      }
      if (
        /reset/i.test(mName) &&
        /query|search|filter/i.test(def.value + mName)
      ) {
        const resetsForm =
          /\.resetData\s*\(/.test(def.value) ||
          /\.setData\s*\(/.test(def.value);
        if (!resetsForm && !refsQueryForm) {
          warnings.push(
            `重置方法 ${mName} 未调用查询表单 form#${qf.id} 的 resetData()/setData()，会导致重置后输入框仍保留旧值`,
          );
        } else if (
          !resetsForm &&
          unboundFields.some((f) =>
            new RegExp(`\\bthis\\.vars\\.${f}(?:Filter)?\\s*=`).test(def.value),
          )
        ) {
          warnings.push(
            `重置方法 ${mName} 仅清空了 this.vars.*，未调用查询表单 form#${qf.id} 的 resetData()/setData()，会导致重置后输入框仍保留旧值`,
          );
        }
      }
    }
  }

  // 语义契约 10：派生变量完整性与刷新闭环检测（spell / 裸变量引用 / 环依赖 / 漏调刷新）
  const rawVarsMap = (schema.vars ?? {}) as Record<string, unknown>;
  const hasGetterVar = (name: string): boolean => {
    const def = rawVarsMap[name];
    return Boolean(
      def &&
        typeof def === 'object' &&
        (def as Record<string, unknown>).accessor &&
        typeof (def as Record<string, unknown>).accessor === 'object' &&
        Boolean(
          ((def as Record<string, unknown>).accessor as Record<string, unknown>)
            .getter,
        ),
    );
  };
  const varDeps = new Map<string, string[]>();
  for (const [varName, rawDef] of Object.entries(rawVarsMap)) {
    if (!rawDef || typeof rawDef !== 'object' || Array.isArray(rawDef))
      continue;
    const obj = rawDef as Record<string, unknown>;
    if ('spell' in obj) {
      warnings.push(
        `变量 vars.${varName} 包含非标准 spell 字段（运行时不会执行 spell），请改用普通初值 + refreshTable() 方法，或使用 accessor.getter`,
      );
    }
    const exprObj = isJSExpressionObj(obj)
      ? obj
      : isJSExpressionObj(obj.defaultValue)
        ? obj.defaultValue
        : null;
    if (exprObj) {
      const stripped = exprObj.value.replaceAll(
        /(['"`])(?:\\.|(?!\1)[^\\])*\1/g,
        '""',
      );
      const bareHits = new Set<string>();
      for (const candidate of declaredVarNames) {
        if (candidate === varName) continue;
        // 排除 vars.xxx / obj.xxx / xxx: 等非裸变量引用
        const bareRe = new RegExp(`(?<![.\\w$])${candidate}(?!\\s*[:\\w$])`);
        const prefixedRe = new RegExp(`(?<![.\\w$])vars\\.${candidate}\\b`);
        if (bareRe.test(stripped) && !prefixedRe.test(stripped)) {
          bareHits.add(candidate);
        }
      }
      if (bareHits.size > 0) {
        warnings.push(
          `变量 vars.${varName} 的 JSExpression "${exprObj.value.slice(0, 60)}" 直接使用了裸标识符（${[...bareHits].join(', ')}），表达式作用域需加 vars. 前缀或改用普通初值 + refreshTable()`,
        );
      }
      const deps: string[] = [];
      for (const m of stripped.matchAll(JS_EXPR_VARS_REF_RE)) {
        const dep = m[1];
        if (dep && dep !== varName && declaredVarNames.has(dep)) {
          deps.push(dep);
        }
      }
      varDeps.set(varName, deps);
    }
  }
  // 检测 JSExpression 变量循环依赖
  const visitState = new Map<string, 1 | 2>();
  const detectCycle = (node: string, stack: string[]): boolean => {
    const st = visitState.get(node);
    if (st === 1) {
      warnings.push(
        `页面变量存在 JSExpression 循环依赖：${stack.slice(stack.indexOf(node)).join(' -> ')} -> ${node}`,
      );
      return true;
    }
    if (st === 2) return false;
    visitState.set(node, 1);
    for (const dep of varDeps.get(node) ?? []) {
      if (detectCycle(dep, [...stack, node])) return true;
    }
    visitState.set(node, 2);
    return false;
  };
  for (const vKey of varDeps.keys()) {
    if (!visitState.has(vKey)) detectCycle(vKey, []);
  }
  // 若 tableData / filteredData 不是 getter，检测查询/重置/翻页方法是否调用了刷新/重算逻辑
  const listUsesNonReactiveVars =
    ('tableData' in rawVarsMap && !hasGetterVar('tableData')) ||
    ('filteredData' in rawVarsMap && !hasGetterVar('filteredData'));
  if (listUsesNonReactiveVars) {
    for (const [mName, def] of Object.entries(methodsMap)) {
      if (!def || def.type !== 'JSFunction' || typeof def.value !== 'string') {
        continue;
      }
      if (
        !/^(?:onSearch|onReset|onPageChange|handleQuery|handleReset|handlePageChange|onTablePaginationChange)$/i.test(
          mName,
        )
      ) {
        continue;
      }
      const mutatesListVar =
        /\bthis\.vars\.(?:tableData|filteredData)\s*=/.test(def.value);
      const callsRefresh =
        /\bthis\.(?:refresh|applyFilter|load|fetch|updateTable|slice|recompute)\w*\s*\(/i.test(
          def.value,
        );
      if (!mutatesListVar && !callsRefresh) {
        warnings.push(
          `方法 ${mName} 仅修改筛选/分页变量，未直接更新 vars.tableData/filteredData 且未调用 refreshTable()/applyFilter()，会导致视图不刷新`,
        );
      }
    }
  }

  return warnings.slice(0, 12);
}
