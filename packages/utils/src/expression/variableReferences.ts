import type { PageSchema } from '@aigen-designer/types';

/**
 * 页面状态变量引用统计（设计态）。
 *
 * 引用来源覆盖双协议表达式字符串：
 * - `{ type: 'JSExpression', value }`：节点 props / show / 事件动作 / 其它变量的表达式初值
 * - `{ type: 'JSFunction', value }`：访问器 getter/setter 及自定义动作函数源码
 * - `{ __isExpression__: true, content }`：公式内容（`$vars.` 上下文）
 * 以及页面级 `methods` 中的函数源码文本。
 */

/** 匹配 `vars.name` / `$vars.name`（词边界，排除 `ctx.vars.` 一类成员访问误报） */
function createVarNamePattern(name: string): RegExp {
  const escaped = name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(`(?<![\\w$.])(?:\\$?vars)\\.${escaped}\\b`, 'g');
}

/** 判断文本是否引用指定变量 */
export function matchVariableUsage(text: string, name: string): boolean {
  return createVarNamePattern(name).test(text);
}

/** 深度收集任意结构中的表达式/公式/函数源码字符串（命中协议即停止下钻） */
function collectExpressionTexts(node: unknown, out: string[]): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectExpressionTexts(item, out);
    }
    return;
  }
  if (!node || typeof node !== 'object') {
    return;
  }
  const record = node as Record<string, unknown>;
  if (
    (record.type === 'JSExpression' || record.type === 'JSFunction') &&
    typeof record.value === 'string'
  ) {
    out.push(record.value);
    return;
  }
  if (record.__isExpression__ && typeof record.content === 'string') {
    out.push(record.content);
    return;
  }
  for (const key in record) {
    collectExpressionTexts(record[key], out);
  }
}

/**
 * 统计每个页面变量被引用的处数（一处绑定/公式/函数源码记 1 处）。
 * 变量自身的初值/访问器中的自引用不计入。
 */
export function countAllVariableRefs(
  pageSchema: PageSchema,
): Record<string, number> {
  const names = Object.keys(pageSchema.vars ?? {});
  if (!names.length) {
    return {};
  }

  const sources: string[] = [];
  collectExpressionTexts(pageSchema.schemas ?? [], sources);
  collectExpressionTexts(pageSchema.reactiveRules ?? [], sources);
  for (const method of Object.values(pageSchema.methods ?? {})) {
    if (method && typeof method.value === 'string' && method.value) {
      sources.push(method.value);
    }
  }

  const counts: Record<string, number> = {};
  for (const name of names) {
    counts[name] = 0;
  }

  for (const text of sources) {
    for (const name of names) {
      const pattern = createVarNamePattern(name);
      pattern.lastIndex = 0;
      if (pattern.test(text)) {
        counts[name] += 1;
      }
    }
  }

  // 变量定义（表达式初值 / getter、setter）中引用的其它变量也计入
  for (const [selfName, varValue] of Object.entries(pageSchema.vars ?? {})) {
    const own: string[] = [];
    collectExpressionTexts(varValue, own);
    for (const text of own) {
      for (const name of names) {
        if (name === selfName) {
          continue;
        }
        const pattern = createVarNamePattern(name);
        pattern.lastIndex = 0;
        if (pattern.test(text)) {
          counts[name] += 1;
        }
      }
    }
  }

  return counts;
}

/**
 * 统计单个变量被引用的处数
 */
export function countVariableRefs(
  pageSchema: PageSchema,
  name: string,
): number {
  return countAllVariableRefs(pageSchema)[name] ?? 0;
}
