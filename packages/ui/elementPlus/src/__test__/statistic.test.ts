import { mount } from '@vue/test-utils';
import { h } from 'vue';

import { createPluginManager } from '@aigen-designer/manager';
import { ElCard, ElSpace } from 'element-plus';
import { describe, expect, it } from 'vitest';

import AigenElCard from '../card/card';
import { setupElementPlus } from '../index';
import StatisticConfig from '../statistic';
import AigenElStatistic from '../statistic/statistic.vue';

describe('elementPlus statistic & card 适配层与防溢出契约', () => {
  it('setupElementPlus 注册 statistic / table / tree-table 到数据展示分组', () => {
    const pm = createPluginManager();
    setupElementPlus(pm);
    const configs = pm.component.getComponentConfigs();

    expect(configs.statistic?.groupName).toBe('数据展示');
    expect(configs.table?.groupName).toBe('数据展示');
    expect(configs['tree-table']?.groupName).toBe('数据展示');
  });

  it('statistic 正确格式化数值与字符串数字，提供完整 title tooltip，并兼容非数字文本回退', () => {
    const numWrapper = mount(AigenElStatistic, {
      props: {
        componentSchema: {
          ...StatisticConfig.defaultSchema,
          props: {
            groupSeparator: ',',
            precision: 2,
            prefix: '¥',
            title: '今日成交额',
            value: '1289650.50',
          },
        },
      },
    });
    expect(numWrapper.find('.el-statistic__head').text()).toBe('今日成交额');
    expect(numWrapper.find('.el-statistic__prefix').text()).toBe('¥');
    expect(numWrapper.find('.el-statistic__number').text()).toBe(
      '1,289,650.50',
    );
    expect(numWrapper.find('.aigen-statistic').attributes('title')).toBe(
      '¥ 1,289,650.50',
    );
    numWrapper.unmount();

    const textWrapper = mount(AigenElStatistic, {
      props: {
        componentSchema: {
          id: 'stat_text',
          props: {
            prefix: '状态:',
            title: '运行状态',
            value: '正常',
          },
          type: 'statistic',
        },
      },
    });
    expect(textWrapper.find('.el-statistic__head').text()).toBe('运行状态');
    expect(textWrapper.find('.el-statistic__number').text()).toBe('正常');
    expect(textWrapper.find('.aigen-statistic').attributes('title')).toBe(
      '状态: 正常',
    );
    textWrapper.unmount();
  });

  it('未显式设置 precision 时保留小数值且与 title 完全一致（避免 ElStatistic 默认 precision=0 截断小数）', () => {
    const percentWrapper = mount(AigenElStatistic, {
      props: {
        componentSchema: {
          id: 'stat_rate',
          props: {
            suffix: '%',
            title: '完成率',
            value: 98.6,
          },
          type: 'statistic',
        },
      },
    });
    expect(percentWrapper.find('.el-statistic__number').text()).toBe('98.6');
    expect(percentWrapper.find('.el-statistic__suffix').text()).toBe('%');
    expect(percentWrapper.find('.aigen-statistic').attributes('title')).toBe(
      '98.6 %',
    );
    percentWrapper.unmount();

    const scoreWrapper = mount(AigenElStatistic, {
      props: {
        componentSchema: {
          id: 'stat_score',
          props: {
            title: '满意度评分',
            value: 4.8,
          },
          type: 'statistic',
        },
      },
    });
    expect(scoreWrapper.find('.el-statistic__number').text()).toBe('4.8');
    expect(scoreWrapper.find('.aigen-statistic').attributes('title')).toBe(
      '4.8',
    );
    scoreWrapper.unmount();
  });

  it('statistic 在 ElCard 与行内 ElSpace 中均可正常渲染且不会把 container-type 强加到自身', () => {
    const cardHost = mount(ElCard, {
      slots: {
        default: () =>
          h(AigenElStatistic, {
            componentSchema: StatisticConfig.defaultSchema,
          }),
      },
    });
    expect(cardHost.find('.el-card__body .aigen-statistic').exists()).toBe(
      true,
    );
    expect(cardHost.find('.el-statistic__number').text()).toBe('112,893.50');
    cardHost.unmount();

    const spaceHost = mount(ElSpace, {
      slots: {
        default: () => [
          h(AigenElStatistic, {
            componentSchema: StatisticConfig.defaultSchema,
          }),
        ],
      },
    });
    expect(spaceHost.find('.el-space .aigen-statistic').exists()).toBe(true);
    expect(spaceHost.find('.el-statistic__number').text()).toBe('112,893.50');
    spaceHost.unmount();
  });

  it('card 兼容 props.title 作为 header 且不向根 DOM 泄露原生 title 属性，并支持 title 插槽回退', () => {
    const wrapper = mount(AigenElCard, {
      props: {
        componentSchema: {
          id: 'ep_card_title',
          label: '默认标题',
          props: {
            shadow: 'hover',
            title: '跨适配器卡片标题',
          },
          type: 'card',
        },
      },
    });
    const elCard = wrapper.findComponent(ElCard);
    expect(elCard.props('header')).toBe('跨适配器卡片标题');
    expect(wrapper.find('.el-card').attributes('title')).toBeUndefined();
    wrapper.unmount();

    const slotWrapper = mount(AigenElCard, {
      props: {
        componentSchema: {
          id: 'ep_card_title_slot',
          label: '默认标题',
          props: {},
          type: 'card',
        },
      },
      slots: {
        title: () => h('span', { class: 'custom-card-title' }, '插槽标题'),
      },
    });
    expect(slotWrapper.find('.custom-card-title').text()).toBe('插槽标题');
    slotWrapper.unmount();
  });
});
