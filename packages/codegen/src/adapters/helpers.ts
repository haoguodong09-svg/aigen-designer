import type { ComponentSchema } from '@aigen-designer/types';

import type { SfcBuildContext } from '../core/sfcBuildContext';

import {
  isFormulaExpressionModel,
  isJSExpressionBinding,
} from '@aigen-designer/utils';

import {
  compileBoundExpression,
  compileDeepValueToExpression,
} from '../compilers/expressionCompiler';
import {
  collectRepeatedConditions,
  hoistDynamicObjectProp,
  hoistTemplateExpression,
} from '../compilers/templateExpressionHoister';
import {
  escapeAttr,
  escapeExprAttr,
  escapeTemplateText,
  toKebabCase,
} from '../core/naming';

const URL_ATTR_NAMES = new Set([
  'action',
  'formaction',
  'href',
  'poster',
  'src',
  'xlink:href',
  'xlinkhref',
]);

const NAV_OR_STRICT_URL_ATTRS = new Set([
  'action',
  'formaction',
  'href',
  'xlink:href',
  'xlinkhref',
]);

/**
 * 判断 URL 是否包含危险协议（javascript: / vbscript: / 非安全 data:），
 * 会先剔除 ASCII 控制字符与空白字符，防止 `" java\tscript:..."` 绕过。
 */
export function isUnsafeUrl(url: string, attrName = 'href'): boolean {
  // eslint-disable-next-line no-control-regex
  const normalized = url.replaceAll(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:')
  ) {
    return true;
  }
  if (normalized.startsWith('data:')) {
    if (NAV_OR_STRICT_URL_ATTRS.has(attrName.toLowerCase())) {
      return true;
    }
    return !normalized.startsWith('data:image/');
  }
  return false;
}

export function sanitizeLinkItems(
  items: unknown,
  sfcCtx: SfcBuildContext,
  nodeId?: string,
): unknown {
  if (!Array.isArray(items)) return items;
  return items.map((item: unknown) => {
    if (!item || typeof item !== 'object') return item;
    const href = (item as Record<string, unknown>).href;
    if (typeof href === 'string' && isUnsafeUrl(href, 'href')) {
      sfcCtx.addDiagnostic({
        code: 'UNSAFE_URL_BLOCKED',
        level: 'warning',
        message: '面包屑链接 href 包含不安全的 URL 协议，已安全替换为 "#"',
        nodeId,
      });
      return { ...(item as Record<string, unknown>), href: '#' };
    }
    if (isJSExpressionBinding(href) || isFormulaExpressionModel(href)) {
      const expr = compileBoundExpression(href, sfcCtx);
      const literalUrl = extractSimpleQuotedLiteral(expr);
      if (literalUrl !== null && isUnsafeUrl(literalUrl, 'href')) {
        sfcCtx.addDiagnostic({
          code: 'UNSAFE_URL_BLOCKED',
          level: 'warning',
          message:
            '面包屑链接 href 表达式包含不安全的 URL 协议，已安全替换为 "#"',
          nodeId,
        });
        return { ...(item as Record<string, unknown>), href: '#' };
      }
    }
    return item;
  });
}

function getSafeUrlFallback(attrName: string): string {
  const lower = attrName.toLowerCase();
  return lower === 'href' || lower === 'formaction' || lower === 'xlink:href'
    ? '#'
    : '';
}

function extractSimpleQuotedLiteral(expr: string): null | string {
  const trimmed = expr.trim();
  if (trimmed.length < 2) return null;
  const quote = trimmed[0];
  if (
    (quote !== "'" && quote !== '"' && quote !== '`') ||
    trimmed[trimmed.length - 1] !== quote
  ) {
    return null;
  }
  let inner = '';
  for (let i = 1; i < trimmed.length - 1; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < trimmed.length - 1) {
      i += 1;
      const next = trimmed[i];
      switch (next) {
        case '0': {
          inner += '\0';
          break;
        }
        case 'b': {
          inner += '\b';
          break;
        }
        case 'f': {
          inner += '\f';
          break;
        }
        case 'n': {
          inner += '\n';
          break;
        }
        case 'r': {
          inner += '\r';
          break;
        }
        case 't': {
          inner += '\t';
          break;
        }
        case 'u': {
          if (trimmed[i + 1] === '{') {
            const closeIdx = trimmed.indexOf('}', i + 2);
            const hex = closeIdx === -1 ? '' : trimmed.slice(i + 2, closeIdx);
            if (/^[0-9a-f]+$/i.test(hex)) {
              const cp = Number.parseInt(hex, 16);
              // eslint-disable-next-line unicorn/number-literal-case
              if (cp <= 0x10_ff_ff) {
                inner += String.fromCodePoint(cp);
                i = closeIdx;
                break;
              }
            }
            return null;
          }
          const hex = trimmed.slice(i + 1, i + 5);
          if (/^[0-9a-f]{4}$/i.test(hex)) {
            inner += String.fromCodePoint(Number.parseInt(hex, 16));
            i += 4;
          } else {
            return null;
          }
          break;
        }
        case 'v': {
          inner += '\v';
          break;
        }
        case 'x': {
          const hex = trimmed.slice(i + 1, i + 3);
          if (/^[0-9a-f]{2}$/i.test(hex)) {
            inner += String.fromCodePoint(Number.parseInt(hex, 16));
            i += 2;
          } else {
            return null;
          }
          break;
        }
        default: {
          inner += next;
          break;
        }
      }
      continue;
    }
    if (quote === '`' && ch === '$' && trimmed[i + 1] === '{') {
      return null;
    }
    if (ch === quote) return null;
    inner += ch;
  }
  return inner;
}

export function hasNestedExpr(val: unknown): boolean {
  if (isJSExpressionBinding(val) || isFormulaExpressionModel(val)) return true;
  if (Array.isArray(val)) return val.some(hasNestedExpr);
  if (val && typeof val === 'object') {
    return Object.values(val as Record<string, unknown>).some(hasNestedExpr);
  }
  return false;
}

/**
 * 序列化单个属性为 Vue 模板属性片段：
 * - 支持静态字符串 / 布尔 / 数字 / 复杂对象（超过阈值自动提升至 `<script setup>`）
 * - 支持双协议表达式（JSExpression / Formula）与嵌套对象表达式
 */
export function serializeTemplateProp(
  propName: string,
  propValue: unknown,
  sfcCtx: SfcBuildContext,
  options: {
    exprHint?: string;
    formDataVar?: string;
    hoistHint?: string;
    hoistThreshold?: number;
    inTableCell?: boolean;
    repeatedConditionMap?: Map<string, string>;
  } = {},
): string {
  if (propValue === undefined) return '';
  const attrName = toKebabCase(propName);
  const lowerAttr = attrName.toLowerCase();

  if (
    typeof propValue === 'string' &&
    propValue === '' &&
    (lowerAttr === 'title' ||
      lowerAttr === 'prefix' ||
      lowerAttr === 'suffix' ||
      lowerAttr === 'header')
  ) {
    return '';
  }
  if (
    propName === 'type' &&
    propValue === 'default' &&
    sfcCtx.currentNodeType === 'button'
  ) {
    return '';
  }

  if (isJSExpressionBinding(propValue) || isFormulaExpressionModel(propValue)) {
    const expr = compileBoundExpression(propValue, sfcCtx, {
      formDataVar: options.formDataVar,
      inTableCell: options.inTableCell,
    });
    if (URL_ATTR_NAMES.has(lowerAttr)) {
      const literalUrl = extractSimpleQuotedLiteral(expr);
      if (literalUrl !== null && isUnsafeUrl(literalUrl, lowerAttr)) {
        sfcCtx.addDiagnostic({
          code: 'UNSAFE_URL_BLOCKED',
          level: 'warning',
          message: `属性 "${attrName}" 的表达式包含不安全的 URL 协议，已安全替换为占位值`,
        });
        return `:${attrName}="'${getSafeUrlFallback(lowerAttr)}'"`;
      }
    }
    const fallbackHint = sfcCtx.currentNodeHint
      ? `${sfcCtx.currentNodeHint}_${propName}`
      : propName;
    const hint = options.exprHint ?? options.hoistHint ?? fallbackHint;
    const hoistedObjectExpr = hoistDynamicObjectProp(
      expr,
      sfcCtx,
      hint,
      Boolean(options.inTableCell),
    );
    const hoistedExpr = hoistTemplateExpression(hoistedObjectExpr, sfcCtx, {
      attrName,
      formDataVar: options.formDataVar,
      hint,
      inTableCell: options.inTableCell,
      nodeId: sfcCtx.currentNodeId,
      repeatedConditionMap: options.repeatedConditionMap,
    });
    return `:${attrName}="${escapeExprAttr(hoistedExpr)}"`;
  }

  if (typeof propValue === 'boolean') {
    return propValue ? attrName : `:${attrName}="false"`;
  }

  if (typeof propValue === 'number') {
    return `:${attrName}="${propValue}"`;
  }

  if (typeof propValue === 'string') {
    if (URL_ATTR_NAMES.has(lowerAttr) && isUnsafeUrl(propValue, lowerAttr)) {
      sfcCtx.addDiagnostic({
        code: 'UNSAFE_URL_BLOCKED',
        level: 'warning',
        message: `属性 "${attrName}" 包含不安全的 URL 协议，已安全替换为占位值`,
      });
      return `${attrName}="${getSafeUrlFallback(lowerAttr)}"`;
    }
    return `${attrName}="${escapeAttr(propValue)}"`;
  }

  if (propValue === null) {
    return `:${attrName}="null"`;
  }

  // 数组或对象：若含嵌套表达式则编译为动态绑定，否则按体积决定是否状态提升
  if (hasNestedExpr(propValue)) {
    const expr = compileDeepValueToExpression(propValue, sfcCtx, {
      formDataVar: options.formDataVar,
      inTableCell: options.inTableCell,
    });
    if (
      propValue &&
      typeof propValue === 'object' &&
      !Array.isArray(propValue) &&
      Object.keys(propValue as Record<string, unknown>).length > 2
    ) {
      const hoistedObject = hoistDynamicObjectProp(
        expr,
        sfcCtx,
        options.exprHint ?? options.hoistHint ?? propName,
        Boolean(options.inTableCell),
      );
      return `:${attrName}="${escapeExprAttr(hoistedObject)}"`;
    }
    return `:${attrName}="${escapeExprAttr(expr)}"`;
  }

  const jsonLen = JSON.stringify(propValue).length;
  const threshold = options.hoistThreshold ?? 48;
  if (jsonLen >= threshold) {
    const varName = sfcCtx.hoistValue(
      options.hoistHint || `${propName}Data`,
      propValue,
    );
    return `:${attrName}="${varName}"`;
  }

  const expr = compileDeepValueToExpression(propValue, sfcCtx, {
    formDataVar: options.formDataVar,
    inTableCell: options.inTableCell,
  });
  return `:${attrName}="${escapeExprAttr(expr)}"`;
}

/**
 * 批量序列化 props 对象（自动跳过内部保留字段与调用方指定的排除键）
 */
export function serializePropsObject(
  propsObj: Record<string, unknown> | undefined,
  sfcCtx: SfcBuildContext,
  options: {
    exclude?: Set<string>;
    formDataVar?: string;
    hoistPrefix?: string;
    inTableCell?: boolean;
    propMap?: Record<string, string>;
  } = {},
): string[] {
  if (!propsObj || typeof propsObj !== 'object') return [];
  const defaultExclude = new Set([
    'class',
    'className',
    'defaultChecked',
    'defaultValue',
    'hidden',
    'modelValue',
    'style',
    'value',
  ]);
  const repeatedConditionMap = collectRepeatedConditions(
    Object.values(propsObj)
      .filter(
        (val) => isJSExpressionBinding(val) || isFormulaExpressionModel(val),
      )
      .map((val) =>
        compileBoundExpression(val, sfcCtx, {
          formDataVar: options.formDataVar,
          inTableCell: options.inTableCell,
        }),
      ),
  );
  const attrs: string[] = [];

  for (const [rawKey, val] of Object.entries(propsObj)) {
    if (val === undefined) continue;
    if (defaultExclude.has(rawKey) || options.exclude?.has(rawKey)) continue;
    const mappedKey = options.propMap?.[rawKey] ?? rawKey;
    const exprHint = options.hoistPrefix
      ? `${options.hoistPrefix}_${mappedKey}`
      : sfcCtx.currentNodeHint
        ? `${sfcCtx.currentNodeHint}_${mappedKey}`
        : mappedKey;
    const serialized = serializeTemplateProp(mappedKey, val, sfcCtx, {
      exprHint,
      formDataVar: options.formDataVar,
      hoistHint: options.hoistPrefix
        ? `${options.hoistPrefix}_${mappedKey}`
        : mappedKey,
      inTableCell: options.inTableCell,
      repeatedConditionMap,
    });
    if (serialized) attrs.push(serialized);
  }
  return attrs;
}

export function isNonEmptyPrimitive(
  val: unknown,
): val is boolean | number | string {
  if (typeof val === 'string') return val.length > 0;
  return typeof val === 'number' || typeof val === 'boolean';
}

export function resolveTabPaneKey(
  node: ComponentSchema,
  fallbackId = 'tab',
): unknown {
  const explicitKey = node.props?.key;
  if (
    isJSExpressionBinding(explicitKey) ||
    isFormulaExpressionModel(explicitKey)
  ) {
    return explicitKey;
  }
  if (isNonEmptyPrimitive(explicitKey)) {
    return explicitKey;
  }
  const name = node.props?.name;
  if (isJSExpressionBinding(name) || isFormulaExpressionModel(name)) {
    return name;
  }
  if (isNonEmptyPrimitive(name)) {
    return name;
  }
  if (isNonEmptyPrimitive(node.label)) {
    return node.label;
  }
  return node.id || fallbackId;
}

export function compileInitialTabValue(
  rawDefault: unknown,
  firstChild: ComponentSchema | undefined,
  sfcCtx: SfcBuildContext,
  options: { formDataVar?: string; inTableCell?: boolean },
  children?: ComponentSchema[],
): { code: string; isExpression: boolean } {
  const firstKey = firstChild
    ? resolveTabPaneKey(firstChild, 'tab_1')
    : 'tab_1';
  const candidate =
    rawDefault === undefined || rawDefault === null || rawDefault === ''
      ? firstKey
      : rawDefault;
  if (isJSExpressionBinding(candidate) || isFormulaExpressionModel(candidate)) {
    if (!options.inTableCell) {
      return {
        code: compileBoundExpression(candidate, sfcCtx, options),
        isExpression: true,
      };
    }
    return {
      code: JSON.stringify(firstChild?.id || 'tab_1'),
      isExpression: false,
    };
  }
  if (isNonEmptyPrimitive(candidate)) {
    if (Array.isArray(children) && children.length > 0) {
      const matched = children.find((child) => {
        const resolved = resolveTabPaneKey(child, 'tab_1');
        if (isNonEmptyPrimitive(resolved) && resolved === candidate)
          return true;
        const p = child.props ?? {};
        return (
          (isNonEmptyPrimitive(p.key) && p.key === candidate) ||
          (isNonEmptyPrimitive(p.name) && p.name === candidate) ||
          child.id === candidate ||
          (isNonEmptyPrimitive(child.label) && child.label === candidate) ||
          (isNonEmptyPrimitive(p.label) && p.label === candidate) ||
          (isNonEmptyPrimitive(p.tab) && p.tab === candidate)
        );
      });
      if (matched) {
        const resolved = resolveTabPaneKey(matched, 'tab_1');
        if (
          isJSExpressionBinding(resolved) ||
          isFormulaExpressionModel(resolved)
        ) {
          if (!options.inTableCell) {
            return {
              code: compileBoundExpression(resolved, sfcCtx, options),
              isExpression: true,
            };
          }
          return {
            code: JSON.stringify(matched.id || 'tab_1'),
            isExpression: false,
          };
        }
        if (isNonEmptyPrimitive(resolved)) {
          return { code: JSON.stringify(resolved), isExpression: false };
        }
      }
    }
    return { code: JSON.stringify(candidate), isExpression: false };
  }
  return {
    code: JSON.stringify(
      isNonEmptyPrimitive(firstKey) ? firstKey : firstChild?.id || 'tab_1',
    ),
    isExpression: false,
  };
}

/**
 * 渲染文本内容（兼容静态字符串与双协议表达式插值）
 */
export function renderTextContent(
  val: unknown,
  sfcCtx: SfcBuildContext,
  options: {
    fallback?: string;
    formDataVar?: string;
    inTableCell?: boolean;
  } = {},
): string {
  if (val === undefined || val === null) {
    return options.fallback ? escapeTemplateText(options.fallback) : '';
  }
  if (isJSExpressionBinding(val) || isFormulaExpressionModel(val)) {
    const expr = compileBoundExpression(val, sfcCtx, options);
    const hint = sfcCtx.currentNodeHint
      ? `${sfcCtx.currentNodeHint}_text`
      : undefined;
    const hoistedExpr = hoistTemplateExpression(expr, sfcCtx, {
      attrName: 'text',
      formDataVar: options.formDataVar,
      hint,
      inTableCell: options.inTableCell,
      nodeId: sfcCtx.currentNodeId,
    });
    return `{{ ${hoistedExpr} }}`;
  }
  if (
    typeof val === 'object' ||
    typeof val === 'function' ||
    typeof val === 'symbol'
  ) {
    return options.fallback ? escapeTemplateText(options.fallback) : '';
  }
  return escapeTemplateText(String(val));
}

/**
 * 拼接标准 Vue 标签字符串
 */
export function buildTag(
  tag: string,
  attrs: string[],
  innerContent = '',
  selfClosing = false,
): string {
  const cleanAttrs = attrs.filter(Boolean);
  let orderedAttrs = cleanAttrs;
  if (cleanAttrs.some((a) => a.startsWith('v-bind='))) {
    const regularAttrs: string[] = [];
    const vBindAttrs: string[] = [];
    const eventAttrs: string[] = [];
    for (const attr of cleanAttrs) {
      if (attr.startsWith('v-bind=')) {
        vBindAttrs.push(attr);
      } else if (attr.startsWith('@') || attr.startsWith('v-on:')) {
        eventAttrs.push(attr);
      } else {
        regularAttrs.push(attr);
      }
    }
    orderedAttrs = [...regularAttrs, ...vBindAttrs, ...eventAttrs];
  }
  const attrPart = orderedAttrs.length > 0 ? ` ${orderedAttrs.join(' ')}` : '';
  if (selfClosing && !innerContent) {
    return `<${tag}${attrPart} />`;
  }
  if (!innerContent) {
    return `<${tag}${attrPart}></${tag}>`;
  }
  if (!innerContent.includes('\n') && innerContent.length < 70) {
    return `<${tag}${attrPart}>${innerContent}</${tag}>`;
  }
  const indented = innerContent
    .split('\n')
    .map((line) => (line ? `  ${line}` : line))
    .join('\n');
  return `<${tag}${attrPart}>\n${indented}\n</${tag}>`;
}

/**
 * 过滤掉节点 slots 中的空数组与内部保留槽，返回有效具名插槽列表
 */
export function getActiveNamedSlots(
  node: ComponentSchema,
  excludeNames: Set<string> = new Set(),
): Array<[string, ComponentSchema[]]> {
  if (!node.slots || typeof node.slots !== 'object') return [];
  const result: Array<[string, ComponentSchema[]]> = [];
  for (const [slotName, children] of Object.entries(node.slots)) {
    if (
      slotName === 'node' ||
      slotName === 'edit-node' ||
      excludeNames.has(slotName)
    ) {
      continue;
    }
    if (Array.isArray(children) && children.length > 0) {
      result.push([slotName, children]);
    }
  }
  return result;
}
