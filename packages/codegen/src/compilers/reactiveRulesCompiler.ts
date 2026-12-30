import type { ComponentSchema, ReactiveRule } from '@aigen-designer/types';

import type { NodeMetaIR } from '../core/irNormalizer';
import type { SfcBuildContext } from '../core/sfcBuildContext';

import {
  isFormulaExpressionModel,
  isJSExpressionBinding,
} from '@aigen-designer/utils';

import { buildMemberAccess, toCamelCase } from '../core/naming';
import { compileConditionGroup } from './conditionCompiler';
import { compileBoundExpression } from './expressionCompiler';

export type DerivedEffectKey =
  | 'disabled'
  | 'hidden'
  | 'options'
  | 'readonly'
  | 'required';

export interface NodeDerivedBindings {
  disabled?: string;
  hidden?: string;
  options?: string;
  readonly?: string;
  required?: string;
}

const DERIVED_KEYS: DerivedEffectKey[] = [
  'hidden',
  'disabled',
  'readonly',
  'required',
  'options',
];

const REVERSE_BOOLEAN_DEFAULTS: Partial<
  Record<DerivedEffectKey, { fallback: boolean; when: boolean }>
> = {
  disabled: { fallback: true, when: false },
  hidden: { fallback: true, when: false },
  readonly: { fallback: true, when: false },
  required: { fallback: false, when: true },
};

function resolveFallbackEffects(
  rule: ReactiveRule,
): null | Record<string, unknown> {
  if (!rule.condition) return null;
  const inferred: Record<string, unknown> = {};
  const effects = rule.effects ?? {};
  for (const [key, spec] of Object.entries(REVERSE_BOOLEAN_DEFAULTS)) {
    if (!spec) continue;
    if (effects[key as DerivedEffectKey] === spec.when) {
      inferred[key] = spec.fallback;
    }
  }
  const merged = {
    ...inferred,
    ...rule.elseEffects,
  };
  return Object.keys(merged).length > 0 ? merged : null;
}

function resolveRuleScope(rule: ReactiveRule, sfcCtx: SfcBuildContext): string {
  if (
    rule.scopeName &&
    rule.scopeName !== 'root' &&
    rule.scopeName !== 'default'
  ) {
    return rule.scopeName;
  }
  const byId = sfcCtx.ir.nodeById.get(rule.targetField);
  if (byId) return byId.scopeName;
  const byField = sfcCtx.ir.nodesByField.get(rule.targetField);
  if (byField && byField.length > 0) {
    const scopes = new Set(byField.map((m) => m.scopeName));
    if (scopes.size === 1) return byField[0].scopeName;
  }
  return 'default';
}

/**
 * 将 rule.targetField（可能是 node.id 或 node.field）归一化到规范节点标识，
 * 确保指向同一组件的多条规则（即使混用 id 与 field）归并到同一个 computed() 中按声明顺序合并。
 */
function resolveCanonicalTargets(
  targetField: string,
  scopeName: string,
  sfcCtx: SfcBuildContext,
): Array<{ groupKey: string; nameHint: string }> {
  const byId = sfcCtx.ir.nodeById.get(targetField);
  if (byId && byId.scopeName === scopeName) {
    return [
      {
        groupKey: `${scopeName}::node:${byId.id}`,
        nameHint: byId.field || byId.id,
      },
    ];
  }
  const byField = sfcCtx.ir.nodesByField.get(targetField);
  if (byField && byField.length > 0) {
    const scoped: NodeMetaIR[] = byField.filter(
      (m) => m.scopeName === scopeName,
    );
    if (scoped.length > 0) {
      return scoped.map((m) => ({
        groupKey: `${scopeName}::node:${m.id}`,
        nameHint: m.field || m.id,
      }));
    }
  }
  return [
    {
      groupKey: `${scopeName}::raw:${targetField}`,
      nameHint: targetField,
    },
  ];
}

function getFormDataVarForScope(
  scopeName: string,
  sfcCtx: SfcBuildContext,
): string {
  return sfcCtx.ir.formScopes.get(scopeName)?.dataVarName ?? 'formData';
}

/**
 * 预编译全页 reactiveRules：
 * 1. 属性派生效应（hidden/disabled/readonly/required/options）按目标节点与属性归并为精简 computed()
 * 2. computedValue 效应编译为 watchEffect()（含脏检查与常量赋值条件失效复位）
 * 返回：lookup 函数，供模板渲染阶段查询每个节点的派生属性绑定变量名
 */
export function compileReactiveRules(sfcCtx: SfcBuildContext): {
  getNodeDerivedBindings: (
    node: ComponentSchema,
    scopeName: string,
  ) => NodeDerivedBindings;
} {
  const enabledRules = sfcCtx.ir.reactiveRules.filter(
    (r) => r && r.enabled !== false && r.targetField,
  );

  // key: canonical groupKey (`${scopeName}::node:${id}` 或 `${scopeName}::raw:${targetField}`) -> effectKey -> ReactiveRule[]
  const grouped = new Map<string, Map<DerivedEffectKey, ReactiveRule[]>>();
  const groupMeta = new Map<string, { nameHint: string; scopeName: string }>();
  const computedValueRules: Array<{ rule: ReactiveRule; scopeName: string }> =
    [];

  for (const rule of enabledRules) {
    const scopeName = resolveRuleScope(rule, sfcCtx);
    const targets = resolveCanonicalTargets(
      rule.targetField,
      scopeName,
      sfcCtx,
    );
    const effects = rule.effects ?? {};

    for (const key of DERIVED_KEYS) {
      const hasEffect = effects[key] !== undefined;
      const fallback = resolveFallbackEffects(rule);
      const hasFallback = fallback?.[key] !== undefined;
      if (hasEffect || hasFallback) {
        for (const target of targets) {
          if (!groupMeta.has(target.groupKey)) {
            groupMeta.set(target.groupKey, {
              nameHint: target.nameHint,
              scopeName,
            });
          }
          let attrMap = grouped.get(target.groupKey);
          if (!attrMap) {
            attrMap = new Map();
            grouped.set(target.groupKey, attrMap);
          }
          const list = attrMap.get(key) ?? [];
          list.push(rule);
          attrMap.set(key, list);
        }
      }
    }

    if (effects.computedValue !== undefined) {
      computedValueRules.push({ rule, scopeName });
    }
  }

  // 编译为 computed 变量：targetKey -> NodeDerivedBindings
  const bindingMap = new Map<string, NodeDerivedBindings>();

  for (const [groupKey, attrMap] of grouped.entries()) {
    const meta = groupMeta.get(groupKey);
    const scopeName = meta?.scopeName ?? 'default';
    const nameHint = meta?.nameHint ?? 'field';
    const formDataVar = getFormDataVarForScope(scopeName, sfcCtx);
    const bindings: NodeDerivedBindings = {};

    for (const [effectKey, rules] of attrMap.entries()) {
      sfcCtx.addImport('vue', 'computed');
      const varName = sfcCtx.nameAllocator.allocate(
        `${toCamelCase(nameHint)}${effectKey.charAt(0).toUpperCase()}${effectKey.slice(1)}`,
        `derived${effectKey}`,
      );
      const computedTypeAnn =
        sfcCtx.lang === 'ts' && effectKey === 'options'
          ? '<Array<Record<string, any>> | undefined>'
          : '';

      if (rules.length === 1) {
        const rule = rules[0];
        const fallback = resolveFallbackEffects(rule);
        const thenExpr =
          rule.effects[effectKey] === undefined
            ? 'undefined'
            : compileBoundExpression(rule.effects[effectKey], sfcCtx, {
                formDataVar,
                inTemplate: false,
              });
        const elseExpr =
          fallback?.[effectKey] === undefined
            ? 'undefined'
            : compileBoundExpression(fallback[effectKey], sfcCtx, {
                formDataVar,
                inTemplate: false,
              });

        if (rule.condition) {
          const condExpr = compileConditionGroup(
            rule.condition,
            sfcCtx,
            formDataVar,
          );
          sfcCtx.addStatement(
            `derived:${varName}`,
            `const ${varName} = computed${computedTypeAnn}(() => (${condExpr} ? ${thenExpr} : ${elseExpr}));`,
            'computed',
          );
        } else {
          sfcCtx.addStatement(
            `derived:${varName}`,
            `const ${varName} = computed${computedTypeAnn}(() => ${thenExpr});`,
            'computed',
          );
        }
      } else {
        // 多规则同目标属性：保留两阶段语义（先写未命中 fallback，再按声明顺序由命中规则覆盖）
        const lines: string[] = [];
        const valType = sfcCtx.lang === 'ts' ? ': any' : '';
        lines.push(`let result${valType} = undefined;`);

        // 阶段一：未命中条件的反向默认效应
        for (const rule of rules) {
          const fallback = resolveFallbackEffects(rule);
          if (!rule.condition || fallback?.[effectKey] === undefined) continue;
          const condExpr = compileConditionGroup(
            rule.condition,
            sfcCtx,
            formDataVar,
          );
          const elseExpr = compileBoundExpression(fallback[effectKey], sfcCtx, {
            formDataVar,
            inTemplate: false,
          });
          lines.push(`if (!(${condExpr})) {\n  result = ${elseExpr};\n}`);
        }

        // 阶段二：命中条件的正向覆盖
        for (const rule of rules) {
          if (rule.effects[effectKey] === undefined) continue;
          const thenExpr = compileBoundExpression(
            rule.effects[effectKey],
            sfcCtx,
            { formDataVar, inTemplate: false },
          );
          if (rule.condition) {
            const condExpr = compileConditionGroup(
              rule.condition,
              sfcCtx,
              formDataVar,
            );
            lines.push(`if (${condExpr}) {\n  result = ${thenExpr};\n}`);
          } else {
            lines.push(`result = ${thenExpr};`);
          }
        }

        lines.push('return result;');
        const body = lines
          .map((l) => `  ${l.replaceAll('\n', '\n  ')}`)
          .join('\n');
        sfcCtx.addStatement(
          `derived:${varName}`,
          `const ${varName} = computed${computedTypeAnn}(() => {\n${body}\n});`,
          'computed',
        );
      }

      bindings[effectKey] = varName;
    }

    bindingMap.set(groupKey, bindings);
  }

  // 编译 computedValue -> watchEffect（支持条件命中写入、脏检查、常量赋值失效复位）
  computedValueRules.forEach(({ rule, scopeName }, idx) => {
    sfcCtx.addImport('vue', 'watchEffect');
    const formDataVar = getFormDataVarForScope(scopeName, sfcCtx);
    const targetNode = sfcCtx.ir.nodeById.get(rule.targetField);
    const targetFieldPath = targetNode?.node.field || rule.targetField;
    const targetAccess = buildMemberAccess(formDataVar, targetFieldPath);
    const valExpr = compileBoundExpression(rule.effects.computedValue, sfcCtx, {
      formDataVar,
      inTemplate: false,
    });
    const isExpr =
      isJSExpressionBinding(rule.effects.computedValue) ||
      isFormulaExpressionModel(rule.effects.computedValue);

    if (rule.condition) {
      const condExpr = compileConditionGroup(
        rule.condition,
        sfcCtx,
        formDataVar,
      );
      if (isExpr) {
        const activeVar = sfcCtx.nameAllocator.allocate(
          `${toCamelCase(targetFieldPath)}RuleActive`,
          'ruleActive',
        );
        sfcCtx.addStatement(
          `computedValue:${idx}:${rule.id}`,
          `let ${activeVar} = false;\nwatchEffect(() => {\n  if (${condExpr}) {\n    ${activeVar} = true;\n    const nextVal = ${valExpr};\n    if (!Object.is(${targetAccess}, nextVal)) {\n      ${targetAccess} = nextVal;\n    }\n  } else if (${activeVar}) {\n    ${activeVar} = false;\n    const nextVal = ${valExpr};\n    if (!Object.is(${targetAccess}, nextVal)) {\n      ${targetAccess} = nextVal;\n    }\n  }\n});`,
          'watchers',
        );
      } else {
        // 常量 computedValue：捕获原值并在条件失效时物归原主
        const origVar = sfcCtx.nameAllocator.allocate(
          `${toCamelCase(targetFieldPath)}PrevVal`,
          'prevVal',
        );
        const activeVar = sfcCtx.nameAllocator.allocate(
          `${toCamelCase(targetFieldPath)}RuleActive`,
          'ruleActive',
        );
        const anyAnn = sfcCtx.lang === 'ts' ? ': any' : '';
        sfcCtx.addStatement(
          `computedValue:${idx}:${rule.id}`,
          `let ${activeVar} = false;\nlet ${origVar}${anyAnn} = undefined;\nwatchEffect(() => {\n  if (${condExpr}) {\n    const nextVal = ${valExpr};\n    if (!${activeVar}) {\n      ${origVar} = ${targetAccess};\n      ${activeVar} = true;\n    }\n    if (!Object.is(${targetAccess}, nextVal)) {\n      ${targetAccess} = nextVal;\n    }\n  } else if (${activeVar}) {\n    ${activeVar} = false;\n    if (!Object.is(${targetAccess}, ${origVar})) {\n      ${targetAccess} = ${origVar};\n    }\n  }\n});`,
          'watchers',
        );
      }
    } else {
      sfcCtx.addStatement(
        `computedValue:${idx}:${rule.id}`,
        `watchEffect(() => {\n  const nextVal = ${valExpr};\n  if (!Object.is(${targetAccess}, nextVal)) {\n    ${targetAccess} = nextVal;\n  }\n});`,
        'watchers',
      );
    }
  });

  const getNodeDerivedBindings = (
    node: ComponentSchema,
    scopeName: string,
  ): NodeDerivedBindings => {
    const merged: NodeDerivedBindings = {};
    const candidates: string[] = [];
    if (node.id) candidates.push(`${scopeName}::node:${node.id}`);
    if (node.field) candidates.push(`${scopeName}::raw:${node.field}`);
    if (node.id) candidates.push(`${scopeName}::raw:${node.id}`);
    for (const key of candidates) {
      const hit = bindingMap.get(key);
      if (!hit) continue;
      for (const k of DERIVED_KEYS) {
        if (hit[k] && !merged[k]) {
          merged[k] = hit[k];
        }
      }
    }
    return merged;
  };

  return { getNodeDerivedBindings };
}
