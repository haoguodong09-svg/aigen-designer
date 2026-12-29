import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref } from 'vue';

import { describe, expect, it, vi } from 'vitest';

import {
  collectModalHierarchy,
  createCanvasModalContext,
  createModalComponentConfig,
  provideCanvasModalContext,
  provideInEditCanvas,
  resolveModalDisplayEntries,
  useCanvasModalContext,
  useModalAdapter,
} from '../designer/useCanvasModal';
import { providePageManager } from '../designer/usePageManager';

describe('useCanvasModal', () => {
  it('默认不自动展开所有模态框，同级弹窗互斥，每次仅激活单一分支', () => {
    const ctx = createCanvasModalContext();

    expect(ctx.isModalOpen('modal_1')).toBe(false);
    expect(ctx.activeModalIds.value).toEqual([]);

    ctx.openModal('modal_1');
    expect(ctx.isModalOpen('modal_1')).toBe(true);
    expect(ctx.activeModalIds.value).toEqual(['modal_1']);

    // 打开同级另一弹窗时，modal_1 自动关闭
    ctx.openModal('modal_2');
    expect(ctx.isModalOpen('modal_1')).toBe(false);
    expect(ctx.isModalOpen('modal_2')).toBe(true);
    expect(ctx.activeModalIds.value).toEqual(['modal_2']);

    // 再次切换栈顶弹窗则关闭全部
    expect(ctx.toggleModal('modal_2')).toBe(false);
    expect(ctx.isModalOpen('modal_2')).toBe(false);
    expect(ctx.activeModalIds.value).toEqual([]);
    expect(ctx.isModalOpen('')).toBe(false);
  });

  it('支持嵌套弹窗祖先链路共展，关闭子级保留父级，点击父级回退聚焦再关闭', () => {
    const onCloseModal = vi.fn();
    const chains: Record<string, string[]> = {
      m_child: ['m_parent', 'm_child'],
      m_other: ['m_other'],
      m_parent: ['m_parent'],
    };
    const ctx = createCanvasModalContext({
      onCloseModal,
      resolveModalChain: (id) => chains[id] ?? [id],
    });

    // 打开嵌套子弹窗时，祖先弹窗同时展开并记录层深
    ctx.openModal('m_child');
    expect(ctx.activeModalIds.value).toEqual(['m_parent', 'm_child']);
    expect(ctx.getModalDepth('m_parent')).toBe(0);
    expect(ctx.getModalDepth('m_child')).toBe(1);

    // 关闭子弹窗仅收起子级，父级继续保持展开并把焦点交还给父级
    ctx.closeModal('m_child');
    expect(ctx.activeModalIds.value).toEqual(['m_parent']);
    expect(onCloseModal).toHaveBeenLastCalledWith('m_child', 'm_parent');

    // 重新进入嵌套状态后，点击父级 toggle 会退回到聚焦父级，再次点击则全收起
    ctx.openModal('m_child');
    expect(ctx.toggleModal('m_parent')).toBe(true);
    expect(ctx.activeModalIds.value).toEqual(['m_parent']);
    expect(ctx.toggleModal('m_parent')).toBe(false);
    expect(ctx.activeModalIds.value).toEqual([]);
    expect(onCloseModal).toHaveBeenLastCalledWith('m_parent', null);

    // 切换到不相关同级弹窗时整个嵌套分支收起
    ctx.openModal('m_child');
    ctx.openModal('m_other');
    expect(ctx.activeModalIds.value).toEqual(['m_other']);
  });

  it('collectModalHierarchy 准确提取嵌套深度与直属父弹窗关系', () => {
    const hierarchy = collectModalHierarchy(
      [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              children: [
                {
                  children: [{ id: 'm_nested', type: 'modal' }],
                  id: 'card_1',
                  type: 'card',
                },
              ],
              id: 'm_outer',
              type: 'modal',
            },
            { id: 'm_sibling', type: 'modal' },
          ],
        },
      ],
      (type) => type === 'modal',
    );

    expect(
      hierarchy.map((h) => ({
        depth: h.depth,
        id: h.schema.id,
        parentModalId: h.parentModalId,
      })),
    ).toEqual([
      { depth: 0, id: 'm_outer', parentModalId: undefined },
      { depth: 1, id: 'm_nested', parentModalId: 'm_outer' },
      { depth: 0, id: 'm_sibling', parentModalId: undefined },
    ]);
  });

  it('可注册并获取交互演练态的挂载容器', () => {
    const ctx = createCanvasModalContext();
    const div = document.createElement('div');

    expect(ctx.getTeleportContainer()).toBeUndefined();
    ctx.setTeleportContainer(div);
    expect(ctx.getTeleportContainer()).toBe(div);
    ctx.setTeleportContainer(null);
    expect(ctx.getTeleportContainer()).toBeUndefined();
  });

  it('在画布设计态中识别为 isCanvasDesignMode，收起时仅影响设计态状态', () => {
    let adapterResult: null | ReturnType<typeof useModalAdapter> = null;
    const isInteractiveMode = ref(false);

    const Child = defineComponent({
      setup(_, { attrs }) {
        const emit = vi.fn();
        adapterResult = useModalAdapter({
          attrs,
          emit,
          props: {
            componentSchema: {
              id: 'modal_abc',
              label: '测试模态框',
              props: { defaultOpen: false, width: '600px' },
              type: 'modal',
            },
          },
        });
        return () => h('div');
      },
    });

    let modalCtx: null | ReturnType<typeof provideCanvasModalContext> = null;
    const Parent = defineComponent({
      setup() {
        modalCtx = provideCanvasModalContext();
        provideInEditCanvas(true);
        providePageManager({ isInteractiveMode } as any);
        return () => h(Child);
      },
    });

    mount(Parent);
    expect(adapterResult).not.toBeNull();
    expect(modalCtx).not.toBeNull();
    if (!adapterResult || !modalCtx) return;
    const adapter = adapterResult as ReturnType<typeof useModalAdapter>;
    const ctx = modalCtx as ReturnType<typeof provideCanvasModalContext>;
    expect(adapter.isCanvasDesignMode.value).toBe(true);
    expect(adapter.isDesignerShell.value).toBe(false);
    expect(adapter.isCanvasModalExpanded.value).toBe(false);

    ctx.openModal('modal_abc');
    expect(adapter.isCanvasModalExpanded.value).toBe(true);
    expect(adapter.resolvedTitle.value).toBe('测试模态框');
    expect(adapter.resolvedWidth.value).toBe('600px');

    adapter.collapseInCanvas();
    expect(adapter.isCanvasModalExpanded.value).toBe(false);
  });

  it('设计器外围弹窗壳识别为 isDesignerShell，且 handleClose 不会强制关闭内部状态', () => {
    let adapterResult: null | ReturnType<typeof useModalAdapter> = null;
    let injectedCtx: ReturnType<typeof useCanvasModalContext> = null;
    const emit = vi.fn();

    const Shell = defineComponent({
      setup(_, { attrs }) {
        injectedCtx = useCanvasModalContext();
        adapterResult = useModalAdapter({
          attrs,
          emit,
          props: {},
        });
        return () => h('div');
      },
    });

    let providedCtx: null | ReturnType<typeof provideCanvasModalContext> = null;
    const Wrapper = defineComponent({
      setup() {
        providedCtx = provideCanvasModalContext();
        return () => h(Shell, { modelValue: true, title: '查看数据' });
      },
    });

    mount(Wrapper);
    expect(injectedCtx).toBe(providedCtx);
    expect(adapterResult).not.toBeNull();
    if (!adapterResult) return;
    const adapter = adapterResult as ReturnType<typeof useModalAdapter>;
    expect(adapter.isDesignerShell.value).toBe(true);
    expect(adapter.isCanvasDesignMode.value).toBe(false);
    expect(adapter.visible.value).toBe(true);
    expect(adapter.resolvedTitle.value).toBe('查看数据');

    adapter.handleClose();
    expect(emit).toHaveBeenCalledWith('close');
    expect(emit).not.toHaveBeenCalledWith('update:modelValue', false);
  });

  it('运行态节点（无外部 v-model）支持 open/close/toggle 与 defaultOpen', async () => {
    let adapterResult: null | ReturnType<typeof useModalAdapter> = null;
    const emit = vi.fn();

    const RuntimeModal = defineComponent({
      setup(_, { attrs }) {
        adapterResult = useModalAdapter({
          attrs,
          emit,
          props: {
            componentSchema: {
              id: 'modal_runtime',
              label: '业务弹窗',
              props: { defaultOpen: false },
              type: 'modal',
            },
          },
        });
        return () => h('div');
      },
    });

    mount(RuntimeModal);
    expect(adapterResult).not.toBeNull();
    if (!adapterResult) return;
    const adapter = adapterResult as ReturnType<typeof useModalAdapter>;
    expect(adapter.isDesignerShell.value).toBe(false);
    expect(adapter.isCanvasDesignMode.value).toBe(false);
    expect(adapter.visible.value).toBe(false);

    adapter.open();
    await nextTick();
    expect(adapter.visible.value).toBe(true);

    adapter.toggle();
    await nextTick();
    expect(adapter.visible.value).toBe(false);

    adapter.open();
    adapter.handleClose();
    await nextTick();
    expect(adapter.visible.value).toBe(false);
  });

  it('createModalComponentConfig 生成带 isModal 约束与完整动作/事件/属性配置', () => {
    const config = createModalComponentConfig({
      component: () => Promise.resolve({}),
    });

    expect(config.editConstraints?.isModal).toBe(true);
    expect(config.groupName).toBe('反馈');
    expect(config.defaultSchema.props?.width).toBe('520px');
    expect(config.config.action?.map((a) => a.type)).toEqual([
      'open',
      'close',
      'toggle',
      'setConfirmLoading',
      'setTitle',
    ]);
    const setLoadingAction = config.config.action?.find(
      (a) => a.type === 'setConfirmLoading',
    );
    const setTitleAction = config.config.action?.find(
      (a) => a.type === 'setTitle',
    );
    expect(setLoadingAction?.argsConfigs?.[0]).toMatchObject({
      field: '0',
      type: 'switch',
    });
    expect(setTitleAction?.argsConfigs?.[0]).toMatchObject({
      field: '0',
      type: 'input',
    });
    expect(config.config.event?.map((e) => e.type)).toEqual(['ok', 'close']);
    const hideConfirmAttr = config.config.attribute?.find(
      (a) => a.field === 'props.hideConfirm',
    );
    const hideCancelAttr = config.config.attribute?.find(
      (a) => a.field === 'props.hideCancel',
    );
    expect(hideConfirmAttr).toMatchObject({
      group: '外观与布局',
      label: '隐藏确认按钮',
      type: 'switch',
    });
    expect(hideCancelAttr).toMatchObject({
      group: '外观与布局',
      label: '隐藏取消按钮',
      type: 'switch',
    });
    expect(typeof hideConfirmAttr?.show).toBe('function');
    expect(typeof hideCancelAttr?.show).toBe('function');
    const showHideConfirm = hideConfirmAttr?.show as (params: {
      values: Record<string, any>;
    }) => boolean;
    expect(showHideConfirm({ values: { props: { footer: true } } })).toBe(true);
    expect(showHideConfirm({ values: { props: { footer: false } } })).toBe(
      false,
    );
  });

  it('详情/只读弹窗重复文案收敛为单按钮，且遵循 on.ok 绑定与显式 hide/show/buttonProps 控制', () => {
    const mountAdapter = (options: {
      attrs?: Record<string, any>;
      props?: Record<string, any>;
      slots?: Record<string, unknown>;
    }) => {
      let result!: ReturnType<typeof useModalAdapter>;
      const Host = defineComponent({
        setup(_, { attrs }) {
          result = useModalAdapter({
            attrs,
            emit: vi.fn(),
            props: options.props ?? {},
            slots: options.slots,
          });
          return () => h('div');
        },
      });
      mount(Host, { attrs: options.attrs ?? {} });
      return result;
    };

    // 1. 双「关闭」且无 ok 事件 -> 隐藏确认按钮，仅保留取消关闭按钮
    const detailNoOk = mountAdapter({
      props: {
        cancelText: '关闭',
        componentSchema: {
          id: 'modal_detail',
          label: '订单详情',
          props: { cancelText: '关闭', okText: '关闭' },
          type: 'modal',
        },
        okText: '确定',
      },
    });
    expect(detailNoOk.resolvedShowCancel.value).toBe(true);
    expect(detailNoOk.resolvedShowOk.value).toBe(false);
    expect(detailNoOk.resolvedFooter.value).toBe(true);
    expect(detailNoOk.resolvedShowFooter.value).toBe(true);

    // 2. 双「关闭」但绑定了 schema.on.ok -> 隐藏取消按钮，保留确认按钮触发 on.ok
    const detailWithOk = mountAdapter({
      props: {
        componentSchema: {
          id: 'modal_detail_ok',
          label: '订单详情',
          on: { ok: [{ methodName: 'closeDetail', type: 'custom' }] },
          props: { cancelText: '关闭', okText: '关闭' },
          type: 'modal',
        },
      },
    });
    expect(detailWithOk.resolvedShowCancel.value).toBe(false);
    expect(detailWithOk.resolvedShowOk.value).toBe(true);
    expect(detailWithOk.resolvedFooter.value).toBe(true);

    // 3. 显式 hideConfirm: false 覆盖重复文案收敛，允许同时展示两个按钮
    const explicitBoth = mountAdapter({
      props: {
        componentSchema: {
          id: 'modal_explicit',
          props: { cancelText: '关闭', hideConfirm: false, okText: '关闭' },
          type: 'modal',
        },
      },
    });
    expect(explicitBoth.resolvedShowCancel.value).toBe(true);
    expect(explicitBoth.resolvedShowOk.value).toBe(true);

    // 4. 空文本 / null 与 buttonProps.{ hidden, style.display: none } 隐藏对应按钮并剥离 hidden
    const hiddenByProps = mountAdapter({
      props: {
        componentSchema: {
          id: 'modal_btn_props',
          props: {
            cancelButtonProps: { hidden: true, size: 'small' },
            okButtonProps: { danger: true, hidden: false },
          },
          type: 'modal',
        },
      },
    });
    expect(hiddenByProps.resolvedShowCancel.value).toBe(false);
    expect(hiddenByProps.resolvedShowOk.value).toBe(true);
    expect(hiddenByProps.resolvedCancelButtonProps.value).toEqual({
      size: 'small',
    });
    expect(hiddenByProps.resolvedOkButtonProps.value).toEqual({
      danger: true,
    });
    expect('hidden' in hiddenByProps.resolvedOkButtonProps.value).toBe(false);

    // 5. 两侧按钮均被隐藏时省略空 footer（但有 footer 插槽时仍保留）
    const bothHidden = mountAdapter({
      props: {
        componentSchema: {
          id: 'modal_empty_footer',
          props: {
            cancelText: '',
            okButtonProps: { style: { display: 'none' } },
          },
          type: 'modal',
        },
      },
    });
    expect(bothHidden.resolvedShowCancel.value).toBe(false);
    expect(bothHidden.resolvedShowOk.value).toBe(false);
    expect(bothHidden.resolvedFooter.value).toBe(false);
    expect(bothHidden.resolvedShowFooter.value).toBe(false);

    const withFooterSlot = mountAdapter({
      props: {
        componentSchema: {
          id: 'modal_slot_footer',
          props: { hideCancel: true, hideConfirm: true },
          slots: { footer: [] },
          type: 'modal',
        },
      },
    });
    expect(withFooterSlot.resolvedFooter.value).toBe(false);
    expect(withFooterSlot.resolvedShowFooter.value).toBe(true);

    // 6. 设计器内置弹窗壳不受重复文案收敛影响
    const shellModal = mountAdapter({
      props: { cancelText: '关闭', okText: '关闭' },
    });
    expect(shellModal.isDesignerShell.value).toBe(true);
    expect(shellModal.resolvedShowCancel.value).toBe(true);
    expect(shellModal.resolvedShowOk.value).toBe(true);

    // 7. null 文本、showOk/showCancel 与 attrs.onOk 均正常工作
    const nullAndShowFlags = mountAdapter({
      props: {
        componentSchema: {
          id: 'modal_null_show',
          props: { cancelText: null, showOk: false },
          type: 'modal',
        },
        okText: '确定',
      },
    });
    expect(nullAndShowFlags.resolvedCancelText.value).toBe('');
    expect(nullAndShowFlags.resolvedShowCancel.value).toBe(false);
    expect(nullAndShowFlags.resolvedShowOk.value).toBe(false);
    expect(nullAndShowFlags.resolvedFooter.value).toBe(false);

    const dupWithAttrOnOk = mountAdapter({
      attrs: { onOk: vi.fn() },
      props: {
        componentSchema: {
          id: 'modal_attr_ok',
          props: { cancelText: '关闭', okText: '关闭' },
          type: 'modal',
        },
      },
    });
    expect(dupWithAttrOnOk.resolvedShowCancel.value).toBe(false);
    expect(dupWithAttrOnOk.resolvedShowOk.value).toBe(true);

    // 8. 显式组件布尔 prop 可覆盖 schema 默认值（hideConfirm: false / showOk: true）
    const propOverridesSchema = mountAdapter({
      props: {
        componentSchema: {
          id: 'modal_prop_override',
          props: { hideConfirm: true, showCancel: false },
          type: 'modal',
        },
        hideConfirm: false,
        showCancel: true,
      },
    });
    expect(propOverridesSchema.resolvedShowOk.value).toBe(true);
    expect(propOverridesSchema.resolvedShowCancel.value).toBe(true);
  });

  it('resolveModalDisplayEntries 仅在存在同名弹窗时附加序号区分', () => {
    const entries = resolveModalDisplayEntries([
      { id: 'm1', label: '模态框', type: 'modal' },
      { id: 'm2', label: '新增用户', type: 'modal' },
      { id: 'm3', label: '模态框', type: 'modal' },
    ]);

    expect(entries.map((e) => e.displayName)).toEqual([
      '模态框 #1',
      '新增用户',
      '模态框 #2',
    ]);
    expect(entries.map((e) => e.suffix)).toEqual(['#1', '', '#2']);
  });

  it('运行态支持受控 open / visible props 并同步派发 update:open', async () => {
    let adapterResult: null | ReturnType<typeof useModalAdapter> = null;
    const emit = vi.fn();

    const OpenControlled = defineComponent({
      props: { open: Boolean },
      setup(props, { attrs }) {
        adapterResult = useModalAdapter({
          attrs,
          emit,
          props,
        });
        return () => h('div');
      },
    });

    const wrapper = mount(OpenControlled, { props: { open: false } });
    expect(adapterResult).not.toBeNull();
    if (!adapterResult) return;
    const adapter = adapterResult as ReturnType<typeof useModalAdapter>;
    expect(adapter.visible.value).toBe(false);

    await wrapper.setProps({ open: true });
    expect(adapter.visible.value).toBe(true);
    adapter.close();
    expect(emit).toHaveBeenCalledWith('update:open', false);
    expect(emit).toHaveBeenCalledWith('update:modelValue', false);
  });
});
