import type { ComputedRef, InjectionKey } from 'vue';

import { inject, provide } from 'vue';

export interface TableRowScope {
  record: Record<string, unknown>;
  row: Record<string, unknown>;
  rowIndex: number;
  text: unknown;
}

export const TABLE_ROW_SCOPE_KEY: InjectionKey<ComputedRef<TableRowScope>> =
  Symbol('tableRowScope');

/**
 * 在表格列自定义插槽运行态提供当前行数据作用域
 */
export function provideTableRowScope(scope: ComputedRef<TableRowScope>): void {
  provide(TABLE_ROW_SCOPE_KEY, scope);
}

/**
 * 在节点渲染时注入外层表格行数据作用域（若不在表格插槽内则返回 null）
 */
export function injectTableRowScope(): ComputedRef<TableRowScope> | null {
  return inject<ComputedRef<TableRowScope> | null>(TABLE_ROW_SCOPE_KEY, null);
}
