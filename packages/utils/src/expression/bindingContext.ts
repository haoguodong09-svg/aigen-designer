import type { FormulaContext } from '../formula/formulaEngine';

import { FormulaEngine } from '../formula/formulaEngine';

export interface PropBindingScope {
  $event?: unknown;
  $forms?: Record<string, unknown>;
  event?: unknown;
  formData: Record<string, unknown>;
  forms: Record<string, unknown>;
  funcs: Record<string, unknown>;
  record?: Record<string, unknown>;
  row?: Record<string, unknown>;
  rowIndex?: number;
  state: unknown;
  text?: unknown;
  vars: Record<string, unknown>;
}

export interface ResolveBoundValueContext {
  $event?: unknown;
  $forms?: Record<string, unknown>;
  event?: unknown;
  formData?: Record<string, unknown>;
  forms?: Record<string, unknown>;
  formulaContext?: FormulaContext;
  formulaEngine?: {
    calculate: (expression: string, context?: FormulaContext) => unknown;
  };
  funcs?: Record<string, unknown>;
  record?: Record<string, unknown>;
  row?: Record<string, unknown>;
  rowIndex?: number;
  state?: unknown;
  text?: unknown;
  vars?: Record<string, unknown>;
}

const JS_EXPR_CACHE_MAX = 500;
const jsExprCache = new Map<string, Function>();
const defaultFormulaEngine = new FormulaEngine();

/**
 * 判断是否为属性级 JSExpression 绑定协议 `{ type: 'JSExpression', value: string }`
 */
export function isJSExpressionBinding(
  val: unknown,
): val is { type: 'JSExpression'; value: string } {
  return (
    Boolean(val) &&
    typeof val === 'object' &&
    (val as Record<string, unknown>).type === 'JSExpression' &&
    typeof (val as Record<string, unknown>).value === 'string'
  );
}

/**
 * 判断是否为公式表达式协议 `{ __isExpression__: true, content: string }`
 */
export function isFormulaExpressionModel(
  val: unknown,
): val is { __isExpression__: true; content: string } {
  return (
    Boolean(val) &&
    typeof val === 'object' &&
    Boolean((val as Record<string, unknown>).__isExpression__) &&
    typeof (val as Record<string, unknown>).content === 'string'
  );
}

/**
 * 判断是否为任意表达式绑定协议（JSExpression 或 FormulaExpressionModel）
 */
export function isAnyExpressionBinding(
  val: unknown,
): val is
  | { __isExpression__: true; content: string }
  | { type: 'JSExpression'; value: string } {
  return isJSExpressionBinding(val) || isFormulaExpressionModel(val);
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    return false;
  }
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

/**
 * 递归探测对象/数组子树中是否包含任意表达式绑定（无绑定时可用于跳过克隆）
 */
export function hasAnyExpressionBinding(
  val: unknown,
  visited = new WeakSet<object>(),
): boolean {
  if (isAnyExpressionBinding(val)) {
    return true;
  }
  if (!val || typeof val !== 'object') {
    return false;
  }
  if (visited.has(val)) {
    return false;
  }
  if (Array.isArray(val)) {
    visited.add(val);
    return val.some((item) => hasAnyExpressionBinding(item, visited));
  }
  if (isPlainObject(val)) {
    visited.add(val);
    for (const key of Object.keys(val)) {
      if (hasAnyExpressionBinding(val[key], visited)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 写时复制（Copy-on-Write）的递归双协议求值入口：
 * - 命中 `{ type: 'JSExpression', value }` 或 `{ __isExpression__: true, content }` 时求值；
 * - 对数组与普通对象递归解析内部嵌套绑定（如 descriptions.items[].value、steps.items[].title、table.paginationConfig.*）；
 * - 跳过 Date/RegExp/Function/DOM/VNode 等非普通对象；
 * - 使用 WeakSet 防止循环引用；
 * - 子树无任何绑定时直接返回原引用，零额外克隆开销且不污染源 Schema。
 */
export function resolveDeepBoundValue(
  value: unknown,
  ctx: ResolveBoundValueContext = {},
  visited = new WeakSet<object>(),
): unknown {
  if (isAnyExpressionBinding(value)) {
    return resolveBoundValue(value, ctx);
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  if (visited.has(value)) {
    return value;
  }

  if (Array.isArray(value)) {
    visited.add(value);
    let cloned: null | unknown[] = null;
    for (let i = 0; i < value.length; i++) {
      const origItem = value[i];
      const nextItem = resolveDeepBoundValue(origItem, ctx, visited);
      if (nextItem !== origItem) {
        if (!cloned) {
          cloned = value.slice();
        }
        cloned[i] = nextItem;
      }
    }
    visited.delete(value);
    return cloned ?? value;
  }

  if (isPlainObject(value)) {
    visited.add(value);
    let cloned: null | Record<string, unknown> = null;
    for (const key of Object.keys(value)) {
      const origProp = value[key];
      const nextProp = resolveDeepBoundValue(origProp, ctx, visited);
      if (nextProp !== origProp) {
        if (!cloned) {
          cloned = { ...value };
        }
        cloned[key] = nextProp;
      }
    }
    visited.delete(value);
    return cloned ?? value;
  }

  return value;
}

/**
 * 统一构造 props JSExpression 绑定求值上下文（形参顺序：formData, vars, funcs, state, ..., forms, $forms）
 */
export function createPropBindingScope(
  parts: Partial<PropBindingScope> = {},
): PropBindingScope {
  const eventPayload = parts.$event === undefined ? parts.event : parts.$event;
  const formsMap = parts.forms ?? parts.$forms ?? {};
  return {
    $event: eventPayload,
    $forms: formsMap,
    event: eventPayload,
    formData: parts.formData ?? {},
    forms: formsMap,
    funcs: parts.funcs ?? {},
    record: parts.record,
    row: parts.row,
    rowIndex: parts.rowIndex,
    state: parts.state,
    text: parts.text,
    vars: parts.vars ?? {},
  };
}

const warnedExprErrors = new Set<string>();

function warnExpressionError(kind: string, expr: string, error: unknown): void {
  const msg = error instanceof Error ? error.message : String(error);
  const sig = `${kind}:${expr}:${msg}`;
  if (warnedExprErrors.has(sig)) return;
  if (warnedExprErrors.size >= 100) warnedExprErrors.clear();
  warnedExprErrors.add(sig);
  console.warn(`[Aigen Expression Error] ${kind} "${expr}" 求值失败：${msg}`);
}

function compileJSExpression(expr: string): Function {
  const cached = jsExprCache.get(expr);
  if (cached) {
    return cached;
  }
  // eslint-disable-next-line no-new-func
  const fn = new Function(
    'formData',
    'vars',
    'funcs',
    'state',
    'row',
    'record',
    'rowIndex',
    'text',
    '$event',
    'event',
    'forms',
    '$forms',
    `"use strict"; return (${expr});`,
  );
  if (jsExprCache.size >= JS_EXPR_CACHE_MAX) {
    jsExprCache.clear();
  }
  jsExprCache.set(expr, fn);
  return fn;
}

/**
 * 双协议统一求值入口：
 * - `{ type: 'JSExpression', value }`: 通过 `formData / vars / funcs / state`（及可选表格行作用域 `row / record / rowIndex / text`）JS 直译求值
 * - `{ __isExpression__: true, content }`: 通过 FormulaEngine (jsep) 安全公式求值
 * - 其他常量值：原样返回
 * 异常 fail-safe 返回 undefined。
 */
export function resolveBoundValue(
  value: unknown,
  ctx: ResolveBoundValueContext = {},
): unknown {
  if (isJSExpressionBinding(value)) {
    const expr = value.value.trim();
    if (!expr) {
      return undefined;
    }
    const scope = createPropBindingScope(ctx);
    try {
      const fn = compileJSExpression(expr);
      return fn(
        scope.formData,
        scope.vars,
        scope.funcs,
        scope.state,
        scope.row,
        scope.record,
        scope.rowIndex,
        scope.text,
        scope.$event,
        scope.event,
        scope.forms,
        scope.$forms,
      );
    } catch (error) {
      warnExpressionError('JSExpression', expr, error);
      return undefined;
    }
  }

  if (isFormulaExpressionModel(value)) {
    const engine = ctx.formulaEngine ?? defaultFormulaEngine;
    if (!engine?.calculate) {
      return undefined;
    }
    const formsMap = ctx.forms ?? ctx.$forms ?? {};
    const formulaCtx: FormulaContext = ctx.formulaContext ?? {
      $forms: formsMap,
      formData: ctx.formData ?? {},
      forms: formsMap,
      vars: ctx.vars ?? {},
    };
    try {
      return engine.calculate(value.content, formulaCtx);
    } catch (error) {
      warnExpressionError('Formula', value.content, error);
      return undefined;
    }
  }

  return value;
}

/**
 * 设计态弹窗实时预览 JSExpression 表达式结果，返回求值状态与错误信息
 */
export function previewJSExpression(
  expr: string,
  parts: Partial<PropBindingScope> = {},
): { error?: string; ok: boolean; value?: unknown } {
  const trimmed = expr.trim();
  if (!trimmed) {
    return { error: '表达式为空', ok: false };
  }
  const scope = createPropBindingScope(parts);
  try {
    const fn = compileJSExpression(trimmed);
    const value = fn(
      scope.formData,
      scope.vars,
      scope.funcs,
      scope.state,
      scope.row,
      scope.record,
      scope.rowIndex,
      scope.text,
      scope.$event,
      scope.event,
      scope.forms,
      scope.$forms,
    );
    return { ok: true, value };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
      ok: false,
    };
  }
}
