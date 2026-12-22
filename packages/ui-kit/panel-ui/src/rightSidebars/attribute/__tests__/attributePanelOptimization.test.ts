import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, reactive, toRaw } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化触发 useFormSchema 未定义
import { createPageManager, pluginManager } from '@aigen-designer/manager';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import { DESIGNER_CONTEXT_KEY, PAGE_MANAGER_KEY } from '@aigen-designer/hooks';

import AigenTableColumnsEditor from '../../../components/AigenTableColumnsEditor/index.vue';
import AttributeView from '../attribute.vue';
import AigenAttributeItem from '../modules/attributeItem.vue';
import {
  buildDirectControlProps,
  resolvePropertyControl,
} from '../modules/controls/resolvePropertyControl';

const FallbackSelectStub = defineComponent({
  emits: ['update:value'],
  name: 'FallbackSelectStub',
  props: {
    mode: { default: undefined, type: String },
    showSearch: { default: false, type: Boolean },
    value: { default: undefined, type: [String, Array, Number] },
  },
  setup(props) {
    return () =>
      h('div', { class: 'fallback-select-stub', 'data-mode': props.mode });
  },
});

const FallbackDefaultInputStub = defineComponent({
  emits: ['update:value'],
  name: 'FallbackDefaultInputStub',
  props: {
    value: { default: undefined, type: [String, Number, Boolean] },
  },
  setup(props) {
    return () =>
      h('input', {
        class: 'fallback-default-input-stub',
        value: props.value ?? '',
      });
  },
});

function createDesignerMock(initialNode: any, allNodes?: any[]) {
  const revokePush = vi.fn();
  const state = reactive<{ matched: any[]; selectedNode: any }>({
    matched: initialNode ? [initialNode] : [],
    selectedNode: initialNode,
  });
  return {
    designer: {
      pageSchema: reactive({
        schemas: [
          {
            id: 'root',
            type: 'page',
            children: allNodes ?? (initialNode ? [initialNode] : []),
          },
        ],
      }),
      props: {},
      revoke: { push: revokePush },
      state,
    },
    revokePush,
    state,
  };
}

describe('右侧属性面板 attrBodyUpdateMs 优化套件', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('attributeItem 直出轻量控件（input / number / switch 反向布尔 / select）且不包裹 AigenNode', async () => {
    const selectedNode = reactive({
      field: 'username',
      id: 'node_1',
      props: {
        bordered: true,
        maxLength: 20,
        size: 'middle',
      },
      type: 'input',
    });
    const { designer, revokePush } = createDesignerMock(selectedNode);
    const pageManager = createPageManager();
    const onChangeSpy = vi.fn();

    const inputWrapper = mount(AigenAttributeItem, {
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: designer,
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        schema: {
          changeSync: true,
          field: 'field',
          label: '数据字段',
          onChange: onChangeSpy,
          props: { allowClear: true, placeholder: '请输入字段名' },
          type: 'AigenField',
        },
      },
    });

    // 无 AigenNode 外壳
    expect(inputWrapper.findComponent({ name: 'AigenNode' }).exists()).toBe(
      false,
    );
    const nativeInput = inputWrapper.find('input.aigen-attr-ctrl-input__inner');
    expect(nativeInput.exists()).toBe(true);
    await nativeInput.setValue('email');
    expect(selectedNode.field).toBe('email');
    expect(onChangeSpy).toHaveBeenCalledTimes(1);
    expect(revokePush).toHaveBeenCalledWith('属性编辑');

    await inputWrapper.find('button.aigen-attr-ctrl-clear').trigger('click');
    expect(selectedNode.field).toBe('');
    inputWrapper.unmount();

    // number 控件
    const numWrapper = mount(AigenAttributeItem, {
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: designer,
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        schema: {
          changeSync: true,
          field: 'props.maxLength',
          label: '最大长度',
          props: { min: 1 },
          type: 'number',
        },
      },
    });
    const numInput = numWrapper.find('input.aigen-attr-ctrl-number__inner');
    expect(numInput.exists()).toBe(true);
    await numInput.setValue('50');
    expect(selectedNode.props.maxLength).toBe(50);
    await numInput.setValue('');
    expect(selectedNode.props.maxLength).toBeUndefined();
    numWrapper.unmount();

    // switch 反向布尔（无边框 checkedValue=false, unCheckedValue=true）
    const switchWrapper = mount(AigenAttributeItem, {
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: designer,
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        schema: {
          changeSync: true,
          field: 'props.bordered',
          label: '无边框',
          props: { checkedValue: false, unCheckedValue: true },
          type: 'switch',
        },
      },
    });
    const switchBtn = switchWrapper.find('button[role="switch"]');
    expect(switchBtn.attributes('aria-checked')).toBe('false');
    await switchBtn.trigger('click');
    expect(selectedNode.props.bordered).toBe(false);
    expect(switchBtn.attributes('aria-checked')).toBe('true');
    switchWrapper.unmount();

    // select 与 allowClear
    const selectWrapper = mount(AigenAttributeItem, {
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: designer,
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        schema: {
          changeSync: true,
          field: 'props.size',
          label: '尺寸',
          props: {
            allowClear: true,
            options: [
              { label: '大', value: 'large' },
              { label: '中', value: 'middle' },
            ],
          },
          type: 'select',
        },
      },
    });
    expect(selectWrapper.find('.aigen-attr-ctrl-select__label').text()).toBe(
      '中',
    );
    await selectWrapper.find('.aigen-attr-ctrl-select__clear').trigger('click');
    expect(selectedNode.props.size).toBeUndefined();
    selectWrapper.unmount();
  });

  it('props.defaultValue 与多选/可搜索 select 正确回退到已注册组件', () => {
    pluginManager.component.register({
      bindModel: 'value',
      component: FallbackSelectStub,
      config: { attribute: [], event: [] },
      defaultSchema: { type: 'select' },
    });
    pluginManager.component.register({
      bindModel: 'value',
      component: FallbackDefaultInputStub,
      config: { attribute: [], event: [] },
      defaultSchema: { type: 'input' },
    });

    const multiControl = resolvePropertyControl({
      field: 'props.trigger',
      props: { mode: 'multiple', options: [] },
      type: 'select',
    });
    expect(multiControl.isLight).toBe(false);
    expect(multiControl.bindModel).toBe('value');

    const searchControl = resolvePropertyControl({
      field: 'props.city',
      props: { options: [], showSearch: true },
      type: 'select',
    });
    expect(searchControl.isLight).toBe(false);

    const defaultValueControl = resolvePropertyControl({
      field: 'props.defaultValue',
      type: 'input',
    });
    expect(defaultValueControl.isLight).toBe(false);

    const { designer } = createDesignerMock({
      id: 'n1',
      props: { defaultValue: 'abc' },
      type: 'input',
    });
    const wrapper = mount(AigenAttributeItem, {
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: designer,
          [PAGE_MANAGER_KEY as symbol]: createPageManager(),
        },
      },
      props: {
        schema: {
          field: 'props.defaultValue',
          label: '默认值',
          type: 'input',
        },
      },
    });
    expect(wrapper.find('.fallback-default-input-stub').exists()).toBe(true);
    wrapper.unmount();
  });

  it('attribute 面板分片渐进挂载首帧仅挂首组、统计总分组阈值并支持组内超 6 项二级折叠', async () => {
    const configs = pluginManager.component.getComponentConfigs();
    configs['mock-rich-comp'] = {
      config: {
        attribute: [
          ...Array.from({ length: 8 }, (_, idx) => ({
            field: `props.b${idx}`,
            group: '基础信息',
            label: `基础项${idx}`,
            type: 'input',
          })),
          {
            field: 'props.look1',
            group: '外观',
            label: '外观1',
            type: 'switch',
          },
          {
            field: 'props.extra1',
            group: '高级',
            label: '高级1',
            type: 'input',
          },
        ],
        slots: { default: { label: '默认插槽' } },
      },
      defaultSchema: { id: '', props: {}, type: 'mock-rich-comp' },
      groupName: '表单',
    } as any;

    try {
      const node = reactive({
        id: 'rich_1',
        props: {},
        type: 'mock-rich-comp',
      });
      const { designer } = createDesignerMock(node);
      const wrapper = mount(AttributeView, {
        global: {
          provide: {
            [DESIGNER_CONTEXT_KEY as symbol]: designer,
            [PAGE_MANAGER_KEY as symbol]: createPageManager(),
          },
        },
      });

      // 初始首块仅挂载第 1 组（基础信息），且仅展开前 6 项
      expect(wrapper.findAll('.aigen-attr-group')).toHaveLength(1);
      expect(wrapper.text()).toContain('基础项0');
      expect(wrapper.text()).not.toContain('基础项7');
      expect(wrapper.text()).toContain('展开更多 (2)');

      // 推进动画帧/定时器后挂齐后续分组，共 5 个总组（3属性组+插槽+其他 > 3）
      vi.runAllTimers();
      await nextTick();
      await nextTick();

      const groupTitles = wrapper
        .findAll('.aigen-attr-group__title')
        .map((el) => el.text());
      expect(groupTitles.length).toBe(5);

      // 「高级」「插槽信息」「其他」超过 3 组后默认折叠（未展开，aria-expanded="false"）
      const headers = wrapper.findAll('.aigen-attr-group__header');
      expect(headers[0].attributes('aria-expanded')).toBe('true');
      expect(headers[1].attributes('aria-expanded')).toBe('true');
      expect(headers[2].attributes('aria-expanded')).toBe('false');
      expect(headers[3].attributes('aria-expanded')).toBe('false');
      expect(headers[4].attributes('aria-expanded')).toBe('false');

      // 点击「展开更多 (2)」后才挂载剩余低频项
      await wrapper.find('.aigen-attr-group__more').trigger('click');
      expect(wrapper.text()).toContain('基础项7');

      // 搜索关键字可立即穿透组内与组外折叠
      await wrapper.find('.aigen-attr-search-input').setValue('高级1');
      expect(wrapper.text()).toContain('高级1');

      wrapper.unmount();
    } finally {
      delete configs['mock-rich-comp'];
    }
  });

  it('aigenTableColumnsEditor 在所有列已含 key 时直接返回原数组引用，避免冗余分配', () => {
    const columns = [
      { dataIndex: 'name', key: 'name', title: '姓名' },
      { dataIndex: 'age', key: 'age', title: '年龄' },
    ];
    const wrapper = mount(AigenTableColumnsEditor, {
      props: { modelValue: columns },
    });
    expect(toRaw((wrapper.vm as any).columnList)).toBe(columns);
    wrapper.unmount();
  });

  it('buildDirectControlProps 剥离 defaultValue 元属性并保留目标节点的类型/格式属性', () => {
    const controlProps = buildDirectControlProps(
      {
        field: 'props.defaultValue',
        label: '默认值',
        type: 'date',
      },
      {
        props: {
          defaultValue: ['2026-12-01 09:00:00', '2026-12-05 18:00:00'],
          format: 'YYYY-MM-DD HH:mm:ss',
          showTime: true,
          type: 'daterange',
          valueFormat: 'YYYY-MM-DD HH:mm:ss',
        },
        type: 'date',
      },
    );

    expect(controlProps.defaultValue).toBeUndefined();
    expect(controlProps.type).toBe('daterange');
    expect(controlProps.showTime).toBe(true);
    expect(controlProps.format).toBe('YYYY-MM-DD HH:mm:ss');
    expect(controlProps.valueFormat).toBe('YYYY-MM-DD HH:mm:ss');
  });
});
