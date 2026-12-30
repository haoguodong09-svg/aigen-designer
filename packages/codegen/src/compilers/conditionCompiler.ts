import type { ConditionGroup } from '@aigen-designer/types';

import type { SfcBuildContext } from '../core/sfcBuildContext';

import { buildOptionalMemberAccess, toJsLiteral } from '../core/naming';

interface ConditionItem {
  field: string;
  operator:
    | '!='
    | '<'
    | '<='
    | '=='
    | '>'
    | '>='
    | 'contains'
    | 'empty'
    | 'in'
    | 'notEmpty';
  value?: unknown;
}

function isConditionGroup(item: unknown): item is ConditionGroup {
  return (
    typeof item === 'object' &&
    item !== null &&
    'logic' in item &&
    'items' in item
  );
}

function compileRootLookup(
  clean: string,
  rootName: string,
  targetIdent: string,
): null | string {
  if (clean === rootName) {
    return targetIdent;
  }
  if (clean.startsWith(`${rootName}.`)) {
    return buildOptionalMemberAccess(
      targetIdent,
      clean.slice(rootName.length + 1),
    );
  }
  if (clean.startsWith(`${rootName}[`)) {
    return buildOptionalMemberAccess(targetIdent, clean.slice(rootName.length));
  }
  return null;
}

/**
 * 与 packages/utils/src/common/condition.ts 的 resolveConditionValue 保持完全一致的变量寻址优先级：
 * 1. 显式管线/事件根：$prev/prev -> $prev；$steps/steps -> $steps；$event/event -> $event
 * 2. 显式前缀 $vars./vars. -> vars；$formData./formData. -> formDataVar；$forms./forms. -> forms
 * 3. 若 <formName>.<subPath> 命中已声明的具名表单 -> forms.<formName>.<subPath>
 * 4. 无前缀 -> 优先读取 formDataVar，仅当 !== undefined 时遮蔽 vars
 */
function buildVarsLookup(sfcCtx: SfcBuildContext, subPath: string): string {
  const trimmed = subPath.trim();
  if (trimmed) {
    const headMatch = /^[a-z_$][\w$]*/i.exec(trimmed);
    if (headMatch && sfcCtx.computedVarNames.has(headMatch[0])) {
      const head = headMatch[0];
      const rest = trimmed.slice(head.length);
      if (!rest) return `${head}.value`;
      if (rest.startsWith('.')) {
        return buildOptionalMemberAccess(`${head}.value`, rest.slice(1));
      }
      if (rest.startsWith('[')) {
        return buildOptionalMemberAccess(`${head}.value`, rest);
      }
    }
  }
  sfcCtx.usedContextBindings.add('vars');
  return buildOptionalMemberAccess('vars', trimmed);
}

function compileFieldLookup(
  field: string,
  sfcCtx: SfcBuildContext,
  formDataVar: string,
): string {
  const clean = String(field || '').trim();
  if (!clean) return 'undefined';

  for (const [root, target] of [
    ['$prev', '$prev'],
    ['prev', '$prev'],
    ['$steps', '$steps'],
    ['steps', '$steps'],
    ['$event', '$event'],
    ['event', '$event'],
  ] as const) {
    const matched = compileRootLookup(clean, root, target);
    if (matched !== null) return matched;
  }

  if (clean === '$vars' || clean === 'vars') {
    return buildVarsLookup(sfcCtx, '');
  }
  if (clean.startsWith('$vars.')) {
    return buildVarsLookup(sfcCtx, clean.slice(6));
  }
  if (clean.startsWith('vars.')) {
    return buildVarsLookup(sfcCtx, clean.slice(5));
  }
  if (clean.startsWith('$formData.')) {
    return buildOptionalMemberAccess(formDataVar, clean.slice(10));
  }
  if (clean.startsWith('formData.')) {
    return buildOptionalMemberAccess(formDataVar, clean.slice(9));
  }
  if (clean.startsWith('$forms.')) {
    return buildOptionalMemberAccess('forms', clean.slice(7));
  }
  if (clean.startsWith('forms.')) {
    return buildOptionalMemberAccess('forms', clean.slice(6));
  }

  const dotIdx = clean.indexOf('.');
  if (dotIdx > 0) {
    const maybeForm = clean.slice(0, dotIdx);
    const subPath = clean.slice(dotIdx + 1);
    if (
      subPath &&
      sfcCtx.ir.formScopes.has(maybeForm) &&
      maybeForm !== 'default'
    ) {
      return buildOptionalMemberAccess(
        buildOptionalMemberAccess('forms', maybeForm),
        subPath,
      );
    }
  }

  const formAccess = buildOptionalMemberAccess(formDataVar, clean);
  const varAccess = buildVarsLookup(sfcCtx, clean);
  return `(${formAccess} !== undefined ? ${formAccess} : ${varAccess})`;
}

function compileConditionItem(
  item: ConditionItem,
  sfcCtx: SfcBuildContext,
  formDataVar: string,
): string {
  const actual = compileFieldLookup(item.field, sfcCtx, formDataVar);
  const valLit = toJsLiteral(item.value);

  switch (item.operator) {
    case '!=': {
      return `(${actual} != ${valLit})`;
    }
    case '<':
    case '<=':
    case '>':
    case '>=': {
      // 与 condition.ts evaluateItem 保持一致：同时支持数字与 ISO 日期/字符串比较
      if (sfcCtx.lang === 'ts') {
        return `((${actual} as any) ${item.operator} (${valLit} as any))`;
      }
      return `(${actual} ${item.operator} ${valLit})`;
    }
    case '==': {
      // 保持运行时宽松相等语义（表单控件字符串与数字配置比较）
      return `(${actual} == ${valLit})`;
    }
    case 'contains': {
      sfcCtx.usesConditionHelpers.add('_containsValue');
      return `_containsValue(${actual}, ${valLit})`;
    }
    case 'empty': {
      sfcCtx.usesConditionHelpers.add('_isEmpty');
      return `_isEmpty(${actual})`;
    }
    case 'in': {
      sfcCtx.usesConditionHelpers.add('_inList');
      return `_inList(${actual}, ${valLit})`;
    }
    case 'notEmpty': {
      sfcCtx.usesConditionHelpers.add('_isEmpty');
      return `!_isEmpty(${actual})`;
    }
    default: {
      sfcCtx.addDiagnostic({
        code: 'UNKNOWN_CONDITION_OPERATOR',
        level: 'warning',
        message: `条件包含未知运算符 "${String(item.operator)}"，已按 false 处理`,
      });
      return 'false';
    }
  }
}

/**
 * 将 ConditionGroup 编译为行为等价的纯 JS 布尔表达式
 */
export function compileConditionGroup(
  condition: ConditionGroup | null | undefined,
  sfcCtx: SfcBuildContext,
  formDataVar = 'formData',
): string {
  if (!condition) return 'true';
  if (!Array.isArray(condition.items)) return 'false';
  if (condition.items.length === 0) {
    return condition.logic === 'AND' ? 'true' : 'false';
  }

  const parts = condition.items.map((item) =>
    isConditionGroup(item)
      ? compileConditionGroup(item, sfcCtx, formDataVar)
      : compileConditionItem(item, sfcCtx, formDataVar),
  );
  const joiner = condition.logic === 'OR' ? ' || ' : ' && ';
  return parts.length === 1 ? parts[0] : `(${parts.join(joiner)})`;
}

/**
 * 按需输出条件求值辅助函数（零外部依赖，严格对齐 condition.ts）
 */
export function emitConditionHelpers(sfcCtx: SfcBuildContext): string {
  const blocks: string[] = [];
  const isTs = sfcCtx.lang === 'ts';

  if (sfcCtx.usesConditionHelpers.has('_isEmpty')) {
    blocks.push(
      isTs
        ? `function _isEmpty(val: unknown): boolean {\n  return val === undefined || val === null || val === '' || (Array.isArray(val) && val.length === 0);\n}`
        : `function _isEmpty(val) {\n  return val === undefined || val === null || val === '' || (Array.isArray(val) && val.length === 0);\n}`,
    );
  }
  if (sfcCtx.usesConditionHelpers.has('_containsValue')) {
    blocks.push(
      isTs
        ? `function _containsValue(actual: unknown, target: unknown): boolean {\n  if (Array.isArray(actual)) {\n    const candidates = Array.isArray(target) ? target : [target];\n    return candidates.some((item) => actual.includes(item));\n  }\n  if (typeof actual === 'string') {\n    return actual.includes(String(target ?? ''));\n  }\n  return false;\n}`
        : `function _containsValue(actual, target) {\n  if (Array.isArray(actual)) {\n    const candidates = Array.isArray(target) ? target : [target];\n    return candidates.some((item) => actual.includes(item));\n  }\n  if (typeof actual === 'string') {\n    return actual.includes(String(target ?? ''));\n  }\n  return false;\n}`,
    );
  }
  if (sfcCtx.usesConditionHelpers.has('_inList')) {
    blocks.push(
      isTs
        ? `function _inList(actual: unknown, expected: unknown): boolean {\n  const list = Array.isArray(expected)\n    ? expected\n    : typeof expected === 'string'\n      ? expected.split(',').map((item) => item.trim())\n      : [];\n  if (Array.isArray(actual)) {\n    return actual.some((item) => list.includes(item));\n  }\n  return list.includes(actual);\n}`
        : `function _inList(actual, expected) {\n  const list = Array.isArray(expected)\n    ? expected\n    : typeof expected === 'string'\n      ? expected.split(',').map((item) => item.trim())\n      : [];\n  if (Array.isArray(actual)) {\n    return actual.some((item) => list.includes(item));\n  }\n  return list.includes(actual);\n}`,
    );
  }

  return blocks.join('\n\n');
}
