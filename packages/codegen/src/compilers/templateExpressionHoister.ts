import type { SfcBuildContext } from '../core/sfcBuildContext';

import { toCamelCase, toSingleQuotedJsString } from '../core/naming';
import { appendComputedValueAccess } from './expressionCompiler';

export interface TemplateExpressionAnalysis {
  hasCall: boolean;
  length: number;
  plusCount: number;
  rowVars: string[];
  ternaryDepth: number;
  usesRowScope: boolean;
}

export interface HoistTemplateExpressionOptions {
  attrName?: string;
  formDataVar?: string;
  hint?: string;
  inTableCell?: boolean;
  nodeId?: string;
  repeatedConditionMap?: Map<string, string>;
}

interface Token {
  type: 'ident' | 'literal' | 'op' | 'punct';
  value: string;
}

interface ParsedJsLiteral {
  code: string;
  kind: 'boolean' | 'null' | 'number' | 'string';
  value: unknown;
}

interface TernaryParts {
  alt: string;
  cond: string;
  cons: string;
}

interface MappingChain {
  allStrings: boolean;
  baseLeft: string;
  branches: Array<{ keyCode: string; resultCode: string }>;
  fallbackCode: string;
}

interface HoisterState {
  computedCache: Map<string, string>;
  conditionVars: Map<string, string>;
  formatCurrencyName?: string;
  functionCache: Map<string, string>;
  mapCache: Map<string, string>;
  objectComputedCache: Map<string, string>;
}

const ROW_SCOPE_VARS = ['row', 'record', 'rowIndex', 'text'] as const;
const ROW_SCOPE_VAR_SET = new Set<string>(ROW_SCOPE_VARS);
const VALID_IDENTIFIER_KEY_RE = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;
const NON_CALL_PREFIX_WORDS = new Set([
  'await',
  'delete',
  'function',
  'if',
  'new',
  'return',
  'typeof',
  'void',
  'while',
]);

const hoisterStates = new WeakMap<SfcBuildContext, HoisterState>();

function getHoisterState(sfcCtx: SfcBuildContext): HoisterState {
  let state = hoisterStates.get(sfcCtx);
  if (!state) {
    state = {
      computedCache: new Map(),
      conditionVars: new Map(),
      functionCache: new Map(),
      mapCache: new Map(),
      objectComputedCache: new Map(),
    };
    hoisterStates.set(sfcCtx, state);
  }
  return state;
}

function skipQuoted(src: string, startIdx: number): number {
  const quote = src[startIdx];
  let i = startIdx + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    i += 1;
  }
  return src.length;
}

function findMatchingBrace(src: string, startIdx: number): number {
  let depth = 1;
  let i = startIdx;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "'" || ch === '"') {
      i = skipQuoted(src, i);
      continue;
    }
    if (ch === '`') {
      i = skipTemplateLiteral(src, i);
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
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

function skipTemplateLiteral(src: string, startIdx: number): number {
  let i = startIdx + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') return i + 1;
    if (ch === '$' && src[i + 1] === '{') {
      const close = findMatchingBrace(src, i + 2);
      if (close === -1) return src.length;
      i = close + 1;
      continue;
    }
    i += 1;
  }
  return src.length;
}

function findMatchingBracket(src: string, openIdx: number): number {
  const open = src[openIdx];
  const close = open === '(' ? ')' : open === '[' ? ']' : '}';
  let depth = 0;
  let i = openIdx;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "'" || ch === '"') {
      i = skipQuoted(src, i);
      continue;
    }
    if (ch === '`') {
      i = skipTemplateLiteral(src, i);
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (ch === open) {
      depth += 1;
    } else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  const len = src.length;
  let i = 0;
  while (i < len) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2);
      i = nl === -1 ? len : nl + 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      i = skipQuoted(src, i);
      tokens.push({ type: 'literal', value: "'" });
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < len) {
        const c = src[i];
        if (c === '\\') {
          i += 2;
          continue;
        }
        if (c === '`') {
          i += 1;
          break;
        }
        if (c === '$' && src[i + 1] === '{') {
          const close = findMatchingBrace(src, i + 2);
          if (close === -1) {
            i = len;
            break;
          }
          tokens.push(...tokenize(src.slice(i + 2, close)));
          i = close + 1;
          continue;
        }
        i += 1;
      }
      tokens.push({ type: 'literal', value: '`' });
      continue;
    }
    if (/[a-z_$]/i.test(ch)) {
      let j = i + 1;
      while (j < len && /[\w$]/.test(src[j])) j += 1;
      tokens.push({ type: 'ident', value: src.slice(i, j) });
      i = j;
      continue;
    }
    if (/\d/.test(ch)) {
      let j = i + 1;
      while (j < len && /[\w.]/.test(src[j])) j += 1;
      tokens.push({ type: 'literal', value: src.slice(i, j) });
      i = j;
      continue;
    }
    const three = src.slice(i, i + 3);
    if (three === '===' || three === '!==' || three === '...') {
      tokens.push({ type: 'op', value: three });
      i += 3;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (
      two === '==' ||
      two === '!=' ||
      two === '>=' ||
      two === '<=' ||
      two === '&&' ||
      two === '||' ||
      two === '??' ||
      two === '?.' ||
      two === '=>' ||
      two === '++' ||
      two === '--' ||
      two === '+=' ||
      two === '-=' ||
      two === '*=' ||
      two === '/=' ||
      two === '**'
    ) {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }
    if ('+-*/%<>=!&|^~?:'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    tokens.push({ type: 'punct', value: ch });
    i += 1;
  }
  return tokens;
}

function isCallParenPrev(prev: Token | undefined): prev is Token {
  if (!prev) return false;
  if (prev.type === 'ident') return true;
  return prev.value === ')' || prev.value === ']' || prev.value === '?.';
}

function analyzeTokens(tokens: Token[]): {
  hasCall: boolean;
  plusCount: number;
  rowVarSet: Set<string>;
} {
  let hasCall = false;
  let plusCount = 0;
  const rowVarSet = new Set<string>();
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : undefined;
    const next = i + 1 < tokens.length ? tokens[i + 1] : undefined;
    if (token.type === 'op' && token.value === '+') {
      plusCount += 1;
      continue;
    }
    if (
      token.type === 'punct' &&
      token.value === '(' &&
      isCallParenPrev(prev)
    ) {
      if (!NON_CALL_PREFIX_WORDS.has(prev.value)) {
        hasCall = true;
      }
      continue;
    }
    if (token.type === 'ident' && ROW_SCOPE_VAR_SET.has(token.value)) {
      const prevIsMember = prev?.value === '.' || prev?.value === '?.';
      const isObjectKey =
        next?.value === ':' &&
        (prev?.value === '{' ||
          prev?.value === ',' ||
          prev === undefined ||
          prev.value === '(');
      if (!prevIsMember && !isObjectKey) {
        rowVarSet.add(token.value);
      }
    }
  }
  return { hasCall, plusCount, rowVarSet };
}

function findTopLevelQuestion(src: string): number {
  let bracketDepth = 0;
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "'" || ch === '"') {
      i = skipQuoted(src, i);
      continue;
    }
    if (ch === '`') {
      i = skipTemplateLiteral(src, i);
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      bracketDepth += 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      if (bracketDepth > 0) bracketDepth -= 1;
    } else if (ch === '?' && bracketDepth === 0) {
      const next = src[i + 1];
      if (next === '?' || next === '.') {
        i += 2;
        continue;
      }
      return i;
    }
    i += 1;
  }
  return -1;
}

function findMatchingColon(src: string, startIdx: number): number {
  let bracketDepth = 0;
  let ternaryDepth = 0;
  let i = startIdx;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "'" || ch === '"') {
      i = skipQuoted(src, i);
      continue;
    }
    if (ch === '`') {
      i = skipTemplateLiteral(src, i);
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      bracketDepth += 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      if (bracketDepth > 0) bracketDepth -= 1;
    } else if (bracketDepth === 0) {
      if (ch === '?') {
        const next = src[i + 1];
        if (next === '?' || next === '.') {
          i += 2;
          continue;
        }
        ternaryDepth += 1;
      } else if (ch === ':') {
        if (ternaryDepth === 0) return i;
        ternaryDepth -= 1;
      }
    }
    i += 1;
  }
  return -1;
}

function splitTopLevelTernary(src: string): null | TernaryParts {
  const trimmed = stripOuterParens(src.trim());
  if (!trimmed) return null;
  const q = findTopLevelQuestion(trimmed);
  if (q === -1) return null;
  const colon = findMatchingColon(trimmed, q + 1);
  if (colon === -1) return null;
  return {
    alt: trimmed.slice(colon + 1).trim(),
    cond: trimmed.slice(0, q).trim(),
    cons: trimmed.slice(q + 1, colon).trim(),
  };
}

function computeObjectEntryDepth(entry: string): number {
  const colonIdx = findMatchingColon(entry, 0);
  if (colonIdx !== -1) {
    return computeTernaryDepth(entry.slice(colonIdx + 1));
  }
  return computeTernaryDepth(entry);
}

function computeTernaryDepth(src: string): number {
  const trimmed = src.trim();
  if (!trimmed) return 0;
  const top = splitTopLevelTernary(trimmed);
  if (top) {
    return (
      1 +
      Math.max(
        computeTernaryDepth(top.cond),
        computeTernaryDepth(top.cons),
        computeTernaryDepth(top.alt),
      )
    );
  }
  let maxDepth = 0;
  let i = 0;
  while (i < trimmed.length) {
    const ch = trimmed[i];
    if (ch === "'" || ch === '"') {
      i = skipQuoted(trimmed, i);
      continue;
    }
    if (ch === '`') {
      i = skipTemplateLiteral(trimmed, i);
      continue;
    }
    if (ch === '/' && trimmed[i + 1] === '/') {
      const nl = trimmed.indexOf('\n', i + 2);
      i = nl === -1 ? trimmed.length : nl + 1;
      continue;
    }
    if (ch === '/' && trimmed[i + 1] === '*') {
      const end = trimmed.indexOf('*/', i + 2);
      i = end === -1 ? trimmed.length : end + 2;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      const close = findMatchingBracket(trimmed, i);
      if (close !== -1) {
        const inner = trimmed.slice(i + 1, close);
        const segments = splitTopLevelObjectEntries(inner);
        let innerDepth = 0;
        for (const segment of segments) {
          const segmentDepth =
            ch === '{'
              ? computeObjectEntryDepth(segment)
              : computeTernaryDepth(segment);
          if (segmentDepth > innerDepth) innerDepth = segmentDepth;
        }
        if (innerDepth > maxDepth) maxDepth = innerDepth;
        i = close + 1;
        continue;
      }
    }
    i += 1;
  }
  return maxDepth;
}

export function analyzeTemplateExpression(
  expr: string,
): TemplateExpressionAnalysis {
  const source = String(expr ?? '');
  try {
    const tokens = tokenize(source);
    const { hasCall, plusCount, rowVarSet } = analyzeTokens(tokens);
    const ternaryDepth = computeTernaryDepth(source);
    const rowVars = ROW_SCOPE_VARS.filter((v) => rowVarSet.has(v));
    return {
      hasCall,
      length: source.length,
      plusCount,
      rowVars,
      ternaryDepth,
      usesRowScope: rowVars.length > 0,
    };
  } catch {
    return {
      hasCall: false,
      length: source.length,
      plusCount: 0,
      rowVars: [],
      ternaryDepth: 0,
      usesRowScope: false,
    };
  }
}

function stripOuterParens(src: string): string {
  let current = src.trim();
  while (current.startsWith('(') && current.endsWith(')')) {
    const close = findMatchingBracket(current, 0);
    if (close !== current.length - 1) break;
    const inner = current.slice(1, -1).trim();
    if (!inner) break;
    current = inner;
  }
  return current;
}

function findTopLevelEquality(src: string): null | {
  left: string;
  op: string;
  right: string;
} {
  const trimmed = stripOuterParens(src);
  let bracketDepth = 0;
  let i = 0;
  while (i < trimmed.length) {
    const ch = trimmed[i];
    if (ch === "'" || ch === '"') {
      i = skipQuoted(trimmed, i);
      continue;
    }
    if (ch === '`') {
      i = skipTemplateLiteral(trimmed, i);
      continue;
    }
    if (ch === '/' && trimmed[i + 1] === '/') {
      const nl = trimmed.indexOf('\n', i + 2);
      i = nl === -1 ? trimmed.length : nl + 1;
      continue;
    }
    if (ch === '/' && trimmed[i + 1] === '*') {
      const end = trimmed.indexOf('*/', i + 2);
      i = end === -1 ? trimmed.length : end + 2;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      bracketDepth += 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      if (bracketDepth > 0) bracketDepth -= 1;
    } else if (ch === '=' && bracketDepth === 0) {
      if (trimmed.startsWith('===', i)) {
        const left = trimmed.slice(0, i).trim();
        const right = trimmed.slice(i + 3).trim();
        if (left && right && !right.startsWith('=')) {
          return { left, op: '===', right };
        }
        i += 3;
        continue;
      }
      if (
        trimmed[i + 1] === '=' &&
        trimmed[i - 1] !== '!' &&
        trimmed[i - 1] !== '='
      ) {
        const left = trimmed.slice(0, i).trim();
        const right = trimmed.slice(i + 2).trim();
        if (left && right && !right.startsWith('=')) {
          return { left, op: '==', right };
        }
        i += 2;
        continue;
      }
    }
    i += 1;
  }
  return null;
}

function decodeJsStringLiteral(raw: string): null | string {
  const trimmed = raw.trim();
  if (trimmed.length < 2) return null;
  const quote = trimmed[0];
  if (
    (quote !== "'" && quote !== '"') ||
    trimmed[trimmed.length - 1] !== quote
  ) {
    return null;
  }
  let out = '';
  for (let i = 1; i < trimmed.length - 1; i += 1) {
    const ch = trimmed[i];
    if (ch !== '\\') {
      if (ch === quote) return null;
      out += ch;
      continue;
    }
    i += 1;
    if (i >= trimmed.length - 1) return null;
    const esc = trimmed[i];
    switch (esc) {
      case '0': {
        out += '\0';
        break;
      }
      case 'b': {
        out += '\b';
        break;
      }
      case 'f': {
        out += '\f';
        break;
      }
      case 'n': {
        out += '\n';
        break;
      }
      case 'r': {
        out += '\r';
        break;
      }
      case 't': {
        out += '\t';
        break;
      }
      case 'u': {
        if (trimmed[i + 1] === '{') {
          const closeIdx = trimmed.indexOf('}', i + 2);
          const hex = closeIdx === -1 ? '' : trimmed.slice(i + 2, closeIdx);
          if (!/^[0-9a-f]+$/i.test(hex)) return null;
          out += String.fromCodePoint(Number.parseInt(hex, 16));
          i = closeIdx;
        } else {
          const hex = trimmed.slice(i + 1, i + 5);
          if (!/^[0-9a-f]{4}$/i.test(hex)) return null;
          out += String.fromCodePoint(Number.parseInt(hex, 16));
          i += 4;
        }
        break;
      }
      case 'v': {
        out += '\v';
        break;
      }
      case 'x': {
        const hex = trimmed.slice(i + 1, i + 3);
        if (!/^[0-9a-f]{2}$/i.test(hex)) return null;
        out += String.fromCodePoint(Number.parseInt(hex, 16));
        i += 2;
        break;
      }
      default: {
        out += esc;
        break;
      }
    }
  }
  return out;
}

function parseJsLiteralLiteral(raw: string): null | ParsedJsLiteral {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const decoded = decodeJsStringLiteral(trimmed);
  if (decoded !== null) {
    return {
      code: toSingleQuotedJsString(decoded),
      kind: 'string',
      value: decoded,
    };
  }
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    return {
      code: trimmed,
      kind: 'number',
      value: Number(trimmed),
    };
  }
  if (trimmed === 'true' || trimmed === 'false') {
    return {
      code: trimmed,
      kind: 'boolean',
      value: trimmed === 'true',
    };
  }
  if (trimmed === 'null') {
    return { code: 'null', kind: 'null', value: null };
  }
  return null;
}

function normalizeExprKey(expr: string): string {
  return expr.replaceAll(/\s+/g, ' ').trim();
}

function formatMapKeyLiteral(literal: ParsedJsLiteral): string {
  if (
    literal.kind === 'string' &&
    VALID_IDENTIFIER_KEY_RE.test(String(literal.value))
  ) {
    return String(literal.value);
  }
  return literal.code;
}

function extractMappingChain(expr: string): MappingChain | null {
  const branches: Array<{
    keyLiteral: ParsedJsLiteral;
    result: ParsedJsLiteral;
  }> = [];
  let baseLeft = '';
  let fallbackRaw = '';
  let current = expr.trim();
  let guard = 0;
  while (current && guard < 32) {
    guard += 1;
    const parts = splitTopLevelTernary(current);
    if (!parts) {
      fallbackRaw = current;
      break;
    }
    if (splitTopLevelTernary(parts.cons)) return null;
    const eq = findTopLevelEquality(parts.cond);
    if (!eq) return null;
    const leftLiteral = parseJsLiteralLiteral(eq.left);
    const rightLiteral = parseJsLiteralLiteral(eq.right);
    if (leftLiteral && rightLiteral) return null;
    let predicateLiteral: null | ParsedJsLiteral = null;
    let otherSide = '';
    if (leftLiteral) {
      predicateLiteral = leftLiteral;
      otherSide = eq.right;
    } else if (rightLiteral) {
      predicateLiteral = rightLiteral;
      otherSide = eq.left;
    } else {
      return null;
    }
    if (predicateLiteral === null) return null;
    if (
      predicateLiteral.kind === 'null' ||
      predicateLiteral.kind === 'boolean'
    ) {
      return null;
    }
    const normalizedOther = normalizeExprKey(otherSide);
    if (!normalizedOther) return null;
    if (!baseLeft) {
      baseLeft = otherSide.trim();
    } else if (normalizeExprKey(baseLeft) !== normalizedOther) {
      return null;
    }
    const resultLiteral = parseJsLiteralLiteral(parts.cons);
    if (!resultLiteral) return null;
    branches.push({
      keyLiteral: predicateLiteral,
      result: resultLiteral,
    });
    const nextAlt = splitTopLevelTernary(parts.alt);
    if (nextAlt) {
      current = parts.alt.trim();
      continue;
    }
    fallbackRaw = parts.alt.trim();
    break;
  }
  if (branches.length === 0 || !baseLeft) return null;
  let fallbackCode: string;
  let fallbackIsString = false;
  if (fallbackRaw === 'undefined') {
    fallbackCode = 'undefined';
  } else {
    const fallbackLiteral = parseJsLiteralLiteral(fallbackRaw);
    if (!fallbackLiteral) return null;
    fallbackCode = fallbackLiteral.code;
    fallbackIsString = fallbackLiteral.kind === 'string';
  }
  const branchKeys = new Set<string>();
  for (const branch of branches) {
    const keyId = `${branch.keyLiteral.kind}:${String(branch.keyLiteral.value)}`;
    if (branchKeys.has(keyId)) return null;
    branchKeys.add(keyId);
  }
  const allStrings =
    fallbackIsString && branches.every((b) => b.result.kind === 'string');
  return {
    allStrings,
    baseLeft,
    branches: branches.map((b) => ({
      keyCode: formatMapKeyLiteral(b.keyLiteral),
      resultCode: b.result.code,
    })),
    fallbackCode,
  };
}

function pascalCase(input: string): string {
  const camel = toCamelCase(input, 'Value');
  if (!camel) return 'Value';
  return camel.charAt(0).toUpperCase() + camel.slice(1);
}

function screamingSnake(input: string): string {
  return toCamelCase(input, 'exprValue')
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replaceAll(/[^a-z0-9]+/gi, '_')
    .toUpperCase();
}

function lastMemberProp(expr: string): string {
  const trimmed = expr.trim();
  const dotMatch = /\.([a-z_$][\w$]*)\s*$/i.exec(trimmed);
  if (dotMatch?.[1]) return dotMatch[1];
  const bracketMatch = /\[['"]([^'"]+)['"]\]\s*$/.exec(trimmed);
  if (bracketMatch?.[1]) return bracketMatch[1];
  return '';
}

function deriveSemanticName(
  options: HoistTemplateExpressionOptions,
  baseProp = '',
): string {
  const attr = options.attrName ? toCamelCase(options.attrName, '') : '';
  const base = baseProp ? toCamelCase(baseProp, '') : '';
  const hintCamel = options.hint ? toCamelCase(options.hint, '') : '';
  if (
    base &&
    !attr &&
    hintCamel &&
    hintCamel.length > base.length &&
    hintCamel.startsWith(base)
  ) {
    return hintCamel;
  }
  if (base && attr && base !== attr && !base.endsWith(pascalCase(attr))) {
    return `${base}${pascalCase(attr)}`;
  }
  if (base && !attr) return base;
  if (attr && !base) return attr;
  if (base) return base;
  if (hintCamel) return hintCamel;
  if (options.nodeId) return toCamelCase(options.nodeId, 'exprValue');
  return 'exprValue';
}

function deriveHoistBaseName(options: HoistTemplateExpressionOptions): string {
  if (options.hint && options.hint.trim()) {
    return toCamelCase(options.hint, 'exprValue');
  }
  const attr = options.attrName ? toCamelCase(options.attrName, '') : '';
  if (attr) return attr;
  if (options.nodeId) return toCamelCase(options.nodeId, 'exprValue');
  return 'exprValue';
}

function isRepeatedCondition(
  condition: string,
  repeatedConditionMap?: Map<string, string>,
): { preferredName?: string; repeated: boolean } {
  if (!repeatedConditionMap || repeatedConditionMap.size === 0) {
    return { repeated: false };
  }
  const key = normalizeExprKey(condition);
  for (const [rawKey, value] of repeatedConditionMap.entries()) {
    if (normalizeExprKey(rawKey) === key) {
      return {
        preferredName: value && value.trim() ? value.trim() : undefined,
        repeated: true,
      };
    }
  }
  return { repeated: false };
}

export function extractTemplateTernaryCondition(
  expr: string,
): string | undefined {
  try {
    const parts = splitTopLevelTernary(expr);
    return parts ? parts.cond : undefined;
  } catch {
    return undefined;
  }
}

export function collectRepeatedConditions(
  expressions: string[],
): Map<string, string> {
  const counts = new Map<string, { count: number; raw: string }>();
  for (const expr of expressions) {
    const cond = extractTemplateTernaryCondition(expr);
    if (!cond) continue;
    const key = normalizeExprKey(cond);
    if (!key) continue;
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, { count: 1, raw: cond.trim() });
    }
  }
  const repeated = new Map<string, string>();
  for (const { count, raw } of counts.values()) {
    if (count >= 2) repeated.set(raw, '');
  }
  return repeated;
}

function emitTernaryReturnStatements(
  src: string,
  indentLevel: number,
): string[] {
  const pad = ' '.repeat(indentLevel);
  const lines: string[] = [];
  let current = src.trim();
  let guard = 0;
  while (current && guard < 64) {
    guard += 1;
    const parts = splitTopLevelTernary(current);
    if (!parts) {
      lines.push(`${pad}return ${current};`);
      break;
    }
    lines.push(`${pad}if (${parts.cond}) {`);
    if (splitTopLevelTernary(parts.cons)) {
      lines.push(...emitTernaryReturnStatements(parts.cons, indentLevel + 2));
    } else {
      lines.push(`${pad}  return ${parts.cons};`);
    }
    lines.push(`${pad}}`);
    if (splitTopLevelTernary(parts.alt)) {
      current = parts.alt.trim();
      continue;
    }
    lines.push(`${pad}return ${parts.alt};`);
    break;
  }
  return lines;
}

function ensureMappingChainHoist(
  expr: string,
  chain: MappingChain,
  sfcCtx: SfcBuildContext,
  state: HoisterState,
  options: HoistTemplateExpressionOptions,
): string {
  const cacheKey = `map::${expr}`;
  const cached = state.mapCache.get(cacheKey);
  if (cached) return cached;

  const baseProp = lastMemberProp(chain.baseLeft);
  const semantic = deriveSemanticName(options, baseProp || 'status');
  const mapName = sfcCtx.nameAllocator.allocateExact(
    `${screamingSnake(semantic)}_MAP`,
    'EXPR_MAP',
  );
  const fnName = sfcCtx.nameAllocator.allocate(
    `get${pascalCase(semantic)}`,
    'getExprValue',
  );
  const entryLines = chain.branches
    .map((branch) => {
      const resultCode = appendComputedValueAccess(
        branch.resultCode,
        sfcCtx.computedVarNames,
      );
      return `  ${branch.keyCode}: ${resultCode},`;
    })
    .join('\n');
  const fallbackCode = appendComputedValueAccess(
    chain.fallbackCode,
    sfcCtx.computedVarNames,
  );
  const valueType = chain.allStrings ? 'string' : 'any';
  const returnType = chain.allStrings ? 'string' : 'any';
  const isTs = sfcCtx.lang === 'ts';
  const mapCode = isTs
    ? `const ${mapName}: Record<string, ${valueType}> = {\n${entryLines}\n};`
    : `const ${mapName} = {\n${entryLines}\n};`;
  const fnCode = isTs
    ? `function ${fnName}(val: unknown): ${returnType} {\n  if (val === null || val === undefined) return ${fallbackCode};\n  const key = String(val);\n  return Object.prototype.hasOwnProperty.call(${mapName}, key) ? ${mapName}[key] : ${fallbackCode};\n}`
    : `function ${fnName}(val) {\n  if (val === null || val === undefined) return ${fallbackCode};\n  const key = String(val);\n  return Object.prototype.hasOwnProperty.call(${mapName}, key) ? ${mapName}[key] : ${fallbackCode};\n}`;
  sfcCtx.addStatement(`expr:map:${mapName}`, mapCode, 'helpers');
  sfcCtx.addStatement(`expr:fn:${fnName}`, fnCode, 'helpers');
  const callExpr = `${fnName}(${chain.baseLeft})`;
  state.mapCache.set(cacheKey, callExpr);
  return callExpr;
}

function ensureConditionComputed(
  condition: string,
  sfcCtx: SfcBuildContext,
  state: HoisterState,
  preferredName?: string,
): string {
  const key = normalizeExprKey(condition);
  const existing = state.conditionVars.get(key);
  if (existing) return existing;
  const eq = findTopLevelEquality(condition);
  let hint = preferredName;
  if (!hint && eq) {
    const leftLiteral = parseJsLiteralLiteral(eq.left);
    const rightLiteral = parseJsLiteralLiteral(eq.right);
    const literal = leftLiteral ?? rightLiteral;
    let otherRaw = eq.left;
    if (leftLiteral) otherRaw = eq.right;
    const prop = lastMemberProp(otherRaw);
    if (literal && prop && literal.kind === 'string') {
      const suffixMatch = /(Mode|Status|State|Type|Kind)$/i.exec(prop);
      const suffix = suffixMatch?.[1] ?? '';
      hint = suffix
        ? `is${pascalCase(String(literal.value))}${suffix}`
        : `is${pascalCase(prop)}${pascalCase(String(literal.value))}`;
    } else if (prop) {
      hint = `is${pascalCase(prop)}`;
    }
  }
  const varName = sfcCtx.nameAllocator.allocate(
    hint || 'conditionFlag',
    'conditionFlag',
  );
  sfcCtx.addImport('vue', 'computed');
  const scriptCondition = appendComputedValueAccess(
    condition,
    sfcCtx.computedVarNames,
  );
  sfcCtx.addStatement(
    `expr:condition:${varName}`,
    `const ${varName} = computed(() => (${scriptCondition}));`,
    'computed',
  );
  state.conditionVars.set(key, varName);
  return varName;
}

function ensurePageComputed(
  expr: string,
  sfcCtx: SfcBuildContext,
  state: HoisterState,
  options: HoistTemplateExpressionOptions,
  repeatedCondition?: { condition: string; preferredName?: string },
): string {
  const cacheKey = repeatedCondition
    ? `repeated-computed::${options.hint ?? options.attrName ?? ''}::${expr}`
    : `computed::${expr}`;
  const cached = state.computedCache.get(cacheKey);
  if (cached) return cached;
  const baseName = deriveHoistBaseName(options);
  const varName = sfcCtx.nameAllocator.allocate(baseName, 'exprValue');
  sfcCtx.addImport('vue', 'computed');
  const scriptExpr = appendComputedValueAccess(expr, sfcCtx.computedVarNames);
  let code: string;
  if (repeatedCondition) {
    const condVar = ensureConditionComputed(
      repeatedCondition.condition,
      sfcCtx,
      state,
      repeatedCondition.preferredName,
    );
    const parts = splitTopLevelTernary(scriptExpr);
    code = parts
      ? `const ${varName} = computed(() => ${condVar}.value ? ${parts.cons} : ${parts.alt});`
      : `const ${varName} = computed(() => (${scriptExpr}));`;
  } else if (splitTopLevelTernary(scriptExpr)) {
    const lines = emitTernaryReturnStatements(scriptExpr, 2);
    code = `const ${varName} = computed(() => {\n${lines.join('\n')}\n});`;
  } else {
    code = `const ${varName} = computed(() => (${scriptExpr}));`;
  }
  sfcCtx.addStatement(`expr:computed:${varName}`, code, 'computed');
  state.computedCache.set(cacheKey, varName);
  return varName;
}

function ensureRowPureFunction(
  expr: string,
  sfcCtx: SfcBuildContext,
  state: HoisterState,
  options: HoistTemplateExpressionOptions,
  rowVars: string[],
): string {
  const cacheKey = `row-fn::${expr}`;
  const existing = state.functionCache.get(cacheKey);
  if (existing) return `${existing}(${rowVars.join(', ')})`;
  const baseName = deriveHoistBaseName(options);
  const fnHint = /^get[A-Z]/.test(baseName)
    ? baseName
    : `get${pascalCase(baseName)}`;
  const fnName = sfcCtx.nameAllocator.allocate(fnHint, 'getExprValue');
  const isTs = sfcCtx.lang === 'ts';
  const params = rowVars.map((v) => (isTs ? `${v}: any` : v)).join(', ');
  const scriptExpr = appendComputedValueAccess(expr, sfcCtx.computedVarNames);
  const lines = emitTernaryReturnStatements(scriptExpr, 2);
  const code = isTs
    ? `function ${fnName}(${params}): any {\n${lines.join('\n')}\n}`
    : `function ${fnName}(${params}) {\n${lines.join('\n')}\n}`;
  sfcCtx.addStatement(`expr:fn:${fnName}`, code, 'helpers');
  state.functionCache.set(cacheKey, fnName);
  return `${fnName}(${rowVars.join(', ')})`;
}

function isZhCnTwoDecimalLocaleArgs(argsText: string): boolean {
  const args = splitTopLevelObjectEntries(argsText);
  if (args.length !== 2) return false;
  const localeArg = args[0].trim();
  if (localeArg !== "'zh-CN'" && localeArg !== '"zh-CN"') return false;
  const optionsArg = args[1].trim();
  if (!optionsArg.startsWith('{') || !optionsArg.endsWith('}')) return false;
  const optionsClose = findMatchingBracket(optionsArg, 0);
  if (optionsClose !== optionsArg.length - 1) return false;
  const entries = splitTopLevelObjectEntries(optionsArg.slice(1, optionsClose));
  if (entries.length !== 2) return false;
  const options = new Map<string, string>();
  for (const entry of entries) {
    const colonIdx = entry.indexOf(':');
    if (colonIdx === -1) return false;
    const rawKey = entry.slice(0, colonIdx).trim();
    const decodedKey = decodeJsStringLiteral(rawKey);
    const key = decodedKey ?? rawKey;
    const value = entry.slice(colonIdx + 1).trim();
    if (key !== 'minimumFractionDigits' && key !== 'maximumFractionDigits') {
      return false;
    }
    if (options.has(key)) return false;
    if (value !== '2') return false;
    options.set(key, value);
  }
  return (
    options.get('minimumFractionDigits') === '2' &&
    options.get('maximumFractionDigits') === '2'
  );
}

function stripExtractableCurrencyPrefix(expr: string): null | string {
  const match = /^(?:'¥'|"¥")\s*\+\s*/.exec(expr);
  if (!match) return null;
  const rest = expr.slice(match[0].length).trim();
  return rest || null;
}

function extractCurrencyOperand(expr: string): null | string {
  const trimmed = expr.trim();
  const rest = stripExtractableCurrencyPrefix(trimmed);
  if (!rest) return null;
  if (rest.startsWith('(')) {
    const close = findMatchingBracket(rest, 0);
    if (close === -1) return null;
    const inner = rest.slice(1, close).trim();
    const numberMatch = /^Number\s*\(/.exec(inner);
    if (!numberMatch) return null;
    const numOpen = numberMatch[0].length - 1;
    const numClose = findMatchingBracket(inner, numOpen);
    if (numClose === -1) return null;
    const tail = inner.slice(numClose + 1).trim();
    if (!/^\|\|\s*0$/.test(tail)) return null;
    const operand = inner.slice(numOpen + 1, numClose).trim();
    const afterWrap = rest.slice(close + 1).trim();
    const localePrefix = /^\.toLocaleString\s*\(/.exec(afterWrap);
    if (!localePrefix) return null;
    const localeOpen = localePrefix[0].length - 1;
    const localeClose = findMatchingBracket(afterWrap, localeOpen);
    if (localeClose === -1) return null;
    if (afterWrap.slice(localeClose + 1).trim() !== '') return null;
    const localeArgs = afterWrap.slice(localeOpen + 1, localeClose);
    if (!isZhCnTwoDecimalLocaleArgs(localeArgs)) return null;
    return stripTrailingOrZero(operand);
  }
  const numberMatch = /^Number\s*\(/.exec(rest);
  if (!numberMatch) return null;
  const numberOpenIdx = numberMatch[0].length - 1;
  const numClose = findMatchingBracket(rest, numberOpenIdx);
  if (numClose === -1) return null;
  let after = rest.slice(numClose + 1).trim();
  const orZeroMatch = /^\|\|\s*0\s*\)?/.exec(after);
  const operand = rest.slice(numberOpenIdx + 1, numClose).trim();
  if (orZeroMatch) {
    after = after.slice(orZeroMatch[0].length).trim();
  }
  const localePrefix = /^\.toLocaleString\s*\(/.exec(after);
  if (!localePrefix) return null;
  const localeOpen = localePrefix[0].length - 1;
  const localeClose = findMatchingBracket(after, localeOpen);
  if (localeClose === -1) return null;
  if (after.slice(localeClose + 1).trim() !== '') return null;
  const localeArgs = after.slice(localeOpen + 1, localeClose);
  if (!isZhCnTwoDecimalLocaleArgs(localeArgs)) return null;
  return stripTrailingOrZero(operand);
}

function stripTrailingOrZero(operand: string): string {
  const trimmed = operand.trim();
  const orIndex = trimmed.lastIndexOf('||');
  if (orIndex === -1) return trimmed;
  const tail = trimmed.slice(orIndex + 2).trim();
  if (tail !== '0') return trimmed;
  const before = trimmed.slice(0, orIndex).trim();
  return before || trimmed;
}

function ensureFormatCurrency(
  sfcCtx: SfcBuildContext,
  state: HoisterState,
): string {
  if (state.formatCurrencyName) return state.formatCurrencyName;
  const name = sfcCtx.nameAllocator.allocate('formatCurrency', 'formatMoney');
  const isTs = sfcCtx.lang === 'ts';
  const code = isTs
    ? `function ${name}(val: unknown): string {\n  return \`¥\${(Number(val) || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\`;\n}`
    : `function ${name}(val) {\n  return \`¥\${(Number(val) || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\`;\n}`;
  sfcCtx.addStatement(`expr:fn:${name}`, code, 'helpers');
  state.formatCurrencyName = name;
  return name;
}

function hoistComplexExpression(
  expr: string,
  analysis: TemplateExpressionAnalysis,
  sfcCtx: SfcBuildContext,
  options: HoistTemplateExpressionOptions,
  state: HoisterState,
  rowScope: boolean,
): string {
  const currencyOperand = extractCurrencyOperand(expr);
  if (currencyOperand) {
    const fnName = ensureFormatCurrency(sfcCtx, state);
    return `${fnName}(${currencyOperand})`;
  }
  if (rowScope) {
    const rowVars =
      analysis.rowVars.length > 0
        ? analysis.rowVars
        : options.inTableCell
          ? ['row']
          : [];
    return ensureRowPureFunction(expr, sfcCtx, state, options, rowVars);
  }
  return ensurePageComputed(expr, sfcCtx, state, options);
}

function hoistNestedTernary(
  expr: string,
  analysis: TemplateExpressionAnalysis,
  sfcCtx: SfcBuildContext,
  options: HoistTemplateExpressionOptions,
  state: HoisterState,
  rowScope: boolean,
): string {
  const chain = extractMappingChain(expr);
  if (chain) {
    return ensureMappingChainHoist(expr, chain, sfcCtx, state, options);
  }
  if (rowScope) {
    const rowVars =
      analysis.rowVars.length > 0
        ? analysis.rowVars
        : options.inTableCell
          ? ['row']
          : [];
    return ensureRowPureFunction(expr, sfcCtx, state, options, rowVars);
  }
  return ensurePageComputed(expr, sfcCtx, state, options);
}

function hoistSingleTernary(
  expr: string,
  sfcCtx: SfcBuildContext,
  options: HoistTemplateExpressionOptions,
  state: HoisterState,
  rowScope: boolean,
): string {
  const parts = splitTopLevelTernary(expr);
  const condition = parts?.cond;
  const repeatedInfo = condition
    ? isRepeatedCondition(condition, options.repeatedConditionMap)
    : { repeated: false };
  if (rowScope) {
    const analysis = analyzeTemplateExpression(expr);
    const rowVars =
      analysis.rowVars.length > 0
        ? analysis.rowVars
        : options.inTableCell
          ? ['row']
          : [];
    return ensureRowPureFunction(expr, sfcCtx, state, options, rowVars);
  }
  if (repeatedInfo.repeated && condition && parts) {
    return ensurePageComputed(expr, sfcCtx, state, options, {
      condition,
      preferredName: repeatedInfo.preferredName,
    });
  }
  return ensurePageComputed(expr, sfcCtx, state, options);
}

export function hoistTemplateExpression(
  expr: string,
  sfcCtx: SfcBuildContext,
  options: HoistTemplateExpressionOptions = {},
): string {
  const source = String(expr ?? '');
  try {
    const trimmed = source.trim();
    if (!trimmed) return source;
    const analysis = analyzeTemplateExpression(trimmed);
    const rowScope = Boolean(options.inTableCell) || analysis.usesRowScope;
    const state = getHoisterState(sfcCtx);

    if (analysis.ternaryDepth >= 2) {
      return hoistNestedTernary(
        trimmed,
        analysis,
        sfcCtx,
        options,
        state,
        rowScope,
      );
    }

    const isComplexConcat =
      analysis.plusCount >= 2 || (trimmed.length > 60 && analysis.hasCall);
    if (isComplexConcat) {
      return hoistComplexExpression(
        trimmed,
        analysis,
        sfcCtx,
        options,
        state,
        rowScope,
      );
    }

    if (analysis.ternaryDepth === 1) {
      const allowedAtL0 =
        stripOuterParens(trimmed).length <= 40 &&
        !analysis.hasCall &&
        analysis.plusCount === 0;
      const parts = splitTopLevelTernary(trimmed);
      const repeatedInfo = parts
        ? isRepeatedCondition(parts.cond, options.repeatedConditionMap)
        : { repeated: false };
      if (allowedAtL0 && !repeatedInfo.repeated) {
        return source;
      }
      return hoistSingleTernary(trimmed, sfcCtx, options, state, rowScope);
    }

    return source;
  } catch {
    return source;
  }
}

function splitTopLevelObjectEntries(inner: string): string[] {
  const entries: string[] = [];
  let current = '';
  let bracketDepth = 0;
  let i = 0;
  while (i < inner.length) {
    const ch = inner[i];
    if (ch === "'" || ch === '"') {
      const end = skipQuoted(inner, i);
      current += inner.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '`') {
      const end = skipTemplateLiteral(inner, i);
      current += inner.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '/' && inner[i + 1] === '/') {
      const nl = inner.indexOf('\n', i + 2);
      const end = nl === -1 ? inner.length : nl;
      current += inner.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '/' && inner[i + 1] === '*') {
      const endIdx = inner.indexOf('*/', i + 2);
      const end = endIdx === -1 ? inner.length : endIdx + 2;
      current += inner.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      bracketDepth += 1;
      current += ch;
      i += 1;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      if (bracketDepth > 0) bracketDepth -= 1;
      current += ch;
      i += 1;
      continue;
    }
    if (ch === ',' && bracketDepth === 0) {
      if (current.trim()) entries.push(current.trim());
      current = '';
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  if (current.trim()) entries.push(current.trim());
  return entries;
}

export function hoistDynamicObjectProp(
  expr: string,
  sfcCtx: SfcBuildContext,
  hint: string,
  inTableCell: boolean,
): string {
  const source = String(expr ?? '');
  try {
    const trimmed = source.trim();
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return source;
    if (inTableCell) return source;
    const analysis = analyzeTemplateExpression(trimmed);
    if (analysis.usesRowScope) return source;
    const close = findMatchingBracket(trimmed, 0);
    if (close !== trimmed.length - 1) return source;
    const entries = splitTopLevelObjectEntries(trimmed.slice(1, -1));
    if (entries.length <= 2) return source;
    if (entries.some((entry) => !entry.includes(':'))) return source;
    const state = getHoisterState(sfcCtx);
    const cacheKey = `object-computed::${trimmed}`;
    const cached = state.objectComputedCache.get(cacheKey);
    if (cached) return cached;
    const varName = sfcCtx.nameAllocator.allocate(
      toCamelCase(hint, 'propObject'),
      'propObject',
    );
    sfcCtx.addImport('vue', 'computed');
    const scriptExpr = appendComputedValueAccess(
      trimmed,
      sfcCtx.computedVarNames,
    );
    sfcCtx.addStatement(
      `expr:object:${varName}`,
      `const ${varName} = computed(() => (${scriptExpr}));`,
      'computed',
    );
    state.objectComputedCache.set(cacheKey, varName);
    return varName;
  } catch {
    return source;
  }
}
