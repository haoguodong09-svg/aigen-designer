import type {
  ComponentDerivedState,
  ComponentSchema,
  PageSchema,
  ReactiveRule,
} from '@aigen-designer/types';

import { effectScope, reactive, watch } from 'vue';

import {
  deepClone,
  deepEqual,
  evaluateCondition,
  FormulaEngine,
  isFormulaExpressionModel,
  isJSExpressionBinding,
  resolveBoundValue,
  resolveFormScopeName,
} from '@aigen-designer/utils';

export interface ReactiveEngineOptions {
  /** 具名表单数据容器（pageManager.forms） */
  forms?: any;
  formulaEngine?: any;
  getFieldValue?: (target: string, scopeName?: string) => unknown;
  /** 合并后的表单数据快照（页面级 + 各表单） */
  getFormData?: () => Record<string, unknown>;
  /** 页面级共享表单数据（无 form 时使用） */
  pageFormData?: Record<string, unknown>;
  setFieldValue?: (target: string, value: unknown, scopeName?: string) => void;
  /** 全局变量容器（pageManager.vars） */
  vars?: any;
}

export function createReactiveEngine(
  pageSchema: PageSchema,
  pageManager: any,
  options: ReactiveEngineOptions = {},
) {
  const defaultFormulaEngine = new FormulaEngine();
  const formsRef = options.forms ?? pageManager.forms;
  const varsRef = options.vars ?? pageManager.vars;
  const pageFormData =
    options.pageFormData ?? pageManager.pageFormData ?? undefined;
  // 复合作用域状态字典: key 为 `${scopeName}:${field}`、`${scopeName}:${id}`、或直接 `${targetField}`
  const reactiveStateMap = reactive<Record<string, ComponentDerivedState>>({});
  const scope = effectScope();

  // 记录规则曾写入过的派生属性键集合，用于精确复位（不误删命令式 setAttr 写入的其他属性）
  let managedStateKeys = new Map<string, Set<keyof ComponentDerivedState>>();

  // 记录当前激活的 computedValue 规则及其原始值：
  // assignedOriginal：常量 computedValue 首次写入前捕获的目标字段原值，
  // 条件失效/规则停用或删除时用于「撤销赋值、物归原主」。
  const activeComputedMap = new Map<
    string,
    {
      assignedOriginal?: {
        scopeName: string;
        targetField: string;
        value: unknown;
      };
      rule: ReactiveRule;
      scopeName: string;
    }
  >();

  let isEvaluating = false;
  let hasPendingEvaluation = false;
  /** 最近一次规则求值完成后的派生状态快照，用于区分规则正常产物与 setAttr 等外部写入 */
  let lastEvaluatedStateSnapshot: Record<string, ComponentDerivedState> = {};

  const DERIVED_EFFECT_KEYS: (keyof ComponentDerivedState)[] = [
    'hidden',
    'disabled',
    'readonly',
    'required',
    'options',
  ];

  function getScopeKeys(targetField: string, scopeName = 'default'): string[] {
    if (scopeName && scopeName !== 'default') {
      // 具名表单严格作用域隔离：绝不写入裸 targetField 键，防止跨表单状态串扰
      return [`${scopeName}:${targetField}`];
    }
    return [`default:${targetField}`, targetField];
  }

  const REVERSE_BOOLEAN_DEFAULTS: Partial<
    Record<keyof ComponentDerivedState, { fallback: boolean; when: boolean }>
  > = {
    disabled: { fallback: true, when: false },
    hidden: { fallback: true, when: false },
    readonly: { fallback: true, when: false },
    required: { fallback: false, when: true },
  };

  /**
   * 推断未命中条件时的反向默认效应（elseEffects）：
   * 1. 支持多效应规则：对未在 rule.elseEffects 中显式声明的布尔切换键
   *    （hidden / disabled / readonly / required）自动推断反向默认值
   *    （如 { hidden: false, required: true } → { hidden: true, required: false }）；
   * 2. rule.elseEffects 显式声明的键优先覆盖推断值。
   */
  function resolveFallbackEffects(
    rule: ReactiveRule,
  ): null | ReactiveRule['elseEffects'] {
    if (!rule.condition) return null;
    const inferred: NonNullable<ReactiveRule['elseEffects']> = {};
    const effects = rule.effects ?? {};
    for (const [key, spec] of Object.entries(REVERSE_BOOLEAN_DEFAULTS)) {
      if (!spec) continue;
      const typedKey = key as keyof typeof REVERSE_BOOLEAN_DEFAULTS;
      if (effects[typedKey] === spec.when) {
        (inferred as Record<string, unknown>)[typedKey] = spec.fallback;
      }
    }
    const merged: NonNullable<ReactiveRule['elseEffects']> = {
      ...inferred,
      ...rule.elseEffects,
    };
    return Object.keys(merged).length > 0 ? merged : null;
  }

  function resolveValue(value: any, context: Record<string, unknown>): any {
    const engine =
      options.formulaEngine ||
      pageManager.formulaEngine ||
      defaultFormulaEngine;
    const formsMap =
      (context.forms as Record<string, unknown>) ??
      (formsRef?.value as Record<string, unknown>) ??
      {};
    return resolveBoundValue(value, {
      $forms: formsMap,
      formData: (context.formData as Record<string, unknown>) ?? {},
      forms: formsMap,
      formulaContext: context,
      formulaEngine: engine,
      funcs: pageManager?.funcs?.value ?? {},
      state: pageManager,
      vars:
        (context.vars as Record<string, unknown>) ??
        (varsRef?.value as Record<string, unknown>) ??
        {},
    });
  }

  function getFormDataSnapshot(): Record<string, unknown> {
    if (typeof options.getFormData === 'function') {
      return options.getFormData();
    }
    if (typeof pageManager.getFormData === 'function') {
      return pageManager.getFormData() as Record<string, unknown>;
    }
    if (pageFormData) return pageFormData;
    const formNames = Object.keys(formsRef?.value ?? {});
    return (
      formNames.length === 1
        ? formsRef.value[formNames[0]]
        : (formsRef?.value ?? {})
    ) as Record<string, unknown>;
  }

  /** 统一解析字段读写器：优先使用注入选项，回退 pageManager，再回退表单快照 */
  function resolveFieldAccessor() {
    const getValue =
      options.getFieldValue ??
      (typeof pageManager.getFieldValue === 'function'
        ? pageManager.getFieldValue.bind(pageManager)
        : undefined);
    const setValue =
      options.setFieldValue ??
      (typeof pageManager.setFieldValue === 'function'
        ? pageManager.setFieldValue.bind(pageManager)
        : undefined);
    return { getValue, setValue };
  }

  /** 是否为表达式对象（与 resolveValue 的判定保持一致：同时覆盖公式与 JSExpression） */
  function isExpressionValue(
    value: unknown,
  ): value is
    | { __isExpression__: true; content: string }
    | { type: 'JSExpression'; value: string } {
    return isFormulaExpressionModel(value) || isJSExpressionBinding(value);
  }

  /**
   * 写入 computedValue 派生值（带严格脏检查，只有值真正变化才写，杜绝 watch 递归更新）。
   * 供「条件命中」与「条件由命中转失效」两条路径复用。
   *
   * @param activation 命中记录；常量赋值首次写入前在其中捕获目标字段原值，
   * 条件失效时据此「撤销赋值」
   */
  function applyComputedValue(
    rule: ReactiveRule,
    context: Record<string, unknown>,
    scopeName: string,
    formData: Record<string, unknown>,
    activation?: {
      assignedOriginal?: {
        scopeName: string;
        targetField: string;
        value: unknown;
      };
    },
  ) {
    if (rule.effects.computedValue === undefined) return;
    const newVal = resolveValue(rule.effects.computedValue, context);
    const { getValue, setValue } = resolveFieldAccessor();
    const currentVal = getValue
      ? getValue(rule.targetField, scopeName)
      : formData?.[rule.targetField];

    if (!deepEqual(currentVal, newVal)) {
      // 常量赋值：首次写入前记录原值（表达式赋值走「失效重算」路径，无需记录）
      if (
        activation &&
        !activation.assignedOriginal &&
        !isExpressionValue(rule.effects.computedValue)
      ) {
        activation.assignedOriginal = {
          scopeName,
          targetField: rule.targetField,
          value: currentVal,
        };
      }
      if (setValue) {
        setValue(rule.targetField, newVal, scopeName);
      } else if (formData && rule.targetField in formData) {
        formData[rule.targetField] = newVal;
      }
    }
  }

  function evaluateAllRules() {
    isEvaluating = true;
    try {
      const rules: ReactiveRule[] = pageSchema.reactiveRules ?? [];
      const enabledRules = rules.filter((r) => r && r.enabled !== false);
      const mergedFormData = getFormDataSnapshot();
      const allForms = (formsRef?.value ?? {}) as Record<string, unknown>;
      const varsObj = (varsRef?.value ?? {}) as Record<string, unknown>;

      // 单次遍历 pageSchema.schemas 构建目标节点所属表单索引（嵌套表单取最内层 form 名称）
      const idOwners = new Map<string, Set<string>>();
      const fieldOwners = new Map<string, Set<string>>();
      const recordOwner = (
        map: Map<string, Set<string>>,
        key: unknown,
        owner: string,
      ) => {
        if (typeof key !== 'string' || !key) return;
        let owners = map.get(key);
        if (!owners) {
          owners = new Set();
          map.set(key, owners);
        }
        owners.add(owner);
      };
      const collectNodeOwners = (
        nodes: ComponentSchema[] | undefined,
        currentOwner: string,
      ) => {
        if (!Array.isArray(nodes)) return;
        for (const node of nodes) {
          if (!node || typeof node !== 'object') continue;
          recordOwner(idOwners, node.id, currentOwner);
          recordOwner(fieldOwners, node.field, currentOwner);
          const nextOwner =
            node.type === 'form'
              ? resolveFormScopeName(node, pageSchema.schemas)
              : currentOwner;
          if (Array.isArray(node.children)) {
            collectNodeOwners(node.children, nextOwner);
          }
          if (node.slots && typeof node.slots === 'object') {
            for (const slotNodes of Object.values(node.slots)) {
              collectNodeOwners(slotNodes, nextOwner);
            }
          }
        }
      };
      collectNodeOwners(pageSchema.schemas, 'default');

      const resolveUnscopedOwner = (targetField: string): string => {
        const idSet = idOwners.get(targetField);
        if (idSet && idSet.size > 0) {
          return idSet.size === 1
            ? (idSet.values().next().value ?? 'default')
            : 'default';
        }
        const fieldSet = fieldOwners.get(targetField);
        if (fieldSet && fieldSet.size > 0) {
          return fieldSet.size === 1
            ? (fieldSet.values().next().value ?? 'default')
            : 'default';
        }
        return 'default';
      };

      const buildRuleContext = (scopeName: string, mergeAllForms = false) => {
        const isNamedScope = Boolean(scopeName && scopeName !== 'default');
        const scopedFormData = isNamedScope
          ? mergeAllForms
            ? {
                ...mergedFormData,
                ...(allForms[scopeName] as Record<string, unknown>),
              }
            : ((allForms[scopeName] as Record<string, unknown>) ?? {})
          : mergedFormData;
        return {
          $formData: scopedFormData,
          $forms: allForms,
          $vars: varsObj,
          formData: scopedFormData,
          forms: allForms,
          vars: varsObj,
        };
      };

      const desiredState = new Map<string, Partial<ComponentDerivedState>>();
      const evaluated = enabledRules.map((rule) => {
        const explicitScope = rule.scopeName || 'default';
        const isExplicitNamed =
          Boolean(explicitScope) && explicitScope !== 'default';
        const scopeName = isExplicitNamed
          ? explicitScope
          : resolveUnscopedOwner(rule.targetField);
        const ruleContext = buildRuleContext(
          scopeName,
          !isExplicitNamed && scopeName !== 'default',
        );
        const isMatched = rule.condition
          ? evaluateCondition(rule.condition, ruleContext)
          : true;
        return {
          context: ruleContext,
          isMatched,
          rule,
          scopeName,
          targetKeys: getScopeKeys(rule.targetField, scopeName),
        };
      });

      const writeDesiredEffects = (
        targetKeys: string[],
        effectsObj: ReactiveRule['effects'] | ReactiveRule['elseEffects'],
        ruleContext: Record<string, unknown>,
      ) => {
        if (!effectsObj) return;
        for (const key of DERIVED_EFFECT_KEYS) {
          const rawVal = effectsObj[key];
          if (rawVal === undefined) continue;
          const resolvedVal = resolveValue(rawVal, ruleContext);
          for (const tKey of targetKeys) {
            let bucket = desiredState.get(tKey);
            if (!bucket) {
              bucket = {};
              desiredState.set(tKey, bucket);
            }
            (bucket as any)[key] = resolvedVal;
          }
        }
      };

      // Pass 1：先施加未命中条件规则的反向默认效应（elseEffects，低优先级）
      for (const item of evaluated) {
        if (item.isMatched) continue;
        const fallback = resolveFallbackEffects(item.rule);
        if (fallback) {
          writeDesiredEffects(item.targetKeys, fallback, item.context);
        }
      }

      // Pass 2：再施加已命中条件规则的主效应（高优先级，覆盖同目标未命中规则的 elseEffects）
      for (const item of evaluated) {
        if (!item.isMatched) continue;
        writeDesiredEffects(item.targetKeys, item.rule.effects, item.context);
      }

      // 调和 reactiveStateMap：先清除已失效/被删除/被停用规则留下的旧键，再脏检查写入新值
      for (const [tKey, prevKeys] of managedStateKeys.entries()) {
        const currentDerived = reactiveStateMap[tKey];
        if (!currentDerived) continue;
        const nextBucket = desiredState.get(tKey);
        for (const propKey of prevKeys) {
          if (!nextBucket || nextBucket[propKey] === undefined) {
            delete (currentDerived as any)[propKey];
          }
        }
        if (Object.keys(currentDerived).length === 0) {
          delete reactiveStateMap[tKey];
        }
      }

      const nextManagedKeys = new Map<
        string,
        Set<keyof ComponentDerivedState>
      >();
      for (const [tKey, bucket] of desiredState.entries()) {
        const targetState = (reactiveStateMap[tKey] ??= {});
        const keySet = new Set<keyof ComponentDerivedState>();
        for (const key of DERIVED_EFFECT_KEYS) {
          const nextVal = bucket[key];
          if (nextVal === undefined) continue;
          keySet.add(key);
          if (!deepEqual((targetState as any)[key], nextVal)) {
            (targetState as any)[key] = nextVal;
          }
        }
        if (keySet.size > 0) {
          nextManagedKeys.set(tKey, keySet);
        }
      }
      managedStateKeys = nextManagedKeys;

      // 3. 派生值计算 (computedValue) 及条件反转 / 规则删除停用时的自愈复位
      const activeMatchedRuleIds = new Set<string>();
      const enabledRuleById = new Map<string, (typeof evaluated)[number]>();
      for (const item of evaluated) {
        enabledRuleById.set(item.rule.id, item);
        if (item.isMatched && item.rule.effects.computedValue !== undefined) {
          activeMatchedRuleIds.add(item.rule.id);
        }
      }

      for (const [ruleId, prevActivation] of Array.from(
        activeComputedMap.entries(),
      )) {
        if (activeMatchedRuleIds.has(ruleId)) continue;
        const currentEntry = enabledRuleById.get(ruleId);
        const { getValue, setValue } = resolveFieldAccessor();
        if (
          currentEntry &&
          isExpressionValue(currentEntry.rule.effects.computedValue)
        ) {
          // 表达式赋值：以当前数据重算一次（公式 else 分支生效，如 IF(开关,'123','456') 失效时算出 '456'）
          applyComputedValue(
            currentEntry.rule,
            currentEntry.context,
            currentEntry.scopeName,
            currentEntry.context.formData,
          );
        } else if (prevActivation.assignedOriginal) {
          // 常量赋值：撤销赋值，恢复写入前的原值（条件反转 / 规则停用或删除均对称恢复）
          const original = prevActivation.assignedOriginal;
          const originalContext =
            currentEntry?.context ?? buildRuleContext(original.scopeName);
          const originalFormData = originalContext.formData;
          const currentVal = getValue
            ? getValue(original.targetField, original.scopeName)
            : originalFormData?.[original.targetField];
          if (!deepEqual(currentVal, original.value)) {
            if (setValue) {
              setValue(
                original.targetField,
                original.value,
                original.scopeName,
              );
            } else if (
              originalFormData &&
              original.targetField in originalFormData
            ) {
              originalFormData[original.targetField] = original.value;
            }
          }
        }
        activeComputedMap.delete(ruleId);
      }

      for (const item of evaluated) {
        if (!item.isMatched || item.rule.effects.computedValue === undefined) {
          continue;
        }
        const previous = activeComputedMap.get(item.rule.id);
        const activation = {
          assignedOriginal: previous?.assignedOriginal,
          rule: item.rule,
          scopeName: item.scopeName,
        };
        activeComputedMap.set(item.rule.id, activation);
        applyComputedValue(
          item.rule,
          item.context,
          item.scopeName,
          item.context.formData,
          activation,
        );
      }
      lastEvaluatedStateSnapshot = deepClone({
        ...reactiveStateMap,
      }) as Record<string, ComponentDerivedState>;
    } finally {
      isEvaluating = false;
      if (hasPendingEvaluation) {
        hasPendingEvaluation = false;
        evaluateAllRules();
      }
    }
  }

  scope.run(() => {
    // 监听全表单数据、页面级共享表单数据、全局变量与规则列表，immediate: true 确保首屏同步执行计算。
    // 注意：依赖必须以显式注入的 ref/对象为准——pageManager 组装完成前其属性尚不存在，
    // 直接读 pageManager.forms 会得到 undefined，导致后续数据变化完全不被追踪。
    watch(
      [
        () => formsRef?.value,
        () => pageFormData,
        () => varsRef?.value,
        () => pageSchema.reactiveRules,
      ],
      () => {
        if (isEvaluating) {
          hasPendingEvaluation = true;
          return;
        }
        evaluateAllRules();
      },
      { deep: true, immediate: true },
    );
  });

  return {
    destroy: () => scope.stop(),
    evaluateAllRules,
    hasDirtyState: () =>
      !deepEqual(reactiveStateMap, lastEvaluatedStateSnapshot),
    reactiveStateMap,
    /**
     * 清空运行态规则缓存：直接丢弃派生状态与 computedValue 激活记录，
     * 不执行 assignedOriginal 回写，避免旧表单已被清空后再次被旧值污染。
     */
    resetState: () => {
      for (const key of Object.keys(reactiveStateMap)) {
        delete reactiveStateMap[key];
      }
      managedStateKeys = new Map();
      activeComputedMap.clear();
      isEvaluating = false;
      hasPendingEvaluation = false;
      lastEvaluatedStateSnapshot = {};
    },
  };
}
