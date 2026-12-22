import type { ComponentSchema } from '@aigen-designer/types';

import type { Component } from 'vue';

import { pluginManager } from '@aigen-designer/manager';

import AttrInput from './AttrInput.vue';
import AttrNumber from './AttrNumber.vue';
import AttrSelect from './AttrSelect.vue';
import AttrSwitch from './AttrSwitch.vue';

export const LIGHT_ATTR_CONTROL_TYPES = new Set([
  'AigenField',
  'input',
  'number',
  'select',
  'switch',
]);

export interface ResolvedPropertyControl {
  bindModel: string;
  component: Component | null;
  controlProps: Record<string, any>;
  isLight: boolean;
}

function resolveLightComponent(schema: ComponentSchema): Component | null {
  const type = schema.type;
  if (!type || !LIGHT_ATTR_CONTROL_TYPES.has(type)) {
    return null;
  }

  // 默认值控件依赖当前选中组件的动态属性（如选项、多选、日期格式等），保留完整组件语义
  if (schema.field === 'props.defaultValue') {
    return null;
  }

  const rawProps = schema.props ?? {};

  if (type === 'select') {
    if (
      rawProps.mode === 'multiple' ||
      rawProps.mode === 'tags' ||
      rawProps.multiple === true ||
      rawProps.showSearch === true ||
      typeof rawProps.filterOption === 'function'
    ) {
      return null;
    }
    return AttrSelect;
  }

  if (type === 'input' || type === 'AigenField') {
    if (
      rawProps.dataSelector === true ||
      rawProps.showCount === true ||
      rawProps.type === 'textarea' ||
      schema.slots
    ) {
      return null;
    }
    return AttrInput;
  }

  if (type === 'number') {
    return AttrNumber;
  }

  if (type === 'switch') {
    return AttrSwitch;
  }

  return null;
}

/**
 * 构造直接传给属性控件的轻量 props，避免经由 AigenNode 的全量注入与代理计算
 */
export function buildDirectControlProps(
  schema: ComponentSchema,
  targetNode?: ComponentSchema | null,
  extraProps?: Record<string, any>,
): Record<string, any> {
  const rawProps = schema.props ?? {};
  const mergedProps: Record<string, any> = {
    ...rawProps,
    ...(schema.field === 'props.defaultValue' ? targetNode?.props : {}),
    ...extraProps,
  };

  // defaultValue 属于设计器初始化元属性（实际值经由 v-model 绑定），
  // 剥离后再透传给默认值编辑器，避免将字符串等元值泄漏进期望 Date/dayjs 的受控组件
  const {
    className: rawClassName,
    defaultValue: _designerDefaultValue,
    style,
    ...restProps
  } = mergedProps;
  const extraClasses: unknown[] = [];
  if (typeof rawClassName === 'string' && rawClassName.trim()) {
    extraClasses.push(rawClassName.trim());
  }
  if (mergedProps.hidden) {
    extraClasses.push('aigen-hidden');
  }
  if (mergedProps.readonly) {
    extraClasses.push('aigen-readonly');
  }

  return {
    ...restProps,
    ...(extraClasses.length > 0 ? { class: extraClasses } : {}),
    componentSchema: schema,
    disabled: Boolean(mergedProps.disabled),
    hidden: false,
    readonly: Boolean(mergedProps.readonly),
    style: style ?? {},
  };
}

/**
 * 解析属性控件组件、双向绑定字段与直传 props：
 * 常规基础控件直出轻量原生实现，复杂属性或专用编辑器直接挂载插件注册组件（不再套 AigenNode 外壳）
 */
export function resolvePropertyControl(
  schema: ComponentSchema,
  targetNode?: ComponentSchema | null,
  extraProps?: Record<string, any>,
): ResolvedPropertyControl {
  const lightComp = resolveLightComponent(schema);
  if (lightComp) {
    const rawProps = schema.props ?? {};
    const lightProps = extraProps ? { ...rawProps, ...extraProps } : rawProps;
    return {
      bindModel: 'modelValue',
      component: lightComp,
      controlProps: lightProps,
      isLight: true,
    };
  }

  const type = schema.type ?? '';
  const component = type
    ? (pluginManager.component.getResolved?.(type) ??
      pluginManager.component.get(type))
    : null;
  const bindModel =
    (type && pluginManager.component.getConfigByType?.(type)?.bindModel) ||
    'modelValue';

  return {
    bindModel,
    component: component as Component | null,
    controlProps: buildDirectControlProps(schema, targetNode, extraProps),
    isLight: false,
  };
}
