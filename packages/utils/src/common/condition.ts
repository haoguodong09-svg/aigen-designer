import type { ConditionGroup } from '@aigen-designer/types';

import { getValueByPath } from './data';

/**
 * 条件求值上下文：表单数据 + 页面状态变量 + 触发事件参数。
 * 与 doActions / reactiveRuleEngine 表达式上下文（{ event, formData, vars }）同构。
 */
export interface ConditionContext {
  /** 触发事件参数（已与动作参数/出码对齐，默认取首参 $event = eventArgs[0]） */
  $event?: unknown;
  /** 动作流水线上一步返回值 */
  $prev?: unknown;
  /** 动作流水线各具名步骤返回值映射 */
  $steps?: Record<string, unknown>;
  /** 触发事件参数（兼容旧数组或解包后的事件载荷） */
  event?: unknown;
  /** 表单数据（formData 上下文） */
  formData?: Record<string, any>;
  /** 具名表单数据映射（支持 forms.<formName>.<field> / <formName>.<field> 显式寻址） */
  forms?: Record<string, unknown>;
  /** 动作流水线上一步返回值（无 $ 别名） */
  prev?: unknown;
  /** 动作流水线各具名步骤返回值映射（无 $ 别名） */
  steps?: Record<string, unknown>;
  /** 页面状态变量（vars 上下文），条件求值支持显式 vars./$vars. 前缀及未命中 formData 时的回退读取 */
  vars?: Record<string, any>;
}

/**
 * 求值条件组（P3 运行时）：支持 AND/OR 组合与嵌套、字段比较。
 * 字段值经 getValueByPath 从 formData 提取，与公式 $formData.* 语义一致。
 * - 条件为 null/undefined 视为无限制，返回 true（动作无条件即执行，兼容旧数据）；
 * - fail-safe：结构非法或求值异常返回 false 并 console.warn，
 *   延续「单动作异常不中断动作链」的既有约定（pageManager doActions）。
 * @param condition 条件组（纯 JSON DSL）
 * @param context 求值上下文
 * @returns 是否满足条件
 */
export function evaluateCondition(
  condition: ConditionGroup | null | undefined,
  context: ConditionContext = {},
): boolean {
  // 无条件 = 不设限制
  if (condition === null || condition === undefined) {
    return true;
  }

  try {
    return evaluateGroup(condition, context);
  } catch (error) {
    console.warn('[Aigen：条件求值]异常，按不满足处理（fail-safe）', error);
    return false;
  }
}

/**
 * 递归求值条件组：AND（全部满足）/ OR（任一满足）。
 * @param group 条件组节点
 * @param context 求值上下文
 * @returns 是否满足
 */
function evaluateGroup(
  group: ConditionGroup,
  context: ConditionContext,
  depth = 0,
): boolean {
  const MAX_DEPTH = 50;
  if (depth > MAX_DEPTH) {
    console.warn('[Aigen:condition] 条件嵌套深度超过限制，中止求值');
    return false;
  }
  const { logic, items } = group;
  // 结构 fail-safe：items 缺失或非数组视为不满足
  if (!Array.isArray(items)) {
    return false;
  }

  const results = items.map((item) => {
    // 嵌套条件组：递归求值
    if (isConditionGroup(item)) {
      return evaluateGroup(item, context, depth + 1);
    }
    return evaluateItem(item, context);
  });

  return logic === 'AND' ? results.every(Boolean) : results.some(Boolean);
}

/** 类型守卫：判断条件项是否为嵌套的条件组（含 logic/items 字段） */
function isConditionGroup(item: unknown): item is ConditionGroup {
  return (
    typeof item === 'object' &&
    item !== null &&
    'logic' in item &&
    'items' in item
  );
}

/** 字段比较条件项（与 types 包 ConditionGroup 的 items 元素一致，去嵌套组） */
interface ConditionItem {
  /** 取值字段（formData 中的字段路径） */
  field: string;
  /** 比较运算符 */
  operator:
    | '!='
    | '<'
    | '<='
    | '=='
    | '>'
    | '>='
    | 'contains'
    | 'empty'
    | 'in'
    | 'notEmpty';
  /** 比较值（'empty' 等一元运算符可缺省） */
  value?: unknown;
}

function hasPath(obj: unknown, path: string): boolean {
  if (!obj || typeof obj !== 'object' || !path) return false;
  const segments = path
    .replaceAll(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean);
  let cursor: any = obj;
  for (const seg of segments) {
    if (cursor === null || cursor === undefined || typeof cursor !== 'object') {
      return false;
    }
    if (!Object.prototype.hasOwnProperty.call(cursor, seg)) {
      return false;
    }
    cursor = cursor[seg];
  }
  return true;
}

function resolveRootField(
  field: string,
  rootName: string,
  rootValue: unknown,
): { matched: boolean; value: unknown } {
  if (field === rootName) {
    return { matched: true, value: rootValue };
  }
  if (field.startsWith(`${rootName}.`)) {
    if (
      rootValue === null ||
      rootValue === undefined ||
      typeof rootValue !== 'object'
    ) {
      return { matched: true, value: undefined };
    }
    return {
      matched: true,
      value: getValueByPath(
        rootValue as object,
        field.slice(rootName.length + 1),
      ),
    };
  }
  if (field.startsWith(`${rootName}[`)) {
    if (
      rootValue === null ||
      rootValue === undefined ||
      typeof rootValue !== 'object'
    ) {
      return { matched: true, value: undefined };
    }
    return {
      matched: true,
      value: getValueByPath(rootValue as object, field.slice(rootName.length)),
    };
  }
  return { matched: false, value: undefined };
}

/**
 * 统一解析条件字段值：
 * - 显式前缀优先：$prev / prev、$steps / steps、$event / event、
 *   $vars. / vars. -> context.vars；$formData. / formData. -> context.formData；
 *   $forms. / forms. -> context.forms
 * - 当 context.forms 存在且 field 形如 `<formName>.<field>`（<formName> 命中 context.forms 自有键）时，
 *   优先从对应具名表单中读取
 * - 无前缀：优先读取 context.formData；仅当 formData 取值 !== undefined 时遮蔽 context.vars，
 *   避免 formData 中显式存在的 undefined 键误遮蔽 vars.*
 */
function resolveConditionValue(
  field: string,
  context: ConditionContext,
): unknown {
  if (!field) return undefined;
  const prevVal = context.$prev === undefined ? context.prev : context.$prev;
  const prevMatch = resolveRootField(field, '$prev', prevVal);
  if (prevMatch.matched) return prevMatch.value;
  const prevAliasMatch = resolveRootField(field, 'prev', prevVal);
  if (prevAliasMatch.matched) return prevAliasMatch.value;

  const stepsVal =
    context.$steps === undefined ? context.steps : context.$steps;
  const stepsMatch = resolveRootField(field, '$steps', stepsVal);
  if (stepsMatch.matched) return stepsMatch.value;
  const stepsAliasMatch = resolveRootField(field, 'steps', stepsVal);
  if (stepsAliasMatch.matched) return stepsAliasMatch.value;

  const eventVal =
    context.$event === undefined ? context.event : context.$event;
  const eventMatch = resolveRootField(field, '$event', eventVal);
  if (eventMatch.matched) return eventMatch.value;
  const eventAliasMatch = resolveRootField(field, 'event', eventVal);
  if (eventAliasMatch.matched) return eventAliasMatch.value;

  if (field.startsWith('$vars.')) {
    return getValueByPath(context.vars ?? {}, field.slice(6));
  }
  if (field.startsWith('vars.')) {
    return getValueByPath(context.vars ?? {}, field.slice(5));
  }
  if (field.startsWith('$formData.')) {
    return getValueByPath(context.formData ?? {}, field.slice(10));
  }
  if (field.startsWith('formData.')) {
    return getValueByPath(context.formData ?? {}, field.slice(9));
  }
  if (field.startsWith('$forms.')) {
    return getValueByPath(context.forms ?? {}, field.slice(7));
  }
  if (field.startsWith('forms.')) {
    return getValueByPath(context.forms ?? {}, field.slice(6));
  }
  if (context.forms && typeof context.forms === 'object') {
    const dotIndex = field.indexOf('.');
    if (dotIndex > 0) {
      const formName = field.slice(0, dotIndex);
      const subPath = field.slice(dotIndex + 1);
      if (
        subPath &&
        Object.prototype.hasOwnProperty.call(context.forms, formName)
      ) {
        const namedForm = context.forms[formName];
        if (namedForm && typeof namedForm === 'object') {
          return getValueByPath(namedForm, subPath);
        }
      }
    }
  }
  if (context.formData !== undefined) {
    const formVal = getValueByPath(context.formData, field);
    if (formVal !== undefined) {
      return formVal;
    }
  }
  if (context.vars && hasPath(context.vars, field)) {
    const varVal = getValueByPath(context.vars, field);
    if (varVal !== undefined) {
      return varVal;
    }
  }
  return undefined;
}

/**
 * 求值单个字段比较条件。
 * @param item 字段比较条件项
 * @param context 求值上下文
 * @returns 是否满足
 */
function evaluateItem(item: ConditionItem, context: ConditionContext): boolean {
  const { field, operator, value } = item;
  // 从 formData / vars 上下文中解析条件字段值
  const actual = resolveConditionValue(field, context);

  switch (operator) {
    case '!=': {
      // 宽松不等：与 '==' 同语义（表单控件值多为字符串，与配置值比较更符合直觉）
      // eslint-disable-next-line eqeqeq
      return actual != value;
    }
    case '<': {
      return (actual as number) < (value as number);
    }
    case '<=': {
      return (actual as number) <= (value as number);
    }
    case '==': {
      // 宽松相等：表单控件值多为字符串，与配置的数值/字符串值比较时更符合直觉
      // eslint-disable-next-line eqeqeq
      return actual == value;
    }
    case '>': {
      return (actual as number) > (value as number);
    }
    case '>=': {
      return (actual as number) >= (value as number);
    }
    case 'contains': {
      // 包含：数组包含任一候选值，或字符串包含指定文本
      if (Array.isArray(actual)) {
        const candidates = Array.isArray(value) ? value : [value];
        return candidates.some((candidate) => actual.includes(candidate));
      }
      if (typeof actual === 'string') {
        return actual.includes(String(value ?? ''));
      }
      return false;
    }
    case 'empty': {
      // 空：undefined / null / 空字符串 / 空数组
      return (
        actual === undefined ||
        actual === null ||
        actual === '' ||
        (Array.isArray(actual) && actual.length === 0)
      );
    }
    case 'in': {
      // value 为数组时直接查成员；为字符串时按逗号分隔（兼容面板简化输入）
      const candidates = Array.isArray(value)
        ? value
        : typeof value === 'string'
          ? value.split(',').map((part) => part.trim())
          : [];
      // 字段值为数组（多选等）：任一候选命中即满足（交集语义）
      if (Array.isArray(actual)) {
        return actual.some((item) => candidates.includes(item));
      }
      return candidates.includes(actual);
    }
    case 'notEmpty': {
      return !(
        actual === undefined ||
        actual === null ||
        actual === '' ||
        (Array.isArray(actual) && actual.length === 0)
      );
    }
    default: {
      console.warn('[Aigen：条件求值]未知运算符', { field, operator });
      return false;
    }
  }
}
