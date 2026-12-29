import type { ComponentSchema } from '@aigen-designer/types';

import { findSchemaById, resolveFormScopeName } from '@aigen-designer/utils';

export interface SafeProxyPageManager {
  enqueuePendingOperation?: (
    componentId: string,
    op: {
      args: unknown[];
      methodName: string;
      supersedeFormState?: boolean;
      timestamp: number;
    },
  ) => void;
  findInstance?: (
    query: string,
    by?: string,
    scopeName?: string,
  ) =>
    | null
    | undefined
    | {
        __isShellInstance?: boolean;
        exposed?: null | Record<string, unknown>;
      };
  forms?: { value?: Record<string, Record<string, unknown>> };
  pageSchema?: { schemas?: ComponentSchema[] };
  replaceFormData?: (data: Record<string, unknown>, formName?: string) => void;
  resetFormData?: (formName?: string) => void;
  setFormData?: (
    data: Record<string, unknown>,
    formName?: string,
    options?: { replace?: boolean },
  ) => void;
}

export interface SafeProxyOptions {
  componentId: string;
  pageManager: SafeProxyPageManager;
  scopeName?: string;
}

/** 预置常用 Getter 方法的类型安全中立回退表 */
export const SAFE_GETTER_DEFAULTS: Record<string, () => unknown> = {
  getComponentState: () => ({ mounted: false, unmounted: true }),
  getData: () => ({}),
  getFormData: () => ({}),
  getHtml: () => '',
  getNativeRef: () => null,
  getSelectedOptions: () => [],
  getSelectedRowKeys: () => [],
  getSelectedRows: () => [],
  getText: () => '',
  getValue: () => undefined,
};

/**
 * 解析未挂载表单节点对应的 formName，以便安全代理直通 pageManager.forms 响应式存储
 */
function resolveUnmountedFormName(
  componentId: string,
  pageManager: SafeProxyPageManager,
): null | string {
  const schemas = pageManager?.pageSchema?.schemas;
  if (!Array.isArray(schemas) || schemas.length === 0) return null;
  const schema = findSchemaById(schemas, componentId);
  if (!schema || schema.type !== 'form') return null;
  return resolveFormScopeName(schema, schemas);
}

/**
 * 创建生命周期受控的组件安全代理
 * - 拦截 Promise Thenable 与 Symbol 探测，杜绝死锁挂起
 * - 区分 Getter 类型安全中立回退与命令式 Action 状态，规避 TypeError
 * - 未挂载状态支持操作待决排队与安全回放；未挂载表单直通 pageManager 响应式数据存储
 */
export function createSafeComponentProxy(options: SafeProxyOptions) {
  const { componentId, pageManager, scopeName = 'default' } = options;

  return new Proxy({} as Record<string, unknown>, {
    get(_target, propKey: string | symbol) {
      // 1. 拦截 Promise Thenable 与 Symbol 属性，根绝死锁挂起
      if (propKey === 'then' || typeof propKey === 'symbol') {
        return undefined;
      }

      const stringKey = String(propKey);

      // 2. 尝试从活动实例获取真实暴露对象
      const liveInstance = pageManager.findInstance
        ? pageManager.findInstance(componentId, 'id', scopeName)
        : null;
      const isShellInstance = Boolean(
        liveInstance?.__isShellInstance ||
          liveInstance?.exposed?.__isShellInstance,
      );

      if (
        liveInstance?.exposed && // 如果是已暴露的真实属性/方法
        stringKey in liveInstance.exposed
      ) {
        const exposedItem = liveInstance.exposed[stringKey];
        if (typeof exposedItem === 'function') {
          return exposedItem.bind(liveInstance.exposed);
        }
        return exposedItem;
      }

      // AigenNode 早期壳实例尚未挂载真实子组件，缺少目标方法时按未挂载组件处理，
      // 确保未挂载表单快路径与待决操作队列不会在异步组件加载窗口期内被静默丢弃
      const treatAsUnmounted = !liveInstance || isShellInstance;

      // 3. 未挂载表单节点：同步读写 pageManager 表单 store，避免打开弹窗瞬间 getData() 返回 Promise/空对象
      const unmountedFormName = treatAsUnmounted
        ? resolveUnmountedFormName(componentId, pageManager)
        : null;

      if (
        unmountedFormName !== null &&
        (stringKey === 'getData' || stringKey === 'getFormData')
      ) {
        return () =>
          (pageManager.forms?.value?.[unmountedFormName] as
            | Record<string, unknown>
            | undefined) ?? {};
      }

      // 策略 A: 若为查询型 Getter 方法，返回类型安全的中立值，防止下游 TypeError
      if (stringKey in SAFE_GETTER_DEFAULTS) {
        return async () => SAFE_GETTER_DEFAULTS[stringKey]();
      }

      // 策略 B: 状态操作支持待决排队 (Queue-and-Replay)
      const QUEUEABLE_COMMANDS = [
        'setValue',
        'setData',
        'replaceData',
        'resetData',
        'clearValidate',
        'setFormData',
        'setSelection',
        'setOptions',
        'setAttr',
        'clearSort',
        'clearFilters',
        'clearFilter',
        'clearSelection',
        'resetState',
      ];
      if (treatAsUnmounted && QUEUEABLE_COMMANDS.includes(stringKey)) {
        return async (...args: unknown[]) => {
          // 未挂载表单立即同步写入 store，确保紧随其后的 getData()/计算方法同步可见
          let syncedToFormStore = false;
          if (unmountedFormName !== null) {
            if (
              stringKey === 'setData' &&
              args[0] &&
              typeof args[0] === 'object' &&
              typeof pageManager.setFormData === 'function'
            ) {
              pageManager.setFormData(
                args[0] as Record<string, unknown>,
                unmountedFormName,
                args[1] as undefined | { replace?: boolean },
              );
              syncedToFormStore = true;
            } else if (
              stringKey === 'replaceData' &&
              typeof pageManager.replaceFormData === 'function'
            ) {
              pageManager.replaceFormData(
                (args[0] as Record<string, unknown>) ?? {},
                unmountedFormName,
              );
              syncedToFormStore = true;
            } else if (
              stringKey === 'resetData' &&
              typeof pageManager.resetFormData === 'function'
            ) {
              pageManager.resetFormData(unmountedFormName);
              syncedToFormStore = true;
            }
          }

          if (syncedToFormStore) {
            // store 已同步更新：仅入队 clearValidate（同时淘汰此前陈旧的表单写队列项），
            // 避免弹窗重开挂载后重复回放或旧 resetData 覆盖新数据
            if (typeof pageManager.enqueuePendingOperation === 'function') {
              pageManager.enqueuePendingOperation(componentId, {
                args: [],
                methodName: 'clearValidate',
                supersedeFormState: true,
                timestamp: Date.now(),
              });
            }
            return { queued: true, success: true };
          }

          console.warn(
            `[Aigen Proxy]: Component '${componentId}' unmounted (v-if). Enqueuing operation '${stringKey}' for replay.`,
          );
          if (typeof pageManager.enqueuePendingOperation === 'function') {
            pageManager.enqueuePendingOperation(componentId, {
              args,
              methodName: stringKey,
              timestamp: Date.now(),
            });
          }
          return { queued: true, success: true };
        };
      }

      // 策略 C: validate 缺失实例时必须 reject，防止 try { await form.validate() } 假阳性放行空表单
      if (stringKey === 'validate') {
        return async () => {
          const isMounted = Boolean(liveInstance && !isShellInstance);
          const msg = isMounted
            ? `组件 '${componentId}' 未暴露 validate 方法`
            : `未找到或未挂载表单组件 '${componentId}'，无法完成校验`;
          console.warn(`[Aigen Proxy]: ${msg}`);
          throw new Error(msg);
        };
      }

      // 策略 D: 其它控制命令方法优雅失败，提供明确诊断，不使管道崩溃
      return async (..._args: unknown[]) => {
        const isMounted = Boolean(liveInstance && !isShellInstance);
        console.warn(
          `[Aigen Proxy]: Method '${stringKey}' called on ${
            isMounted ? 'component lacking method' : 'unmounted component'
          } '${componentId}'. Gracefully handled.`,
        );
        return {
          componentId,
          methodName: stringKey,
          reason: isMounted ? 'METHOD_NOT_FOUND' : 'COMPONENT_UNMOUNTED',
          success: false,
        };
      };
    },

    has(_target, propKey: string | symbol) {
      if (propKey === 'then' || typeof propKey === 'symbol') {
        return false;
      }
      const stringKey = String(propKey);
      const liveInstance = pageManager.findInstance
        ? pageManager.findInstance(componentId, 'id', scopeName)
        : null;
      if (liveInstance?.exposed && stringKey in liveInstance.exposed) {
        return true;
      }
      return stringKey in SAFE_GETTER_DEFAULTS;
    },
  });
}
