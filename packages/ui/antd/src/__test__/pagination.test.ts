import { mount } from '@vue/test-utils';
import { beforeAll, describe, expect, it } from 'vitest';

import AigenPagination from '../pagination/pagination.vue';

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

describe('antd pagination 独立分页组件', () => {
  it('正确渲染总条数模板、对齐方式及页码，并触发 change 与双向更新事件', async () => {
    const wrapper = mount(AigenPagination, {
      props: {
        componentSchema: {
          id: 'pag_1',
          props: {
            align: 'center',
            current: 1,
            pageSize: 10,
            showTotalTemplate: '共 {total} 条 ({start}-{end})',
            total: 35,
          },
          type: 'pagination',
        },
      },
    });

    const wrapEl = wrapper.find('.aigen-antd-pagination-wrap');
    expect((wrapEl.element as HTMLElement).style.justifyContent).toBe('center');
    expect(wrapper.find('.ant-pagination-total-text').text()).toBe(
      '共 35 条 (1-10)',
    );

    const page2 = wrapper.find('.ant-pagination-item-2');
    expect(page2.exists()).toBe(true);
    await page2.trigger('click');

    expect(wrapper.emitted('update:current')?.[0]).toEqual([2]);
    expect(wrapper.emitted('change')?.[0]).toEqual([2, 10]);

    wrapper.unmount();
  });
});
