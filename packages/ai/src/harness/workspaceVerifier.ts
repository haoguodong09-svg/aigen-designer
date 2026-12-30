import type {
  ComponentConfigModel,
  ComponentSchema,
  PageSchema,
} from '@aigen-designer/types';

import { normalizeImportedPageSchema } from '@aigen-designer/utils';

import {
  ANTD_ONLY_COMPONENT_TYPES,
  normalizeUiLibraryName,
} from '../context/componentKnowledge';

const ANTD_ONLY_COMPONENT_TYPE_SET = new Set<string>(ANTD_ONLY_COMPONENT_TYPES);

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
const THIS_FIND_TABLE_SET_DATA_RE =
  /\bthis\.find\(\s*(['"])([^'"]+)\1\s*\)\s*(?:\?\.)?\.setData\s*\(/g;
const TAX_INCLUSIVE_SPLIT_RE = /\s*\/\s*\(\s*1\s*\+[^)]*(?:tax|rate)/i;
const TOTAL_AMOUNT_PLUS_TAX_RE =
  /\b(?:(?:this\.)?vars\.)?(?:totalAmount|amountTotal|sumAmount|amountSum|totalReimburse|reimburseAmount)\s*\+\s*(?:(?:this\.)?vars\.)?(?:totalTax|taxTotal|sumTax|taxSum|taxAmount)\b|\b(?:(?:this\.)?vars\.)?(?:totalTax|taxTotal|sumTax|taxSum|taxAmount)\s*\+\s*(?:(?:this\.)?vars\.)?(?:totalAmount|amountTotal|sumAmount|amountSum|totalReimburse|reimburseAmount)\b/i;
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
const DOUBLE_QUOTED_EMPTY_STRING_VALUES = new Set(['""', "''"]);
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

const MAX_TERNARY_SCAN_LENGTH = 2000;
const MAX_TERNARY_SCAN_DEPTH = 32;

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

function computeJsTernaryDepthInRange(
  text: string,
  masked: string,
  rawStart: number,
  rawEnd: number,
  recursionDepth: number,
): number {
  if (recursionDepth > MAX_TERNARY_SCAN_DEPTH) return 0;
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
          computeJsTernaryDepthInRange(
            text,
            masked,
            start,
            questionIdx,
            nextDepth,
          ),
          computeJsTernaryDepthInRange(
            text,
            masked,
            questionIdx + 1,
            colonIdx,
            nextDepth,
          ),
          computeJsTernaryDepthInRange(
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
          const innerDepth = computeJsTernaryDepthInRange(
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

/**
 * 轻量扫描 JSExpression 的嵌套三元深度（跳过字符串/注释/模板/正则，且忽略 `?.`/`??`）
 */
function computeJsTernaryDepth(expr: string): number {
  if (expr.length > MAX_TERNARY_SCAN_LENGTH) return 0;
  const masked = maskJsLiteralsAndComments(expr);
  return computeJsTernaryDepthInRange(expr, masked, 0, expr.length, 0);
}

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

function extractFirstParamName(rawCode: string): string | undefined {
  const code = rawCode.trim();
  const prefix = String.raw`(?:(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*|[A-Za-z_$][\w$]*\s*:\s*)?(?:async\s+)?`;
  const fnMatch = code.match(
    new RegExp(
      String.raw`^${prefix}function\s*(?:[A-Za-z_$][\w$]*\s*)?\(\s*([A-Za-z_$][\w$]*)`,
    ),
  );
  if (fnMatch?.[1]) return fnMatch[1];
  const arrowMatch = code.match(
    new RegExp(
      String.raw`^${prefix}(?:\(\s*([A-Za-z_$][\w$]*)(?:\s*[,=][^)]*)?\)|([A-Za-z_$][\w$]*))\s*=>`,
    ),
  );
  return arrowMatch?.[1] ?? arrowMatch?.[2];
}

export interface VerificationIssue {
  message: string;
  recommendedSkill?: string;
}

function formatVerificationIssue(issue: VerificationIssue): string {
  if (!issue.recommendedSkill) return issue.message;
  return `${issue.message}（建议先调用 load_skill('${issue.recommendedSkill}') 查阅规范）`;
}

export interface VerifyWorkspaceOptions {
  /** 当前画布 UI 框架（如 `antd` / `ant-design-vue` / `element-plus`） */
  uiLibrary?: string;
}

/**
 * 写后自检钩子（Workspace Verifier）：
 * 返回带可选 `recommendedSkill` 的结构化告警列表，用于从 Harness 侧闭环解决漏触发问题。
 */
export function verifyWorkspaceSchemaIssues(
  schema: PageSchema,
  getComponentConfig: (type: string) => ComponentConfigModel | undefined,
  options?: VerifyWorkspaceOptions,
): VerificationIssue[] {
  const normalizedUiLibrary = normalizeUiLibraryName(options?.uiLibrary);
  const issues: VerificationIssue[] = [];
  const pushIssue = (message: string, recommendedSkill?: string) => {
    issues.push(recommendedSkill ? { message, recommendedSkill } : { message });
  };

  if ('script' in (schema as unknown as Record<string, unknown>)) {
    pushIssue('检测到已废弃的 script 字段，请迁入 methods');
  }

  try {
    normalizeImportedPageSchema(schema);
  } catch (error) {
    pushIssue(
      `Schema 规范化校验失败: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const methodsMap = schema.methods ?? {};
  const methodNames = new Set(Object.keys(methodsMap));
  const declaredVarNames = new Set(Object.keys(schema.vars ?? {}));

  for (const [varName, rawDef] of Object.entries(
    (schema.vars ?? {}) as Record<string, unknown>,
  )) {
    let staticValue: unknown = rawDef;
    if (rawDef && typeof rawDef === 'object' && !Array.isArray(rawDef)) {
      const rec = rawDef as Record<string, unknown>;
      if ('defaultValue' in rec) staticValue = rec.defaultValue;
    }
    if (
      typeof staticValue === 'string' &&
      DOUBLE_QUOTED_EMPTY_STRING_VALUES.has(staticValue)
    ) {
      pushIssue(
        `变量 vars.${varName} 的静态字符串初值为双重引号脏值 ${JSON.stringify(staticValue)}（会被当作包含引号的普通字符串），空字符串初值请直接写 ""，严禁写成双重引号包裹形式`,
        'page-methods-vars',
      );
    }
  }

  for (const [name, def] of Object.entries(methodsMap)) {
    if (!def || def.type !== 'JSFunction' || typeof def.value !== 'string') {
      continue;
    }
    const hits = new Set<string>();
    for (const match of def.value.matchAll(HALLUCINATED_THIS_API_RE)) {
      hits.add(`this.$${match[1]}`);
    }
    if (hits.size > 0) {
      const suggestions: string[] = [];
      if (hits.has('this.$form') || hits.has('this.$refs')) {
        suggestions.push('操作表单/组件实例请改用 this.find(id)');
      }
      if (hits.has('this.$message')) {
        suggestions.push(
          '全局轻提示请改用 this.state.$message?.success/info/warning/error(...)',
        );
      }
      if (hits.has('this.$notification')) {
        suggestions.push(
          '无 this.$notification，请改用 this.state.$message?.info(...) 或确认弹窗 this.$confirm(...) / this.state.$confirm(...)',
        );
      }
      pushIssue(
        `方法 ${name} 调用了运行时与出码上下文均不存在的 API（${[...hits].join(', ')}）；${suggestions.join('；')}（与 usePageContextTemplate.ts 契约一致）`,
        'page-methods-vars',
      );
    }
    const wrongStateVars = new Set<string>();
    for (const match of def.value.matchAll(THIS_STATE_VAR_RE)) {
      if (match[1] === '$message' || match[1] === '$confirm') continue;
      if (declaredVarNames.has(match[1])) {
        wrongStateVars.add(match[1]);
      }
    }
    if (wrongStateVars.size > 0) {
      pushIssue(
        `方法 ${name} 通过 this.state 访问了页面变量（${[...wrongStateVars].join(', ')}）；this.state 仅承载全局非响应式服务（如 this.state.$message、this.state.$confirm），页面变量请改用 this.setVar/this.getVar 或 this.vars.xxx`,
        'page-methods-vars',
      );
    }
  }

  const seenIds = new Set<string>();
  const tableIds = new Set<string>();
  const tablesWithSorter: Array<{ id: string; sortVars: string[] }> = [];
  const nameToIds = new Map<string, string[]>();
  const fields = new Set<string>();
  const formFieldOwners = new Map<
    string,
    Array<{ effectiveName: string; formId: string; formName?: string }>
  >();
  const modalNodes: ComponentSchema[] = [];
  const paginationChangeMethods = new Set<string>();
  const inputChangeBoundMethods = new Set<string>();
  let hasAigenReadyHook = false;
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
      pushIssue(
        `节点 ${nodeLabel} 使用了无效的 events 字段，运行时只监听 node.on，请改为 on: { [eventName]: [{ type: "custom", methodName: "..." }] }`,
      );
    }

    if (node.on && typeof node.on === 'object') {
      if (Array.isArray(node.on.aigenReady) && node.on.aigenReady.length > 0) {
        hasAigenReadyHook = true;
      }
      for (const [eventName, actions] of Object.entries(node.on)) {
        if (!Array.isArray(actions)) {
          pushIssue(
            `节点 ${nodeLabel} 的 on.${eventName} 必须是动作数组 ActionsModel[]`,
          );
          continue;
        }
        for (const action of actions) {
          if (!action || typeof action !== 'object') {
            pushIssue(`节点 ${nodeLabel} 的 on.${eventName} 存在非对象动作项`);
            continue;
          }
          if (!VALID_ACTION_TYPES.has(String(action.type ?? ''))) {
            pushIssue(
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
              pushIssue(
                `节点 ${nodeLabel} 的 on.${eventName} 缺少 custom 动作的 methodName`,
              );
            } else if (!methodNames.has(action.methodName)) {
              pushIssue(
                `节点 ${nodeLabel} 的 on.${eventName} 引用了不存在的方法: ${action.methodName}`,
              );
            } else if (
              eventName === 'change' ||
              eventName === 'input' ||
              eventName === 'blur'
            ) {
              inputChangeBoundMethods.add(action.methodName);
            }
          }
          // 语义契约 7：动作 args 静态字符串双重引号检测 + 表格插槽裸行变量字符串检测
          if (action.args !== undefined && action.args !== null) {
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
              if (typeof argVal !== 'string') continue;
              const token = argVal.trim();
              if (
                token.length >= 2 &&
                ((token.startsWith('"') && token.endsWith('"')) ||
                  (token.startsWith("'") && token.endsWith("'")))
              ) {
                let unwrapped: string | undefined;
                if (token.startsWith('"')) {
                  try {
                    const parsed = JSON.parse(token) as unknown;
                    if (typeof parsed === 'string') unwrapped = parsed;
                  } catch {
                    // ignore
                  }
                } else {
                  unwrapped = token.slice(1, -1);
                }
                if (unwrapped !== undefined) {
                  pushIssue(
                    `节点 ${nodeLabel} 的 on.${eventName} 参数 args[${argIdx}] 被多余引号包裹（${JSON.stringify(argVal)}），静态字符串请直接写为 "${unwrapped}"，不要双重转义引号`,
                    'page-methods-vars',
                  );
                  continue;
                }
              }
              if (insideTableSlot && BARE_TABLE_ROW_ARG_RE.test(token)) {
                pushIssue(
                  `表格插槽节点 ${nodeLabel} 的 on.${eventName} 参数 args[${argIdx}] 为裸字符串 "${token}"（不会按行数据求值），请改为 { "type": "JSExpression", "value": "${token}" }`,
                  'table-pagination',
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
      pushIssue('存在缺少 type 的组件节点');
      return;
    }
    if (
      normalizedUiLibrary === 'element-plus' &&
      ANTD_ONLY_COMPONENT_TYPE_SET.has(node.type) &&
      !getComponentConfig(node.type)
    ) {
      pushIssue(
        `组件 ${node.type}#${node.id ?? '?'} 在当前 Element Plus 画布中未注册，请改用已注册的 Element Plus 组件或内置节点（如 table 内置分页、hr、a、flex-box/row/col、tree-table/cascader、text/card/statistic、tabs/collapse）`,
      );
    }
    if (node.type === 'form-item' || node.type === 'formItem') {
      pushIssue(
        `检测到内部封装组件 ${node.type}#${node.id ?? '?'}：它不会渲染 children，请改为将输入控件直接放入 form.children`,
        'form-validation',
      );
    }
    if (
      node.type === 'date' &&
      (node.props?.type === 'datetime' || node.props?.type === 'datetimerange')
    ) {
      pushIssue(
        `节点 ${node.type}#${node.id ?? '?'} 使用了 props.type="${String(node.props.type)}"，请优先改为 props.type="date"（或 "daterange"）并配合 props.showTime=true`,
        'form-validation',
      );
    }
    if (node.id) {
      if (seenIds.has(node.id)) {
        pushIssue(`存在重复节点 ID: ${node.id}`);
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
          pushIssue(
            `节点 ${node.type}#${node.id ?? '?'} 的 ${fieldPath} 使用了无效的 Vue 插值语法 "{{ ... }}"，设计器不会求值，请改为 { type: "JSExpression", value: "..." }（页面变量用 vars.xxx）`,
            'reactive-linkage',
          );
        }
        return;
      }
      if (isJSExpressionObj(value)) {
        if (declaredVarNames.size > 0) {
          for (const m of value.value.matchAll(JS_EXPR_VARS_REF_RE)) {
            const varName = m[1];
            if (!declaredVarNames.has(varName)) {
              pushIssue(
                `节点 ${node.type}#${node.id ?? '?'} 的 ${fieldPath} 引用了未声明的页面变量 vars.${varName}`,
                'reactive-linkage',
              );
            }
          }
        }
        if (fieldPath.startsWith('props.')) {
          try {
            const ternaryDepth = computeJsTernaryDepth(value.value);
            if (ternaryDepth >= 2) {
              pushIssue(
                `节点 ${node.type}#${node.id ?? '?'} 的 ${fieldPath} 的 JSExpression 使用了嵌套三元（depth=${ternaryDepth}：${value.value.slice(0, 80)}），请改用常量映射表或纯函数推导`,
                'page-methods-vars',
              );
            }
          } catch {
            // 扫描器异常时静默跳过该软校验，避免中断整轮 agentHarness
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
        pushIssue(
          `节点 heading#${node.id ?? '?'} 仍保留默认占位文案 "标题文本"，请将业务标题写入 props.text`,
          'modal-detail-ui',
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
        pushIssue(
          `节点 p#${node.id ?? '?'} 仍保留默认占位文案 "这是一段文本内容"，请将实际内容写入 props.text`,
          'modal-detail-ui',
        );
      }
    }
    if (
      node.type === 'tag' &&
      insideTableSlot &&
      typeof node.label === 'string' &&
      DEFAULT_PLACEHOLDER_TAG_LABELS.has(node.label.trim())
    ) {
      pushIssue(
        `表格插槽内 tag#${node.id ?? '?'} 的 label 仍为静态占位 "${node.label}"，请改为 JSExpression 绑定 row 字段值`,
        'modal-detail-ui',
      );
    }

    // 语义契约 1.2：表格插槽内可编辑输入控件必须通过 JSExpression 绑定 props.value/modelValue 到 row 字段，且非只读/非禁用控件必须绑定 on.change/on.input/on.blur 回写
    if (
      insideTableSlot &&
      (node.type === 'number' ||
        node.type === 'input' ||
        node.type === 'select' ||
        node.type === 'date' ||
        node.type === 'switch')
    ) {
      const hasControlledValue =
        isJSExpressionObj(node.props?.value) ||
        isJSExpressionObj(node.props?.modelValue);
      if (!hasControlledValue) {
        pushIssue(
          `表格插槽内可编辑控件 ${node.type}#${node.id ?? '?'} 未通过 JSExpression 绑定 props.value 到当前行字段（如 { type: "JSExpression", value: "row.qty" }），会导致编辑回显为 0 或跨行串值`,
          'table-pagination',
        );
      } else if (!node.props?.readonly && !node.props?.disabled) {
        const hasWritebackEvent =
          (Array.isArray(node.on?.change) && node.on.change.length > 0) ||
          (Array.isArray(node.on?.input) && node.on.input.length > 0) ||
          (Array.isArray(node.on?.blur) && node.on.blur.length > 0);
        if (!hasWritebackEvent) {
          pushIssue(
            `表格插槽内可编辑控件 ${node.type}#${node.id ?? '?'} 已绑定受控值但缺少 on.change 回写事件（如传入 row.id、字段名、$event 更新列表变量），会导致输入后立即回弹无法提交`,
            'table-pagination',
          );
        }
      }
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
        pushIssue(
          hasChildren
            ? `提示条 alert#${node.id ?? '?'} 的 props.message 为空且把内容放在了 children 中，请将提示文案写入 props.message`
            : `提示条 alert#${node.id ?? '?'} 缺少 props.message 与 props.description 文案`,
          'modal-detail-ui',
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
          pushIssue(
            `描述列表 descriptions#${node.id ?? '?'} 的 items[${idx}].span (${itemSpan}) 超过 column (${colCount})`,
            'modal-detail-ui',
          );
          lineSpan = 0;
          continue;
        }
        lineSpan += itemSpan;
        if (lineSpan > colCount) {
          pushIssue(
            `描述列表 descriptions#${node.id ?? '?'} 第 items[${idx}] 项导致行 span 之和 (${lineSpan}) 超过 column (${colCount})`,
            'modal-detail-ui',
          );
          lineSpan = itemSpan;
        } else if (lineSpan === colCount) {
          lineSpan = 0;
        }
      }
      if (lineSpan !== 0) {
        pushIssue(
          `描述列表 descriptions#${node.id ?? '?'} 末行 span 之和 (${lineSpan}) 未对齐 column (${colCount})`,
          'modal-detail-ui',
        );
      }
    }

    if ((node.type === 'table' || node.type === 'tree-table') && node.id) {
      tableIds.add(node.id);
    }

    // 语义契约 3：table 分页闭环与受控行选择闭环
    if (node.type === 'table') {
      if (node.props?.pagination !== false) {
        const pagCfg = node.props?.paginationConfig;
        const hasTotal =
          pagCfg && typeof pagCfg === 'object' && pagCfg.total !== undefined;
        const hasChangeEvent =
          Array.isArray(node.on?.change) && node.on.change.length > 0;
        if (hasTotal && !hasChangeEvent) {
          pushIssue(
            `表格 table#${node.id ?? '?'} 配置了 paginationConfig.total，但缺少 on.change 事件处理（会导致翻页高亮变化但数据未切片）`,
            'table-pagination',
          );
        }
      }
      const rowSelCfg =
        node.props?.rowSelectionConfig &&
        typeof node.props.rowSelectionConfig === 'object'
          ? (node.props.rowSelectionConfig as Record<string, unknown>)
          : undefined;
      const usesRowSelection =
        node.props?.rowSelectionEnabled === true ||
        isJSExpressionObj(rowSelCfg?.selectedRowKeys);
      const hasSelectionChange =
        Array.isArray(node.on?.selectionChange) &&
        node.on.selectionChange.length > 0;
      if (usesRowSelection && !hasSelectionChange) {
        pushIssue(
          `表格 table#${node.id ?? '?'} 启用了行选择（rowSelectionEnabled / selectedRowKeys），但缺少 on.selectionChange 回写 vars.selectedRowKeys（受控模式勾选框会立即弹回）`,
          'table-pagination',
        );
      }
    }

    // 语义契约 3.2：table / tree-table 自定义列插槽必须在 node.slots[slotName] 非空（严禁误放 node.children）
    if (
      (node.type === 'table' || node.type === 'tree-table') &&
      Array.isArray(node.props?.columns)
    ) {
      const childIds = new Set<string>();
      const collectChildIds = (list: unknown) => {
        if (!Array.isArray(list)) return;
        for (const ch of list) {
          if (!ch || typeof ch !== 'object') continue;
          const child = ch as ComponentSchema;
          if (typeof child.id === 'string' && child.id) {
            childIds.add(child.id);
          }
          collectChildIds(child.children);
        }
      };
      collectChildIds(node.children);
      const slotsObj =
        node.slots && typeof node.slots === 'object' ? node.slots : undefined;
      let hasFixedCol = false;
      let hasSorterCol = false;
      const sortVars: string[] = [];
      for (const rawCol of node.props.columns as unknown[]) {
        if (!rawCol || typeof rawCol !== 'object') continue;
        const col = rawCol as Record<string, unknown>;
        if (col.fixed === 'left' || col.fixed === 'right') {
          hasFixedCol = true;
          const w = col.width;
          const hasNumericWidth =
            (typeof w === 'number' && Number.isFinite(w) && w > 0) ||
            (typeof w === 'string' && /^\d+(?:px)?$/.test(w.trim()));
          if (!hasNumericWidth) {
            pushIssue(
              `表格 ${node.type}#${node.id ?? '?'} 的固定列 "${String(col.title ?? col.dataIndex ?? col.key ?? '?')}" 未设置明确数值 width（横向滚动时可能与相邻列重叠），请指定 width 像素值`,
              'table-pagination',
            );
          }
        }
        if (col.sorter) {
          hasSorterCol = true;
          if (isJSExpressionObj(col.sortOrder)) {
            for (const m of col.sortOrder.value.matchAll(JS_EXPR_VARS_REF_RE)) {
              if (m[1]) sortVars.push(m[1]);
            }
          }
        }
        if (col.customSlot !== true || typeof col.slotName !== 'string') {
          continue;
        }
        const slotName = col.slotName.trim();
        if (!slotName) continue;
        const slotNodes = slotsObj?.[slotName];
        if (!Array.isArray(slotNodes) || slotNodes.length === 0) {
          const misplacedInChildren = childIds.has(slotName);
          pushIssue(
            misplacedInChildren
              ? `表格 ${node.type}#${node.id ?? '?'} 的自定义列插槽 "${slotName}" 在 node.slots["${slotName}"] 中为空或缺失，检测到同 id 节点被误放到了 node.children 中（table 不会将 children 渲染进单元格，请移至 slots["${slotName}"]）`
              : `表格 ${node.type}#${node.id ?? '?'} 的自定义列插槽 "${slotName}"（customSlot: true）在 node.slots["${slotName}"] 中为空或缺失（会导致该列渲染为空白）`,
            'table-pagination',
          );
        }
      }
      if (hasFixedCol) {
        const scrollObj =
          node.props?.scroll && typeof node.props.scroll === 'object'
            ? (node.props.scroll as Record<string, unknown>)
            : undefined;
        const scrollX = scrollObj?.x;
        if (scrollX === undefined || scrollX === null || scrollX === '') {
          pushIssue(
            `表格 ${node.type}#${node.id ?? '?'} 配置了 fixed 固定列但缺少 props.scroll.x（建议设为 "max-content" 或不小于列宽总和的数值），横向滚动时可能发生列重叠`,
            'table-pagination',
          );
        }
      }
      if (hasSorterCol && node.id) {
        tablesWithSorter.push({ id: node.id, sortVars });
      }
    }

    // 语义契约 3.5：校验规则误放在 props.rules 而非顶层 node.rules
    if (
      node.props &&
      'rules' in node.props &&
      Array.isArray(node.props.rules) &&
      node.props.rules.length > 0
    ) {
      pushIssue(
        `节点 ${node.type}#${node.id ?? '?'} 将校验规则放在了 props.rules 中（运行时仅读取顶层 node.rules），请将 rules 移至节点顶层`,
        'form-validation',
      );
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
        pushIssue(
          `数字框 number#${node.id ?? '?'} 同时配置了 props.min/max 与范围校验 rules，失焦会自动钳制导致校验提示不可达；如需展示越界错误提示请移除 props.min/max`,
          'form-validation',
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

    // 收集表单自有字段用于多表单重名字段检测（跳过嵌套 form/subform）
    if (node.type === 'form' && node.id && Array.isArray(node.children)) {
      const ownerFormId = node.id;
      const rawFormName =
        typeof node.props?.name === 'string' && node.props.name.trim()
          ? node.props.name.trim()
          : undefined;
      const seenInForm = new Set<string>();
      const collectOwnFields = (list: ComponentSchema[]) => {
        for (const ch of list) {
          if (!ch) continue;
          if (ch.type === 'form' || ch.type === 'subform') continue;
          if (typeof ch.field === 'string' && ch.field.trim()) {
            const fname = ch.field.trim();
            if (!seenInForm.has(fname)) {
              seenInForm.add(fname);
              const owners = formFieldOwners.get(fname) ?? [];
              owners.push({
                effectiveName: rawFormName || 'default',
                formId: ownerFormId,
                formName: rawFormName,
              });
              formFieldOwners.set(fname, owners);
            }
          }
          if (Array.isArray(ch.children)) collectOwnFields(ch.children);
          if (ch.slots && typeof ch.slots === 'object') {
            for (const slotList of Object.values(ch.slots)) {
              if (Array.isArray(slotList)) collectOwnFields(slotList);
            }
          }
        }
      };
      collectOwnFields(node.children);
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
        pushIssue(
          `组件 ${node.type}#${node.id ?? '?'} 不在父容器 ${parent.type} 的 childWhitelist 内`,
        );
      }
      const parentWL = childCfg?.editConstraints?.parentWhitelist;
      if (parentWL?.length && !parentWL.includes(parent.type)) {
        pushIssue(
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
      pushIssue(
        `联动规则 ${rule.id} 指向了不存在的目标字段/ID: ${rule.targetField}`,
        'reactive-linkage',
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
        pushIssue(
          `联动规则 ${rule.id} 的 condition 格式非法，必须为 { logic: "AND"|"OR", items: [{ field, operator, value? }] }`,
          'reactive-linkage',
        );
      }
    }
    for (const key of ['effects', 'elseEffects'] as const) {
      const val = rawRule[key];
      if (val === undefined) continue;
      if (Array.isArray(val) || typeof val !== 'object' || val === null) {
        pushIssue(
          `联动规则 ${rule.id} 的 ${key} 必须是普通对象（如 { hidden: false, required: true }），不能是数组`,
          'reactive-linkage',
        );
        continue;
      }
      for (const effKey of Object.keys(val as Record<string, unknown>)) {
        if (!VALID_REACTIVE_EFFECT_KEYS.has(effKey)) {
          pushIssue(
            `联动规则 ${rule.id} 的 ${key} 包含非法键 "${effKey}"（请使用 hidden/disabled/readonly/required/computedValue/options）`,
            'reactive-linkage',
          );
        }
      }
    }
    const effectsObj =
      rawRule.effects &&
      typeof rawRule.effects === 'object' &&
      !Array.isArray(rawRule.effects)
        ? (rawRule.effects as Record<string, unknown>)
        : undefined;
    const elseEffectsObj =
      rawRule.elseEffects &&
      typeof rawRule.elseEffects === 'object' &&
      !Array.isArray(rawRule.elseEffects)
        ? (rawRule.elseEffects as Record<string, unknown>)
        : undefined;
    if (effectsObj) {
      const effectKeys = Object.keys(effectsObj);
      if (effectKeys.length >= 2) {
        const missingElseKeys = effectKeys.filter((k) => {
          if (elseEffectsObj && k in elseEffectsObj) return false;
          const v = effectsObj[k];
          const isAutoReversible =
            (k === 'hidden' && v === false) ||
            (k === 'disabled' && v === false) ||
            (k === 'readonly' && v === false) ||
            (k === 'required' && v === true);
          return !isAutoReversible;
        });
        if (missingElseKeys.length > 0) {
          pushIssue(
            `多效果联动规则 ${rule.id} 的 effects 含非自动回退键（${missingElseKeys.join(', ')}）但未显式声明对应 elseEffects，条件不成立时可能无法按预期恢复，建议补充 elseEffects`,
            'reactive-linkage',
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
        pushIssue(
          `方法 ${name} 的 this.${fnName}("${target}") 传入的是 props.name 而非节点 id，请改为 this.find("${mappedIds[0]}") 或 this.find("${target}", "props.name")`,
          'page-methods-vars',
        );
      } else {
        pushIssue(
          `方法 ${name} 的 this.${fnName}("${target}") 未匹配到任何节点 id`,
          'page-methods-vars',
        );
      }
    }
    for (const match of def.value.matchAll(THIS_FIND_PROPS_NAME_RE)) {
      const fnName = match[1];
      const target = match[3];
      if (nameToIds.has(target)) continue;
      if (seenIds.has(target)) {
        pushIssue(
          `方法 ${name} 的 this.${fnName}("${target}", "props.name") 未匹配到 props.name（它是节点 id），请改为 this.find("${target}")`,
          'page-methods-vars',
        );
      } else {
        pushIssue(
          `方法 ${name} 的 this.${fnName}("${target}", "props.name") 未匹配到任何表单 props.name`,
          'page-methods-vars',
        );
      }
    }
    for (const match of def.value.matchAll(THIS_FIND_INSTANCE_METHOD_RE)) {
      pushIssue(
        `方法 ${name} 在 this.findInstance(...) 上直接调用了 .${match[1]}()；findInstance 返回的是原始 Vue 实例而非 exposed 代理，请改用 this.find(id)`,
        'page-methods-vars',
      );
    }
    for (const match of def.value.matchAll(THIS_FIND_TABLE_SET_DATA_RE)) {
      const targetTableId = match[2];
      if (tableIds.has(targetTableId)) {
        pushIssue(
          `方法 ${name} 对表格组件 table#${targetTableId} 调用了不存在的 .setData() 方法；表格数据由 props.dataSource 绑定的 vars 响应式驱动，请直接更新 this.vars.xxx`,
          'table-pagination',
        );
      }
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
      pushIssue(
        `弹窗 modal#${modalId} 未绑定动态 open/modelValue 且未被任何动作或方法调用（.open()/.toggle()），点击按钮将无法打开`,
        'modal-detail-ui',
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
      pushIssue(
        `弹窗 modal#${modalId} 的标题仍为默认占位 "${rawModalTitle || '空'}"，请改为业务标题或动态 JSExpression（如 vars.formMode === 'edit' ? '编辑' : '新增'）`,
        'modal-detail-ui',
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
          pushIssue(
            `弹窗 modal#${modalId} 的标题 "${rawModalTitle}" 与内部 ${child.type}#${child.id ?? '?'} 标题重复，建议仅保留一处标题`,
            'modal-detail-ui',
          );
          break;
        }
      }
    }

    // 语义契约 9.5：弹窗重复关闭按钮 / 双重页脚检测
    const hasCustomFooterSlot =
      Array.isArray(modal.slots?.footer) && modal.slots.footer.length > 0;
    if (modal.props?.footer !== false && !hasCustomFooterSlot) {
      const okHidden =
        modal.props?.hideConfirm === true || modal.props?.showOk === false;
      const cancelHidden =
        modal.props?.hideCancel === true || modal.props?.showCancel === false;
      const cancelText =
        typeof modal.props?.cancelText === 'string' &&
        modal.props.cancelText.trim()
          ? modal.props.cancelText.trim()
          : '关闭';
      const okText =
        typeof modal.props?.okText === 'string' && modal.props.okText.trim()
          ? modal.props.okText.trim()
          : '';
      if (!okHidden && !cancelHidden && okText && okText === cancelText) {
        pushIssue(
          `弹窗 modal#${modalId} 同时启用默认页脚且 okText 与 cancelText 均为 "${cancelText}"，会并排渲染两个相同按钮，请设置 props.hideConfirm=true 或使用 slots.footer`,
          'modal-detail-ui',
        );
      }
      // 检测正文末尾自建关闭/取消按钮与默认页脚重叠
      const lastChild = Array.isArray(modal.children)
        ? modal.children.at(-1)
        : undefined;
      const containsStandaloneCloseBtn = (node?: ComponentSchema): boolean => {
        if (!node || node.type === 'form') return false;
        if (
          node.type === 'button' &&
          typeof node.label === 'string' &&
          /^(?:关闭|取消|返回)$/.test(node.label.trim())
        ) {
          return true;
        }
        if (
          (node.type === 'div' ||
            node.type === 'space' ||
            node.type === 'row' ||
            node.type === 'col') &&
          Array.isArray(node.children) &&
          !node.children.some((c) => c?.input || c?.type === 'form')
        ) {
          return node.children.some((c) => containsStandaloneCloseBtn(c));
        }
        return false;
      };
      if (
        !(okHidden && cancelHidden) &&
        containsStandaloneCloseBtn(lastChild)
      ) {
        pushIssue(
          `弹窗 modal#${modalId} 在正文末尾放置了关闭/取消按钮且未关闭默认页脚（props.footer !== false），会导致出现双份关闭按钮，请设置 props.footer=false 或移至 slots.footer`,
          'modal-detail-ui',
        );
      }
    }
  }

  // 语义契约 5：独立 pagination 组件 on.change 回调参数签名错配检测（兼容 function 与箭头函数）
  for (const methodName of paginationChangeMethods) {
    const def = methodsMap[methodName];
    if (!def || def.type !== 'JSFunction' || typeof def.value !== 'string') {
      continue;
    }
    const firstParam = extractFirstParamName(def.value);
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
      pushIssue(
        `独立分页 pagination 的 on.change 方法 ${methodName}(${firstParam}) 按对象读取了 .current/.pageSize，但独立分页实际传入 (page, pageSize) 两个数字，请改为 function ${methodName}(page, pageSize) 或先判断 typeof ${firstParam} === 'number'`,
        'table-pagination',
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
          pushIssue(
            `查询方法 ${mName} 直接读取 this.vars.*，但查询表单 form#${qf.id} 字段（${unboundFields.join(', ')}）未绑定到 vars 且方法未调用 getData()，会导致查询不生效`,
            'table-pagination',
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
          pushIssue(
            `重置方法 ${mName} 未调用查询表单 form#${qf.id} 的 resetData()/setData()，会导致重置后输入框仍保留旧值`,
            'table-pagination',
          );
        } else if (
          !resetsForm &&
          unboundFields.some((f) =>
            new RegExp(`\\bthis\\.vars\\.${f}(?:Filter)?\\s*=`).test(def.value),
          )
        ) {
          pushIssue(
            `重置方法 ${mName} 仅清空了 this.vars.*，未调用查询表单 form#${qf.id} 的 resetData()/setData()，会导致重置后输入框仍保留旧值`,
            'table-pagination',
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
      pushIssue(
        `变量 vars.${varName} 包含非标准 spell 字段（运行时不会执行 spell），请改用普通初值 + refreshTable() 方法，或使用 accessor.getter`,
        'page-methods-vars',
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
        pushIssue(
          `变量 vars.${varName} 的 JSExpression "${exprObj.value.slice(0, 60)}" 直接使用了裸标识符（${[...bareHits].join(', ')}），表达式作用域需加 vars. 前缀或改用普通初值 + refreshTable()`,
          'page-methods-vars',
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
      pushIssue(
        `页面变量存在 JSExpression 循环依赖：${stack.slice(stack.indexOf(node)).join(' -> ')} -> ${node}`,
        'page-methods-vars',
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
        pushIssue(
          `方法 ${mName} 仅修改筛选/分页变量，未直接更新 vars.tableData/filteredData 且未调用 refreshTable()/applyFilter()，会导致视图不刷新`,
          'table-pagination',
        );
      }
    }
  }

  // 语义契约 10.5：initPage + 非空 allData + 空 tableData 但缺失 root.on.aigenReady 首屏挂载钩子
  const hasInitPageMethod = Boolean(
    methodsMap.initPage &&
      methodsMap.initPage.type === 'JSFunction' &&
      typeof methodsMap.initPage.value === 'string',
  );
  if (
    hasInitPageMethod &&
    Array.isArray(rawVarsMap.allData) &&
    rawVarsMap.allData.length > 0 &&
    Array.isArray(rawVarsMap.tableData) &&
    rawVarsMap.tableData.length === 0 &&
    !hasAigenReadyHook
  ) {
    pushIssue(
      '检测到 initPage 方法与非空 vars.allData、空初值 vars.tableData，但未绑定 root.on.aigenReady（首屏预览不会自动执行 initPage），请在根节点配置 on.aigenReady: [{ type: "custom", methodName: "initPage" }]',
      'table-pagination',
    );
  }

  // 语义契约 11：多表单真实作用域冲突或未限定跨表单联动检测
  const bareRuleRefs = new Set<string>();
  for (const rule of schema.reactiveRules ?? []) {
    if (
      typeof rule.targetField === 'string' &&
      rule.targetField.trim() &&
      !rule.targetField.includes('.')
    ) {
      bareRuleRefs.add(rule.targetField.trim());
    }
    const items = (
      rule as unknown as {
        condition?: { items?: Array<{ field?: unknown }> };
      }
    )?.condition?.items;
    if (Array.isArray(items)) {
      for (const item of items) {
        if (
          typeof item?.field === 'string' &&
          item.field.trim() &&
          !item.field.includes('.')
        ) {
          bareRuleRefs.add(item.field.trim());
        }
      }
    }
  }
  for (const [fieldName, owners] of formFieldOwners.entries()) {
    if (owners.length >= 2) {
      const uniqueEffectiveNames = new Set(owners.map((o) => o.effectiveName));
      const hasNameCollision = uniqueEffectiveNames.size < owners.length;
      const hasUnscopedRuleRef = bareRuleRefs.has(fieldName);
      if (!hasNameCollision && !hasUnscopedRuleRef) continue;
      const ownerDesc = owners
        .map((o) =>
          o.formName ? `${o.formName}(#${o.formId})` : `#${o.formId}`,
        )
        .join(' / ');
      const reason = hasNameCollision
        ? '存在相同表单作用域名称（缺省均落入 default），请为各表单配置独立 props.name，'
        : '存在未限定表单作用域的联动规则引用，';
      pushIssue(
        `检测到多个表单存在重名字段 "${fieldName}"（${ownerDesc}），${reason}跨表单条件或联动请显式使用 forms.<formName>.${fieldName} 语法以避免歧义`,
        'reactive-linkage',
      );
    }
  }

  // 语义契约 12.5：编辑弹窗同时含 form 与嵌套明细 table 时校验明细变量的回填/保存与引用拷贝闭环
  const collectDescendantFormsAndTableVars = (
    rootNode: ComponentSchema,
  ): { formIds: string[]; tableVars: string[] } => {
    const formIds: string[] = [];
    const tableVars: string[] = [];
    const visit = (n: ComponentSchema) => {
      if (n.type === 'form' && n.id) formIds.push(n.id);
      if (
        (n.type === 'table' || n.type === 'tree-table') &&
        isJSExpressionObj(n.props?.dataSource)
      ) {
        const m = n.props.dataSource.value
          .trim()
          .match(/^vars\.([A-Za-z_$][\w$]*)$/);
        if (m?.[1]) tableVars.push(m[1]);
      }
      if (Array.isArray(n.children)) {
        for (const ch of n.children) if (ch) visit(ch);
      }
      if (n.slots && typeof n.slots === 'object') {
        for (const list of Object.values(n.slots)) {
          if (Array.isArray(list)) {
            for (const ch of list) if (ch) visit(ch);
          }
        }
      }
    };
    visit(rootNode);
    return { formIds, tableVars };
  };
  const editMethods = Object.entries(methodsMap).filter(
    ([mName, def]) =>
      def?.type === 'JSFunction' &&
      typeof def.value === 'string' &&
      /(?:open|show|handle)?Edit/i.test(mName),
  );
  const submitMethods = Object.entries(methodsMap).filter(
    ([mName, def]) =>
      def?.type === 'JSFunction' &&
      typeof def.value === 'string' &&
      /submit|save|confirm|handleOk/i.test(mName),
  );
  for (const modal of modalNodes) {
    const { formIds, tableVars } = collectDescendantFormsAndTableVars(modal);
    if (formIds.length === 0 || tableVars.length === 0) continue;
    for (const itemsVar of new Set(tableVars)) {
      const escapedVar = itemsVar.replaceAll(
        /[.*+?^${}()|[\]\\]/g,
        String.raw`\$&`,
      );
      const writesVarRe = new RegExp(
        `\\bthis\\.vars\\.${escapedVar}\\s*=|\\bthis\\.setVar\\(\\s*['"]${escapedVar}['"]`,
      );
      const readsVarRe = new RegExp(
        `\\b(?:this\\.)?vars\\.${escapedVar}\\b|\\bthis\\.getVar\\(\\s*['"]${escapedVar}['"]`,
      );
      const modalEditMethods = editMethods.filter(
        ([, def]) =>
          (modal.id && def.value.includes(modal.id)) ||
          formIds.some((fid) => def.value.includes(fid)),
      );
      if (
        modalEditMethods.length > 0 &&
        !modalEditMethods.some(([, def]) => writesVarRe.test(def.value))
      ) {
        pushIssue(
          `弹窗 modal#${modal.id ?? '?'} 内含表单与嵌套明细表格（绑定 vars.${itemsVar}），但编辑打开方法未回填 this.vars.${itemsVar}，会导致再次打开编辑弹窗时明细表为空`,
          'modal-detail-ui',
        );
      }
      if (
        submitMethods.length > 0 &&
        !submitMethods.some(([, def]) => readsVarRe.test(def.value))
      ) {
        pushIssue(
          `弹窗 modal#${modal.id ?? '?'} 内含嵌套明细表格（绑定 vars.${itemsVar}），但提交方法未读取 this.vars.${itemsVar}，会导致新增/编辑后的明细行未随主记录保存`,
          'modal-detail-ui',
        );
      }
      // 检测直接共享数组引用且存在清空/原地修改导致重开丢数据
      const directAliasRe = new RegExp(
        `\\bthis\\.vars\\.${escapedVar}\\s*=\\s*(?!\\[)(?!JSON\\.parse)(?!deepClone)(?:[A-Za-z_$][\\w$]*\\.[A-Za-z_$][\\w$]*)\\s*(?:\\|\\|\\s*\\[\\])?\\s*;`,
      );
      const mutatesInPlaceRe = new RegExp(
        `\\bthis\\.vars\\.${escapedVar}\\s*(?:\\.splice\\s*\\(|\\.length\\s*=\\s*0)`,
      );
      if (
        directAliasRe.test(allMethodCode) &&
        mutatesInPlaceRe.test(allMethodCode)
      ) {
        pushIssue(
          `检测到 this.vars.${itemsVar} 直接浅引用了行明细数组并存在原地清空/splice 修改，请使用深拷贝（如 (row.items || []).map(x => ({ ...x }))）避免污染已保存记录`,
          'modal-detail-ui',
        );
      }
    }
  }

  // 语义契约 12.8：含排序列的表格在重置方法中需同步清理排序状态
  if (tablesWithSorter.length > 0) {
    for (const [mName, def] of Object.entries(methodsMap)) {
      if (!def || def.type !== 'JSFunction' || typeof def.value !== 'string') {
        continue;
      }
      if (
        !/^(?:on|handle)?Reset(?:Query|Filter|Search|Form|All|Table)?$/i.test(
          mName,
        )
      ) {
        continue;
      }
      const clearsSort =
        /\.(?:clearSort|resetState)\s*\(/.test(def.value) ||
        /\b(?:sortOrder|sortField|sortKey|sorter)\b/i.test(def.value) ||
        tablesWithSorter.some((t) =>
          t.sortVars.some((sv) => def.value.includes(sv)),
        );
      if (!clearsSort) {
        const tableHint = tablesWithSorter[0]?.id ?? 'table';
        pushIssue(
          `表格 table#${tableHint} 启用了列排序（sorter），但重置方法 ${mName} 未清理表格排序状态，建议调用 this.find("${tableHint}").clearSort()（或 resetState() / 清空受控排序变量）`,
          'table-pagination',
        );
      }
    }
  }

  // 语义契约 12：新增/编辑弹窗含表单但缺少 resetData()/replaceData()
  const hasModalCrudMethod = [...methodNames].some((n) =>
    /openCreate|closeModal|submitForm/i.test(n),
  );
  if (hasModalCrudMethod) {
    const hasFormResetOrReplace = /\.(?:resetData|replaceData)\s*\(/.test(
      allMethodCode,
    );
    const hasFormInModal = (node: ComponentSchema): boolean => {
      if (node.type === 'form') return true;
      if (Array.isArray(node.children) && node.children.some(hasFormInModal)) {
        return true;
      }
      if (node.slots && typeof node.slots === 'object') {
        for (const list of Object.values(node.slots)) {
          if (Array.isArray(list) && list.some(hasFormInModal)) return true;
        }
      }
      return false;
    };
    if (!hasFormResetOrReplace) {
      for (const modal of modalNodes) {
        if (hasFormInModal(modal)) {
          pushIssue(
            `弹窗 modal#${modal.id ?? '?'} 内包含表单且页面存在新增/编辑流程方法（openCreate/closeModal/submitForm），但未调用 form.resetData() 或 form.replaceData()，会导致隐藏/残留字段串脏数据`,
            'modal-detail-ui',
          );
        }
      }
    }
  }

  // 语义契约 13：删除方法直接修改表格/数组数据但未调用 $confirm 二次确认
  for (const [mName, def] of Object.entries(methodsMap)) {
    if (!def || def.type !== 'JSFunction' || typeof def.value !== 'string') {
      continue;
    }
    if (!/^(?:batch)?(?:remove|delete)/i.test(mName)) continue;
    const mutatesTableData =
      /\.splice\s*\(|\.filter\s*\(|\bthis\.vars\.\w*(?:data|list|rows|items|records|table)\w*\s*=|\bthis\.setVar\s*\(/i.test(
        def.value,
      );
    const usesConfirm = /\$confirm\s*\(/.test(def.value);
    if (mutatesTableData && !usesConfirm) {
      pushIssue(
        `删除方法 ${mName} 直接修改了列表/表格数据但未调用 await this.$confirm({ title, content, danger: true }) 进行删除二次确认`,
        'page-methods-vars',
      );
    }
  }

  // 语义契约 14：实时计算方法（recalc*/calc*）未绑定到任何输入控件的 change/input/blur 事件
  for (const [mName, def] of Object.entries(methodsMap)) {
    if (!def || def.type !== 'JSFunction' || typeof def.value !== 'string') {
      continue;
    }
    if (!/^(?:re)?calc(?:Tax|Amount|Total|Price|Summary|Detail)/i.test(mName)) {
      continue;
    }
    const calledByChangeBound =
      inputChangeBoundMethods.has(mName) ||
      [...inputChangeBoundMethods].some((boundName) => {
        const boundDef = methodsMap[boundName];
        return Boolean(
          boundDef &&
            typeof boundDef.value === 'string' &&
            new RegExp(`\\bthis\\.${mName}\\s*\\(`).test(boundDef.value),
        );
      });
    if (!calledByChangeBound) {
      pushIssue(
        `计算方法 ${mName} 未绑定到任何输入控件的 on.change/on.input 事件（仅在提交或初始化调用会导致填写时税额/合计不实时更新），请为相关金额/税率/数量/单价输入控件绑定 on.change`,
        'page-methods-vars',
      );
    }
  }

  // 语义契约 15：含税拆分税额与价税合计重复加税检测（含初始 mock 口径一致性校验）
  const getterCodeBlocks: string[] = [];
  for (const rawDef of Object.values(rawVarsMap)) {
    if (!rawDef || typeof rawDef !== 'object' || Array.isArray(rawDef)) {
      continue;
    }
    const acc = (rawDef as Record<string, unknown>).accessor as
      | Record<string, unknown>
      | undefined;
    const getter = acc?.getter as Record<string, unknown> | undefined;
    if (getter?.type === 'JSFunction' && typeof getter.value === 'string') {
      getterCodeBlocks.push(getter.value);
    }
  }
  const allLogicCode = `${allMethodCode}
${getterCodeBlocks.join('\n')}`;
  if (TAX_INCLUSIVE_SPLIT_RE.test(allLogicCode)) {
    if (TOTAL_AMOUNT_PLUS_TAX_RE.test(allLogicCode)) {
      pushIssue(
        '检测到含税拆分税额公式（amount / (1 + taxRate)）与价税合计累加（totalAmount + totalTax）混用，会导致重复加税；若输入金额已含税，价税合计应等于含税金额之和（不应再加 totalTax）；若输入金额为未税价，请改用 amount * taxRate 计算税额',
        'page-methods-vars',
      );
    }
    for (const [varName, rawVal] of Object.entries(rawVarsMap)) {
      const rows = Array.isArray(rawVal)
        ? rawVal
        : rawVal &&
            typeof rawVal === 'object' &&
            Array.isArray((rawVal as Record<string, unknown>).defaultValue)
          ? ((rawVal as Record<string, unknown>).defaultValue as unknown[])
          : null;
      if (!rows) continue;
      const hasMismatchedTaxMock = rows.some((item) => {
        if (!item || typeof item !== 'object') return false;
        const row = item as Record<string, unknown>;
        const amount = Number(row.amount);
        const rawRate = Number(row.taxRate);
        const taxAmount = Number(row.taxAmount);
        if (
          !Number.isFinite(amount) ||
          amount <= 0 ||
          !Number.isFinite(rawRate) ||
          rawRate <= 0 ||
          !Number.isFinite(taxAmount) ||
          taxAmount <= 0
        ) {
          return false;
        }
        const rate = rawRate > 1 ? rawRate / 100 : rawRate;
        const inclusiveTax =
          Math.round((amount - amount / (1 + rate)) * 100) / 100;
        const exclusiveTax = Math.round(amount * rate * 100) / 100;
        return (
          Math.abs(taxAmount - inclusiveTax) > 0.05 &&
          Math.abs(taxAmount - exclusiveTax) <= 0.05
        );
      });
      if (hasMismatchedTaxMock) {
        pushIssue(
          `初始数据 vars.${varName} 中的 taxAmount 按未税乘法（amount * rate）填写，与页面方法中的含税拆分税额公式（amount / (1 + rate)）口径不一致，请统一口径或由 initPage 归一化`,
          'page-methods-vars',
        );
      }
    }
  }

  return issues.slice(0, 12);
}

/**
 * 写后自检钩子（Workspace Verifier）：
 * 自动检查 Schema 结构合法性、重复 ID、约束白名单、废弃 script 字段、
 * 事件绑定协议（node.on vs node.events）、方法体幻觉 API（this.$form 等）、
 * 悬挂联动规则及业务可运行语义契约，并在命中领域契约时附带 recommendedSkill 提示。
 */
export function verifyWorkspaceSchema(
  schema: PageSchema,
  getComponentConfig: (type: string) => ComponentConfigModel | undefined,
  options?: VerifyWorkspaceOptions,
): string[] {
  return verifyWorkspaceSchemaIssues(schema, getComponentConfig, options).map(
    formatVerificationIssue,
  );
}
