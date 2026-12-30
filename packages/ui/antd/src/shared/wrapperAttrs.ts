const INTERNAL_WRAPPER_ATTR_KEYS = new Set([
  'bind-model',
  'bindModel',
  'component-schema',
  'componentSchema',
  'hidden',
  'is-property',
  'isProperty',
  'rule-field',
  'ruleField',
  'show-hidden-items',
  'showHiddenItems',
]);

/**
 * 仅提取适合挂载到外层包装容器（如 <div>）的基础 DOM 布局属性，
 * 避免 action / headers / prefix / title / componentSchema / bindModel 等业务或内部属性泄漏到原生元素。
 */
export function pickRootAttrs(attrs: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const key of ['class', 'data-aigen-id', 'id', 'style'] as const) {
    if (attrs[key] !== undefined) {
      result[key] = attrs[key];
    }
  }
  return result;
}

/**
 * 过滤 Aigen 设计器内部元属性及指定排除键，供 inheritAttrs: false 包装组件向底层 UI 库组件安全透传 attrs。
 */
export function stripInternalWrapperAttrs(
  attrs: Record<string, any>,
  extraExclude?: Iterable<string>,
): Record<string, any> {
  const extraSet = extraExclude ? new Set(extraExclude) : undefined;
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (INTERNAL_WRAPPER_ATTR_KEYS.has(key) || extraSet?.has(key)) {
      continue;
    }
    result[key] = value;
  }
  return result;
}
