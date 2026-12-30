import type {
  CodegenDiagnostic,
  CodegenLang,
  CodegenMode,
  CodegenTargetUi,
  ComponentCodegenAdapter,
  ComponentSchema,
  FormItemRule,
  PageSchema,
  VirtualFile,
} from '@aigen-designer/types';

import type { NodeDerivedBindings } from './reactiveRulesCompiler';

import {
  isFormulaExpressionModel,
  isJSExpressionBinding,
} from '@aigen-designer/utils';

import { buildTag } from '../adapters/helpers';
import { createAdapterRegistry } from '../adapters/registry';
import { normalizePageSchemaToIR } from '../core/irNormalizer';
import {
  buildMemberAccess,
  escapeAttr,
  escapeExprAttr,
  isValidJsIdentifier,
  toCamelCase,
  toJsLiteral,
  toKebabCase,
  toSingleQuotedJsString,
} from '../core/naming';
import { SfcBuildContext } from '../core/sfcBuildContext';
import {
  compileAigenReadyHooks,
  compileEventActions,
} from './actionPipelineCompiler';
import { emitConditionHelpers } from './conditionCompiler';
import {
  compileBoundExpression,
  emitFormulaHelpers,
} from './expressionCompiler';
import { rewriteValidatorFunctionExpression } from './methodDesugarer';
import { compileReactiveRules } from './reactiveRulesCompiler';
import {
  compileClassAttr,
  compilePageStyleBlock,
  compileStyleAttr,
} from './styleCompiler';
import {
  compileFormsVarsAndMethods,
  emitContextDestructure,
  emitNodeFacadeRegistrations,
  normalizeValidatorFunction,
} from './varsAndMethodsCompiler';

export interface AssembleSfcOptions {
  customAdapters?: Record<string, ComponentCodegenAdapter>;
  lang: CodegenLang;
  mode: CodegenMode;
  pluginManager?: unknown;
  scopedCss: boolean;
  targetUi: CodegenTargetUi;
}

export interface AssembleSfcResult {
  componentCount: number;
  diagnostics: CodegenDiagnostic[];
  localComponents: VirtualFile[];
  packages: Record<string, string>;
  sfcContent: string;
  usedIconNames: string[];
}

function getControlledBindExpr(
  node: ComponentSchema,
  bindModel: string,
): unknown {
  const rawProps = node.props;
  if (!rawProps || typeof rawProps !== 'object') return undefined;
  if (
    isJSExpressionBinding(rawProps[bindModel]) ||
    isFormulaExpressionModel(rawProps[bindModel])
  ) {
    return rawProps[bindModel];
  }
  if (
    bindModel === 'value' &&
    (isJSExpressionBinding(rawProps.modelValue) ||
      isFormulaExpressionModel(rawProps.modelValue))
  ) {
    return rawProps.modelValue;
  }
  if (
    bindModel === 'modelValue' &&
    (isJSExpressionBinding(rawProps.value) ||
      isFormulaExpressionModel(rawProps.value))
  ) {
    return rawProps.value;
  }
  return undefined;
}

function compileStaticBooleanFallback(
  rawVal: unknown,
  sfcCtx: SfcBuildContext,
  formDataVar: string,
  inTableCell: boolean,
  inTemplate = true,
): string | undefined {
  if (rawVal === undefined) return undefined;
  if (isJSExpressionBinding(rawVal) || isFormulaExpressionModel(rawVal)) {
    const expr = compileBoundExpression(rawVal, sfcCtx, {
      formDataVar,
      inTableCell,
      inTemplate,
    });
    return `Boolean(${expr})`;
  }
  return rawVal ? 'true' : 'false';
}

function buildVisibilityDirective(
  node: ComponentSchema,
  derived: NodeDerivedBindings,
  sfcCtx: SfcBuildContext,
  formDataVar: string,
  inTableCell: boolean,
  dynamicAttrVar?: string,
): string {
  const conditions: string[] = [];

  let staticHiddenExpr: string | undefined;
  if (node.props?.hidden !== undefined) {
    const rawHidden = node.props.hidden;
    if (
      isJSExpressionBinding(rawHidden) ||
      isFormulaExpressionModel(rawHidden)
    ) {
      const expr = compileBoundExpression(rawHidden, sfcCtx, {
        formDataVar,
        inTableCell,
      });
      staticHiddenExpr = `Boolean(${expr})`;
    } else if (rawHidden === true) {
      staticHiddenExpr = 'true';
    }
  }

  // 优先级对齐运行态：setAttr('hidden', ...) > reactiveRules derived.hidden > 静态 props.hidden
  const hiddenChain: string[] = [];
  if (dynamicAttrVar) hiddenChain.push(`${dynamicAttrVar}.hidden`);
  if (derived.hidden) hiddenChain.push(derived.hidden);
  if (staticHiddenExpr) hiddenChain.push(staticHiddenExpr);

  if (hiddenChain.length === 1) {
    const only = hiddenChain[0];
    if (only === 'true') {
      conditions.push('false');
    } else if (/^[a-z_$][\w$.]*$/i.test(only)) {
      conditions.push(`!${only}`);
    } else {
      conditions.push(`!(${only})`);
    }
  } else if (hiddenChain.length > 1) {
    conditions.push(`!(${hiddenChain.join(' ?? ')})`);
  }

  if (node.show !== undefined) {
    if (
      isJSExpressionBinding(node.show) ||
      isFormulaExpressionModel(node.show)
    ) {
      const expr = compileBoundExpression(node.show, sfcCtx, {
        formDataVar,
        inTableCell,
      });
      conditions.push(`Boolean(${expr})`);
    } else if (node.show === false) {
      conditions.push('false');
    }
  }

  if (conditions.length === 0) return '';
  return `v-if="${escapeExprAttr(conditions.join(' && '))}"`;
}

function compileInlineValidatorCode(
  normalizedFn: string,
  isTs: boolean,
  formDataVar: string,
  sfcCtx: SfcBuildContext,
): string {
  const paramSig = `rule${isTs ? ': any' : ''}, value${isTs ? ': any' : ''}, callback${isTs ? ': any' : ''}`;
  const isNamedForm = formDataVar !== 'formData';
  const usesDollarFormData = /\$formData\b/.test(normalizedFn);
  const usesDollarForms = /\$forms\b/.test(normalizedFn);
  const usesDollarVars = /\$vars\b/.test(normalizedFn);
  const thisExpr = isNamedForm ? '{ ...ctx, formData }' : 'ctx';
  const isTier1 = sfcCtx.deabstractionTier === 1;
  let inlineFnExpr = normalizedFn;
  if (isTier1) {
    const rewritten = rewriteValidatorFunctionExpression(
      normalizedFn,
      sfcCtx,
      formDataVar,
    );
    inlineFnExpr = rewritten.code;
  }
  const callExpr = isTier1
    ? `(${inlineFnExpr})(rule, value, callback)`
    : `(${normalizedFn}).call(${thisExpr}, rule, value, callback)`;

  if (
    !isNamedForm &&
    !usesDollarFormData &&
    !usesDollarForms &&
    !usesDollarVars
  ) {
    return `(${paramSig}) => ${callExpr}`;
  }

  const wrapperParams: string[] = [];
  const wrapperArgs: string[] = [];
  if (isNamedForm) {
    wrapperParams.push(`formData${isTs ? ': any' : ''}`);
    wrapperArgs.push(formDataVar);
  }
  if (usesDollarFormData) {
    wrapperParams.push(`$formData${isTs ? ': any' : ''}`);
    wrapperArgs.push(formDataVar);
  }
  if (usesDollarForms) {
    wrapperParams.push(`$forms${isTs ? ': any' : ''}`);
    wrapperArgs.push('forms');
  }
  if (usesDollarVars) {
    wrapperParams.push(`$vars${isTs ? ': any' : ''}`);
    wrapperArgs.push('vars');
  }
  return `(${paramSig}) => ((${wrapperParams.join(', ')}) => ${callExpr})(${wrapperArgs.join(', ')})`;
}

interface FormRulesGroup {
  entries: Array<{ itemsCode: string[]; key: string }>;
  isComputed: boolean;
  usedKeys: Set<string>;
  varName: string;
}

function deriveFormRulesVarHint(scopeName: string): string {
  if (!scopeName || scopeName === 'default') return 'formRules';
  const camel = toCamelCase(scopeName, 'form');
  const stripped = camel.replace(/form$/i, '');
  return `${stripped || camel}FormRules`;
}

function compileRulesExpression(
  node: ComponentSchema,
  derived: NodeDerivedBindings,
  sfcCtx: SfcBuildContext,
  formDataVar: string,
  inTableCell: boolean,
  formScope: string,
  formRulesGroups: Map<string, FormRulesGroup>,
): null | string {
  const rawRules = node.rules;
  const hasRules = Array.isArray(rawRules) && rawRules.length > 0;
  if (!hasRules && !derived.required) return null;

  const isTs = sfcCtx.lang === 'ts';
  const rulesList: FormItemRule[] = hasRules ? rawRules : [];

  const serializeRuleItem = (rule: FormItemRule): null | string => {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(rule)) {
      if (v === undefined) continue;
      if (k === 'required' && derived.required) {
        const staticReqFallback = compileStaticBooleanFallback(
          node.props?.required,
          sfcCtx,
          formDataVar,
          inTableCell,
          false,
        );
        const fallbackExpr =
          staticReqFallback === undefined ? toJsLiteral(v) : staticReqFallback;
        parts.push(`required: ${derived.required}.value ?? ${fallbackExpr}`);
        continue;
      }
      if (k === 'validator') {
        if (typeof v === 'string') {
          const methodName = v.trim();
          const methodDef = methodName
            ? sfcCtx.ir.schema.methods?.[methodName]
            : undefined;
          const hasMethod = Boolean(
            methodName &&
              isValidJsIdentifier(methodName) &&
              methodDef &&
              methodDef.type === 'JSFunction' &&
              typeof methodDef.value === 'string',
          );
          if (!hasMethod) {
            sfcCtx.addDiagnostic({
              code: 'INVALID_VALIDATOR_METHOD',
              level: 'warning',
              message: `字段 "${node.field ?? node.id ?? ''}" 的校验规则引用了不存在或无效的页面方法 "${methodName}"，已跳过该校验规则`,
              nodeId: node.id,
              nodeType: node.type,
            });
            return null;
          }
          // 严格对齐 async-validator 与 node.vue 运行态签名：(rule, value, callback)
          let validatorCall = `funcs.${methodName}(rule, value, callback)`;
          if (
            sfcCtx.deabstractionTier === 1 &&
            sfcCtx.topLevelMethodNames.has(methodName)
          ) {
            validatorCall = `${methodName}(rule, value, callback)`;
          }
          parts.push(
            `validator: (rule${isTs ? ': any' : ''}, value${isTs ? ': any' : ''}, callback${isTs ? ': any' : ''}) => ${validatorCall}`,
          );
          continue;
        }
        if (
          v &&
          typeof v === 'object' &&
          (v as { type?: string; value?: string }).type === 'JSFunction' &&
          typeof (v as { value?: string }).value === 'string'
        ) {
          const normalizedFn = normalizeValidatorFunction(
            (v as { value: string }).value,
          );
          if (!normalizedFn) {
            sfcCtx.addDiagnostic({
              code: 'INVALID_VALIDATOR_FUNCTION',
              level: 'warning',
              message: `字段 "${node.field ?? node.id ?? ''}" 的内联 JSFunction validator 语法无效，已跳过该校验规则`,
              nodeId: node.id,
              nodeType: node.type,
            });
            return null;
          }
          parts.push(
            `validator: ${compileInlineValidatorCode(normalizedFn, isTs, formDataVar, sfcCtx)}`,
          );
          continue;
        }
        if (typeof v === 'function') {
          const normalizedFn = normalizeValidatorFunction(v.toString());
          if (!normalizedFn) {
            return null;
          }
          parts.push(
            `validator: ${compileInlineValidatorCode(normalizedFn, isTs, formDataVar, sfcCtx)}`,
          );
          continue;
        }
        sfcCtx.addDiagnostic({
          code: 'INVALID_VALIDATOR_FUNCTION',
          level: 'warning',
          message: `字段 "${node.field ?? node.id ?? ''}" 的 validator 配置无效，已跳过该校验规则`,
          nodeId: node.id,
          nodeType: node.type,
        });
        return null;
      }
      if (k === 'pattern' && typeof v === 'string' && v) {
        parts.push(`pattern: new RegExp(${JSON.stringify(v)})`);
        continue;
      }
      parts.push(`${k}: ${toJsLiteral(v)}`);
    }
    return `{ ${parts.join(', ')} }`;
  };

  const itemsCode = rulesList
    .map(serializeRuleItem)
    .filter((item): item is string => item !== null);
  if (derived.required && !rulesList.some((r) => r.required !== undefined)) {
    const staticReqFallback = compileStaticBooleanFallback(
      node.props?.required,
      sfcCtx,
      formDataVar,
      inTableCell,
      false,
    );
    const reqExpr =
      staticReqFallback === undefined
        ? `Boolean(${derived.required}.value)`
        : `Boolean(${derived.required}.value ?? ${staticReqFallback})`;
    const labelText =
      typeof node.label === 'string' && node.label
        ? node.label
        : typeof node.label === 'number'
          ? String(node.label)
          : node.field || '必填项';
    itemsCode.unshift(
      `{ required: ${reqExpr}, message: ${JSON.stringify(`请输入${labelText}`)} }`,
    );
  }

  if (itemsCode.length === 0) return null;

  let group = formRulesGroups.get(formScope);
  if (!group) {
    const varName = sfcCtx.nameAllocator.allocate(
      deriveFormRulesVarHint(formScope),
      'formRules',
    );
    group = {
      entries: [],
      isComputed: false,
      usedKeys: new Set(),
      varName,
    };
    formRulesGroups.set(formScope, group);
  }

  if (derived.required) {
    group.isComputed = true;
    sfcCtx.addImport('vue', 'computed');
  }

  const rawKey =
    (typeof node.field === 'string' && node.field.trim()) ||
    toCamelCase(node.id || 'field', 'field');
  let entryKey = rawKey;
  let suffix = 2;
  while (group.usedKeys.has(entryKey)) {
    entryKey = `${rawKey}${suffix}`;
    suffix += 1;
  }
  group.usedKeys.add(entryKey);
  group.entries.push({ key: entryKey, itemsCode });

  return isValidJsIdentifier(entryKey)
    ? `${group.varName}.${entryKey}`
    : `${group.varName}[${toSingleQuotedJsString(entryKey)}]`;
}

function emitGroupedFormRules(
  formRulesGroups: Map<string, FormRulesGroup>,
  sfcCtx: SfcBuildContext,
): void {
  const isTs = sfcCtx.lang === 'ts';
  for (const group of formRulesGroups.values()) {
    if (group.entries.length === 0) continue;
    const propLines = group.entries.map(({ key, itemsCode }) => {
      const propKey = isValidJsIdentifier(key)
        ? key
        : toSingleQuotedJsString(key);
      return `  ${propKey}: [\n    ${itemsCode.join(',\n    ')},\n  ],`;
    });
    if (group.isComputed) {
      sfcCtx.addImport('vue', 'computed');
      sfcCtx.addStatement(
        `rules:${group.varName}`,
        `const ${group.varName} = computed${isTs ? '<Record<string, any[]>>' : ''}(() => ({\n${propLines.join('\n')}\n}));`,
        'computed',
      );
    } else {
      sfcCtx.addStatement(
        `rules:${group.varName}`,
        `const ${group.varName}${isTs ? ': Record<string, any[]>' : ''} = {\n${propLines.join('\n')}\n};`,
        'constants',
      );
    }
  }
}

function splitFormItemAndControlStyle(rawStyle: unknown): {
  controlStyle: unknown;
  formItemStyle: unknown;
} {
  if (!rawStyle || typeof rawStyle !== 'object' || Array.isArray(rawStyle)) {
    return { controlStyle: undefined, formItemStyle: rawStyle };
  }
  const obj = rawStyle as Record<string, unknown>;
  if (obj.height !== undefined) {
    return {
      controlStyle: { height: obj.height },
      formItemStyle: rawStyle,
    };
  }
  return { controlStyle: undefined, formItemStyle: rawStyle };
}

function extractClassNamesFromStyleAttr(styleAttr: string): string[] {
  if (!styleAttr.startsWith('class="') || !styleAttr.endsWith('"')) return [];
  return styleAttr.slice('class="'.length, -1).split(/\s+/).filter(Boolean);
}

/**
 * 组装单页 Vue 3 SFC（模板驱动反向收集脚本依赖 -> 组装 `<script setup>` + `<template>` + `<style>`）
 */
export function assemblePageSfc(
  rawSchema: PageSchema,
  options: AssembleSfcOptions,
): AssembleSfcResult {
  const ir = normalizePageSchemaToIR(rawSchema, options.pluginManager);
  const sfcCtx = new SfcBuildContext({
    ir,
    lang: options.lang,
    mode: options.mode,
    scopedCss: options.scopedCss,
    targetUi: options.targetUi,
  });

  // 1. 预分配所有被 setAttr 指向节点的动态属性对象（避免后置动作触发节点在模板中已先渲染）
  for (const attrTargetId of ir.dynamicAttrNodeIds) {
    sfcCtx.ensureDynamicAttrVar(attrTargetId);
  }

  // 2. 编译表单数据、vars、统一 usePageContext() 与 methods
  compileFormsVarsAndMethods(sfcCtx);

  // 2. 编译 reactiveRules -> computed() & watchEffect()
  const { getNodeDerivedBindings } = compileReactiveRules(sfcCtx);

  // 3. 编译全树 on.aigenReady -> onMounted()
  compileAigenReadyHooks(sfcCtx);

  // 4. 构建组件适配器注册表（先声明 renderNode 闭环引用）
  const getDerivedOptionsVar = (node: ComponentSchema): string | undefined => {
    const meta = node.id ? ir.nodeById.get(node.id) : undefined;
    const derived = getNodeDerivedBindings(node, meta?.scopeName ?? 'default');
    return derived.options;
  };

  let registry: ReturnType<typeof createAdapterRegistry>;
  const formRulesGroups = new Map<string, FormRulesGroup>();

  const renderNode = (
    node: ComponentSchema,
    scope: { formScope: string; inTableCell: boolean },
  ): string => {
    if (!node || typeof node !== 'object') return '';

    sfcCtx.currentNodeHint = node.field || node.id || node.type;
    sfcCtx.currentNodeId = node.id;
    sfcCtx.currentNodeType = node.type;

    let currentFormScope = scope.formScope;
    if (node.type === 'form') {
      currentFormScope =
        String(
          node.props?.name ??
            (node as Record<string, unknown>).name ??
            'default',
        ).trim() || 'default';
    }

    const formDataVar =
      ir.formScopes.get(currentFormScope)?.dataVarName ?? 'formData';
    const derived = getNodeDerivedBindings(node, currentFormScope);

    // 决定是否包裹 FormItem（严格对齐 node.vue：input === true && !noFormItem && !inTableCell）
    const shouldWrapFormItem = Boolean(
      node.input === true &&
        node.noFormItem !== true &&
        !scope.inTableCell &&
        node.type !== 'form-item',
    );

    const dynamicAttrVar = node.id
      ? sfcCtx.getDynamicAttrVar(node.id)
      : undefined;

    const visibilityDir = buildVisibilityDirective(
      node,
      derived,
      sfcCtx,
      formDataVar,
      scope.inTableCell,
      dynamicAttrVar,
    );

    // 若需要节点 ref，分配并登记到 usePageContext 门面
    let refAttr: string | undefined;
    if (sfcCtx.needsNodeRef(node)) {
      const refVar = sfcCtx.ensureNodeRef(node);
      refAttr = `ref="${refVar}"`;
    }

    // 计算 v-model 或受控只读单向绑定
    let vModelBinding: string | undefined;
    const bindModel = registry.getBindModel(node.type);
    const controlledExpr = getControlledBindExpr(node, bindModel);
    if (controlledExpr !== undefined) {
      const exprCode = compileBoundExpression(controlledExpr, sfcCtx, {
        formDataVar,
        inTableCell: scope.inTableCell,
      });
      const attrName = toKebabCase(bindModel);
      vModelBinding = `:${attrName}="${escapeExprAttr(exprCode)}"`;
    } else if (node.input && node.field && !scope.inTableCell) {
      const fieldExpr = buildMemberAccess(formDataVar, node.field);
      vModelBinding =
        bindModel === 'modelValue'
          ? `v-model="${fieldExpr}"`
          : `v-model:${toKebabCase(bindModel)}="${fieldExpr}"`;
    }

    // 编译组件事件（跳过 aigenReady，已统一汇总到 onMounted）
    const events: string[] = [];
    if (node.on && typeof node.on === 'object') {
      for (const [eventName, actions] of Object.entries(node.on)) {
        if (eventName === 'aigenReady') continue;
        if (!Array.isArray(actions) || actions.length === 0) continue;
        const compiledHandler = compileEventActions(actions, sfcCtx, {
          eventName,
          formDataVar,
          inTableCell: scope.inTableCell,
          node,
          scopeName: currentFormScope,
        });
        if (compiledHandler) {
          const domEvent = toKebabCase(eventName);
          events.push(`@${domEvent}="${escapeExprAttr(compiledHandler)}"`);
        }
      }
    }

    // 派生属性指令（disabled / readonly / 动态 setAttr 绑定）
    const directiveAttrs: string[] = [];
    if (!shouldWrapFormItem && visibilityDir) {
      directiveAttrs.push(visibilityDir);
    }
    if (derived.disabled) {
      const staticDisabled = compileStaticBooleanFallback(
        node.props?.disabled,
        sfcCtx,
        formDataVar,
        scope.inTableCell,
      );
      directiveAttrs.push(
        staticDisabled === undefined
          ? `:disabled="${derived.disabled}"`
          : `:disabled="${escapeExprAttr(`${derived.disabled} ?? ${staticDisabled}`)}"`,
      );
    }
    if (derived.readonly) {
      const staticReadonly = compileStaticBooleanFallback(
        node.props?.readonly,
        sfcCtx,
        formDataVar,
        scope.inTableCell,
      );
      directiveAttrs.push(
        staticReadonly === undefined
          ? `:readonly="${derived.readonly}"`
          : `:readonly="${escapeExprAttr(`${derived.readonly} ?? ${staticReadonly}`)}"`,
      );
    }
    if (dynamicAttrVar) {
      const omitEpOptions =
        options.targetUi === 'element-plus' &&
        (node.type === 'select' ||
          node.type === 'radio' ||
          node.type === 'checkbox');
      if (shouldWrapFormItem || node.type === 'form-item' || omitEpOptions) {
        const helper = sfcCtx.ensureControlAttrsHelper();
        directiveAttrs.push(
          omitEpOptions
            ? `v-bind="${helper}(${dynamicAttrVar}, true)"`
            : `v-bind="${helper}(${dynamicAttrVar})"`,
        );
      } else {
        directiveAttrs.push(`v-bind="${dynamicAttrVar}"`);
      }
    }

    // 样式与类名拆分（有 FormItem 包裹时 style/className 挂 FormItem，内层控件仅透传 height）
    const rawStyle = node.props?.style;
    const rawClass = node.props?.className ?? node.props?.class;
    let controlStyleAttrs: string[] = [];
    let formItemStyleAttrs: string[] = [];

    if (shouldWrapFormItem) {
      const split = splitFormItemAndControlStyle(rawStyle);
      const fiStyle = compileStyleAttr(split.formItemStyle, sfcCtx, {
        formDataVar,
        hint: sfcCtx.currentNodeHint,
        inTableCell: scope.inTableCell,
      });
      const fiExtractedClasses = extractClassNamesFromStyleAttr(fiStyle);
      const fiClass = compileClassAttr(rawClass, sfcCtx, {
        extraClasses: fiExtractedClasses,
        formDataVar,
        inTableCell: scope.inTableCell,
      });
      formItemStyleAttrs = [
        fiClass,
        fiExtractedClasses.length > 0 ? '' : fiStyle,
      ].filter(Boolean);

      const ctrlStyle = compileStyleAttr(split.controlStyle, sfcCtx, {
        formDataVar,
        hint: sfcCtx.currentNodeHint,
        inTableCell: scope.inTableCell,
      });
      const ctrlExtractedClasses = extractClassNamesFromStyleAttr(ctrlStyle);
      if (ctrlExtractedClasses.length > 0) {
        const ctrlClass = compileClassAttr(undefined, sfcCtx, {
          extraClasses: ctrlExtractedClasses,
          formDataVar,
          inTableCell: scope.inTableCell,
        });
        controlStyleAttrs = [ctrlClass].filter(Boolean);
      } else {
        controlStyleAttrs = [ctrlStyle].filter(Boolean);
      }
    } else {
      const styleAttr = compileStyleAttr(rawStyle, sfcCtx, {
        formDataVar,
        hint: sfcCtx.currentNodeHint,
        inTableCell: scope.inTableCell,
      });
      const extractedClasses = extractClassNamesFromStyleAttr(styleAttr);
      const classAttr = compileClassAttr(rawClass, sfcCtx, {
        extraClasses: extractedClasses,
        formDataVar,
        inTableCell: scope.inTableCell,
      });
      controlStyleAttrs = [
        classAttr,
        extractedClasses.length > 0 ? '' : styleAttr,
      ].filter(Boolean);
    }

    const renderChildren = (
      children?: ComponentSchema[],
      childScope?: { inTableCell?: boolean },
    ): string => {
      if (!Array.isArray(children) || children.length === 0) return '';
      const savedHint = sfcCtx.currentNodeHint;
      const savedId = sfcCtx.currentNodeId;
      const savedType = sfcCtx.currentNodeType;
      const rendered = children
        .map((child) =>
          renderNode(child, {
            formScope: currentFormScope,
            inTableCell: childScope?.inTableCell ?? scope.inTableCell,
          }),
        )
        .filter(Boolean)
        .join('\n');
      sfcCtx.currentNodeHint = savedHint;
      sfcCtx.currentNodeId = savedId;
      sfcCtx.currentNodeType = savedType;
      return rendered;
    };

    const renderSingleNodeInScope = (
      child: ComponentSchema,
      childScope?: { inTableCell?: boolean },
    ): string => {
      const savedHint = sfcCtx.currentNodeHint;
      const savedId = sfcCtx.currentNodeId;
      const savedType = sfcCtx.currentNodeType;
      const rendered = renderNode(child, {
        formScope: currentFormScope,
        inTableCell: childScope?.inTableCell ?? scope.inTableCell,
      });
      sfcCtx.currentNodeHint = savedHint;
      sfcCtx.currentNodeId = savedId;
      sfcCtx.currentNodeType = savedType;
      return rendered;
    };

    // 当 reactiveRules 接管 disabled/readonly 时，从传给适配器的 node.props 中剔除对应键，避免生成重复属性
    let effectiveNode = node;
    if (
      node.props &&
      ((derived.disabled && 'disabled' in node.props) ||
        (derived.readonly && 'readonly' in node.props))
    ) {
      const nextProps = { ...node.props };
      if (derived.disabled) delete nextProps.disabled;
      if (derived.readonly) delete nextProps.readonly;
      effectiveNode = { ...node, props: nextProps };
    }

    const controlCode = registry.render(effectiveNode, {
      directiveAttrs,
      events,
      formDataVar,
      inTableCell: scope.inTableCell,
      refAttr,
      renderChildren,
      renderSingleNode: renderSingleNodeInScope,
      sfcCtx,
      styleAttrs: controlStyleAttrs,
      vModelBinding,
    });

    if (!shouldWrapFormItem) {
      return controlCode;
    }

    // 包裹 el-form-item 或 a-form-item
    const formItemTag =
      options.targetUi === 'antd' ? 'a-form-item' : 'el-form-item';
    const fieldAttrName = options.targetUi === 'antd' ? 'name' : 'prop';
    const fiAttrs: string[] = [visibilityDir];
    const hasExprLabel =
      isJSExpressionBinding(node.label) || isFormulaExpressionModel(node.label);
    const compiledLabelExpr = hasExprLabel
      ? compileBoundExpression(node.label, sfcCtx, {
          formDataVar,
          inTableCell: scope.inTableCell,
        })
      : undefined;
    if (dynamicAttrVar) {
      if (compiledLabelExpr) {
        fiAttrs.push(
          `:label="${escapeExprAttr(`${dynamicAttrVar}.label ?? (${compiledLabelExpr})`)}"`,
        );
      } else if (
        (typeof node.label === 'string' && node.label) ||
        typeof node.label === 'number' ||
        typeof node.label === 'boolean'
      ) {
        fiAttrs.push(
          `:label="${escapeExprAttr(`${dynamicAttrVar}.label ?? ${toSingleQuotedJsString(String(node.label))}`)}"`,
        );
      } else {
        fiAttrs.push(`:label="${dynamicAttrVar}.label"`);
      }
    } else if (compiledLabelExpr) {
      fiAttrs.push(`:label="${escapeExprAttr(compiledLabelExpr)}"`);
    } else if (
      (typeof node.label === 'string' && node.label) ||
      typeof node.label === 'number' ||
      typeof node.label === 'boolean'
    ) {
      fiAttrs.push(`label="${escapeAttr(String(node.label))}"`);
    }
    if (node.field) {
      if (options.targetUi === 'antd' && node.field.includes('.')) {
        const pathArr = node.field
          .split('.')
          .map((s) => toSingleQuotedJsString(s));
        fiAttrs.push(`:name="[${pathArr.join(', ')}]"`);
      } else {
        fiAttrs.push(`${fieldAttrName}="${escapeAttr(node.field)}"`);
      }
    }
    const rulesVar = compileRulesExpression(
      node,
      derived,
      sfcCtx,
      formDataVar,
      scope.inTableCell,
      currentFormScope,
      formRulesGroups,
    );
    if (rulesVar) {
      fiAttrs.push(`:rules="${escapeExprAttr(rulesVar)}"`);
    }
    fiAttrs.push(...formItemStyleAttrs);

    return buildTag(formItemTag, fiAttrs, controlCode);
  };

  registry = createAdapterRegistry({
    customAdapters: options.customAdapters,
    getDerivedOptionsVar,
    renderSingleNode: (child, childScope) =>
      renderNode(child, {
        formScope: 'default',
        inTableCell: childScope?.inTableCell ?? false,
      }),
    sfcCtx,
    targetUi: options.targetUi,
  });

  // 5. 先递归渲染 <template>（反向触发所有脚本依赖注册）
  const templateBody = ir.schema.schemas
    .map((root) =>
      renderNode(root, { formScope: 'default', inTableCell: false }),
    )
    .filter(Boolean)
    .join('\n');

  // 6. 模板编译结束后，输出合并后的表单校验规则对象与节点门面注册
  emitGroupedFormRules(formRulesGroups, sfcCtx);
  emitNodeFacadeRegistrations(sfcCtx);
  emitContextDestructure(sfcCtx);

  // 7. 组装 <script setup>（7 段式：imports -> constants/hoisted -> states/refs -> computed -> helpers -> methods/handlers -> watchers/lifecycle）
  const formulaHelpers = emitFormulaHelpers(sfcCtx);
  const conditionHelpers = emitConditionHelpers(sfcCtx);

  const scriptParts = [
    sfcCtx.renderImports(),
    sfcCtx.renderHoisted(),
    sfcCtx.renderSection('constants'),
    sfcCtx.renderStates(),
    sfcCtx.renderSection('context'),
    sfcCtx.renderSection('contextInit'),
    sfcCtx.renderSection('facades'),
    sfcCtx.renderSection('computed'),
    sfcCtx.renderSection('helpers'),
    formulaHelpers,
    conditionHelpers,
    sfcCtx.renderSection('methods'),
    sfcCtx.renderSection('handlers'),
    sfcCtx.renderSection('watchers'),
    sfcCtx.renderSection('lifecycle'),
    sfcCtx.renderSection('main'),
  ].filter((part) => Boolean(part && part.trim()));

  const scriptOpen =
    options.lang === 'ts' ? '<script setup lang="ts">' : '<script setup>';
  const scriptBlock = `${scriptOpen}\n${scriptParts.join('\n\n')}\n</script>`;

  const indentedTemplate = templateBody
    ? templateBody
        .split('\n')
        .map((line) => (line ? `  ${line}` : line))
        .join('\n')
    : '  <div class="aigen-page"></div>';
  const templateBlock = `<template>\n${indentedTemplate}\n</template>`;

  const styleBlock = compilePageStyleBlock(ir.schema.css, sfcCtx);

  const sfcContent = [scriptBlock, templateBlock, styleBlock]
    .filter(Boolean)
    .join('\n\n')
    .concat('\n');

  return {
    componentCount: ir.componentCount,
    diagnostics: sfcCtx.diagnostics,
    localComponents: [...sfcCtx.localComponents.values()],
    packages: Object.fromEntries(sfcCtx.packages.entries()),
    sfcContent,
    usedIconNames: [...sfcCtx.usedIconNames],
  };
}
