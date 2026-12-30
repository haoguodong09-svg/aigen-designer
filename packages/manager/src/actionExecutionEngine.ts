import type {
  ActionsModel,
  PipelineContext,
  PipelineResult,
  TraceContext,
} from '@aigen-designer/types';
import type { FormulaContext } from '@aigen-designer/utils';

import {
  createPropBindingScope,
  evaluateCondition,
  resolveDeepBoundValue,
} from '@aigen-designer/utils';

export interface ActionExecutionOptions {
  forms?: { value?: Record<string, unknown> };
  formulaEngine?: {
    calculate: (expression: string, context?: FormulaContext) => unknown;
  };

  funcs?: { value: Record<string, Function> };
  getFormData?: (scopeName?: string) => Record<string, unknown>;
  pageEventBus?: { emit?: (event: string, ...args: unknown[]) => unknown };
  pageManager?: {
    find?: (id: string, queryField?: string, scopeName?: string) => unknown;
    request?: (
      url: string,
      options: {
        body?: unknown;
        headers?: Record<string, string>;
        method?: string;
      },
    ) => Promise<unknown>;
  };
  pluginManager?: {
    publicMethods?: {
      methodsMap?: Record<string, { handler?: (...args: never[]) => unknown }>;
    };
  };
  vars?: { value?: Record<string, unknown> };
}

function isPromise(val: unknown): val is Promise<unknown> {
  return (
    val !== null &&
    typeof val === 'object' &&
    typeof (val as { then?: unknown }).then === 'function'
  );
}

/**
 * 新一代异步管道执行引擎（Async Pipeline Engine）
 * - 支持混合同步/异步执行，支持 Promise 链式流转（$prev, $steps）
 * - 活动调用栈（Active Call Stack）精准防环，杜绝合法同名方法误杀
 * - 携带因果调用链与 Trace ID 跨总线防环
 */
export class ActionExecutionEngine {
  public static readonly MAX_CHAIN_DEPTH = 30;

  /** 实例级活动调用栈：生命周期跨 doActions 调用，精准检测递归再入与死循环 */
  private currentActiveStack: string[] = [];
  private currentChainDepth = 0;

  constructor(private options: ActionExecutionOptions) {}

  public executePipeline(
    actions: ActionsModel[],
    initialContext: Partial<PipelineContext> = {},
    scopeName = 'default',
    ...rawArgs: unknown[]
  ): Promise<PipelineResult> {
    if (!actions || actions.length === 0) {
      return Promise.resolve({ stepResults: {}, success: true });
    }

    const traceId =
      initialContext.traceId ??
      `trace_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const causalChain = initialContext.causalChain
      ? [...initialContext.causalChain]
      : [];

    const getFormDataSnapshot = (): Record<string, unknown> => {
      if (typeof this.options.getFormData === 'function') {
        return this.options.getFormData(scopeName);
      }
      return {};
    };
    const formsObj = this.options.forms?.value ?? {};

    const ctx: PipelineContext = {
      activeStack: this.currentActiveStack,
      causalChain,
      formData: initialContext.formData ?? getFormDataSnapshot(),
      prevResult: initialContext.prevResult,
      stepResults: initialContext.stepResults ?? {},
      traceId,
      triggerEvent: initialContext.triggerEvent ?? rawArgs,
      vars: this.options.vars?.value ?? {},
      ...initialContext,
    };

    // 同步/异步混合调度器
    const runStep = (
      index: number,
    ): PipelineResult | Promise<PipelineResult> => {
      if (index >= actions.length) {
        return {
          finalResult: ctx.prevResult,
          stepResults: ctx.stepResults,
          success: true,
        };
      }

      const action = actions[index];
      if (action.enabled === false) {
        return runStep(index + 1);
      }

      // 1. 深度安全边界防线
      if (this.currentChainDepth >= ActionExecutionEngine.MAX_CHAIN_DEPTH) {
        console.error(
          `[Aigen Pipeline Error]: Action cascade depth exceeded threshold (${ActionExecutionEngine.MAX_CHAIN_DEPTH}) in Trace [${traceId}]. Aborting.`,
        );
        return {
          error: new Error('Action cascade depth overflow'),
          success: false,
        };
      }

      // 2. 构造动作执行指纹
      const targetIdentifier =
        action.componentId || action.target || action.id || '';
      const actionSignature = `${action.type}:${targetIdentifier}:${action.methodName || ''}`;

      // 💥 真正的递归再入检测：检查实例级活动调用栈 (Active Stack)
      // 若当前栈帧中已包含该签名，说明其未完成便被再次触发（如自身递归或深层环路重入）
      if (this.currentActiveStack.includes(actionSignature)) {
        console.error(
          `[Aigen Pipeline Error]: Re-entrant cyclic execution detected for '${actionSignature}' in Trace [${traceId}]. Active call stack:`,
          this.currentActiveStack,
        );
        return {
          error: new Error(`Cyclic invocation of '${actionSignature}'`),
          success: false,
        };
      }

      // 3. 入栈 (Push) 与记录因果边
      this.currentActiveStack.push(actionSignature);
      this.currentChainDepth++;
      ctx.causalChain.push(actionSignature);

      const popActive = () => {
        this.currentChainDepth--;
        const idx = this.currentActiveStack.lastIndexOf(actionSignature);
        if (idx !== -1) {
          this.currentActiveStack.splice(idx, 1);
        }
      };

      // 4. 评估单步先验条件（与 resolveActionArgs / Codegen 对齐：$event 为剥离行上下文后的首参 eventArgs[0]）
      const maybeRowCtx =
        rawArgs.length > 0 &&
        rawArgs[rawArgs.length - 1] &&
        typeof rawArgs[rawArgs.length - 1] === 'object' &&
        ('record' in (rawArgs[rawArgs.length - 1] as object) ||
          'row' in (rawArgs[rawArgs.length - 1] as object))
          ? rawArgs[rawArgs.length - 1]
          : undefined;
      const eventArgs = maybeRowCtx ? rawArgs.slice(0, -1) : rawArgs;
      const conditionEvent =
        eventArgs.length > 0
          ? eventArgs[0]
          : Array.isArray(ctx.triggerEvent)
            ? ctx.triggerEvent[0]
            : ctx.triggerEvent;
      const currentContext = {
        $event: conditionEvent,
        $formData: ctx.formData,
        $forms: formsObj,
        $prev: ctx.prevResult,
        $steps: ctx.stepResults,
        $vars: ctx.vars,
        event: conditionEvent,
        formData: ctx.formData,
        forms: formsObj,
        prev: ctx.prevResult,
        steps: ctx.stepResults,
        vars: ctx.vars,
      };

      if (
        action.condition &&
        !evaluateCondition(action.condition, currentContext)
      ) {
        popActive();
        return runStep(index + 1);
      }

      const executeCurrentAction = (): Promise<unknown> | unknown => {
        try {
          const resolved = this.resolveActionArgs(
            action,
            ctx,
            currentContext,
            rawArgs,
          );
          if (resolved.skip) {
            return undefined;
          }
          return this.executeSingleAction(
            action,
            scopeName,
            resolved.args,
            ctx,
          );
        } catch (error) {
          console.error(
            `[Aigen Action Error] Step ${index + 1} (${action.methodName || action.type}) failed:`,
            error,
          );
          if (action.onError === 'continue') {
            return undefined;
          }
          throw error;
        }
      };

      const handleStepResult = (
        result: unknown,
      ): PipelineResult | Promise<PipelineResult> => {
        popActive();
        ctx.prevResult = result;
        if (action.id) {
          ctx.stepResults[action.id] = result;
        }
        return runStep(index + 1);
      };

      const handleStepError = (err: unknown): PipelineResult => {
        popActive();
        if (action.onError === 'continue') {
          return runStep(index + 1) as PipelineResult;
        }
        return {
          error: err,
          failedActionId: action.id,
          success: false,
        };
      };

      // 延迟分支处理：若指定了 delay > 0，兼容独立非阻塞延迟执行
      if (typeof action.delay === 'number' && action.delay > 0) {
        popActive();
        window.setTimeout(() => {
          this.currentActiveStack.push(actionSignature);
          this.currentChainDepth++;
          try {
            const res = executeCurrentAction();
            if (isPromise(res)) {
              res
                .then((val) => {
                  ctx.prevResult = val;
                  if (action.id) ctx.stepResults[action.id] = val;
                })
                .catch((error) =>
                  console.error('[Aigen Delayed Action Error]:', error),
                )
                .finally(() => popActive());
            } else {
              ctx.prevResult = res;
              if (action.id) ctx.stepResults[action.id] = res;
              popActive();
            }
          } catch (error) {
            popActive();
            console.error('[Aigen Delayed Action Error]:', error);
          }
        }, action.delay);

        return runStep(index + 1);
      }

      try {
        const stepResult = executeCurrentAction();
        return isPromise(stepResult)
          ? stepResult.then(handleStepResult).catch(handleStepError)
          : handleStepResult(stepResult);
      } catch (error) {
        return handleStepError(error);
      }
    };

    const outcome = runStep(0);
    return isPromise(outcome) ? outcome : Promise.resolve(outcome);
  }

  /**
   * API 请求动作：target 为 URL，methodName 为 http 方法（默认 GET），
   * args[0] 为请求数据（对象/原始值）。
   * 优先使用宿主注入的 pageManager.request（便于统一鉴权/拦截），
   * 未注入时回退到全局 fetch。
   */
  private async executeApiAction(
    action: ActionsModel,
    args: unknown[],
  ): Promise<unknown> {
    const rawTarget =
      typeof action.target === 'string' && action.target.trim() !== ''
        ? action.target
        : undefined;
    let url: unknown = rawTarget;
    let body: unknown;
    if (rawTarget) {
      body = args[1] ?? args[0];
    } else if (typeof args[0] === 'string' && args[0].trim() !== '') {
      url = args[0];
      body = args[1];
    } else if (typeof args[1] === 'string' && args[1].trim() !== '') {
      url = args[1];
      body = args[0];
    }
    if (typeof url !== 'string' || !url.trim()) {
      console.warn('[Aigen Action]: API 请求缺少 URL');
      return undefined;
    }
    const method = (action.methodName || 'get').toUpperCase();
    const headers = (args[2] as Record<string, string>) || {};

    if (typeof this.options.pageManager?.request === 'function') {
      return await this.options.pageManager.request(url, {
        body,
        headers,
        method,
      });
    }

    if (typeof fetch !== 'function') {
      console.warn('[Aigen Action]: 当前环境不支持 fetch，API 动作已跳过');
      return undefined;
    }

    // GET / HEAD：把请求数据转为 query string（与面板提示一致）
    let finalUrl = url;
    if (
      ['GET', 'HEAD'].includes(method) &&
      body &&
      typeof body === 'object' &&
      !Array.isArray(body)
    ) {
      const params = new URLSearchParams();
      Object.entries(body as Record<string, unknown>).forEach(
        ([key, value]) => {
          if (value === undefined || value === null) return;
          if (Array.isArray(value)) {
            value.forEach((item) => params.append(key, String(item)));
          } else {
            params.append(key, String(value));
          }
        },
      );
      const query = params.toString();
      if (query) {
        finalUrl += `${finalUrl.includes('?') ? '&' : '?'}${query}`;
      }
    }

    const hasBody = !['GET', 'HEAD'].includes(method) && body !== undefined;
    const response = await fetch(finalUrl, {
      body: hasBody ? JSON.stringify(body) : undefined,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      method,
    });
    if (!response.ok) {
      throw new Error(
        `API 请求失败：${response.status} ${response.statusText}`,
      );
    }
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      return await response.json();
    }
    return await response.text();
  }

  private executeSingleAction(
    action: ActionsModel,
    scopeName: string,
    args: unknown[],
    ctx: PipelineContext,
  ): unknown {
    switch (action.type) {
      case 'api': {
        return this.executeApiAction(action, args);
      }

      case 'component': {
        const targetId = action.componentId || action.target;
        if (!targetId) {
          console.warn('[Aigen Action]: 未指定 target/componentId');
          return undefined;
        }

        const component = this.options.pageManager?.find
          ? this.options.pageManager.find(targetId, 'id', scopeName)
          : null;

        if (!component) {
          console.warn(`[Aigen：组件${targetId}]未找到`);
          return undefined;
        }

        const method = (component as Record<string, unknown>)[
          action.methodName
        ];
        if (typeof method !== 'function') {
          console.warn(
            `[Aigen：组件${targetId}]不存在函数方法 '${action.methodName}'`,
          );
          return undefined;
        }

        return (method as (...methodArgs: unknown[]) => unknown)(...args);
      }

      case 'custom': {
        const customFunc = this.options.funcs?.value?.[action.methodName];
        if (typeof customFunc === 'function') {
          return (customFunc as (...fnArgs: unknown[]) => unknown)(...args);
        }
        console.warn(`[Aigen：自定义函数(${action.methodName})]未定义`);
        return undefined;
      }

      case 'event': {
        const eventName =
          action.target || action.methodName || (action.id as string);
        if (!eventName) {
          console.warn('[Aigen Action]: 事件广播缺少事件名');
          return undefined;
        }
        if (this.options.pageEventBus?.emit) {
          // 兼容两种参数布局：
          // 1) args = [payload]（推荐：事件名在 methodName/target 中）
          // 2) args = [eventName, payload]（旧/手工配置，首参等于事件名时取次参）
          const payload: unknown =
            args.length > 1 && args[0] === eventName ? args[1] : args[0];
          const tracePayload: TraceContext = {
            causalChain: ctx.causalChain,
            depth: ctx.causalChain.length,
            traceId: ctx.traceId,
          };
          return this.options.pageEventBus.emit(eventName, payload, {
            $traceContext: tracePayload,
          });
        }
        return undefined;
      }

      case 'navigate': {
        const url = action.target || (args[0] as string);
        if (!url) {
          console.warn('[Aigen Action]: 页面跳转缺少 URL');
          return undefined;
        }
        const target = (args[1] as string) || '_self';
        window.open(url, target);
        return undefined;
      }

      case 'public': {
        const publicMethod =
          this.options.pluginManager?.publicMethods?.methodsMap?.[
            action.methodName
          ];
        if (typeof publicMethod?.handler === 'function') {
          return (publicMethod.handler as (...fnArgs: unknown[]) => unknown)(
            ...args,
          );
        }
        console.warn(`[Aigen：公共函数(${action.methodName})]未注册`);
        return undefined;
      }

      default: {
        console.warn(`未知的动作类型: ${action.type}`);
        return undefined;
      }
    }
  }

  private resolveActionArgs(
    action: ActionsModel,
    _ctx: PipelineContext,
    formulaContext: Record<string, unknown>,
    fallbackArgs: unknown[],
  ): { args: unknown[]; skip: boolean } {
    let methodArgs: unknown[];

    if (action.args !== undefined && action.args !== null) {
      if (typeof action.args === 'string') {
        try {
          const parsed = JSON.parse(action.args);
          methodArgs = Array.isArray(parsed) ? parsed : [parsed];
        } catch (error) {
          console.warn(
            `[Aigen：动作(${action.methodName})]args 非法 JSON，已跳过该动作`,
            { args: action.args, error },
          );
          return { args: [], skip: true };
        }
      } else if (Array.isArray(action.args)) {
        methodArgs = action.args;
      } else {
        methodArgs = [action.args];
      }
    } else {
      methodArgs = fallbackArgs;
    }

    // 表达式求值：统一递归支持 JSExpression 与 FormulaExpressionModel（并透传 TableCellScope 行上下文）
    const maybeRowCtx =
      fallbackArgs.length > 0 &&
      fallbackArgs[fallbackArgs.length - 1] &&
      typeof fallbackArgs[fallbackArgs.length - 1] === 'object' &&
      ('record' in (fallbackArgs[fallbackArgs.length - 1] as object) ||
        'row' in (fallbackArgs[fallbackArgs.length - 1] as object))
        ? (fallbackArgs[fallbackArgs.length - 1] as {
            record?: Record<string, unknown>;
            row?: Record<string, unknown>;
            rowIndex?: number;
            text?: unknown;
          })
        : undefined;
    const eventArgs = maybeRowCtx ? fallbackArgs.slice(0, -1) : fallbackArgs;
    const jsEventPayload =
      eventArgs.length > 0
        ? eventArgs[0]
        : Array.isArray(_ctx.triggerEvent)
          ? _ctx.triggerEvent[0]
          : _ctx.triggerEvent;
    const bindingCtx = {
      ...createPropBindingScope({
        $event: jsEventPayload,
        $forms:
          (formulaContext.$forms as Record<string, unknown>) ??
          this.options.forms?.value ??
          {},
        event: jsEventPayload,
        formData: (formulaContext.formData as Record<string, unknown>) ?? {},
        forms:
          (formulaContext.forms as Record<string, unknown>) ??
          this.options.forms?.value ??
          {},
        funcs: this.options.funcs?.value ?? {},
        record: maybeRowCtx?.record,
        row: maybeRowCtx?.row,
        rowIndex: maybeRowCtx?.rowIndex,
        state: this.options.pageManager,
        text: maybeRowCtx?.text,
        vars: (formulaContext.vars as Record<string, unknown>) ?? {},
      }),
      formulaContext,
      formulaEngine: this.options.formulaEngine,
    };
    const resolvedArgs = methodArgs.map((arg: unknown) => {
      if (typeof arg === 'string') {
        const trimmed = arg.trim();
        // 兼容解包被多余成对引号包裹的静态字符串参数（如 "\"qty\"" 或 "'qty'" -> "qty"）
        if (
          trimmed.length >= 2 &&
          ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
            (trimmed.startsWith("'") && trimmed.endsWith("'")))
        ) {
          let unwrapped: string | undefined;
          if (trimmed.startsWith('"')) {
            try {
              const parsed = JSON.parse(trimmed) as unknown;
              if (typeof parsed === 'string') {
                unwrapped = parsed;
              }
            } catch {
              // 非法 JSON 字符串字面量保持原样
            }
          } else {
            unwrapped = trimmed.slice(1, -1);
          }
          if (unwrapped !== undefined) {
            console.warn(
              `[Aigen Action]: 动作(${action.methodName || action.type})传入了双重引号包裹的静态参数 ${JSON.stringify(arg)}，已自动解包为 "${unwrapped}"；建议直接写为普通字符串 "${unwrapped}"`,
            );
            return unwrapped;
          }
        }
      }
      if (maybeRowCtx && typeof arg === 'string') {
        const trimmed = arg.trim();
        const match = trimmed.match(
          /^(row|record|rowIndex|text)(?:\.([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*))?$/,
        );
        if (match) {
          const rootKey = match[1];
          const rootVal =
            rootKey === 'row'
              ? (maybeRowCtx.row ?? maybeRowCtx.record)
              : rootKey === 'record'
                ? (maybeRowCtx.record ?? maybeRowCtx.row)
                : rootKey === 'rowIndex'
                  ? maybeRowCtx.rowIndex
                  : maybeRowCtx.text;
          console.warn(
            `[Aigen Action]: 表格插槽动作(${action.methodName || action.type})传入了裸字符串 "${trimmed}"，已按行作用域自动解析；建议改为 { "type": "JSExpression", "value": "${trimmed}" }`,
          );
          if (!match[2]) return rootVal;
          let cur: unknown = rootVal;
          for (const seg of match[2].split('.')) {
            if (cur === null || cur === undefined || typeof cur !== 'object') {
              return undefined;
            }
            cur = (cur as Record<string, unknown>)[seg];
          }
          return cur;
        }
      }
      return resolveDeepBoundValue(arg, bindingCtx);
    });

    return { args: resolvedArgs, skip: false };
  }
}
