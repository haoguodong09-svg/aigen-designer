// 先触发 @aigen-designer/manager 求值，避免 hooks ↔ manager 循环依赖导致 useFormSchema 未初始化
import '@aigen-designer/manager';

import { mount } from '@vue/test-utils';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive, ref } from 'vue';

import { BUILDER_KEY, PAGE_MANAGER_KEY } from '@aigen-designer/hooks';
import { createPageManager, pluginManager } from '@aigen-designer/manager';
import { AigenNode } from '@aigen-designer/base-ui';

import { setupAntd } from '../index';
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

  it('total=0 且模板含区间占位符时收敛为「共 0 条」，不出现第 0-0 条', () => {
    const wrapper = mount(AigenPagination, {
      props: {
        componentSchema: {
          id: 'pag_empty',
          props: {
            current: 1,
            pageSize: 10,
            showTotalTemplate: '共 {total} 条，当前显示第 {start}-{end} 条',
            total: 0,
          },
          type: 'pagination',
        },
      },
    });
    expect(wrapper.find('.ant-pagination-total-text').text()).toBe('共 0 条');
    wrapper.unmount();
  });

  it('Round 8：total 为 undefined 或 NaN 时按 0 渲染（不再兜底 50）并输出告警', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const undefWrapper = mount(AigenPagination, {
        props: {
          componentSchema: {
            id: 'pag_undef',
            props: {
              current: 1,
              pageSize: 10,
              showTotalTemplate: '共 {total} 条',
              total: undefined,
            },
            type: 'pagination',
          },
        },
      });
      expect(undefWrapper.find('.ant-pagination-total-text').text()).toBe(
        '共 0 条',
      );
      undefWrapper.unmount();

      const nanWrapper = mount(AigenPagination, {
        props: {
          componentSchema: {
            id: 'pag_nan',
            props: {
              current: 1,
              pageSize: 10,
              showTotalTemplate: '共 {total} 条',
              total: Number.NaN,
            },
            type: 'pagination',
          },
        },
      });
      expect(nanWrapper.find('.ant-pagination-total-text').text()).toBe(
        '共 0 条',
      );
      expect(
        warnSpy.mock.calls.some((args) =>
          String(args[0]).includes('props.total'),
        ),
      ).toBe(true);
      nanWrapper.unmount();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('经 AigenNode + pageManager.doActions 真实点击第 2 页时按 (page, pageSize) 更新 vars.page 与切片', async () => {
    setupAntd(pluginManager);
    const pageManager = createPageManager();
    pageManager.setDesignMode(false);
    const allRows = Array.from({ length: 24 }, (_, idx) => ({
      id: `C${String(idx + 1).padStart(3, '0')}`,
    }));
    pageManager.setPageSchema({
      methods: {
        handlePageChange: {
          type: 'JSFunction',
          value: `function handlePageChange(page, pageSize) {
            this.vars.page = Number(page) || 1;
            this.vars.pageSize = Number(pageSize) || 10;
            const start = (this.vars.page - 1) * this.vars.pageSize;
            this.vars.tableData = this.vars.allRows.slice(start, start + this.vars.pageSize);
          }`,
        },
      },
      schemas: [
        {
          id: 'pag_node',
          on: {
            change: [{ methodName: 'handlePageChange', type: 'custom' }],
          },
          props: {
            current: { type: 'JSExpression', value: 'vars.page' },
            pageSize: { type: 'JSExpression', value: 'vars.pageSize' },
            total: { type: 'JSExpression', value: 'vars.total' },
          },
          type: 'pagination',
        },
      ],
      vars: {
        allRows,
        page: 1,
        pageSize: 10,
        tableData: allRows.slice(0, 10),
        total: 24,
      },
    });
    pageManager.setPageMethods(pageManager.pageSchema.methods);

    const wrapper = mount(AigenNode, {
      global: {
        provide: {
          [BUILDER_KEY as symbol]: {
            fieldStateMap: ref({}),
            formData: reactive({}),
            slots: {},
          },
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: pageManager.pageSchema.schemas[0],
      },
    });

    await nextTick();
    await new Promise((r) => setTimeout(r, 20));
    await wrapper.find('.ant-pagination-item-2').trigger('click');
    await nextTick();
    await new Promise((r) => setTimeout(r, 20));

    expect(pageManager.getVar('page')).toBe(2);
    expect(
      (pageManager.getVar('tableData') as Array<{ id: string }>)[0].id,
    ).toBe('C011');
    wrapper.unmount();
  });

  it('忽略 schema 中传入的 showTotal: null，避免 Antd Pagination 报错 showTotal is not a function', () => {
    const wrapper = mount(AigenPagination, {
      props: {
        componentSchema: {
          id: 'pag_null_show_total',
          props: {
            current: 1,
            pageSize: 10,
            showTotal: null,
            showTotalTemplate: '共 {total} 条资产',
            total: 8,
          },
          type: 'pagination',
        },
      },
    });
    expect(wrapper.find('.ant-pagination-total-text').text()).toBe(
      '共 8 条资产',
    );
    wrapper.unmount();
  });
});
