import type { SfcBuildContext } from '../core/sfcBuildContext';

import {
  isFormulaExpressionModel,
  isJSExpressionBinding,
} from '@aigen-designer/utils';

import {
  escapeAttr,
  escapeExprAttr,
  toKebabCase,
  toSingleQuotedJsString,
} from '../core/naming';
import {
  compileBoundExpression,
  compileDeepValueToExpression,
} from './expressionCompiler';

function hasNestedExpression(val: unknown): boolean {
  if (isJSExpressionBinding(val) || isFormulaExpressionModel(val)) return true;
  if (Array.isArray(val)) return val.some(hasNestedExpression);
  if (val && typeof val === 'object') {
    return Object.values(val as Record<string, unknown>).some(
      hasNestedExpression,
    );
  }
  return false;
}

/**
 * 将 style 对象或字符串序列化为模板属性字符串（静态 -> `style="..."`；含表达式 -> `:style="..."`）
 */
export function compileStyleAttr(
  rawStyle: unknown,
  sfcCtx: SfcBuildContext,
  options: {
    formDataVar?: string;
    hint?: string;
    inTableCell?: boolean;
  } = {},
): string {
  if (!rawStyle) return '';
  if (isJSExpressionBinding(rawStyle) || isFormulaExpressionModel(rawStyle)) {
    const expr = compileBoundExpression(rawStyle, sfcCtx, options);
    return `:style="${escapeExprAttr(expr)}"`;
  }
  if (typeof rawStyle === 'string') {
    const trimmed = rawStyle.trim();
    return trimmed ? `style="${escapeAttr(trimmed)}"` : '';
  }
  if (typeof rawStyle === 'object' && !Array.isArray(rawStyle)) {
    const entries = Object.entries(rawStyle as Record<string, unknown>).filter(
      ([, v]) => v !== undefined && v !== null && v !== '',
    );
    if (entries.length === 0) return '';
    if (hasNestedExpression(rawStyle)) {
      const expr = compileDeepValueToExpression(rawStyle, sfcCtx, options);
      return `:style="${escapeExprAttr(expr)}"`;
    }
    if (entries.length >= 2) {
      const className = sfcCtx.extractStyleClass(
        entries,
        options.hint ?? sfcCtx.currentNodeHint,
      );
      return `class="${escapeAttr(className)}"`;
    }
    const cssText = entries
      .map(([k, v]) => `${toKebabCase(k)}: ${String(v)}`)
      .join('; ');
    return `style="${escapeAttr(cssText)}"`;
  }
  return '';
}

/**
 * 将 className / class 序列化为模板属性
 */
export function compileClassAttr(
  rawClass: unknown,
  sfcCtx: SfcBuildContext,
  options: {
    extraClasses?: string[];
    formDataVar?: string;
    inTableCell?: boolean;
  } = {},
): string {
  const extras = (options.extraClasses ?? []).filter(Boolean);
  if (!rawClass) {
    return extras.length > 0 ? `class="${escapeAttr(extras.join(' '))}"` : '';
  }
  if (isJSExpressionBinding(rawClass) || isFormulaExpressionModel(rawClass)) {
    const expr = compileBoundExpression(rawClass, sfcCtx, options);
    if (extras.length === 0) {
      return `:class="${escapeExprAttr(expr)}"`;
    }
    return `:class="[${extras.map((c) => toSingleQuotedJsString(c)).join(', ')}, ${escapeExprAttr(expr)}]"`;
  }
  const str = Array.isArray(rawClass)
    ? rawClass.filter(Boolean).join(' ')
    : String(rawClass).trim();
  const combined = [...extras, ...str.split(/\s+/).filter(Boolean)];
  const unique = [...new Set(combined)];
  return unique.length > 0 ? `class="${escapeAttr(unique.join(' '))}"` : '';
}

/**
 * 组装页面 <style> 区块：
 * 默认输出非 scoped `<style>`（与设计器运行态 100% 视觉一致）；
 * 开启 scopedCss 时输出 `<style scoped>` 并追加跨组件/弹窗选择器提示。
 */
export function compilePageStyleBlock(
  cssText: string | undefined,
  sfcCtx: SfcBuildContext,
): string {
  const pageCss = (cssText ?? '').trim();
  const extractedCss = sfcCtx.renderExtractedCss().trim();
  const combined = [pageCss, extractedCss].filter(Boolean).join('\n\n');
  if (!combined) return '';
  // 转义 </style 防止恶意 CSS 提前闭合 SFC 的 <style> 标签
  const safeCss = combined.replaceAll(
    /<\/(style)(?=[\s/>]|$)/gi,
    String.raw`<\/$1`,
  );

  if (sfcCtx.scopedCss) {
    sfcCtx.addDiagnostic({
      code: 'SCOPED_CSS_ENABLED',
      level: 'info',
      message:
        '已启用 <style scoped>：若 pageSchema.css 包含 UI 组件内部类名或 Teleported 弹窗样式，可能需要改用 :deep(...) 或切回非 scoped 模式。',
    });
    return `<style scoped>\n${safeCss}\n</style>`;
  }

  return `<style>\n${safeCss}\n</style>`;
}
