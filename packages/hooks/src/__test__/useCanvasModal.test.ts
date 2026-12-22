import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';
import { mount } from '@vue/test-utils';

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
          id: 'root',
          type: 'page',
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
    let adapterResult: ReturnType<typeof useModalAdapter> | null = null;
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

    let modalCtx: ReturnType<typeof provideCanvasModalContext> | null = null;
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
    expect(adapterResult!.isCanvasDesignMode.value).toBe(true);
    expect(adapterResult!.isDesignerShell.value).toBe(false);
    expect(adapterResult!.isCanvasModalExpanded.value).toBe(false);

    modalCtx!.openModal('modal_abc');
    expect(adapterResult!.isCanvasModalExpanded.value).toBe(true);
    expect(adapterResult!.resolvedTitle.value).toBe('测试模态框');
    expect(adapterResult!.resolvedWidth.value).toBe('600px');

    adapterResult!.collapseInCanvas();
    expect(adapterResult!.isCanvasModalExpanded.value).toBe(false);
  });

  it('设计器外围弹窗壳识别为 isDesignerShell，且 handleClose 不会强制关闭内部状态', () => {
    let adapterResult: ReturnType<typeof useModalAdapter> | null = null;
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

    let providedCtx: ReturnType<typeof provideCanvasModalContext> | null = null;
    const Wrapper = defineComponent({
      setup() {
        providedCtx = provideCanvasModalContext();
        return () => h(Shell, { modelValue: true, title: '查看数据' });
      },
    });

    mount(Wrapper);
    expect(injectedCtx).toBe(providedCtx);
    expect(adapterResult!.isDesignerShell.value).toBe(true);
    expect(adapterResult!.isCanvasDesignMode.value).toBe(false);
    expect(adapterResult!.visible.value).toBe(true);
    expect(adapterResult!.resolvedTitle.value).toBe('查看数据');

    adapterResult!.handleClose();
    expect(emit).toHaveBeenCalledWith('close');
    expect(emit).not.toHaveBeenCalledWith('update:modelValue', false);
  });

  it('运行态节点（无外部 v-model）支持 open/close/toggle 与 defaultOpen', async () => {
    let adapterResult: ReturnType<typeof useModalAdapter> | null = null;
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
    expect(adapterResult!.isDesignerShell.value).toBe(false);
    expect(adapterResult!.isCanvasDesignMode.value).toBe(false);
    expect(adapterResult!.visible.value).toBe(false);

    adapterResult!.open();
    await nextTick();
    expect(adapterResult!.visible.value).toBe(true);

    adapterResult!.toggle();
    await nextTick();
    expect(adapterResult!.visible.value).toBe(false);

    adapterResult!.open();
    adapterResult!.handleClose();
    await nextTick();
    expect(adapterResult!.visible.value).toBe(false);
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
    let adapterResult: ReturnType<typeof useModalAdapter> | null = null;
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
    expect(adapterResult!.visible.value).toBe(false);

    await wrapper.setProps({ open: true });
    expect(adapterResult!.visible.value).toBe(true);
    adapterResult!.close();
    expect(emit).toHaveBeenCalledWith('update:open', false);
    expect(emit).toHaveBeenCalledWith('update:modelValue', false);
  });
});
