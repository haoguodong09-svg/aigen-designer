import { mount } from '@vue/test-utils';
import { beforeAll, describe, expect, it } from 'vitest';
import { h } from 'vue';

import { createPluginManager } from '@aigen-designer/manager';

import { setupAntd } from '../index';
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
});
