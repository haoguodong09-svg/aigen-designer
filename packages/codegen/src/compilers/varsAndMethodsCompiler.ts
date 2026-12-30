import type { PageMethods } from '@aigen-designer/types';

import type { FormScopeIR } from '../core/irNormalizer';
import type { SfcBuildContext } from '../core/sfcBuildContext';

import { isJSExpressionBinding } from '@aigen-designer/utils';

import {
  buildMemberAccess,
  isValidJsIdentifier,
  toJsLiteral,
} from '../core/naming';
import { compileBoundExpression } from './expressionCompiler';
import {
  analyzeDeabstraction,
  buildComputedVarCode,
  collectComputedGetterDependencies,
  desugarMethodToNative,
  ensureReplaceFormDataHelper,
  getContextDestructureCandidates,
  rewriteFunctionExpressionToScript,
} from './methodDesugarer';
import { buildInlineUsePageContext } from './usePageContextTemplate';

interface StateAccessorVarShape {
  accessor: {
    getter?: { type: 'JSFunction'; value: string };
    setter?: { type: 'JSFunction'; value: string };
  };
  defaultValue: unknown;
}

function isStateAccessorVar(val: unknown): val is StateAccessorVarShape {
  return (
    Boolean(val) &&
    typeof val === 'object' &&
    !Array.isArray(val) &&
    'accessor' in (val as Record<string, unknown>) &&
    typeof (val as Record<string, unknown>).accessor === 'object'
  );
}

function unwrapVarDefault(rawDef: unknown): unknown {
  return isStateAccessorVar(rawDef) ? rawDef.defaultValue : rawDef;
}

function extractVarExpressionDeps(
  expr: string,
  allKeys: Set<string>,
  selfKey: string,
): string[] {
  const stripped = expr.replaceAll(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
  const deps = new Set<string>();
  const re = /(?<![.\w$])vars\.([a-z_$][\w$]*)\b/gi;
  for (const match of stripped.matchAll(re)) {
    const dep = match[1];
    if (dep && dep !== selfKey && allKeys.has(dep)) {
      deps.add(dep);
    }
  }
  return [...deps];
}

/**
 * 与 pageManager.ts 保持完全一致的 Kahn 拓扑排序：
 * 确保 vars 中 JSExpression 链式初值按依赖顺序求值，检测环依赖时输出 warning 并按原序降级。
 */
export function sortVarEntriesTopologically(
  entries: Array<[string, unknown]>,
  onCycle?: (cycleKeys: string[]) => void,
): Array<[string, unknown]> {
  if (entries.length <= 1) return entries;
  const allKeys = new Set(entries.map(([k]) => k));
  const entryMap = new Map(entries);
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const [key] of entries) {
    inDegree.set(key, 0);
    dependents.set(key, []);
  }

  for (const [key, rawDef] of entries) {
    const rawDefault = unwrapVarDefault(rawDef);
    if (!isJSExpressionBinding(rawDefault)) continue;
    const deps = extractVarExpressionDeps(rawDefault.value, allKeys, key);
    inDegree.set(key, deps.length);
    for (const dep of deps) {
      dependents.get(dep)?.push(key);
    }
  }

  const queue: string[] = [];
  for (const [key] of entries) {
    if (inDegree.get(key) === 0) queue.push(key);
  }

  const ordered: Array<[string, unknown]> = [];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur) continue;
    if (entryMap.has(cur)) {
      ordered.push([cur, entryMap.get(cur)]);
    }
    for (const next of dependents.get(cur) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }

  if (ordered.length < entries.length) {
    const placed = new Set(ordered.map(([k]) => k));
    const cycleKeys: string[] = [];
    for (const entry of entries) {
      if (!placed.has(entry[0])) {
        cycleKeys.push(entry[0]);
        ordered.push(entry);
      }
    }
    onCycle?.(cycleKeys);
  }

  return ordered;
}

function stripLeadingComments(code: string): string {
  let cursor = code.trim();
  while (cursor.length > 0) {
    if (cursor.startsWith('//')) {
      const nl = cursor.indexOf('\n');
      cursor = nl === -1 ? '' : cursor.slice(nl + 1).trimStart();
    } else if (cursor.startsWith('/*')) {
      const end = cursor.indexOf('*/');
      if (end === -1) break;
      cursor = cursor.slice(end + 2).trimStart();
    } else {
      break;
    }
  }
  return cursor;
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  'await',
  'case',
  'delete',
  'in',
  'instanceof',
  'new',
  'of',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
]);

function canStartRegexLiteral(code: string, slashIdx: number): boolean {
  let i = slashIdx - 1;
  while (i >= 0 && /\s/.test(code[i])) {
    i -= 1;
  }
  if (i < 0) return true;
  const prev = code[i];
  if ('([,{;:=!&|?+-*%^~<>'.includes(prev)) return true;
  if (/[\w$]/.test(prev)) {
    let start = i;
    while (start > 0 && /[\w$]/.test(code[start - 1])) {
      start -= 1;
    }
    const word = code.slice(start, i + 1);
    return REGEX_PRECEDING_KEYWORDS.has(word);
  }
  return false;
}

function skipRegexLiteral(code: string, slashIdx: number): number {
  let inCharClass = false;
  for (let i = slashIdx + 1; i < code.length; i++) {
    const ch = code[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      return -1;
    }
    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      continue;
    }
    if (ch === '/') {
      let end = i;
      while (end + 1 < code.length && /[dgimsuvy]/.test(code[end + 1])) {
        end += 1;
      }
      return end;
    }
  }
  return -1;
}

function findMatchingParen(code: string, openIdx: number): number {
  const delims: string[] = [];
  let inTemplate = false;
  let inStr: null | string = null;
  for (let i = openIdx; i < code.length; i++) {
    const ch = code[i];
    if (inTemplate) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === '`') {
        inTemplate = false;
      } else if (ch === '$' && code[i + 1] === '{') {
        delims.push('${');
        inTemplate = false;
        i += 1;
      }
      continue;
    }
    if (inStr) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      if (nl === -1) return -1;
      i = nl;
      continue;
    }
    if (ch === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      if (end === -1) return -1;
      i = end + 1;
      continue;
    }
    if (ch === '/' && canStartRegexLiteral(code, i)) {
      const regexEnd = skipRegexLiteral(code, i);
      if (regexEnd !== -1) {
        i = regexEnd;
        continue;
      }
    }
    switch (ch) {
      case '"':
      case "'": {
        inStr = ch;
        break;
      }
      case '(': {
        delims.push('(');
        break;
      }
      case ')': {
        const top = delims.pop();
        if (top === '(' && delims.length === 0) return i;
        break;
      }
      case '`': {
        inTemplate = true;
        break;
      }
      case '{': {
        delims.push('{');
        break;
      }
      case '}': {
        if (delims.pop() === '${') {
          inTemplate = true;
        }
        break;
      }
    }
  }
  return -1;
}

function stripTrailingComments(code: string): string {
  const delims: string[] = [];
  let inTemplate = false;
  let inStr: null | string = null;
  let lastCodeEnd = 0;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (inTemplate) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === '`') {
        inTemplate = false;
      } else if (ch === '$' && code[i + 1] === '{') {
        delims.push('${');
        inTemplate = false;
        i += 1;
      }
      lastCodeEnd = i + 1;
      continue;
    }
    if (inStr) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === inStr) {
        inStr = null;
      }
      lastCodeEnd = i + 1;
      continue;
    }
    if (ch === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      if (nl === -1) break;
      i = nl;
      continue;
    }
    if (ch === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      // 未闭合块注释保持原样，交由语法校验报错而非静默裁剪
      if (end === -1) return code;
      i = end + 1;
      continue;
    }
    if (ch === '/' && canStartRegexLiteral(code, i)) {
      const regexEnd = skipRegexLiteral(code, i);
      if (regexEnd !== -1) {
        i = regexEnd;
        lastCodeEnd = i + 1;
        continue;
      }
    }
    if (ch === '`') {
      inTemplate = true;
      lastCodeEnd = i + 1;
      continue;
    }
    if (ch === '{') {
      delims.push('{');
      lastCodeEnd = i + 1;
      continue;
    }
    if (ch === '}') {
      if (delims.pop() === '${') {
        inTemplate = true;
      }
      lastCodeEnd = i + 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      lastCodeEnd = i + 1;
      continue;
    }
    if (!/\s/.test(ch)) {
      lastCodeEnd = i + 1;
    }
  }
  return code.slice(0, lastCodeEnd);
}

function findTopLevelComma(code: string): number {
  const delims: string[] = [];
  let inTemplate = false;
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];
    if (inTemplate) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '`') {
        inTemplate = false;
        i += 1;
        continue;
      }
      if (ch === '$' && next === '{') {
        delims.push('${');
        inTemplate = false;
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      const nl = code.indexOf('\n', i + 2);
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2);
      if (end === -1) return -1;
      i = end + 2;
      continue;
    }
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
      inTemplate = true;
      i += 1;
      continue;
    }
    if (ch === '/' && canStartRegexLiteral(code, i)) {
      const regexEnd = skipRegexLiteral(code, i);
      if (regexEnd !== -1) {
        i = regexEnd + 1;
        continue;
      }
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      delims.push(ch);
      i += 1;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      const top = delims.pop();
      if (ch === '}' && top === '${') {
        inTemplate = true;
      }
      i += 1;
      continue;
    }
    if (ch === ',' && delims.length === 0) {
      return i;
    }
    i += 1;
  }
  return -1;
}

function convertArrowToFunctionExpression(
  asyncKw: string,
  paramsWithParens: string,
  rawBody: string,
): string {
  const body = stripTrailingComments(rawBody).trim();
  const bodyWithoutLeadingComments = stripLeadingComments(body);
  if (bodyWithoutLeadingComments.startsWith('{')) {
    return `${asyncKw}function${paramsWithParens} ${body}`;
  }
  if (!bodyWithoutLeadingComments) {
    return `${asyncKw}function${paramsWithParens} {}`;
  }
  return `${asyncKw}function${paramsWithParens} { return ${bodyWithoutLeadingComments}; }`;
}

/**
 * 尝试将标准 function / 箭头函数 / ES6 方法简写规范化为标准 function 表达式；
 * 若源码不是合法的函数形态（或为空）则返回 null。
 */
function tryNormalizeFunctionExpression(rawCode: string): null | string {
  let trimmed = stripTrailingComments(stripLeadingComments(rawCode)).replace(
    /;\s*$/,
    '',
  );
  if (!trimmed) return null;

  // 解包外层冗余括号，例如 `(function(r, v, cb) { ... })` 或 `((r, v) => ...)`
  while (
    trimmed.startsWith('(') &&
    findMatchingParen(trimmed, 0) === trimmed.length - 1
  ) {
    const inner = stripTrailingComments(
      stripLeadingComments(trimmed.slice(1, -1)),
    ).replace(/;\s*$/, '');
    if (!inner || inner === trimmed) break;
    trimmed = inner;
  }

  // 1. 标准函数声明: `async function foo(...) { ... }` / `function(...) { ... }`
  if (/^(?:async\s+)?function\b/.test(trimmed)) {
    return trimmed;
  }
  // 2. 单参数箭头函数: `x => ...` / `async x => ...` -> 转为标准 function 表达式以确保 .bind/.call 可绑定 this
  const singleParamArrow = trimmed.match(
    /^(async\s+)?([a-z_$][\w$]*)\s*=>([\s\S]*)$/i,
  );
  if (singleParamArrow) {
    const asyncKw = singleParamArrow[1] ? 'async ' : '';
    const param = singleParamArrow[2];
    return convertArrowToFunctionExpression(
      asyncKw,
      `(${param})`,
      singleParamArrow[3],
    );
  }
  // 3. 括号参数箭头函数（支持默认参数嵌套括号）: `(a = fn()) => ...` / `async ({ id }) => ...`
  const arrowPrefix = trimmed.match(/^(async\s+)?\(/);
  if (arrowPrefix) {
    const openIdx = trimmed.indexOf('(');
    const closeIdx = findMatchingParen(trimmed, openIdx);
    if (closeIdx !== -1) {
      const arrowMatch = trimmed.slice(closeIdx + 1).match(/^\s*=>([\s\S]*)$/);
      if (arrowMatch) {
        const asyncKw = arrowPrefix[1] ? 'async ' : '';
        const paramsWithParens = trimmed.slice(openIdx, closeIdx + 1);
        return convertArrowToFunctionExpression(
          asyncKw,
          paramsWithParens,
          arrowMatch[1],
        );
      }
    }
  }
  // 4. ES6 方法简写（支持默认参数嵌套括号）: `foo(a = fn()) { ... }` / `async foo({ id }) { ... }`
  const shorthandHead = trimmed.match(/^(async\s+)?([a-z_$][\w$]*)\s*\(/i);
  if (shorthandHead) {
    const openIdx = trimmed.indexOf('(');
    const closeIdx = findMatchingParen(trimmed, openIdx);
    if (closeIdx !== -1) {
      const rest = trimmed.slice(closeIdx + 1).trimStart();
      if (rest.startsWith('{')) {
        const asyncKw = shorthandHead[1] ? 'async ' : '';
        const fnName = shorthandHead[2];
        const paramsAndBody = trimmed.slice(openIdx);
        return `${asyncKw}function ${fnName}${paramsAndBody}`;
      }
    }
  }
  return null;
}

/**
 * 规范化内联 JSFunction 校验器源码并做语法校验：
 * 支持 function / async function / 箭头函数 / ES6 简写，转为可 `.call(ctx, ...)` 的函数表达式；
 * 语法非法或非函数表达式返回 null，由调用方丢弃该规则并输出诊断警告。
 */
export function normalizeValidatorFunction(rawCode: string): null | string {
  const cleaned = stripTrailingComments(stripLeadingComments(rawCode)).replace(
    /;\s*$/,
    '',
  );
  if (!cleaned) return null;
  // 若源码本身已是合法 JS 表达式（如 function / 箭头函数），先按原生 JS 优先级校验求值结果必为函数，
  // 防止 `() => 1, 2`、`function() {} + 1` 等复合非函数表达式被误规范化为函数。
  try {
    // eslint-disable-next-line no-new-func
    const rawFactory = new Function(`"use strict"; return (\n${cleaned}\n);`);
    if (typeof rawFactory() !== 'function') {
      return null;
    }
  } catch {
    // 非独立表达式（如 ES6 方法简写 `foo(r, v, cb) { ... }`）交由下方规范化后再校验
  }

  const candidate = tryNormalizeFunctionExpression(rawCode);
  if (!candidate) return null;
  try {
    // eslint-disable-next-line no-new-func
    const factory = new Function(`"use strict"; return (\n${candidate}\n);`);
    const probe = factory();
    return typeof probe === 'function' ? candidate : null;
  } catch {
    return null;
  }
}

function findLexicalOrDelimiterError(code: string): null | string {
  const delims: string[] = [];
  let inTemplate = false;
  let i = 0;

  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];

    if (inTemplate) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '`') {
        inTemplate = false;
        i += 1;
        continue;
      }
      if (ch === '$' && next === '{') {
        delims.push('${');
        inTemplate = false;
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      const nl = code.indexOf('\n', i + 2);
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2);
      if (end === -1) return '未闭合的块注释 /*';
      i = end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      let closed = false;
      while (i < code.length) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === '\n' || code[i] === '\r') {
          break;
        }
        if (code[i] === quote) {
          closed = true;
          i += 1;
          break;
        }
        i += 1;
      }
      if (!closed) return `未闭合的字符串字面量 ${quote}`;
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      i += 1;
      continue;
    }
    if (ch === '/' && canStartRegexLiteral(code, i)) {
      const regexEnd = skipRegexLiteral(code, i);
      if (regexEnd !== -1) {
        i = regexEnd + 1;
        continue;
      }
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      delims.push(ch);
      i += 1;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      const top = delims.pop();
      if (ch === '}' && top === '${') {
        inTemplate = true;
        i += 1;
        continue;
      }
      const expected = ch === ')' ? '(' : ch === ']' ? '[' : '{';
      if (top !== expected) {
        return `括号失配或存在多余闭合符 "${ch}"`;
      }
      i += 1;
      continue;
    }
    i += 1;
  }

  if (inTemplate) return '未闭合的模板字符串';
  if (delims.length > 0) return `未闭合的分隔符 "${delims[delims.length - 1]}"`;
  return null;
}

function hasLikelyTsSyntax(candidate: string): boolean {
  const fnPrefix = candidate.match(
    /^(?:async\s+)?function(?:\s*\*)?(?:\s+[a-z_$][\w$]*)?/i,
  );
  if (fnPrefix) {
    const afterName = skipWsAndComments(candidate, fnPrefix[0].length);
    if (afterName !== -1 && candidate[afterName] === '<') {
      const afterGeneric = skipGenericAngleParams(candidate, afterName);
      if (afterGeneric !== -1) return true;
    }
    if (afterName !== -1 && candidate[afterName] === '(') {
      const closeIdx = findMatchingParen(candidate, afterName);
      if (closeIdx !== -1) {
        const params = candidate.slice(afterName + 1, closeIdx);
        // 仅检查参数列表顶层（排除默认值对象/数组内部）是否存在 TS 类型冒号
        let depth = 0;
        for (const ch of params) {
          if (ch === '(' || ch === '[' || ch === '{') depth += 1;
          else if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
          else if (ch === ':' && depth === 0) return true;
        }
        const afterParams = skipWsAndComments(candidate, closeIdx + 1);
        if (afterParams !== -1 && candidate[afterParams] === ':') return true;
      }
    }
  }
  return /\b(?:as|satisfies)\s+[a-z_$({[]|\b(?:const|let|var)\s+[a-z_$][\w$]*\s*:\s*[a-z_$({[]|\b(?:interface|type)\s+[a-z_$][\w$]*\b/i.test(
    candidate,
  );
}

function findMatchingBrace(code: string, openIdx: number): number {
  const delims: string[] = [];
  let inTemplate = false;
  let inStr: null | string = null;
  for (let i = openIdx; i < code.length; i++) {
    const ch = code[i];
    if (inTemplate) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === '`') {
        inTemplate = false;
      } else if (ch === '$' && code[i + 1] === '{') {
        delims.push('${');
        inTemplate = false;
        i += 1;
      }
      continue;
    }
    if (inStr) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      if (nl === -1) return -1;
      i = nl;
      continue;
    }
    if (ch === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      if (end === -1) return -1;
      i = end + 1;
      continue;
    }
    if (ch === '/' && canStartRegexLiteral(code, i)) {
      const regexEnd = skipRegexLiteral(code, i);
      if (regexEnd !== -1) {
        i = regexEnd;
        continue;
      }
    }
    switch (ch) {
      case '"':
      case "'": {
        inStr = ch;
        break;
      }
      case '`': {
        inTemplate = true;
        break;
      }
      case '{': {
        delims.push('{');
        break;
      }
      case '}': {
        const top = delims.pop();
        if (top === '${') {
          inTemplate = true;
        } else if (top === '{' && delims.length === 0) {
          return i;
        }
        break;
      }
    }
  }
  return -1;
}

const RETURN_TYPE_CONTINUATION_KEYWORDS = new Set([
  'asserts',
  'extends',
  'infer',
  'is',
  'keyof',
  'readonly',
  'typeof',
  'unique',
]);

function skipTemplateLiteralSpan(code: string, startIdx: number): number {
  const delims: string[] = [];
  let inTemplate = true;
  let i = startIdx + 1;
  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];
    if (inTemplate) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '`') {
        if (delims.length === 0) return i + 1;
        inTemplate = false;
        i += 1;
        continue;
      }
      if (ch === '$' && next === '{') {
        delims.push('${');
        inTemplate = false;
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      const nl = code.indexOf('\n', i + 2);
      if (nl === -1) return -1;
      i = nl + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2);
      if (end === -1) return -1;
      i = end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      let closed = false;
      while (i < code.length) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          closed = true;
          i += 1;
          break;
        }
        i += 1;
      }
      if (!closed) return -1;
      continue;
    }
    if (ch === '`') {
      const nestedEnd = skipTemplateLiteralSpan(code, i);
      if (nestedEnd === -1) return -1;
      i = nestedEnd;
      continue;
    }
    if (ch === '{') {
      delims.push('{');
      i += 1;
      continue;
    }
    if (ch === '}') {
      const top = delims.pop();
      if (top === '${') {
        inTemplate = true;
      }
      i += 1;
      continue;
    }
    i += 1;
  }
  return -1;
}

function skipWsAndComments(code: string, startIdx: number): number {
  let i = startIdx;
  while (i < code.length) {
    if (/\s/.test(code[i])) {
      i += 1;
      continue;
    }
    if (code[i] === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      if (nl === -1) return code.length;
      i = nl + 1;
      continue;
    }
    if (code[i] === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      if (end === -1) return -1;
      i = end + 2;
      continue;
    }
    break;
  }
  return i;
}

function skipGenericAngleParams(code: string, openIdx: number): number {
  let depth = 0;
  let i = openIdx;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      if (nl === -1) return -1;
      i = nl + 1;
      continue;
    }
    if (ch === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      if (end === -1) return -1;
      i = end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      let closed = false;
      while (i < code.length) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          closed = true;
          i += 1;
          break;
        }
        i += 1;
      }
      if (!closed) return -1;
      continue;
    }
    if (ch === '`') {
      const nextIdx = skipTemplateLiteralSpan(code, i);
      if (nextIdx === -1) return -1;
      i = nextIdx;
      continue;
    }
    if (ch === '=' && code[i + 1] === '>') {
      i += 2;
      continue;
    }
    if (ch === '<') {
      depth += 1;
    } else if (ch === '>') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return -1;
}

function findFunctionBodyStartAfterReturnType(
  code: string,
  colonIdx: number,
): number {
  let i = colonIdx + 1;
  let parenDepth = 0;
  let bracketDepth = 0;
  let angleDepth = 0;
  let expectTypeAtom = true;

  while (i < code.length) {
    const ch = code[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      if (nl === -1) return -1;
      i = nl + 1;
      continue;
    }
    if (ch === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      if (end === -1) return -1;
      i = end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      let closed = false;
      while (i < code.length) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          closed = true;
          i += 1;
          break;
        }
        i += 1;
      }
      if (!closed) return -1;
      if (parenDepth === 0 && bracketDepth === 0 && angleDepth === 0) {
        expectTypeAtom = false;
      }
      continue;
    }
    if (ch === '`') {
      const nextIdx = skipTemplateLiteralSpan(code, i);
      if (nextIdx === -1) return -1;
      i = nextIdx;
      if (parenDepth === 0 && bracketDepth === 0 && angleDepth === 0) {
        expectTypeAtom = false;
      }
      continue;
    }
    if (ch === '=' && code[i + 1] === '>') {
      if (parenDepth === 0 && bracketDepth === 0 && angleDepth === 0) {
        expectTypeAtom = true;
      }
      i += 2;
      continue;
    }

    const atTopLevel =
      parenDepth === 0 && bracketDepth === 0 && angleDepth === 0;
    if (ch === '{') {
      if (atTopLevel && !expectTypeAtom) {
        return i;
      }
      const endBrace = findMatchingBrace(code, i);
      if (endBrace === -1) return -1;
      i = endBrace + 1;
      if (atTopLevel) {
        expectTypeAtom = false;
      }
      continue;
    }
    switch (ch) {
      case '(': {
        parenDepth += 1;
        if (atTopLevel) expectTypeAtom = true;
        i += 1;
        continue;
      }
      case ')': {
        if (parenDepth > 0) parenDepth -= 1;
        if (parenDepth === 0 && bracketDepth === 0 && angleDepth === 0) {
          expectTypeAtom = false;
        }
        i += 1;
        continue;
      }
      case '[': {
        bracketDepth += 1;
        if (atTopLevel) expectTypeAtom = true;
        i += 1;
        continue;
      }
      case ']': {
        if (bracketDepth > 0) bracketDepth -= 1;
        if (parenDepth === 0 && bracketDepth === 0 && angleDepth === 0) {
          expectTypeAtom = false;
        }
        i += 1;
        continue;
      }
      case '<': {
        angleDepth += 1;
        if (atTopLevel) expectTypeAtom = true;
        i += 1;
        continue;
      }
      case '>': {
        if (angleDepth > 0) angleDepth -= 1;
        if (parenDepth === 0 && bracketDepth === 0 && angleDepth === 0) {
          expectTypeAtom = false;
        }
        i += 1;
        continue;
      }
      case '&':
      case ',':
      case ':':
      case '=':
      case '?':
      case '|': {
        if (atTopLevel) expectTypeAtom = true;
        i += 1;
        continue;
      }
    }
    if (/\d/.test(ch)) {
      let end = i + 1;
      while (end < code.length && /[\w.]/.test(code[end])) end += 1;
      if (atTopLevel) {
        expectTypeAtom = false;
      }
      i = end;
      continue;
    }
    if (/[A-Z_$]/i.test(ch)) {
      let end = i + 1;
      while (end < code.length && /[\w$]/.test(code[end])) end += 1;
      if (atTopLevel) {
        const word = code.slice(i, end);
        expectTypeAtom = RETURN_TYPE_CONTINUATION_KEYWORDS.has(word);
      }
      i = end;
      continue;
    }
    i += 1;
  }
  return -1;
}

function hasTrailingTokensAfterFunctionBody(code: string): boolean {
  const head = code.match(
    /^(?:async\s+)?function(?:\s*\*)?(?:\s+[a-z_$][\w$]*)?\s*/i,
  );
  if (!head) return false;
  let cursor = skipWsAndComments(code, head[0].length);
  if (cursor === -1) return false;
  // 跳过可选 TS 泛型参数 `<...>`
  if (code[cursor] === '<') {
    cursor = skipGenericAngleParams(code, cursor);
    if (cursor === -1) return false;
    cursor = skipWsAndComments(code, cursor);
    if (cursor === -1) return false;
  }
  if (code[cursor] !== '(') return false;
  const closeParen = findMatchingParen(code, cursor);
  if (closeParen === -1) return false;
  let bodyStart = skipWsAndComments(code, closeParen + 1);
  if (bodyStart === -1) return false;
  // 若存在 TS 返回类型标注 `: ...`（含对象字面量联合/交叉/数组/泛型等），定位到真正的函数体起始 `{`
  if (code[bodyStart] === ':') {
    bodyStart = findFunctionBodyStartAfterReturnType(code, bodyStart);
    if (bodyStart === -1) return false;
  }
  if (code[bodyStart] !== '{') return false;
  const closeBrace = findMatchingBrace(code, bodyStart);
  if (closeBrace === -1) return false;
  return code.slice(closeBrace + 1).trim().length > 0;
}

/**
 * 规范化并校验 pageSchema.methods / accessor 中的 JSFunction 源码，
 * 确保语法非法（如未闭合块注释、缺失括号等）不会拖垮整页 `<script setup>` 编译。
 * 注意：仅使用 `new Function(...)` 做语法解析，绝不调用生成的工厂函数，避免副作用；
 * 在 TS 模式下同时放行含合法 TypeScript 类型标注的函数签名/函数体。
 */
function validateMethodExpression(
  name: string,
  rawCode: string,
  lang: 'js' | 'ts',
): { code: null; error: string } | { code: string; error?: undefined } {
  const safeFnName = isValidJsIdentifier(name) ? name : 'fn';
  const cleanedRaw = stripTrailingComments(
    stripLeadingComments(rawCode),
  ).replace(/;\s*$/, '');

  // 先对原始源码做词法/括号闭合检查，避免规范化改写掩盖未闭合块注释等问题
  const rawLexicalError = findLexicalOrDelimiterError(cleanedRaw);
  if (rawLexicalError) {
    return { code: null, error: rawLexicalError };
  }

  // 若原始形态已是函数/箭头表达式，先拒绝顶层逗号复合表达式（如 `() => 1, bar` / `function() {}, bar`）
  // 以及函数体后的多余表达式尾缀（如 `function foo(x) {} + 1` / `function() {} + {}`），
  // 再在对象属性位校验原始表达式。
  if (/^(?:async\s+)?(?:function\b|\(|[a-z_$][\w$]*\s*=>)/i.test(cleanedRaw)) {
    if (findTopLevelComma(cleanedRaw) !== -1) {
      return {
        code: null,
        error: '方法表达式包含意外的顶层逗号，不能是逗号复合表达式',
      };
    }
    if (
      /^(?:async\s+)?function\b/.test(cleanedRaw) &&
      hasTrailingTokensAfterFunctionBody(cleanedRaw)
    ) {
      return {
        code: null,
        error: '函数表达式后面存在多余代码，不能是复合表达式',
      };
    }
    try {
      // eslint-disable-next-line no-new-func
      const rawParsed = new Function(
        `"use strict"; return ({ ${safeFnName}: ${cleanedRaw} });`,
      );
      void rawParsed;
    } catch (rawError) {
      // 非对象属性位独立表达式（如 ES6 简写 `foo(x) { ... }` 或带 TS 类型签名）继续进入下方检查；
      // 显式排除 `function` / `async` 关键字，防止 `function foo(x) {} + 1` 绕过校验被包进外层函数体
      const shorthandMatch = cleanedRaw.match(
        /^(?:async\s+)?([a-z_$][\w$]*)\s*\(/i,
      );
      const isShorthand = Boolean(
        shorthandMatch &&
          shorthandMatch[1] !== 'function' &&
          shorthandMatch[1] !== 'async',
      );
      const isTsAllowed = lang === 'ts' && hasLikelyTsSyntax(cleanedRaw);
      if (!isShorthand && !isTsAllowed) {
        return {
          code: null,
          error:
            rawError instanceof Error ? rawError.message : String(rawError),
        };
      }
    }
  }

  const normalized = tryNormalizeFunctionExpression(rawCode);
  const candidate =
    normalized ??
    `function ${safeFnName}() {\n${stripLeadingComments(rawCode).replace(/;\s*$/, '')}\n}`;

  const lexicalError = findLexicalOrDelimiterError(candidate);
  if (lexicalError) {
    return { code: null, error: lexicalError };
  }

  try {
    // 校验对象属性位语法可捕获 `const x = ;`、`() => 1, 2` 等语法错误
    // eslint-disable-next-line no-new-func
    const parsed = new Function(
      `"use strict"; return ({ ${safeFnName}: ${candidate} });`,
    );
    void parsed;
    return { code: candidate };
  } catch (error) {
    if (lang === 'ts' && hasLikelyTsSyntax(candidate)) {
      return { code: candidate };
    }
    return {
      code: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function getFormScopeNameForNode(node: {
  props?: Record<string, unknown>;
}): string {
  return (
    String(
      node.props?.name ?? (node as Record<string, unknown>).name ?? 'default',
    ).trim() || 'default'
  );
}

function buildContextDestructureStatement(sfcCtx: SfcBuildContext): string {
  const names = getContextDestructureCandidates(sfcCtx.usedContextBindings);
  const lines: string[] = [];
  if (names.length > 0) {
    lines.push(`const { ${names.join(', ')} } = ctx;`);
  }
  if (sfcCtx.usesDollarFormsAlias) {
    lines.push('const $forms = forms;');
  }
  if (sfcCtx.usesAigenAlias) {
    lines.push('const aigen = ctx;');
  }
  return lines.join('\n');
}

function buildRawVarsLiteral(
  varEntries: Array<[string, unknown]>,
  staticVarsInit: Record<string, unknown>,
  computedKeys: Set<string>,
): string {
  const lines: string[] = [];
  for (const [key] of varEntries) {
    if (computedKeys.has(key)) continue;
    const keyCode = isValidJsIdentifier(key) ? key : JSON.stringify(key);
    const valueCode = toJsLiteral(staticVarsInit[key], 2);
    lines.push(`  ${keyCode}: ${valueCode},`);
  }
  if (lines.length === 0) return '{}';
  return `{\n${lines.join('\n')}\n}`;
}

/**
 * 编译表单状态、pageSchema.vars、统一 usePageContext() 与 pageSchema.methods
 */
export function compileFormsVarsAndMethods(sfcCtx: SfcBuildContext): void {
  const isTs = sfcCtx.lang === 'ts';
  const methods: PageMethods = sfcCtx.ir.schema.methods ?? {};

  // 1. 先完成页面方法语法校验，再执行 Tier 1/Tier 2 静态可降级分析
  const validMethods: Array<{ expr: string; name: string }> = [];
  for (const [name, def] of Object.entries(methods)) {
    if (!isValidJsIdentifier(name)) {
      sfcCtx.addDiagnostic({
        code: 'INVALID_METHOD_NAME',
        level: 'warning',
        message: `页面方法名 "${name}" 不是合法的 JS 标识符，已跳过编译`,
      });
      continue;
    }
    if (!def || def.type !== 'JSFunction' || typeof def.value !== 'string') {
      continue;
    }
    const checked = validateMethodExpression(name, def.value, sfcCtx.lang);
    if (checked.code === null) {
      sfcCtx.addDiagnostic({
        code: 'INVALID_METHOD_SYNTAX',
        level: 'warning',
        message: `页面方法 "${name}" 语法校验失败，已跳过编译：${checked.error}`,
      });
      continue;
    }
    validMethods.push({ expr: checked.code, name });
  }

  const validMethodNames = new Set(validMethods.map((method) => method.name));
  const analysis = analyzeDeabstraction(sfcCtx, {
    methodNames: validMethodNames,
  });
  const isTier1 = analysis.tier === 1;
  if (isTier1) {
    for (const method of validMethods) {
      sfcCtx.nameAllocator.reserve(method.name);
    }
  }

  // 2. Kahn 拓扑排序编译 pageSchema.vars
  const rawVars = sfcCtx.ir.schema.vars ?? {};
  const varEntries = sortVarEntriesTopologically(
    Object.entries(rawVars),
    (cycleKeys) => {
      sfcCtx.addDiagnostic({
        code: 'VARS_CYCLE_DEPENDENCY',
        level: 'warning',
        message: `检测到页面变量初值循环依赖（${cycleKeys.join(', ')}），已按原声明顺序降级初始化`,
      });
    },
  );

  const staticVarsInit: Record<string, unknown> = {};
  const exprVarSources: Array<{ binding: unknown; key: string }> = [];
  const getterAccessors: Array<{ code: string; key: string }> = [];
  const setterAccessors: Array<{ code: string; key: string }> = [];

  for (const [key, rawDef] of varEntries) {
    const rawDefault = unwrapVarDefault(rawDef);
    if (isJSExpressionBinding(rawDefault)) {
      staticVarsInit[key] = undefined;
      exprVarSources.push({ binding: rawDefault, key });
    } else {
      staticVarsInit[key] = rawDefault;
    }
    if (isStateAccessorVar(rawDef)) {
      if (rawDef.accessor.getter?.value) {
        getterAccessors.push({ code: rawDef.accessor.getter.value, key });
      }
      if (rawDef.accessor.setter?.value) {
        setterAccessors.push({ code: rawDef.accessor.setter.value, key });
      }
    }
  }

  // 3. 校验 getter/setter，并最终确定只读纯 computed 变量集合
  const candidateComputed = new Set(sfcCtx.computedVarNames);
  const validGetters: Array<{ fnExpr: string; key: string }> = [];
  sfcCtx.computedVarNames.clear();
  for (const { code, key } of getterAccessors) {
    const checked = validateMethodExpression(`get_${key}`, code, sfcCtx.lang);
    if (checked.code === null) {
      sfcCtx.addDiagnostic({
        code: 'INVALID_METHOD_SYNTAX',
        level: 'warning',
        message: `变量 "${key}" 的 accessor.getter 语法校验失败，已跳过编译：${checked.error}`,
      });
      continue;
    }
    validGetters.push({ fnExpr: checked.code, key });
    if (candidateComputed.has(key)) {
      sfcCtx.computedVarNames.add(key);
    }
  }

  let varSettersOption = '';
  if (setterAccessors.length > 0) {
    const setterLines: string[] = [];
    for (const { code, key } of setterAccessors) {
      const checked = validateMethodExpression(`set_${key}`, code, sfcCtx.lang);
      if (checked.code === null) {
        sfcCtx.addDiagnostic({
          code: 'INVALID_METHOD_SYNTAX',
          level: 'warning',
          message: `变量 "${key}" 的 accessor.setter 语法校验失败，已跳过编译：${checked.error}`,
        });
        continue;
      }
      const keyCode = isValidJsIdentifier(key) ? key : JSON.stringify(key);
      setterLines.push(
        `    ${keyCode}: (nextValue${isTs ? ': unknown' : ''}) => (${checked.code}).call(ctx, nextValue),`,
      );
    }
    if (setterLines.length > 0) {
      varSettersOption = `,\n  varSetters: {\n${setterLines.join('\n')}\n  }`;
    }
  }

  // 4. 生成表单作用域 data 与 forms 映射
  sfcCtx.addImport('vue', 'reactive');
  const scopeEntries = [...sfcCtx.ir.formScopes.values()];
  const generatedScopes: FormScopeIR[] = [];
  if (isTier1) {
    const defaultScope = sfcCtx.ir.formScopes.get('default');
    const hasDefaultFormNode = [...sfcCtx.ir.nodeById.values()].some(
      (meta) =>
        meta.node.type === 'form' &&
        getFormScopeNameForNode(meta.node) === 'default',
    );
    const defaultNeeded =
      Boolean(defaultScope) &&
      (Object.keys(defaultScope?.initialData ?? {}).length > 0 ||
        hasDefaultFormNode ||
        sfcCtx.needsDefaultFormData ||
        sfcCtx.usedFormScopeNames.has('default'));
    if (defaultScope && defaultNeeded) generatedScopes.push(defaultScope);
    for (const scope of scopeEntries) {
      if (scope.scopeName !== 'default') generatedScopes.push(scope);
    }
  }
  if (!isTier1) generatedScopes.push(...scopeEntries);

  const formMapEntries: string[] = [];
  for (const scope of generatedScopes) {
    const initLiteral = toJsLiteral(scope.initialData, 0);
    const typeAnn = isTs ? '<Record<string, any>>' : '';
    sfcCtx.addState(
      `formData:${scope.scopeName}`,
      `const ${scope.dataVarName} = reactive${typeAnn}(${initLiteral});`,
    );
    const keyCode = isValidJsIdentifier(scope.scopeName)
      ? scope.scopeName
      : JSON.stringify(scope.scopeName);
    formMapEntries.push(`  ${keyCode}: ${scope.dataVarName},`);
  }

  const shouldEmitFormsMap = isTier1 ? sfcCtx.needsFormsMap : true;
  if (shouldEmitFormsMap) {
    const formsTypeAnn = isTs ? ': Record<string, Record<string, any>>' : '';
    const formsBody =
      formMapEntries.length > 0 ? `{\n${formMapEntries.join('\n')}\n}` : '{}';
    sfcCtx.addState('forms:map', `const forms${formsTypeAnn} = ${formsBody};`);
  }

  // 5. 生成 vars（Tier 1 直接 reactive，Tier 2 保留 rawVars + Proxy）
  const varsTypeAnn = isTs ? '<Record<string, any>>' : '';
  if (isTier1) {
    const initEntries: Record<string, unknown> = {};
    for (const [key] of varEntries) {
      if (sfcCtx.computedVarNames.has(key)) continue;
      initEntries[key] = staticVarsInit[key];
    }
    sfcCtx.addState(
      'vars:reactive',
      `const vars = reactive${varsTypeAnn}(${toJsLiteral(initEntries, 0)});`,
    );
  }
  if (!isTier1) {
    const rawVarsLiteral = buildRawVarsLiteral(
      varEntries,
      staticVarsInit,
      sfcCtx.computedVarNames,
    );
    sfcCtx.addState(
      'vars:raw',
      `const rawVars = reactive${varsTypeAnn}(${rawVarsLiteral});`,
    );
  }

  // 6. Tier 2 引入或内联 usePageContext()；Tier 1 彻底跳过
  if (!isTier1) {
    if (sfcCtx.mode === 'project') {
      sfcCtx.addImport('../composables/usePageContext', 'usePageContext');
    } else {
      const inlineCtx = buildInlineUsePageContext(sfcCtx.targetUi, sfcCtx.lang);
      for (const imp of inlineCtx.imports) {
        sfcCtx.addImport(imp.source, { named: imp.named });
      }
      sfcCtx.addStatement('inline:usePageContext', inlineCtx.code, 'helpers');
    }
    sfcCtx.addStatement(
      'pageContext:create',
      `const ctx = usePageContext({\n  formData,\n  forms,\n  vars: rawVars${varSettersOption},\n});`,
      'context',
    );
  }

  // 7. vars JSExpression 初值按拓扑顺序求值
  if (exprVarSources.length > 0) {
    const targetRoot = isTier1 ? 'vars' : 'rawVars';
    const assignLines = exprVarSources.map(({ binding, key }) => {
      const expr = compileBoundExpression(binding, sfcCtx, {
        formDataVar: 'formData',
        inTemplate: false,
      });
      return `${buildMemberAccess(targetRoot, key)} = ${expr};`;
    });
    sfcCtx.addStatement('vars:exprInit', assignLines.join('\n'), 'contextInit');
  }

  // 8. accessor.getter：纯只读变量直出 computed()，其余沿用 sync watchEffect
  for (const key of sfcCtx.computedVarNames) {
    sfcCtx.nameAllocator.reserve(key);
  }
  const nonPureGetters: Array<{ fnExpr: string; key: string }> = [];
  const pureGetters: Array<{ fnExpr: string; key: string }> = [];
  for (const getter of validGetters) {
    const isPure = sfcCtx.computedVarNames.has(getter.key);
    const bucket = isPure ? pureGetters : nonPureGetters;
    bucket.push(getter);
  }
  const pureByKey = new Map<string, { fnExpr: string; key: string }>();
  for (const getter of pureGetters) {
    pureByKey.set(getter.key, getter);
  }
  const orderedPure: Array<{ fnExpr: string; key: string }> = [];
  const visited = new Set<string>();
  const visitPure = (key: string): void => {
    if (visited.has(key)) return;
    visited.add(key);
    const getter = pureByKey.get(key);
    if (!getter) return;
    const deps = collectComputedGetterDependencies(getter.fnExpr);
    for (const dep of deps) {
      if (pureByKey.has(dep)) visitPure(dep);
    }
    orderedPure.push(getter);
  };
  for (const getter of pureGetters) visitPure(getter.key);

  for (const getter of orderedPure) {
    const built = buildComputedVarCode(getter.key, getter.fnExpr, sfcCtx);
    if (!built) {
      sfcCtx.computedVarNames.delete(getter.key);
      nonPureGetters.push(getter);
      continue;
    }
    sfcCtx.addStatement(`vars:computed:${getter.key}`, built.code, 'computed');
    if (!isTier1) {
      sfcCtx.addStatement(
        `vars:computedBridge:${getter.key}`,
        `Object.defineProperty(rawVars, ${JSON.stringify(getter.key)}, {\n  enumerable: true,\n  get: () => ${getter.key}.value,\n});`,
        'computed',
      );
    }
  }
  if (nonPureGetters.length > 0) {
    sfcCtx.addImport('vue', 'watchEffect');
    for (const { fnExpr, key } of nonPureGetters) {
      const guardVar = sfcCtx.nameAllocator.allocate(
        `_computing_${key}`,
        '_computingVar',
      );
      const targetExpr = buildMemberAccess(isTier1 ? 'vars' : 'rawVars', key);
      let getterCall = `(${fnExpr}).call(ctx)`;
      if (isTier1) {
        const rewritten = rewriteFunctionExpressionToScript(fnExpr, sfcCtx);
        getterCall = `(${rewritten.code})()`;
      }
      sfcCtx.addStatement(
        `vars:getter:${key}`,
        `let ${guardVar} = false;\nwatchEffect(\n  () => {\n    if (${guardVar}) return;\n    ${guardVar} = true;\n    try {\n      const nextVal = ${getterCall};\n      if (!Object.is(${targetExpr}, nextVal)) {\n        ${targetExpr} = nextVal;\n      }\n    } finally {\n      ${guardVar} = false;\n    }\n  },\n  { flush: 'sync' },\n);`,
        'watchers',
      );
    }
  }
  // 9. pageSchema.methods：Tier 1 顶层具名函数，Tier 2 沿用 ctx.bindMethods
  if (isTier1) {
    for (const { expr, name } of validMethods) {
      const desugared = desugarMethodToNative(name, expr, sfcCtx);
      sfcCtx.topLevelMethodNames.add(name);
      sfcCtx.addStatement(`method:${name}`, desugared.code, 'methods');
    }
  } else if (validMethods.length > 0) {
    const reservedTopLevel = new Set([
      '$confirm',
      '$forms',
      'aigen',
      'computed',
      'confirmAction',
      'ctx',
      'deepClone',
      'ElMessage',
      'ElMessageBox',
      'emitEvent',
      'find',
      'findAll',
      'findInstance',
      'findInstanceAll',
      'formData',
      'forms',
      'funcs',
      'getComponent',
      'getVar',
      'message',
      'Modal',
      'nextTick',
      'onEvent',
      'onMounted',
      'rawVars',
      'reactive',
      'ref',
      'replaceFormData',
      'request',
      'setVar',
      'state',
      'usePageContext',
      'vars',
      'watch',
      'watchEffect',
    ]);
    for (const scope of sfcCtx.ir.formScopes.values()) {
      reservedTopLevel.add(scope.dataVarName);
      if (scope.formRefName) reservedTopLevel.add(scope.formRefName);
    }

    const entriesCode = validMethods
      .map(({ expr, name }) => `  ${name}: ${expr},`)
      .join('\n');
    const safeDestructure = validMethods
      .map((m) => m.name)
      .filter((name) => !reservedTopLevel.has(name));
    for (const name of safeDestructure) {
      sfcCtx.topLevelMethodNames.add(name);
      sfcCtx.nameAllocator.reserve(name);
    }
    const destructureLine =
      safeDestructure.length > 0
        ? `\nconst { ${safeDestructure.join(', ')} } = funcs;`
        : '';
    sfcCtx.addStatement(
      'pageMethods:bind',
      `const funcs = ctx.bindMethods({\n${entriesCode}\n});${destructureLine}`,
      'methods',
    );
  } else {
    const emptyType = isTs ? ': Record<string, (...args: any[]) => any>' : '';
    sfcCtx.addStatement(
      'pageMethods:empty',
      `const funcs${emptyType} = {};`,
      'methods',
    );
  }
}

/**
 * 将已收集的组件 ref / 表单 / 弹窗门面注册进 `ctx.registerComponent(...)`
 * 保证 `this.find(id).validate()/resetData()/open()/close()/setAttr()/getValue()` 等方法 100% 可用
 */
export function emitContextDestructure(sfcCtx: SfcBuildContext): void {
  if (sfcCtx.deabstractionTier === 1) return;
  const statement = buildContextDestructureStatement(sfcCtx);
  if (!statement) return;
  sfcCtx.addStatement('pageContext:destructure', statement, 'context');
}

export function emitNodeFacadeRegistrations(sfcCtx: SfcBuildContext): void {
  if (sfcCtx.deabstractionTier === 1) return;
  if (sfcCtx.nodeFacades.size === 0) return;
  const isTs = sfcCtx.lang === 'ts';

  const lines: string[] = [];
  for (const spec of sfcCtx.nodeFacades.values()) {
    const needed =
      sfcCtx.facadeNodeIds.has(spec.id) ||
      (spec.alias !== undefined && sfcCtx.facadeNodeIds.has(spec.alias));
    if (!needed) continue;
    const attrVar = sfcCtx.getDynamicAttrVar(spec.id);
    const fieldAccess =
      spec.field && spec.formDataVar
        ? buildMemberAccess(spec.formDataVar, spec.field)
        : undefined;
    const valRead = fieldAccess ?? `${spec.refVar}.value?.modelValue`;
    const valWrite = fieldAccess ? `${fieldAccess} = val` : `void val`;
    const valClear = fieldAccess ? `${fieldAccess} = undefined` : '';

    const facadeProps: string[] = [
      `  getRef: () => ${spec.refVar}.value,`,
      `  setAttr: (k${isTs ? ': string' : ''}, v${isTs ? ': unknown' : ''}) => { ${attrVar ? `${attrVar}[k] = v;` : `if (${spec.refVar}.value) ${spec.refVar}.value[k] = v;`} },`,
      `  getAttr: (k${isTs ? ': string' : ''}) => ${attrVar ? `${attrVar}[k] ?? ${spec.refVar}.value?.[k]` : `${spec.refVar}.value?.[k]`},`,
      `  setValue: (val${isTs ? ': unknown' : ''}) => { ${valWrite}; },`,
      `  getValue: () => ${valRead},`,
      `  reset: () => { ${spec.isForm ? `${spec.refVar}.value?.resetFields?.();` : valClear ? `${valClear};` : ''} },`,
      `  clear: () => { ${valClear ? `${valClear};` : ''} },`,
    ];

    if (spec.isForm && spec.formDataVar) {
      const validateCall =
        sfcCtx.targetUi === 'antd'
          ? `async () => (${spec.refVar}.value?.validateFields ? await ${spec.refVar}.value.validateFields() : ${spec.formDataVar})`
          : `async () => { await ${spec.refVar}.value?.validate?.(); return ${spec.formDataVar}; }`;
      const replaceHelper = ensureReplaceFormDataHelper(sfcCtx);

      facadeProps.push(
        `  validate: ${validateCall},`,
        `  clearValidate: (p${isTs ? '?: string | string[]' : ''}) => ${spec.refVar}.value?.clearValidate?.(p),`,
        `  resetFields: () => ${spec.refVar}.value?.resetFields?.(),`,
        `  resetData: () => { ${spec.refVar}.value?.resetFields?.(); },`,
        `  getData: () => ${spec.formDataVar},`,
        `  setData: (data${isTs ? ': Record<string, unknown>' : ''}, opts${isTs ? '?: { replace?: boolean }' : ''}) => { if (opts?.replace) { ${replaceHelper}(${spec.formDataVar}, data); return; } Object.assign(${spec.formDataVar}, data); },`,
        `  replaceData: (data${isTs ? ': Record<string, unknown>' : ''}) => { ${replaceHelper}(${spec.formDataVar}, data); },`,
      );
    }

    if (spec.isModal && spec.modalOpenVar) {
      facadeProps.push(
        `  open: () => { ${spec.modalOpenVar}.value = true; },`,
        `  close: () => { ${spec.modalOpenVar}.value = false; },`,
        `  toggle: () => { ${spec.modalOpenVar}.value = !${spec.modalOpenVar}.value; },`,
      );
    }

    if (spec.isTable) {
      const selectedRowsVar = sfcCtx.getTableSelectedRowsVar(spec.id);
      const selectedKeysVar = sfcCtx.getTableSelectedKeysVar(spec.id);
      const selMeta = sfcCtx.getTableSelectionMeta(spec.id);
      if (sfcCtx.targetUi === 'antd') {
        let getRowsExpr = selectedRowsVar
          ? `[...${selectedRowsVar}.value]`
          : '[]';
        if (selectedRowsVar && selectedKeysVar && selMeta?.dataExpr) {
          const helperName = sfcCtx.ensureCollectRowsByKeysHelper();
          const childrenArg = selMeta.childrenKey
            ? `, ${JSON.stringify(selMeta.childrenKey)}`
            : '';
          getRowsExpr = `${selectedRowsVar}.value.length > 0 || ${selectedKeysVar}.value.length === 0 ? [...${selectedRowsVar}.value] : ${helperName}(${selMeta.dataExpr}, ${selectedKeysVar}.value, ${JSON.stringify(selMeta.rowKey)}${childrenArg})`;
        }
        const clearParts: string[] = [];
        if (selectedKeysVar) clearParts.push(`${selectedKeysVar}.value = [];`);
        if (selectedRowsVar) clearParts.push(`${selectedRowsVar}.value = [];`);
        if (selMeta?.clearForwardCall) {
          clearParts.push(selMeta.clearForwardCall);
        }
        const sortStateVar = sfcCtx.getTableSortStateVar(spec.id);
        facadeProps.push(
          `  getSelectedRows: () => ${getRowsExpr},`,
          `  getSelectedRowKeys: () => ${selectedKeysVar ? `[...${selectedKeysVar}.value]` : '[]'},`,
          `  clearSelection: () => { ${clearParts.join(' ')} },`,
          `  clearSort: () => { ${sortStateVar ? `${sortStateVar}.value = {}; ` : ''}${spec.refVar}.value?.clearSort?.(); },`,
        );
      } else {
        const rowKeyLiteral = JSON.stringify(selMeta?.rowKey || 'id');
        let fallbackRowsExpr = selectedRowsVar
          ? `[...${selectedRowsVar}.value]`
          : '[]';
        if (selectedRowsVar && selectedKeysVar && selMeta?.dataExpr) {
          const helperName = sfcCtx.ensureCollectRowsByKeysHelper();
          const childrenArg = selMeta.childrenKey
            ? `, ${JSON.stringify(selMeta.childrenKey)}`
            : '';
          fallbackRowsExpr = `${selectedRowsVar}.value.length > 0 || ${selectedKeysVar}.value.length === 0 ? [...${selectedRowsVar}.value] : ${helperName}(${selMeta.dataExpr}, ${selectedKeysVar}.value, ${rowKeyLiteral}${childrenArg})`;
        }
        const getRowsExpr =
          selMeta?.selectionType === 'radio'
            ? fallbackRowsExpr
            : `${spec.refVar}.value?.getSelectionRows?.() ?? ${spec.refVar}.value?.getSelectedRows?.() ?? (${fallbackRowsExpr})`;
        const getKeysExpr =
          selMeta?.selectionType === 'radio'
            ? selectedKeysVar
              ? `[...${selectedKeysVar}.value]`
              : '[]'
            : `(${getRowsExpr}).map((r${isTs ? ': any' : ''}) => r?.[${rowKeyLiteral}]).filter((k${isTs ? ': unknown' : ''}) => k !== undefined && k !== null)`;
        const clearParts: string[] = [];
        if (selectedKeysVar) clearParts.push(`${selectedKeysVar}.value = [];`);
        if (selectedRowsVar) clearParts.push(`${selectedRowsVar}.value = [];`);
        if (selMeta?.selectionType === 'radio') {
          if (selMeta.clearForwardCall) {
            clearParts.push(selMeta.clearForwardCall);
          }
        } else {
          clearParts.push(`${spec.refVar}.value?.clearSelection?.();`);
        }
        facadeProps.push(
          `  getSelectedRows: () => ${getRowsExpr},`,
          `  getSelectedRowKeys: () => ${getKeysExpr},`,
          `  clearSelection: () => { ${clearParts.join(' ')} },`,
          `  clearSort: () => { ${spec.refVar}.value?.clearSort?.(); },`,
        );
      }
    }

    const aliasArg = spec.alias ? `, ${JSON.stringify(spec.alias)}` : '';
    lines.push(
      `ctx.registerComponent(${JSON.stringify(spec.id)}, {\n${facadeProps.join('\n')}\n}${aliasArg});`,
    );
  }

  if (lines.length === 0) return;
  sfcCtx.addStatement('facades:register', lines.join('\n'), 'facades');
}
