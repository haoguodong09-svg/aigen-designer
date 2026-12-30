import type {
  CodegenTargetUi,
  ComponentCodegenAdapter,
  ComponentCodegenHelperApi,
  ComponentSchema,
} from '@aigen-designer/types';

import type { SfcBuildContext } from '../core/sfcBuildContext';
import type {
  InternalAdapterRenderContext,
  InternalComponentAdapter,
} from './builtin';

import { compileBoundExpression } from '../compilers/expressionCompiler';
import { createAntdAdapters } from './antd';
import { buildDeclarativeAdapterRenderer, BUILTIN_ADAPTERS } from './builtin';
import { createElementPlusAdapters } from './elementPlus';
import {
  buildTag,
  serializePropsObject,
  serializeTemplateProp,
} from './helpers';

export interface AdapterRegistry {
  getBindModel: (type: string) => string;
  render: (node: ComponentSchema, ctx: InternalAdapterRenderContext) => string;
}

function wrapCustomAdapter(
  adapter: ComponentCodegenAdapter,
  renderSingleNode: (
    child: ComponentSchema,
    scope?: { inTableCell?: boolean },
  ) => string,
): InternalComponentAdapter {
  if (typeof adapter.render === 'function') {
    const customRender = adapter.render;
    return (node, ctx) => {
      if (adapter.imports) {
        for (const imp of adapter.imports) {
          ctx.sfcCtx.addImport(imp.source, {
            default: imp.default,
            named: imp.named,
          });
        }
      }
      if (adapter.packages) {
        for (const [pkg, ver] of Object.entries(adapter.packages)) {
          ctx.sfcCtx.addPackage(pkg, ver);
        }
      }
      const api: ComponentCodegenHelperApi = {
        addDiagnostic: (d) => ctx.sfcCtx.addDiagnostic(d),
        addImport: (s, spec) => ctx.sfcCtx.addImport(s, spec),
        addLocalComponent: (name, file) =>
          ctx.sfcCtx.addLocalComponent(name, file),
        addState: (k, c) => ctx.sfcCtx.addState(k, c),
        addStatement: (k, c, sec) => ctx.sfcCtx.addStatement(k, c, sec),
        compileExpression: (val, opts) =>
          compileBoundExpression(val, ctx.sfcCtx, {
            formDataVar: ctx.formDataVar,
            inTableCell: opts?.inTableCell ?? ctx.inTableCell,
          }),
        ensureNodeRef: (n) => ctx.sfcCtx.ensureNodeRef(n),
        hoistValue: (h, v) => ctx.sfcCtx.hoistValue(h, v),
        lang: ctx.sfcCtx.lang,
        mode: ctx.sfcCtx.mode,
        renderChildren: (children, _indent, scope) =>
          ctx.renderChildren(children, scope),
        renderNode: (child, _indent, scope) =>
          (ctx.renderSingleNode ?? renderSingleNode)(child, scope),
        serializeProp: (propName, propVal, opts) =>
          serializeTemplateProp(propName, propVal, ctx.sfcCtx, {
            formDataVar: ctx.formDataVar,
            hoistHint: opts?.hoistHint,
            hoistThreshold: opts?.hoistThreshold,
            inTableCell: opts?.inTableCell ?? ctx.inTableCell,
          }),
        targetUi: ctx.sfcCtx.targetUi,
      };
      return customRender(
        {
          directiveAttrs: ctx.directiveAttrs,
          events: ctx.events,
          formDataVar: ctx.formDataVar,
          inTableCell: ctx.inTableCell,
          node,
          refAttr: ctx.refAttr,
          styleAttrs: ctx.styleAttrs,
          vModelBinding: ctx.vModelBinding,
        },
        api,
      );
    };
  }
  return buildDeclarativeAdapterRenderer(adapter);
}

/**
 * 构建组件适配器注册表，解析优先级：
 * 1. `CodegenOptions.customAdapters[type]`（调用方显式覆写）
 * 2. `ComponentConfigModel.codegen`（来自 pluginManager 注册的业务/第三方自定义组件协议）
 * 3. 目标 UI 组件库适配器（Element Plus 43 / Ant Design Vue 43）
 * 4. Builtin 13 个内置组件适配器
 * 5. 兜底透传渲染 + 输出 UNKNOWN_COMPONENT_FALLBACK 诊断 warning
 */
export function createAdapterRegistry(options: {
  customAdapters?: Record<string, ComponentCodegenAdapter>;
  getDerivedOptionsVar: (node: ComponentSchema) => string | undefined;
  renderSingleNode: (
    child: ComponentSchema,
    scope?: { inTableCell?: boolean },
  ) => string;
  sfcCtx: SfcBuildContext;
  targetUi: CodegenTargetUi;
}): AdapterRegistry {
  const {
    customAdapters,
    getDerivedOptionsVar,
    renderSingleNode,
    sfcCtx,
    targetUi,
  } = options;

  const uiAdapters =
    targetUi === 'antd'
      ? createAntdAdapters(getDerivedOptionsVar)
      : createElementPlusAdapters(getDerivedOptionsVar);

  const resolveCustom = (type: string): ComponentCodegenAdapter | undefined => {
    const direct = customAdapters?.[type];
    if (direct && (!direct.targetUi || direct.targetUi === targetUi)) {
      return direct;
    }
    const fromPlugin = sfcCtx.ir.pluginAdapters[type];
    if (
      fromPlugin &&
      (!fromPlugin.targetUi || fromPlugin.targetUi === targetUi)
    ) {
      return fromPlugin;
    }
    return undefined;
  };

  const getBindModel = (type: string): string => {
    const custom = resolveCustom(type);
    if (custom?.bindModel) return custom.bindModel;

    // 仅对自定义/非内置 UI 组件遵循 ComponentConfigModel.bindModel（避免 Antd 画布切 EP 时沿用旧框架 bindModel）
    const isBuiltInUi =
      Boolean(uiAdapters[type]) || Boolean(BUILTIN_ADAPTERS[type]);
    if (!isBuiltInUi && sfcCtx.ir.pluginBindModels[type]) {
      return sfcCtx.ir.pluginBindModels[type];
    }

    if (targetUi === 'antd') {
      if (type === 'switch') return 'checked';
      if (type === 'upload-file' || type === 'upload-image')
        return 'modelValue';
      return 'value';
    }
    return 'modelValue';
  };

  const render = (
    node: ComponentSchema,
    ctx: InternalAdapterRenderContext,
  ): string => {
    const custom = resolveCustom(node.type);
    if (custom) {
      return wrapCustomAdapter(custom, renderSingleNode)(node, ctx);
    }

    const uiAdapter = uiAdapters[node.type];
    if (uiAdapter) {
      return uiAdapter(node, ctx);
    }

    const builtinAdapter = BUILTIN_ADAPTERS[node.type];
    if (builtinAdapter) {
      return builtinAdapter(node, ctx);
    }

    sfcCtx.addDiagnostic({
      code: 'UNKNOWN_COMPONENT_FALLBACK',
      level: 'warning',
      message: `未找到组件类型 "${node.type}" 的专用出码适配器，已按透传标签降级输出；可通过 ComponentConfigModel.codegen 或 customAdapters 扩展自定义出码。`,
      nodeId: node.id,
      nodeType: node.type,
    });

    const extraAttrs = serializePropsObject(node.props, sfcCtx, {
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    const inner = ctx.renderChildren(node.children);
    return buildTag(
      node.type || 'div',
      [
        ctx.refAttr ?? '',
        ctx.vModelBinding ?? '',
        ...ctx.directiveAttrs,
        ...ctx.styleAttrs,
        ...extraAttrs,
        ...ctx.events,
      ],
      inner,
    );
  };

  return { getBindModel, render };
}
