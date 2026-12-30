import type { SfcBuildContext } from '../core/sfcBuildContext';

import {
  isFormulaExpressionModel,
  isJSExpressionBinding,
} from '@aigen-designer/utils';
import jsep from 'jsep';

import { toJsLiteral, toSingleQuotedJsString } from '../core/naming';
import { appendValueToComputedVars } from './methodDesugarer';

const KNOWN_FORMULA_ROOTS = new Set([
  '$event',
  '$formData',
  '$forms',
  '$prev',
  '$steps',
  '$vars',
  'vars',
]);

const SAFE_ARRAY_METHODS = new Set([
  'at',
  'concat',
  'flat',
  'includes',
  'indexOf',
  'join',
  'lastIndexOf',
  'slice',
]);

const SAFE_STRING_METHODS = new Set([
  'at',
  'concat',
  'endsWith',
  'includes',
  'indexOf',
  'lastIndexOf',
  'padEnd',
  'padStart',
  'replace',
  'replaceAll',
  'slice',
  'split',
  'startsWith',
  'substring',
  'toLowerCase',
  'toUpperCase',
  'trim',
  'trimEnd',
  'trimStart',
]);

const DANGEROUS_MEMBER_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

export interface ExpressionCompileOptions {
  /** 事件参数变量名（默认 '$event'） */
  eventVar?: string;
  /** 当前作用域的表单数据变量名（默认 'formData'） */
  formDataVar?: string;
  /** 是否处于表格单元格插槽上下文中 */
  inTableCell?: boolean;
  /** 是否编译为 Vue 模板上下文表达式（默认 true；脚本上下文需显式传 false） */
  inTemplate?: boolean;
}

function isIdentStart(ch: string): boolean {
  return (
    (ch >= 'A' && ch <= 'Z') ||
    (ch >= 'a' && ch <= 'z') ||
    ch === '_' ||
    ch === '$'
  );
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9');
}

function skipQuotedString(src: string, startIdx: number): number {
  const quote = src[startIdx];
  let i = startIdx + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    i += 1;
  }
  return src.length;
}

function skipTemplateLiteral(src: string, startIdx: number): number {
  let i = startIdx + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') {
      return i + 1;
    }
    if (ch === '$' && src[i + 1] === '{') {
      const closeBrace = findTemplateInterpolationEnd(src, i + 2);
      if (closeBrace === -1) return src.length;
      i = closeBrace + 1;
      continue;
    }
    i += 1;
  }
  return src.length;
}

/**
 * 在模板字符串插值 `${` 之后扫描匹配的闭合 `}`，
 * 正确跟踪嵌套 `{}`、单/双引号字符串、嵌套模板字符串与注释。
 */
function findTemplateInterpolationEnd(src: string, startIdx: number): number {
  let depth = 1;
  let i = startIdx;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "'" || ch === '"') {
      i = skipQuotedString(src, i);
      continue;
    }
    if (ch === '`') {
      i = skipTemplateLiteral(src, i);
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2);
      if (nl === -1) return -1;
      i = nl + 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end === -1) return -1;
      i = end + 2;
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

interface RewriteIdentifierOptions {
  computedVarNames: Set<string>;
  inTemplate: boolean;
  onVars: () => void;
}

function rewriteTemplateLiteralAt(
  src: string,
  startIdx: number,
  formDataVar: string,
  options: RewriteIdentifierOptions,
): { endIdx: number; text: string } {
  let out = '`';
  let i = startIdx + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      out += src.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === '`') {
      out += '`';
      return { endIdx: i + 1, text: out };
    }
    if (ch === '$' && src[i + 1] === '{') {
      const closeBrace = findTemplateInterpolationEnd(src, i + 2);
      if (closeBrace === -1) {
        out += src.slice(i);
        return { endIdx: src.length, text: out };
      }
      const inner = src.slice(i + 2, closeBrace);
      out += `\${${rewriteJsExpressionIdentifiers(
        inner,
        formDataVar,
        options,
      )}}`;
      i = closeBrace + 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return { endIdx: src.length, text: out };
}

function readComputedMemberAfter(
  expr: string,
  startIdx: number,
  computedVarNames: Set<string>,
): null | { endIdx: number; member: string } {
  let k = startIdx;
  while (k < expr.length && /\s/.test(expr[k])) k += 1;
  let isMember = false;
  if (expr[k] === '.') {
    isMember = true;
    k += 1;
  } else if (expr[k] === '?' && expr[k + 1] === '.') {
    isMember = true;
    k += 2;
  }
  if (!isMember) return null;
  while (k < expr.length && /\s/.test(expr[k])) k += 1;
  if (k >= expr.length || !isIdentStart(expr[k])) return null;
  let end = k + 1;
  while (end < expr.length && isIdentPart(expr[end])) end += 1;
  const member = expr.slice(k, end);
  if (!computedVarNames.has(member)) return null;
  return { endIdx: end, member };
}

/**
 * 词法级别重写 JSExpression 中的前缀别名（跳过字符串字面量、注释与属性访问 `.xxx`，支持嵌套模板插值）：
 * - `$formData` -> `formDataVar`
 * - `formData` -> `formDataVar`（仅当 formDataVar !== 'formData'）
 * - `$vars` -> `vars`（纯 computed 变量在模板中自动解包，在脚本中追加 `.value`）
 * - `$forms` -> `forms`
 */
function rewriteJsExpressionIdentifiers(
  expr: string,
  formDataVar: string,
  options: RewriteIdentifierOptions,
): string {
  let out = '';
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (ch === "'" || ch === '"') {
      const end = skipQuotedString(expr, i);
      out += expr.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '`') {
      const { endIdx, text } = rewriteTemplateLiteralAt(
        expr,
        i,
        formDataVar,
        options,
      );
      out += text;
      i = endIdx;
      continue;
    }
    if (ch === '/' && expr[i + 1] === '/') {
      const nl = expr.indexOf('\n', i + 2);
      const end = nl === -1 ? expr.length : nl;
      out += expr.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '/' && expr[i + 1] === '*') {
      const end = expr.indexOf('*/', i + 2);
      const next = end === -1 ? expr.length : end + 2;
      out += expr.slice(i, next);
      i = next;
      continue;
    }
    if (ch === '.') {
      if (expr[i + 1] === '.' && expr[i + 2] === '.') {
        out += '...';
        i += 3;
        continue;
      }
      let j = i + 1;
      while (j < expr.length && /\s/.test(expr[j])) {
        j += 1;
      }
      if (j < expr.length && isIdentStart(expr[j])) {
        while (j < expr.length && isIdentPart(expr[j])) {
          j += 1;
        }
        out += expr.slice(i, j);
        i = j;
        continue;
      }
      out += ch;
      i += 1;
      continue;
    }
    if (isIdentStart(ch)) {
      const prev = i > 0 ? expr[i - 1] : '';
      let j = i + 1;
      while (j < expr.length && isIdentPart(expr[j])) {
        j += 1;
      }
      const ident = expr.slice(i, j);
      if (prev && isIdentPart(prev)) {
        out += ident;
      } else if (ident === '$vars' || ident === 'vars') {
        const computedMember = readComputedMemberAfter(
          expr,
          j,
          options.computedVarNames,
        );
        if (computedMember) {
          out += options.inTemplate
            ? computedMember.member
            : `${computedMember.member}.value`;
          i = computedMember.endIdx;
          continue;
        }
        out += 'vars';
        options.onVars();
      } else {
        switch (ident) {
          case '$formData': {
            out += formDataVar;
            break;
          }
          case '$forms': {
            out += 'forms';
            break;
          }
          case 'formData': {
            out += formDataVar;
            break;
          }
          default: {
            out += ident;
            break;
          }
        }
      }
      i = j;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

type RequiredCompileOptions = Required<ExpressionCompileOptions> & {
  computedVarNames: Set<string>;
};

/**
 * 编译 FormulaEngine (jsep) AST 为行为等价的纯 JS 表达式
 */
function compileJsepNode(
  node: jsep.Expression,
  sfcCtx: SfcBuildContext,
  opts: RequiredCompileOptions,
): string {
  switch (node.type) {
    case 'Identifier': {
      const name = (node as jsep.Identifier).name;
      switch (name) {
        case '$event': {
          return opts.eventVar;
        }
        case '$formData': {
          return opts.formDataVar;
        }
        case '$forms': {
          return 'forms';
        }
        case '$prev': {
          return '$prev';
        }
        case '$steps': {
          return '$steps';
        }
        case '$vars':
        case 'vars': {
          sfcCtx.usedContextBindings.add('vars');
          return 'vars';
        }
        default: {
          return '0';
        }
      }
    }

    case 'MemberExpression': {
      const member = node as jsep.MemberExpression;
      if (
        member.object.type === 'Identifier' &&
        !KNOWN_FORMULA_ROOTS.has((member.object as jsep.Identifier).name)
      ) {
        return 'undefined';
      }
      if (member.object.type === 'Identifier') {
        const rootName = (member.object as jsep.Identifier).name;
        if (rootName === '$vars' || rootName === 'vars') {
          let computedKey: null | string = null;
          if (!member.computed) {
            computedKey = (member.property as jsep.Identifier).name;
          } else if (member.property.type === 'Literal') {
            const literalValue = (member.property as jsep.Literal).value;
            if (typeof literalValue === 'string') computedKey = literalValue;
          }
          if (computedKey && opts.computedVarNames.has(computedKey)) {
            return opts.inTemplate ? computedKey : `${computedKey}.value`;
          }
        }
      }
      const rawObjExpr = compileJsepNode(member.object, sfcCtx, opts);
      if (rawObjExpr === 'undefined') return 'undefined';
      const objExpr =
        member.object.type === 'Identifier' ||
        member.object.type === 'MemberExpression' ||
        member.object.type === 'CallExpression'
          ? rawObjExpr
          : `(${rawObjExpr})`;

      if (member.computed) {
        if (member.property.type === 'Literal') {
          const val = (member.property as jsep.Literal).value;
          if (DANGEROUS_MEMBER_KEYS.has(String(val))) {
            return 'undefined';
          }
          return `${objExpr}?.[${toJsLiteral(val)}]`;
        }
        const idxExpr = compileJsepNode(member.property, sfcCtx, opts);
        sfcCtx.usesFormulaHelpers.add('_safeGet');
        return `_safeGet(${objExpr}, ${idxExpr})`;
      }

      const propName = (member.property as jsep.Identifier).name;
      if (!propName || DANGEROUS_MEMBER_KEYS.has(propName)) {
        return 'undefined';
      }
      if (/^[A-Z_$][\w$]*$/i.test(propName)) {
        return `${objExpr}?.${propName}`;
      }
      return `${objExpr}?.[${toSingleQuotedJsString(propName)}]`;
    }

    case 'Literal': {
      return toJsLiteral((node as jsep.Literal).value);
    }

    case 'UnaryExpression': {
      const unary = node as jsep.UnaryExpression;
      const arg = compileJsepNode(unary.argument, sfcCtx, opts);
      if (unary.operator === '-') return `(-(${arg}))`;
      if (unary.operator === '!') return `(!(${arg}))`;
      return `(${arg})`;
    }

    case 'BinaryExpression': {
      const bin = node as jsep.BinaryExpression;
      const left = compileJsepNode(bin.left, sfcCtx, opts);
      const right = compileJsepNode(bin.right, sfcCtx, opts);
      switch (bin.operator) {
        case '!=':
        case '!==': {
          return `((${left}) !== (${right}))`;
        }
        case '&&':
        case '<':
        case '<=':
        case '>':
        case '>=':
        case '||': {
          return `((${left}) ${bin.operator} (${right}))`;
        }
        case '*': {
          return `((${left}) * (${right}))`;
        }
        case '+': {
          // 与 FormulaEngine._applyOperator 保持严格一致：强制数值相加
          return `((Number(${left}) || 0) + (Number(${right}) || 0))`;
        }
        case '-': {
          return `((${left}) - (${right}))`;
        }
        case '/': {
          // 除零返回 0，复用 _safeDiv 避免重复求值右操作数
          sfcCtx.usesFormulaHelpers.add('_safeDiv');
          return `_safeDiv(${left}, ${right})`;
        }
        case '==':
        case '===': {
          return `((${left}) === (${right}))`;
        }
        default: {
          return '0';
        }
      }
    }

    case 'CallExpression': {
      const call = node as jsep.CallExpression;
      if (call.callee.type === 'MemberExpression') {
        const calleeMember = call.callee as jsep.MemberExpression;
        if (calleeMember.computed) {
          sfcCtx.addDiagnostic({
            code: 'UNSUPPORTED_FORMULA_FUNCTION',
            level: 'warning',
            message:
              '公式不支持动态成员方法调用，已按运行时语义回退为 undefined',
          });
          return 'undefined';
        }
        const methodName = (calleeMember.property as jsep.Identifier).name;
        if (
          !SAFE_ARRAY_METHODS.has(methodName) &&
          !SAFE_STRING_METHODS.has(methodName)
        ) {
          sfcCtx.addDiagnostic({
            code: 'UNSUPPORTED_FORMULA_FUNCTION',
            level: 'warning',
            message: `公式中包含不支持的成员方法 "${methodName}"，已按运行时语义回退为 undefined`,
          });
          return 'undefined';
        }
        if (
          calleeMember.object.type === 'Identifier' &&
          !KNOWN_FORMULA_ROOTS.has(
            (calleeMember.object as jsep.Identifier).name,
          )
        ) {
          return 'undefined';
        }
        const targetExpr = compileJsepNode(calleeMember.object, sfcCtx, opts);
        const args = call.arguments.map((a) =>
          compileJsepNode(a, sfcCtx, opts),
        );
        sfcCtx.usesFormulaHelpers.add('_safeCall');
        return `_safeCall(${targetExpr}, ${toSingleQuotedJsString(methodName)}${args.length > 0 ? `, ${args.join(', ')}` : ''})`;
      }
      if (call.callee.type !== 'Identifier') {
        sfcCtx.addDiagnostic({
          code: 'UNSUPPORTED_FORMULA_FUNCTION',
          level: 'warning',
          message: '公式不支持非标识符函数调用，已按运行时语义回退为 undefined',
        });
        return 'undefined';
      }
      const callee = call.callee as jsep.Identifier;
      const fnName = String(callee?.name || '').toUpperCase();
      const args = call.arguments.map((a) => compileJsepNode(a, sfcCtx, opts));
      switch (fnName) {
        case 'ABS': {
          return `Math.abs(${args[0] ?? '0'})`;
        }
        case 'AVERAGE': {
          sfcCtx.usesFormulaHelpers.add('_formulaSum');
          sfcCtx.usesFormulaHelpers.add('_formulaAvg');
          return `_formulaAvg(${args.join(', ')})`;
        }
        case 'IF': {
          return `((${args[0] ?? 'false'}) ? (${args[1] ?? 'undefined'}) : (${args[2] ?? 'undefined'}))`;
        }
        case 'MAX': {
          return `Math.max(${args.join(', ')})`;
        }
        case 'MIN': {
          return `Math.min(${args.join(', ')})`;
        }
        case 'MU_TO_SQM': {
          return `((Number(${args[0] ?? '0'}) || 0) * 666.67)`;
        }
        case 'SUM': {
          sfcCtx.usesFormulaHelpers.add('_formulaSum');
          return `_formulaSum(${args.join(', ')})`;
        }
        default: {
          sfcCtx.addDiagnostic({
            code: 'UNSUPPORTED_FORMULA_FUNCTION',
            level: 'warning',
            message: `公式中包含未知函数 "${fnName}"，已按运行时语义回退为 0`,
          });
          return '0';
        }
      }
    }

    default: {
      return '0';
    }
  }
}

/**
 * 统一编译双协议表达式（JSExpression / FormulaExpressionModel）或常量值
 */
export function compileBoundExpression(
  value: unknown,
  sfcCtx: SfcBuildContext,
  options: ExpressionCompileOptions = {},
): string {
  const opts: RequiredCompileOptions = {
    computedVarNames: sfcCtx.computedVarNames,
    eventVar: options.eventVar ?? '$event',
    formDataVar: options.formDataVar ?? 'formData',
    inTableCell: options.inTableCell ?? false,
    inTemplate: options.inTemplate ?? true,
  };

  if (isJSExpressionBinding(value)) {
    const trimmed = value.value.trim();
    if (!trimmed) return 'undefined';
    return rewriteJsExpressionIdentifiers(trimmed, opts.formDataVar, {
      computedVarNames: opts.computedVarNames,
      inTemplate: opts.inTemplate,
      onVars: () => {
        sfcCtx.usedContextBindings.add('vars');
      },
    });
  }

  if (isFormulaExpressionModel(value)) {
    const content = value.content.trim();
    if (!content) return 'null';
    try {
      const ast = jsep(content);
      return compileJsepNode(ast, sfcCtx, opts);
    } catch (error) {
      sfcCtx.addDiagnostic({
        code: 'FORMULA_PARSE_ERROR',
        detail: error instanceof Error ? error.message : String(error),
        level: 'warning',
        message: `公式 "${content}" 解析失败，已回退为 null`,
      });
      return 'null';
    }
  }

  return toJsLiteral(value);
}

/**
 * 将模板上下文编译结果中的裸纯 computed 标识符补齐 `.value`，
 * 用于提升为 `<script setup>` 内 computed / 纯函数后的脚本上下文。
 */
export function appendComputedValueAccess(
  code: string,
  computedVarNames: Set<string>,
): string {
  return appendValueToComputedVars(code, computedVarNames);
}

/**
 * 递归序列化嵌套含表达式的对象/数组为 JS 表达式源码（如 descriptions.items / steps.items）
 */
export function compileDeepValueToExpression(
  value: unknown,
  sfcCtx: SfcBuildContext,
  options: ExpressionCompileOptions = {},
): string {
  // Preserve caller's inTemplate flag while recursively compiling children.
  if (isJSExpressionBinding(value) || isFormulaExpressionModel(value)) {
    return compileBoundExpression(value, sfcCtx, options);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[${value.map((item) => compileDeepValueToExpression(item, sfcCtx, options)).join(', ')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(
      ([, v]) => v !== undefined,
    );
    if (entries.length === 0) return '{}';
    const body = entries.map(([k, v]) => {
      const keyCode = /^[A-Z_$][\w$]*$/i.test(k) ? k : JSON.stringify(k);
      return `${keyCode}: ${compileDeepValueToExpression(v, sfcCtx, options)}`;
    });
    return `{ ${body.join(', ')} }`;
  }
  return toJsLiteral(value);
}

/**
 * 按需生成公式辅助函数源码
 */
export function emitFormulaHelpers(sfcCtx: SfcBuildContext): string {
  const blocks: string[] = [];
  const isTs = sfcCtx.lang === 'ts';

  if (sfcCtx.usesFormulaHelpers.has('_safeDiv')) {
    blocks.push(
      isTs
        ? `function _safeDiv(a: unknown, b: unknown): number {\n  const denom = Number(b);\n  return denom === 0 ? 0 : Number(a) / denom;\n}`
        : `function _safeDiv(a, b) {\n  const denom = Number(b);\n  return denom === 0 ? 0 : Number(a) / denom;\n}`,
    );
  }
  if (sfcCtx.usesFormulaHelpers.has('_formulaSum')) {
    blocks.push(
      isTs
        ? `function _formulaSum(...args: unknown[]): number {\n  return args.reduce<number>((acc, cur) => acc + (Number(cur) || 0), 0);\n}`
        : `function _formulaSum(...args) {\n  return args.reduce((acc, cur) => acc + (Number(cur) || 0), 0);\n}`,
    );
  }
  if (sfcCtx.usesFormulaHelpers.has('_formulaAvg')) {
    blocks.push(
      isTs
        ? `function _formulaAvg(...args: unknown[]): number {\n  return _formulaSum(...args) / (args.length || 1);\n}`
        : `function _formulaAvg(...args) {\n  return _formulaSum(...args) / (args.length || 1);\n}`,
    );
  }
  if (sfcCtx.usesFormulaHelpers.has('_safeGet')) {
    blocks.push(
      isTs
        ? `const _DANGEROUS_MEMBER_KEYS = new Set(['__proto__', 'constructor', 'prototype']);\nfunction _safeGet(target: unknown, key: unknown): any {\n  if (target === null || target === undefined || key === null || key === undefined) return undefined;\n  if (typeof key !== 'string' && typeof key !== 'number' && typeof key !== 'boolean' && typeof key !== 'symbol') return undefined;\n  if (_DANGEROUS_MEMBER_KEYS.has(String(key))) return undefined;\n  const propKey: PropertyKey = typeof key === 'boolean' ? String(key) : key;\n  return (target as Record<PropertyKey, any>)[propKey];\n}`
        : `const _DANGEROUS_MEMBER_KEYS = new Set(['__proto__', 'constructor', 'prototype']);\nfunction _safeGet(target, key) {\n  if (target === null || target === undefined || key === null || key === undefined) return undefined;\n  if (typeof key !== 'string' && typeof key !== 'number' && typeof key !== 'boolean' && typeof key !== 'symbol') return undefined;\n  if (_DANGEROUS_MEMBER_KEYS.has(String(key))) return undefined;\n  return target[key];\n}`,
    );
  }
  if (sfcCtx.usesFormulaHelpers.has('_safeCall')) {
    const arrList = [...SAFE_ARRAY_METHODS].map((m) => `'${m}'`).join(', ');
    const strList = [...SAFE_STRING_METHODS].map((m) => `'${m}'`).join(', ');
    blocks.push(
      isTs
        ? `const _SAFE_ARRAY_METHODS = new Set([${arrList}]);\nconst _SAFE_STRING_METHODS = new Set([${strList}]);\nfunction _safeCall(target: unknown, method: string, ...args: unknown[]): unknown {\n  if (Array.isArray(target) && _SAFE_ARRAY_METHODS.has(method)) {\n    const fn = (Array.prototype as any)[method];\n    return typeof fn === 'function' ? fn.apply(target, args) : undefined;\n  }\n  if (typeof target === 'string' && _SAFE_STRING_METHODS.has(method)) {\n    const fn = (String.prototype as any)[method];\n    return typeof fn === 'function' ? fn.apply(target, args) : undefined;\n  }\n  return undefined;\n}`
        : `const _SAFE_ARRAY_METHODS = new Set([${arrList}]);\nconst _SAFE_STRING_METHODS = new Set([${strList}]);\nfunction _safeCall(target, method, ...args) {\n  if (Array.isArray(target) && _SAFE_ARRAY_METHODS.has(method)) {\n    const fn = Array.prototype[method];\n    return typeof fn === 'function' ? fn.apply(target, args) : undefined;\n  }\n  if (typeof target === 'string' && _SAFE_STRING_METHODS.has(method)) {\n    const fn = String.prototype[method];\n    return typeof fn === 'function' ? fn.apply(target, args) : undefined;\n  }\n  return undefined;\n}`,
    );
  }

  return blocks.join('\n\n');
}
