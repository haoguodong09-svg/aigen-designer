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

/**
 * 写后自检钩子（Workspace Verifier）：
 * 自动检查 Schema 结构合法性、重复 ID、约束白名单、废弃 script 字段、
 * 事件绑定协议（node.on vs node.events）、方法体幻觉 API（this.$form 等）及悬挂联动规则，
 * 发现警告时反馈给 Agent 进行有限次自修复。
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

  const verifyNodeEvents = (node: ComponentSchema) => {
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
        }
      }
    }
  };

  const walk = (node: ComponentSchema, parent: ComponentSchema | null) => {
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

    verifyNodeEvents(node);

    const checkMustache = (fieldPath: string, value: unknown) => {
      if (typeof value === 'string' && MUSTACHE_RE.test(value)) {
        warnings.push(
          `节点 ${node.type}#${node.id ?? '?'} 的 ${fieldPath} 使用了无效的 Vue 插值语法 "{{ ... }}"，设计器不会求值，请改为 { type: "JSExpression", value: "..." }（页面变量用 vars.xxx）`,
        );
      }
    };
    checkMustache('label', node.label);
    if (node.props && typeof node.props === 'object') {
      for (const [propKey, propVal] of Object.entries(node.props)) {
        checkMustache(`props.${propKey}`, propVal);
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
      for (const child of node.children) walk(child, node);
    }
    if (node.slots) {
      for (const list of Object.values(node.slots)) {
        if (Array.isArray(list)) {
          for (const child of list) walk(child, node);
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

  return warnings.slice(0, 12);
}
