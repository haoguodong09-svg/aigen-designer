<script lang="ts" setup>
import type {
  AigenNodeInstance,
  ComponentSchema,
  FieldStateType,
} from '@aigen-designer/types';

import type { AsyncComponentLoader } from 'vue';

import {
  computed,
  defineComponent,
  getCurrentInstance,
  h,
  markRaw,
  onBeforeUnmount,
  provide,
  reactive,
  ref,
  renderSlot,
  shallowRef,
  useAttrs,
  useSlots,
  VNode,
  watch,
  watchEffect,
} from 'vue';

import {
  injectBuilderDisabled,
  injectBuilderReadonly,
  injectTableRowScope,
  NODE_ATTRS_KEY,
  useBuilderContext,
  useFieldPathPrefix,
  useFormItem,
  useFormName,
  usePageManager,
} from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';
import {
  capitalizeFirstLetter,
  compileAccessorFunction,
  createPropBindingScope,
  deepClone,
  deepCompareAndModify,
  deepEqual,
  getValueByPath,
  isAnyExpressionBinding,
  isJSFunctionValue,
  normalizeStyleObject,
  resolveDeepBoundValue,
  setValueByPath,
} from '@aigen-designer/utils';

import dynamicFormItem from './dynamicFormItem.vue';

interface AigenNodeProps {
  componentSchema: ComponentSchema;
  isProperty?: boolean;
  modelValue?: any;
  ruleField?: string[];
  showHiddenItems?: boolean;
}

defineOptions({
  name: 'AigenNode',
  // eslint-disable-next-line perfectionist/sort-objects
  inheritAttrs: false,
});

const props = withDefaults(defineProps<AigenNodeProps>(), {
  isProperty: false,
  modelValue: undefined,
  ruleField: () => [],
  showHiddenItems: false,
});

// 定义组件的事件
const emit = defineEmits(['update:modelValue', 'change']);

const nodeInstance = getCurrentInstance();

const isPropMode = props.isProperty;

// 表单formData数据
const { formData } = useFormItem();

const nodeSlots = useSlots();
const hasEditNodeSlot = computed(() => Boolean(nodeSlots['edit-node']));

const { fieldStateMap, slots } = useBuilderContext();
const disabled = injectBuilderDisabled();
const readonly = injectBuilderReadonly();
const tableRowScope = injectTableRowScope();
// 接收页面管理对象
const pageManager = usePageManager();
// 校验前缀字段
const fieldPathPrefix = useFieldPathPrefix();
// 所属表单名称（与校验前缀解耦，供 reactiveStateMap 等运行时作用域隔离）
const formName = useFormName();
const scopeName = computed(() => {
  const currentFormName = formName.value;
  if (currentFormName && currentFormName !== 'default') {
    return currentFormName;
  }
  if (fieldPathPrefix && fieldPathPrefix.length > 0) {
    return fieldPathPrefix.join('.');
  }
  return 'default';
});

// 内部schema数据：属性面板轻量模式跳过 deepClone 与 reactive 深层代理
const innerSchema = isPropMode
  ? null
  : reactive<ComponentSchema>(deepClone(props.componentSchema, true));

const activeSchema = computed<ComponentSchema>(() =>
  isPropMode ? props.componentSchema : (innerSchema as ComponentSchema),
);

// 获取组件原配置（提前至受控绑定解析之前，避免 no-use-before-define 与初始化 TDZ）
const getComponentConfig = computed(() => {
  const config = pluginManager.component.getComponentConfigByType(
    activeSchema.value.type,
  );
  // 组件配置为静态元数据（type/icon 等不可变字段），标记为 raw 避免不必要的响应式追踪
  return config ? markRaw(config) : null;
});

// 双向绑定Value
const innerValue = computed({
  get: getBindValue,
  set: handleUpdate,
});
// 设计模式模式下，添加字段后缀
if (!isPropMode) {
  syncDesignModeField();
}

// 记录上一次触发组件重建的关键字段，用于判断是否需要重新初始化组件
let prevInitKey = '';

/**
 * 生成组件重建关键字段标识。
 * type/field/slotName 变化需要重建组件实例，defaultValue 变化需要重新应用默认值。
 * @returns 重建标识字符串
 */
function getInitKey() {
  const schema = props.componentSchema;
  if (isPropMode) {
    return `${schema?.type ?? ''}|${schema?.slotName ?? ''}`;
  }
  let defaultValueKey = '';
  const defaultValue = schema?.props?.defaultValue;
  if (typeof defaultValue === 'object' && defaultValue !== null) {
    defaultValueKey = JSON.stringify(defaultValue);
  } else if (defaultValue !== undefined) {
    defaultValueKey = String(defaultValue);
  }
  return `${schema?.type ?? ''}|${schema?.field ?? ''}|${schema?.slotName ?? ''}|${defaultValueKey}`;
}

/**
 * 关键字段变化时重新初始化组件。
 * 普通 props 变化由 getProps 计算属性驱动重新渲染，无需重建组件实例。
 */
function maybeReinitComponent() {
  const key = getInitKey();
  if (key === prevInitKey) return;
  prevInitKey = key;
  initComponent();
}

if (isPropMode) {
  watch(getInitKey, maybeReinitComponent);
} else {
  // 监听 props.componentSchema 自身字段的变化，并同步更新内部schema数据。
  // 采用 targeted watch（仅监听当前节点自身字段），避免任意子节点变化时
  // 所有 AigenNode 实例同时触发 deepEqual + deepClone + deepCompareAndModify（O(n²×m)）；
  // children 的变化由递归模板（edit-node 插槽）自然处理，无需在此监听。
  watch(
    () => [
      props.componentSchema?.type,
      props.componentSchema?.field,
      props.componentSchema?.label,
      props.componentSchema?.props,
      props.componentSchema?.rules,
      props.componentSchema?.show,
      props.componentSchema?.on,
      props.componentSchema?.noFormItem,
      props.componentSchema?.slotName,
      props.componentSchema?.input,
      props.componentSchema?.slots
        ? Object.keys(props.componentSchema.slots).join(',')
        : '',
    ],
    () => {
      const componentSchema = props.componentSchema;
      // 深度比较对象属性值是否变更, 忽略 children 节点
      if (deepEqual(innerSchema!, componentSchema, ['children'])) {
        maybeReinitComponent();
        return;
      }
      deepCompareAndModify(innerSchema!, deepClone(componentSchema, false));
      syncDesignModeField();
      maybeReinitComponent();
    },
    {
      // 深度遍历限定在当前节点自身字段（props 对象等），而非整个 schema 子树
      deep: true,
    },
  );
}

/**
 * 解析组件显式声明的受控表达式绑定（props[bindModel] / props.value / props.modelValue）
 */
function getControlledBindExpr(): unknown {
  if (isPropMode || !innerSchema?.props) return undefined;
  const bindModel = getComponentConfig.value?.bindModel ?? 'modelValue';
  const rawProps = innerSchema.props;
  if (isAnyExpressionBinding(rawProps[bindModel])) {
    return rawProps[bindModel];
  }
  if (bindModel === 'value' && isAnyExpressionBinding(rawProps.modelValue)) {
    return rawProps.modelValue;
  }
  if (bindModel === 'modelValue' && isAnyExpressionBinding(rawProps.value)) {
    return rawProps.value;
  }
  return undefined;
}

/**
 * 获取表单项 数据
 */
function getBindValue() {
  if (isPropMode) {
    return props.modelValue;
  }
  if (props.modelValue !== undefined) {
    return props.modelValue;
  }
  const controlledExpr = getControlledBindExpr();
  if (controlledExpr !== undefined) {
    return resolvePropBinding(controlledExpr);
  }
  return getValueByPath(formData, innerSchema!.field ?? '');
}

/**
 * 同步设计态字段后缀。
 * - 设计态（非交互演练）：field 追加 `-design-mode`，避免污染运行时数据；
 * - 交互演练/渲染态：使用真实 field，保证字段联动条件与 $formData 能正确读取当前值。
 * 采用「先剥离再按需追加」的方式，支持设计态与演练模式来回切换。
 */
function syncDesignModeField() {
  if (!innerSchema || typeof innerSchema.field !== 'string') return;
  const baseField = innerSchema.field.replace(/-design-mode$/, '');
  const needSuffix =
    pageManager.isDesignMode.value &&
    pageManager.isInteractiveMode?.value !== true;
  innerSchema.field = needSuffix ? `${baseField}-design-mode` : baseField;
}

if (!isPropMode) {
  // 交互演练开关变化时，切换字段命名，保证联动规则读到同一份表单数据
  watch(
    () => [
      pageManager.isDesignMode.value,
      pageManager.isInteractiveMode?.value,
    ],
    () => syncDesignModeField(),
  );
}

// 传递额外的attrs
const attrs = useAttrs();
if (Object.keys(attrs).length > 0) {
  provide(NODE_ATTRS_KEY, attrs);
}

// 定义组件及组件props字段
const componentRef = shallowRef<any>(null);
const innerComponentRef = shallowRef<any>(null);
let mountedComponentVNode: null | VNode = null;
const checkPayload = ref<null | { message?: string; result?: boolean }>(null);

const fieldStateType = ref<FieldStateType | null>(null);
const fieldRequired = ref<boolean | null | undefined>(null);

if (!isPropMode) {
  const resolveCurrentFieldState = () => {
    const fieldName = innerSchema?.field;
    if (!fieldName) return undefined;
    const sn = scopeName.value;
    if (sn && sn !== 'default') {
      const scoped = fieldStateMap.value?.[`${sn}:${fieldName}`];
      if (scoped) return scoped;
    }
    return fieldStateMap.value?.[fieldName];
  };

  // 字段状态变化时更新 fieldStateType/fieldRequired。
  // 仅按当前节点自身字段 watch，fieldStateMap 重建但本节点状态对象未变时不触发，
  // 避免所有节点级联执行 condition（性能优化）。
  watch(
    resolveCurrentFieldState,
    (currentFieldState) => {
      if (!currentFieldState) {
        fieldStateType.value = null;
        fieldRequired.value = null;
        return;
      }

      const { condition, required, state } = currentFieldState;
      if (typeof condition === 'function') {
        // 条件型字段状态：值随表单数据变化，由下方 watchEffect 实时求值
        const matched = condition(formData);
        fieldStateType.value = matched ? state : null;
        fieldRequired.value = matched ? required : null;
      } else {
        fieldStateType.value = state;
        fieldRequired.value = required;
      }
    },
    {
      immediate: true,
    },
  );

  // 条件型字段状态依赖表单数据：仅存在 condition 的节点订阅 formData 变化，
  // 无规则节点不订阅数据变化，避免级联执行 condition（性能优化）。
  watchEffect(() => {
    const currentFieldState = resolveCurrentFieldState();
    if (
      !currentFieldState ||
      typeof currentFieldState.condition !== 'function'
    ) {
      return;
    }

    const matched = currentFieldState.condition(formData);
    fieldStateType.value = matched ? currentFieldState.state : null;
    fieldRequired.value = matched ? currentFieldState.required : null;
  });
}

// 新一代响应式规则派生状态（ReactiveRuleEngine）
const derivedState = isPropMode
  ? computed(() => undefined)
  : computed(() => {
      // 设计态非试运行模式下不应用响应式规则派生状态，避免条件未命中时的反向禁用/只读/隐藏干扰画布编辑
      if (
        pageManager.isDesignMode.value &&
        pageManager.isInteractiveMode?.value !== true
      ) {
        return undefined;
      }
      const map = pageManager.reactiveStateMap;
      if (!map) return undefined;
      const sn = scopeName.value || 'default';
      const isNamedScope = Boolean(
        scopeName.value && scopeName.value !== 'default',
      );
      if (isNamedScope) {
        return (
          (innerSchema!.field
            ? map[`${sn}:${innerSchema!.field}`]
            : undefined) ??
          (innerSchema!.id ? map[`${sn}:${innerSchema!.id}`] : undefined)
        );
      }
      return (
        (innerSchema!.field ? map[`${sn}:${innerSchema!.field}`] : undefined) ??
        (innerSchema!.id ? map[`${sn}:${innerSchema!.id}`] : undefined) ??
        (innerSchema!.field ? map[innerSchema!.field] : undefined) ??
        (innerSchema!.id ? map[innerSchema!.id] : undefined)
      );
    });

const show = isPropMode
  ? computed(() => props.componentSchema?.show !== false)
  : computed(() => {
      const schema = innerSchema!;
      // 交互演练模式：呈现真实联动结果，隐藏即隐藏，否则无法验证显隐规则
      if (pageManager.isInteractiveMode?.value === true) {
        if (derivedState.value?.hidden !== undefined) {
          return !derivedState.value.hidden;
        }
      } else if (props.showHiddenItems && pageManager.isDesignMode.value) {
        // 设计模式且 showHiddenItems 为 true 时显示隐藏组件，提供查看隐藏元素的能力
        return true;
      }

      // 新架构响应式规则派生状态优先（显隐）
      if (derivedState.value?.hidden !== undefined) {
        return !derivedState.value.hidden;
      }

      // 解析 props.hidden（支持布尔值、JSExpression 与公式表达式）
      const rawHidden = schema.props?.hidden;
      const staticHidden = isAnyExpressionBinding(rawHidden)
        ? Boolean(resolvePropBinding(rawHidden))
        : Boolean(rawHidden);
      // 派生显隐状态优先，防止 reactiveRules 设为显示时仍残留静态 .aigen-hidden class
      const resolvedHidden = derivedState.value?.hidden ?? staticHidden;

      // fieldStateType 属性优先级
      if (fieldStateType.value === 'WRITE') {
        return true;
      } else if (resolvedHidden || fieldStateType.value === 'HIDE') {
        return false;
      }

      // show 属性支持表达式绑定、boolean 或回调函数
      if (isAnyExpressionBinding(schema.show)) {
        return Boolean(resolvePropBinding(schema.show));
      }
      if (typeof schema.show === 'boolean') {
        return schema.show;
      }

      return schema.show?.({ values: formData }) ?? true;
    });

// 获取FormItemProps
const getFormItemProps = isPropMode
  ? computed<ComponentSchema>(() => props.componentSchema)
  : computed<ComponentSchema>(() => {
      const schema = innerSchema!;
      const derivedRequired = derivedState.value?.required;
      let rules =
        show.value &&
        schema.rules
          ?.map((rule) => {
            const processedRule = { ...rule };

            if (processedRule.required !== undefined) {
              // 必填项优先级：derivedState.required > fieldState.required > props.required > rules.required
              processedRule.required =
                derivedRequired ??
                fieldRequired.value ??
                schema.props?.required ??
                processedRule.required;
            }

            // 处理自定义验证器：支持函数、methods 方法名字符串与内联 JSFunction；
            // 若无法解析则丢弃整条规则，防止空壳 { message } 被 async-validator 按 string 类型误拒合法数字
            if (rule.validator) {
              if (typeof rule.validator === 'string') {
                const fn = pageManager.funcs.value[rule.validator];
                if (typeof fn === 'function') {
                  processedRule.validator = fn;
                } else {
                  console.warn(
                    `[Aigen:校验规则] 未找到名为 "${rule.validator}" 的页面方法，已跳过该校验规则`,
                  );
                  return null;
                }
              } else if (isJSFunctionValue(rule.validator)) {
                const runner = compileAccessorFunction(rule.validator.value);
                if (!runner) {
                  console.warn(
                    `[Aigen:校验规则] 字段 "${schema.field ?? schema.id ?? ''}" 的内联 JSFunction validator 编译失败，已跳过该校验规则`,
                  );
                  return null;
                }
                processedRule.validator = (
                  ruleArg: unknown,
                  valueArg: unknown,
                  callbackArg: (err?: Error | string) => void,
                ) => {
                  const result = runner(
                    {
                      formData: formData ?? {},
                      forms:
                        (pageManager.forms?.value as Record<string, unknown>) ??
                        {},
                      funcs: pageManager.funcs.value ?? {},
                      getVar: (key: string) => pageManager.getVar?.(key),
                      setVar: (key: string, val: unknown) =>
                        pageManager.setVar?.(key, val),
                      vars: pageManager.vars?.value ?? {},
                    },
                    ruleArg,
                    valueArg,
                    callbackArg,
                  );
                  if (
                    result &&
                    typeof (result as PromiseLike<unknown>).then === 'function'
                  ) {
                    return result;
                  }
                };
              } else if (typeof rule.validator !== 'function') {
                return null;
              }
            }

            return processedRule;
          })
          .filter((item): item is NonNullable<typeof item> => item !== null);

      const needsRequired =
        derivedRequired === undefined
          ? fieldRequired.value === true || schema.props?.required
          : derivedRequired;
      const hasRequiredRule =
        Array.isArray(rules) &&
        rules.some((rule) => rule.required !== undefined);

      if (needsRequired && !hasRequiredRule) {
        const rule = {
          message: '必填项',
          required: true,
          trigger: ['change', 'blur'],
        };
        if (rules) {
          rules.push(rule);
        } else {
          rules = [rule];
        }
      }

      // 获取校验字段
      let model: string | string[] | undefined = schema.field;

      if (props.ruleField && props.ruleField.length > 0) {
        // 设置为父级传入的校验字段
        model = props.ruleField;
      } else if (fieldPathPrefix && schema.field) {
        // 添加校验字段前缀
        model = deepClone(fieldPathPrefix) as [];
        model.push(schema.field);
      }

      const rawClassName = schema.props?.className;
      const resolvedClassName = isAnyExpressionBinding(rawClassName)
        ? resolvePropBinding(rawClassName)
        : rawClassName;
      const formItemClasses: unknown[] = [];
      if (attrs.class) formItemClasses.push(attrs.class);
      if (typeof resolvedClassName === 'string' && resolvedClassName.trim()) {
        formItemClasses.push(resolvedClassName.trim());
      }

      const rawHidden = schema.props?.hidden;
      const staticHidden = isAnyExpressionBinding(rawHidden)
        ? Boolean(resolvePropBinding(rawHidden))
        : Boolean(rawHidden);
      // 派生显隐状态优先，防止 reactiveRules 设为显示时仍残留静态 .aigen-hidden class
      const resolvedHidden = derivedState.value?.hidden ?? staticHidden;

      const rawStyle = schema.props?.style;
      const resolvedStyle = isAnyExpressionBinding(rawStyle)
        ? resolvePropBinding(rawStyle)
        : rawStyle;
      const style = normalizeStyleObject(resolvedStyle);
      const resolvedLabel = isAnyExpressionBinding(schema.label)
        ? resolvePropBinding(schema.label)
        : schema.label;
      const formItemProps = {
        ...schema,
        ...attrs,
        ...(formItemClasses.length > 0 ? { class: formItemClasses } : {}),
        field: model,
        label: resolvedLabel,
        ...(schema.props
          ? { props: { ...schema.props, hidden: resolvedHidden } }
          : {}),
        rule: rules,
        rules,
        style: {
          ...style,
        },
      } as ComponentSchema;

      // 移除元素只读属性 children
      if (formItemProps.children) {
        delete formItemProps.children;
      }
      return formItemProps;
    });

const hasFormItem = computed(() => {
  if (isPropMode) return false;
  // 表格单元格插槽内的可编辑输入控件不应包裹外层 FormItem，避免撑乱单元格且注册为父表单字段
  if (tableRowScope?.value) return false;
  return (
    innerSchema!.noFormItem !== true &&
    getComponentConfig.value?.defaultSchema.input
  );
});

function resolvePropBinding(val: unknown): unknown {
  const rowCtx = tableRowScope?.value;
  const formsMap = (pageManager.forms?.value as Record<string, unknown>) ?? {};
  return resolveDeepBoundValue(
    val,
    createPropBindingScope({
      $forms: formsMap,
      formData,
      forms: formsMap,
      funcs: pageManager.funcs.value,
      record: rowCtx?.record,
      row: rowCtx?.row,
      rowIndex: rowCtx?.rowIndex,
      state: pageManager,
      text: rowCtx?.text,
      vars: pageManager.vars.value,
    }),
  );
}

// 获取组件props数据
const bindModelName = computed(
  () => getComponentConfig.value?.bindModel ?? 'modelValue',
);

const getProps = isPropMode
  ? computed(() => {
      const schema = activeSchema.value;
      const rawProps = schema.props ?? {};
      const { className: rawClassName, style, ...restProps } = rawProps;
      const {
        isProperty: _isProperty,
        ruleField: _ruleField,
        showHiddenItems: _showHiddenItems,
        ...forwardedProps
      } = props;
      const extraClasses: unknown[] = [];
      if (attrs.class) extraClasses.push(attrs.class);
      if (typeof rawClassName === 'string' && rawClassName.trim()) {
        extraClasses.push(rawClassName.trim());
      }
      if (rawProps.hidden) extraClasses.push('aigen-hidden');
      if (rawProps.readonly) extraClasses.push('aigen-readonly');

      return {
        ...forwardedProps,
        ...attrs,
        ...restProps,
        ...(extraClasses.length > 0 ? { class: extraClasses } : {}),
        componentSchema: schema,
        disabled: Boolean(rawProps.disabled ?? attrs.disabled),
        readonly: Boolean(rawProps.readonly ?? attrs.readonly),
        style: normalizeStyleObject(style),
      };
    })
  : computed(() => {
      const schema = innerSchema!;
      const onEvent: { [type: string]: Function } = {};
      if (
        !pageManager.isDesignMode.value ||
        pageManager.isInteractiveMode?.value
      ) {
        // 渲染模式或交互演练模拟模式下挂载事件
        schema.on &&
          Object.keys(schema.on).forEach((item) => {
            onEvent[`on${capitalizeFirstLetter(item)}`] = (
              ...args: unknown[]
            ) => {
              const rowCtx = tableRowScope?.value;
              return pageManager.doActions(
                schema.on![item],
                scopeName.value,
                ...(rowCtx ? [...args, rowCtx] : args),
              );
            };
          });
      }

      // 递归解析属性中的 JSExpression / 公式绑定（写时复制，无绑定子树保持原引用；className 合并到 class，避免覆盖 el.className）
      const rawProps = schema.props ?? {};
      const resolvedProps: Record<string, any> = {};
      let customClassName: string | undefined;
      let hasBoundProp = false;
      for (const key of Object.keys(rawProps)) {
        const val = rawProps[key];
        const resolved = resolvePropBinding(val);
        if (resolved !== val) {
          hasBoundProp = true;
        }
        if (key === 'className') {
          if (typeof resolved === 'string' && resolved.trim()) {
            customClassName = resolved.trim();
          }
        } else {
          resolvedProps[key] = resolved;
        }
      }

      const hasBoundLabel = isAnyExpressionBinding(schema.label);
      const resolvedSchemaLabel = hasBoundLabel
        ? resolvePropBinding(schema.label)
        : schema.label;

      const resolvedComponentSchema =
        hasBoundProp || hasBoundLabel
          ? {
              ...schema,
              ...(hasBoundLabel ? { label: resolvedSchemaLabel } : {}),
              ...(hasBoundProp
                ? {
                    props: {
                      ...resolvedProps,
                      ...(customClassName === undefined
                        ? {}
                        : { className: customClassName }),
                    },
                  }
                : {}),
            }
          : schema;

      const useFormItemWrapper =
        hasFormItem.value && schema.noFormItem !== true;
      const style = normalizeStyleObject(resolvedProps.style);
      const finalStyle = useFormItemWrapper
        ? Object.fromEntries(
            (['height'] as const)
              .filter((k) => style[k] !== undefined && style[k] !== null)
              .map((k) => [k, style[k]]),
          )
        : style;
      const resolvedReadonly =
        fieldStateType.value !== 'WRITE' &&
        (derivedState.value?.readonly === undefined
          ? fieldStateType.value === 'READ' ||
            readonly.value ||
            resolvedProps.readonly
          : derivedState.value.readonly);

      const extraClasses: unknown[] = [];
      if (!useFormItemWrapper && attrs.class) extraClasses.push(attrs.class);
      if (!useFormItemWrapper && customClassName)
        extraClasses.push(customClassName);
      if (
        !useFormItemWrapper &&
        (derivedState.value?.hidden ?? Boolean(resolvedProps.hidden))
      ) {
        extraClasses.push('aigen-hidden');
      }
      if (resolvedReadonly) extraClasses.push('aigen-readonly');

      // defaultValue 属于设计器初始化元属性（由 node.vue 统一写入 innerValue/formData），
      // 剥离后再透传，避免污染原生受控组件（如 Element Plus DatePicker 期望 Date 而非字符串）
      const { defaultValue: _designerDefaultValue, ...runtimeProps } =
        resolvedProps;
      const {
        isProperty: _isProperty,
        ruleField: _ruleField,
        showHiddenItems: _showHiddenItems,
        ...forwardedProps
      } = props;

      return {
        ...forwardedProps,
        ...(useFormItemWrapper ? {} : attrs),
        ...runtimeProps,
        ...(extraClasses.length > 0 ? { class: extraClasses } : {}),
        componentSchema: resolvedComponentSchema,
        disabled:
          fieldStateType.value !== 'WRITE' &&
          (derivedState.value?.disabled === undefined
            ? fieldStateType.value === 'DISABLED' ||
              disabled.value ||
              resolvedProps.disabled
            : derivedState.value.disabled),
        readonly: resolvedReadonly,
        ...(derivedState.value?.options === undefined
          ? {}
          : { options: derivedState.value.options }),
        style: finalStyle,
        ...onEvent,
      };
    });

function handleCheck(payload: { message?: string; result?: boolean }) {
  checkPayload.value = payload;
}

// 解析真实组件实例（穿透 AsyncComponentWrapper 获取已解析的子组件实例）
function resolveTargetComponentInstance(vNode?: null | VNode): {
  instance: AigenNodeInstance;
  isShell: boolean;
} {
  let comp: any = vNode?.component ?? null;
  let isShell = !vNode;
  if (comp?.type?.name === 'AsyncComponentWrapper') {
    const inner = comp.subTree?.component;
    if (
      inner &&
      inner.type?.name !== 'AigenControlSkeleton' &&
      inner.type?.name !== 'AigenBaseLoader' &&
      inner.type?.name !== 'AigenPanelSkeleton'
    ) {
      comp = inner;
      isShell = false;
    } else {
      isShell = true;
    }
  }
  return {
    instance: (comp ?? nodeInstance) as AigenNodeInstance,
    isShell,
  };
}

// 添加组件实例
function handleAddComponentInstance(vNode?: VNode) {
  if (isPropMode || !innerSchema) return;
  if (vNode) {
    mountedComponentVNode = vNode;
  }
  if (show.value) {
    // 组件实例不存在时，标记成待加载项，存在时，移除待加载项
    (vNode ? pageManager.mountMonitor.pop : pageManager.mountMonitor.push)(
      innerSchema.id as string,
    );
  }

  const { instance, isShell } = resolveTargetComponentInstance(vNode);
  if (!innerSchema.id || !instance) {
    return;
  }

  // 确保 instance.exposed 对象存在
  instance.exposed ??= {};

  // 标记 setup 早期/异步加载态壳实例，供 SafeComponentProxy 区分于真实已挂载子组件
  if (isShell) {
    (instance as any).__isShellInstance = true;
    (instance.exposed as any).__isShellInstance = true;
  } else {
    delete (instance as any).__isShellInstance;
    delete (instance.exposed as any).__isShellInstance;
  }

  // 输入组件统一注入 setValue / getValue / reset / clear 方法
  if (innerSchema.input) {
    instance.exposed.setValue = handleUpdate;
    instance.exposed.getValue = getBindValue;
    if (typeof instance.exposed.reset !== 'function') {
      instance.exposed.reset = () => {
        const defaultVal = innerSchema.props?.defaultValue;
        handleUpdate(
          defaultVal === undefined ? undefined : deepClone(defaultVal),
        );
      };
    }
    instance.exposed.clear = () => {
      handleUpdate(undefined);
    };
  }

  instance.exposed.schema = innerSchema;

  // 添加属性设置方法
  instance.exposed.setAttr = (key: string, value: any) => {
    // 确保 props 属性对象存在
    innerSchema.props ??= {};
    const prev = innerSchema.props[key];
    innerSchema.props[key] = value;

    // 同步到响应式状态字典，保持双向对齐（命名表单作用域严格隔离，不写裸键）
    if (pageManager.reactiveStateMap) {
      const sn = scopeName.value || 'default';
      const isNamedScope = Boolean(
        scopeName.value && scopeName.value !== 'default',
      );
      const keys = isNamedScope
        ? [`${sn}:${innerSchema.id}`]
        : [`${sn}:${innerSchema.id}`, innerSchema.id as string];
      if (innerSchema.field) {
        keys.push(`${sn}:${innerSchema.field}`);
        if (!isNamedScope) {
          keys.push(innerSchema.field);
        }
      }
      for (const k of keys) {
        if (!pageManager.reactiveStateMap[k]) {
          pageManager.reactiveStateMap[k] = {};
        }
        pageManager.reactiveStateMap[k][key] = value;
      }
    }

    // 初始化类属性 defaultValue：组件受控渲染（v-model 绑定 innerValue）下
    // 仅修改 props 不会生效（antd/elementPlus 的 defaultValue 只用于
    // 非受控初始化），此处立即把新值应用为当前表单值（isInit=true 不触发 formChange 钩子）
    if (key === 'defaultValue' && value !== prev) {
      handleUpdate(value, true);
    }

    return innerSchema.props[key];
  };

  // 添加获取设置方法
  instance.exposed.getAttr = (key: string) => {
    return innerSchema.props?.[key];
  };

  pageManager.addComponentInstance(innerSchema.id, instance, scopeName.value);
}

// 异步组件首次加载解析完成后，Vue 会将 ref 转发到真实子组件，此处同步重注册真实实例以保留其 defineExpose 方法（如 open/focus/validate）
if (!isPropMode) {
  watch(
    innerComponentRef,
    (exposed) => {
      if (!exposed || !mountedComponentVNode) return;
      handleAddComponentInstance(mountedComponentVNode);
    },
    { flush: 'post' },
  );
}

/**
 * 移除组件实例
 */
function handleVnodeUnmounted() {
  mountedComponentVNode = null;
  if (isPropMode || !innerSchema) return;
  if (innerSchema.id) {
    // 移除实例 及 formItem实例
    pageManager.removeComponentInstance(innerSchema.id, scopeName.value);
    if (
      getComponentConfig.value?.defaultSchema.input &&
      innerSchema.noFormItem !== true
    ) {
      pageManager.removeComponentInstance(`${innerSchema.id}_formItem`);
    }
  }
}

/**
 * 初始化组件
 */
async function initComponent() {
  const schema = activeSchema.value;
  if (!isPropMode) {
    // 如果存在默认值，且当前非受控表达式绑定/非表格行插槽，则在初始化后写入默认值
    if (
      schema.props?.defaultValue !== undefined &&
      getControlledBindExpr() === undefined &&
      !tableRowScope?.value
    ) {
      const existingValue = schema.field
        ? getValueByPath(formData, schema.field)
        : undefined;
      const defaultValue = pageManager.isDesignMode.value
        ? schema.props?.defaultValue
        : (existingValue ?? schema.props?.defaultValue);

      handleUpdate(deepClone(defaultValue), true);
    }

    if (pluginManager.hook.getCount('nodeRender') > 0) {
      await pluginManager.hook.execute('nodeRender', schema);
    }
  }

  // 组件为slot类型时
  if (schema.type === 'slot') {
    const slotName = schema.slotName || 'default';

    componentRef.value = defineComponent({
      setup() {
        return () => {
          if (slots[slotName]) {
            return renderSlot(slots, slotName, {
              componentSchema: schema,
              model: formData,
            });
          }
          return h(
            'div',
            { class: 'aigen-slot-placeholder' },
            `插槽：${slotName}`,
          );
        };
      },
    });

    return;
  }

  // 优先同步命中预加载缓存，完全跳过 AsyncComponentWrapper 与 AigenBaseLoader
  const resolved = pluginManager.component.getResolved?.(schema.type);
  if (resolved) {
    componentRef.value = resolved;
    return;
  }

  // 内置组件
  const cmp = pluginManager.component.get(schema.type);
  // 内部不存在组件
  if (!cmp) {
    console.error(`组件${schema.type}未注册`);
    if (!isPropMode) {
      pageManager.mountMonitor.pop(schema.id as string);
    }
    return;
  }

  // 如果数据项为函数，则判定为懒加载组件
  if (typeof cmp === 'function') {
    const res = await (cmp as AsyncComponentLoader)();
    componentRef.value = res.default ?? res;
  } else {
    // 否则为预加载组件
    componentRef.value = cmp;
  }
}

/**
 * 通过函数更新值
 * @param value value值
 * @param isInit 是否初始化
 */
function handleUpdate(value: any, isInit?: boolean) {
  const oldValue = getBindValue();
  // 值相同时,无需重复更新数据
  if (value === oldValue) {
    return;
  }
  const skipFormWrite =
    getControlledBindExpr() !== undefined || Boolean(tableRowScope?.value);
  if (!isPropMode && innerSchema?.field && !skipFormWrite) {
    setValueByPath(formData, innerSchema.field, value);
    // 触发formChange钩子
    if (!isInit) {
      pageManager.hook.execute('formChange', {
        field: innerSchema.field,
        formData,
        value,
      });
    }
  }
  emit('update:modelValue', value);
  emit('change', value);
}

// 组件实例重建由上面 targeted watch 内的 maybeReinitComponent 驱动：
// 以关键字段（type/field/slotName/defaultValue）替代 innerSchema 的 JSON.stringify
// 序列化检测，避免每次变化都对整棵 schema 做 O(n×m) 的序列化比较。

// 初始化组件（type/field/slotName/defaultValue 变化时由 maybeReinitComponent 驱动重建）
maybeReinitComponent();

// 添加组件实例
if (!isPropMode) {
  handleAddComponentInstance();
}

// 过滤保留插槽名（避免与 node / edit-node 冲突），用于动态转发具名插槽；
// 运行态跳过空数组插槽（避免 slots: { footer: [] } 吞掉 Modal/Card/Table 默认 UI），
// 设计态（非交互演练）保留空数组插槽以渲染拖入占位区
const namedSlots = isPropMode
  ? computed(() => undefined)
  : computed(() => {
      const rawSlots = innerSchema?.slots;
      if (!rawSlots) return undefined;
      const keepEmptySlots =
        pageManager.isDesignMode.value &&
        pageManager.isInteractiveMode?.value !== true;
      const result: Record<string, ComponentSchema[]> = {};
      for (const [key, val] of Object.entries(rawSlots)) {
        if (
          key !== 'node' &&
          key !== 'edit-node' &&
          Array.isArray(val) &&
          (keepEmptySlots || val.length > 0)
        ) {
          result[key] = val;
        }
      }
      return Object.keys(result).length > 0 ? result : undefined;
    });

// 组件卸载时移除组件实例
if (!isPropMode) {
  onBeforeUnmount(handleVnodeUnmounted);
}
</script>
<template>
  <component
    v-if="props.isProperty && componentRef && show"
    :is="componentRef"
    v-bind="getProps"
    v-model:[bindModelName]="innerValue"
  />
  <dynamicFormItem
    v-else-if="componentRef && show"
    :check-payload="checkPayload"
    :has-form-item="hasFormItem"
    :form-item-props="getFormItemProps"
  >
    <component
      :is="componentRef"
      ref="innerComponentRef"
      :data-aigen-id="
        hasFormItem && innerSchema?.noFormItem !== true
          ? undefined
          : props.componentSchema?.id
      "
      v-bind="getProps"
      v-model:[bindModelName]="innerValue"
      @check="handleCheck"
      @vue:mounted="handleAddComponentInstance"
    >
      <!-- 嵌套组件递归 start -->
      <!-- 渲染子组件 start -->
      <template #node="data">
        <AigenNode v-bind="data" />
      </template>
      <!-- 渲染子组件 end -->
      <!-- 渲染布局设计子组件列表 start -->
      <template v-if="hasEditNodeSlot" #edit-node>
        <slot name="edit-node"></slot>
      </template>
      <!-- 渲染布局设计子组件列表 end -->
      <!-- 动态转发具名插槽 start -->
      <template
        v-for="(slotSchemas, sName) in namedSlots"
        :key="sName"
        #[sName]="slotScope"
      >
        <slot :name="String(sName)" v-bind="slotScope ?? {}">
          <AigenNode
            v-for="subSchema in slotSchemas"
            :key="subSchema.id"
            :component-schema="subSchema"
          />
        </slot>
      </template>
      <!-- 动态转发具名插槽 end -->
    </component>
  </dynamicFormItem>
</template>
