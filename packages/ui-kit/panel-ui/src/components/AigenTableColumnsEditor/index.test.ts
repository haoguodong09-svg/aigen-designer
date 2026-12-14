import type { TableColumnItem } from './index.vue';

import { mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化触发 useFormSchema 未定义
import { createPageManager, pluginManager } from '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import { DESIGNER_CONTEXT_KEY, PAGE_MANAGER_KEY } from '@aigen-designer/hooks';
import { describe, expect, it } from 'vitest';

import AigenAttributeItem from '../../rightSidebars/attribute/modules/attributeItem.vue';
import { setupComponent } from '../index';
import AigenTableColumnsEditor from './index.vue';

describe('aigenTableColumnsEditor 表格列配置器', () => {
  it('直接挂载可展示列列表、展开全量参数、切换自定义插槽并同步 selectedNode.slots', async () => {
    const selectedNode = reactive<{
      id: string;
      props: { columns: TableColumnItem[] };
      slots?: Record<string, unknown[]>;
      type: string;
    }>({
      id: 'table_1',
      props: {
        columns: [
          {
            align: 'left',
            columnType: 'normal',
            customSlot: false,
            dataIndex: 'name',
            key: 'name',
            title: '姓名',
          },
        ],
      },
      type: 'table',
    });

    const wrapper = mount(AigenTableColumnsEditor, {
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: {
            state: { selectedNode },
          },
        },
      },
      props: {
        modelValue: selectedNode.props.columns,
      },
    });

    expect(wrapper.findAll('.aigen-tce__card')).toHaveLength(1);
    expect(wrapper.find('.aigen-tce__title').text()).toBe('姓名');

    await wrapper.find('.aigen-tce__header').trigger('click');
    expect(wrapper.text()).toContain('排序与筛选');
    expect(wrapper.text()).toContain('自定义插槽');

    const slotCheckbox = wrapper
      .findAll('.aigen-tce__switch-item')
      .find((item) => item.text().includes('自定义插槽'))
      ?.find('input[type="checkbox"]');
    expect(slotCheckbox?.exists()).toBe(true);
    if (!slotCheckbox) return;

    await slotCheckbox.setValue(true);
    const emitted = wrapper.emitted('update:modelValue');
    expect(emitted).toBeTruthy();
    const updatedCols = (emitted?.[0]?.[0] ?? []) as TableColumnItem[];
    expect(updatedCols[0].customSlot).toBe(true);
    expect(updatedCols[0].slotName).toBe('cell_name');
    expect(selectedNode.slots).toEqual({ cell_name: [] });

    await wrapper.find('.aigen-tce__add-btn').trigger('click');
    const afterAdd = (emitted?.[1]?.[0] ?? []) as TableColumnItem[];
    expect(afterAdd).toHaveLength(2);

    wrapper.unmount();
  });

  it('通过 AigenAttributeItem + AigenNode 渲染 props.columns 时能够同步加载并正常显示', async () => {
    setupComponent(pluginManager);
    const pageManager = createPageManager();
    pageManager.setDesignMode(true);

    const selectedNode = reactive<{
      id: string;
      props: { columns: TableColumnItem[] };
      slots: Record<string, unknown[]>;
      type: string;
    }>({
      id: 'table_attr_1',
      props: {
        columns: [
          {
            align: 'left',
            columnType: 'normal',
            customSlot: true,
            dataIndex: 'action',
            key: 'action',
            slotName: 'cell_action',
            title: '操作',
          },
        ],
      },
      slots: { cell_action: [] },
      type: 'table',
    });

    const wrapper = mount(AigenAttributeItem, {
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: {
            pageSchema: { schemas: [] },
            revoke: { push: () => {} },
            state: { selectedNode },
          },
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        schema: {
          bindable: false,
          changeSync: true,
          field: 'props.columns',
          label: '列配置',
          layout: 'vertical',
          type: 'AigenTableColumnsEditor',
        },
      },
    });

    await nextTick();
    await nextTick();

    expect(wrapper.find('.aigen-tce').exists()).toBe(true);
    expect(wrapper.find('.aigen-tce__title').text()).toBe('操作');
    expect(wrapper.find('.aigen-tce__badge.is-slot').text()).toBe('插槽');

    wrapper.unmount();
  });
});
