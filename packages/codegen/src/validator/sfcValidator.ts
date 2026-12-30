import type { BindingMetadata } from 'vue/compiler-sfc';

import {
  babelParse,
  compileScript,
  compileTemplate,
  parse,
} from 'vue/compiler-sfc';

export interface SfcValidationResult {
  compiledScript?: string;
  compiledTemplate?: string;
  errors: string[];
  ok: boolean;
}

export interface SfcQualityMetrics {
  computingWatchEffectCount: number;
  inlineEventWrapperCount: number;
  inlineHeavyStyleCount: number;
  nestedTernaryCount: number;
  overlongTemplateExprCount: number;
  runtimeBoilerplateCount: number;
  unusedTopLevelBindings: number;
}

export interface SfcQualityViolation {
  code: string;
  message: string;
  snippet: string;
}

export interface SfcQualityAuditResult {
  metrics: SfcQualityMetrics;
  ok: boolean;
  violations: SfcQualityViolation[];
}

interface TemplateAstNode {
  arg?: unknown;
  children?: TemplateAstNode[];
  content?: unknown;
  exp?: unknown;
  loc?: { source?: string };
  name?: string;
  props?: TemplateAstNode[];
  rawName?: string;
  tag?: string;
  type?: number;
  value?: { content?: string };
}

interface BabelNode {
  [key: string]: unknown;
  end?: null | number;
  start?: null | number;
  type: string;
}

interface TopLevelBinding {
  kind: string;
  name: string;
  snippet: string;
}

interface StaticStyleOccurrence {
  declarationCount: number;
  normalized: string;
  snippet: string;
}

const NODE_TYPE_ELEMENT = 1;
const NODE_TYPE_INTERPOLATION = 5;
const NODE_TYPE_ATTRIBUTE = 6;
const NODE_TYPE_DIRECTIVE = 7;
const MAX_TEMPLATE_EXPRESSION_LENGTH = 80;
const MAX_SNIPPET_LENGTH = 140;
const SCAN_REGEX_PRECEDING_KEYWORDS = new Set([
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
const BABEL_METADATA_KEYS = new Set([
  'comments',
  'end',
  'extra',
  'innerComments',
  'leadingComments',
  'loc',
  'range',
  'start',
  'trailingComments',
  'type',
]);

function asNode(value: unknown): BabelNode | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const type = (value as { type?: unknown }).type;
  return typeof type === 'string' ? (value as BabelNode) : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function truncateSnippet(text: string, maxLength = MAX_SNIPPET_LENGTH): string {
  const collapsed = String(text ?? '')
    .replaceAll(/\s+/g, ' ')
    .trim();
  if (collapsed.length <= maxLength) return collapsed;
  return `${collapsed.slice(0, maxLength - 3)}...`;
}

function canStartRegexLiteralForScan(code: string, slashIdx: number): boolean {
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
    return SCAN_REGEX_PRECEDING_KEYWORDS.has(code.slice(start, i + 1));
  }
  return false;
}

function skipRegexLiteralForScan(code: string, slashIdx: number): number {
  let inCharClass = false;
  for (let i = slashIdx + 1; i < code.length; i += 1) {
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

function skipQuotedLiteralForScan(code: string, startIdx: number): number {
  const quote = code[startIdx];
  let i = startIdx + 1;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    if (ch === '\n' || ch === '\r') return i;
    i += 1;
  }
  return code.length;
}

function findMatchingBraceForScan(code: string, startIdx: number): number {
  let depth = 1;
  let i = startIdx;
  while (i < code.length) {
    const ch = code[i];
    if (ch === "'" || ch === '"') {
      i = skipQuotedLiteralForScan(code, i);
      continue;
    }
    if (ch === '`') {
      i = skipTemplateLiteralForScan(code, i);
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
    if (ch === '/' && canStartRegexLiteralForScan(code, i)) {
      const end = skipRegexLiteralForScan(code, i);
      if (end !== -1) {
        i = end + 1;
        continue;
      }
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

function skipTemplateLiteralForScan(code: string, startIdx: number): number {
  let i = startIdx + 1;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') return i + 1;
    if (ch === '$' && code[i + 1] === '{') {
      const close = findMatchingBraceForScan(code, i + 2);
      if (close === -1) return code.length;
      i = close + 1;
      continue;
    }
    i += 1;
  }
  return code.length;
}

function maskJsLiteralsAndComments(source: string): string {
  const out: string[] = [];
  let i = 0;
  const pushBlank = (start: number, end: number) => {
    for (let k = start; k < end; k += 1) {
      const ch = source[k];
      out.push(ch === '\n' || ch === '\r' ? ch : ' ');
    }
  };
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      const nl = source.indexOf('\n', i + 2);
      const end = nl === -1 ? source.length : nl;
      pushBlank(i, end);
      i = end;
      continue;
    }
    if (ch === '/' && next === '*') {
      const close = source.indexOf('*/', i + 2);
      const end = close === -1 ? source.length : close + 2;
      pushBlank(i, end);
      i = end;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const end = skipQuotedLiteralForScan(source, i);
      pushBlank(i, end);
      i = end;
      continue;
    }
    if (ch === '`') {
      const end = skipTemplateLiteralForScan(source, i);
      pushBlank(i, end);
      i = end;
      continue;
    }
    if (ch === '/' && canStartRegexLiteralForScan(source, i)) {
      const end = skipRegexLiteralForScan(source, i);
      if (end !== -1) {
        pushBlank(i, end + 1);
        i = end + 1;
        continue;
      }
    }
    out.push(ch);
    i += 1;
  }
  return out.join('');
}

function findMatchingBracketForScan(masked: string, openIdx: number): number {
  const open = masked[openIdx];
  const close = open === '(' ? ')' : open === '[' ? ']' : '}';
  let depth = 0;
  for (let i = openIdx; i < masked.length; i += 1) {
    if (masked[i] === open) {
      depth += 1;
    } else if (masked[i] === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function trimScanRange(
  text: string,
  start: number,
  end: number,
): [number, number] {
  let nextStart = start;
  let nextEnd = end;
  while (nextStart < nextEnd && /\s/.test(text[nextStart])) nextStart += 1;
  while (nextEnd > nextStart && /\s/.test(text[nextEnd - 1])) nextEnd -= 1;
  return [nextStart, nextEnd];
}

function findMatchingBracketInRange(
  masked: string,
  openIdx: number,
  end: number,
): number {
  const open = masked[openIdx];
  const close = open === '(' ? ')' : open === '[' ? ']' : '}';
  let depth = 0;
  for (let i = openIdx; i < end; i += 1) {
    if (masked[i] === open) {
      depth += 1;
    } else if (masked[i] === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findTopLevelTernaryQuestionInRange(
  masked: string,
  start: number,
  end: number,
): number {
  let bracketDepth = 0;
  for (let i = start; i < end; i += 1) {
    const ch = masked[i];
    if (ch === '(' || ch === '[' || ch === '{') {
      bracketDepth += 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      if (bracketDepth > 0) bracketDepth -= 1;
    } else if (ch === '?' && bracketDepth === 0) {
      const next = i + 1 < end ? masked[i + 1] : '';
      if (next === '?' || next === '.') {
        i += 1;
        continue;
      }
      return i;
    }
  }
  return -1;
}

function findTopLevelColonInRange(
  masked: string,
  start: number,
  end: number,
): number {
  let bracketDepth = 0;
  let ternaryDepth = 0;
  for (let i = start; i < end; i += 1) {
    const ch = masked[i];
    if (ch === '(' || ch === '[' || ch === '{') {
      bracketDepth += 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      if (bracketDepth > 0) bracketDepth -= 1;
    } else if (bracketDepth === 0) {
      if (ch === '?') {
        const next = i + 1 < end ? masked[i + 1] : '';
        if (next === '?' || next === '.') {
          i += 1;
          continue;
        }
        ternaryDepth += 1;
      } else if (ch === ':') {
        if (ternaryDepth === 0) return i;
        ternaryDepth -= 1;
      }
    }
  }
  return -1;
}

function splitTopLevelCommaRanges(
  masked: string,
  start: number,
  end: number,
): Array<[number, number]> {
  const segments: Array<[number, number]> = [];
  let bracketDepth = 0;
  let segmentStart = start;
  for (let i = start; i < end; i += 1) {
    const ch = masked[i];
    if (ch === '(' || ch === '[' || ch === '{') {
      bracketDepth += 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      if (bracketDepth > 0) bracketDepth -= 1;
    } else if (ch === ',' && bracketDepth === 0) {
      segments.push([segmentStart, i]);
      segmentStart = i + 1;
    }
  }
  segments.push([segmentStart, end]);
  return segments;
}

function computeTemplateTernaryDepthInRange(
  text: string,
  masked: string,
  rawStart: number,
  rawEnd: number,
  recursionDepth: number,
): number {
  if (recursionDepth > 32) return 0;
  let [start, end] = trimScanRange(text, rawStart, rawEnd);
  if (start >= end) return 0;
  while (text[start] === '(' && text[end - 1] === ')') {
    if (findMatchingBracketInRange(masked, start, end) !== end - 1) break;
    start += 1;
    end -= 1;
    [start, end] = trimScanRange(text, start, end);
    if (start >= end) return 0;
  }
  const questionIdx = findTopLevelTernaryQuestionInRange(masked, start, end);
  if (questionIdx !== -1) {
    const colonIdx = findTopLevelColonInRange(masked, questionIdx + 1, end);
    if (colonIdx !== -1) {
      const nextDepth = recursionDepth + 1;
      return (
        1 +
        Math.max(
          computeTemplateTernaryDepthInRange(
            text,
            masked,
            start,
            questionIdx,
            nextDepth,
          ),
          computeTemplateTernaryDepthInRange(
            text,
            masked,
            questionIdx + 1,
            colonIdx,
            nextDepth,
          ),
          computeTemplateTernaryDepthInRange(
            text,
            masked,
            colonIdx + 1,
            end,
            nextDepth,
          ),
        )
      );
    }
  }
  let maxDepth = 0;
  for (let i = start; i < end; i += 1) {
    const ch = masked[i];
    if (ch === '(' || ch === '[' || ch === '{') {
      const close = findMatchingBracketInRange(masked, i, end);
      if (close !== -1) {
        const segments = splitTopLevelCommaRanges(masked, i + 1, close);
        for (const [segStart, segEnd] of segments) {
          let entryStart = segStart;
          if (ch === '{') {
            const colon = findTopLevelColonInRange(masked, segStart, segEnd);
            if (colon !== -1) entryStart = colon + 1;
          }
          const innerDepth = computeTemplateTernaryDepthInRange(
            text,
            masked,
            entryStart,
            segEnd,
            recursionDepth + 1,
          );
          if (innerDepth > maxDepth) maxDepth = innerDepth;
        }
        i = close;
      }
    }
  }
  return maxDepth;
}

function computeTemplateTernaryDepth(expr: string): number {
  const masked = maskJsLiteralsAndComments(expr);
  return computeTemplateTernaryDepthInRange(expr, masked, 0, expr.length, 0);
}

function decodeTemplateEntities(input: string): string {
  return input
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&#x27;', "'")
    .replaceAll('&amp;', '&');
}

function extractTemplateExpressionText(expr: unknown): string {
  const node = expr as TemplateAstNode | undefined;
  if (!node || typeof node !== 'object') return '';
  if (typeof node.content === 'string') return node.content;
  if (Array.isArray(node.children)) {
    const parts: string[] = [];
    for (const child of node.children) {
      if (typeof child === 'string') {
        parts.push(child);
        continue;
      }
      if (child && typeof child === 'object') {
        parts.push(extractTemplateExpressionText(child));
      }
    }
    return parts.join('');
  }
  return '';
}

function countStyleDeclarations(styleValue: string): number {
  return styleValue
    .split(';')
    .map((declaration) => declaration.trim())
    .filter(Boolean).length;
}

function collectTemplateExpressionIdentifiers(
  expr: string,
  out: Set<string>,
): void {
  const trimmed = expr.trim();
  if (!trimmed) return;
  try {
    const ast = babelParse(`(${trimmed})`, {
      plugins: ['typescript'],
      sourceType: 'module',
    });
    const refs = new Set<string>();
    collectScriptReferences(ast, refs);
    for (const name of refs) out.add(name);
  } catch {
    const masked = maskJsLiteralsAndComments(trimmed);
    const identRe = /[a-z_$][\w$]*/gi;
    for (const match of masked.matchAll(identRe)) {
      const idx = match.index ?? 0;
      let prevIdx = idx - 1;
      while (prevIdx >= 0 && /\s/.test(masked[prevIdx])) prevIdx -= 1;
      if (prevIdx >= 0 && masked[prevIdx] === '.') continue;
      out.add(match[0]);
    }
  }
}

function addTemplateTagIdentifiers(tag: string, out: Set<string>): void {
  if (!tag) return;
  out.add(tag);
  const parts = tag.split(/[-_]/).filter(Boolean);
  if (parts.length > 1) {
    const pascal = parts
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join('');
    const camel = pascal.charAt(0).toLowerCase() + pascal.slice(1);
    out.add(pascal);
    out.add(camel);
  }
}

function collectTemplateBindings(templateAst: unknown): Set<string> {
  const used = new Set<string>();
  const visit = (raw: unknown): void => {
    const node = raw as TemplateAstNode | undefined;
    if (!node || typeof node !== 'object') return;
    if (node.type === NODE_TYPE_INTERPOLATION) {
      const expr = extractTemplateExpressionText(node.content);
      collectTemplateExpressionIdentifiers(expr, used);
      return;
    }
    if (node.type === NODE_TYPE_ELEMENT) {
      addTemplateTagIdentifiers(node.tag ?? '', used);
      for (const rawProp of node.props ?? []) {
        const prop = rawProp as TemplateAstNode;
        if (!prop || typeof prop !== 'object') continue;
        if (prop.type === NODE_TYPE_ATTRIBUTE) {
          const value = prop.value?.content;
          if (
            prop.name === 'ref' &&
            typeof value === 'string' &&
            value.trim()
          ) {
            collectTemplateExpressionIdentifiers(value, used);
          }
          continue;
        }
        if (prop.type === NODE_TYPE_DIRECTIVE) {
          const expr = extractTemplateExpressionText(prop.exp);
          collectTemplateExpressionIdentifiers(expr, used);
        }
      }
      for (const child of node.children ?? []) visit(child);
      return;
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) visit(child);
    }
  };
  visit(templateAst);
  return used;
}

function extractBindingPatternNames(pattern: unknown, out: string[]): void {
  const node = asNode(pattern);
  if (!node) return;
  switch (node.type) {
    case 'ArrayPattern': {
      for (const element of asArray(node.elements)) {
        if (element) extractBindingPatternNames(element, out);
      }
      break;
    }
    case 'AssignmentPattern': {
      extractBindingPatternNames(node.left, out);
      break;
    }
    case 'Identifier': {
      if (typeof node.name === 'string') {
        out.push(String(node.name));
      }
      break;
    }
    case 'ObjectPattern': {
      for (const rawProp of asArray(node.properties)) {
        const prop = asNode(rawProp);
        if (!prop) continue;
        if (prop.type === 'RestElement') {
          extractBindingPatternNames(prop.argument, out);
        } else if (prop.type === 'ObjectProperty' || prop.type === 'Property') {
          extractBindingPatternNames(prop.value, out);
        }
      }
      break;
    }
    case 'RestElement': {
      extractBindingPatternNames(node.argument, out);
      break;
    }
    case 'TSParameterProperty': {
      extractBindingPatternNames(node.parameter, out);
      break;
    }
    default: {
      break;
    }
  }
}

function visitObjectPatternReferences(
  node: BabelNode,
  refs: Set<string>,
): void {
  for (const rawProp of asArray(node.properties)) {
    const prop = asNode(rawProp);
    if (!prop) continue;
    if (prop.type === 'RestElement') {
      visitBindingPatternReferences(prop.argument, refs);
      continue;
    }
    if (prop.type !== 'ObjectProperty' && prop.type !== 'Property') continue;
    if (prop.computed && prop.key) collectScriptReferences(prop.key, refs);
    if (prop.value) visitBindingPatternReferences(prop.value, refs);
  }
}

function visitBindingPatternReferences(
  pattern: unknown,
  refs: Set<string>,
): void {
  const node = asNode(pattern);
  if (!node) return;
  switch (node.type) {
    case 'ArrayPattern': {
      for (const element of asArray(node.elements)) {
        if (element) visitBindingPatternReferences(element, refs);
      }
      break;
    }
    case 'AssignmentPattern': {
      visitBindingPatternReferences(node.left, refs);
      if (node.right) collectScriptReferences(node.right, refs);
      break;
    }
    case 'Identifier': {
      break;
    }
    case 'ObjectPattern': {
      visitObjectPatternReferences(node, refs);
      break;
    }
    case 'RestElement': {
      visitBindingPatternReferences(node.argument, refs);
      break;
    }
    case 'TSParameterProperty': {
      visitBindingPatternReferences(node.parameter, refs);
      break;
    }
    default: {
      collectScriptReferences(node, refs);
      break;
    }
  }
}

function collectScriptReferences(node: unknown, refs: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectScriptReferences(item, refs);
    return;
  }
  const current = asNode(node);
  if (!current) return;
  switch (current.type) {
    case 'ArrayPattern': {
      for (const element of asArray(current.elements)) {
        if (element) visitBindingPatternReferences(element, refs);
      }
      return;
    }
    case 'ArrowFunctionExpression':
    case 'FunctionDeclaration':
    case 'FunctionExpression': {
      for (const param of asArray(current.params)) {
        visitBindingPatternReferences(param, refs);
      }
      if (current.body) collectScriptReferences(current.body, refs);
      return;
    }
    case 'AssignmentPattern': {
      visitBindingPatternReferences(current.left, refs);
      if (current.right) collectScriptReferences(current.right, refs);
      return;
    }
    case 'BreakStatement':
    case 'ContinueStatement':
    case 'Identifier': {
      if (current.type === 'Identifier' && typeof current.name === 'string') {
        refs.add(String(current.name));
      }
      return;
    }
    case 'CatchClause': {
      if (current.param) visitBindingPatternReferences(current.param, refs);
      if (current.body) collectScriptReferences(current.body, refs);
      return;
    }
    case 'ClassMethod':
    case 'ClassPrivateMethod':
    case 'ObjectMethod': {
      if (current.computed && current.key) {
        collectScriptReferences(current.key, refs);
      }
      for (const param of asArray(current.params)) {
        visitBindingPatternReferences(param, refs);
      }
      if (current.body) collectScriptReferences(current.body, refs);
      return;
    }
    case 'ForInStatement':
    case 'ForOfStatement': {
      if (current.left) {
        const left = asNode(current.left);
        if (left?.type === 'VariableDeclaration') {
          collectScriptReferences(left, refs);
        } else {
          visitBindingPatternReferences(current.left, refs);
        }
      }
      if (current.right) collectScriptReferences(current.right, refs);
      if (current.body) collectScriptReferences(current.body, refs);
      return;
    }
    case 'ImportDeclaration': {
      return;
    }
    case 'LabeledStatement': {
      if (current.body) collectScriptReferences(current.body, refs);
      return;
    }
    case 'MemberExpression':
    case 'OptionalMemberExpression': {
      if (current.object) collectScriptReferences(current.object, refs);
      if (current.computed && current.property) {
        collectScriptReferences(current.property, refs);
      }
      return;
    }
    case 'ObjectPattern': {
      visitObjectPatternReferences(current, refs);
      return;
    }
    case 'ObjectProperty':
    case 'Property': {
      if (current.computed && current.key) {
        collectScriptReferences(current.key, refs);
      }
      if (current.value) collectScriptReferences(current.value, refs);
      return;
    }
    case 'RestElement': {
      visitBindingPatternReferences(current.argument, refs);
      return;
    }
    case 'VariableDeclarator': {
      visitBindingPatternReferences(current.id, refs);
      if (current.init) collectScriptReferences(current.init, refs);
      return;
    }
    default: {
      for (const [key, value] of Object.entries(current)) {
        if (BABEL_METADATA_KEYS.has(key)) continue;
        if (Array.isArray(value)) {
          collectScriptReferences(value, refs);
        } else if (value && typeof value === 'object') {
          collectScriptReferences(value, refs);
        }
      }
    }
  }
}

function collectTopLevelBindings(
  programBody: unknown[],
  scriptContent: string,
): TopLevelBinding[] {
  const bindings: TopLevelBinding[] = [];
  for (const rawStatement of programBody) {
    const statement = asNode(rawStatement);
    if (!statement) continue;
    if (statement.type === 'ImportDeclaration') {
      const snippet = truncateSnippet(
        scriptContent.slice(statement.start ?? 0, statement.end ?? 0),
      );
      for (const rawSpecifier of asArray(statement.specifiers)) {
        const specifier = asNode(rawSpecifier);
        const local = asNode(specifier?.local);
        const localName = local?.name;
        if (typeof localName === 'string' && localName) {
          bindings.push({ kind: 'import', name: localName, snippet });
        }
      }
      continue;
    }
    if (
      statement.type === 'VariableDeclaration' &&
      (statement.kind === 'const' || statement.kind === 'let')
    ) {
      const kind = statement.kind === 'const' ? 'const' : 'let';
      const snippet = truncateSnippet(
        scriptContent.slice(statement.start ?? 0, statement.end ?? 0),
      );
      for (const rawDeclarator of asArray(statement.declarations)) {
        const declarator = asNode(rawDeclarator);
        if (!declarator) continue;
        const names: string[] = [];
        extractBindingPatternNames(declarator.id, names);
        for (const name of names) {
          bindings.push({ kind, name, snippet });
        }
      }
      continue;
    }
    if (statement.type === 'FunctionDeclaration') {
      const id = asNode(statement.id);
      const fnName = id?.name;
      if (typeof fnName !== 'string' || !fnName) continue;
      const snippet = truncateSnippet(
        scriptContent.slice(statement.start ?? 0, statement.end ?? 0),
      );
      bindings.push({ kind: 'function', name: fnName, snippet });
    }
  }
  return bindings;
}

function addTemplateViolation(
  violations: SfcQualityViolation[],
  metrics: SfcQualityMetrics,
  kind: 'directive' | 'event' | 'interpolation',
  expr: string,
  snippet: string,
): void {
  const normalized = expr.replaceAll(/\s+/g, ' ').trim();
  if (!normalized) return;
  if (normalized.length > MAX_TEMPLATE_EXPRESSION_LENGTH) {
    metrics.overlongTemplateExprCount += 1;
    violations.push({
      code: 'OVERLONG_TEMPLATE_EXPR',
      message: `模板表达式过长（${normalized.length} 字符 > ${MAX_TEMPLATE_EXPRESSION_LENGTH}），请抽离为 computed 变量或页面方法`,
      snippet: truncateSnippet(snippet || expr),
    });
  }
  const ternaryDepth = computeTemplateTernaryDepth(normalized);
  if (ternaryDepth >= 2) {
    metrics.nestedTernaryCount += 1;
    violations.push({
      code: 'NESTED_TERNARY',
      message: `模板表达式包含嵌套三元（depth=${ternaryDepth}），请改用常量映射表、computed 或纯函数`,
      snippet: truncateSnippet(snippet || expr),
    });
  }
  if (kind === 'event') {
    const decoded = decodeTemplateEntities(expr);
    if (maskJsLiteralsAndComments(decoded).includes('=>')) {
      metrics.inlineEventWrapperCount += 1;
      violations.push({
        code: 'INLINE_EVENT_WRAPPER',
        message:
          '模板事件绑定内联了箭头函数包装（(...args) => / =&gt;），请收敛为具名 handler 方法',
        snippet: truncateSnippet(snippet || expr),
      });
    }
  }
}

/**
 * 基于 `@vue/compiler-sfc`（经 `vue/compiler-sfc` 入口）的严格静态语法与编译门禁。
 * 仅供 Node / Vitest 自动化门禁调用，不从包主入口导出，确保绝不打入浏览器 bundle。
 */
export function validateVueSfc(
  sfcSource: string,
  filename = 'GeneratedPage.vue',
): SfcValidationResult {
  const errors: string[] = [];
  const parsed = parse(sfcSource, { filename });

  if (parsed.errors.length > 0) {
    for (const err of parsed.errors) {
      errors.push(
        `[SFC parse] ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return { errors, ok: false };
  }

  const descriptor = parsed.descriptor;
  const id = filename.replaceAll(/[^A-Z0-9]/gi, '_');

  let compiledScript: string | undefined;
  let bindings: BindingMetadata | undefined;

  if (descriptor.script || descriptor.scriptSetup) {
    try {
      const scriptRes = compileScript(descriptor, {
        id,
        inlineTemplate: false,
      });
      compiledScript = scriptRes.content;
      bindings = scriptRes.bindings;
    } catch (error) {
      errors.push(
        `[SFC compileScript] ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  let compiledTemplate: string | undefined;
  if (descriptor.template) {
    try {
      const tplRes = compileTemplate({
        compilerOptions: {
          bindingMetadata: bindings,
        },
        filename,
        id,
        source: descriptor.template.content,
      });
      compiledTemplate = tplRes.code;
      if (tplRes.errors.length > 0) {
        for (const err of tplRes.errors) {
          errors.push(
            `[SFC compileTemplate] ${typeof err === 'string' ? err : err.message}`,
          );
        }
      }
    } catch (error) {
      errors.push(
        `[SFC compileTemplate] ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return {
    compiledScript,
    compiledTemplate,
    errors,
    ok: errors.length === 0,
  };
}

/**
 * 生成的 SFC 工程质量审计门禁（7 项指标）：仅供 Node / Vitest 门禁调用，绝不从包主入口导出。
 */
export function auditGeneratedSfcQuality(
  sfcSource: string,
  options?: { expectTier1?: boolean },
): SfcQualityAuditResult {
  const metrics: SfcQualityMetrics = {
    computingWatchEffectCount: 0,
    inlineEventWrapperCount: 0,
    inlineHeavyStyleCount: 0,
    nestedTernaryCount: 0,
    overlongTemplateExprCount: 0,
    runtimeBoilerplateCount: 0,
    unusedTopLevelBindings: 0,
  };
  const violations: SfcQualityViolation[] = [];
  const parsed = parse(sfcSource, { filename: 'GeneratedPage.vue' });
  if (parsed.errors.length > 0) {
    const parseErrors = parsed.errors
      .map((err) => (err instanceof Error ? err.message : String(err)))
      .join('；');
    violations.push({
      code: 'SFC_PARSE_ERROR',
      message: `生成的 SFC 存在语法/解析错误：${parseErrors}`,
      snippet: truncateSnippet(sfcSource),
    });
    return { metrics, ok: false, violations };
  }
  const descriptor = parsed.descriptor;

  // 1~4 & 6：模板静态质量扫描（嵌套三元、超长表达式、内联事件包装、内联重型/重复样式）
  const staticStyles: StaticStyleOccurrence[] = [];
  const visitTemplate = (raw: unknown): void => {
    const node = raw as TemplateAstNode | undefined;
    if (!node || typeof node !== 'object') return;
    if (node.type === NODE_TYPE_INTERPOLATION) {
      const expr = extractTemplateExpressionText(node.content);
      if (expr.trim()) {
        addTemplateViolation(
          violations,
          metrics,
          'interpolation',
          expr,
          `{{ ${expr} }}`,
        );
      }
      return;
    }
    if (node.type === NODE_TYPE_ELEMENT) {
      for (const rawProp of node.props ?? []) {
        const prop = rawProp as TemplateAstNode;
        if (!prop || typeof prop !== 'object') continue;
        if (prop.type === NODE_TYPE_ATTRIBUTE) {
          if (
            prop.name === 'style' &&
            typeof prop.value?.content === 'string'
          ) {
            const styleValue = prop.value.content.trim();
            if (styleValue) {
              staticStyles.push({
                declarationCount: countStyleDeclarations(styleValue),
                normalized: styleValue.replaceAll(/\s+/g, ' ').trim(),
                snippet: `style="${truncateSnippet(styleValue)}"`,
              });
            }
          }
          continue;
        }
        if (prop.type === NODE_TYPE_DIRECTIVE) {
          const expr = extractTemplateExpressionText(prop.exp);
          if (!expr.trim()) continue;
          const rawName =
            typeof prop.rawName === 'string'
              ? prop.rawName
              : typeof prop.name === 'string'
                ? prop.name
                : 'directive';
          const argText = extractTemplateExpressionText(prop.arg);
          const attrLabel = argText
            ? `${rawName}:${argText}="${expr}"`
            : `${rawName}="${expr}"`;
          addTemplateViolation(
            violations,
            metrics,
            prop.name === 'on' ? 'event' : 'directive',
            expr,
            prop.loc?.source || attrLabel,
          );
        }
      }
      for (const child of node.children ?? []) visitTemplate(child);
      return;
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) visitTemplate(child);
    }
  };
  visitTemplate(descriptor.template?.ast);

  const styleFrequency = new Map<string, number>();
  for (const style of staticStyles) {
    styleFrequency.set(
      style.normalized,
      (styleFrequency.get(style.normalized) ?? 0) + 1,
    );
  }
  for (const style of staticStyles) {
    const isHeavy = style.declarationCount >= 3;
    const isDuplicated =
      style.declarationCount >= 2 &&
      (styleFrequency.get(style.normalized) ?? 0) >= 2;
    if (!isHeavy && !isDuplicated) continue;
    metrics.inlineHeavyStyleCount += 1;
    violations.push({
      code: 'INLINE_HEAVY_STYLE',
      message: isHeavy
        ? `模板静态 style 内联了 ${style.declarationCount} 条 CSS 声明（>= 3），请抽离为 class 或样式对象`
        : '模板中存在重复的静态 style 内联样式，请抽离为公共 class',
      snippet: style.snippet,
    });
  }

  // 5：脚本侧质量扫描（_computing_ watchEffect、Tier 2 运行时样板）
  const scriptContent = descriptor.scriptSetup?.content ?? '';
  const maskedScript = maskJsLiteralsAndComments(scriptContent);
  const watchEffectRe = /\bwatchEffect\s*\(/g;
  for (const match of maskedScript.matchAll(watchEffectRe)) {
    const startIdx = match.index ?? 0;
    const openIdx = maskedScript.indexOf('(', startIdx);
    if (openIdx === -1) continue;
    const closeIdx = findMatchingBracketForScan(maskedScript, openIdx);
    const callEnd = closeIdx === -1 ? maskedScript.length : closeIdx + 1;
    if (!maskedScript.slice(openIdx, callEnd).includes('_computing_')) continue;
    metrics.computingWatchEffectCount += 1;
    violations.push({
      code: 'COMPUTING_WATCH_EFFECT',
      message:
        '检测到使用 _computing_ 防重入的 watchEffect 派生逻辑，纯派生请改为只读 computed（不写回、无副作用）',
      snippet: truncateSnippet(scriptContent.slice(startIdx, callEnd)),
    });
  }

  if (options?.expectTier1) {
    const boilerplateRe =
      /\b(?:ctx\.registerComponent|ctx\.bindMethods|usePageContext)\b/g;
    for (const match of maskedScript.matchAll(boilerplateRe)) {
      metrics.runtimeBoilerplateCount += 1;
      const startIdx = match.index ?? 0;
      violations.push({
        code: 'RUNTIME_BOILERPLATE',
        message: `Tier 1 纯净页不应出现运行时样板代码 "${match[0]}"，请检查方法降级原因并消除 usePageContext/ctx 依赖`,
        snippet: truncateSnippet(scriptContent.slice(startIdx, startIdx + 120)),
      });
    }
  }

  // 7：顶层未使用绑定（import 标识符 + 顶层 const/let/function）
  if (scriptContent.trim()) {
    try {
      const ast = babelParse(scriptContent, {
        plugins: ['typescript'],
        sourceType: 'module',
      });
      const program = asNode(ast.program);
      const programBody = program ? asArray(program.body) : [];
      const bindings = collectTopLevelBindings(programBody, scriptContent);
      if (bindings.length > 0) {
        const scriptRefs = new Set<string>();
        collectScriptReferences(ast, scriptRefs);
        const templateUsed = collectTemplateBindings(descriptor.template?.ast);
        const templateUsedLower = new Set(
          [...templateUsed].map((name) => name.toLowerCase()),
        );
        for (const binding of bindings) {
          if (
            scriptRefs.has(binding.name) ||
            templateUsed.has(binding.name) ||
            templateUsedLower.has(binding.name.toLowerCase())
          ) {
            continue;
          }
          metrics.unusedTopLevelBindings += 1;
          violations.push({
            code: 'UNUSED_TOP_LEVEL_BINDING',
            message: `顶层绑定 "${binding.name}"（${binding.kind}）在脚本与模板中均未被引用，请删除或接入模板/方法`,
            snippet: binding.snippet,
          });
        }
      }
    } catch {
      // 语法非法时由 validateVueSfc 负责报错，这里跳过未使用绑定扫描以免二次噪声
    }
  }

  return {
    metrics,
    ok: violations.length === 0,
    violations,
  };
}
