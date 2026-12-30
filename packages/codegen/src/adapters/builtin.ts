import type { ComponentCodegenAdapter } from '@aigen-designer/types';

import type { SfcBuildContext } from '../core/sfcBuildContext';

import {
  isFormulaExpressionModel,
  isJSExpressionBinding,
} from '@aigen-designer/utils';

import { compileBoundExpression } from '../compilers/expressionCompiler';
import {
  escapeAttr,
  escapeExprAttr,
  toKebabCase,
  toSingleQuotedJsString,
} from '../core/naming';
import { buildTag, renderTextContent, serializePropsObject } from './helpers';

export interface InternalAdapterRenderContext {
  directiveAttrs: string[];
  events: string[];
  formDataVar: string;
  inTableCell: boolean;
  refAttr?: string;
  renderChildren: (
    children?: import('@aigen-designer/types').ComponentSchema[],
    scope?: { inTableCell?: boolean },
  ) => string;
  renderSingleNode?: (
    child: import('@aigen-designer/types').ComponentSchema,
    scope?: { inTableCell?: boolean },
  ) => string;
  sfcCtx: SfcBuildContext;
  styleAttrs: string[];
  vModelBinding?: string;
}

export type InternalComponentAdapter = (
  node: import('@aigen-designer/types').ComponentSchema,
  ctx: InternalAdapterRenderContext,
) => string;

const VALID_HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

const BUILTIN_IGNORED_BASE_PROPS = new Set([
  'class',
  'className',
  'defaultChecked',
  'defaultValue',
  'hidden',
  'modelValue',
  'style',
  'value',
]);

const STANDARD_HTML_PASSTHROUGH_PROPS = new Set([
  'dir',
  'draggable',
  'id',
  'lang',
  'role',
  'tabIndex',
  'tabindex',
  'title',
]);

const BUILTIN_PROP_HINTS: Record<string, string> = {
  align: '请改用 alignItems',
  direction: '请改用 flexDirection',
  justify: '请改用 justifyContent',
  level: '请改用 tag（如 "h1"~"h6"）',
  wrap: '请改用 flexWrap',
};

const DIV_CSS_STYLE_PROPS = new Set([
  'alignContent',
  'alignItems',
  'alignSelf',
  'background',
  'backgroundColor',
  'border',
  'borderRadius',
  'boxSizing',
  'color',
  'display',
  'flex',
  'flexDirection',
  'flexWrap',
  'fontSize',
  'fontWeight',
  'gap',
  'height',
  'justifyContent',
  'lineHeight',
  'margin',
  'marginBottom',
  'marginLeft',
  'marginRight',
  'marginTop',
  'maxHeight',
  'maxWidth',
  'minHeight',
  'minWidth',
  'overflow',
  'padding',
  'paddingBottom',
  'paddingLeft',
  'paddingRight',
  'paddingTop',
  'textAlign',
  'width',
]);

const CSS_LENGTH_STYLE_PROPS = new Set([
  'borderRadius',
  'fontSize',
  'gap',
  'height',
  'margin',
  'marginBottom',
  'marginLeft',
  'marginRight',
  'marginTop',
  'maxHeight',
  'maxWidth',
  'minHeight',
  'minWidth',
  'padding',
  'paddingBottom',
  'paddingLeft',
  'paddingRight',
  'paddingTop',
  'width',
]);

function isExprBinding(val: unknown): boolean {
  return isJSExpressionBinding(val) || isFormulaExpressionModel(val);
}

function isStaticPrimitiveStyleVal(val: unknown): val is number | string {
  return (
    (typeof val === 'string' && val.trim().length > 0) ||
    (typeof val === 'number' && Number.isFinite(val))
  );
}

function mergeDynamicStyleEntries(
  styleAttrs: string[],
  dynEntries: string[],
): string[] {
  if (dynEntries.length === 0) return styleAttrs;
  const dynObjExpr = `{ ${dynEntries.join(', ')} }`;
  const next = [...styleAttrs];
  const dynIdx = next.findIndex((a) => a.startsWith(':style="'));
  if (dynIdx === -1) {
    next.push(`:style="${escapeExprAttr(dynObjExpr)}"`);
  } else {
    const prevExpr = next[dynIdx].slice(8, -1).trim();
    next[dynIdx] = `:style="${escapeExprAttr(`[${dynObjExpr}, ${prevExpr}]`)}"`;
  }
  return next;
}

function normalizeCssLength(val: unknown, fallback: string): string {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'number' && Number.isFinite(val)) return `${val}px`;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return fallback;
    return /^-?\d+(?:\.\d+)?$/.test(trimmed) ? `${trimmed}px` : trimmed;
  }
  return fallback;
}

function collectAllowedAndDiagnoseUnknownProps(
  node: import('@aigen-designer/types').ComponentSchema,
  ctx: InternalAdapterRenderContext,
  knownProps: Set<string>,
): Set<string> {
  const p = node.props ?? {};
  const exclude = new Set(knownProps);
  const unknown: string[] = [];
  for (const [key, val] of Object.entries(p)) {
    if (val === undefined || knownProps.has(key)) continue;
    if (BUILTIN_IGNORED_BASE_PROPS.has(key)) continue;
    if (
      STANDARD_HTML_PASSTHROUGH_PROPS.has(key) ||
      key.startsWith('aria-') ||
      key.startsWith('data-')
    ) {
      continue;
    }
    exclude.add(key);
    unknown.push(key);
  }
  if (unknown.length > 0) {
    const details = unknown.map((k) =>
      BUILTIN_PROP_HINTS[k] ? `${k}（${BUILTIN_PROP_HINTS[k]}）` : k,
    );
    ctx.sfcCtx.addDiagnostic({
      code: 'UNKNOWN_BUILTIN_PROP',
      level: 'warning',
      message: `内置组件 "${node.type}" 收到未在 schema 中声明的属性：${details.join('、')}，已过滤；布局/外观样式请写入 props.style`,
      nodeId: node.id,
    });
  }
  return exclude;
}

/**
 * 全量 13 个内置组件适配器（与 packages/ui-kit/panel-ui/src/components/index.ts 一一对应）：
 * page, div, flex-box, p, span, text, heading, a, hr, img, icon, video, slot
 */
export const BUILTIN_ADAPTERS: Record<string, InternalComponentAdapter> = {
  a: (node, ctx) => {
    const props = node.props ?? {};
    const text = renderTextContent(
      props.text ?? props.label ?? node.label ?? '超链接',
      ctx.sfcCtx,
      {
        fallback: '超链接',
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      },
    );
    const extraAttrs = serializePropsObject(props, ctx.sfcCtx, {
      exclude: new Set(['label', 'text', 'underline']),
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    if (!props.href) extraAttrs.unshift('href="#"');
    if (props.target) extraAttrs.push('rel="noopener noreferrer"');
    const mergedStyleAttrs = props.underline
      ? mergeInlineStyle(
          ctx.styleAttrs,
          'text-decoration: underline',
          ctx.sfcCtx,
          node.id || 'link',
        )
      : ctx.styleAttrs;
    return buildTag(
      'a',
      [
        ctx.refAttr ?? '',
        ...ctx.directiveAttrs,
        ...mergedStyleAttrs,
        ...extraAttrs,
        ...ctx.events,
      ],
      text,
    );
  },

  div: (node, ctx) => {
    const p = node.props ?? {};
    const tag =
      typeof p.tag === 'string' && /^[a-z][a-z0-9-]*$/i.test(p.tag)
        ? p.tag
        : 'div';
    const staticCssParts: string[] = [];
    const dynCssEntries: string[] = [];
    const consumedCssKeys = new Set<string>(['tag']);
    for (const [key, val] of Object.entries(p)) {
      if (val === undefined || !DIV_CSS_STYLE_PROPS.has(key)) continue;
      consumedCssKeys.add(key);
      const cssProp = toKebabCase(key);
      if (isExprBinding(val)) {
        const compiled = compileBoundExpression(val, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          inTableCell: ctx.inTableCell,
        });
        dynCssEntries.push(`${key}: ${compiled}`);
      } else if (isStaticPrimitiveStyleVal(val)) {
        const formatted = CSS_LENGTH_STYLE_PROPS.has(key)
          ? normalizeCssLength(val, String(val))
          : String(val).trim();
        staticCssParts.push(`${cssProp}: ${formatted}`);
      }
    }
    let mergedStyleAttrs =
      staticCssParts.length > 0
        ? mergeInlineStyle(
            ctx.styleAttrs,
            staticCssParts.join('; '),
            ctx.sfcCtx,
            node.id || 'box',
          )
        : ctx.styleAttrs;
    mergedStyleAttrs = mergeDynamicStyleEntries(
      mergedStyleAttrs,
      dynCssEntries,
    );
    const exclude = collectAllowedAndDiagnoseUnknownProps(
      node,
      ctx,
      consumedCssKeys,
    );
    const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
      exclude,
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    const inner = ctx.renderChildren(node.children);
    return buildTag(
      tag,
      [
        ctx.refAttr ?? '',
        ...ctx.directiveAttrs,
        ...mergedStyleAttrs,
        ...extraAttrs,
        ...ctx.events,
      ],
      inner,
    );
  },

  'flex-box': (node, ctx) => {
    const p = node.props ?? {};
    const isExpr = (v: unknown) =>
      isJSExpressionBinding(v) || isFormulaExpressionModel(v);
    const gapIsExpr = isExpr(p.gap);
    const paddingIsExpr = isExpr(p.padding);
    const flexCssParts = ['display: flex'];
    if (p.flexDirection && p.flexDirection !== 'row') {
      flexCssParts.push(`flex-direction: ${p.flexDirection}`);
    }
    if (p.flexWrap && p.flexWrap !== 'nowrap') {
      flexCssParts.push(`flex-wrap: ${p.flexWrap}`);
    }
    if (p.justifyContent && p.justifyContent !== 'flex-start') {
      flexCssParts.push(`justify-content: ${p.justifyContent}`);
    }
    if (p.alignItems && p.alignItems !== 'stretch') {
      flexCssParts.push(`align-items: ${p.alignItems}`);
    }
    if (!gapIsExpr) {
      const gapLen = normalizeCssLength(p.gap, '8px');
      if (gapLen !== '0' && gapLen !== '0px') {
        flexCssParts.push(`gap: ${gapLen}`);
      }
    }
    if (!paddingIsExpr) {
      const padLen = normalizeCssLength(p.padding, '8px');
      if (padLen !== '0' && padLen !== '0px') {
        flexCssParts.push(`padding: ${padLen}`);
      }
    }

    let mergedStyleAttrs = mergeInlineStyle(
      ctx.styleAttrs,
      flexCssParts.join('; '),
      ctx.sfcCtx,
      node.id || 'flex',
      true,
    );
    if (gapIsExpr || paddingIsExpr) {
      const isTs = ctx.sfcCtx.lang === 'ts';
      ctx.sfcCtx.addStatement(
        'helpers:cssLength',
        isTs
          ? `function _toCssLength(val: unknown): string | undefined {\n  if (val === undefined || val === null || val === '') return undefined;\n  if (typeof val === 'number' && Number.isFinite(val)) return \`\${val}px\`;\n  const str = String(val).trim();\n  if (!str) return undefined;\n  return /^-?\\d+(?:\\.\\d+)?$/.test(str) ? \`\${str}px\` : str;\n}`
          : `function _toCssLength(val) {\n  if (val === undefined || val === null || val === '') return undefined;\n  if (typeof val === 'number' && Number.isFinite(val)) return \`\${val}px\`;\n  const str = String(val).trim();\n  if (!str) return undefined;\n  return /^-?\\d+(?:\\.\\d+)?$/.test(str) ? \`\${str}px\` : str;\n}`,
        'helpers',
      );
      const toLenExpr = (raw: unknown) => {
        const compiled = compileBoundExpression(raw, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          inTableCell: ctx.inTableCell,
        });
        return `_toCssLength(${compiled})`;
      };
      const dynEntries: string[] = [];
      if (gapIsExpr) dynEntries.push(`gap: ${toLenExpr(p.gap)}`);
      if (paddingIsExpr) dynEntries.push(`padding: ${toLenExpr(p.padding)}`);
      const dynObjExpr = `{ ${dynEntries.join(', ')} }`;
      const dynIdx = mergedStyleAttrs.findIndex((a) =>
        a.startsWith(':style="'),
      );
      mergedStyleAttrs = [...mergedStyleAttrs];
      if (dynIdx === -1) {
        mergedStyleAttrs.push(`:style="${escapeExprAttr(dynObjExpr)}"`);
      } else {
        const prevExpr = mergedStyleAttrs[dynIdx].slice(8, -1).trim();
        mergedStyleAttrs[dynIdx] =
          `:style="${escapeExprAttr(`[${dynObjExpr}, ${prevExpr}]`)}"`;
      }
    }
    const exclude = collectAllowedAndDiagnoseUnknownProps(
      node,
      ctx,
      new Set([
        'alignItems',
        'flexDirection',
        'flexWrap',
        'gap',
        'justifyContent',
        'padding',
      ]),
    );
    const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
      exclude,
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    const inner = ctx.renderChildren(node.children);
    return buildTag(
      'div',
      [
        ctx.refAttr ?? '',
        ...ctx.directiveAttrs,
        ...mergedStyleAttrs,
        ...extraAttrs,
        ...ctx.events,
      ],
      inner,
    );
  },

  heading: (node, ctx) => {
    const p = node.props ?? {};
    const rawTag = String(p.tag ?? 'h2').toLowerCase();
    const tag = VALID_HEADING_TAGS.has(rawTag) ? rawTag : 'h2';
    const fallbackText =
      typeof node.label === 'string' && node.label !== '标题'
        ? node.label
        : '标题文本';
    const text = renderTextContent(p.text, ctx.sfcCtx, {
      fallback: fallbackText,
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    const exclude = collectAllowedAndDiagnoseUnknownProps(
      node,
      ctx,
      new Set(['tag', 'text']),
    );
    const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
      exclude,
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    return buildTag(
      tag,
      [
        ctx.refAttr ?? '',
        ...ctx.directiveAttrs,
        ...ctx.styleAttrs,
        ...extraAttrs,
        ...ctx.events,
      ],
      text,
    );
  },

  hr: (node, ctx) => {
    const p = node.props ?? {};
    const borderStyle = p.borderStyle ?? 'solid';
    const color = p.color ?? '#e2e8f0';
    const thickness = Number(p.thickness ?? 1) || 1;
    const hrCss = `border: none; border-top: ${thickness}px ${borderStyle} ${color}; margin: 8px 0; width: 100%`;
    const mergedStyleAttrs = mergeInlineStyle(
      ctx.styleAttrs,
      hrCss,
      ctx.sfcCtx,
      node.id || 'divider',
    );
    return buildTag(
      'hr',
      [
        ctx.refAttr ?? '',
        ...ctx.directiveAttrs,
        ...mergedStyleAttrs,
        ...ctx.events,
      ],
      '',
      true,
    );
  },

  icon: (node, ctx) => {
    const p = node.props ?? {};
    const iconName = String(p.name ?? 'icon--aigen--add-rounded');
    const styleParts = [`font-size: ${p.fontSize ?? '20px'}`];
    if (p.color) styleParts.push(`color: ${p.color}`);
    const classes = ['aigen-icon'];
    if (iconName.startsWith('icon--')) {
      const parts = iconName.split('--');
      if (parts.length > 1 && parts[1]) {
        classes.push(`icon--${parts[1]}`);
      }
    }
    classes.push(iconName);
    ctx.sfcCtx.usedIconNames.add(iconName);
    const mergedStyleAttrs = mergeStaticClass(
      mergeInlineStyle(
        ctx.styleAttrs,
        styleParts.join('; '),
        ctx.sfcCtx,
        node.id || 'icon',
      ),
      classes,
    );
    return buildTag(
      'span',
      [
        ctx.refAttr ?? '',
        ...ctx.directiveAttrs,
        `data-icon="${escapeAttr(iconName)}"`,
        'aria-hidden="true"',
        ...mergedStyleAttrs,
        ...ctx.events,
      ],
      '',
    );
  },

  img: (node, ctx) => {
    const p = node.props ?? {};
    const imgCss = [
      'display: block',
      `width: ${p.width ?? '120px'}`,
      `height: ${p.height ?? '120px'}`,
      `object-fit: ${p.objectFit ?? 'cover'}`,
      'max-width: 100%',
    ].join('; ');
    const mergedStyleAttrs = mergeInlineStyle(
      ctx.styleAttrs,
      imgCss,
      ctx.sfcCtx,
      node.id || 'image',
    );
    const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
      exclude: new Set(['height', 'objectFit', 'width']),
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    if (!p.alt) extraAttrs.push('alt="图片"');
    return buildTag(
      'img',
      [
        ctx.refAttr ?? '',
        ...ctx.directiveAttrs,
        ...mergedStyleAttrs,
        ...extraAttrs,
        ...ctx.events,
      ],
      '',
      true,
    );
  },

  p: (node, ctx) => {
    const p = node.props ?? {};
    const fallbackText =
      typeof node.label === 'string' && node.label !== '段落'
        ? node.label
        : '这是一段文本内容';
    const text = renderTextContent(p.text, ctx.sfcCtx, {
      fallback: fallbackText,
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
      exclude: new Set(['text']),
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    return buildTag(
      'p',
      [
        ctx.refAttr ?? '',
        ...ctx.directiveAttrs,
        ...ctx.styleAttrs,
        ...extraAttrs,
        ...ctx.events,
      ],
      text,
    );
  },

  page: (node, ctx) => {
    const inner = ctx.renderChildren(node.children);
    const mergedStyleAttrs = mergeStaticClass(ctx.styleAttrs, ['aigen-page']);
    return buildTag(
      'div',
      [
        ctx.refAttr ?? '',
        ...ctx.directiveAttrs,
        ...mergedStyleAttrs,
        ...ctx.events,
      ],
      inner,
    );
  },

  slot: (node, ctx) => {
    const slotName = node.slotName || 'default';
    const nameAttr =
      slotName === 'default' ? '' : `name="${escapeAttr(slotName)}"`;
    const inner = ctx.renderChildren(node.children);
    return buildTag('slot', [nameAttr, ...ctx.directiveAttrs], inner);
  },

  span: (node, ctx) => {
    const p = node.props ?? {};
    const text = renderTextContent(p.text, ctx.sfcCtx, {
      fallback: '',
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
      exclude: new Set(['text']),
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    return buildTag(
      'span',
      [
        ctx.refAttr ?? '',
        ...ctx.directiveAttrs,
        ...ctx.styleAttrs,
        ...extraAttrs,
        ...ctx.events,
      ],
      text,
    );
  },

  text: (node, ctx) => {
    const p = node.props ?? {};
    const styleParts: string[] = [];
    const dynStyleEntries: string[] = [];
    const styleSpecs: Array<{
      cssProp: string;
      isLength?: boolean;
      jsKey: string;
      val: unknown;
    }> = [
      { cssProp: 'color', jsKey: 'color', val: p.color },
      {
        cssProp: 'font-size',
        isLength: true,
        jsKey: 'fontSize',
        val: p.fontSize,
      },
      { cssProp: 'font-weight', jsKey: 'fontWeight', val: p.fontWeight },
    ];
    for (const spec of styleSpecs) {
      if (spec.val === undefined || spec.val === null || spec.val === '') {
        continue;
      }
      if (isExprBinding(spec.val)) {
        const compiled = compileBoundExpression(spec.val, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          inTableCell: ctx.inTableCell,
        });
        dynStyleEntries.push(`${spec.jsKey}: ${compiled}`);
      } else if (isStaticPrimitiveStyleVal(spec.val)) {
        const formatted = spec.isLength
          ? normalizeCssLength(spec.val, String(spec.val))
          : String(spec.val).trim();
        styleParts.push(`${spec.cssProp}: ${formatted}`);
      }
    }
    let mergedStyleAttrs =
      styleParts.length > 0
        ? mergeInlineStyle(
            ctx.styleAttrs,
            styleParts.join('; '),
            ctx.sfcCtx,
            node.id || 'text',
          )
        : ctx.styleAttrs;
    mergedStyleAttrs = mergeDynamicStyleEntries(
      mergedStyleAttrs,
      dynStyleEntries,
    );
    const text = renderTextContent(p.text, ctx.sfcCtx, {
      fallback: '',
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
      exclude: new Set(['color', 'fontSize', 'fontWeight', 'text']),
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    return buildTag(
      'span',
      [
        ctx.refAttr ?? '',
        ...ctx.directiveAttrs,
        ...mergedStyleAttrs,
        ...extraAttrs,
        ...ctx.events,
      ],
      text,
    );
  },

  video: (node, ctx) => {
    const p = node.props ?? {};
    const videoCss = `width: ${p.width ?? '100%'}; height: ${p.height ?? '180px'}; object-fit: contain`;
    const mergedStyleAttrs = mergeInlineStyle(
      ctx.styleAttrs,
      videoCss,
      ctx.sfcCtx,
      node.id || 'video',
    );
    const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
      exclude: new Set(['height', 'width']),
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    if (p.controls === undefined) extraAttrs.push('controls');
    return buildTag(
      'video',
      [
        ctx.refAttr ?? '',
        ...ctx.directiveAttrs,
        ...mergedStyleAttrs,
        ...extraAttrs,
        ...ctx.events,
      ],
      '',
    );
  },
};

function parseInlineStyleDeclarations(
  cssText: string,
): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  let current = '';
  let quote: "'" | '"' | '' = '';
  let parenDepth = 0;

  const flush = () => {
    const trimmed = current.trim();
    current = '';
    if (!trimmed) return;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx <= 0) return;
    const prop = trimmed.slice(0, colonIdx).trim();
    const val = trimmed.slice(colonIdx + 1).trim();
    if (!prop || !val) return;
    entries.push([prop, val]);
  };

  for (let i = 0; i < cssText.length; i += 1) {
    const ch = cssText[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < cssText.length) {
        i += 1;
        current += cssText[i];
      } else if (ch === quote) {
        quote = '';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      current += ch;
      continue;
    }
    if (ch === ')') {
      if (parenDepth > 0) parenDepth -= 1;
      current += ch;
      continue;
    }
    if (ch === ';' && parenDepth === 0) {
      flush();
      continue;
    }
    current += ch;
  }
  flush();
  return entries;
}

function unescapeAttrEntities(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

export function mergeInlineStyle(
  existingStyleAttrs: string[],
  baseCss: string,
  sfcCtx?: SfcBuildContext,
  hint?: string,
  forceExtract = false,
): string[] {
  const result = [...existingStyleAttrs];
  const staticStyleIdx = result.findIndex((a) => a.startsWith('style="'));
  const prevRaw =
    staticStyleIdx === -1
      ? ''
      : unescapeAttrEntities(result[staticStyleIdx].slice(7, -1).trim());

  const mergedMap = new Map<string, string>();
  for (const [k, v] of parseInlineStyleDeclarations(baseCss)) {
    mergedMap.set(k.toLowerCase(), v);
  }
  for (const [k, v] of parseInlineStyleDeclarations(prevRaw)) {
    mergedMap.set(k.toLowerCase(), v);
  }
  const mergedEntries = [...mergedMap.entries()];

  if (
    sfcCtx &&
    mergedEntries.length > 0 &&
    (forceExtract || mergedEntries.length >= 2)
  ) {
    const className = sfcCtx.extractStyleClass(
      mergedEntries,
      hint ?? sfcCtx.currentNodeHint,
    );
    if (staticStyleIdx !== -1) {
      result.splice(staticStyleIdx, 1);
    }
    return mergeStaticClass(result, [className]);
  }

  if (staticStyleIdx !== -1) {
    // 已有 style="..." 内容已经过 escapeAttr 转义，仅对新增的 baseCss 做转义后再拼接，避免二次转义
    const prevEscaped = result[staticStyleIdx].slice(7, -1).trim();
    const baseEscaped = escapeAttr(baseCss);
    const combined = prevEscaped
      ? `${baseEscaped}; ${prevEscaped}`
      : baseEscaped;
    result[staticStyleIdx] = `style="${combined}"`;
    return result;
  }
  result.unshift(`style="${escapeAttr(baseCss)}"`);
  return result;
}

export function mergeStaticClass(
  existingStyleAttrs: string[],
  baseClasses: string[],
): string[] {
  const cleanBase = baseClasses.filter(Boolean);
  if (cleanBase.length === 0) return existingStyleAttrs;

  const result = [...existingStyleAttrs];
  const staticClassIdx = result.findIndex((a) => a.startsWith('class="'));
  if (staticClassIdx !== -1) {
    const prevEscaped = result[staticClassIdx].slice(7, -1).trim();
    const prevParts = prevEscaped.split(/\s+/).filter(Boolean);
    const baseEscapedParts = cleanBase.map((c) => escapeAttr(c));
    const unique = [...new Set([...baseEscapedParts, ...prevParts])];
    result[staticClassIdx] = `class="${unique.join(' ')}"`;
    return result;
  }

  const dynClassIdx = result.findIndex((a) => a.startsWith(':class="'));
  if (dynClassIdx !== -1) {
    const prevExpr = result[dynClassIdx].slice(8, -1).trim();
    const baseList = cleanBase.map((c) => toSingleQuotedJsString(c)).join(', ');
    result[dynClassIdx] = `:class="[${baseList}, ${prevExpr}]"`;
    return result;
  }

  result.unshift(`class="${escapeAttr(cleanBase.join(' '))}"`);
  return result;
}

export const BUILTIN_COMPONENT_TYPES = Object.keys(BUILTIN_ADAPTERS);

/**
 * 供 registry 将外部声明式 ComponentCodegenAdapter 转为内部渲染函数
 */
export function buildDeclarativeAdapterRenderer(
  adapter: ComponentCodegenAdapter,
): InternalComponentAdapter {
  return (node, ctx) => {
    if (adapter.imports) {
      for (const imp of adapter.imports) {
        ctx.sfcCtx.addImport(imp.source, {
          default: imp.default,
          named: imp.named,
        });
      }
    }
    if (adapter.packages) {
      for (const [pkg, ver] of Object.entries(adapter.packages)) {
        ctx.sfcCtx.addPackage(pkg, ver);
      }
    }

    const tag = adapter.tag || node.type;
    const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
      propMap: adapter.propMap,
    });
    const inner = ctx.renderChildren(node.children);
    return buildTag(
      tag,
      [
        ctx.refAttr ?? '',
        ctx.vModelBinding ?? '',
        ...ctx.directiveAttrs,
        ...ctx.styleAttrs,
        ...extraAttrs,
        ...ctx.events,
      ],
      inner,
    );
  };
}
