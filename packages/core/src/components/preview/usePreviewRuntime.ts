import type { PreviewValidationState } from '@aigen-designer/preview';
import type { PageSchema } from '@aigen-designer/types';

import type { Ref, ShallowRef } from 'vue';

import {
  computed,
  getCurrentInstance,
  getCurrentScope,
  onScopeDispose,
  onUnmounted,
  ref,
  shallowRef,
  unref,
  watch,
  watchEffect,
} from 'vue';

import {
  extractFormDescriptors,
  extractFormNames,
  hasFormSchemas,
  isPreviewElementVisible,
} from '@aigen-designer/preview';
import { deepToRaw } from '@aigen-designer/utils';

export interface UsePreviewRuntimeOptions {
  /** 控制页面级自定义 CSS 是否注入到 document.head（降级弹层关闭时自动移除） */
  isActive?: Ref<boolean>;
  /** 预览 Schema 快照引用（使用 shallowRef 避免深层 Proxy 包装开销） */
  previewSchema: ShallowRef<null | PageSchema>;
}

interface MountedFormComponentInstance {
  exposed?: {
    form?: null | { $el?: unknown };
    getData?: () => unknown;
    validate?: () => Promise<unknown>;
  };
  proxy?: null | { $el?: unknown };
  subTree?: null | { el?: unknown };
  vnode?: null | { el?: unknown };
}

/**
 * 预览运行态共享逻辑（供独立预览页 AigenPreviewPage 与同页降级工作台共用，消除双份重复代码）：
 * - 仅在调试模式开启时采集表单数据与页面变量，默认纯净态零额外序列化开销；
 * - 直接读取 pageManager.forms / 已挂载可见表单实例，避免条件隐藏节点或未打开弹窗阻塞 builder.ready 导致采集/校验挂起；
 * - 高频输入变更合并至 120ms 宏任务，并在编辑时自动消除陈旧校验错误提示；
 * - 表单校验带并发序号防竞态，且自动跳过已关闭弹窗内隐藏的表单实例；页面级 CSS 注入随生命周期自动回收。
 */
interface PreviewBuilderInstance {
  getForms?: () => Promise<Record<string, unknown>>;
  pageManager?: {
    findInstance?: (id: string) => MountedFormComponentInstance | null;
    forms?: Record<string, unknown> | Ref<Record<string, unknown>>;
    pageFormData?: unknown;
    vars?: unknown;
  };
  ready?: boolean | Ref<boolean>;
  validate: (name?: string) => Promise<unknown>;
  validateAll?: () => Promise<Record<string, unknown>>;
}

function cloneTopLevelSnapshot(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  return Array.isArray(value)
    ? [...value]
    : { ...(value as Record<string, unknown>) };
}

function resolveInstanceElement(
  instance: MountedFormComponentInstance | null | undefined,
): HTMLElement | null {
  if (!instance || typeof HTMLElement === 'undefined') return null;
  const exposedForm = unref(instance.exposed?.form) as
    | null
    | undefined
    | { $el?: unknown };
  const candidates = [
    exposedForm?.$el,
    instance.proxy?.$el,
    instance.subTree?.el,
    instance.vnode?.el,
  ];
  for (const candidate of candidates) {
    if (candidate instanceof HTMLElement) {
      return candidate;
    }
  }
  return null;
}

export function usePreviewRuntime(options: UsePreviewRuntimeOptions) {
  const { isActive, previewSchema } = options;

  const builderRef = ref<null | PreviewBuilderInstance>(null);
  const liveFormData = shallowRef<unknown>({});
  const pageVars = shallowRef<Record<string, unknown>>({});
  const validationState = shallowRef<null | PreviewValidationState>(null);
  const isReadonly = ref(false);
  const isDebugMode = ref(false);
  const renderKey = ref(0);

  const formNames = computed(() => extractFormNames(previewSchema.value));
  const formDescriptors = computed(() =>
    extractFormDescriptors(previewSchema.value),
  );
  const hasForms = computed(() => hasFormSchemas(previewSchema.value));

  let dataRefreshTimer: null | number = null;
  let validateSeq = 0;
  let stopDebugVarsWatch: (() => void) | null = null;

  function stopVarsWatch() {
    if (stopDebugVarsWatch) {
      stopDebugVarsWatch();
      stopDebugVarsWatch = null;
    }
  }

  function startVarsWatch() {
    stopVarsWatch();
    // 仅在调试模式开启时监听 pageManager.vars 变更（脚本 setVar / getter 派生重算 / 表格增删行），
    // 纯净预览态零监听开销，并合并至 120ms 宏任务避免高频重算阻塞主线程
    stopDebugVarsWatch = watch(
      () => {
        const pm = builderRef.value?.pageManager;
        return pm?.vars ? unref(pm.vars) : null;
      },
      () => {
        if (!isDebugMode.value) return;
        scheduleDebugDataRefresh();
      },
      { deep: true },
    );
  }

  function clearPendingDataRefresh() {
    if (dataRefreshTimer !== null) {
      window.clearTimeout(dataRefreshTimer);
      dataRefreshTimer = null;
    }
  }

  function clearRuntimeInspectionData() {
    clearPendingDataRefresh();
    validationState.value = null;
    liveFormData.value = {};
    pageVars.value = {};
  }

  async function collectRuntimeData() {
    if (!isDebugMode.value) return;
    const builder = builderRef.value;
    if (!builder) return;

    try {
      const pm = builder.pageManager;
      const rawVars = pm?.vars ? deepToRaw(unref(pm.vars)) : null;
      pageVars.value =
        rawVars && typeof rawVars === 'object'
          ? { ...(rawVars as Record<string, unknown>) }
          : {};

      // 直接读取 pageManager.forms（O(1) 浅层 Ref），避免 builder.getForms() 内部的 waitReady()
      // 在页面存在条件隐藏字段或未打开弹窗时永久挂起
      const rawForms = pm?.forms ? deepToRaw(unref(pm.forms)) : null;
      if (rawForms && typeof rawForms === 'object') {
        const formsRecord = rawForms as Record<string, unknown>;
        const keys = Object.keys(formsRecord);
        if (keys.length > 0) {
          liveFormData.value = cloneTopLevelSnapshot(
            keys.length === 1 ? formsRecord[keys[0]] : formsRecord,
          );
          return;
        }
      }

      if (pm?.pageFormData) {
        liveFormData.value = cloneTopLevelSnapshot(deepToRaw(pm.pageFormData));
        return;
      }

      if (
        hasForms.value &&
        unref(builder.ready) &&
        typeof builder.getForms === 'function'
      ) {
        const formsMap = await builder.getForms();
        const keys = Object.keys(formsMap);
        liveFormData.value =
          keys.length === 1
            ? cloneTopLevelSnapshot(formsMap[keys[0]])
            : keys.length > 0
              ? cloneTopLevelSnapshot(formsMap)
              : {};
      } else {
        liveFormData.value = {};
      }
    } catch {
      // 渲染尚未就绪时静默忽略，待表单挂载或下次变更刷新
    }
  }

  // O(1) 浅层监听表单容器注册/重置：冷启动刚开启调试模式或点击「重置」重建 Builder 后，
  // 表单一挂载即自动刷新「运行数据」，不依赖可能被条件隐藏节点阻塞的 builder.ready 事件
  watch(
    () => {
      const pm = builderRef.value?.pageManager;
      return pm?.forms ? unref(pm.forms) : null;
    },
    () => {
      if (!isDebugMode.value) return;
      void collectRuntimeData();
    },
  );

  function scheduleDebugDataRefresh() {
    if (!isDebugMode.value) return;
    clearPendingDataRefresh();
    dataRefreshTimer = window.setTimeout(() => {
      dataRefreshTimer = null;
      void collectRuntimeData();
    }, 120);
  }

  function handleBuilderChange() {
    // 用户开始编辑修正表单项时，自动清除过期的校验状态条
    if (validationState.value) {
      validationState.value = null;
    }
    if (!isDebugMode.value) return;
    scheduleDebugDataRefresh();
  }

  function handleBuilderReady() {
    if (!isDebugMode.value) return;
    void collectRuntimeData();
  }

  function handleDebugModeChange(enabled: boolean) {
    isDebugMode.value = enabled;
    if (enabled) {
      startVarsWatch();
      void collectRuntimeData();
    } else {
      stopVarsWatch();
      clearPendingDataRefresh();
    }
  }

  function handleReadonlyChange(readonly: boolean) {
    isReadonly.value = readonly;
  }

  function resetRuntime(nextSchema?: null | PageSchema) {
    validateSeq += 1;
    clearPendingDataRefresh();
    validationState.value = null;
    liveFormData.value = {};
    if (nextSchema !== undefined) {
      previewSchema.value = nextSchema;
    }
    const schemaVars = previewSchema.value?.vars;
    pageVars.value =
      schemaVars && typeof schemaVars === 'object'
        ? { ...(deepToRaw(schemaVars) as Record<string, unknown>) }
        : {};
    renderKey.value += 1;
  }

  function collectVisibleFormInstances(builder: PreviewBuilderInstance) {
    const pm = builder.pageManager;
    if (!pm || typeof pm.findInstance !== 'function') return null;

    const visibleForms: Array<{
      instance: MountedFormComponentInstance;
      name: string;
    }> = [];
    for (const desc of formDescriptors.value) {
      if (!desc.id) continue;
      const instance = pm.findInstance(desc.id);
      if (typeof instance?.exposed?.validate !== 'function') continue;
      // 过滤已关闭弹窗（display: none）等不可见表单，避免对未打开/已关闭的隐藏表单误报校验失败
      if (!isPreviewElementVisible(resolveInstanceElement(instance))) continue;
      visibleForms.push({ instance, name: desc.name });
    }
    return visibleForms;
  }

  async function handleValidate() {
    if (!hasForms.value || !builderRef.value) return;
    const seq = ++validateSeq;
    const builder = builderRef.value;

    try {
      const formResults: Record<string, unknown> = {};
      const visibleForms = collectVisibleFormInstances(builder);

      if (visibleForms !== null) {
        if (visibleForms.length === 0) {
          if (seq !== validateSeq) return;
          validationState.value = {
            message: '当前视图暂无可见的可校验表单（可能位于未展开弹窗内）',
            status: 'success',
          };
          return;
        }

        const settled = await Promise.allSettled(
          visibleForms.map(async ({ instance, name }) => {
            const validateFn = instance.exposed?.validate;
            if (typeof validateFn === 'function') {
              await validateFn();
            }
            const rawData =
              typeof instance.exposed?.getData === 'function'
                ? deepToRaw(instance.exposed.getData())
                : undefined;
            return { data: rawData, name };
          }),
        );
        if (seq !== validateSeq) return;

        let hasFailure = false;
        for (const item of settled) {
          if (item.status === 'fulfilled') {
            formResults[item.value.name] = item.value.data;
          } else {
            hasFailure = true;
          }
        }
        if (hasFailure) {
          validationState.value = {
            message: '表单校验未通过，请检查页面中的红色提示项',
            status: 'error',
          };
          return;
        }
      } else if (typeof builder.validateAll === 'function') {
        Object.assign(formResults, await builder.validateAll());
      } else {
        for (const name of formNames.value) {
          formResults[name] = await builder.validate(name);
        }
      }

      if (seq !== validateSeq) return;
      const keys = Object.keys(formResults);
      if (keys.length === 0) {
        validationState.value = {
          message: '当前视图暂无可见的可校验表单（可能位于未展开弹窗内）',
          status: 'success',
        };
        return;
      }
      liveFormData.value = cloneTopLevelSnapshot(
        keys.length === 1 ? formResults[keys[0]] : formResults,
      );
      validationState.value = {
        message: '表单校验通过，已同步最新校验数据',
        status: 'success',
      };
    } catch {
      if (seq !== validateSeq) return;
      validationState.value = {
        message: '表单校验未通过，请检查页面中的红色提示项',
        status: 'error',
      };
    }
  }

  let previewStyleEl: HTMLStyleElement | null = null;
  watchEffect(() => {
    if (typeof document === 'undefined') return;
    const active = isActive ? isActive.value : true;
    const cssText = active ? (previewSchema.value?.css ?? '') : '';
    if (!cssText.trim()) {
      if (previewStyleEl) {
        previewStyleEl.remove();
        previewStyleEl = null;
      }
      return;
    }
    if (!previewStyleEl) {
      previewStyleEl = document.createElement('style');
      previewStyleEl.dataset.aigenPageCss = 'preview';
      document.head.append(previewStyleEl);
    }
    previewStyleEl.textContent = cssText;
  });

  const disposePreviewRuntime = () => {
    validateSeq += 1;
    stopVarsWatch();
    clearPendingDataRefresh();
    if (previewStyleEl) {
      previewStyleEl.remove();
      previewStyleEl = null;
    }
  };

  if (getCurrentInstance()) {
    onUnmounted(disposePreviewRuntime);
  } else if (getCurrentScope()) {
    onScopeDispose(disposePreviewRuntime);
  }

  return {
    builderRef,
    clearPendingDataRefresh,
    clearRuntimeInspectionData,
    collectRuntimeData,
    formNames,
    handleBuilderChange,
    handleBuilderReady,
    handleDebugModeChange,
    handleReadonlyChange,
    handleValidate,
    hasForms,
    isDebugMode,
    isReadonly,
    liveFormData,
    pageVars,
    renderKey,
    resetRuntime,
    scheduleDebugDataRefresh,
    validationState,
  };
}
