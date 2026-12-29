import type { PageManager } from '@aigen-designer/manager';
import type {
  ComponentConfigModel,
  ComponentSchema,
  ComponentType,
  SlotConfigModel,
} from '@aigen-designer/types';

import type { ComputedRef, InjectionKey } from 'vue';

import { computed, inject, provide, ref, watch } from 'vue';

import { PAGE_MANAGER_KEY } from './usePageManager';

export interface CanvasModalContext {
  activeModalIds: ComputedRef<string[]>;
  closeModal: (id: string) => void;
  getModalDepth: (id: string) => number;
  getTeleportContainer: () => HTMLElement | undefined;
  isModalOpen: (id: string) => boolean;
  openModal: (id: string) => void;
  resetOpenModals: () => void;
  setTeleportContainer: (el: HTMLElement | null | undefined) => void;
  syncOpenModals: (existingModalIds: Iterable<string>) => void;
  toggleModal: (id: string) => boolean;
}

export const DESIGN_CANVAS_MODAL_KEY: InjectionKey<CanvasModalContext> =
  Symbol('designCanvasModal');

export const IN_EDIT_CANVAS_KEY: InjectionKey<boolean> = Symbol('inEditCanvas');

export interface CanvasModalContextOptions {
  onCloseModal?: (closedId: string, remainingTopId: null | string) => void;
  resolveModalChain?: (id: string) => string[];
}

/**
 * 创建画布设计态模态框上下文，使用「单分支有序激活栈」管理模态框显隐：
 * - 同级/跨分支弹窗互斥：同一时刻仅允许一条分支处于展开态；
 * - 嵌套弹窗共展：打开嵌套子弹窗时自动展开其全部祖先弹窗链路；
 * - 初始/重载页面默认全收起（activeModalIds = []），不主动遮挡画布。
 */
export function createCanvasModalContext(
  options?: CanvasModalContextOptions,
): CanvasModalContext {
  const activeIds = ref<string[]>([]);
  let teleportContainer: HTMLElement | null | undefined = null;

  const activeModalIds = computed(() => activeIds.value);

  function getModalDepth(id: string): number {
    if (!id) return -1;
    return activeIds.value.indexOf(id);
  }

  function isModalOpen(id: string): boolean {
    return getModalDepth(id) !== -1;
  }

  function openModal(id: string): void {
    if (!id) return;
    const rawChain = options?.resolveModalChain?.(id);
    const chain =
      Array.isArray(rawChain) && rawChain.length > 0 ? [...rawChain] : [id];
    if (chain[chain.length - 1] !== id) {
      chain.push(id);
    }
    // 去重保序，保留祖先 -> 目标弹窗链路，同时自动收起非同分支的其余弹窗
    const next: string[] = [];
    for (const item of chain) {
      if (item && !next.includes(item)) {
        next.push(item);
      }
    }
    activeIds.value = next;
  }

  function closeModal(id: string): void {
    if (!id) return;
    const idx = activeIds.value.indexOf(id);
    if (idx === -1) return;
    const next = activeIds.value.slice(0, idx);
    activeIds.value = next;
    const remainingTopId = next.length > 0 ? next[next.length - 1] : null;
    options?.onCloseModal?.(id, remainingTopId);
  }

  function toggleModal(id: string): boolean {
    if (!id) return false;
    const currentTop =
      activeIds.value.length > 0
        ? activeIds.value[activeIds.value.length - 1]
        : null;
    // 当前弹窗已位于栈顶（最前展示）时再次点击将其收起；
    // 若未打开或仅为外层父弹窗（其内部尚有子弹窗在栈顶），则切换聚焦到该弹窗
    if (currentTop === id) {
      closeModal(id);
      return false;
    }
    openModal(id);
    return true;
  }

  function resetOpenModals(): void {
    activeIds.value = [];
  }

  function syncOpenModals(existingModalIds: Iterable<string>): void {
    if (activeIds.value.length === 0) return;
    const existingSet = new Set(existingModalIds);
    const next = activeIds.value.filter((id) => existingSet.has(id));
    if (next.length !== activeIds.value.length) {
      activeIds.value = next;
    }
  }

  function setTeleportContainer(el: HTMLElement | null | undefined): void {
    teleportContainer = el ?? null;
  }

  function getTeleportContainer(): HTMLElement | undefined {
    return teleportContainer ?? undefined;
  }

  return {
    activeModalIds,
    closeModal,
    getModalDepth,
    getTeleportContainer,
    isModalOpen,
    openModal,
    resetOpenModals,
    setTeleportContainer,
    syncOpenModals,
    toggleModal,
  };
}

export function provideCanvasModalContext(
  options?: CanvasModalContextOptions,
): CanvasModalContext {
  const ctx = createCanvasModalContext(options);
  provide(DESIGN_CANVAS_MODAL_KEY, ctx);
  return ctx;
}

export function useCanvasModalContext(): CanvasModalContext | null {
  return inject(DESIGN_CANVAS_MODAL_KEY, null);
}

/**
 * 标记当前子树处于画布节点渲染区（仅在 AigenNodeItem 内提供），
 * 用于区分画布节点与设计器外围弹窗（Preview / PreviewJson / ActionModal）。
 */
export function provideInEditCanvas(inCanvas: boolean = true): void {
  provide(IN_EDIT_CANVAS_KEY, inCanvas);
}

export function useInEditCanvas(): boolean {
  return inject(IN_EDIT_CANVAS_KEY, false);
}

export interface UseModalAdapterOptions {
  attrs: Record<string, any>;
  emit: (
    event: 'close' | 'ok' | 'update:modelValue' | 'update:open',
    ...args: any[]
  ) => void;
  props: {
    cancelButtonProps?: Record<string, any>;
    cancelText?: null | string;
    componentSchema?: ComponentSchema;
    defaultOpen?: boolean;
    footer?: boolean;
    hideCancel?: boolean;
    hideConfirm?: boolean;
    okButtonProps?: Record<string, any>;
    okText?: null | string;
    open?: boolean;
    showCancel?: boolean;
    showOk?: boolean;
    visible?: boolean;
    width?: string;
  };
  slots?: Record<string, unknown>;
}

function isPlainRecord(val: unknown): val is Record<string, any> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function isButtonHiddenByProps(btnProps: unknown): boolean {
  if (!isPlainRecord(btnProps)) return false;
  if (btnProps.hidden === true) return true;
  const style = btnProps.style;
  if (typeof style === 'string') {
    return /(?:^|;)\s*display\s*:\s*none\b/i.test(style);
  }
  if (isPlainRecord(style) && typeof style.display === 'string') {
    return style.display.trim().toLowerCase() === 'none';
  }
  return false;
}

function sanitizeButtonProps(btnProps: unknown): Record<string, any> {
  if (!isPlainRecord(btnProps)) return {};
  const { hidden: _hidden, ...rest } = btnProps;
  return rest;
}

function resolveBooleanFlag(
  propVal: boolean | undefined,
  attrVal: unknown,
  schemaVal: unknown,
): boolean | undefined {
  if (typeof propVal === 'boolean') return propVal;
  if (typeof attrVal === 'boolean') return attrVal;
  if (typeof schemaVal === 'boolean') return schemaVal;
  return undefined;
}

function resolveFooterTextMeta(
  schemaProps: Record<string, any> | undefined,
  propVal: null | string | undefined,
  attrVal: unknown,
  key: 'cancelText' | 'okText',
  fallback: string,
): { explicitlyEmpty: boolean; text: string } {
  const hasSchema = Boolean(
    schemaProps && key in schemaProps && schemaProps[key] !== undefined,
  );
  const raw = hasSchema
    ? schemaProps?.[key]
    : attrVal === undefined
      ? propVal
      : attrVal;

  if (raw === null) {
    return { explicitlyEmpty: true, text: '' };
  }
  if (typeof raw === 'string') {
    if (raw.trim() === '') {
      return { explicitlyEmpty: true, text: '' };
    }
    return { explicitlyEmpty: false, text: raw };
  }
  return { explicitlyEmpty: false, text: fallback };
}

/**
 * 两端模态框组件（Antd / ElementPlus）共享的状态与模式适配器：
 * 1. 设计器自身弹窗壳（Preview / PreviewJson / ActionModal）：保持全屏级大尺寸弹窗行为；
 * 2. 画布设计态（inEditCanvas && !isInteractiveMode）：在 .aigen-edit-range 内渲染居中可编辑弹窗卡片，支持独立展开/收起；
 * 3. 运行态 / 预览 / 交互演练态：使用真实 UI 库弹窗并维护独立 visible 状态，响应 open/close/toggle 动作。
 */
export function useModalAdapter({
  attrs,
  emit,
  props,
  slots,
}: UseModalAdapterOptions) {
  const inEditCanvas = useInEditCanvas();
  const canvasModal = useCanvasModalContext();
  const pageManager = inject<null | PageManager>(PAGE_MANAGER_KEY, null);

  const confirmLoading = ref(false);
  const customTitle = ref<null | string>(null);

  const isCanvasNode = computed(() => Boolean(props.componentSchema?.id));
  const isDesignerShell = computed(() => !inEditCanvas && !isCanvasNode.value);
  const isInteractiveCanvasMode = computed(() =>
    Boolean(
      inEditCanvas &&
        isCanvasNode.value &&
        pageManager?.isInteractiveMode?.value === true,
    ),
  );
  const isCanvasDesignMode = computed(() =>
    Boolean(
      inEditCanvas &&
        isCanvasNode.value &&
        pageManager?.isInteractiveMode?.value !== true,
    ),
  );

  const isCanvasModalExpanded = computed(() => {
    const id = props.componentSchema?.id;
    if (!id) return false;
    return canvasModal ? canvasModal.isModalOpen(id) : false;
  });

  const canvasModalDepth = computed(() => {
    const id = props.componentSchema?.id;
    if (!id || !canvasModal) return -1;
    return canvasModal.getModalDepth(id);
  });

  const canvasTeleportContainer = computed(() =>
    isCanvasDesignMode.value ? canvasModal?.getTeleportContainer() : undefined,
  );

  const resolvedDefaultOpen = computed(() =>
    Boolean(props.defaultOpen ?? props.componentSchema?.props?.defaultOpen),
  );

  // 兼容三种受控协议：modelValue > open > visible（支持声明式 JSExpression 绑定）
  const controlledVisible = computed<boolean | undefined>(() => {
    if (attrs.modelValue !== undefined) return Boolean(attrs.modelValue);
    if (props.open !== undefined) return Boolean(props.open);
    if (attrs.open !== undefined) return Boolean(attrs.open);
    if (props.visible !== undefined) return Boolean(props.visible);
    if (attrs.visible !== undefined) return Boolean(attrs.visible);
    return undefined;
  });

  const innerVisible = ref(
    controlledVisible.value === undefined
      ? !isDesignerShell.value && !isCanvasDesignMode.value
        ? resolvedDefaultOpen.value
        : false
      : controlledVisible.value,
  );

  watch(controlledVisible, (val) => {
    if (val !== undefined) {
      innerVisible.value = val;
    }
  });

  watch(resolvedDefaultOpen, (val) => {
    if (
      controlledVisible.value === undefined &&
      !isDesignerShell.value &&
      !isCanvasDesignMode.value
    ) {
      innerVisible.value = val;
    }
  });

  const visible = computed(() =>
    controlledVisible.value === undefined
      ? innerVisible.value
      : controlledVisible.value,
  );

  const resolvedTitle = computed(
    () =>
      customTitle.value ??
      props.componentSchema?.label ??
      (attrs.title as string | undefined) ??
      '',
  );
  const resolvedWidth = computed(
    () =>
      props.width ??
      (props.componentSchema?.props?.width as string | undefined) ??
      (isDesignerShell.value ? undefined : '520px'),
  );
  const resolvedFooterEnabled = computed(() => {
    const schemaFooter = props.componentSchema?.props?.footer;
    if (schemaFooter !== undefined) return Boolean(schemaFooter);
    return props.footer ?? true;
  });

  const hasFooterSlot = computed(() =>
    Boolean(slots?.footer || props.componentSchema?.slots?.footer),
  );

  const okTextMeta = computed(() =>
    resolveFooterTextMeta(
      props.componentSchema?.props,
      props.okText,
      attrs.okText ?? attrs['ok-text'],
      'okText',
      '确定',
    ),
  );
  const cancelTextMeta = computed(() =>
    resolveFooterTextMeta(
      props.componentSchema?.props,
      props.cancelText,
      attrs.cancelText ?? attrs['cancel-text'],
      'cancelText',
      '关闭',
    ),
  );

  const resolvedOkText = computed(() => okTextMeta.value.text);
  const resolvedCancelText = computed(() => cancelTextMeta.value.text);

  const rawOkButtonProps = computed(
    () =>
      props.okButtonProps ??
      attrs.okButtonProps ??
      attrs['ok-button-props'] ??
      props.componentSchema?.props?.okButtonProps ??
      props.componentSchema?.props?.['ok-button-props'],
  );
  const rawCancelButtonProps = computed(
    () =>
      props.cancelButtonProps ??
      attrs.cancelButtonProps ??
      attrs['cancel-button-props'] ??
      props.componentSchema?.props?.cancelButtonProps ??
      props.componentSchema?.props?.['cancel-button-props'],
  );

  const resolvedOkButtonProps = computed<Record<string, any>>(() =>
    sanitizeButtonProps(rawOkButtonProps.value),
  );
  const resolvedCancelButtonProps = computed<Record<string, any>>(() =>
    sanitizeButtonProps(rawCancelButtonProps.value),
  );

  const okVisibilityState = computed(() => {
    const schemaProps = props.componentSchema?.props;
    const hideConfirm = resolveBooleanFlag(
      props.hideConfirm,
      attrs.hideConfirm ?? attrs['hide-confirm'],
      schemaProps?.hideConfirm ?? schemaProps?.['hide-confirm'],
    );
    const showOk = resolveBooleanFlag(
      props.showOk,
      attrs.showOk ?? attrs['show-ok'],
      schemaProps?.showOk ?? schemaProps?.['show-ok'],
    );
    const hiddenByButtonProps = isButtonHiddenByProps(rawOkButtonProps.value);
    const hasExplicit =
      hideConfirm !== undefined ||
      showOk !== undefined ||
      okTextMeta.value.explicitlyEmpty ||
      hiddenByButtonProps;

    let show = true;
    if (hideConfirm !== undefined) {
      show = !hideConfirm;
    } else if (showOk !== undefined) {
      show = showOk;
    }
    if (okTextMeta.value.explicitlyEmpty || hiddenByButtonProps) {
      show = false;
    }
    return { hasExplicit, show };
  });

  const cancelVisibilityState = computed(() => {
    const schemaProps = props.componentSchema?.props;
    const hideCancel = resolveBooleanFlag(
      props.hideCancel,
      attrs.hideCancel ?? attrs['hide-cancel'],
      schemaProps?.hideCancel ?? schemaProps?.['hide-cancel'],
    );
    const showCancel = resolveBooleanFlag(
      props.showCancel,
      attrs.showCancel ?? attrs['show-cancel'],
      schemaProps?.showCancel ?? schemaProps?.['show-cancel'],
    );
    const hiddenByButtonProps = isButtonHiddenByProps(
      rawCancelButtonProps.value,
    );
    const hasExplicit =
      hideCancel !== undefined ||
      showCancel !== undefined ||
      cancelTextMeta.value.explicitlyEmpty ||
      hiddenByButtonProps;

    let show = true;
    if (hideCancel !== undefined) {
      show = !hideCancel;
    } else if (showCancel !== undefined) {
      show = showCancel;
    }
    if (cancelTextMeta.value.explicitlyEmpty || hiddenByButtonProps) {
      show = false;
    }
    return { hasExplicit, show };
  });

  const hasOkHandler = computed(() => {
    if (typeof attrs.onOk === 'function') return true;
    if (Array.isArray(attrs.onOk) && attrs.onOk.length > 0) return true;
    const schemaOnOk = props.componentSchema?.on?.ok;
    return Array.isArray(schemaOnOk) && schemaOnOk.length > 0;
  });

  // 详情/只读弹窗重复关闭按钮兜底：未显式控制显隐且无自定义 footer 插槽时，若确认/取消文案完全相同（如双「关闭」），收敛为单按钮
  const shouldDedupeDuplicateFooterButtons = computed(() => {
    if (isDesignerShell.value || hasFooterSlot.value) return false;
    if (!okVisibilityState.value.show || !cancelVisibilityState.value.show) {
      return false;
    }
    if (
      okVisibilityState.value.hasExplicit ||
      cancelVisibilityState.value.hasExplicit
    ) {
      return false;
    }
    const okLabel = resolvedOkText.value.trim();
    const cancelLabel = resolvedCancelText.value.trim();
    return Boolean(okLabel) && okLabel === cancelLabel;
  });

  const resolvedShowOk = computed(() => {
    if (!okVisibilityState.value.show) return false;
    if (shouldDedupeDuplicateFooterButtons.value && !hasOkHandler.value) {
      return false;
    }
    return true;
  });

  const resolvedShowCancel = computed(() => {
    if (!cancelVisibilityState.value.show) return false;
    if (shouldDedupeDuplicateFooterButtons.value && hasOkHandler.value) {
      return false;
    }
    return true;
  });

  const resolvedFooter = computed(
    () =>
      resolvedFooterEnabled.value &&
      (resolvedShowOk.value || resolvedShowCancel.value),
  );
  const resolvedShowFooter = computed(
    () => hasFooterSlot.value || resolvedFooter.value,
  );
  const resolvedMaskClosable = computed(() => {
    const val = props.componentSchema?.props?.maskClosable;
    return val === undefined ? true : Boolean(val);
  });

  const teleportContainer = computed(() =>
    isInteractiveCanvasMode.value
      ? canvasModal?.getTeleportContainer()
      : undefined,
  );

  function updateModelValue(value = false) {
    const next = Boolean(value);
    const wasOpen = innerVisible.value;
    innerVisible.value = next;
    emit('update:modelValue', next);
    emit('update:open', next);
    if (!next && wasOpen) {
      emit('close');
    }
  }

  function handleOk() {
    emit('ok');
  }

  function handleClose() {
    if (isCanvasNode.value && innerVisible.value) {
      updateModelValue(false);
      return;
    }
    emit('close');
  }

  function open() {
    updateModelValue(true);
  }

  function close() {
    updateModelValue(false);
  }

  function toggle() {
    updateModelValue(!visible.value);
  }

  function setConfirmLoading(loading: boolean) {
    confirmLoading.value = loading;
  }

  function setTitle(title: string) {
    customTitle.value = title;
  }

  function collapseInCanvas() {
    const id = props.componentSchema?.id;
    if (id) {
      canvasModal?.closeModal(id);
    }
  }

  return {
    canvasModalDepth,
    canvasTeleportContainer,
    close,
    collapseInCanvas,
    confirmLoading,
    customTitle,
    handleClose,
    handleOk,
    isCanvasDesignMode,
    isCanvasModalExpanded,
    isCanvasNode,
    isDesignerShell,
    isInteractiveCanvasMode,
    open,
    resolvedCancelButtonProps,
    resolvedCancelText,
    resolvedFooter,
    resolvedMaskClosable,
    resolvedOkButtonProps,
    resolvedOkText,
    resolvedShowCancel,
    resolvedShowFooter,
    resolvedShowOk,
    resolvedTitle,
    resolvedWidth,
    setConfirmLoading,
    setTitle,
    teleportContainer,
    toggle,
    updateModelValue,
    visible,
  };
}

export interface ModalHierarchyItem {
  depth: number;
  parentModalId?: string;
  schema: ComponentSchema;
}

/**
 * 递归收集页面中所有模态框及其嵌套深度与直属父弹窗关系（按文档深度优先顺序）
 */
export function collectModalHierarchy(
  schemas: ComponentSchema[],
  isModalType: (type: string) => boolean,
): ModalHierarchyItem[] {
  const result: ModalHierarchyItem[] = [];

  function walk(
    list: ComponentSchema[] | undefined,
    parentModalId: string | undefined,
    depth: number,
  ) {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item) continue;
      const isModal = Boolean(item.id && isModalType(item.type));
      if (isModal) {
        result.push({
          depth,
          parentModalId,
          schema: item,
        });
      }
      const nextParent = isModal ? item.id : parentModalId;
      const nextDepth = isModal ? depth + 1 : depth;
      if (Array.isArray(item.children)) {
        walk(item.children, nextParent, nextDepth);
      }
      if (item.slots) {
        for (const slotList of Object.values(item.slots)) {
          if (Array.isArray(slotList)) {
            walk(slotList, nextParent, nextDepth);
          }
        }
      }
    }
  }

  walk(schemas, undefined, 0);
  return result;
}

export interface ModalDisplayEntry {
  baseLabel: string;
  depth: number;
  displayName: string;
  parentModalId?: string;
  schema: ComponentSchema;
  suffix: string;
}

/**
 * 为页面内的模态框生成去重后的极简展示名称（同名弹窗自动附加 #1 / #2 等序号区分）
 */
function isModalHierarchyItem(
  entry: ComponentSchema | ModalHierarchyItem,
): entry is ModalHierarchyItem {
  return 'schema' in entry && typeof entry.depth === 'number';
}

export function resolveModalDisplayEntries(
  modals: Array<ComponentSchema | ModalHierarchyItem>,
  fallbackLabel = '模态框',
): ModalDisplayEntry[] {
  const items: ModalHierarchyItem[] = modals.map((entry) =>
    isModalHierarchyItem(entry)
      ? entry
      : { depth: 0, parentModalId: undefined, schema: entry },
  );

  const baseLabels = items.map(({ schema }) => {
    const label = typeof schema.label === 'string' ? schema.label.trim() : '';
    const title =
      typeof schema.props?.title === 'string' ? schema.props.title.trim() : '';
    return label || title || fallbackLabel;
  });

  const totals = new Map<string, number>();
  for (const name of baseLabels) {
    totals.set(name, (totals.get(name) ?? 0) + 1);
  }

  const counters = new Map<string, number>();
  return items.map(({ depth, parentModalId, schema }, index) => {
    const baseLabel = baseLabels[index] ?? fallbackLabel;
    const total = totals.get(baseLabel) ?? 0;
    if (total <= 1) {
      return {
        baseLabel,
        depth,
        displayName: baseLabel,
        parentModalId,
        schema,
        suffix: '',
      };
    }
    const seq = (counters.get(baseLabel) ?? 0) + 1;
    counters.set(baseLabel, seq);
    const suffix = `#${seq}`;
    return {
      baseLabel,
      depth,
      displayName: `${baseLabel} ${suffix}`,
      parentModalId,
      schema,
      suffix,
    };
  });
}

/**
 * 生成两端一致的模态框物料配置（仅插槽命名与组件实现由各 UI 适配器按需定制）
 */
export function createModalComponentConfig(options: {
  component: ComponentType;
  slots?: Record<string, SlotConfigModel>;
}): ComponentConfigModel {
  return {
    component: options.component,
    config: {
      action: [
        {
          description: '打开模态框',
          type: 'open',
        },
        {
          description: '关闭模态框',
          type: 'close',
        },
        {
          description: '切换模态框显示状态',
          type: 'toggle',
        },
        {
          argsConfigs: [
            {
              field: '0',
              label: '加载中状态',
              type: 'switch',
            },
          ],
          description: '设置确定按钮加载状态',
          type: 'setConfirmLoading',
        },
        {
          argsConfigs: [
            {
              field: '0',
              label: '新标题',
              props: {
                placeholder: '请输入弹窗标题',
              },
              type: 'input',
            },
          ],
          description: '动态设置弹窗标题',
          type: 'setTitle',
        },
      ],
      attribute: [
        {
          description: '模态框顶部展示的标题文本',
          field: 'label',
          group: '基础信息',
          label: '标题',
          type: 'input',
        },
        {
          description: '弹出框的宽度，支持 px 或百分比（如 520px、60%）',
          field: 'props.width',
          group: '外观与布局',
          label: '宽度',
          type: 'AigenInputSize',
        },
        {
          description: '是否在页面首次加载（运行态/预览态）时默认显示弹窗',
          field: 'props.defaultOpen',
          group: '外观与布局',
          label: '默认显示',
          type: 'switch',
        },
        {
          description: '是否显示底部操作栏',
          field: 'props.footer',
          group: '外观与布局',
          label: '显示底部栏',
          type: 'switch',
        },
        {
          description: '隐藏底部确认按钮（适用于仅展示详情的只读弹窗）',
          field: 'props.hideConfirm',
          group: '外观与布局',
          label: '隐藏确认按钮',
          show: ({ values }) => values.props?.footer !== false,
          type: 'switch',
        },
        {
          description: '隐藏底部取消/关闭按钮',
          field: 'props.hideCancel',
          group: '外观与布局',
          label: '隐藏取消按钮',
          show: ({ values }) => values.props?.footer !== false,
          type: 'switch',
        },
        {
          description: '底部确认按钮显示的文案',
          field: 'props.okText',
          group: '外观与布局',
          label: '确认文案',
          show: ({ values }) => values.props?.footer !== false,
          type: 'input',
        },
        {
          description: '底部关闭/取消按钮显示的文案',
          field: 'props.cancelText',
          group: '外观与布局',
          label: '取消文案',
          show: ({ values }) => values.props?.footer !== false,
          type: 'input',
        },
        {
          description: '点击遮罩层空白处是否允许关闭弹窗',
          field: 'props.maskClosable',
          group: '交互与行为',
          label: '点击遮罩关闭',
          type: 'switch',
        },
      ],
      event: [
        {
          description: '点击确定按钮时触发',
          type: 'ok',
        },
        {
          description: '点击取消或关闭弹窗时触发',
          type: 'close',
        },
      ],
      slots: options.slots ?? {
        footer: {
          label: '底部操作区',
        },
        title: {
          label: '标题插槽',
        },
      },
    },
    defaultSchema: {
      label: '模态框',
      props: {
        cancelText: '关闭',
        defaultOpen: false,
        footer: true,
        maskClosable: true,
        okText: '确定',
        width: '520px',
      },
      type: 'modal',
      children: [],
    },
    editConstraints: {
      isModal: true,
    },
    groupName: '反馈',
    icon: 'icon--aigen--window-outline',
    sort: 920,
  };
}
