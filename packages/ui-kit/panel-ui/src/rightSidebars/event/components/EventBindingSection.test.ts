import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, reactive, ref } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import { createPageManager, pluginManager } from '@aigen-designer/manager';
import { afterEach, describe, expect, it, vi } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import { DESIGNER_CONTEXT_KEY, PAGE_MANAGER_KEY } from '@aigen-designer/hooks';

import AigenActionEditor from '../../../components/AigenActionEditor/index.vue';
import RuleConfigDrawer from '../../link/modules/RuleConfigDrawer.vue';
import EventBindingSection from './EventBindingSection.vue';

function createMockDesigner(schemas: any[], selectedNode: any) {
  const pageSchema = reactive({
    reactiveRules: [] as any[],
    schemas,
    script: '',
  });
  const state = reactive({
    hoverNode: null as any,
    matched: [] as any[],
    selectedNode,
  });
  return {
    pageSchema,
    revoke: {
      push: vi.fn(),
    },
    setSelectedNode: vi.fn((node: any) => {
      state.selectedNode = node;
    }),
    state,
  };
}

describe('行为面板与联动规则抽屉修复回归测试（R3 / R5）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('r3: EventBindingSection 初始不挂载骨架抽屉，冷启动点击绑定与编辑在异步抽屉就绪后自动触发', async () => {
    const handleOpenSpy = vi.fn();
    const handleOpenEditSpy = vi.fn();
    let resolveDrawer!: (comp: any) => void;

    const RealDrawer = defineComponent({
      emits: ['add', 'edit'],
      name: 'MockAsyncActionDrawer',
      setup(_props, { expose }) {
        expose({
          handleOpen: handleOpenSpy,
          handleOpenEdit: handleOpenEditSpy,
        });
        return () => h('div', { class: 'mock-async-action-drawer' });
      },
    });

    pluginManager.component.add(
      'aigenActionDrawer',
      () =>
        new Promise((resolve) => {
          resolveDrawer = resolve;
        }),
      999,
    );

    const selectedNode = reactive<any>({
      id: 'btn_1',
      input: false,
      label: '按钮',
      on: {
        click: [
          {
            componentId: 'input_1',
            enabled: true,
            id: 'act_1',
            methodName: 'focus',
            type: 'component',
          },
        ],
      },
      props: {},
      type: 'button',
    });

    const designer = createMockDesigner([selectedNode], selectedNode);
    const pageManager = createPageManager();

    const wrapper = mount(EventBindingSection, {
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: designer,
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
        stubs: {
          ActionSummary: true,
          VueDraggable: {
            template: '<div><slot /></div>',
          },
        },
      },
      props: {
        selectedNode,
      },
    });
    await nextTick();

    // 初始未点击时不应挂载抽屉组件，避免出现多余骨架条
    expect(wrapper.find('.mock-async-action-drawer').exists()).toBe(false);

    // 异步未就绪时点击「追加动作」按钮
    await wrapper.find('button[title="追加动作"]').trigger('click');
    await nextTick();
    expect(handleOpenSpy).not.toHaveBeenCalled();

    // 异步抽屉解析完成后应自动触发队列中的 handleOpen
    resolveDrawer({ default: RealDrawer });
    await flushPromises();
    await nextTick();

    expect(wrapper.find('.mock-async-action-drawer').exists()).toBe(true);
    expect(handleOpenSpy).toHaveBeenCalledTimes(1);

    // 就绪后再点击「编辑动作」应直接同步调用 handleOpenEdit
    await wrapper.find('button[title="编辑动作"]').trigger('click');
    await nextTick();
    expect(handleOpenEditSpy).toHaveBeenCalledTimes(1);
    expect(handleOpenEditSpy).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'act_1', methodName: 'focus' }),
    );

    wrapper.unmount();
  });

  it('r3: AigenActionEditor 异步抽屉冷启动点击编辑在就绪后自动触发 handleOpenEdit', async () => {
    const handleOpenEditSpy = vi.fn();
    let resolveDrawer!: (comp: any) => void;

    const RealDrawer = defineComponent({
      emits: ['add', 'edit'],
      name: 'MockEditorAsyncDrawer',
      setup(_props, { expose }) {
        expose({
          handleOpen: vi.fn(),
          handleOpenEdit: handleOpenEditSpy,
        });
        return () => h('div', { class: 'mock-editor-async-drawer' });
      },
    });

    pluginManager.component.add(
      'aigenActionDrawer',
      () =>
        new Promise((resolve) => {
          resolveDrawer = resolve;
        }),
      999,
    );

    const designer = createMockDesigner([], null);
    const modelValue = ref({
      click: [
        {
          componentId: 'input_1',
          enabled: true,
          methodName: 'reset',
          type: 'component',
        },
      ],
    });

    const wrapper = mount(AigenActionEditor, {
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: designer,
        },
        stubs: {
          AigenActionEditorItem: defineComponent({
            emits: ['add', 'edit'],
            name: 'AigenActionEditorItem',
            setup(_props, { emit }) {
              return () =>
                h(
                  'button',
                  {
                    class: 'stub-edit-btn',
                    onClick: () =>
                      emit('edit', 0, 'click', modelValue.value.click[0]),
                  },
                  'edit',
                );
            },
          }),
          AigenCollapse: { template: '<div><slot /></div>' },
          AigenCollapsePanel: { template: '<div><slot /></div>' },
          AigenIcon: { template: '<span />' },
        },
      },
      props: {
        eventList: [
          {
            defaultExpanded: true,
            events: [{ description: '点击', type: 'click' }],
            title: '组件事件',
          },
        ],
        modelValue: modelValue.value,
      },
    });
    await nextTick();

    // 初始不挂载抽屉
    expect(wrapper.find('.mock-editor-async-drawer').exists()).toBe(false);

    // 冷启动点击编辑
    await wrapper.find('.stub-edit-btn').trigger('click');
    await nextTick();
    expect(handleOpenEditSpy).not.toHaveBeenCalled();

    // 异步解析后自动调用 handleOpenEdit
    resolveDrawer({ default: RealDrawer });
    await flushPromises();
    await nextTick();

    expect(handleOpenEditSpy).toHaveBeenCalledTimes(1);
    expect(handleOpenEditSpy).toHaveBeenCalledWith(
      expect.objectContaining({ methodName: 'reset' }),
    );

    wrapper.unmount();
  });

  it('r5: RuleConfigDrawer 选中非输入组件（如带 field 的按钮）新建规则时，默认判断字段回落至首个输入字段', async () => {
    const MockSelect = defineComponent({
      name: 'MockSelect',
      props: {
        modelValue: { default: undefined, type: [String, Number, Boolean] },
        options: { default: () => [], type: Array },
        placeholder: { default: '', type: String },
      },
      setup(props) {
        return () =>
          h('div', {
            class: 'mock-select',
            'data-placeholder': props.placeholder,
            'data-value': String(props.modelValue ?? ''),
          });
      },
    });

    pluginManager.component.add('select', MockSelect, 999);

    const buttonNode = {
      field: 'button_9999',
      id: 'button_9999',
      input: false,
      label: '提交按钮',
      props: {},
      type: 'button',
    };
    const inputNode = {
      field: 'username',
      id: 'input_1',
      input: true,
      label: '用户名',
      props: {},
      type: 'input',
    };

    const designer = createMockDesigner([buttonNode, inputNode], buttonNode);

    const wrapper = mount(RuleConfigDrawer, {
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: designer,
        },
        stubs: {
          AigenIcon: { template: '<span />' },
          ExpressionInsert: true,
          Teleport: true,
        },
      },
      props: {
        open: true,
        rule: null,
      },
    });
    await nextTick();

    const sourceSelect = wrapper.find(
      '.mock-select[data-placeholder="选择源字段"]',
    );
    expect(sourceSelect.exists()).toBe(true);
    expect(sourceSelect.attributes('data-value')).toBe('username');

    const targetSelect = wrapper.find(
      '.mock-select[data-placeholder="选择要显示 / 隐藏 / 禁用 / 赋值的目标元素"]',
    );
    expect(targetSelect.exists()).toBe(true);
    expect(targetSelect.attributes('data-value')).toBe('button_9999');

    wrapper.unmount();
  });
});
