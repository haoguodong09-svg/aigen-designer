import type {
  ComponentDerivedState,
  PageSchema,
  ReactiveRule,
} from '@aigen-designer/types';

import { effectScope, reactive, watch } from 'vue';

import {
  deepEqual,
  evaluateCondition,
  FormulaEngine,
  isFormulaExpressionModel,
  resolveBoundValue,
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

  const DERIVED_EFFECT_KEYS: (keyof ComponentDerivedState)[] = [
    'hidden',
    'disabled',
    'readonly',
    'required',
    'options',
  ];

  function getScopeKeys(targetField: string, scopeName = 'default'): string[] {
    return [`${scopeName}:${targetField}`, targetField];
  }

  /**
   * 推断未命中条件时的反向默认效应（elseEffects）：
   * 1. 优先使用规则显式声明的 rule.elseEffects；
   * 2. 向后兼容存量已保存的单效应条件规则（仅含 hidden:false / disabled:false / readonly:false），
   *    避免目标组件默认本就可见/可用/可编辑导致「选某项时显示/启用/可编辑」沦为空操作。
   */
  function resolveFallbackEffects(
    rule: ReactiveRule,
  ): null | ReactiveRule['elseEffects'] {
    if (!rule.condition) return null;
    if (rule.elseEffects) return rule.elseEffects;
    const effectEntries = Object.entries(rule.effects ?? {}).filter(
      ([, v]) => v !== undefined,
    );
    if (effectEntries.length !== 1) return null;
    const [onlyKey, onlyValue] = effectEntries[0];
    if (onlyKey === 'hidden' && onlyValue === false) {
      return { hidden: true };
    }
    if (onlyKey === 'disabled' && onlyValue === false) {
      return { disabled: true };
    }
    if (onlyKey === 'readonly' && onlyValue === false) {
      return { readonly: true };
    }
    return null;
  }

  function resolveValue(value: any, context: Record<string, unknown>): any {
    const engine =
      options.formulaEngine ||
      pageManager.formulaEngine ||
      defaultFormulaEngine;
    return resolveBoundValue(value, {
      formulaContext: context,
      formulaEngine: engine,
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

  /** 是否为表达式对象（与 resolveValue 的判定保持一致） */
  function isExpressionValue(
    value: unknown,
  ): value is { __isExpression__: true; content: string } {
    return isFormulaExpressionModel(value);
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
      const formData = getFormDataSnapshot();
      const context = {
        $formData: formData,
        $vars: varsRef?.value ?? {},
        formData,
        vars: varsRef?.value ?? {},
      };

      const desiredState = new Map<string, Partial<ComponentDerivedState>>();
      const evaluated = enabledRules.map((rule) => {
        const scopeName = rule.scopeName || 'default';
        const isMatched = rule.condition
          ? evaluateCondition(rule.condition, context)
          : true;
        return {
          isMatched,
          rule,
          scopeName,
          targetKeys: getScopeKeys(rule.targetField, scopeName),
        };
      });

      const writeDesiredEffects = (
        targetKeys: string[],
        effectsObj: ReactiveRule['effects'] | ReactiveRule['elseEffects'],
      ) => {
        if (!effectsObj) return;
        for (const key of DERIVED_EFFECT_KEYS) {
          const rawVal = effectsObj[key];
          if (rawVal === undefined) continue;
          const resolvedVal = resolveValue(rawVal, context);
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
          writeDesiredEffects(item.targetKeys, fallback);
        }
      }

      // Pass 2：再施加已命中条件规则的主效应（高优先级，覆盖同目标未命中规则的 elseEffects）
      for (const item of evaluated) {
        if (!item.isMatched) continue;
        writeDesiredEffects(item.targetKeys, item.rule.effects);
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
            context,
            currentEntry.scopeName,
            formData,
          );
        } else if (prevActivation.assignedOriginal) {
          // 常量赋值：撤销赋值，恢复写入前的原值（条件反转 / 规则停用或删除均对称恢复）
          const original = prevActivation.assignedOriginal;
          const currentVal = getValue
            ? getValue(original.targetField, original.scopeName)
            : formData?.[original.targetField];
          if (!deepEqual(currentVal, original.value)) {
            if (setValue) {
              setValue(
                original.targetField,
                original.value,
                original.scopeName,
              );
            } else if (formData && original.targetField in formData) {
              formData[original.targetField] = original.value;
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
          context,
          item.scopeName,
          formData,
          activation,
        );
      }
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
    reactiveStateMap,
  };
}
