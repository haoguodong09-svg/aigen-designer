import type { ComponentSchema, PageSchema } from '@aigen-designer/types';

import { mount } from '@vue/test-utils';
import { reactive, ref } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import { pluginManager } from '@aigen-designer/manager';
import { afterEach, describe, expect, it, vi } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import {
  DESIGN_CANVAS_MODAL_KEY,
  DESIGNER_CONTEXT_KEY,
  LINK_MODE_KEY,
  PAGE_MANAGER_KEY,
} from '@aigen-designer/hooks';

import Outline from './outline.vue';

function createOutlineContext(pageSchema: PageSchema, linkActive = false) {
  const selectedNode = ref<ComponentSchema | null>(null);
  const hoverNode = ref<ComponentSchema | null>(null);
  const setSelectedNode = vi.fn((node: ComponentSchema | null) => {
    selectedNode.value = node;
  });
  const setHoverNode = vi.fn((node: ComponentSchema | null) => {
    hoverNode.value = node;
  });
  const clearHoverNode = vi.fn(() => {
    hoverNode.value = null;
  });

  const designer = {
    clearHoverNode,
    pageSchema,
    revoke: { push: vi.fn() },
    setHoverNode,
    setSelectedNode,
    state: reactive({
      get hoverNode() {
        return hoverNode.value;
      },
      get selectedNode() {
        return selectedNode.value;
      },
    }),
  };

  const linkMode = {
    isActive: ref(linkActive),
    pick: vi.fn(),
  };

  const canvasModal = {
    isModalOpen: vi.fn(() => false),
    openModal: vi.fn(),
    toggleModal: vi.fn(() => true),
  };

  const pageManager = {
    isDesignMode: ref(true),
    pageSchema,
  };

  return {
    canvasModal,
    designer,
    linkMode,
    pageManager,
    selectedNode,
    setSelectedNode,
  };
}

describe('outline.vue 行为徽标（AigenBehaviorBadge outline 变体）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('覆盖 root aigenReady、仅事件、仅联动规则（源/目标）、双存在与无绑定节点', () => {
    const actionBtn: ComponentSchema = {
      id: 'btn_query',
      label: '查询按钮',
      on: {
        click: [
          {
            methodName: 'handleSearch',
            type: 'custom',
          },
          {
            methodName: 'trackSearch',
            type: 'custom',
          },
        ],
      },
      type: 'button',
    };
    const ruleSourceInput: ComponentSchema = {
      field: 'status',
      id: 'input_status',
      label: '状态筛选',
      type: 'input',
    };
    const ruleTargetInput: ComponentSchema = {
      field: 'reason',
      id: 'input_reason',
      label: '原因输入',
      type: 'input',
    };
    const bothNode: ComponentSchema = {
      field: 'remark',
      id: 'input_remark',
      label: '备注',
      on: {
        change: [{ methodName: 'onRemarkChange', type: 'custom' }],
      },
      type: 'input',
    };
    const plainNode: ComponentSchema = {
      id: 'text_plain',
      label: '普通文本',
      type: 'text',
    };

    const pageSchema: PageSchema = reactive({
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'status', operator: '==', value: 'rejected' }],
          },
          effects: { hidden: false },
          enabled: true,
          id: 'rule_1',
          targetField: 'reason',
        },
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'status', operator: '==', value: 'closed' }],
          },
          effects: { disabled: true },
          enabled: true,
          id: 'rule_2',
          targetField: 'remark',
        },
      ],
      schemas: [
        {
          id: 'root',
          label: '页面',
          on: {
            aigenReady: [{ methodName: 'initPage', type: 'custom' }],
          },
          type: 'page',
          children: [
            actionBtn,
            ruleSourceInput,
            ruleTargetInput,
            bothNode,
            plainNode,
          ],
        },
      ],
    });

    const ctx = createOutlineContext(pageSchema);
    const wrapper = mount(Outline, {
      global: {
        provide: {
          [DESIGN_CANVAS_MODAL_KEY as symbol]: ctx.canvasModal,
          [DESIGNER_CONTEXT_KEY as symbol]: ctx.designer,
          [LINK_MODE_KEY as symbol]: ctx.linkMode,
          [PAGE_MANAGER_KEY as symbol]: ctx.pageManager,
        },
      },
    });

    const getRowById = (id: string) => {
      const row = wrapper
        .findAll('.aigen-outline-item')
        .find((item) => item.find('.aigen-node-type-text').text() === id);
      if (!row) {
        throw new Error(`outline row for ${id} should exist`);
      }
      return row;
    };

    // 1. root 含 aigenReady 事件 -> 显示 ⚡1（不再渲染旧纯文字「事件」）
    const rootRow = getRowById('root');
    const rootBadge = rootRow.find('.aigen-event-badge--outline');
    expect(rootBadge.exists()).toBe(true);
    expect(rootBadge.findAll('.aigen-event-badge-segment')).toHaveLength(1);
    expect(rootBadge.text()).toBe('1');
    expect(rootRow.text()).not.toContain('事件');

    // 2. 仅绑定 schema.on 动作 -> 显示 ⚡2
    const btnRow = getRowById('btn_query');
    const btnBadge = btnRow.find('.aigen-event-badge--outline');
    expect(btnBadge.exists()).toBe(true);
    expect(btnBadge.findAll('.aigen-event-badge-segment')).toHaveLength(1);
    expect(btnBadge.find('.icon--behavior--thunderbolt').exists()).toBe(true);
    expect(btnBadge.find('.icon--aigen--link-rounded').exists()).toBe(false);
    expect(btnBadge.text()).toBe('2');

    // 3. 仅作为 reactiveRules 条件源 -> 显示 🔗2
    const sourceRow = getRowById('input_status');
    const sourceBadge = sourceRow.find('.aigen-event-badge--outline');
    expect(sourceBadge.exists()).toBe(true);
    expect(sourceBadge.findAll('.aigen-event-badge-segment')).toHaveLength(1);
    expect(sourceBadge.find('.icon--aigen--link-rounded').exists()).toBe(true);
    expect(sourceBadge.find('.icon--behavior--thunderbolt').exists()).toBe(
      false,
    );
    expect(sourceBadge.text()).toBe('2');

    // 4. 仅作为 reactiveRules 目标 -> 显示 🔗1
    const targetRow = getRowById('input_reason');
    const targetBadge = targetRow.find('.aigen-event-badge--outline');
    expect(targetBadge.exists()).toBe(true);
    expect(targetBadge.find('.icon--aigen--link-rounded').exists()).toBe(true);
    expect(targetBadge.text()).toBe('1');

    // 5. 同时含 schema.on 与 reactiveRules -> 显示 ⚡1 + 🔗1
    const bothRow = getRowById('input_remark');
    const bothBadge = bothRow.find('.aigen-event-badge--outline');
    expect(bothBadge.exists()).toBe(true);
    const bothSegments = bothBadge.findAll('.aigen-event-badge-segment');
    expect(bothSegments).toHaveLength(2);
    expect(bothSegments[0].text()).toBe('1');
    expect(bothSegments[1].text()).toBe('1');

    // 6. 无事件且无规则 -> 不显示任何行为徽标
    const plainRow = getRowById('text_plain');
    expect(plainRow.find('.aigen-event-badge').exists()).toBe(false);

    wrapper.unmount();
  });

  it('无绑定事件的 root 节点不渲染行为徽标', () => {
    const pageSchema: PageSchema = reactive({
      schemas: [
        {
          id: 'root',
          label: '空页面',
          type: 'page',
          children: [],
        },
      ],
    });
    const ctx = createOutlineContext(pageSchema);
    const wrapper = mount(Outline, {
      global: {
        provide: {
          [DESIGN_CANVAS_MODAL_KEY as symbol]: ctx.canvasModal,
          [DESIGNER_CONTEXT_KEY as symbol]: ctx.designer,
          [LINK_MODE_KEY as symbol]: ctx.linkMode,
          [PAGE_MANAGER_KEY as symbol]: ctx.pageManager,
        },
      },
    });

    expect(wrapper.find('.aigen-event-badge').exists()).toBe(false);
    wrapper.unmount();
  });

  it('点击大纲行为徽标直接选中该节点并切换至 event_view，且阻止外层行点击与关联模式选点', async () => {
    const setActiveRightSidebarSpy = vi.spyOn(
      pluginManager.panel,
      'setActiveRightSidebar',
    );
    const btnNode: ComponentSchema = {
      id: 'btn_submit',
      label: '提交',
      on: {
        click: [{ methodName: 'submitOrder', type: 'custom' }],
      },
      type: 'button',
    };
    const pageSchema: PageSchema = reactive({
      schemas: [
        {
          id: 'root',
          label: '页面',
          type: 'page',
          children: [btnNode],
        },
      ],
    });

    // 即使处于 linkMode 激活态，点击行为徽标也不应触发 linkMode.pick
    const ctx = createOutlineContext(pageSchema, true);
    const wrapper = mount(Outline, {
      global: {
        provide: {
          [DESIGN_CANVAS_MODAL_KEY as symbol]: ctx.canvasModal,
          [DESIGNER_CONTEXT_KEY as symbol]: ctx.designer,
          [LINK_MODE_KEY as symbol]: ctx.linkMode,
          [PAGE_MANAGER_KEY as symbol]: ctx.pageManager,
        },
      },
    });

    const badge = wrapper.find('.aigen-event-badge--outline');
    expect(badge.exists()).toBe(true);
    await badge.trigger('click');

    expect(ctx.setSelectedNode).toHaveBeenCalledTimes(1);
    expect(ctx.setSelectedNode).toHaveBeenCalledWith(btnNode);
    expect(setActiveRightSidebarSpy).toHaveBeenCalledWith('event_view');
    expect(ctx.linkMode.pick).not.toHaveBeenCalled();

    wrapper.unmount();
  });
});
