import type {
  ActionsModel,
  AigenNodeInstance,
  ComponentSchema,
  PageMethods,
  PageSchema,
} from '@aigen-designer/types';

import type { WatchStopHandle } from 'vue';

import {
  getCurrentScope,
  isProxy,
  onScopeDispose,
  reactive,
  ref,
  shallowRef,
  toRaw,
  watch,
  watchEffect,
} from 'vue';

import {
  createEventBus,
  useHookManager,
  useMountMonitor,
  usePageSchema,
} from '@aigen-designer/hooks';
import {
  adaptLegacySchema,
  compileAccessorFunction,
  deepClone,
  deepEqual,
  findSchemas,
  FormulaEngine,
  getMatchedById,
  getValueByPath,
  isJSExpressionVar,
  isStateAccessorVar,
  resolveBoundValue,
  resolveFormScopeName,
  setValueByPath,
  unwrapVarDefaultValue,
} from '@aigen-designer/utils';

import { ActionExecutionEngine } from './actionExecutionEngine';
import { pluginManager } from './pluginManager';
import { createReactiveEngine } from './reactiveRuleEngine';
import { createSafeComponentProxy } from './safeComponentProxy';

// ActionsModel 由 types 包定义（避免反向依赖），此处 re-export 保持 manager 的既有导出面
export type { ActionsModel } from '@aigen-designer/types';
export type ComponentInstances = Record<
  string,
  Record<string, AigenNodeInstance>
>;
export const DEFAULT_SCOPE = 'default';

export function createPageManager() {
  const pageManagerApi: any = {};
  const formulaEngine = new FormulaEngine();
  const componentInstances = ref<ComponentInstances>({});
  const funcs = ref<Record<string, Function>>({});
  // 当前模式 true 设计模式, false 渲染模式
  const isDesignMode = ref(false);
  // 画布交互模拟演练模式（在设计模式下亦可安全模拟事件响应与联动）
  const isInteractiveMode = ref(false);
  // script 错误状态
  const scriptError = ref<Error | null>(null);

  const defaultComponentIds = ref<string[]>([]);

  // 待决操作队列：组件未挂载时的操作暂存，挂载后重放
  const pendingOperations = ref<
    Record<
      string,
      Array<{ args: unknown[]; methodName: string; timestamp: number }>
    >
  >({});

  const FORM_STATE_OPS = new Set(['replaceData', 'resetData', 'setData']);
  const FULL_STATE_OPS = new Set(['replaceData', 'resetData']);

  function enqueuePendingOperation(
    id: string,
    op: {
      args: unknown[];
      methodName: string;
      supersedeFormState?: boolean;
      timestamp: number;
    },
  ) {
    if (!pendingOperations.value[id]) {
      pendingOperations.value[id] = [];
    }
    const queue = pendingOperations.value[id];
    // 全量表单写（resetData / replaceData）或已同步写入 store 的表单操作，淘汰队列中更早的陈旧表单写
    if (FULL_STATE_OPS.has(op.methodName) || op.supersedeFormState) {
      for (let i = queue.length - 1; i >= 0; i--) {
        if (FORM_STATE_OPS.has(queue[i].methodName)) {
          queue.splice(i, 1);
        }
      }
    }
    if (
      op.methodName === 'clearValidate' &&
      queue.some((item) => item.methodName === 'clearValidate')
    ) {
      return;
    }
    // 防止未挂载期间无限累积：保留最近 50 条待决操作
    if (queue.length >= 50) {
      queue.shift();
    }
    queue.push({
      args: op.args,
      methodName: op.methodName,
      timestamp: op.timestamp,
    });
  }

  function replayPendingOperations(id: string, instance: AigenNodeInstance) {
    const queue = pendingOperations.value[id];
    if (!queue || queue.length === 0 || !instance.exposed) {
      return;
    }
    // 仅消费当前实例已暴露的方法；中间态（AigenNode 壳 / AsyncComponentWrapper）
    // 尚未暴露的目标方法保留在队列中，等待真实组件实例挂载后按 FIFO 顺序回放
    const remaining: typeof queue = [];
    for (const op of queue) {
      if (typeof instance.exposed[op.methodName] === 'function') {
        try {
          instance.exposed[op.methodName](...op.args);
        } catch (error) {
          console.error(
            `[Aigen Replay Error] Failed to replay ${op.methodName} on ${id}:`,
            error,
          );
        }
      } else {
        remaining.push(op);
      }
    }
    pendingOperations.value[id] = remaining;
  }

  // 性能文档 P-W7：forms 容器改用 shallowRef，避免容器被深度代理
  // （容器内每个表单数据仍通过 reactive() 保持响应式，见 setFormData）
  const forms = shallowRef<Record<string, unknown>>({});
  // 页面级表单数据：不属于任何 <form> 的元素（直接放在页面/布局容器中）共享此对象。
  // 修复：此前 useFormItem 在无 Form 上下文时回退为「每个节点各自 reactive({})」，
  // 导致字段联动条件 / 公式 $formData 读不到页面级字段，条件联动完全失效。
  const pageFormData = reactive<Record<string, unknown>>({});
  const mountMonitor = useMountMonitor();

  // 初始化
  const { pageSchema, setPageSchema: rawSetPageSchema } = usePageSchema();
  // 存量 Schema 零中断双轨兼容解析
  adaptLegacySchema(pageSchema);

  const hook = useHookManager();

  // P3 页面事件总线（页面级通道）：元素之间解耦通信（B4.4）。
  const pageEventBus = createEventBus('page');
  // P3 全局变量：公式 $vars 上下文与 setVar/getVar 的存储，初值取 pageSchema.vars
  const vars = ref<Record<string, unknown>>({});
  // 状态变量访问器句柄与 setter 拦截映射，页面切换或变量更新时先清理旧监听
  const stateAccessorMap = new Map<string, WatchStopHandle>();
  const stateSetterMap = new Map<string, (value: unknown) => void>();
  const activeGetterKeys = new Set<string>();

  function clearStateAccessors(): void {
    stateAccessorMap.forEach((stop) => stop());
    stateAccessorMap.clear();
    stateSetterMap.clear();
    activeGetterKeys.clear();
  }

  // 记录最近一次已同步到运行态的方法表 / 变量 Schema 快照：
  // init()/reset() 显式同步刷新运行态给 pageSchema.methods/vars 赋值后，
  // 排队的延迟 Vue watch 会因值与快照一致而跳过，避免重复编译方法与
  // 覆盖同 tick 同步写入的 setVar 结果；后续用户修改 / 撤销重做仍会被正常监听。
  let hasSyncedMethodsSnapshot = false;
  let syncedMethodsSnapshot: PageMethods = {};
  let hasSyncedVarsSnapshot = false;
  let syncedVarsSnapshot: Record<string, unknown> = {};

  function isSyncedMethods(methods?: PageMethods): boolean {
    return (
      hasSyncedMethodsSnapshot &&
      deepEqual(methods ?? {}, syncedMethodsSnapshot)
    );
  }

  function recordSyncedMethods(methods?: PageMethods): void {
    hasSyncedMethodsSnapshot = true;
    syncedMethodsSnapshot = deepClone(methods ?? {});
  }

  function isSyncedVars(varsSchema?: Record<string, unknown>): boolean {
    return (
      hasSyncedVarsSnapshot && deepEqual(varsSchema ?? {}, syncedVarsSnapshot)
    );
  }

  function recordSyncedVars(varsSchema?: Record<string, unknown>): void {
    hasSyncedVarsSnapshot = true;
    syncedVarsSnapshot = deepClone(varsSchema ?? {});
  }

  // 新一代响应式规则引擎（首屏即计算 + 条件反转自愈 + computed 脏检查）
  // 显式注入数据源：引擎创建早于 pageManagerApi 组装，若从 pageManager 读取属性会拿到 undefined，
  // 导致 watch 无法追踪表单数据变化（历史缺陷：条件联动/首屏联动不生效的根本原因）。
  const reactiveEngine = createReactiveEngine(pageSchema, pageManagerApi, {
    forms,
    formulaEngine,
    getFieldValue,
    getFormData,
    pageFormData,
    setFieldValue,
    vars,
  });

  function setPageSchema(schema: PageSchema) {
    const hadSchemaMethods = Boolean(
      pageSchema.methods && Object.keys(pageSchema.methods).length > 0,
    );
    adaptLegacySchema(schema);
    rawSetPageSchema(schema);
    if (schema.methods !== undefined) {
      setPageMethods(schema.methods, !isDesignMode.value);
    } else if (hadSchemaMethods) {
      // 从含 methods 的页面切换至无 methods 页面时同步清空旧编译方法，避免残留旧 funcs
      setPageMethods(undefined, !isDesignMode.value);
    }
    applyVarsSchema(schema.vars);
    reactiveEngine.evaluateAllRules();
  }

  function resolveNodeIdByIdOrName(
    queryValue: string,
    scopeName = DEFAULT_SCOPE,
  ): string {
    const scopedMap = componentInstances.value[queryValue];
    if (
      scopedMap?.[scopeName] ||
      (scopeName === DEFAULT_SCOPE &&
        scopedMap &&
        Object.values(scopedMap).some(Boolean))
    ) {
      return queryValue;
    }
    if (pageSchema.schemas?.length) {
      const byId = findSchemas(
        pageSchema.schemas,
        (schema) => schema.id === queryValue,
        true,
      ) as ComponentSchema | false;
      if (byId) return queryValue;
      // 兼容将表单 props.name / schema.name 误传给 this.find(name) / this.findInstance(name) 的场景
      const byName = findSchemas(
        pageSchema.schemas,
        (schema) =>
          schema.props?.name === queryValue || schema.name === queryValue,
        true,
      ) as ComponentSchema | false;
      if (byName && byName.id) {
        return byName.id;
      }
    }
    return queryValue;
  }

  /**
   * 查找组件的exposed属性（集成 SafeComponentProxy 生命周期安全代理）
   * @param queryValue - 要查找的查询值
   * @param queryField - 要查找的查询字段，默认为 "id"
   * @returns - 匹配组件的 SafeComponentProxy 代理或 null
   */
  function find(
    queryValue: string,
    queryField = 'id',
    scopeName = DEFAULT_SCOPE,
  ): AigenNodeInstance['exposed'] | any {
    if (queryField === 'id') {
      return createSafeComponentProxy({
        componentId: resolveNodeIdByIdOrName(queryValue, scopeName),
        pageManager: pageManagerApi,
        scopeName,
      });
    }

    const matchingSchema = findSchemas(
      pageSchema.schemas,
      (schema) => getValueByPath(schema, queryField) === queryValue,
      true,
    ) as ComponentSchema | false;
    const instance = findInstance(queryValue, queryField, scopeName);
    if (instance || (matchingSchema && matchingSchema.id)) {
      const compId =
        matchingSchema && matchingSchema.id ? matchingSchema.id : queryValue;
      return createSafeComponentProxy({
        componentId: compId,
        pageManager: pageManagerApi,
        scopeName,
      });
    }

    return null;
  }

  /**
   * 查找所有匹配的组件的exposed属性
   * @param queryValue - 要查找的查询值
   * @param queryField - 要查找的查询字段，默认为 "id"
   * @returns - 匹配的组件的exposed属性数组
   */
  function findAll(
    queryValue: string,
    queryField = 'id',
    scopeName = DEFAULT_SCOPE,
  ): AigenNodeInstance['exposed'][] {
    const instances = findInstanceAll(queryValue, queryField, scopeName);
    // 返回组件实例的 exposed 属性数组
    return instances.map((instance) => instance.exposed);
  }

  /**
   * 查找组件实例
   * @param queryValue - 要查找的查询值
   * @param queryField - 要查找的查询字段，默认为 "id"
   * @returns - 匹配的组件实例，若无匹配则返回 null
   */
  function findInstance(
    queryValue: string,
    queryField = 'id',
    scopeName = DEFAULT_SCOPE,
  ): AigenNodeInstance | null {
    const pickInstance = (id: string): AigenNodeInstance | null => {
      const scopedMap = componentInstances.value[id];
      if (!scopedMap) return null;
      const exact = scopedMap[scopeName];
      if (exact) return exact;
      // 默认作用域按 id 查找位于具名表单内的子组件时，回退至唯一/首个已挂载作用域实例
      if (scopeName === DEFAULT_SCOPE) {
        const candidates = Object.values(scopedMap).filter(Boolean);
        if (candidates.length > 0) {
          return candidates[0];
        }
      }
      return null;
    };

    // 如果查询字段是 id，直接在组件实例映射中查找（未命中时兼容 props.name / schema.name）
    if (queryField === 'id') {
      const resolvedId = resolveNodeIdByIdOrName(queryValue, scopeName);
      return pickInstance(resolvedId);
    }

    // 通过递归查询所有组件 schema，找到第一个与指定字段和值匹配的 schema
    const matchingSchema = findSchemas(
      pageSchema.schemas,
      (schema) => getValueByPath(schema, queryField) === queryValue,
      true,
    ) as ComponentSchema | false;

    // 如果未找到匹配的 schema，返回 null
    if (!matchingSchema || !matchingSchema.id) {
      return null;
    }

    // 返回组件实例
    return pickInstance(matchingSchema.id);
  }

  /**
   * 查找所有匹配的组件实例
   * @param queryValue - 要查找的查询值
   * @param queryField - 要查找的查询字段，默认为 "id"
   * @returns - 匹配的组件实例数组
   */
  function findInstanceAll(
    queryValue: string,
    queryField = 'id',
    scopeName = DEFAULT_SCOPE,
  ): AigenNodeInstance[] {
    // 如果查询字段是 id，直接返回对应的组件实例数组
    if (queryField === 'id') {
      const instance = componentInstances.value[queryValue]?.[scopeName];

      return instance ? [instance] : [];
    }

    // 通过递归查询所有组件 schema，找到与指定字段和值匹配的 schema
    const matchingSchemas = findSchemas(
      pageSchema.schemas,
      (schema) => getValueByPath(schema, queryField) === queryValue,
    ) as ComponentSchema[];

    // 从匹配的 schema 中获取组件实例
    return matchingSchemas
      .map((schema) => componentInstances.value[schema.id ?? '']?.[scopeName])
      .filter(Boolean); // 过滤掉 undefined 或 null 的实例
  }

  /**
   * 查找组件（废弃）
   * @param queryValue 要查找的查询值
   * @param queryField - 要查找的查询字段 默认值 id
   */
  function getComponent(queryValue: string, queryField = 'id') {
    console.warn(
      '[Aigen 自定义函数]: `getComponent`方法已废弃，后续版本可能移除该函数，请使用`find`方法',
    );
    return find(queryValue, queryField);
  }

  /**
   * 添加组件实例
   * @param id
   * @param instance
   */
  function addComponentInstance(
    id: string,
    instance: AigenNodeInstance,
    scopeName = DEFAULT_SCOPE,
  ) {
    // 如果第一层 id 不存在，先创建一个空对象
    if (!componentInstances.value[id]) {
      componentInstances.value[id] = {};
    }

    // 现在可以安全地存入特定 scopeName 的实例了
    componentInstances.value[id][scopeName] = instance;
    replayPendingOperations(id, instance);
  }
  /**
   * 移除组件实例
   * @param id
   */
  function removeComponentInstance(
    id: string,
    scopeName = DEFAULT_SCOPE,
  ): void {
    delete componentInstances.value[id]?.[scopeName];
  }

  /**
   * 编译页面 JS 方法表（对齐 TinyEngine pageSchema.methods）。
   * 不再支持旧版字符串 script 与 defineExpose 协议。
   */
  function setPageMethods(
    methods: PageMethods | undefined,
    outputError: boolean = false,
  ): void {
    recordSyncedMethods(methods);
    const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

    if (methods === undefined || methods === null) {
      funcs.value = {};
      scriptError.value = null;
      return;
    }

    if (typeof methods !== 'object' || Array.isArray(methods)) {
      const err = new Error('页面方法表 methods 必须是对象');
      scriptError.value = err;
      if (outputError) {
        console.error('[Aigen：页面 JS]异常：methods 必须是对象', methods);
      }
      return;
    }

    // 初始化一个空对象来存储公共方法
    const publicMethods: Record<string, Function> = {};

    // 遍历 pluginManager.publicMethods 对象的属性
    for (const key in pluginManager.publicMethods.methodsMap) {
      if (
        Object.prototype.hasOwnProperty.call(
          pluginManager.publicMethods.methodsMap,
          key,
        )
      ) {
        // 将每个属性的 handler 赋值给新对象的对应属性
        publicMethods[key] =
          pluginManager.publicMethods.methodsMap[key].handler;
      }
    }

    // 页面响应式变量代理：对齐 TinyEngine 直观写法，支持 this.vars.xxx 读写并复用 getVar/setVar（含 setter 拦截器）
    const varsProxy = new Proxy({} as Record<string, unknown>, {
      deleteProperty(_target, prop) {
        if (typeof prop === 'symbol') return false;
        delete (vars.value as Record<string, unknown>)[String(prop)];
        return true;
      },
      get(_target, prop) {
        if (typeof prop === 'symbol') {
          return (vars.value as Record<symbol, unknown>)[prop];
        }
        return getVar(String(prop));
      },
      getOwnPropertyDescriptor(_target, prop) {
        const desc = Object.getOwnPropertyDescriptor(vars.value, prop);
        return desc ? { ...desc, configurable: true } : undefined;
      },
      has(_target, prop) {
        return prop in vars.value;
      },
      ownKeys() {
        return Reflect.ownKeys(vars.value);
      },
      set(_target, prop, value) {
        if (typeof prop === 'symbol') return false;
        setVar(String(prop), value);
        return true;
      },
    });

    const confirmFn = (
      opts:
        | string
        | {
            cancelText?: string;
            content?: string;
            danger?: boolean;
            okText?: string;
            title?: string;
          },
    ): Promise<boolean> => {
      const globalConfirm = (pluginManager.global as Record<string, unknown>)
        .$confirm;
      if (typeof globalConfirm === 'function') {
        try {
          return Promise.resolve(globalConfirm(opts)).then(Boolean);
        } catch (error) {
          console.error('[Aigen:$confirm] 调用异常:', error);
          return Promise.resolve(false);
        }
      }
      console.warn(
        '[Aigen:$confirm] 当前 UI 适配器未注册 pluginManager.global.$confirm，默认返回 false',
      );
      return Promise.resolve(false);
    };

    // 具名表单响应式只读透传代理：支持页面方法中直接读取 this.forms.<formName>.<field>
    const formsProxy = new Proxy({} as Record<string, unknown>, {
      deleteProperty(_target, prop) {
        if (typeof prop === 'symbol') return false;
        console.warn(
          `[Aigen:forms] 不支持直接删除 this.forms.${String(prop)}，请改用 this.find('${String(prop)}').resetData() 操作表单`,
        );
        return true;
      },
      get(_target, prop) {
        if (typeof prop === 'symbol') {
          return (forms.value as Record<symbol, unknown>)[prop];
        }
        return forms.value[String(prop)];
      },
      getOwnPropertyDescriptor(_target, prop) {
        const desc = Object.getOwnPropertyDescriptor(forms.value, prop);
        return desc ? { ...desc, configurable: true } : undefined;
      },
      has(_target, prop) {
        return prop in forms.value;
      },
      ownKeys() {
        return Reflect.ownKeys(forms.value);
      },
      set(_target, prop) {
        if (typeof prop === 'symbol') return false;
        console.warn(
          `[Aigen:forms] this.forms 为只读表单映射，禁止直接赋值 this.forms.${String(prop)} = ...，请改用 this.find('${String(prop)}').setData(...) 或 replaceData(...)`,
        );
        return true;
      },
    });

    const baseContext: Record<string, unknown> = {
      ...publicMethods,
      $confirm: confirmFn,
      deepClone,
      find,
      findAll,
      findInstance,
      findInstanceAll,
      forms: formsProxy,
      getComponent,
      pluginManager,
      publicMethods,
      state: pluginManager.global,
      vars: varsProxy,
    };
    // 通过原型链隔离核心运行时 API 与用户自定义方法：
    // 兄弟方法挂载在 methodContext 自身属性上，支持 this.refreshTable() 互调且不覆盖 find/vars/state 等保留键
    const reservedKeys = new Set(Object.keys(baseContext));
    const methodContext: Record<string, unknown> = Object.create(baseContext);
    const compiled: Record<string, Function> = {};
    const validEntries: Array<[string, string]> = [];
    const errors: string[] = [];
    const registerCompiledMethod = (name: string, fn: Function) => {
      const bound = fn.bind(methodContext);
      compiled[name] = bound;
      if (!reservedKeys.has(name) && !DANGEROUS_KEYS.has(name)) {
        methodContext[name] = bound;
      }
    };

    for (const key of Object.keys(methods)) {
      if (DANGEROUS_KEYS.has(key)) {
        console.warn(`[Aigen:setPageMethods] 忽略危险键名: ${key}`);
        continue;
      }
      if (!/^[A-Z_$][\w$]*$/i.test(key)) {
        errors.push(`方法名 "${key}" 不合法`);
        continue;
      }
      const def = methods[key];
      if (!def || def.type !== 'JSFunction' || typeof def.value !== 'string') {
        errors.push(
          `方法 "${key}" 必须是 { type: 'JSFunction', value: string }`,
        );
        continue;
      }
      validEntries.push([key, def.value]);
    }

    // 尝试批量编译，保证方法间可词法互调与 this.<methodName>() 互调；如批量失败则逐个编译以精确定位出错方法名
    const buildReturnBlock = (names: string[]) =>
      names.length ? `\nreturn { ${names.join(', ')} };` : '\nreturn {};';

    try {
      const code = `const aigen = this;\n${validEntries
        .map(([, val]) => val)
        .join('\n\n')}${buildReturnBlock(validEntries.map(([name]) => name))}`;
      // eslint-disable-next-line no-new-func
      const result = new Function(code).bind(methodContext)() as Record<
        string,
        unknown
      >;
      if (result && typeof result === 'object') {
        for (const [name] of validEntries) {
          if (typeof result[name] === 'function') {
            registerCompiledMethod(name, result[name] as Function);
          }
        }
      }
    } catch {
      for (const [name, val] of validEntries) {
        try {
          const singleCode = `const aigen = this;\n${val}\nreturn typeof ${name} === 'function' ? ${name} : undefined;`;
          // eslint-disable-next-line no-new-func
          const fn = new Function(singleCode).bind(methodContext)();
          if (typeof fn === 'function') {
            registerCompiledMethod(name, fn as Function);
          } else {
            errors.push(`方法 "${name}" 未声明同名函数`);
          }
        } catch (error) {
          const errMsg = error instanceof Error ? error.message : String(error);
          errors.push(`方法 "${name}" 编译失败: ${errMsg}`);
        }
      }
    }

    funcs.value = compiled;

    if (errors.length > 0) {
      const err = new Error(errors.join('；'));
      scriptError.value = err;
      if (outputError) {
        console.error('[Aigen：页面 JS]异常：', err);
      }
    } else {
      scriptError.value = null;
    }
  }

  const actionExecutionEngine = new ActionExecutionEngine({
    forms,
    formulaEngine,
    funcs,
    getFormData: (scopeName?: string) => pageManagerApi.getFormData(scopeName),
    pageEventBus,
    pageManager: pageManagerApi,
    pluginManager,
    vars,
  });

  /**
   * 执行一组操作（支持原生异步 Promise 管道与活动调用栈防环）
   *
   * @param actions 操作数组
   * @param scopeName 作用域名称，默认值为 DEFAULT_SCOPE
   * @param args 其他参数
   */
  function doActions(
    actions: ActionsModel[],
    scopeName = DEFAULT_SCOPE,
    ...args: unknown[]
  ): Promise<any> {
    return actionExecutionEngine.executePipeline(
      actions,
      {},
      scopeName,
      ...args,
    );
  }

  /**
   * 设置设计模式的状态
   * @param isDesign 是否处于设计模式
   */
  function setDesignMode(isDesign: boolean = true): void {
    isDesignMode.value = isDesign;
  }

  function setInteractiveMode(interactive: boolean = true): void {
    isInteractiveMode.value = interactive;
    if (interactive) {
      reactiveEngine.evaluateAllRules();
      return;
    }
    // 退出试运行模式：清空临时交互表单数据并重算规则状态，避免演练残留影响设计态
    Object.keys(pageFormData).forEach((key) => {
      delete pageFormData[key];
    });
    Object.values(forms.value).forEach((formObj) => {
      if (formObj && typeof formObj === 'object') {
        Object.keys(formObj as Record<string, unknown>).forEach((key) => {
          delete (formObj as Record<string, unknown>)[key];
        });
      }
    });
    reactiveEngine.evaluateAllRules();
  }

  function __DEBUG_PIPELINE__() {
    return {
      activeStack: (actionExecutionEngine as any).currentActiveStack,
      chainDepth: (actionExecutionEngine as any).currentChainDepth,
      pendingOperations: pendingOperations.value,
      reactiveState: reactiveEngine.reactiveStateMap,
    };
  }

  function __DUMP_DEPENDENCY_GRAPH__() {
    const rules = pageSchema.reactiveRules || [];
    return rules.map((r) => ({
      condition: r.condition,
      effects: Object.keys(r.effects),
      id: r.id,
      target: r.targetField,
    }));
  }

  function setDefaultComponentIds(schemas: ComponentSchema[]) {
    const componentSchemas = findSchemas(
      schemas,
      () => true,
    ) as ComponentSchema[];
    defaultComponentIds.value = componentSchemas.map(
      (item) => item.id as string,
    );
  }

  /**
   * 按表单名称定位对应的 form schema 节点
   */
  function findFormSchemaByName(formName: string): ComponentSchema | false {
    if (!pageSchema.schemas?.length) return false;
    return findSchemas(
      pageSchema.schemas,
      (schema) =>
        schema.type === 'form' &&
        resolveFormScopeName(schema, pageSchema.schemas) === formName,
      true,
    ) as ComponentSchema | false;
  }

  /**
   * 在指定作用域内查找节点（按 id 或 field）：
   * - 具名表单作用域（非 'default'）：严格限定在该表单子树内查找，禁止跨表单串写/误匹配；
   * - 页面级/default 作用域：在全量 pageSchema.schemas 中查找。
   */
  function findSchemaInScope(
    target: string,
    scopeName?: string,
  ): ComponentSchema | false {
    if (!target || !pageSchema.schemas?.length) return false;
    if (scopeName && scopeName !== DEFAULT_SCOPE) {
      const scopedForm = findFormSchemaByName(scopeName);
      if (scopedForm) {
        const inChildren = findSchemas(
          scopedForm.children ?? [],
          (schema) => schema.id === target || schema.field === target,
          true,
          (node) => node.type !== 'form',
        ) as ComponentSchema | false;
        if (inChildren) return inChildren;
        if (scopedForm.slots) {
          const slotNodes = Object.values(scopedForm.slots).flat();
          const inSlots = findSchemas(
            slotNodes,
            (schema) => schema.id === target || schema.field === target,
            true,
            (node) => node.type !== 'form',
          ) as ComponentSchema | false;
          if (inSlots) return inSlots;
        }
      }
      return false;
    }
    return findSchemas(
      pageSchema.schemas,
      (schema) => schema.id === target || schema.field === target,
      true,
    ) as ComponentSchema | false;
  }

  /**
   * 解析目标标识（组件 id 或 field）对应的表单字段名。
   * 联动的目标通常是组件 id，而表单数据按 field 存储，需要显式转换。
   * @param target 组件 id 或字段名
   * @param scopeName 可选作用域（具名表单时严格限定在该表单内查找）
   * @returns 字段名；无匹配时原样返回
   */
  function resolveFieldName(target: string, scopeName?: string): string {
    if (!target) return target;
    const matched = findSchemaInScope(target, scopeName);
    if (matched && matched.field) return String(matched.field);
    return target;
  }

  /**
   * 获取指定作用域的表单数据对象（可写引用）。
   * 优先使用具名 form 的数据；无 form 时使用页面级共享数据。
   */
  function getScopeFormData(
    scopeName = DEFAULT_SCOPE,
  ): Record<string, unknown> {
    return (forms.value[scopeName] as Record<string, unknown>) ?? pageFormData;
  }

  /**
   * 定位目标字段（按 id 或 field）所属的表单数据容器：
   * - 传入具名 scopeName 时严格优先在该表单子树内解析，未命中则回退至 forms.value[scopeName] ?? pageFormData（绝不跨表单写入其他表单）；
   * - 省略或 'default' 时全局搜索目标节点，若嵌套在某个 <form> 内则使用该表单容器，否则使用 pageFormData。
   */
  function resolveTargetFormData(
    target: string,
    scopeName = DEFAULT_SCOPE,
  ): Record<string, unknown> {
    if (target && pageSchema.schemas?.length) {
      const matched = findSchemaInScope(target, scopeName);
      if (matched && matched.id) {
        const ancestors = getMatchedById(pageSchema.schemas, matched.id);
        for (let i = ancestors.length - 2; i >= 0; i--) {
          const ancestor = ancestors[i];
          if (ancestor?.type === 'form') {
            const formName = resolveFormScopeName(ancestor, pageSchema.schemas);
            return (
              (forms.value[formName] as Record<string, unknown>) ?? pageFormData
            );
          }
        }
        return pageFormData;
      }
    }
    return getScopeFormData(scopeName);
  }

  /**
   * 获取合并后的表单数据快照（页面级字段 + 所有表单字段）。
   * 传入具名 scopeName 时优先覆盖该作用域表单的字段，避免同名跨表单字段被其他表单抢占。
   * 注意：返回新对象，避免引擎/表达式意外改写内部响应式容器。
   */
  function getFormData(scopeName?: string): Record<string, unknown> {
    const formNames = Object.keys(forms.value);
    if (formNames.length === 0) return pageFormData as Record<string, unknown>;
    if (formNames.length === 1) {
      return {
        ...pageFormData,
        ...(forms.value[formNames[0]] as Record<string, unknown>),
      };
    }
    const merged: Record<string, unknown> = { ...pageFormData };
    for (const name of formNames) {
      if (scopeName && scopeName !== DEFAULT_SCOPE && name === scopeName) {
        continue;
      }
      const formObj = forms.value[name];
      if (formObj && typeof formObj === 'object') {
        Object.assign(merged, formObj);
      }
    }
    if (
      scopeName &&
      scopeName !== DEFAULT_SCOPE &&
      forms.value[scopeName] &&
      typeof forms.value[scopeName] === 'object'
    ) {
      Object.assign(merged, forms.value[scopeName]);
    }
    return { ...merged, ...forms.value };
  }

  /**
   * 读取字段值（支持传组件 id，自动解析为所属表单域与 field）
   */
  function getFieldValue(target: string, scopeName = DEFAULT_SCOPE): unknown {
    return getValueByPath(
      resolveTargetFormData(target, scopeName),
      resolveFieldName(target, scopeName),
    );
  }

  /**
   * 写入字段值（支持传组件 id，自动解析为所属表单域与 field），
   * 并通知对应表单项同步校验状态（仅在字段已有错误态时重校验/清除，避免初始化误报错）。
   */
  function setFieldValue(
    target: string,
    value: unknown,
    scopeName = DEFAULT_SCOPE,
  ): void {
    const fieldName = resolveFieldName(target, scopeName);
    const targetData = resolveTargetFormData(target, scopeName);
    const prevValue = getValueByPath(targetData, fieldName);
    setValueByPath(targetData, fieldName, value);
    if (prevValue === value) return;

    // 定位目标节点及其所属表单实例，触发程序化赋值后的校验状态同步
    if (!pageSchema.schemas?.length) return;
    const matched = findSchemaInScope(target, scopeName);
    if (!matched || !matched.id) return;

    const formItemInst = findInstance(`${matched.id}_formItem`);
    const notifyItem = formItemInst?.exposed?.notifyProgrammaticChange as
      | ((val: unknown) => void)
      | undefined;
    if (typeof notifyItem === 'function') {
      notifyItem(value);
      return;
    }

    const ancestors = getMatchedById(pageSchema.schemas, matched.id);
    for (let i = ancestors.length - 2; i >= 0; i--) {
      const ancestor = ancestors[i];
      if (ancestor?.type === 'form' && ancestor.id) {
        const formInst = findInstance(ancestor.id);
        const notifyForm = formInst?.exposed?.notifyFieldChange as
          | ((field: string) => void)
          | undefined;
        if (typeof notifyForm === 'function') {
          notifyForm(fieldName);
        }
        break;
      }
    }
  }

  /**
   * 遍历指定表单的 Schema 子树（含隐藏/未挂载的后代节点），收集各 field 的 defaultValue 基线快照。
   * 遇到嵌套 form / subform 节点时停止向下收集（其拥有独立数据域）。
   */
  function collectFormInitialData(
    formName: string = DEFAULT_SCOPE,
  ): Record<string, any> {
    const baseline: Record<string, any> = {};
    const formSchema = findFormSchemaByName(formName);
    if (!formSchema) return baseline;

    const visit = (nodes?: ComponentSchema[]) => {
      if (!Array.isArray(nodes)) return;
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        if (node.type === 'form' || node.type === 'subform') continue;
        if (
          typeof node.field === 'string' &&
          node.field.length > 0 &&
          node.props?.defaultValue !== undefined
        ) {
          setValueByPath(
            baseline,
            node.field,
            deepClone(node.props.defaultValue),
          );
        }
        if (Array.isArray(node.children)) {
          visit(node.children);
        }
        if (node.slots && typeof node.slots === 'object') {
          for (const slotNodes of Object.values(node.slots)) {
            visit(slotNodes);
          }
        }
      }
    };

    visit(formSchema.children);
    if (formSchema.slots && typeof formSchema.slots === 'object') {
      for (const slotNodes of Object.values(formSchema.slots)) {
        visit(slotNodes);
      }
    }
    return baseline;
  }

  /**
   * 设置表单数据
   * 用于组件内部向表单管理器添加新的表单数据
   * 默认合并到现有数据中；当 options.replace === true 时，先删除不在新数据中的旧键（保留 reactive 对象引用身份）。
   * @param formData 要添加的表单数据对象
   * @param formName 表单名称，默认为 'default'
   * @param options 可选配置（replace: true 原子替换并清除陈旧键）
   * @returns 返回响应式的表单数据
   */
  function cloneFormValue(
    val: unknown,
    seen = new WeakMap<object, unknown>(),
  ): unknown {
    if (val === null || typeof val !== 'object') return val;
    const raw = isProxy(val) ? toRaw(val) : val;
    if (seen.has(raw as object)) {
      return seen.get(raw as object);
    }
    if (raw instanceof Date) {
      return new Date(raw);
    }
    if (Array.isArray(raw)) {
      const clonedArr: unknown[] = [];
      seen.set(raw, clonedArr);
      for (const item of raw) {
        clonedArr.push(cloneFormValue(item, seen));
      }
      return clonedArr;
    }
    const proto = Object.getPrototypeOf(raw);
    if (proto === Object.prototype || proto === null) {
      const clonedObj: Record<string, unknown> = {};
      seen.set(raw, clonedObj);
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        clonedObj[k] = cloneFormValue(v, seen);
      }
      return clonedObj;
    }
    // 保留非普通类实例（如 dayjs / Moment / File）原型链，优先调用实例 clone() 方法
    const cloneable = raw as { clone?: () => unknown };
    if (typeof cloneable.clone === 'function') {
      try {
        return cloneable.clone();
      } catch {
        return raw;
      }
    }
    return raw;
  }

  function setFormData(
    formData: Record<string, unknown>,
    formName: string = DEFAULT_SCOPE,
    options?: { replace?: boolean },
  ) {
    const shouldReplace = options?.replace === true;
    if (forms.value[formName]) {
      // 存在表单数据，保留原 reactive 对象引用身份，属性级增删改维持响应式
      const reactiveFormData = forms.value[formName] as Record<string, unknown>;
      const changedKeys = new Set<string>();

      if (shouldReplace) {
        Object.keys(reactiveFormData).forEach((key) => {
          if (!Object.prototype.hasOwnProperty.call(formData, key)) {
            changedKeys.add(key);
            delete reactiveFormData[key];
          }
        });
      }

      Object.keys(formData).forEach((key) => {
        const nextVal = cloneFormValue(formData[key]);
        if (!Object.is(reactiveFormData[key], nextVal)) {
          changedKeys.add(key);
        }
        reactiveFormData[key] = nextVal;
      });

      if (changedKeys.size > 0 && pageSchema.schemas?.length) {
        const matchedForm = findFormSchemaByName(formName);
        if (matchedForm && matchedForm.id) {
          const formInst = findInstance(matchedForm.id);
          const changedList = [...changedKeys];
          const notifyBatch = formInst?.exposed?.notifyFieldsChange as
            | ((fields: string[]) => void)
            | undefined;
          const notifySingle = formInst?.exposed?.notifyFieldChange as
            | ((field: string) => void)
            | undefined;
          if (typeof notifyBatch === 'function') {
            notifyBatch(changedList);
          } else if (typeof notifySingle === 'function') {
            changedList.forEach((k) => notifySingle(k));
          }
        }
      }

      return reactiveFormData; // 返回已存在的响应式数据
    }
    // 没有表单数据时，创建响应式数据（深拷贝普通数组/对象，防止与 vars/源记录共享引用串改）
    const clonedInitial: Record<string, unknown> = {};
    Object.keys(formData).forEach((key) => {
      clonedInitial[key] = cloneFormValue(formData[key]);
    });
    const reactiveFormData = reactive(clonedInitial);
    // shallowRef 容器只追踪 .value 整体替换，新增表单时替换容器以触发响应式
    forms.value = { ...forms.value, [formName]: reactiveFormData };
    return reactiveFormData; // 返回新创建的响应式数据
  }

  /**
   * 原子替换表单数据（删除所有不在新 data 中的旧键，保留 reactive 引用身份）
   */
  function replaceFormData(
    formData: Record<string, unknown>,
    formName: string = DEFAULT_SCOPE,
  ) {
    return setFormData(formData, formName, { replace: true });
  }

  /**
   * 将指定表单的数据原子重置为 Schema 默认基线（清除所有隐藏/未挂载/多余键），并返回新的基线快照
   */
  function resetFormData(
    formName: string = DEFAULT_SCOPE,
  ): Record<string, any> {
    const baseline = collectFormInitialData(formName);
    setFormData(deepClone(baseline), formName, { replace: true });
    return baseline;
  }

  /**
   * 触发页面事件（P3 页面事件总线，B4.4）：元素之间解耦通信。
   * @param eventName 事件名
   * @param payload 事件载荷，可选
   */
  function emitEvent(eventName: string, payload?: unknown): void {
    pageEventBus.emit(eventName, payload);
  }

  /**
   * 监听页面事件（P3）：注册后收到 emitEvent 触发的同名校验载荷。
   * @param eventName 事件名
   * @param handler 处理函数
   */
  function onEvent(
    eventName: string,
    handler: (payload: unknown) => void,
  ): void {
    pageEventBus.on(eventName, handler);
  }

  /**
   * 设置全局变量（P3）：写入 vars，若变量定义了 setter 访问器则走 setter 拦截。
   * @param key 变量名
   * @param value 变量值
   */
  function setVar(key: string, value: unknown): void {
    const setterFn = stateSetterMap.get(key);
    if (setterFn) {
      setterFn(value);
      return;
    }
    vars.value[key] = value;
  }

  /**
   * 读取全局变量（P3）。
   * @param key 变量名
   * @returns 变量值，未设置时为 undefined
   */
  function getVar(key: string): unknown {
    return vars.value[key];
  }

  function createAccessorContext() {
    return {
      formData: getFormData(),
      forms: forms.value,
      funcs: funcs.value,
      getVar,
      setVar,
      vars: vars.value,
    };
  }

  /**
   * 从 JSExpression 源码中提取 vars.<ident> 依赖（剔除字符串字面量与嵌套属性上的 .vars.）。
   */
  function extractVarExpressionDeps(
    expr: string,
    allKeys: Set<string>,
    selfKey: string,
  ): string[] {
    const stripped = expr.replaceAll(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
    const deps = new Set<string>();
    const re = /(?<![.\w$])vars\.([A-Za-z_$][\w$]*)\b/g;
    for (const match of stripped.matchAll(re)) {
      const dep = match[1];
      if (dep && dep !== selfKey && allKeys.has(dep)) {
        deps.add(dep);
      }
    }
    return [...deps];
  }

  /**
   * 对 pageSchema.vars 做 Kahn 拓扑排序，确保 JSExpression 链式初值按依赖顺序求值
   * （如 allData -> filteredData -> tableData / total）；若存在环依赖则告警并按原序降级。
   */
  function sortVarEntriesTopologically(
    entries: Array<[string, unknown]>,
  ): Array<[string, unknown]> {
    if (entries.length <= 1) return entries;
    const allKeys = new Set(entries.map(([k]) => k));
    const entryMap = new Map(entries);
    const inDegree = new Map<string, number>();
    const dependents = new Map<string, string[]>();

    for (const [key] of entries) {
      inDegree.set(key, 0);
      dependents.set(key, []);
    }

    for (const [key, rawDef] of entries) {
      const rawDefault = unwrapVarDefaultValue(rawDef);
      if (!isJSExpressionVar(rawDefault)) continue;
      const deps = extractVarExpressionDeps(rawDefault.value, allKeys, key);
      inDegree.set(key, deps.length);
      for (const dep of deps) {
        dependents.get(dep)?.push(key);
      }
    }

    const queue: string[] = [];
    for (const [key] of entries) {
      if (inDegree.get(key) === 0) queue.push(key);
    }

    const ordered: Array<[string, unknown]> = [];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (!cur) continue;
      const val = entryMap.get(cur);
      if (entryMap.has(cur)) {
        ordered.push([cur, val]);
      }
      for (const next of dependents.get(cur) ?? []) {
        const nextDeg = (inDegree.get(next) ?? 1) - 1;
        inDegree.set(next, nextDeg);
        if (nextDeg === 0) queue.push(next);
      }
    }

    if (ordered.length < entries.length) {
      const placed = new Set(ordered.map(([k]) => k));
      const cycleKeys: string[] = [];
      for (const entry of entries) {
        if (!placed.has(entry[0])) {
          cycleKeys.push(entry[0]);
          ordered.push(entry);
        }
      }
      console.warn(
        `[Aigen:applyVarsSchema] 检测到变量初值循环依赖: ${cycleKeys.join(', ')}`,
      );
    }

    return ordered;
  }

  /**
   * 解析页面变量 Schema（含普通初值、JSExpression 初值与 getter/setter 访问器）
   * 并重建响应式 watchEffect 依赖链。
   */
  function applyVarsSchema(rawVars?: Record<string, unknown>): void {
    clearStateAccessors();
    const entries = sortVarEntriesTopologically(Object.entries(rawVars ?? {}));

    // 第一轮：按依赖拓扑顺序解析所有变量初值，确保跨变量引用的 JSExpression 与后续 getter 初值就绪
    const nextVars: Record<string, unknown> = {};
    for (const [key, rawDef] of entries) {
      const rawDefault = unwrapVarDefaultValue(rawDef);
      nextVars[key] = isJSExpressionVar(rawDefault)
        ? resolveBoundValue(rawDefault, {
            formData: getFormData(),
            forms: forms.value,
            funcs: funcs.value,
            vars: nextVars,
          })
        : deepClone(rawDefault);
    }
    vars.value = nextVars;

    // 第二轮：注册每个 accessor 的 setter 拦截器与纯返回值型 watchEffect getter
    for (const [key, rawDef] of entries) {
      if (!isStateAccessorVar(rawDef)) continue;
      const { accessor } = rawDef;

      if (accessor.setter?.value) {
        const setterRunner = compileAccessorFunction(accessor.setter.value);
        if (setterRunner) {
          stateSetterMap.set(key, (nextValue: unknown) => {
            try {
              setterRunner(createAccessorContext(), nextValue);
            } catch (error) {
              console.warn(`[Aigen: 变量 ${key} setter 执行报错]`, error);
            }
          });
        }
      }

      if (accessor.getter?.value) {
        const getterRunner = compileAccessorFunction(accessor.getter.value);
        if (getterRunner) {
          const stopHandle = watchEffect(
            () => {
              if (activeGetterKeys.has(key)) return;
              activeGetterKeys.add(key);
              try {
                const nextValue = getterRunner(createAccessorContext());
                if (!Object.is(vars.value[key], nextValue)) {
                  vars.value[key] = nextValue;
                }
              } catch (error) {
                console.warn(`[Aigen: 变量 ${key} getter 执行报错]`, error);
              } finally {
                activeGetterKeys.delete(key);
              }
            },
            { flush: 'sync' },
          );
          stateAccessorMap.set(key, stopHandle);
        }
      }
    }
    recordSyncedVars(rawVars);
  }

  /**
   * 按当前 pageSchema.vars 计算一份「预期运行态变量快照」（不修改任何运行态状态），
   * 用于 hasDirtyRuntimeState() 判断 vars.value 是否被 setVar / 交互演练等写脏。
   */
  function evaluateExpectedVars(
    rawVars?: Record<string, unknown>,
  ): Record<string, unknown> {
    const entries = sortVarEntriesTopologically(Object.entries(rawVars ?? {}));
    const expected: Record<string, unknown> = {};
    const formData = getFormData();
    const formsValue = forms.value;
    const funcsValue = funcs.value;

    for (const [key, rawDef] of entries) {
      const rawDefault = unwrapVarDefaultValue(rawDef);
      expected[key] = isJSExpressionVar(rawDefault)
        ? resolveBoundValue(rawDefault, {
            formData,
            forms: formsValue,
            funcs: funcsValue,
            vars: expected,
          })
        : deepClone(rawDefault);
    }

    const getterEntries = entries.filter(
      ([, rawDef]) =>
        isStateAccessorVar(rawDef) && Boolean(rawDef.accessor?.getter?.value),
    );
    if (getterEntries.length > 0) {
      const maxPasses = Math.max(1, Math.min(3, getterEntries.length));
      for (let pass = 0; pass < maxPasses; pass++) {
        for (const [key, rawDef] of getterEntries) {
          const getterCode = isStateAccessorVar(rawDef)
            ? rawDef.accessor?.getter?.value
            : undefined;
          if (!getterCode) continue;
          const getterRunner = compileAccessorFunction(getterCode);
          if (!getterRunner) continue;
          try {
            expected[key] = getterRunner({
              formData,
              forms: formsValue,
              funcs: funcsValue,
              getVar: (name: string) => expected[name],
              setVar: (name: string, value: unknown) => {
                expected[name] = value;
              },
              vars: expected,
            });
          } catch {
            // 预期快照求值失败时保留初始值，避免脏检查误抛异常
          }
        }
      }
    }

    return expected;
  }

  /**
   * 同步刷新 Schema 运行态（方法表、状态变量访问器与联动规则）。
   * init()/reset() 与用户手动修改 pageSchema 后统一走此入口；内部会记录
   * 已同步快照，确保同一变更排队的延迟 watch 不重复执行、不覆盖后续 setVar。
   */
  function syncSchemaRuntime(schema: PageSchema = pageSchema): void {
    setPageMethods(schema.methods, !isDesignMode.value);
    applyVarsSchema(schema.vars);
    reactiveEngine.evaluateAllRules();
  }

  /**
   * 统一清理全部运行态数据（画布清空 / 重置链路）：
   * 表单数据（页面级 + 具名表单）、规则引擎缓存、页面事件总线、待决操作队列、
   * 变量访问器与运行态方法表。
   */
  function resetRuntimeState(): void {
    for (const key of Object.keys(pageFormData)) {
      delete pageFormData[key];
    }
    const currentForms = forms.value ?? {};
    for (const key of Object.keys(currentForms)) {
      const formData = currentForms[key];
      if (formData && typeof formData === 'object') {
        for (const field of Object.keys(formData as Record<string, unknown>)) {
          delete (formData as Record<string, unknown>)[field];
        }
      }
    }
    forms.value = {};
    reactiveEngine.resetState();
    pageEventBus.clear();
    pendingOperations.value = {};
    clearStateAccessors();
    vars.value = {};
    funcs.value = {};
    scriptError.value = null;
  }

  /**
   * 判断运行态是否存在未随 Schema 重置的脏数据。
   * 干净初始态（页面级/具名表单为空、规则引擎无缓存、待决操作为空、
   * 事件总线无活跃监听与缓存、运行态变量与当前 vars Schema 预期一致）返回 false。
   */
  function hasDirtyRuntimeState(): boolean {
    if (Object.keys(pageFormData).length > 0) return true;
    if (Object.keys(forms.value ?? {}).length > 0) return true;
    // 规则求值正常产物不算脏；setAttr 等外部写入或规则清空后的残留才视为运行态脏
    if (reactiveEngine.hasDirtyState()) return true;
    const pending = pendingOperations.value ?? {};
    if (
      Object.values(pending).some(
        (queue) => Array.isArray(queue) && queue.length > 0,
      )
    ) {
      return true;
    }
    if (pageEventBus.hasActivity()) return true;
    if (!deepEqual(vars.value, evaluateExpectedVars(pageSchema.vars))) {
      return true;
    }
    return false;
  }

  // P3：把页面事件与全局变量方法注册为公共方法（methodsMap），
  // 供「公共函数」类型动作选择与自定义脚本（setMethods 编译时快照 methodsMap）调用。
  // 注意：pluginManager.publicMethods 为模块级单例（多设计器实例共享，见
  // pluginManager.ts 文档化限制），多实例场景下后创建的 pageManager 覆盖前者。
  pluginManager.publicMethods.methodsMap.emitEvent = {
    description: '触发页面事件（emitEvent）',
    handler: (eventName: unknown, payload?: unknown) => {
      emitEvent(String(eventName), payload);
    },
    name: 'emitEvent',
  };
  pluginManager.publicMethods.methodsMap.onEvent = {
    description: '监听页面事件（onEvent）',
    handler: (eventName: unknown, handler: unknown) => {
      onEvent(String(eventName), handler as (payload: unknown) => void);
    },
    name: 'onEvent',
  };
  pluginManager.publicMethods.methodsMap.setVar = {
    description: '设置全局变量（setVar）',
    handler: (key: unknown, value: unknown) => {
      setVar(String(key), value);
    },
    name: 'setVar',
  };
  pluginManager.publicMethods.methodsMap.getVar = {
    description: '读取全局变量（getVar）',
    handler: (key: unknown) => getVar(String(key)),
    name: 'getVar',
  };

  // 监听页面 JS 方法表变更（immediate 保留初始化即编译的行为）
  watch(
    () => pageSchema.methods,
    (methods) => {
      if (isSyncedMethods(methods)) return;
      setPageMethods(methods, !isDesignMode.value);
    },
    { deep: true, immediate: true },
  );

  // 初始化时解析首屏 pageSchema.vars
  applyVarsSchema(pageSchema.vars);

  if (getCurrentScope()) {
    onScopeDispose(clearStateAccessors);
  }

  // 设计态监听 pageSchema.vars 变更（变量面板增删改 / 撤销重做恢复快照），同步刷新页面变量上下文
  watch(
    () => pageSchema.vars,
    (nextVars) => {
      if (!isDesignMode.value) return;
      if (isSyncedVars(nextVars)) return;
      applyVarsSchema(nextVars);
    },
    { deep: true },
  );

  Object.assign(pageManagerApi, {
    __DEBUG_PIPELINE__,
    __DUMP_DEPENDENCY_GRAPH__,
    actionExecutionEngine,
    addComponentInstance,
    applyVarsSchema,
    collectFormInitialData,
    componentInstances,
    defaultComponentIds,
    doActions,
    emitEvent,
    enqueuePendingOperation,
    eventBus: pageEventBus,
    find,
    findAll,
    findInstance,
    findInstanceAll,
    forms,
    formulaEngine,
    funcs,
    // 兼容处理, 后续版本可能会移除
    getComponentInstance: find,
    getFieldValue,
    getFormData,
    getScopeFormData,
    getVar,
    hasDirtyRuntimeState,
    hook,
    isDesignMode,
    isInteractiveMode,
    mountMonitor,
    onEvent,
    pageFormData,
    pageSchema,
    pendingOperations,
    reactiveEngine,
    reactiveStateMap: reactiveEngine.reactiveStateMap,
    removeComponentInstance,
    replaceFormData,
    resetFormData,
    resetRuntimeState,
    resolveFieldName,
    scriptError,
    setDefaultComponentIds,
    setDesignMode,
    setFieldValue,
    setFormData,
    setInteractiveMode,
    setMethods: setPageMethods,
    setPageMethods,
    setPageSchema,
    setVar,
    syncSchemaRuntime,
    vars,
  });

  return pageManagerApi;
}

export type PageManager = ReturnType<typeof createPageManager>;
