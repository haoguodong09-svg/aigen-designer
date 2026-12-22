import { mount } from '@vue/test-utils';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { h } from 'vue';

import { createPluginManager } from '@aigen-designer/manager';

import { setupAntd } from '../index';
import AigenAlert from '../alert/alert.vue';
import AigenBadge from '../badge/badge.vue';
import AigenBreadcrumb from '../breadcrumb/breadcrumb.vue';
import BreadcrumbConfig from '../breadcrumb';
import AigenCollapse from '../collapse/collapse';
import CollapseConfig from '../collapse';
import AigenDescriptions from '../descriptions/descriptions.vue';
import DescriptionsConfig from '../descriptions';
import AigenEmpty from '../empty/empty.vue';
import EmptyConfig from '../empty';
import AigenSpace from '../space/space';
import SpaceConfig from '../space';
import AigenStatistic from '../statistic/statistic.vue';
import StatisticConfig from '../statistic';
import AigenSteps from '../steps/steps.vue';
import StepsConfig from '../steps';
import AigenTable from '../table/table.vue';
import AigenTree from '../tree/tree.vue';
import TreeConfig from '../tree';

beforeAll(() => {
  if (!window.matchMedia) {
    window.matchMedia = () =>
      ({
        addEventListener: () => {},
        addListener: () => {},
        dispatchEvent: () => false,
        matches: false,
        media: '',
        onchange: null,
        removeEventListener: () => {},
        removeListener: () => {},
      }) as MediaQueryList;
  }
});

describe('antd 高频常用组件注册与渲染', () => {
  it('setupAntd 将所有新增常用组件与 modal 注册到对应面板分组中', () => {
    const pm = createPluginManager();
    setupAntd(pm);
    const configs = pm.component.getComponentConfigs();

    expect(configs.rate?.groupName).toBe('表单');
    expect(configs['tree-select']?.groupName).toBe('表单');
    expect(configs.collapse?.groupName).toBe('布局');
    expect(configs.space?.groupName).toBe('布局');
    expect(configs.descriptions?.groupName).toBe('数据展示');
    expect(configs.statistic?.groupName).toBe('数据展示');
    expect(configs.badge?.groupName).toBe('数据展示');
    expect(configs.empty?.groupName).toBe('数据展示');
    expect(configs.tree?.groupName).toBe('数据展示');
    expect(configs.progress?.groupName).toBe('反馈');
    expect(configs.modal?.groupName).toBe('反馈');
    expect(configs.breadcrumb?.groupName).toBe('导航');
    expect(configs.steps?.groupName).toBe('导航');
  });

  it('descriptions / statistic / badge / empty / tree 正常渲染', () => {
    const descWrapper = mount(AigenDescriptions, {
      props: { componentSchema: DescriptionsConfig.defaultSchema },
    });
    expect(descWrapper.find('.ant-descriptions-title').text()).toBe('基础详情');
    expect(descWrapper.findAll('.ant-descriptions-item-label').length).toBe(5);
    descWrapper.unmount();

    const untitledDescWrapper = mount(AigenDescriptions, {
      props: {
        componentSchema: {
          id: 'desc_untitled',
          label: '描述列表',
          props: {
            items: [{ label: '姓名', value: '李四' }],
          },
          type: 'descriptions',
        },
      },
    });
    expect(untitledDescWrapper.find('.ant-descriptions-title').exists()).toBe(
      false,
    );
    untitledDescWrapper.unmount();

    const statWrapper = mount(AigenStatistic, {
      props: { componentSchema: StatisticConfig.defaultSchema },
    });
    expect(statWrapper.find('.ant-statistic-title').text()).toBe('今日销售额');
    expect(statWrapper.find('.ant-statistic-content-prefix').text()).toBe('¥');
    statWrapper.unmount();

    const badgeWrapper = mount(AigenBadge, {
      props: {
        componentSchema: {
          id: 'badge_1',
          props: { count: 8 },
          type: 'badge',
        },
      },
      slots: {
        'edit-node': () => h('span', { class: 'badge-child' }, '消息'),
      },
    });
    expect(badgeWrapper.find('.badge-child').text()).toBe('消息');
    expect(badgeWrapper.find('.ant-badge-count').text()).toBe('8');
    badgeWrapper.unmount();

    const emptyWrapper = mount(AigenEmpty, {
      props: { componentSchema: EmptyConfig.defaultSchema },
    });
    expect(emptyWrapper.find('.ant-empty-description').text()).toBe('暂无数据');
    emptyWrapper.unmount();

    const treeWrapper = mount(AigenTree, {
      props: { componentSchema: TreeConfig.defaultSchema },
    });
    expect(treeWrapper.findAll('.ant-tree-treenode').length).toBeGreaterThan(2);
    treeWrapper.unmount();
  });

  it('breadcrumb / steps / space / collapse 正常渲染与交互', async () => {
    const bcWrapper = mount(AigenBreadcrumb, {
      props: { componentSchema: BreadcrumbConfig.defaultSchema },
    });
    expect(bcWrapper.findAll('.ant-breadcrumb-link')).toHaveLength(3);
    bcWrapper.unmount();

    const stepsWrapper = mount(AigenSteps, {
      props: { componentSchema: StepsConfig.defaultSchema },
    });
    const stepItems = stepsWrapper.findAll('.ant-steps-item-container');
    expect(stepItems).toHaveLength(3);
    await stepItems[2].trigger('click');
    expect(stepsWrapper.emitted('change')?.[0]).toEqual([2]);
    stepsWrapper.unmount();

    const spaceWrapper = mount(AigenSpace, {
      props: { componentSchema: SpaceConfig.defaultSchema },
      slots: {
        'edit-node': () => [
          h('button', { class: 'space-btn' }, 'A'),
          h('button', { class: 'space-btn' }, 'B'),
        ],
      },
    });
    expect(spaceWrapper.findAll('.ant-space-item')).toHaveLength(2);
    spaceWrapper.unmount();

    const collapseWrapper = mount(AigenCollapse, {
      props: { componentSchema: CollapseConfig.defaultSchema },
      slots: {
        node: ({ componentSchema }: { componentSchema: { label: string } }) =>
          h('div', { class: 'collapse-node-stub' }, componentSchema.label),
      },
    });
    expect(collapseWrapper.find('.ant-collapse').exists()).toBe(true);
    expect(collapseWrapper.findAll('.collapse-node-stub')).toHaveLength(2);
    collapseWrapper.unmount();
  });

  it('alert 支持 props.message 常规渲染、空 message 时将 children 渲染到 #message、非空 message 时渲染到 #description', () => {
    const normalWrapper = mount(AigenAlert, {
      props: {
        componentSchema: {
          id: 'alert_normal',
          props: { message: '操作成功', type: 'success' },
          type: 'alert',
        },
      },
    });
    expect(normalWrapper.find('.ant-alert-message').text()).toBe('操作成功');
    expect(normalWrapper.find('.ant-alert-description').exists()).toBe(false);
    normalWrapper.unmount();

    const childMsgWrapper = mount(AigenAlert, {
      props: {
        componentSchema: {
          id: 'alert_child_msg',
          props: { message: '', type: 'success' },
          type: 'alert',
          children: [{ id: 'p1', props: { text: '提交成功' }, type: 'p' }],
        },
      },
      slots: {
        node: ({
          componentSchema,
        }: {
          componentSchema: { props?: { text?: string } };
        }) =>
          h('span', { class: 'alert-child-text' }, componentSchema.props?.text),
      },
    });
    expect(
      childMsgWrapper.find('.ant-alert-message .alert-child-text').text(),
    ).toBe('提交成功');
    expect(childMsgWrapper.find('.ant-alert-description').exists()).toBe(false);
    childMsgWrapper.unmount();

    const childDescWrapper = mount(AigenAlert, {
      props: {
        componentSchema: {
          id: 'alert_child_desc',
          props: { description: '', message: '提示标题', type: 'info' },
          type: 'alert',
          children: [{ id: 'p2', props: { text: '补充说明' }, type: 'p' }],
        },
      },
      slots: {
        node: ({
          componentSchema,
        }: {
          componentSchema: { props?: { text?: string } };
        }) =>
          h('span', { class: 'alert-desc-text' }, componentSchema.props?.text),
      },
    });
    expect(childDescWrapper.find('.ant-alert-message').text()).toBe('提示标题');
    expect(
      childDescWrapper.find('.ant-alert-description .alert-desc-text').text(),
    ).toBe('补充说明');
    childDescWrapper.unmount();
  });

  it('V7-P2-02：table 注入主题背景变量并渲染右侧固定列 .ant-table-cell-fix-right', async () => {
    const tableWrapper = mount(AigenTable, {
      props: {
        componentSchema: {
          id: 'tbl_fixed',
          props: {
            columns: [
              { dataIndex: 'name', key: 'name', title: '名称', width: 200 },
              {
                dataIndex: 'action',
                fixed: 'right',
                key: 'action',
                title: '操作',
                width: 160,
              },
            ],
            dataSource: [{ id: '1', name: '设备A' }],
            rowKey: 'id',
            scroll: { x: 1200 },
          },
          type: 'table',
        },
      },
    });
    await tableWrapper.vm.$nextTick();
    const wrapEl = tableWrapper.find('.aigen-antd-table-wrap')
      .element as HTMLElement;
    expect(wrapEl.style.getPropertyValue('--aigen-table-bg')).toBeTruthy();
    expect(
      wrapEl.style.getPropertyValue('--aigen-table-bg-header'),
    ).toBeTruthy();
    expect(
      wrapEl.style.getPropertyValue('--aigen-table-bg-selected'),
    ).toBeTruthy();
    expect(
      tableWrapper.find('.ant-table-fixed-right').exists() ||
        tableWrapper.find('.ant-table-cell-fix-right').exists(),
    ).toBe(true);
    tableWrapper.unmount();
  });

  it('Round 8：table 运行态 dataSource 为空但 pagination.total > 0 时输出矛盾状态告警', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const tableWrapper = mount(AigenTable, {
        props: {
          componentSchema: {
            id: 'tbl_mismatch',
            props: {
              columns: [{ dataIndex: 'name', key: 'name', title: '名称' }],
              dataSource: [],
              pagination: true,
              paginationConfig: { total: 36 },
              rowKey: 'id',
            },
            type: 'table',
          },
        },
      });
      expect(
        warnSpy.mock.calls.some((args) =>
          String(args[0]).includes('dataSource 为空但 pagination.total=36'),
        ),
      ).toBe(true);
      tableWrapper.unmount();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
