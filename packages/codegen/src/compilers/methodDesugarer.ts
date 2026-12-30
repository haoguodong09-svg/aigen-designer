import type { ActionsModel, ComponentSchema } from '@aigen-designer/types';

import type { FormScopeIR } from '../core/irNormalizer';
import type { SfcBuildContext } from '../core/sfcBuildContext';

import { buildMemberAccess, isValidJsIdentifier } from '../core/naming';

type TokenKind =
  | 'ident'
  | 'number'
  | 'op'
  | 'punct'
  | 'regex'
  | 'string'
  | 'template';

interface Token {
  end: number;
  kind: TokenKind;
  start: number;
  value: string;
}

interface ResolvedTarget {
  formScope?: FormScopeIR;
  kind: 'form' | 'modal' | 'other';
  node: ComponentSchema;
}

interface UsageCollector {
  facadeNodeIds: Set<string>;
  hasDynamicFind: boolean;
  needsDefaultFormData: boolean;
  needsFormsMap: boolean;
  requiredRefNodeIds: Set<string>;
  usedContextBindings: Set<string>;
  usedFormScopeNames: Set<string>;
  usesAigenAlias: boolean;
  usesDollarFormsAlias: boolean;
}

interface RewriteScope {
  ctxAliases: Set<string>;
  findAliases: Map<string, ResolvedTarget>;
  removeMap: Map<number, number>;
}

interface RewriteEnv {
  collector: UsageCollector;
  computedNames: Set<string>;
  dryRun: boolean;
  formDataVarOverride?: string;
  inlineValidator: boolean;
  preserveAliasTokens: boolean;
  sfcCtx: SfcBuildContext;
  siblingMethods: Set<string>;
  tier2Computed: boolean;
  unsupported: string[];
}

interface ParsedFunctionExpression {
  async: boolean;
  body: string;
  generics: string;
  name: string;
  params: string;
  returnSuffix: string;
}

export interface DeabstractionAnalysis {
  reasons: string[];
  tier: 1 | 2;
}

export interface AnalyzeDeabstractionOptions {
  methodNames?: Set<string>;
}

interface HelperCacheEntry {
  confirmName?: string;
  messageReceiver?: string;
  replaceName?: string;
}

const helperCache = new WeakMap<SfcBuildContext, HelperCacheEntry>();

const CONTEXT_DESTRUCTURE_CANDIDATES = [
  '$confirm',
  'deepClone',
  'emitEvent',
  'find',
  'findAll',
  'findInstance',
  'findInstanceAll',
  'getComponent',
  'getVar',
  'onEvent',
  'request',
  'setVar',
  'state',
  'vars',
] as const;

const CONTEXT_BINDING_IDENTIFIERS = new Set<string>([
  '$confirm',
  '$formData',
  '$forms',
  '$vars',
  'deepClone',
  'emitEvent',
  'find',
  'findAll',
  'findInstance',
  'findInstanceAll',
  'formData',
  'forms',
  'getComponent',
  'getVar',
  'onEvent',
  'request',
  'setVar',
  'state',
  'vars',
]);

const DYNAMIC_FIND_APIS = new Set([
  'findAll',
  'findInstance',
  'findInstanceAll',
  'getComponent',
]);

const RESERVED_CONTEXT_MEMBERS = new Set([
  '$confirm',
  '$message',
  'aigen',
  'bindMethods',
  'ctx',
  'deepClone',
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
  'onEvent',
  'pluginManager',
  'publicMethods',
  'registerComponent',
  'request',
  'setVar',
  'state',
  'vars',
]);

const RESERVED_TOP_LEVEL_METHODS = new Set([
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

const FORM_ALLOWED_METHODS = new Set([
  'clearValidate',
  'getData',
  'replaceData',
  'resetData',
  'resetFields',
  'setData',
  'validate',
]);

const FORM_REF_METHODS = new Set([
  'clearValidate',
  'resetData',
  'resetFields',
  'validate',
]);

const TOP_LEVEL_METHOD_COLLISIONS = new Set([
  'computed',
  'ElMessage',
  'ElMessageBox',
  'formData',
  'forms',
  'message',
  'Modal',
  'nextTick',
  'onMounted',
  'reactive',
  'ref',
  'vars',
  'watch',
  'watchEffect',
]);

const MODAL_ALLOWED_METHODS = new Set(['close', 'open', 'toggle']);

const MESSAGE_METHODS = new Set(['error', 'info', 'success', 'warning']);

const UNSUPPORTED_BARE_IDENTIFIERS = new Set([
  'ctx',
  'deepClone',
  'emitEvent',
  'onEvent',
  'pluginManager',
  'publicMethods',
  'request',
]);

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

function findInterpolationEndRaw(code: string, startIdx: number): number {
  let depth = 1;
  let inStr: null | string = null;
  let i = startIdx;
  while (i < code.length) {
    const ch = code[i];
    if (inStr) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === inStr) inStr = null;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      inStr = ch;
      i += 1;
      continue;
    }
    if (ch === '`') {
      const end = skipTemplateLiteralRaw(code, i);
      i = end;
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

function skipTemplateLiteralRaw(code: string, startIdx: number): number {
  let i = startIdx + 1;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') return i + 1;
    if (ch === '$' && code[i + 1] === '{') {
      const close = findInterpolationEndRaw(code, i + 2);
      if (close === -1) return code.length;
      i = close + 1;
      continue;
    }
    i += 1;
  }
  return code.length;
}

function tokenizeJs(code: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    if (/\s/.test(ch)) {
      i += 1;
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
    if (ch === "'" || ch === '"') {
      const start = i;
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
        if (code[i] === '\n' || code[i] === '\r') break;
        i += 1;
      }
      tokens.push({
        end: i,
        kind: 'string',
        start,
        value: code.slice(start, i),
      });
      continue;
    }
    if (ch === '`') {
      const start = i;
      i = skipTemplateLiteralRaw(code, i);
      tokens.push({
        end: i,
        kind: 'template',
        start,
        value: code.slice(start, i),
      });
      continue;
    }
    if (ch === '/' && canStartRegexLiteral(code, i)) {
      const regexEnd = skipRegexLiteral(code, i);
      if (regexEnd !== -1) {
        tokens.push({
          end: regexEnd + 1,
          kind: 'regex',
          start: i,
          value: code.slice(i, regexEnd + 1),
        });
        i = regexEnd + 1;
        continue;
      }
    }
    if (/[a-z_$]/i.test(ch)) {
      const start = i;
      i += 1;
      while (i < code.length && /[\w$]/.test(code[i])) i += 1;
      tokens.push({
        end: i,
        kind: 'ident',
        start,
        value: code.slice(start, i),
      });
      continue;
    }
    if (/\d/.test(ch)) {
      const start = i;
      i += 1;
      while (i < code.length && /[\w.]/.test(code[i])) i += 1;
      tokens.push({
        end: i,
        kind: 'number',
        start,
        value: code.slice(start, i),
      });
      continue;
    }
    const three = code.slice(i, i + 3);
    if (three === '===' || three === '!==' || three === '...') {
      tokens.push({ end: i + 3, kind: 'op', start: i, value: three });
      i += 3;
      continue;
    }
    const two = code.slice(i, i + 2);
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
      two === '%=' ||
      two === '**' ||
      two === '<<' ||
      two === '>>'
    ) {
      tokens.push({ end: i + 2, kind: 'op', start: i, value: two });
      i += 2;
      continue;
    }
    const kind: TokenKind = '+-*/%<>=!&|^~?:'.includes(ch) ? 'op' : 'punct';
    tokens.push({ end: i + 1, kind, start: i, value: ch });
    i += 1;
  }
  return tokens;
}

function decodeStringLiteral(raw: string): null | string {
  const trimmed = raw.trim();
  if (trimmed.length < 2) return null;
  const quote = trimmed[0];
  if (
    (quote !== "'" && quote !== '"' && quote !== '`') ||
    trimmed[trimmed.length - 1] !== quote
  ) {
    return null;
  }
  if (quote === '`' && trimmed.includes('${')) return null;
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
    if (esc === 'n') {
      out += '\n';
      continue;
    }
    if (esc === 'r') {
      out += '\r';
      continue;
    }
    if (esc === 't') {
      out += '\t';
      continue;
    }
    if (esc === 'b') {
      out += '\b';
      continue;
    }
    if (esc === 'f') {
      out += '\f';
      continue;
    }
    if (esc === 'v') {
      out += '\v';
      continue;
    }
    if (esc === '0') {
      out += '\0';
      continue;
    }
    if (esc === 'u' && trimmed[i + 1] === '{') {
      const closeIdx = trimmed.indexOf('}', i + 2);
      if (closeIdx === -1) return null;
      const hex = trimmed.slice(i + 2, closeIdx);
      if (!/^[0-9a-f]+$/i.test(hex)) return null;
      out += String.fromCodePoint(Number.parseInt(hex, 16));
      i = closeIdx;
      continue;
    }
    if (esc === 'u') {
      const hex = trimmed.slice(i + 1, i + 5);
      if (!/^[0-9a-f]{4}$/i.test(hex)) return null;
      out += String.fromCodePoint(Number.parseInt(hex, 16));
      i += 4;
      continue;
    }
    if (esc === 'x') {
      const hex = trimmed.slice(i + 1, i + 3);
      if (!/^[0-9a-f]{2}$/i.test(hex)) return null;
      out += String.fromCodePoint(Number.parseInt(hex, 16));
      i += 2;
      continue;
    }
    out += esc;
  }
  return out;
}

function decodeStaticStringToken(token: Token): null | string {
  if (token.kind === 'string' || token.kind === 'template') {
    return decodeStringLiteral(token.value);
  }
  return null;
}

function findMatchingParen(tokens: Token[], openIdx: number): number {
  const open = tokens[openIdx]?.value;
  const close =
    open === '(' ? ')' : open === '[' ? ']' : open === '{' ? '}' : '';
  if (!close) return -1;
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i += 1) {
    const value = tokens[i].value;
    if (value === open) {
      depth += 1;
    } else if (value === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitCallArgs(
  tokens: Token[],
  openIdx: number,
  closeIdx: number,
): Array<[number, number]> {
  const args: Array<[number, number]> = [];
  let depth = 0;
  let start = openIdx + 1;
  for (let i = openIdx + 1; i < closeIdx; i += 1) {
    const value = tokens[i].value;
    if (value === '(' || value === '[' || value === '{') {
      depth += 1;
    } else if (value === ')' || value === ']' || value === '}') {
      depth -= 1;
    } else if (value === ',' && depth === 0) {
      if (i > start) args.push([start, i - 1]);
      start = i + 1;
    }
  }
  if (start < closeIdx) args.push([start, closeIdx - 1]);
  return args;
}

function getFormScopeName(node: ComponentSchema): string {
  return (
    String(
      node.props?.name ?? (node as Record<string, unknown>).name ?? 'default',
    ).trim() || 'default'
  );
}

function getFormScopeForNode(
  sfcCtx: SfcBuildContext,
  node: ComponentSchema,
): FormScopeIR | undefined {
  for (const scope of sfcCtx.ir.formScopes.values()) {
    if (scope.formNodeId === node.id) return scope;
  }
  const byName = sfcCtx.ir.formScopes.get(getFormScopeName(node));
  if (byName) return byName;
  return undefined;
}

function toResolvedTarget(
  sfcCtx: SfcBuildContext,
  node: ComponentSchema,
): ResolvedTarget {
  if (node.type === 'modal') {
    return { kind: 'modal', node };
  }
  if (node.type === 'form') {
    const formScope = getFormScopeForNode(sfcCtx, node);
    return formScope
      ? { formScope, kind: 'form', node }
      : { kind: 'other', node };
  }
  return { kind: 'other', node };
}

function resolveFindTarget(
  sfcCtx: SfcBuildContext,
  id: string,
  queryField?: string,
): ResolvedTarget | undefined {
  if (queryField !== undefined) {
    const candidates = sfcCtx.ir.nodesByField.get(queryField) ?? [];
    if (candidates.length !== 1) return undefined;
    return toResolvedTarget(sfcCtx, candidates[0].node);
  }
  const byId = sfcCtx.ir.nodeById.get(id);
  if (byId) return toResolvedTarget(sfcCtx, byId.node);
  const scope = sfcCtx.ir.formScopes.get(id);
  if (scope?.formNodeId) {
    const meta = sfcCtx.ir.nodeById.get(scope.formNodeId);
    if (meta) return toResolvedTarget(sfcCtx, meta.node);
  }
  return undefined;
}

function getAccessorValues(rawDef: unknown): null | {
  getter?: string;
  setter?: string;
} {
  if (!rawDef || typeof rawDef !== 'object' || Array.isArray(rawDef)) {
    return null;
  }
  const accessor = (rawDef as { accessor?: unknown }).accessor;
  if (!accessor || typeof accessor !== 'object') return null;
  const acc = accessor as { getter?: unknown; setter?: unknown };
  const readFn = (value: unknown): string | undefined => {
    if (!value || typeof value !== 'object') return undefined;
    const rec = value as { type?: unknown; value?: unknown };
    return rec.type === 'JSFunction' && typeof rec.value === 'string'
      ? rec.value
      : undefined;
  };
  const result: { getter?: string; setter?: string } = {};
  const getter = readFn(acc.getter);
  const setter = readFn(acc.setter);
  if (getter !== undefined) result.getter = getter;
  if (setter !== undefined) result.setter = setter;
  return result;
}

function isJSExpressionValue(value: unknown): value is { value: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const rec = value as { type?: unknown; value?: unknown };
  return rec.type === 'JSExpression' && typeof rec.value === 'string';
}

function getSiblingMethodNames(sfcCtx: SfcBuildContext): Set<string> {
  const names = new Set<string>();
  const methods = sfcCtx.ir.schema.methods ?? {};
  for (const [name, def] of Object.entries(methods)) {
    if (
      def &&
      def.type === 'JSFunction' &&
      typeof def.value === 'string' &&
      isValidJsIdentifier(name)
    ) {
      names.add(name);
    }
  }
  return names;
}

function createActualCollector(sfcCtx: SfcBuildContext): UsageCollector {
  return {
    facadeNodeIds: sfcCtx.facadeNodeIds,
    hasDynamicFind: false,
    needsDefaultFormData: sfcCtx.needsDefaultFormData,
    needsFormsMap: sfcCtx.needsFormsMap,
    requiredRefNodeIds: sfcCtx.requiredRefNodeIds,
    usedContextBindings: sfcCtx.usedContextBindings,
    usedFormScopeNames: sfcCtx.usedFormScopeNames,
    usesAigenAlias: sfcCtx.usesAigenAlias,
    usesDollarFormsAlias: sfcCtx.usesDollarFormsAlias,
  };
}

function createActualEnv(
  sfcCtx: SfcBuildContext,
  options: {
    formDataVarOverride?: string;
    inlineValidator?: boolean;
    preserveAliasTokens?: boolean;
    tier2Computed?: boolean;
  } = {},
): RewriteEnv {
  const env: RewriteEnv = {
    collector: createActualCollector(sfcCtx),
    computedNames: sfcCtx.computedVarNames,
    dryRun: false,
    inlineValidator: Boolean(options.inlineValidator),
    preserveAliasTokens: Boolean(options.preserveAliasTokens),
    sfcCtx,
    siblingMethods: getSiblingMethodNames(sfcCtx),
    tier2Computed: Boolean(options.tier2Computed),
    unsupported: [],
  };
  if (options.formDataVarOverride) {
    env.formDataVarOverride = options.formDataVarOverride;
  }
  return env;
}

function markUnsupported(env: RewriteEnv, reason: string): void {
  if (!env.unsupported.includes(reason)) {
    env.unsupported.push(reason);
  }
}

function markDefaultFormDataUsed(env: RewriteEnv): void {
  if (env.dryRun) {
    env.collector.needsDefaultFormData = true;
    return;
  }
  env.sfcCtx.needsDefaultFormData = true;
}

function markFormsUsed(env: RewriteEnv): void {
  if (env.dryRun) {
    env.collector.needsFormsMap = true;
    return;
  }
  env.sfcCtx.needsFormsMap = true;
}

function markAigenUsed(env: RewriteEnv): void {
  if (env.dryRun) {
    env.collector.usesAigenAlias = true;
    return;
  }
  env.sfcCtx.usesAigenAlias = true;
}

function markDollarFormsUsed(env: RewriteEnv): void {
  if (env.dryRun) {
    env.collector.usesDollarFormsAlias = true;
    return;
  }
  env.sfcCtx.usesDollarFormsAlias = true;
}

function markVarsUsed(env: RewriteEnv, always: boolean): void {
  if (always || !env.dryRun) {
    env.collector.usedContextBindings.add('vars');
  }
}

function getHelperCache(sfcCtx: SfcBuildContext): HelperCacheEntry {
  let entry = helperCache.get(sfcCtx);
  if (!entry) {
    entry = {};
    helperCache.set(sfcCtx, entry);
  }
  return entry;
}

export function ensureNativeMessageAccess(sfcCtx: SfcBuildContext): string {
  const cache = getHelperCache(sfcCtx);
  if (cache.messageReceiver) return cache.messageReceiver;
  const isAntd = sfcCtx.targetUi === 'antd';
  if (isAntd) {
    sfcCtx.addImport('ant-design-vue', 'message');
  }
  if (!isAntd) {
    sfcCtx.addImport('element-plus', 'ElMessage');
  }
  cache.messageReceiver = isAntd ? 'message' : 'ElMessage';
  return cache.messageReceiver;
}

export function ensureConfirmActionHelper(sfcCtx: SfcBuildContext): string {
  const cache = getHelperCache(sfcCtx);
  if (cache.confirmName) return cache.confirmName;
  const isTs = sfcCtx.lang === 'ts';
  const name = sfcCtx.nameAllocator.allocate('confirmAction', 'confirmAction');
  cache.confirmName = name;
  const head = isTs
    ? `function ${name}(opts?: any, content?: any): Promise<boolean> {`
    : `function ${name}(opts, content) {`;
  const optionsDecl = isTs
    ? `  let options: Record<string, any> = {};`
    : `  let options = {};`;
  const optionsNormalize = [
    optionsDecl,
    `  if (typeof opts === 'string') {`,
    `    if (content === undefined) {`,
    `      options = { content: opts };`,
    `    } else {`,
    `      options = { title: opts, content };`,
    `    }`,
    `  } else if (opts) {`,
    `    options = opts;`,
    `  }`,
  ].join('\n');
  const isAntd = sfcCtx.targetUi === 'antd';
  if (isAntd) {
    sfcCtx.addImport('ant-design-vue', 'Modal');
  }
  if (!isAntd) {
    sfcCtx.addImport('element-plus', 'ElMessageBox');
  }
  const body = isAntd
    ? `  return new Promise((resolve) => {\n    Modal.confirm({\n      title: options.title ?? '提示',\n      content: options.content ?? '',\n      okText: options.okText ?? '确定',\n      cancelText: options.cancelText ?? '取消',\n      okType: options.danger ? 'danger' : 'primary',\n      onOk: () => resolve(true),\n      onCancel: () => resolve(false),\n    });\n  });`
    : `  return ElMessageBox.confirm(options.content ?? '', options.title ?? '提示', {\n    confirmButtonText: options.okText ?? '确定',\n    cancelButtonText: options.cancelText ?? '取消',\n    type: options.danger ? 'warning' : 'info',\n  })\n    .then(() => true)\n    .catch(() => false);`;
  const code = `${head}\n${optionsNormalize}\n${body}\n}`;
  sfcCtx.addStatement('helpers:confirmAction', code, 'helpers');
  return name;
}

export function ensureReplaceFormDataHelper(sfcCtx: SfcBuildContext): string {
  const cache = getHelperCache(sfcCtx);
  if (cache.replaceName) return cache.replaceName;
  const isTs = sfcCtx.lang === 'ts';
  const name = sfcCtx.nameAllocator.allocate(
    'replaceFormData',
    'replaceFormData',
  );
  cache.replaceName = name;
  const head = isTs
    ? `function ${name}(\n  target: Record<string, any>,\n  nextData?: Record<string, any> | null,\n): void {`
    : `function ${name}(target, nextData) {`;
  const code = [
    head,
    `  const source = nextData ?? {};`,
    `  const nextKeys = new Set(Object.keys(source));`,
    `  for (const key of Object.keys(target)) {`,
    `    if (!nextKeys.has(key)) {`,
    `      delete target[key];`,
    `    }`,
    `  }`,
    `  Object.assign(target, source);`,
    `}`,
  ].join('\n');
  sfcCtx.addStatement('helpers:replaceFormData', code, 'helpers');
  return name;
}

function getMessageReceiverForEnv(env: RewriteEnv): string {
  if (env.dryRun) {
    return env.sfcCtx.targetUi === 'antd' ? 'message' : 'ElMessage';
  }
  return ensureNativeMessageAccess(env.sfcCtx);
}

function getConfirmHelperForEnv(env: RewriteEnv): string {
  if (env.dryRun) return 'confirmAction';
  return ensureConfirmActionHelper(env.sfcCtx);
}

function getReplaceHelperForEnv(env: RewriteEnv): string {
  if (env.dryRun) return 'replaceFormData';
  return ensureReplaceFormDataHelper(env.sfcCtx);
}

function getDefaultFormDataVar(sfcCtx: SfcBuildContext): string {
  return sfcCtx.ir.formScopes.get('default')?.dataVarName ?? 'formData';
}

function getFormDataVarForEnv(env: RewriteEnv): string {
  return env.formDataVarOverride ?? getDefaultFormDataVar(env.sfcCtx);
}

function ensureModalOpenVarForEnv(
  env: RewriteEnv,
  node: ComponentSchema,
): string {
  if (node.id) env.collector.facadeNodeIds.add(node.id);
  if (env.dryRun) return '__modalOpen';
  return env.sfcCtx.ensureModalOpenVar(node);
}

function ensureFormRefForEnv(env: RewriteEnv, node: ComponentSchema): string {
  if (node.id) {
    env.collector.facadeNodeIds.add(node.id);
    env.collector.requiredRefNodeIds.add(node.id);
  }
  if (env.dryRun) return '__formRef';
  return env.sfcCtx.ensureNodeRef(node);
}

function recordFormScopeUse(env: RewriteEnv, scopeName: string): void {
  env.collector.usedFormScopeNames.add(scopeName);
}

function recordFacadeTarget(env: RewriteEnv, node: ComponentSchema): void {
  if (node.id) env.collector.facadeNodeIds.add(node.id);
}

function isAllowedComponentMethod(
  resolved: ResolvedTarget,
  methodName: string,
): boolean {
  if (resolved.kind === 'modal') return MODAL_ALLOWED_METHODS.has(methodName);
  if (resolved.kind === 'form') return FORM_ALLOWED_METHODS.has(methodName);
  return false;
}

function recordComponentUse(
  resolved: ResolvedTarget,
  methodName: string,
  env: RewriteEnv,
): boolean {
  recordFacadeTarget(env, resolved.node);
  if (!isAllowedComponentMethod(resolved, methodName)) return false;
  if (resolved.kind === 'form' && resolved.formScope) {
    recordFormScopeUse(env, resolved.formScope.scopeName);
    if (FORM_REF_METHODS.has(methodName) && resolved.node.id && env.dryRun) {
      env.collector.requiredRefNodeIds.add(resolved.node.id);
    }
  }
  return true;
}

function resolveArgsTexts(
  tokens: Token[],
  args: Array<[number, number]>,
  source: string,
  scope: RewriteScope,
  env: RewriteEnv,
): string[] {
  return args.map(([start, end]) =>
    rewriteExpressionSlice(source, tokens, start, end, scope, env),
  );
}

function containsReplaceTrue(argText: string): boolean {
  return /(?:^|[{,\s])['"]?replace['"]?\s*:\s*true\b/.test(argText);
}

function buildComponentInvocationText(
  resolved: ResolvedTarget,
  methodName: string,
  argsTexts: string[],
  env: RewriteEnv,
): null | string {
  recordFacadeTarget(env, resolved.node);
  if (resolved.kind === 'modal') {
    if (!MODAL_ALLOWED_METHODS.has(methodName)) return null;
    const openVar = ensureModalOpenVarForEnv(env, resolved.node);
    if (methodName === 'open') return `(${openVar}.value = true)`;
    if (methodName === 'close') return `(${openVar}.value = false)`;
    return `(${openVar}.value = !${openVar}.value)`;
  }
  if (resolved.kind !== 'form' || !resolved.formScope) return null;
  if (!FORM_ALLOWED_METHODS.has(methodName)) return null;
  const scope = resolved.formScope;
  const dataVar = scope.dataVarName;
  recordFormScopeUse(env, scope.scopeName);
  const isAntd = env.sfcCtx.targetUi === 'antd';
  if (methodName === 'validate') {
    const refVar = ensureFormRefForEnv(env, resolved.node);
    if (isAntd) {
      return `(${refVar}.value?.validateFields ? ${refVar}.value.validateFields() : Promise.resolve(${dataVar}))`;
    }
    return `(${refVar}.value?.validate ? ${refVar}.value.validate().then(() => ${dataVar}) : Promise.resolve(${dataVar}))`;
  }
  if (methodName === 'getData') {
    return `(${dataVar})`;
  }
  if (methodName === 'setData') {
    const dataArg = argsTexts[0] ?? 'undefined';
    const optsArg = argsTexts[1];
    if (optsArg && containsReplaceTrue(optsArg)) {
      const helper = getReplaceHelperForEnv(env);
      return `(${helper}(${dataVar}, ${dataArg}))`;
    }
    return `(Object.assign(${dataVar}, ${dataArg}))`;
  }
  if (methodName === 'replaceData') {
    const helper = getReplaceHelperForEnv(env);
    return `(${helper}(${dataVar}, ${argsTexts[0] ?? 'undefined'}))`;
  }
  const refVar = ensureFormRefForEnv(env, resolved.node);
  if (methodName === 'resetData' || methodName === 'resetFields') {
    return `(${refVar}.value?.resetFields?.())`;
  }
  if (methodName === 'clearValidate') {
    const argsPart = argsTexts.length > 0 ? argsTexts.join(', ') : '';
    return `(${refVar}.value?.clearValidate?.(${argsPart}))`;
  }
  return null;
}

function parseChainedMethodCall(
  tokens: Token[],
  closeFindIdx: number,
): null | {
  argsCloseIdx: number;
  argsOpenIdx: number;
  endIndex: number;
  methodName: string;
} {
  let j = closeFindIdx + 1;
  if (tokens[j]?.value === '!') j += 1;
  const dot = tokens[j]?.value;
  if (dot !== '.' && dot !== '?.') return null;
  j += 1;
  const methodTok = tokens[j];
  if (!methodTok || methodTok.kind !== 'ident') return null;
  const methodName = methodTok.value;
  j += 1;
  if (tokens[j]?.value === '?.' && tokens[j + 1]?.value === '(') {
    j += 1;
  }
  if (tokens[j]?.value !== '(') return null;
  const argsOpenIdx = j;
  const argsCloseIdx = findMatchingParen(tokens, argsOpenIdx);
  if (argsCloseIdx === -1) return null;
  return {
    argsCloseIdx,
    argsOpenIdx,
    endIndex: argsCloseIdx,
    methodName,
  };
}

function parseFindInvocation(
  tokens: Token[],
  argsOpenIdx: number,
  env: RewriteEnv,
): null | { closeIdx: number; resolved?: ResolvedTarget } {
  const closeIdx = findMatchingParen(tokens, argsOpenIdx);
  if (closeIdx === -1) {
    markUnsupported(env, 'find call is not closed');
    return null;
  }
  const args = splitCallArgs(tokens, argsOpenIdx, closeIdx);
  if (args.length === 0 || args.length > 2) {
    env.collector.hasDynamicFind = true;
    markUnsupported(env, 'find call uses dynamic arguments');
    return { closeIdx };
  }
  const firstRange = args[0];
  if (firstRange[0] !== firstRange[1]) {
    env.collector.hasDynamicFind = true;
    markUnsupported(env, 'find call uses non-literal target');
    return { closeIdx };
  }
  const id = decodeStaticStringToken(tokens[firstRange[0]]);
  if (id === null) {
    env.collector.hasDynamicFind = true;
    markUnsupported(env, 'find call uses non-literal target');
    return { closeIdx };
  }
  let queryField: string | undefined;
  if (args.length === 2) {
    const secondRange = args[1];
    if (secondRange[0] !== secondRange[1]) {
      env.collector.hasDynamicFind = true;
      markUnsupported(env, 'find call uses dynamic queryField');
      return { closeIdx };
    }
    const field = decodeStaticStringToken(tokens[secondRange[0]]);
    if (field === null) {
      env.collector.hasDynamicFind = true;
      markUnsupported(env, 'find call uses dynamic queryField');
      return { closeIdx };
    }
    queryField = field;
  }
  const resolved = resolveFindTarget(env.sfcCtx, id, queryField);
  if (!resolved) {
    markUnsupported(env, `find target "${id}" cannot be resolved statically`);
    return { closeIdx };
  }
  recordFacadeTarget(env, resolved.node);
  if (resolved.kind === 'other') {
    markUnsupported(env, `find target "${id}" is not a form or modal`);
    return { closeIdx, resolved };
  }
  return { closeIdx, resolved };
}

function prescanScope(tokens: Token[], base?: RewriteScope): RewriteScope {
  const ctxAliases = new Set<string>(base?.ctxAliases ?? ['this', 'aigen']);
  const findAliases = new Map<string, ResolvedTarget>();
  if (base) {
    for (const [alias, target] of base.findAliases) {
      findAliases.set(alias, target);
    }
  }
  const removeMap = new Map<number, number>();
  const scope: RewriteScope = { ctxAliases, findAliases, removeMap };

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (
      tok.kind !== 'ident' ||
      (tok.value !== 'const' && tok.value !== 'let' && tok.value !== 'var')
    ) {
      continue;
    }
    const nameTok = tokens[i + 1];
    const eqTok = tokens[i + 2];
    const rhsTok = tokens[i + 3];
    if (
      !nameTok ||
      nameTok.kind !== 'ident' ||
      !eqTok ||
      eqTok.value !== '=' ||
      !rhsTok ||
      rhsTok.kind !== 'ident'
    ) {
      continue;
    }
    const afterRhs = tokens[i + 4];
    if (
      afterRhs &&
      (afterRhs.value === '.' ||
        afterRhs.value === '?.' ||
        afterRhs.value === '[' ||
        afterRhs.value === '(' ||
        afterRhs.value === ',' ||
        afterRhs.kind === 'op' ||
        afterRhs.value === 'as' ||
        afterRhs.value === 'satisfies')
    ) {
      continue;
    }
    if (rhsTok.value === 'this' || rhsTok.value === 'aigen') {
      ctxAliases.add(nameTok.value);
      const endIdx = afterRhs?.value === ';' ? i + 4 : i + 3;
      removeMap.set(i, endIdx);
      i = endIdx;
    }
  }
  return scope;
}

function prescanFindAliases(
  tokens: Token[],
  env: RewriteEnv,
  scope: RewriteScope,
): void {
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (
      tok.kind !== 'ident' ||
      (tok.value !== 'const' && tok.value !== 'let' && tok.value !== 'var')
    ) {
      continue;
    }
    const nameTok = tokens[i + 1];
    const eqTok = tokens[i + 2];
    const rhsTok = tokens[i + 3];
    if (
      !nameTok ||
      nameTok.kind !== 'ident' ||
      !eqTok ||
      eqTok.value !== '=' ||
      !rhsTok ||
      rhsTok.kind !== 'ident'
    ) {
      continue;
    }
    const afterRhs = tokens[i + 4];
    if (
      !scope.ctxAliases.has(rhsTok.value) ||
      !afterRhs ||
      (afterRhs.value !== '.' && afterRhs.value !== '?.') ||
      tokens[i + 5]?.kind !== 'ident' ||
      tokens[i + 5]?.value !== 'find' ||
      tokens[i + 6]?.value !== '('
    ) {
      continue;
    }
    const argsOpenIdx = i + 6;
    const closeIdx = findMatchingParen(tokens, argsOpenIdx);
    if (closeIdx === -1) continue;
    const afterClose = tokens[closeIdx + 1];
    if (
      afterClose &&
      (afterClose.value === '.' ||
        afterClose.value === '?.' ||
        afterClose.value === '[' ||
        afterClose.value === '(' ||
        afterClose.value === ',' ||
        (afterClose.kind === 'op' && afterClose.value !== '!') ||
        afterClose.value === 'as' ||
        afterClose.value === 'satisfies')
    ) {
      continue;
    }
    const parsed = parseFindInvocation(tokens, argsOpenIdx, env);
    if (!parsed) continue;
    let endIdx = closeIdx;
    if (afterClose?.value === '!') {
      const afterBang = tokens[closeIdx + 2];
      if (
        afterBang &&
        (afterBang.kind === 'op' ||
          afterBang.value === 'as' ||
          afterBang.value === 'satisfies')
      ) {
        continue;
      }
      endIdx = closeIdx + 1;
      if (tokens[endIdx + 1]?.value === ';') endIdx += 1;
    } else if (afterClose?.value === ';') {
      endIdx = closeIdx + 1;
    }
    scope.removeMap.set(i, endIdx);
    if (
      parsed.resolved &&
      (parsed.resolved.kind === 'form' || parsed.resolved.kind === 'modal')
    ) {
      scope.findAliases.set(nameTok.value, parsed.resolved);
    }
    i = endIdx;
  }
}

function rewriteTemplateToken(
  raw: string,
  env: RewriteEnv,
  scope: RewriteScope,
): string {
  let out = '`';
  let i = 1;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '\\') {
      out += raw.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === '`') {
      out += '`';
      return out;
    }
    if (ch === '$' && raw[i + 1] === '{') {
      const close = findInterpolationEndRaw(raw, i + 2);
      if (close === -1) {
        out += raw.slice(i);
        return out;
      }
      const inner = raw.slice(i + 2, close);
      out += `\${${rewriteNestedCode(inner, env, scope)}}`;
      i = close + 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function rewriteNestedCode(
  code: string,
  env: RewriteEnv,
  parentScope: RewriteScope,
): string {
  const tokens = tokenizeJs(code);
  if (tokens.length === 0) return code;
  const childScope = prescanScope(tokens, parentScope);
  prescanFindAliases(tokens, env, childScope);
  return rewriteTokenList(tokens, code, childScope, env);
}

function rewriteExpressionSlice(
  source: string,
  tokens: Token[],
  startIdx: number,
  endIdx: number,
  scope: RewriteScope,
  env: RewriteEnv,
): string {
  if (startIdx > endIdx) return '';
  const sub = source.slice(tokens[startIdx].start, tokens[endIdx].end);
  const subTokens = tokenizeJs(sub);
  if (subTokens.length === 0) return sub;
  const childScope = prescanScope(subTokens, scope);
  prescanFindAliases(subTokens, env, childScope);
  return rewriteTokenList(subTokens, sub, childScope, env);
}

function parseCallOpenAfterMethod(
  tokens: Token[],
  indexAfterMethod: number,
): null | number {
  let j = indexAfterMethod;
  if (tokens[j]?.value === '?.' && tokens[j + 1]?.value === '(') {
    j += 1;
  }
  if (tokens[j]?.value !== '(') return null;
  return j;
}

function rewriteMethodCallArgs(
  tokens: Token[],
  argsOpenIdx: number,
  source: string,
  scope: RewriteScope,
  env: RewriteEnv,
): null | { args: string[]; closeIdx: number } {
  const closeIdx = findMatchingParen(tokens, argsOpenIdx);
  if (closeIdx === -1) return null;
  const ranges = splitCallArgs(tokens, argsOpenIdx, closeIdx);
  return {
    args: resolveArgsTexts(tokens, ranges, source, scope, env),
    closeIdx,
  };
}

function rewriteMessageCall(
  tokens: Token[],
  levelIdx: number,
  source: string,
  scope: RewriteScope,
  env: RewriteEnv,
): null | { endIndex: number; text: string } {
  const levelTok = tokens[levelIdx];
  if (!levelTok || levelTok.kind !== 'ident') return null;
  const level = levelTok.value;
  if (!MESSAGE_METHODS.has(level)) return null;
  const openIdx = parseCallOpenAfterMethod(tokens, levelIdx + 1);
  if (openIdx === null) return null;
  const call = rewriteMethodCallArgs(tokens, openIdx, source, scope, env);
  if (!call) return null;
  const receiver = getMessageReceiverForEnv(env);
  return {
    endIndex: call.closeIdx,
    text: `${receiver}.${level}(${call.args.join(', ')})`,
  };
}

function rewriteConfirmCall(
  tokens: Token[],
  methodIdx: number,
  source: string,
  scope: RewriteScope,
  env: RewriteEnv,
): null | { endIndex: number; text: string } {
  const openIdx = parseCallOpenAfterMethod(tokens, methodIdx + 1);
  if (openIdx === null) return null;
  const call = rewriteMethodCallArgs(tokens, openIdx, source, scope, env);
  if (!call) return null;
  const helper = getConfirmHelperForEnv(env);
  return {
    endIndex: call.closeIdx,
    text: `${helper}(${call.args.join(', ')})`,
  };
}

function rewriteGetVarCall(
  tokens: Token[],
  openIdx: number,
  env: RewriteEnv,
): { endIndex: number; text: string } {
  const closeIdx = findMatchingParen(tokens, openIdx);
  if (closeIdx === -1) {
    markUnsupported(env, 'getVar call is not closed');
    return { endIndex: openIdx, text: 'undefined' };
  }
  const ranges = splitCallArgs(tokens, openIdx, closeIdx);
  if (ranges.length !== 1 || ranges[0][0] !== ranges[0][1]) {
    markUnsupported(env, 'getVar requires a static string key');
    return { endIndex: closeIdx, text: 'undefined' };
  }
  const key = decodeStaticStringToken(tokens[ranges[0][0]]);
  if (key === null) {
    markUnsupported(env, 'getVar requires a static string key');
    return { endIndex: closeIdx, text: 'undefined' };
  }
  markVarsUsed(env, true);
  const text = env.computedNames.has(key)
    ? `${key}.value`
    : buildMemberAccess('vars', key);
  return { endIndex: closeIdx, text };
}

function rewriteSetVarCall(
  tokens: Token[],
  openIdx: number,
  source: string,
  scope: RewriteScope,
  env: RewriteEnv,
): { endIndex: number; text: string } {
  const closeIdx = findMatchingParen(tokens, openIdx);
  if (closeIdx === -1) {
    markUnsupported(env, 'setVar call is not closed');
    return { endIndex: openIdx, text: 'undefined' };
  }
  const ranges = splitCallArgs(tokens, openIdx, closeIdx);
  if (
    ranges.length !== 2 ||
    ranges[0][0] !== ranges[0][1] ||
    decodeStaticStringToken(tokens[ranges[0][0]]) === null
  ) {
    markUnsupported(env, 'setVar requires a static string key');
    return { endIndex: closeIdx, text: 'undefined' };
  }
  const key = decodeStaticStringToken(tokens[ranges[0][0]]) ?? '';
  const valueText = rewriteExpressionSlice(
    source,
    tokens,
    ranges[1][0],
    ranges[1][1],
    scope,
    env,
  );
  markVarsUsed(env, true);
  const target = env.computedNames.has(key)
    ? `${key}.value`
    : buildMemberAccess('vars', key);
  return { endIndex: closeIdx, text: `(${target} = ${valueText})` };
}

function findStatementEnd(
  tokens: Token[],
  startIdx: number,
  source: string,
): number {
  const firstTok = tokens[startIdx];
  if (!firstTok) return -1;
  if (firstTok.value === '{') {
    return findMatchingParen(tokens, startIdx);
  }
  if (firstTok.value === 'if' && tokens[startIdx + 1]?.value === '(') {
    const condClose = findMatchingParen(tokens, startIdx + 1);
    if (condClose === -1) return -1;
    const thenEnd = findStatementEnd(tokens, condClose + 1, source);
    if (thenEnd === -1) return -1;
    if (tokens[thenEnd + 1]?.value === 'else') {
      return findStatementEnd(tokens, thenEnd + 2, source);
    }
    return thenEnd;
  }
  let bracketDepth = 0;
  for (let i = startIdx; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (i > startIdx && bracketDepth === 0) {
      if (tok.value === 'else') return i - 1;
      const prev = tokens[i - 1];
      if (/[\r\n]/.test(source.slice(prev.end, tok.start))) {
        return i - 1;
      }
    }
    if (tok.value === '(' || tok.value === '[' || tok.value === '{') {
      bracketDepth += 1;
      continue;
    }
    if (tok.value === ')' || tok.value === ']' || tok.value === '}') {
      if (bracketDepth === 0) return i - 1;
      bracketDepth -= 1;
      continue;
    }
    if (bracketDepth === 0 && tok.value === ';') {
      return i;
    }
  }
  return tokens.length - 1;
}

function ifBranchHasElse(
  tokens: Token[],
  closeIdx: number,
  source: string,
): boolean {
  const thenEnd = findStatementEnd(tokens, closeIdx + 1, source);
  if (thenEnd === -1) return false;
  return tokens[thenEnd + 1]?.value === 'else';
}

function isDirectFindGuard(condTokens: Token[], scope: RewriteScope): boolean {
  const receiver = condTokens[0];
  const memberDot = condTokens[1];
  const findTok = condTokens[2];
  const argsOpen = condTokens[3];
  if (
    receiver?.kind !== 'ident' ||
    !scope.ctxAliases.has(receiver.value) ||
    (memberDot?.value !== '.' && memberDot?.value !== '?.') ||
    findTok?.value !== 'find' ||
    argsOpen?.value !== '('
  ) {
    return false;
  }
  let depth = 0;
  let closeIdx = -1;
  for (let i = 3; i < condTokens.length; i += 1) {
    const value = condTokens[i].value;
    if (value === '(') {
      depth += 1;
    } else if (value === ')') {
      depth -= 1;
      if (depth === 0) {
        closeIdx = i;
        break;
      }
    }
  }
  if (closeIdx === -1) return false;
  const methodDot = condTokens[closeIdx + 1];
  const methodTok = condTokens[closeIdx + 2];
  const callOpen = condTokens[closeIdx + 3];
  return (
    (methodDot?.value === '.' || methodDot?.value === '?.') &&
    methodTok?.kind === 'ident' &&
    callOpen?.value === '('
  );
}

function tryRewriteIfCondition(
  tokens: Token[],
  ifIdx: number,
  source: string,
  scope: RewriteScope,
  env: RewriteEnv,
): null | { endIndex: number; text: string } {
  if (tokens[ifIdx + 1]?.value !== '(') return null;
  const closeIdx = findMatchingParen(tokens, ifIdx + 1);
  if (closeIdx === -1) return null;
  const condTokens = tokens.slice(ifIdx + 2, closeIdx);
  if (condTokens.length === 0) return null;

  const isGuard = (): boolean => {
    if (condTokens.length === 1) {
      const only = condTokens[0];
      return only.kind === 'ident' && scope.findAliases.has(only.value);
    }
    if (condTokens.length === 5) {
      const [a, op, b, dot, method] = condTokens;
      if (
        a.kind === 'ident' &&
        scope.ctxAliases.has(a.value) &&
        (op.value === '.' || op.value === '?.') &&
        b.value === 'state' &&
        (dot.value === '.' || dot.value === '?.') &&
        method.value === '$message'
      ) {
        return true;
      }
    }
    if (condTokens.length === 5 && condTokens[1].value === '&&') {
      const aliasTok = condTokens[0];
      const secondAlias = condTokens[2];
      const dot = condTokens[3];
      const method = condTokens[4];
      if (
        aliasTok.kind === 'ident' &&
        aliasTok.value === secondAlias?.value &&
        scope.findAliases.has(aliasTok.value) &&
        (dot?.value === '.' || dot?.value === '?.') &&
        method?.kind === 'ident'
      ) {
        const resolved = scope.findAliases.get(aliasTok.value);
        if (resolved && isAllowedComponentMethod(resolved, method.value)) {
          return true;
        }
      }
    }
    if (condTokens.length === 3) {
      const [aliasTok, dot, method] = condTokens;
      if (
        aliasTok.kind === 'ident' &&
        scope.findAliases.has(aliasTok.value) &&
        (dot.value === '.' || dot.value === '?.') &&
        method.kind === 'ident'
      ) {
        const resolved = scope.findAliases.get(aliasTok.value);
        if (resolved && isAllowedComponentMethod(resolved, method.value)) {
          return true;
        }
      }
    }
    return false;
  };

  if (!isGuard()) {
    if (
      ifBranchHasElse(tokens, closeIdx, source) &&
      isDirectFindGuard(condTokens, scope)
    ) {
      markUnsupported(env, 'if guard has an else branch');
    }
    return null;
  }
  if (ifBranchHasElse(tokens, closeIdx, source)) {
    // 纯防御性存在检查（如 `if (form && form.replaceData) { ... } else if (form && form.setData) { ... }`）
    // 在 Tier 1 下恒为真：保留并重写 then 分支，静态裁掉不可达的 else 链路
    const thenStartIdx = closeIdx + 1;
    const thenEndIdx = findStatementEnd(tokens, thenStartIdx, source);
    if (thenEndIdx === -1 || tokens[thenEndIdx + 1]?.value !== 'else') {
      markUnsupported(env, 'if guard has an else branch');
      return null;
    }
    const elseEndIdx = findStatementEnd(tokens, thenEndIdx + 2, source);
    if (elseEndIdx === -1) {
      markUnsupported(env, 'if guard has an else branch');
      return null;
    }
    const isBlock =
      tokens[thenStartIdx]?.value === '{' && tokens[thenEndIdx]?.value === '}';
    const innerTokens = isBlock
      ? tokens.slice(thenStartIdx + 1, thenEndIdx)
      : [];
    const hasBlockScopedDecl = innerTokens.some(
      (tok) =>
        tok.kind === 'ident' &&
        (tok.value === 'const' ||
          tok.value === 'let' ||
          tok.value === 'function' ||
          tok.value === 'class'),
    );
    const thenSlice =
      isBlock && !hasBlockScopedDecl
        ? source
            .slice(tokens[thenStartIdx].end, tokens[thenEndIdx].start)
            .trim()
        : source.slice(tokens[thenStartIdx].start, tokens[thenEndIdx].end);
    const subTokens = tokenizeJs(thenSlice);
    const rewrittenThen = rewriteTokenList(
      subTokens,
      thenSlice,
      {
        ctxAliases: scope.ctxAliases,
        findAliases: scope.findAliases,
        removeMap: new Map(),
      },
      env,
    );
    return { endIndex: elseEndIdx, text: rewrittenThen };
  }
  return { endIndex: closeIdx, text: '' };
}

function tryRewriteContextAlias(
  tokens: Token[],
  i: number,
  source: string,
  scope: RewriteScope,
  env: RewriteEnv,
): null | { endIndex: number; text: string } {
  const tok = tokens[i];
  if (!scope.ctxAliases.has(tok.value)) return null;
  if (tok.value === 'aigen') markAigenUsed(env);
  const next = tokens[i + 1];
  if (!next || (next.value !== '.' && next.value !== '?.')) {
    markUnsupported(
      env,
      `bare "${tok.value}" reference cannot be statically desugared`,
    );
    return null;
  }
  const memberTok = tokens[i + 2];
  if (!memberTok || memberTok.kind !== 'ident') {
    markUnsupported(env, `dynamic member access on "${tok.value}"`);
    return null;
  }
  const member = memberTok.value;

  if (member === 'vars') {
    const j = i + 2;
    const after = tokens[j + 1];
    if (after && (after.value === '.' || after.value === '?.')) {
      const keyTok = tokens[j + 2];
      if (keyTok?.kind === 'ident') {
        const key = keyTok.value;
        if (env.computedNames.has(key)) {
          return { endIndex: j + 2, text: `${key}.value` };
        }
        markVarsUsed(env, false);
        return { endIndex: j, text: 'vars' };
      }
    }
    if (after?.value === '[') {
      const closeBracket = findMatchingParen(tokens, j + 1);
      if (closeBracket === -1) {
        markUnsupported(env, 'dynamic vars key access');
        return null;
      }
      const keyTok = tokens[j + 2];
      const key =
        keyTok &&
        closeBracket === j + 3 &&
        (keyTok.kind === 'string' || keyTok.kind === 'template')
          ? decodeStaticStringToken(keyTok)
          : null;
      if (key !== null && env.computedNames.has(key)) {
        return { endIndex: closeBracket, text: `${key}.value` };
      }
      if (key === null) {
        markUnsupported(env, 'dynamic vars key access');
      }
      markVarsUsed(env, false);
      return { endIndex: j, text: 'vars' };
    }
    markVarsUsed(env, false);
    return { endIndex: j, text: 'vars' };
  }

  if (member === 'getVar') {
    const openIdx = parseCallOpenAfterMethod(tokens, i + 3);
    if (openIdx === null) {
      markUnsupported(env, 'getVar must be called directly');
      return null;
    }
    return rewriteGetVarCall(tokens, openIdx, env);
  }

  if (member === 'setVar') {
    const openIdx = parseCallOpenAfterMethod(tokens, i + 3);
    if (openIdx === null) {
      markUnsupported(env, 'setVar must be called directly');
      return null;
    }
    return rewriteSetVarCall(tokens, openIdx, source, scope, env);
  }

  if (member === 'state') {
    const stateDot = tokens[i + 3];
    const stateMember = tokens[i + 4];
    if (
      !stateDot ||
      (stateDot.value !== '.' && stateDot.value !== '?.') ||
      stateMember?.kind !== 'ident'
    ) {
      markUnsupported(env, 'unsupported state access');
      return null;
    }
    if (stateMember.value === '$message') {
      const msgDot = tokens[i + 5];
      if (msgDot?.value === '.' || msgDot?.value === '?.') {
        return rewriteMessageCall(tokens, i + 6, source, scope, env);
      }
      markUnsupported(env, 'unsupported $message access');
      return null;
    }
    if (stateMember.value === '$confirm') {
      return rewriteConfirmCall(tokens, i + 4, source, scope, env);
    }
    markUnsupported(env, `unsupported state member "${stateMember.value}"`);
    return null;
  }

  if (member === '$message') {
    const msgDot = tokens[i + 3];
    if (msgDot?.value === '.' || msgDot?.value === '?.') {
      return rewriteMessageCall(tokens, i + 4, source, scope, env);
    }
    markUnsupported(env, 'unsupported $message access');
    return null;
  }

  if (member === '$confirm') {
    return rewriteConfirmCall(tokens, i + 2, source, scope, env);
  }

  if (member === 'formData') {
    markDefaultFormDataUsed(env);
    return { endIndex: i + 2, text: getFormDataVarForEnv(env) };
  }

  if (member === 'forms') {
    markFormsUsed(env);
    return { endIndex: i + 2, text: 'forms' };
  }

  if (member === 'funcs') {
    const funcDot = tokens[i + 3];
    const methodTok = tokens[i + 4];
    if (
      (funcDot?.value === '.' || funcDot?.value === '?.') &&
      methodTok?.kind === 'ident' &&
      env.siblingMethods.has(methodTok.value)
    ) {
      return {
        endIndex: i + 4,
        text: env.tier2Computed
          ? `ctx.funcs.${methodTok.value}`
          : methodTok.value,
      };
    }
    markUnsupported(env, 'funcs reference cannot be resolved statically');
    return null;
  }

  if (member === 'find') {
    const openIdx = parseCallOpenAfterMethod(tokens, i + 3);
    if (openIdx === null) {
      markUnsupported(env, 'find must be called directly');
      return null;
    }
    return rewriteFindOperation(tokens, i, openIdx, source, scope, env);
  }

  if (DYNAMIC_FIND_APIS.has(member)) {
    return rewriteDynamicFindApi(tokens, i + 2, env);
  }

  if (env.siblingMethods.has(member) && !RESERVED_CONTEXT_MEMBERS.has(member)) {
    return {
      endIndex: i + 2,
      text: env.tier2Computed ? `ctx.funcs.${member}` : member,
    };
  }

  markUnsupported(
    env,
    `unsupported member "${member}" on "${tok.value}" cannot be statically desugared`,
  );
  return null;
}

function rewriteFindOperation(
  tokens: Token[],
  startIdx: number,
  argsOpenIdx: number,
  source: string,
  scope: RewriteScope,
  env: RewriteEnv,
): { endIndex: number; text: string } {
  const parsed = parseFindInvocation(tokens, argsOpenIdx, env);
  if (!parsed) return { endIndex: startIdx, text: 'undefined' };
  const chain = parseChainedMethodCall(tokens, parsed.closeIdx);
  if (!chain) {
    markUnsupported(
      env,
      'find result escapes or is used without a supported method',
    );
    return { endIndex: parsed.closeIdx, text: 'undefined' };
  }
  const ranges = splitCallArgs(tokens, chain.argsOpenIdx, chain.argsCloseIdx);
  const argsTexts = resolveArgsTexts(tokens, ranges, source, scope, env);
  if (!parsed.resolved) {
    return { endIndex: chain.endIndex, text: 'undefined' };
  }
  const text = buildComponentInvocationText(
    parsed.resolved,
    chain.methodName,
    argsTexts,
    env,
  );
  if (text === null) {
    markUnsupported(env, `unsupported component method "${chain.methodName}"`);
    return { endIndex: chain.endIndex, text: 'undefined' };
  }
  return { endIndex: chain.endIndex, text };
}

function rewriteDynamicFindApi(
  tokens: Token[],
  methodIdx: number,
  env: RewriteEnv,
): { endIndex: number; text: string } {
  const openIdx = parseCallOpenAfterMethod(tokens, methodIdx + 1);
  if (openIdx === null) {
    markUnsupported(env, 'dynamic component lookup is not supported in Tier 1');
    return { endIndex: methodIdx, text: 'undefined' };
  }
  const closeIdx = findMatchingParen(tokens, openIdx);
  if (closeIdx === -1) {
    markUnsupported(env, 'dynamic component lookup is not supported in Tier 1');
    return { endIndex: openIdx, text: 'undefined' };
  }
  env.collector.hasDynamicFind = true;
  markUnsupported(env, 'dynamic component lookup is not supported in Tier 1');
  const ranges = splitCallArgs(tokens, openIdx, closeIdx);
  if (ranges.length > 0 && ranges[0][0] === ranges[0][1]) {
    const id = decodeStaticStringToken(tokens[ranges[0][0]]);
    if (id !== null) {
      const resolved = resolveFindTarget(env.sfcCtx, id);
      if (resolved) recordFacadeTarget(env, resolved.node);
    }
  }
  return { endIndex: closeIdx, text: 'undefined' };
}

function rewriteFindAliasCall(
  tokens: Token[],
  i: number,
  source: string,
  scope: RewriteScope,
  env: RewriteEnv,
): null | { endIndex: number; text: string } {
  const aliasTok = tokens[i];
  const resolved = scope.findAliases.get(aliasTok.value);
  if (!resolved) return null;
  let dotIdx = i + 1;
  if (tokens[dotIdx]?.value === '!') dotIdx += 1;
  const dot = tokens[dotIdx];
  if (dot?.value !== '.' && dot?.value !== '?.') {
    markUnsupported(
      env,
      `find alias "${aliasTok.value}" escapes static desugaring`,
    );
    return null;
  }
  const methodTok = tokens[dotIdx + 1];
  if (!methodTok || methodTok.kind !== 'ident') {
    markUnsupported(
      env,
      `find alias "${aliasTok.value}" escapes static desugaring`,
    );
    return null;
  }
  const openIdx = parseCallOpenAfterMethod(tokens, dotIdx + 2);
  if (openIdx === null) {
    markUnsupported(
      env,
      `find alias "${aliasTok.value}" method is not called directly`,
    );
    return null;
  }
  const closeIdx = findMatchingParen(tokens, openIdx);
  if (closeIdx === -1) {
    markUnsupported(env, 'component method call is not closed');
    return { endIndex: openIdx, text: 'undefined' };
  }
  const ranges = splitCallArgs(tokens, openIdx, closeIdx);
  const argsTexts = resolveArgsTexts(tokens, ranges, source, scope, env);
  const text = buildComponentInvocationText(
    resolved,
    methodTok.value,
    argsTexts,
    env,
  );
  if (text === null) {
    markUnsupported(env, `unsupported component method "${methodTok.value}"`);
    return { endIndex: closeIdx, text: 'undefined' };
  }
  return { endIndex: closeIdx, text };
}

function isPropertyKey(tokens: Token[], i: number): boolean {
  const next = tokens[i + 1];
  if (next?.value !== ':') return false;
  const prev = tokens[i - 1];
  return !prev || prev.value === '{' || prev.value === ',';
}

function isDeclarationName(tokens: Token[], i: number): boolean {
  const prev = tokens[i - 1];
  if (!prev) return false;
  if (prev.value === 'function' || prev.value === 'class') return true;
  if (prev.value === 'const' || prev.value === 'let' || prev.value === 'var') {
    return true;
  }
  if (prev.value === '*') {
    const prevPrev = tokens[i - 2];
    return prevPrev?.value === 'function';
  }
  return false;
}

function tryRewriteBareIdentifier(
  tokens: Token[],
  i: number,
  source: string,
  scope: RewriteScope,
  env: RewriteEnv,
): null | { endIndex: number; text: string } {
  const tok = tokens[i];
  if (tok.kind !== 'ident') return null;
  const prev = tokens[i - 1];
  if (prev && (prev.value === '.' || prev.value === '?.')) return null;
  if (isPropertyKey(tokens, i)) return null;
  if (isDeclarationName(tokens, i)) return null;
  const name = tok.value;
  if (scope.ctxAliases.has(name) && name !== 'self') {
    return tryRewriteContextAlias(tokens, i, source, scope, env);
  }
  if (name === 'self' && scope.ctxAliases.has('self')) {
    return tryRewriteContextAlias(tokens, i, source, scope, env);
  }
  if (name === 'vars' || name === '$vars') {
    const dot = tokens[i + 1];
    const member = tokens[i + 2];
    if (
      (dot?.value === '.' || dot?.value === '?.') &&
      member?.kind === 'ident' &&
      env.computedNames.has(member.value)
    ) {
      return { endIndex: i + 2, text: `${member.value}.value` };
    }
    if (dot?.value === '[') {
      const closeBracket = findMatchingParen(tokens, i + 1);
      if (
        closeBracket !== -1 &&
        closeBracket === i + 3 &&
        tokens[i + 2] &&
        decodeStaticStringToken(tokens[i + 2]) !== null
      ) {
        const key = decodeStaticStringToken(tokens[i + 2]) ?? '';
        if (env.computedNames.has(key)) {
          return { endIndex: closeBracket, text: `${key}.value` };
        }
      }
    }
    markVarsUsed(env, true);
    if (env.preserveAliasTokens && name === '$vars') {
      return null;
    }
    return { endIndex: i, text: 'vars' };
  }
  if (name === '$formData' || name === 'formData') {
    markDefaultFormDataUsed(env);
    if (env.preserveAliasTokens && name === '$formData') return null;
    if (name === '$formData') {
      return { endIndex: i, text: getFormDataVarForEnv(env) };
    }
    return null;
  }
  if (name === '$forms' || name === 'forms') {
    markFormsUsed(env);
    if (env.preserveAliasTokens && name === '$forms') return null;
    if (name === '$forms') {
      return { endIndex: i, text: 'forms' };
    }
    return null;
  }
  if (name === '$confirm') {
    const openIdx = parseCallOpenAfterMethod(tokens, i + 1);
    if (openIdx === null) return null;
    return rewriteConfirmCall(tokens, i, source, scope, env);
  }
  if (name === 'getVar') {
    const openIdx = parseCallOpenAfterMethod(tokens, i + 1);
    if (openIdx === null) {
      markUnsupported(env, 'getVar must be called directly');
      return null;
    }
    return rewriteGetVarCall(tokens, openIdx, env);
  }
  if (name === 'setVar') {
    const openIdx = parseCallOpenAfterMethod(tokens, i + 1);
    if (openIdx === null) {
      markUnsupported(env, 'setVar must be called directly');
      return null;
    }
    return rewriteSetVarCall(tokens, openIdx, source, scope, env);
  }
  if (name === 'find') {
    const openIdx = parseCallOpenAfterMethod(tokens, i + 1);
    if (openIdx === null) {
      markUnsupported(env, 'find must be called directly');
      return null;
    }
    return rewriteFindOperation(tokens, i, openIdx, source, scope, env);
  }
  if (DYNAMIC_FIND_APIS.has(name)) {
    return rewriteDynamicFindApi(tokens, i, env);
  }
  if (name === 'funcs') {
    const dot = tokens[i + 1];
    const method = tokens[i + 2];
    if (
      (dot?.value === '.' || dot?.value === '?.') &&
      method?.kind === 'ident' &&
      env.siblingMethods.has(method.value)
    ) {
      return {
        endIndex: i + 2,
        text: env.tier2Computed ? `ctx.funcs.${method.value}` : method.value,
      };
    }
    markUnsupported(env, 'funcs reference cannot be resolved statically');
    return null;
  }
  if (name === 'state') {
    const dot = tokens[i + 1];
    const stateMember = tokens[i + 2];
    if (
      (dot?.value === '.' || dot?.value === '?.') &&
      stateMember?.kind === 'ident'
    ) {
      if (stateMember.value === '$message') {
        const msgDot = tokens[i + 3];
        if (msgDot?.value === '.' || msgDot?.value === '?.') {
          const call = rewriteMessageCall(tokens, i + 4, source, scope, env);
          if (call) return call;
        }
      }
      if (stateMember.value === '$confirm') {
        const call = rewriteConfirmCall(tokens, i + 2, source, scope, env);
        if (call) return call;
      }
    }
    markUnsupported(env, 'bare state access cannot be statically desugared');
    return null;
  }
  if (UNSUPPORTED_BARE_IDENTIFIERS.has(name)) {
    markUnsupported(env, `"${name}" cannot be statically desugared in Tier 1`);
    return null;
  }
  if (name === 'aigen') {
    return tryRewriteContextAlias(tokens, i, source, scope, env);
  }
  return null;
}

function tryRewriteAt(
  tokens: Token[],
  i: number,
  source: string,
  scope: RewriteScope,
  env: RewriteEnv,
): null | { endIndex: number; text: string } {
  const tok = tokens[i];
  if (tok.kind !== 'ident') return null;
  const prev = tokens[i - 1];
  if (prev && (prev.value === '.' || prev.value === '?.')) return null;
  if (isPropertyKey(tokens, i)) return null;
  if (isDeclarationName(tokens, i)) return null;
  if (tok.value === 'if') {
    const guard = tryRewriteIfCondition(tokens, i, source, scope, env);
    if (guard) return guard;
  }
  if (scope.findAliases.has(tok.value) && !scope.ctxAliases.has(tok.value)) {
    const aliasCall = rewriteFindAliasCall(tokens, i, source, scope, env);
    if (aliasCall) return aliasCall;
    if (tokens[i + 1]?.value !== '.') {
      markUnsupported(
        env,
        `find alias "${tok.value}" escapes static desugaring`,
      );
      return null;
    }
  }
  const ctxAlias = scope.ctxAliases.has(tok.value);
  if (ctxAlias) {
    return tryRewriteContextAlias(tokens, i, source, scope, env);
  }
  return tryRewriteBareIdentifier(tokens, i, source, scope, env);
}

function rewriteTokenList(
  tokens: Token[],
  source: string,
  scope: RewriteScope,
  env: RewriteEnv,
): string {
  if (tokens.length === 0) return source;
  let out = '';
  let lastEnd = 0;
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    const removeEnd = scope.removeMap.get(i);
    if (removeEnd !== undefined) {
      out += source.slice(lastEnd, tok.start);
      lastEnd = tokens[removeEnd].end;
      i = removeEnd + 1;
      continue;
    }
    const special = tryRewriteAt(tokens, i, source, scope, env);
    if (special) {
      out += source.slice(lastEnd, tok.start);
      out += special.text;
      lastEnd = tokens[special.endIndex].end;
      i = special.endIndex + 1;
      continue;
    }
    out += source.slice(lastEnd, tok.start);
    out +=
      tok.kind === 'template'
        ? rewriteTemplateToken(tok.value, env, scope)
        : tok.value;
    lastEnd = tok.end;
    i += 1;
  }
  out += source.slice(lastEnd);
  return out;
}

function rewriteScriptCode(code: string, env: RewriteEnv): string {
  const tokens = tokenizeJs(code);
  if (tokens.length === 0) return code;
  const scope = prescanScope(tokens);
  prescanFindAliases(tokens, env, scope);
  return rewriteTokenList(tokens, code, scope, env);
}

function parseFunctionExpression(
  rawCode: string,
): null | ParsedFunctionExpression {
  let src = rawCode.trim();
  while (src.endsWith(';')) {
    src = src.slice(0, -1).trimEnd();
  }
  const tokens = tokenizeJs(src);
  if (tokens.length === 0) return null;
  let firstIdx = 0;
  let isAsync = false;
  if (
    tokens[firstIdx].value === 'async' &&
    tokens[firstIdx + 1]?.value === 'function'
  ) {
    isAsync = true;
    firstIdx += 1;
  }
  const functionTok = tokens[firstIdx];
  if (functionTok?.value !== 'function') {
    return null;
  }
  let cursor = firstIdx + 1;
  if (tokens[cursor]?.value === '*') cursor += 1;
  let name = '';
  if (tokens[cursor]?.kind === 'ident') {
    name = tokens[cursor].value;
    cursor += 1;
  }
  let generics = '';
  if (tokens[cursor]?.value === '<') {
    const start = tokens[cursor].start;
    let depth = 0;
    let endIdx = -1;
    for (let i = cursor; i < tokens.length; i += 1) {
      if (tokens[i].value === '<') depth += 1;
      else if (tokens[i].value === '>') {
        depth -= 1;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }
    if (endIdx === -1) return null;
    generics = src.slice(start, tokens[endIdx].end);
    cursor = endIdx + 1;
  }
  const paramsOpenIdx = cursor;
  if (tokens[paramsOpenIdx]?.value !== '(') {
    return null;
  }
  const paramsCloseIdx = findMatchingParen(tokens, paramsOpenIdx);
  if (paramsCloseIdx === -1) return null;
  const params = src.slice(
    tokens[paramsOpenIdx].start,
    tokens[paramsCloseIdx].end,
  );
  let lastIdx = tokens.length - 1;
  while (lastIdx >= 0 && tokens[lastIdx].value === ';') lastIdx -= 1;
  if (lastIdx < 0 || tokens[lastIdx].value !== '}') return null;
  let depth = 0;
  let bodyOpenIdx = -1;
  for (let i = lastIdx; i >= paramsCloseIdx; i -= 1) {
    const value = tokens[i].value;
    if (value === '}') depth += 1;
    else if (value === '{') {
      depth -= 1;
      if (depth === 0) {
        bodyOpenIdx = i;
        break;
      }
    }
  }
  if (bodyOpenIdx === -1 || bodyOpenIdx <= paramsCloseIdx) return null;
  const bodyStart = tokens[bodyOpenIdx].start;
  const body = src.slice(bodyStart + 1, tokens[lastIdx].start);
  const returnSuffix = src.slice(tokens[paramsCloseIdx].end, bodyStart);
  return {
    async: isAsync,
    body,
    generics,
    name,
    params,
    returnSuffix,
  };
}

function extractSingleReturnExpression(body: string): null | string {
  const tokens = tokenizeJs(body);
  if (tokens.length === 0) return null;
  if (tokens[0].value !== 'return') return null;
  if (tokens.length === 1) return 'undefined';
  let depth = 0;
  let endIdx = tokens.length - 1;
  for (let i = 1; i < tokens.length; i += 1) {
    const value = tokens[i].value;
    if (value === '(' || value === '[' || value === '{') {
      depth += 1;
    } else if (value === ')' || value === ']' || value === '}') {
      depth -= 1;
    } else if (value === ';' && depth === 0) {
      if (i !== tokens.length - 1) return null;
      endIdx = i - 1;
    }
  }
  if (endIdx < 1) return 'undefined';
  const exprStart = tokens[1].start;
  const exprEnd = tokens[endIdx].end;
  return body.slice(exprStart, exprEnd).trim();
}

export function desugarMethodToNative(
  methodName: string,
  rawCode: string,
  sfcCtx: SfcBuildContext,
): { code: string; isAsync: boolean; unsupported: string[] } {
  const parsed = parseFunctionExpression(rawCode);
  if (!parsed) {
    return { code: rawCode, isAsync: false, unsupported: ['invalid function'] };
  }
  const env = createActualEnv(sfcCtx);
  const rewrittenBody = rewriteScriptCode(parsed.body, env);
  const code = `${parsed.async ? 'async ' : ''}function ${methodName}${parsed.generics}${parsed.params}${parsed.returnSuffix}{${rewrittenBody}}`;
  return { code, isAsync: parsed.async, unsupported: env.unsupported };
}

export function buildComputedVarCode(
  key: string,
  fnExpr: string,
  sfcCtx: SfcBuildContext,
): null | {
  code: string;
  unsupported: string[];
  usedFallback: boolean;
} {
  const parsed = parseFunctionExpression(fnExpr);
  if (!parsed) return null;
  const env = createActualEnv(sfcCtx, {
    tier2Computed: sfcCtx.deabstractionTier === 2,
  });
  const rewrittenBody = rewriteScriptCode(parsed.body, env);
  if (env.unsupported.length > 0) {
    if (sfcCtx.deabstractionTier === 2) {
      sfcCtx.addImport('vue', 'computed');
      return {
        code: `const ${key} = computed(() => (${fnExpr}).call(ctx));`,
        unsupported: env.unsupported,
        usedFallback: true,
      };
    }
    return null;
  }
  sfcCtx.addImport('vue', 'computed');
  const single = extractSingleReturnExpression(rewrittenBody);
  if (single !== null) {
    const needsParens = single.trimStart().startsWith('{');
    const exprCode = needsParens ? `(${single})` : single;
    return {
      code: `const ${key} = computed(() => ${exprCode});`,
      unsupported: [],
      usedFallback: false,
    };
  }
  return {
    code: `const ${key} = computed(() => {${rewrittenBody}});`,
    unsupported: [],
    usedFallback: false,
  };
}

export function rewriteFunctionExpressionToScript(
  fnExpr: string,
  sfcCtx: SfcBuildContext,
): { code: string; unsupported: string[] } {
  const env = createActualEnv(sfcCtx);
  return {
    code: rewriteScriptCode(fnExpr, env),
    unsupported: env.unsupported,
  };
}

export function rewriteValidatorFunctionExpression(
  fnExpr: string,
  sfcCtx: SfcBuildContext,
  formDataVar: string,
): { code: string; unsupported: string[] } {
  const env = createActualEnv(sfcCtx, {
    formDataVarOverride: formDataVar,
    inlineValidator: true,
    preserveAliasTokens: true,
  });
  return {
    code: rewriteScriptCode(fnExpr, env),
    unsupported: env.unsupported,
  };
}

export function desugarComponentAction(
  sfcCtx: SfcBuildContext,
  targetId: string,
  methodName: string,
  argExprs: string[],
): null | string {
  const resolved = resolveFindTarget(sfcCtx, targetId);
  if (!resolved) return null;
  const env = createActualEnv(sfcCtx);
  return buildComponentInvocationText(resolved, methodName, argExprs, env);
}

function collectTokensIdentifiers(tokens: Token[], out: Set<string>): void {
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.kind === 'template') {
      collectTemplateIdentifiers(tok.value, out);
      continue;
    }
    if (tok.kind !== 'ident') continue;
    const prev = tokens[i - 1];
    if (prev && (prev.value === '.' || prev.value === '?.')) continue;
    if (isPropertyKey(tokens, i)) continue;
    if (isDeclarationName(tokens, i)) continue;
    out.add(tok.value);
  }
}

function collectTemplateIdentifiers(raw: string, out: Set<string>): void {
  let i = 1;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') return;
    if (ch === '$' && raw[i + 1] === '{') {
      const close = findInterpolationEndRaw(raw, i + 2);
      if (close === -1) return;
      const inner = raw.slice(i + 2, close);
      for (const ident of collectUsedIdentifiersInCode(inner)) {
        out.add(ident);
      }
      i = close + 1;
      continue;
    }
    i += 1;
  }
}

export function collectUsedIdentifiersInCode(code: string): Set<string> {
  const out = new Set<string>();
  collectTokensIdentifiers(tokenizeJs(code), out);
  return out;
}

function recordRawBindingUsage(
  code: string,
  env: RewriteEnv,
  options: { source: 'expression' | 'method' },
): void {
  const identifiers = collectUsedIdentifiersInCode(code);
  for (const ident of identifiers) {
    if (!CONTEXT_BINDING_IDENTIFIERS.has(ident) && ident !== 'aigen') {
      continue;
    }
    if (ident === '$vars' || ident === 'vars') {
      markVarsUsed(env, true);
      continue;
    }
    if (ident === '$forms') {
      markFormsUsed(env);
      if (options.source === 'method') markDollarFormsUsed(env);
      continue;
    }
    if (ident === 'forms') {
      markFormsUsed(env);
      continue;
    }
    if (ident === '$formData' || ident === 'formData') {
      markDefaultFormDataUsed(env);
      continue;
    }
    if (ident === 'aigen') {
      markAigenUsed(env);
      continue;
    }
    if (
      CONTEXT_DESTRUCTURE_CANDIDATES.includes(
        ident as (typeof CONTEXT_DESTRUCTURE_CANDIDATES)[number],
      )
    ) {
      env.collector.usedContextBindings.add(ident);
    }
  }
}

function scanContextMemberUsage(code: string, env: RewriteEnv): void {
  const tokens = tokenizeJs(code);
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.kind !== 'ident') continue;
    if (tok.value !== 'this' && tok.value !== 'aigen') continue;
    const dot = tokens[i + 1];
    const member = tokens[i + 2];
    if (
      !dot ||
      (dot.value !== '.' && dot.value !== '?.') ||
      member?.kind !== 'ident'
    ) {
      continue;
    }
    switch (member.value) {
      case 'formData': {
        markDefaultFormDataUsed(env);
        break;
      }
      case 'forms': {
        markFormsUsed(env);
        break;
      }
      case 'vars': {
        markVarsUsed(env, true);
        break;
      }
    }
  }
}

function collectSchemaCodeSources(schema: unknown): string[] {
  const sources: string[] = [];
  const seen = new Set<unknown>();
  const walk = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    const rec = value as Record<string, unknown>;
    if (rec.type === 'JSExpression' && typeof rec.value === 'string') {
      sources.push(rec.value);
    } else if (rec.type === 'JSFunction' && typeof rec.value === 'string') {
      sources.push(rec.value);
    } else if (
      rec.__isExpression__ === true &&
      typeof rec.content === 'string'
    ) {
      sources.push(rec.content);
    }
    for (const nested of Object.values(rec)) {
      walk(nested);
    }
  };
  walk(schema);
  return sources;
}

function collectWrittenVarKeys(code: string): Set<string> {
  const written = new Set<string>();
  const tokens = tokenizeJs(code);
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.kind === 'template') {
      for (const nested of collectTemplateExpressions(tok.value)) {
        for (const key of collectWrittenVarKeys(nested)) written.add(key);
      }
      continue;
    }
    if (tok.kind !== 'ident') continue;
    if (tok.value === 'vars' || tok.value === '$vars') {
      const dot = tokens[i + 1];
      const keyTok = tokens[i + 2];
      if (
        (dot?.value === '.' || dot?.value === '?.') &&
        keyTok?.kind === 'ident'
      ) {
        const after = tokens[i + 3];
        const before = tokens[i - 1];
        if (
          after &&
          (after.value === '=' ||
            after.value === '+=' ||
            after.value === '-=' ||
            after.value === '*=' ||
            after.value === '/=' ||
            after.value === '%=' ||
            after.value === '++' ||
            after.value === '--')
        ) {
          written.add(keyTok.value);
        } else if (before?.value === '++' || before?.value === '--') {
          written.add(keyTok.value);
        }
      }
      if (dot?.value === '[') {
        const close = findMatchingParen(tokens, i + 1);
        if (close === i + 3 && tokens[i + 2]) {
          const key = decodeStaticStringToken(tokens[i + 2]);
          const after = tokens[close + 1];
          if (
            key !== null &&
            after &&
            (after.value === '=' ||
              after.value === '+=' ||
              after.value === '-=' ||
              after.value === '++' ||
              after.value === '--')
          ) {
            written.add(key);
          }
        }
      }
      continue;
    }
    if (tok.value === 'setVar') {
      const prev = tokens[i - 1];
      if (prev && (prev.value === '.' || prev.value === '?.')) {
        // still allow this.setVar / aigen.setVar
        const prevPrev = tokens[i - 2];
        if (
          !prevPrev ||
          (prevPrev.value !== 'this' &&
            prevPrev.value !== 'aigen' &&
            prevPrev.value !== 'self')
        ) {
          continue;
        }
      }
      if (isDeclarationName(tokens, i)) continue;
      const openIdx = parseCallOpenAfterMethod(tokens, i + 1);
      if (openIdx === null) continue;
      const closeIdx = findMatchingParen(tokens, openIdx);
      if (closeIdx === -1) continue;
      const ranges = splitCallArgs(tokens, openIdx, closeIdx);
      if (ranges.length !== 1 && ranges.length !== 2) continue;
      if (ranges[0][0] !== ranges[0][1]) continue;
      const key = decodeStaticStringToken(tokens[ranges[0][0]]);
      if (key !== null) written.add(key);
    }
  }
  return written;
}

function collectTemplateExpressions(raw: string): string[] {
  const expressions: string[] = [];
  let i = 1;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') return expressions;
    if (ch === '$' && raw[i + 1] === '{') {
      const close = findInterpolationEndRaw(raw, i + 2);
      if (close === -1) return expressions;
      expressions.push(raw.slice(i + 2, close));
      i = close + 1;
      continue;
    }
    i += 1;
  }
  return expressions;
}

function collectVarDependencies(rawVars: Record<string, unknown>): {
  dependencies: Map<string, Set<string>>;
  referencedByInit: Set<string>;
} {
  const keys = new Set(Object.keys(rawVars));
  const dependencies = new Map<string, Set<string>>();
  const referencedByInit = new Set<string>();
  for (const [key, rawDef] of Object.entries(rawVars)) {
    const deps = new Set<string>();
    const accessor = getAccessorValues(rawDef);
    const defaultValue =
      accessor && 'defaultValue' in (rawDef as Record<string, unknown>)
        ? (rawDef as Record<string, unknown>).defaultValue
        : rawDef;
    const sources: string[] = [];
    if (isJSExpressionValue(defaultValue)) {
      sources.push(defaultValue.value);
    }
    if (accessor?.getter) sources.push(accessor.getter);
    if (accessor?.setter) sources.push(accessor.setter);
    for (const source of sources) {
      for (const dep of collectVarMemberKeys(source)) {
        if (dep !== key && keys.has(dep)) {
          deps.add(dep);
          if (
            isJSExpressionValue(defaultValue) &&
            source === defaultValue.value
          ) {
            referencedByInit.add(dep);
          }
        }
      }
    }
    dependencies.set(key, deps);
  }
  return { dependencies, referencedByInit };
}

function collectVarMemberKeys(code: string): Set<string> {
  const keys = new Set<string>();
  const tokens = tokenizeJs(code);
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.kind === 'template') {
      for (const nested of collectTemplateExpressions(tok.value)) {
        for (const key of collectVarMemberKeys(nested)) keys.add(key);
      }
      continue;
    }
    if (
      tok.kind !== 'ident' ||
      (tok.value !== 'vars' && tok.value !== '$vars')
    ) {
      continue;
    }
    const dot = tokens[i + 1];
    const keyTok = tokens[i + 2];
    if (
      (dot?.value === '.' || dot?.value === '?.') &&
      keyTok?.kind === 'ident'
    ) {
      keys.add(keyTok.value);
    }
  }
  return keys;
}

export function collectComputedGetterDependencies(fnExpr: string): Set<string> {
  return collectVarMemberKeys(fnExpr);
}

function findCycleKeys(dependencies: Map<string, Set<string>>): Set<string> {
  const cycleKeys = new Set<string>();
  const state = new Map<string, number>();
  const stack: string[] = [];
  const visit = (key: string): void => {
    const current = state.get(key) ?? 0;
    if (current === 1) {
      const start = stack.indexOf(key);
      if (start !== -1) {
        for (const item of stack.slice(start)) cycleKeys.add(item);
      }
      return;
    }
    if (current === 2) return;
    state.set(key, 1);
    stack.push(key);
    for (const dep of dependencies.get(key) ?? []) {
      visit(dep);
    }
    stack.pop();
    state.set(key, 2);
  };
  for (const key of dependencies.keys()) visit(key);
  return cycleKeys;
}

function pushReason(reasons: string[], reason: string): void {
  if (!reasons.includes(reason)) reasons.push(reason);
}

function createDryCollector(): UsageCollector {
  return {
    facadeNodeIds: new Set(),
    hasDynamicFind: false,
    needsDefaultFormData: false,
    needsFormsMap: false,
    requiredRefNodeIds: new Set(),
    usedContextBindings: new Set(),
    usedFormScopeNames: new Set(),
    usesAigenAlias: false,
    usesDollarFormsAlias: false,
  };
}

function createDryEnv(
  sfcCtx: SfcBuildContext,
  collector: UsageCollector,
  computedNames: Set<string>,
  siblingMethods: Set<string>,
  unsupported: string[],
): RewriteEnv {
  return {
    collector,
    computedNames,
    dryRun: true,
    inlineValidator: false,
    preserveAliasTokens: false,
    sfcCtx,
    siblingMethods,
    tier2Computed: false,
    unsupported,
  };
}

function parseActionArgsSafe(raw: unknown): {
  args: unknown[];
  valid: boolean;
} {
  if (raw === undefined || raw === null || raw === '') {
    return { args: [], valid: true };
  }
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return {
        args: Array.isArray(parsed) ? parsed : [parsed],
        valid: true,
      };
    } catch {
      return { args: [], valid: false };
    }
  }
  return {
    args: Array.isArray(raw) ? raw : [raw],
    valid: true,
  };
}

function recordActionExpressions(args: unknown[], env: RewriteEnv): void {
  const sources = collectSchemaCodeSources(args);
  for (const source of sources) {
    recordRawBindingUsage(source, env, { source: 'expression' });
    scanContextMemberUsage(source, env);
  }
}

export function analyzeDeabstraction(
  sfcCtx: SfcBuildContext,
  options: AnalyzeDeabstractionOptions = {},
): DeabstractionAnalysis {
  const schemeMethods = sfcCtx.ir.schema.methods ?? {};
  const rawMethodNames = new Set<string>();
  for (const [name, def] of Object.entries(schemeMethods)) {
    if (
      def &&
      def.type === 'JSFunction' &&
      typeof def.value === 'string' &&
      isValidJsIdentifier(name)
    ) {
      rawMethodNames.add(name);
    }
  }
  const methodNames = options.methodNames ?? rawMethodNames;
  const siblingMethods = new Set<string>(methodNames);
  const reasons: string[] = [];
  const collector = createDryCollector();
  const unsupported: string[] = [];

  // Check reserved method names that cannot be emitted as top-level functions.
  const formBindingNames = new Set<string>();
  for (const scope of sfcCtx.ir.formScopes.values()) {
    formBindingNames.add(scope.dataVarName);
    if (scope.formRefName) formBindingNames.add(scope.formRefName);
  }
  for (const name of methodNames) {
    if (TOP_LEVEL_METHOD_COLLISIONS.has(name) || formBindingNames.has(name)) {
      pushReason(
        reasons,
        `method name "${name}" collides with generated top-level binding`,
      );
    }
  }

  const writtenVars = new Set<string>();
  const rawVars = sfcCtx.ir.schema.vars ?? {};

  // Scan method sources and accessors with the dry-run rewriter.
  const methodEntries: string[] = [];
  for (const [name, def] of Object.entries(schemeMethods)) {
    if (
      methodNames.has(name) &&
      def &&
      def.type === 'JSFunction' &&
      typeof def.value === 'string'
    ) {
      methodEntries.push(def.value);
    }
  }
  for (const entry of methodEntries) {
    const env = createDryEnv(
      sfcCtx,
      collector,
      new Set(),
      siblingMethods,
      unsupported,
    );
    rewriteScriptCode(entry, env);
    for (const key of collectWrittenVarKeys(entry)) {
      writtenVars.add(key);
    }
    recordRawBindingUsage(entry, env, { source: 'method' });
    scanContextMemberUsage(entry, env);
    for (const reason of env.unsupported) pushReason(reasons, reason);
  }

  let hasSetter = false;
  for (const rawDef of Object.values(rawVars)) {
    const accessor = getAccessorValues(rawDef);
    if (!accessor) continue;
    if (accessor.setter !== undefined) {
      hasSetter = true;
      const env = createDryEnv(
        sfcCtx,
        collector,
        new Set(),
        siblingMethods,
        unsupported,
      );
      rewriteScriptCode(accessor.setter, env);
      for (const key of collectWrittenVarKeys(accessor.setter)) {
        writtenVars.add(key);
      }
      recordRawBindingUsage(accessor.setter, env, { source: 'method' });
      scanContextMemberUsage(accessor.setter, env);
      for (const reason of env.unsupported) pushReason(reasons, reason);
    }
    if (accessor.getter !== undefined) {
      const env = createDryEnv(
        sfcCtx,
        collector,
        new Set(),
        siblingMethods,
        unsupported,
      );
      rewriteScriptCode(accessor.getter, env);
      for (const key of collectWrittenVarKeys(accessor.getter)) {
        writtenVars.add(key);
      }
      recordRawBindingUsage(accessor.getter, env, { source: 'method' });
      scanContextMemberUsage(accessor.getter, env);
      for (const reason of env.unsupported) pushReason(reasons, reason);
    }
  }
  if (hasSetter) {
    pushReason(reasons, 'accessor.setter requires usePageContext proxy');
  }
  if (sfcCtx.ir.dynamicAttrNodeIds.size > 0) {
    pushReason(reasons, 'setAttr requires usePageContext component facade');
  }

  // Scan schema expressions and inline validator functions.
  const schemaSources = collectSchemaCodeSources(sfcCtx.ir.schema);
  for (const source of schemaSources) {
    const env = createDryEnv(
      sfcCtx,
      collector,
      new Set(),
      siblingMethods,
      unsupported,
    );
    recordRawBindingUsage(source, env, { source: 'expression' });
    scanContextMemberUsage(source, env);
    for (const key of collectWrittenVarKeys(source)) writtenVars.add(key);
  }

  // Scan node.on actions.
  const actionEnv = createDryEnv(
    sfcCtx,
    collector,
    new Set(),
    siblingMethods,
    unsupported,
  );
  for (const rule of sfcCtx.ir.reactiveRules) {
    if (!rule || rule.enabled === false) continue;
    const byId = sfcCtx.ir.nodeById.get(rule.targetField);
    let scopeName = byId?.scopeName;
    if (!scopeName) {
      const byField = sfcCtx.ir.nodesByField.get(rule.targetField);
      if (byField && byField.length > 0) {
        const scopes = new Set(byField.map((meta) => meta.scopeName));
        if (scopes.size === 1) scopeName = byField[0].scopeName;
      }
    }
    if (!scopeName) scopeName = rule.scopeName ?? 'default';
    if (scopeName === 'root') scopeName = 'default';
    if (scopeName === 'default') collector.needsDefaultFormData = true;
  }
  for (const meta of sfcCtx.ir.nodeById.values()) {
    const nodeOn = meta.node?.on;
    if (!nodeOn || typeof nodeOn !== 'object') continue;
    for (const actions of Object.values(nodeOn)) {
      if (!Array.isArray(actions)) continue;
      for (const action of actions as ActionsModel[]) {
        if (!action || action.enabled === false) continue;
        const parsedArgs = parseActionArgsSafe(action.args);
        if (!parsedArgs.valid) continue;
        if (action.condition && meta.scopeName === 'default') {
          collector.needsDefaultFormData = true;
        }
        if (parsedArgs.args.length > 0) {
          recordActionExpressions(parsedArgs.args, actionEnv);
        }
        if (action.type === 'api') {
          pushReason(reasons, 'api action uses ctx.request');
          continue;
        }
        if (action.type === 'event') {
          pushReason(reasons, 'event action uses emitEvent');
          continue;
        }
        if (action.type === 'navigate') {
          continue;
        }
        if (action.type === 'public') {
          const name = action.methodName;
          if (
            name !== 'message' &&
            name !== '$message' &&
            name !== '$confirm'
          ) {
            pushReason(reasons, `public action "${name}" requires ctx`);
          }
          if (name === 'setVar' && typeof parsedArgs.args[0] === 'string') {
            writtenVars.add(parsedArgs.args[0]);
          }
          continue;
        }
        if (action.type === 'custom') {
          const name = action.methodName;
          if (!name || !isValidJsIdentifier(name) || !methodNames.has(name)) {
            pushReason(
              reasons,
              `custom action method "${name ?? ''}" cannot be resolved`,
            );
          }
          continue;
        }
        if (action.type === 'component') {
          const targetId = action.componentId || action.target;
          const methodName = action.methodName;
          if (!targetId || !methodName) continue;
          const resolved = resolveFindTarget(sfcCtx, targetId);
          if (resolved) {
            recordFacadeTarget(actionEnv, resolved.node);
          }
          if (
            methodName === 'setAttr' ||
            methodName === 'getAttr' ||
            methodName === 'setValue' ||
            methodName === 'getValue'
          ) {
            pushReason(
              reasons,
              `component action "${methodName}" requires component facade`,
            );
            continue;
          }
          if (!resolved) {
            pushReason(
              reasons,
              `component action target "${targetId}" cannot be resolved statically`,
            );
            continue;
          }
          if (!recordComponentUse(resolved, methodName, actionEnv)) {
            pushReason(
              reasons,
              `component action "${resolved.node.type}.${methodName}" is not statically desugarable`,
            );
          }
        }
      }
    }
  }

  for (const reason of actionEnv.unsupported) pushReason(reasons, reason);

  // Finalize pure computed getter candidates with the final raw vars and
  // written-variable set.
  const { dependencies, referencedByInit } = collectVarDependencies(rawVars);
  const cycleKeys = findCycleKeys(dependencies);
  sfcCtx.computedVarNames.clear();
  for (const [key, rawDef] of Object.entries(rawVars)) {
    if (!isValidJsIdentifier(key)) continue;
    if (RESERVED_TOP_LEVEL_METHODS.has(key)) continue;
    if (rawMethodNames.has(key)) continue;
    if (
      [...sfcCtx.ir.formScopes.values()].some(
        (scope) => scope.dataVarName === key || scope.formRefName === key,
      )
    ) {
      continue;
    }
    const accessor = getAccessorValues(rawDef);
    if (!accessor?.getter || accessor.setter !== undefined) continue;
    if (!accessor.getter.trim()) continue;
    if (cycleKeys.has(key)) continue;
    if (writtenVars.has(key)) continue;
    if (referencedByInit.has(key)) continue;
    if (collectVarMemberKeys(accessor.getter).has(key)) continue;
    sfcCtx.computedVarNames.add(key);
  }

  const tier: 1 | 2 = reasons.length > 0 ? 2 : 1;
  if (tier === 2 && collector.hasDynamicFind) {
    for (const meta of sfcCtx.ir.nodeById.values()) {
      if (meta.id) collector.facadeNodeIds.add(meta.id);
    }
  }

  sfcCtx.deabstractionTier = tier;
  sfcCtx.facadeNodeIds.clear();
  for (const id of collector.facadeNodeIds) sfcCtx.facadeNodeIds.add(id);
  sfcCtx.requiredRefNodeIds.clear();
  for (const id of collector.requiredRefNodeIds) {
    sfcCtx.requiredRefNodeIds.add(id);
  }
  sfcCtx.usedContextBindings.clear();
  for (const name of collector.usedContextBindings) {
    sfcCtx.usedContextBindings.add(name);
  }
  sfcCtx.usedFormScopeNames.clear();
  for (const name of collector.usedFormScopeNames) {
    sfcCtx.usedFormScopeNames.add(name);
  }
  sfcCtx.needsDefaultFormData = collector.needsDefaultFormData;
  sfcCtx.needsFormsMap = collector.needsFormsMap;
  sfcCtx.usesAigenAlias = collector.usesAigenAlias;
  sfcCtx.usesDollarFormsAlias = collector.usesDollarFormsAlias;

  return { reasons, tier };
}

export function appendValueToComputedVars(
  code: string,
  computedNames: Set<string>,
): string {
  if (computedNames.size === 0) return code;
  const rewrite = (source: string): string => {
    const tokens = tokenizeJs(source);
    if (tokens.length === 0) return source;
    let out = '';
    let lastEnd = 0;
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      let replacement: null | string = null;
      if (tok.kind === 'template') {
        replacement = rewriteTemplateWithComputed(tok.value, computedNames);
      } else if (tok.kind === 'ident') {
        const prev = tokens[i - 1];
        const next = tokens[i + 1];
        const isProperty =
          (prev && (prev.value === '.' || prev.value === '?.')) ||
          (next?.value === ':' &&
            (!prev || prev.value === '{' || prev.value === ','));
        if (!isProperty && computedNames.has(tok.value)) {
          const isShorthand =
            next &&
            (next.value === ',' || next.value === '}') &&
            (!prev || prev.value === '{' || prev.value === ',');
          replacement = isShorthand
            ? `${tok.value}: ${tok.value}.value`
            : `${tok.value}.value`;
        }
      }
      if (replacement === null) continue;
      out += source.slice(lastEnd, tok.start);
      out += replacement;
      lastEnd = tok.end;
    }
    out += source.slice(lastEnd);
    return out;
  };
  return rewrite(code);
}

function rewriteTemplateWithComputed(
  raw: string,
  computedNames: Set<string>,
): string {
  let out = '`';
  let i = 1;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '\\') {
      out += raw.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === '`') {
      out += '`';
      return out;
    }
    if (ch === '$' && raw[i + 1] === '{') {
      const close = findInterpolationEndRaw(raw, i + 2);
      if (close === -1) {
        out += raw.slice(i);
        return out;
      }
      const inner = raw.slice(i + 2, close);
      out += `\${${appendValueToComputedVars(inner, computedNames)}}`;
      i = close + 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function getContextDestructureCandidates(
  usedBindings: Set<string>,
): string[] {
  return CONTEXT_DESTRUCTURE_CANDIDATES.filter((name) =>
    usedBindings.has(name),
  );
}
