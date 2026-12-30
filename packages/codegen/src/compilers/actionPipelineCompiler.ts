import type { ActionsModel, ComponentSchema } from '@aigen-designer/types';

import type { SfcBuildContext } from '../core/sfcBuildContext';

import {
  isFormulaExpressionModel,
  isJSExpressionBinding,
} from '@aigen-designer/utils';

import { isValidJsIdentifier, toCamelCase, toJsLiteral } from '../core/naming';
import { compileConditionGroup } from './conditionCompiler';
import { compileDeepValueToExpression } from './expressionCompiler';
import {
  desugarComponentAction,
  ensureConfirmActionHelper,
  ensureNativeMessageAccess,
} from './methodDesugarer';

export interface ActionCompileContext {
  eventName: string;
  formDataVar: string;
  inTableCell: boolean;
  node?: ComponentSchema;
  scopeName: string;
}

function parseActionArgs(
  action: ActionsModel,
  sfcCtx: SfcBuildContext,
): { args: unknown[]; hasExplicitArgs: boolean; valid: boolean } {
  if (action.args === undefined || action.args === null || action.args === '') {
    return { args: [], hasExplicitArgs: false, valid: true };
  }
  if (typeof action.args === 'string') {
    try {
      const parsed = JSON.parse(action.args);
      return {
        args: Array.isArray(parsed) ? parsed : [parsed],
        hasExplicitArgs: true,
        valid: true,
      };
    } catch {
      sfcCtx.addDiagnostic({
        code: 'INVALID_ACTION_ARGS_JSON',
        level: 'warning',
        message: `动作 "${action.methodName || action.type}" 的 args 不是合法 JSON，已跳过该动作`,
      });
      return { args: [], hasExplicitArgs: true, valid: false };
    }
  }
  return {
    args: Array.isArray(action.args) ? action.args : [action.args],
    hasExplicitArgs: true,
    valid: true,
  };
}

function compileArgExpr(
  arg: unknown,
  sfcCtx: SfcBuildContext,
  actCtx: ActionCompileContext,
): string {
  // 兼容表格插槽内裸字符串行变量引用（与 actionExecutionEngine.ts 保持一致）
  if (actCtx.inTableCell && typeof arg === 'string') {
    const trimmed = arg.trim();
    if (/^(?:row|record|rowIndex|text)(?:\.[a-z_$][\w$]*)*$/i.test(trimmed)) {
      return trimmed;
    }
  }
  return compileDeepValueToExpression(arg, sfcCtx, {
    eventVar: '$event',
    formDataVar: actCtx.formDataVar,
    inTableCell: actCtx.inTableCell,
    inTemplate: false,
  });
}

function compileSingleActionCall(
  action: ActionsModel,
  sfcCtx: SfcBuildContext,
  actCtx: ActionCompileContext,
): null | string {
  const parsed = parseActionArgs(action, sfcCtx);
  if (!parsed.valid) return null;

  const argExprs = parsed.hasExplicitArgs
    ? parsed.args.map((a) => compileArgExpr(a, sfcCtx, actCtx))
    : actCtx.inTableCell
      ? ['...eventArgs', '{ row, record, rowIndex, text }']
      : ['...eventArgs'];

  const isTs = sfcCtx.lang === 'ts';
  const isTier1 = sfcCtx.deabstractionTier === 1;

  switch (action.type) {
    case 'api': {
      const method = (action.methodName || 'GET').toUpperCase();
      let urlExpr: string;
      let bodyExpr: string;
      let headersExpr: string | undefined;
      const hasTarget =
        typeof action.target === 'string' && action.target.trim() !== '';

      if (hasTarget) {
        urlExpr = toJsLiteral(action.target);
        const rawBody =
          parsed.args[1] !== undefined && parsed.args[1] !== null
            ? argExprs[1]
            : argExprs[0];
        bodyExpr = parsed.hasExplicitArgs
          ? (rawBody ?? 'undefined')
          : 'undefined';
        headersExpr =
          parsed.hasExplicitArgs && argExprs[2] && argExprs[2] !== 'undefined'
            ? argExprs[2]
            : undefined;
      } else if (parsed.hasExplicitArgs) {
        const first = parsed.args[0];
        const second = parsed.args[1];
        const firstIsStr = typeof first === 'string' && first.trim() !== '';
        const secondIsStr = typeof second === 'string' && second.trim() !== '';
        const firstIsExpr =
          isJSExpressionBinding(first) || isFormulaExpressionModel(first);
        const secondIsExpr =
          isJSExpressionBinding(second) || isFormulaExpressionModel(second);
        headersExpr =
          argExprs[2] && argExprs[2] !== 'undefined' ? argExprs[2] : undefined;
        if (firstIsStr) {
          urlExpr = argExprs[0];
          bodyExpr = argExprs[1] ?? 'undefined';
        } else if (secondIsStr) {
          urlExpr = argExprs[1];
          bodyExpr = argExprs[0] ?? 'undefined';
        } else if (firstIsExpr && !secondIsExpr) {
          urlExpr = argExprs[0];
          bodyExpr = argExprs[1] ?? 'undefined';
        } else if (secondIsExpr && !firstIsExpr) {
          urlExpr = argExprs[1];
          bodyExpr = argExprs[0] ?? 'undefined';
        } else if (firstIsExpr && secondIsExpr) {
          const optHeaders = headersExpr ? `, headers: ${headersExpr}` : '';
          return `await (() => { const _a0${isTs ? ': unknown' : ''} = ${argExprs[0]}; const _a1${isTs ? ': unknown' : ''} = ${argExprs[1]}; const _u = typeof _a0 === 'string' && _a0.trim() !== '' ? _a0 : (typeof _a1 === 'string' && _a1.trim() !== '' ? _a1 : ''); if (!_u) return undefined; const _b = _u === _a0 ? _a1 : _a0; return ctx.request(_u, { method: ${JSON.stringify(method)}${optHeaders}, ...(_b !== undefined ? { body: _b } : {}) }); })()`;
        } else {
          sfcCtx.addDiagnostic({
            code: 'API_MISSING_URL',
            level: 'warning',
            message: `API 动作 "${action.methodName || 'GET'}" 缺少 target 或有效的 URL 字符串参数，已跳过请求`,
            nodeId: actCtx.node?.id,
          });
          return 'undefined';
        }
      } else {
        urlExpr = "eventArgs[0] ?? ''";
        bodyExpr = 'undefined';
      }

      const optParts = [`method: ${JSON.stringify(method)}`];
      if (bodyExpr !== 'undefined') optParts.push(`body: ${bodyExpr}`);
      if (headersExpr) optParts.push(`headers: ${headersExpr}`);
      return `await ctx.request(String(${urlExpr}), { ${optParts.join(', ')} })`;
    }

    case 'component': {
      const targetId = action.componentId || action.target;
      const methodName = action.methodName;
      if (!targetId || !methodName) return null;

      // 如果调用 setAttr，自动为目标节点开启响应式动态属性覆盖对象
      if (methodName === 'setAttr') {
        sfcCtx.ensureDynamicAttrVar(targetId);
      }

      if (isTier1) {
        const nativeCall = desugarComponentAction(
          sfcCtx,
          targetId,
          methodName,
          argExprs,
        );
        if (nativeCall === null) return 'undefined';
        if (methodName === 'validate') return `await ${nativeCall}`;
        return nativeCall;
      }

      sfcCtx.usedContextBindings.add('find');
      const methodAccess = isValidJsIdentifier(methodName)
        ? `.${methodName}`
        : `[${JSON.stringify(methodName)}]`;
      if (isTs) {
        return `await (find(${JSON.stringify(targetId)}) as any)?${methodAccess}?.(${argExprs.join(', ')})`;
      }
      return `await find(${JSON.stringify(targetId)})?${methodAccess}?.(${argExprs.join(', ')})`;
    }

    case 'custom': {
      const name = action.methodName;
      if (!name) return null;
      if (isTier1) {
        if (
          !isValidJsIdentifier(name) ||
          !sfcCtx.topLevelMethodNames.has(name)
        ) {
          return 'undefined';
        }
        let callArgs = argExprs.join(', ');
        if (isTs) {
          callArgs = argExprs
            .map((expr) =>
              expr.startsWith('...') ? `...(${expr.slice(3)} as any)` : expr,
            )
            .join(', ');
        }
        return `await ${name}(${callArgs})`;
      }
      const callee = isValidJsIdentifier(name)
        ? `funcs.${name}`
        : `funcs[${JSON.stringify(name)}]`;
      if (isTs) {
        return `await (${callee} as ((...args: any[]) => any) | undefined)?.(${argExprs.join(', ')})`;
      }
      return `await ${callee}?.(${argExprs.join(', ')})`;
    }

    case 'event': {
      const eventName = action.target || action.methodName || action.id || '';
      if (!eventName) return null;
      sfcCtx.usedContextBindings.add('emitEvent');
      let payloadExpr: string;
      if (parsed.hasExplicitArgs) {
        if (parsed.args.length > 1) {
          const isTableCellBareVar =
            actCtx.inTableCell &&
            typeof parsed.args[0] === 'string' &&
            /^(?:row|record|rowIndex|text)(?:\.[a-z_$][\w$]*)*$/i.test(
              parsed.args[0].trim(),
            );
          if (!isTableCellBareVar && parsed.args[0] === eventName) {
            payloadExpr = argExprs[1] ?? 'undefined';
          } else if (
            isTableCellBareVar ||
            isJSExpressionBinding(parsed.args[0]) ||
            isFormulaExpressionModel(parsed.args[0])
          ) {
            const evLit = JSON.stringify(eventName);
            payloadExpr = `((_a0${isTs ? ': unknown' : ''}) => (_a0 === ${evLit} ? ${argExprs[1] ?? 'undefined'} : _a0))(${argExprs[0]})`;
          } else {
            payloadExpr = argExprs[0] ?? 'undefined';
          }
        } else {
          payloadExpr = argExprs[0] ?? 'undefined';
        }
      } else {
        payloadExpr = '$event';
      }
      return `emitEvent(${JSON.stringify(eventName)}, ${payloadExpr})`;
    }

    case 'navigate': {
      const urlExpr = action.target
        ? toJsLiteral(action.target)
        : parsed.hasExplicitArgs
          ? (argExprs[0] ?? "''")
          : "eventArgs[0] ?? ''";
      const targetExpr = parsed.hasExplicitArgs
        ? (argExprs[1] ?? "'_self'")
        : "'_self'";
      return `window.open(String(${urlExpr}), ${targetExpr})`;
    }

    case 'public': {
      const name = action.methodName;
      if (
        name === 'setVar' ||
        name === 'getVar' ||
        name === 'emitEvent' ||
        name === 'onEvent'
      ) {
        sfcCtx.usedContextBindings.add(name);
        if (isTs && !parsed.hasExplicitArgs) {
          return `(${name} as (...args: any[]) => any)(${argExprs.join(', ')})`;
        }
        return `${name}(${argExprs.join(', ')})`;
      }
      if (name === '$confirm') {
        if (isTier1) {
          const helper = ensureConfirmActionHelper(sfcCtx);
          return `await ${helper}(${argExprs.join(', ')})`;
        }
        sfcCtx.usedContextBindings.add('$confirm');
        if (isTs && (!parsed.hasExplicitArgs || parsed.args.length !== 1)) {
          return `await ($confirm as (...args: any[]) => any)(${argExprs.join(', ')})`;
        }
        return `await $confirm(${argExprs.join(', ')})`;
      }
      if (name === 'message' || name === '$message') {
        const messageRef = isTier1
          ? ensureNativeMessageAccess(sfcCtx)
          : 'ctx.state.$message';
        if (parsed.hasExplicitArgs && parsed.args.length === 0) {
          return `${messageRef}.info('')`;
        }
        if (
          parsed.hasExplicitArgs &&
          parsed.args.length >= 2 &&
          typeof parsed.args[0] === 'string' &&
          ['error', 'info', 'success', 'warning'].includes(parsed.args[0])
        ) {
          return `${messageRef}.${parsed.args[0]}(String(${argExprs[1]} ?? ''))`;
        }
        if (
          parsed.hasExplicitArgs &&
          parsed.args.length === 1 &&
          typeof parsed.args[0] === 'object' &&
          parsed.args[0] !== null &&
          !isJSExpressionBinding(parsed.args[0]) &&
          !isFormulaExpressionModel(parsed.args[0])
        ) {
          const obj = parsed.args[0] as Record<string, unknown>;
          const lvl =
            typeof obj.type === 'string' &&
            ['error', 'info', 'success', 'warning'].includes(obj.type)
              ? obj.type
              : 'info';
          const contentExpr = compileArgExpr(
            obj.content ?? obj.message ?? obj.text ?? '',
            sfcCtx,
            actCtx,
          );
          return `${messageRef}.${lvl}(String(${contentExpr} ?? ''))`;
        }
        if (
          parsed.hasExplicitArgs &&
          parsed.args.length === 1 &&
          typeof parsed.args[0] === 'string'
        ) {
          return `${messageRef}.info(String(${argExprs[0]} ?? ''))`;
        }
        if (parsed.hasExplicitArgs && parsed.args.length === 1) {
          return `((_m${isTs ? ': any' : ''}) => (_m && typeof _m === 'object' ? ${messageRef}[_m.type === 'success' || _m.type === 'warning' || _m.type === 'error' ? _m.type : 'info'](String(_m.content ?? _m.message ?? _m.text ?? '')) : ${messageRef}.info(String(_m ?? ''))))(${argExprs[0]})`;
        }
        if (parsed.hasExplicitArgs && parsed.args.length >= 2) {
          return `((_a0${isTs ? ': any' : ''}, _a1${isTs ? ': any' : ''}) => (_a0 === 'success' || _a0 === 'warning' || _a0 === 'info' || _a0 === 'error' ? ${messageRef}[_a0](String(_a1 ?? '')) : ${messageRef}.info(String(_a0 ?? ''))))(${argExprs[0]}, ${argExprs[1]})`;
        }
        return `${messageRef}.info(String(eventArgs[0] ?? ''))`;
      }
      if (isTier1) return 'undefined';
      sfcCtx.addDiagnostic({
        code: 'PUBLIC_METHOD_STUB',
        level: 'warning',
        message: `动作调用了宿主公共方法 "${name}"，源码直出后已转为 ctx.${name} 可选调用，请按需在 usePageContext 中补充实现`,
        nodeId: actCtx.node?.id,
      });
      return `await (ctx as any)?.[${JSON.stringify(name)}]?.(${argExprs.join(', ')})`;
    }

    default: {
      return null;
    }
  }
}

function isSimpleFastPath(
  actions: ActionsModel[],
  actCtx: ActionCompileContext,
  sfcCtx: SfcBuildContext,
): boolean {
  if (actions.length !== 1) return false;
  const act = actions[0];
  if (
    act.condition ||
    (typeof act.delay === 'number' && act.delay > 0) ||
    act.onError === 'continue'
  ) {
    return false;
  }
  if (actCtx.inTableCell) {
    if (
      act.type !== 'custom' ||
      !act.methodName ||
      !isValidJsIdentifier(act.methodName) ||
      !sfcCtx.topLevelMethodNames.has(act.methodName)
    ) {
      return false;
    }
    const parsed = parseActionArgs(act, sfcCtx);
    if (!parsed.valid || !parsed.hasExplicitArgs || parsed.args.length === 0) {
      return false;
    }
    return parsed.args.every((arg) => isSimpleRowArgOrLiteral(arg, actCtx));
  }
  return (
    act.type === 'custom' &&
    Boolean(act.methodName) &&
    isValidJsIdentifier(act.methodName) &&
    sfcCtx.topLevelMethodNames.has(act.methodName) &&
    (act.args === undefined || act.args === null || act.args === '')
  );
}

function isSimpleRowArgOrLiteral(
  arg: unknown,
  actCtx: ActionCompileContext,
): boolean {
  if (
    arg === null ||
    arg === undefined ||
    typeof arg === 'boolean' ||
    typeof arg === 'number'
  ) {
    return true;
  }
  if (isJSExpressionBinding(arg)) {
    if (!actCtx.inTableCell) return false;
    return /^(?:row|record|rowIndex|text)(?:\.[a-z_$][\w$]*)*$/i.test(
      arg.value.trim(),
    );
  }
  if (typeof arg !== 'string') return false;
  if (!actCtx.inTableCell) return true;
  // 任意字符串参数在 compileArgExpr 中要么是行变量路径，要么按字面量输出
  return true;
}

function buildTableCellFastPathCall(
  action: ActionsModel,
  sfcCtx: SfcBuildContext,
  actCtx: ActionCompileContext,
): null | string {
  const parsed = parseActionArgs(action, sfcCtx);
  if (!parsed.valid || !parsed.hasExplicitArgs) return null;
  const methodName = action.methodName;
  if (!methodName) return null;
  const argExprs = parsed.args.map((arg) =>
    compileArgExpr(arg, sfcCtx, actCtx),
  );
  return `${methodName}(${argExprs.join(', ')})`;
}

function codeUsesIdentifier(code: string, name: string): boolean {
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      while (i < code.length) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < code.length) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === '`') {
          i += 1;
          break;
        }
        if (code[i] === '$' && code[i + 1] === '{') {
          const innerStart = i + 2;
          let depth = 1;
          let j = innerStart;
          while (j < code.length) {
            if (code[j] === '{') depth += 1;
            else if (code[j] === '}') {
              depth -= 1;
              if (depth === 0) break;
            }
            j += 1;
          }
          if (codeUsesIdentifier(code.slice(innerStart, j), name)) {
            return true;
          }
          i = j + 1;
          continue;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      i = nl === -1 ? code.length : nl + 1;
      continue;
    }
    if (ch === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      i = end === -1 ? code.length : end + 2;
      continue;
    }
    if (/[a-z_$]/i.test(ch)) {
      let j = i + 1;
      while (j < code.length && /[\w$]/.test(code[j])) j += 1;
      const word = code.slice(i, j);
      if (word === name) {
        let prev = i - 1;
        while (prev >= 0 && /\s/.test(code[prev])) prev -= 1;
        const prevCh = prev >= 0 ? code[prev] : '';
        if (prevCh !== '.') return true;
      }
      i = j;
      continue;
    }
    i += 1;
  }
  return false;
}

/**
 * 编译节点的事件动作数组，返回模板事件绑定表达式（如 `handleSubmit` 或 `($event) => handleRowEdit({ row, record, rowIndex, text }, $event)`）
 */
export function compileEventActions(
  actions: ActionsModel[],
  sfcCtx: SfcBuildContext,
  actCtx: ActionCompileContext,
): null | string {
  const enabled = (actions ?? []).filter((a) => a && a.enabled !== false);
  if (enabled.length === 0) return null;

  for (const act of enabled) {
    if (act.onError === 'retry') {
      sfcCtx.addDiagnostic({
        code: 'ACTION_RETRY_UNSUPPORTED',
        level: 'warning',
        message: `动作 "${act.methodName || act.type}" 配置了 onError: 'retry'，当前运行时与生成代码均暂不支持自动重试，已按默认中断（abort）策略处理`,
        nodeId: actCtx.node?.id,
      });
    }
  }

  // 极简快路径：单步方法已解构为顶层变量时直接引用方法名；表格单元格支持单步行参数直连
  if (isSimpleFastPath(enabled, actCtx, sfcCtx)) {
    if (actCtx.inTableCell) {
      const directCall = buildTableCellFastPathCall(enabled[0], sfcCtx, actCtx);
      if (directCall) return directCall;
    } else {
      return enabled[0].methodName;
    }
  }

  const isTs = sfcCtx.lang === 'ts';
  const nodeHint =
    actCtx.node?.field || actCtx.node?.id || actCtx.node?.type || 'node';
  const handlerName = sfcCtx.nameAllocator.allocate(
    `on${toCamelCase(nodeHint).replace(/^./, (c) => c.toUpperCase())}${toCamelCase(actCtx.eventName).replace(/^./, (c) => c.toUpperCase())}`,
    'handleEvent',
  );

  const actionBodyLines: string[] = [];
  const usesPipelineVars =
    enabled.length > 1 ||
    enabled.some((a) => {
      const rawArgs = JSON.stringify(a.args ?? '');
      return (
        rawArgs.includes('$prev') ||
        rawArgs.includes('$steps') ||
        conditionReferencesPipelineVars(a.condition)
      );
    });

  for (const act of enabled) {
    const callExpr = compileSingleActionCall(act, sfcCtx, actCtx);
    if (!callExpr) continue;

    // 如果是单步纯 public/navigate 等同步调用，也安全运行在 async handler 中
    const stepExec = usesPipelineVars
      ? `$prev = ${callExpr};${act.id ? `\n$steps[${JSON.stringify(act.id)}] = $prev;` : ''}`
      : `${callExpr};`;

    let wrapped = stepExec;
    if (act.onError === 'continue') {
      wrapped = `try {\n${indentLines(wrapped, 2)}\n} catch (error) {\n  console.error('[Action Error]', error);\n}`;
    }

    if (typeof act.delay === 'number' && act.delay > 0) {
      // 非阻塞延迟执行（与 actionExecutionEngine.ts 对齐）
      wrapped = `window.setTimeout(async () => {\n${indentLines(wrapped, 2)}\n}, ${act.delay});`;
    }

    if (act.condition) {
      const condExpr = compileConditionGroup(
        act.condition,
        sfcCtx,
        actCtx.formDataVar,
      );
      wrapped = `if (${condExpr}) {\n${indentLines(wrapped, 2)}\n}`;
    }

    actionBodyLines.push(indentLines(wrapped, 2));
  }

  const actionBodyText = actionBodyLines.join('\n');
  const usesEventVar = codeUsesIdentifier(actionBodyText, '$event');
  const usesEventArgs = codeUsesIdentifier(actionBodyText, 'eventArgs');
  const bodyLines: string[] = [];
  if (usesPipelineVars) {
    bodyLines.push(
      `  let $prev${isTs ? ': unknown' : ''} = undefined;`,
      `  const $steps${isTs ? ': Record<string, unknown>' : ''} = {};`,
    );
  }
  if (usesEventVar) {
    bodyLines.push('  const $event = eventArgs[0];');
  }
  bodyLines.push(...actionBodyLines);

  // 修复 public method 在 JS 模式下去掉 `as any`
  const sanitizedBody = isTs
    ? bodyLines.join('\n')
    : bodyLines.join('\n').replaceAll('(ctx as any)', 'ctx');

  const usedRowVars = actCtx.inTableCell
    ? ['row', 'record', 'rowIndex', 'text'].filter((name) =>
        codeUsesIdentifier(actionBodyText, name),
      )
    : [];
  const canDirectTableCellCall =
    actCtx.inTableCell && !usesEventVar && !usesEventArgs;
  const rowCtxFieldList = usedRowVars
    .map((name) => (name === 'rowIndex' ? 'rowIndex: number' : `${name}: any`))
    .join('; ');
  const directRowCtxType =
    rowCtxFieldList.length > 0
      ? `{ ${rowCtxFieldList}; [key: string]: any }`
      : '{ [key: string]: any }';

  const paramsSig = actCtx.inTableCell
    ? isTs
      ? canDirectTableCellCall
        ? `rowCtx: ${directRowCtxType}, ...eventArgs: unknown[]`
        : 'rowCtx: { row: any; record: any; rowIndex: number; text: unknown }, ...eventArgs: unknown[]'
      : 'rowCtx, ...eventArgs'
    : isTs
      ? '...eventArgs: unknown[]'
      : '...eventArgs';

  const rowDestructure =
    usedRowVars.length > 0
      ? `  const { ${usedRowVars.join(', ')} } = rowCtx;\n`
      : '';

  sfcCtx.addStatement(
    `handler:${handlerName}`,
    `async function ${handlerName}(${paramsSig}) {\n${rowDestructure}${sanitizedBody}\n}`,
    'handlers',
  );

  if (actCtx.inTableCell) {
    if (canDirectTableCellCall) {
      const rowCtxLiteral =
        usedRowVars.length > 0 ? `{ ${usedRowVars.join(', ')} }` : '{}';
      return `${handlerName}(${rowCtxLiteral})`;
    }
    return `(...args) => ${handlerName}({ row, record, rowIndex, text }, ...args)`;
  }
  return handlerName;
}

/**
 * 汇总编译全树 `on.aigenReady` 生命周期到 `onMounted(...)`
 */
export function compileAigenReadyHooks(sfcCtx: SfcBuildContext): void {
  if (sfcCtx.ir.readyHooks.length === 0) return;

  const callStatements: string[] = [];
  for (const hook of sfcCtx.ir.readyHooks) {
    const formDataVar =
      sfcCtx.ir.formScopes.get(hook.scopeName)?.dataVarName ?? 'formData';
    const meta = sfcCtx.ir.nodeById.get(hook.nodeId);
    const compiled = compileEventActions(hook.actions, sfcCtx, {
      eventName: 'aigenReady',
      formDataVar,
      inTableCell: false,
      node: meta?.node,
      scopeName: hook.scopeName,
    });
    if (compiled) {
      if (/^[A-Z_$][\w$]*$/i.test(compiled)) {
        callStatements.push(`  await ${compiled}();`);
      } else {
        callStatements.push(`  await (${compiled})();`);
      }
    }
  }

  if (callStatements.length > 0) {
    sfcCtx.addImport('vue', 'onMounted');
    sfcCtx.addStatement(
      'lifecycle:onMounted',
      `onMounted(async () => {\n${callStatements.join('\n')}\n});`,
      'lifecycle',
    );
  }
}

function conditionReferencesPipelineVars(condition: unknown): boolean {
  if (!condition || typeof condition !== 'object') return false;
  if (
    'items' in condition &&
    Array.isArray((condition as { items?: unknown }).items)
  ) {
    return (condition as { items: unknown[] }).items.some(
      conditionReferencesPipelineVars,
    );
  }
  const field = (condition as { field?: unknown }).field;
  if (typeof field !== 'string') return false;
  return /^(?:\$?prev|\$?steps)(?:$|[.[])/.test(field.trim());
}

function indentLines(text: string, spaces: number): string {
  const pad = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((line) => (line ? `${pad}${line}` : line))
    .join('\n');
}
