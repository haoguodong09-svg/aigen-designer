import type { ComponentSchema, PageSchema } from '@aigen-designer/types';

import { mount } from '@vue/test-utils';
import { computed, defineComponent, h, reactive, ref } from 'vue';

// 先加载 manager 以规避 hooks ↔ manager 循环依赖初始化顺序问题
import { createPageManager, pluginManager } from '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import {
  DESIGNER_CONTEXT_KEY,
  LINK_MODE_KEY,
  PAGE_MANAGER_KEY,
} from '@aigen-designer/hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';

import AigenBehaviorBadge from './BehaviorBadge.vue';

const StubTooltip = defineComponent({
  name: 'AigenTooltip',
  props: {
    mouseEnterDelay: { default: 0, type: Number },
    overlayClassName: { default: '', type: String },
    overlayStyle: { default: () => ({}), type: Object },
    placement: { default: 'top', type: String },
  },
  setup(props, { slots }) {
    return () =>
      h('div', { class: 'stub-tooltip', 'data-placement': props.placement }, [
        h('div', { class: 'stub-tooltip-trigger' }, slots.default?.()),
        h('div', { class: 'stub-tooltip-content' }, slots.content?.()),
      ]);
  },
});

function createContext(options?: {
  isDesignMode?: boolean;
  linkActive?: boolean;
  pageSchema?: PageSchema;
}) {
  const pageSchema = reactive<PageSchema>(
    options?.pageSchema ?? {
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          label: '页面',
          type: 'page',
          children: [],
        },
      ],
    },
  );
  const setSelectedNode = vi.fn();
  const pageManager = createPageManager();
  pageManager.setDesignMode(options?.isDesignMode ?? true);
  const linkActiveRef = ref(options?.linkActive ?? false);

  const provides: Record<symbol, unknown> = {
    [DESIGNER_CONTEXT_KEY as symbol]: {
      pageSchema,
      setSelectedNode,
    },
    [LINK_MODE_KEY as symbol]: {
      isActive: computed(() => linkActiveRef.value),
    },
    [PAGE_MANAGER_KEY as symbol]: pageManager,
  };

  return {
    linkActiveRef,
    pageManager,
    pageSchema,
    provides,
    setSelectedNode,
  };
}

function mountBadge(
  schema: ComponentSchema,
  options?: {
    isDesignMode?: boolean;
    linkActive?: boolean;
    omitOptionalInjects?: boolean;
    pageSchema?: PageSchema;
    placement?: 'bottom' | 'right' | 'top';
    variant?: 'outline' | 'overlay' | 'toolbar';
  },
) {
  const ctx = createContext(options);
  const provideMap = options?.omitOptionalInjects
    ? {
        [DESIGNER_CONTEXT_KEY as symbol]:
          ctx.provides[DESIGNER_CONTEXT_KEY as symbol],
      }
    : ctx.provides;

  const wrapper = mount(AigenBehaviorBadge, {
    global: {
      provide: provideMap,
      stubs: {
        AigenTooltip: StubTooltip,
        tooltip: StubTooltip,
      },
    },
    props: {
      placement: options?.placement,
      schema,
      variant: options?.variant,
    },
  });

  return { ...ctx, wrapper };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AigenBehaviorBadge', () => {
  it('无事件且无联动规则时不渲染任何变体', () => {
    const emptySchema: ComponentSchema = {
      id: 'btn_empty',
      label: '空按钮',
      type: 'button',
    };
    for (const variant of ['overlay', 'toolbar', 'outline'] as const) {
      const { wrapper } = mountBadge(emptySchema, { variant });
      expect(wrapper.find('.aigen-event-badge').exists()).toBe(false);
      wrapper.unmount();
    }
  });

  it('仅动作、仅联动规则、双存在与全停用态均正确展示计数与样式类', () => {
    const modalNode: ComponentSchema = {
      id: 'edit_modal',
      label: '编辑订单',
      type: 'modal',
    };
    const triggerNode: ComponentSchema = {
      field: 'status',
      id: 'field_status',
      label: '状态',
      type: 'select',
    };
    const targetNode: ComponentSchema = {
      field: 'reason',
      id: 'field_reason',
      label: '原因',
      on: {
        click: [
          {
            componentId: 'edit_modal',
            methodName: 'open',
            type: 'component',
          },
          {
            enabled: false,
            methodName: 'onSecondary',
            type: 'custom',
          },
        ],
      },
      type: 'input',
    };
    const pageSchema: PageSchema = {
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'status', operator: '==', value: 'rejected' }],
          },
          effects: { hidden: false, required: true },
          enabled: true,
          id: 'rule_reason',
          targetField: 'field_reason',
        },
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [modalNode, triggerNode, targetNode],
        },
      ],
    };

    // 1) 双存在（2 个动作 + 1 条联动规则）
    const both = mountBadge(targetNode, { pageSchema, variant: 'toolbar' });
    expect(both.wrapper.find('.aigen-event-badge--toolbar').exists()).toBe(
      true,
    );
    expect(both.wrapper.find('.aigen-event-badge-dot--toolbar').exists()).toBe(
      true,
    );
    expect(both.wrapper.find('.aigen-event-badge-dot--disabled').exists()).toBe(
      false,
    );
    const segments = both.wrapper.findAll('.aigen-event-badge-segment');
    expect(segments).toHaveLength(2);
    expect(segments[0].text()).toBe('2');
    expect(segments[1].text()).toBe('1');

    // Tooltip 摘要包含打开弹窗人话、停用标注、规则摘要与统计脚注
    const tipText = both.wrapper.find('.stub-tooltip-content').text();
    expect(tipText).toContain('打开「编辑订单」');
    expect(tipText).toContain('onSecondary（停用）');
    expect(tipText).toContain('2 个动作(1停用)，1 条联动规则');
    expect(tipText).toContain('点击打开行为面板');
    both.wrapper.unmount();

    // 2) 仅联动规则（触发源节点无 schema.on）
    const ruleOnly = mountBadge(triggerNode, {
      pageSchema,
      placement: 'right',
      variant: 'outline',
    });
    expect(ruleOnly.wrapper.find('.aigen-event-badge--outline').exists()).toBe(
      true,
    );
    expect(
      ruleOnly.wrapper.find('.stub-tooltip').attributes('data-placement'),
    ).toBe('right');
    const ruleSegs = ruleOnly.wrapper.findAll('.aigen-event-badge-segment');
    expect(ruleSegs).toHaveLength(1);
    expect(ruleSegs[0].text()).toBe('1');
    expect(ruleOnly.wrapper.find('.stub-tooltip-content').text()).toContain(
      '1 条联动规则',
    );
    ruleOnly.wrapper.unmount();

    // 3) 全部动作停用且无联动规则 -> disabled 样式
    const allDisabledNode: ComponentSchema = {
      id: 'btn_disabled',
      label: '停用按钮',
      on: {
        click: [{ enabled: false, methodName: 'doNothing', type: 'custom' }],
      },
      type: 'button',
    };
    const disabledRes = mountBadge(allDisabledNode, {
      pageSchema,
      variant: 'outline',
    });
    expect(
      disabledRes.wrapper.find('.aigen-event-badge-dot--disabled').exists(),
    ).toBe(true);
    expect(disabledRes.wrapper.find('.stub-tooltip-content').text()).toContain(
      '1 个动作(1停用)',
    );
    disabledRes.wrapper.unmount();
  });

  it('overlay 变体受 linkMode 与 isDesignMode 门控，toolbar/outline 变体无视缺省可选注入仍正常渲染', () => {
    const schema: ComponentSchema = {
      id: 'btn_query',
      label: '查询',
      on: {
        click: [{ methodName: 'handleSearch', type: 'custom' }],
      },
      type: 'button',
    };

    // overlay: 设计态且非关联模式 -> 显示
    const overlayOk = mountBadge(schema, {
      isDesignMode: true,
      linkActive: false,
      variant: 'overlay',
    });
    expect(overlayOk.wrapper.find('.aigen-event-badge--overlay').exists()).toBe(
      true,
    );
    overlayOk.wrapper.unmount();

    // overlay: 关联模式激活 -> 隐藏
    const overlayLink = mountBadge(schema, {
      isDesignMode: true,
      linkActive: true,
      variant: 'overlay',
    });
    expect(overlayLink.wrapper.find('.aigen-event-badge').exists()).toBe(false);
    overlayLink.wrapper.unmount();

    // overlay: 非设计态 -> 隐藏
    const overlayRun = mountBadge(schema, {
      isDesignMode: false,
      linkActive: false,
      variant: 'overlay',
    });
    expect(overlayRun.wrapper.find('.aigen-event-badge').exists()).toBe(false);
    overlayRun.wrapper.unmount();

    // outline / toolbar: 未提供 linkMode 与 pageManager 时不抛错且正常显示
    for (const variant of ['toolbar', 'outline'] as const) {
      const minimal = mountBadge(schema, {
        omitOptionalInjects: true,
        variant,
      });
      expect(
        minimal.wrapper.find(`.aigen-event-badge--${variant}`).exists(),
      ).toBe(true);
      minimal.wrapper.unmount();
    }
  });

  it('点击角标阻止事件冒泡、选中目标节点并切换至右侧 event_view 面板', async () => {
    const schema: ComponentSchema = {
      id: 'btn_submit',
      label: '提交',
      on: {
        click: [{ methodName: 'submitOrder', type: 'custom' }],
      },
      type: 'button',
    };
    const sidebarSpy = vi.spyOn(pluginManager.panel, 'setActiveRightSidebar');
    const parentClick = vi.fn();
    const ctx = createContext();

    const Host = defineComponent({
      setup() {
        return () =>
          h('div', { class: 'parent-row', onClick: parentClick }, [
            h(AigenBehaviorBadge, {
              placement: 'right',
              schema,
              variant: 'outline',
            }),
          ]);
      },
    });

    const wrapper = mount(Host, {
      global: {
        provide: ctx.provides,
        stubs: {
          AigenTooltip: StubTooltip,
        },
      },
    });

    await wrapper.find('.aigen-event-badge').trigger('click');
    expect(parentClick).not.toHaveBeenCalled();
    expect(ctx.setSelectedNode).toHaveBeenCalledTimes(1);
    expect(ctx.setSelectedNode).toHaveBeenCalledWith(schema);
    expect(sidebarSpy).toHaveBeenCalledWith('event_view');

    wrapper.unmount();
  });
});
