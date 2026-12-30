import type { ComponentSchema, PageSchema } from '@aigen-designer/types';

import { exec, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { promisify } from 'node:util';

import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import * as VueRuntime from 'vue';

import { createPluginManager } from '@aigen-designer/manager';
import { evaluateCondition } from '@aigen-designer/utils';
import { describe, expect, it, vi } from 'vitest';

import { ANTD_COMPONENT_TYPES } from '../adapters/antd';
import { BUILTIN_COMPONENT_TYPES } from '../adapters/builtin';
import { ELEMENT_PLUS_NATIVE_TYPES } from '../adapters/elementPlus';
import {
  compileConditionGroup,
  emitConditionHelpers,
} from '../compilers/conditionCompiler';
import { compileBoundExpression } from '../compilers/expressionCompiler';
import {
  compileClassAttr,
  compilePageStyleBlock,
} from '../compilers/styleCompiler';
import { normalizeValidatorFunction } from '../compilers/varsAndMethodsCompiler';
import { normalizePageSchemaToIR } from '../core/irNormalizer';
import {
  buildMemberAccess,
  buildOptionalMemberAccess,
  convertDoubleToSingleQuotes,
  escapeExprAttr,
  toJsLiteral,
  toSingleQuotedJsString,
} from '../core/naming';
import { SfcBuildContext } from '../core/sfcBuildContext';
import { generatePageSfc, generateProject } from '../generate';
import { validateVueSfc } from '../validator/sfcValidator';

function makeSfcCtx(schema?: PageSchema, lang: 'js' | 'ts' = 'js') {
  const ir = normalizePageSchemaToIR(schema ?? { schemas: [] });
  return new SfcBuildContext({
    ir,
    lang,
    mode: 'sfc',
    scopedCss: false,
    targetUi: 'element-plus',
  });
}

function mountJsSfc(sfcSource: string, extraStubs: Record<string, any> = {}) {
  const check = validateVueSfc(sfcSource, 'RegressionPage.vue');
  expect(check.errors).toEqual([]);
  const deps = {
    'ant-design-vue': {
      message: {
        error: vi.fn(),
        info: vi.fn(),
        success: vi.fn(),
        warning: vi.fn(),
      },
      Modal: { confirm: vi.fn(({ onOk }: any) => onOk?.()) },
    },
    'element-plus': {
      ElMessage: {
        error: vi.fn(),
        info: vi.fn(),
        success: vi.fn(),
        warning: vi.fn(),
      },
      ElMessageBox: { confirm: vi.fn().mockResolvedValue('confirm') },
    },
    vue: VueRuntime,
  };
  const rewrite = (code: string) =>
    code
      .replaceAll(
        /import\s+\*\s+as\s+(\w+)\s+from\s+['"]([^'"]+)['"];?/g,
        (_m, alias: string, src: string) =>
          `const ${alias} = __deps[${JSON.stringify(src)}];`,
      )
      .replaceAll(
        /import\s+\{([^}]+)\}\s+from\s+['"]([^'"]+)['"];?/g,
        (_m, names: string, src: string) => {
          const mapped = names
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .map((part) => part.replace(/\s+as\s+/, ': '))
            .join(', ');
          return `const { ${mapped} } = __deps[${JSON.stringify(src)}];`;
        },
      )
      .replace(/export\s+default\s+/, 'const __sfc__ = ')
      .replace(/export\s+function\s+render\b/, 'function render');

  // eslint-disable-next-line no-new-func
  const factory = new Function(
    '__deps',
    `${rewrite(check.compiledScript ?? '')}\n${rewrite(check.compiledTemplate ?? '')}\n__sfc__.render = render;\nreturn __sfc__;`,
  );

  const wrapper = mount(factory(deps), {
    global: {
      stubs: {
        'a-button': {
          emits: ['click'],
          template:
            '<button type="button" @click="$emit(\'click\', $event)"><slot /></button>',
        },
        'a-form': { props: ['model'], template: '<form><slot /></form>' },
        'a-form-item': {
          props: ['label', 'name', 'rules'],
          template:
            '<div class="mock-a-form-item" :data-name="name" :data-label="label"><label>{{ label }}</label><slot /></div>',
        },
        'a-input': {
          emits: ['update:value'],
          props: ['disabled', 'placeholder', 'readonly', 'value'],
          template:
            '<input :value="value" :disabled="disabled" :readonly="readonly" :placeholder="placeholder" @input="$emit(\'update:value\', $event.target.value)" />',
        },
        'a-select': {
          emits: ['update:value'],
          props: ['disabled', 'options', 'value'],
          template:
            '<select :value="value" :disabled="disabled"><option v-for="o in (options || [])" :key="o.value" :value="o.value">{{ o.label }}</option></select>',
        },
        'el-button': {
          emits: ['click'],
          template:
            '<button type="button" @click="$emit(\'click\', $event)"><slot /></button>',
        },
        'el-form': { props: ['model'], template: '<form><slot /></form>' },
        'el-form-item': {
          name: 'ElFormItem',
          props: ['label', 'prop', 'rules'],
          template:
            '<div class="mock-el-form-item" :data-prop="prop" :data-label="label" :data-required="String(rules?.[0]?.required)"><label>{{ label }}</label><slot /></div>',
        },
        'el-input': {
          emits: ['update:modelValue'],
          props: ['disabled', 'modelValue', 'placeholder', 'readonly'],
          template:
            '<input :value="modelValue" :disabled="disabled" :readonly="readonly" :placeholder="placeholder" @input="$emit(\'update:modelValue\', $event.target.value)" />',
        },
        'el-option': {
          props: ['disabled', 'label', 'value'],
          template:
            '<option :value="value" :disabled="disabled">{{ label }}</option>',
        },
        'el-select': {
          emits: ['update:modelValue'],
          props: ['disabled', 'modelValue'],
          template:
            '<select :value="modelValue" :disabled="disabled"><slot /></select>',
        },
        ...extraStubs,
      },
    },
  });
  return { deps, wrapper };
}

function makeAllComponentNode(type: string, idx: number): ComponentSchema {
  const id = `c_${type.replaceAll('-', '_')}_${idx}`;
  switch (type) {
    case 'breadcrumb': {
      return {
        id,
        props: { items: [{ href: '#/', title: '首页' }, { title: '详情' }] },
        type,
      };
    }
    case 'cascader':
    case 'color-picker':
    case 'input':
    case 'input-number':
    case 'number':
    case 'rate':
    case 'slider':
    case 'switch':
    case 'textarea':
    case 'time':
    case 'time-picker':
    case 'tree-select':
    case 'upload-file':
    case 'upload-image': {
      return {
        field: `f_${id}`,
        id,
        input: true,
        label: type,
        props:
          type === 'cascader'
            ? { options: [{ label: '北京', value: 'bj' }] }
            : type === 'tree-select'
              ? { treeData: [{ title: '研发部', value: 'rd' }] }
              : type.startsWith('upload')
                ? { action: '/api/upload', maxCount: 3 }
                : {},
        type,
      };
    }
    case 'checkbox':
    case 'radio':
    case 'select': {
      return {
        field: `f_${id}`,
        id,
        input: true,
        label: type,
        props: {
          options: [
            { label: '选项A', value: 'a' },
            { label: '选项B', value: 'b' },
          ],
        },
        type,
      };
    }
    case 'collapse': {
      return {
        id,
        type: 'collapse',
        children: [
          {
            id: `${id}_p1`,
            type: 'collapse-item',
            label: '折叠面板',
            children: [],
          },
        ],
      };
    }
    case 'date':
    case 'date-picker': {
      return {
        field: `f_${id}`,
        id,
        input: true,
        label: '日期',
        props: { type: 'daterange', valueFormat: 'YYYY-MM-DD' },
        type,
      };
    }
    case 'descriptions': {
      return {
        id,
        props: {
          size: 'middle',
          title: '详情',
          items: [
            { label: '名称', value: '测试' },
            { label: '说明', span: 2, value: '描述' },
          ],
        },
        type,
      };
    }
    case 'form': {
      return {
        id,
        props: { layout: 'vertical', name: `form_${idx}` },
        type: 'form',
        children: [
          {
            field: 'nested.field',
            id: `${id}_inp`,
            input: true,
            label: '字段',
            rules: [{ message: '必填', required: true }],
            type: 'input',
          },
        ],
      };
    }
    case 'form-item': {
      return {
        field: 'extra',
        id,
        label: '扩展',
        type: 'form-item',
        children: [{ id: `${id}_s`, props: { text: '文本' }, type: 'span' }],
      };
    }
    case 'modal': {
      return {
        id,
        label: '弹窗',
        props: { cancelText: '取消', okText: '确定' },
        type: 'modal',
        children: [{ id: `${id}_p`, props: { text: '正文' }, type: 'p' }],
      };
    }
    case 'progress': {
      return {
        id,
        props: { percent: 60, status: 'active' },
        type,
      };
    }
    case 'row': {
      return {
        id,
        props: { gutter: 12 },
        type: 'row',
        children: [{ id: `${id}_col`, props: { span: 12 }, type: 'col' }],
      };
    }
    case 'slot': {
      return { id, slotName: 'extra', type: 'slot' };
    }
    case 'steps': {
      return {
        id,
        props: {
          current: 1,
          items: [{ title: '步骤1' }, { description: '说明', title: '步骤2' }],
        },
        type,
      };
    }
    case 'table':
    case 'tree-table': {
      return {
        id,
        props: {
          bordered: true,
          columns: [
            { dataIndex: 'name', key: 'name', title: '名称' },
            {
              customSlot: true,
              key: 'action',
              slotName: 'cell_action',
              title: '操作',
            },
          ],
          dataSource: [
            { id: '1', name: '节点A', children: [{ id: '1-1', name: '子项' }] },
          ],
          rowKey: 'id',
          rowSelectionEnabled: true,
        },
        slots: {
          cell_action: [
            {
              id: `${id}_btn`,
              props: {
                text: { type: 'JSExpression', value: 'row.name' },
                type: 'primary',
              },
              type: 'button',
            },
          ],
        },
        type,
      };
    }
    case 'tabs': {
      return {
        id,
        type: 'tabs',
        children: [
          {
            id: `${id}_t1`,
            label: '概览',
            props: { name: 'overview' },
            type: 'tab-pane',
            children: [],
          },
          {
            id: `${id}_t2`,
            label: '详情',
            props: { name: 'detail' },
            type: 'tab-pane',
            children: [],
          },
        ],
      };
    }
    case 'tree': {
      return {
        id,
        props: { treeData: [{ key: '1', title: '根' }] },
        type,
      };
    }
    default: {
      return { id, label: type, props: {}, type };
    }
  }
}

describe('Codegen regression fixes & real exported project build gate', () => {
  it('rewrites $formData / $vars / $forms accurately in JSExpression including template literals', () => {
    const ctx = makeSfcCtx();
    expect(
      compileBoundExpression(
        {
          type: 'JSExpression',
          value: '$formData.price * $vars.rate + $forms.sub.tax',
        },
        ctx,
        { formDataVar: 'orderFormData' },
      ),
    ).toBe('orderFormData.price * vars.rate + forms.sub.tax');

    expect(
      compileBoundExpression(
        {
          type: 'JSExpression',
          // eslint-disable-next-line no-template-curly-in-string
          value: '`${$formData.name}:${$vars.role}`',
        },
        ctx,
        { formDataVar: 'userFormData' },
      ),
    ).toBe(
      // eslint-disable-next-line no-template-curly-in-string
      '`${userFormData.name}:${vars.role}`',
    );

    expect(
      compileBoundExpression(
        {
          type: 'JSExpression',
          // eslint-disable-next-line no-template-curly-in-string
          value: '`${({ a: $formData.x }).a}`',
        },
        ctx,
        { formDataVar: 'orderFormData' },
      ),
    ).toBe(
      // eslint-disable-next-line no-template-curly-in-string
      '`${({ a: orderFormData.x }).a}`',
    );

    expect(
      compileBoundExpression(
        {
          type: 'JSExpression',
          // eslint-disable-next-line no-template-curly-in-string
          value: '`${`prefix:${({ k: $formData.y, v: $vars.z }).k}`}`',
        },
        ctx,
        { formDataVar: 'orderFormData' },
      ),
    ).toBe(
      // eslint-disable-next-line no-template-curly-in-string
      '`${`prefix:${({ k: orderFormData.y, v: vars.z }).k}`}`',
    );
  });

  it('converts arrow-function methods in bindMethods so `this.find(...)` binds properly at runtime (BUG-01)', async () => {
    const schema: PageSchema = {
      methods: {
        arrowBlock: {
          type: 'JSFunction',
          value:
            'async () => { this.find("inp_arrow")?.setValue("arrow-bound"); }',
        },
        arrowSingleParam: {
          type: 'JSFunction',
          value:
            'val => this.find("inp_arrow")?.setAttr("placeholder", "ph-" + val)',
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              field: 'note',
              id: 'inp_arrow',
              input: true,
              label: '备注',
              props: { defaultValue: 'init' },
              type: 'input',
            },
            {
              id: 'btn_arrow_1',
              label: '写入',
              on: {
                click: [{ id: 'a1', methodName: 'arrowBlock', type: 'custom' }],
              },
              type: 'button',
            },
            {
              id: 'btn_arrow_2',
              label: '改占位符',
              on: {
                click: [
                  {
                    args: '["ok"]',
                    id: 'a2',
                    methodName: 'arrowSingleParam',
                    type: 'custom',
                  },
                ],
              },
              type: 'button',
            },
          ],
        },
      ],
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    expect(res.sfcContent).toContain('arrowBlock: async function()');
    expect(res.sfcContent).toContain('arrowSingleParam: function(val)');

    const { wrapper } = mountJsSfc(res.sfcContent);
    const buttons = wrapper.findAll('button');
    await buttons[0].trigger('click');
    await Promise.resolve();
    await nextTick();
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe(
      'arrow-bound',
    );

    await buttons[1].trigger('click');
    await Promise.resolve();
    await nextTick();
    expect(wrapper.find('input').attributes('placeholder')).toBe('ph-ok');
    wrapper.unmount();
  });

  it('renders table custom cell slots when slotName + node.slots[slotName] exist without customSlot=true (BUG-02)', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'tbl_slot_only',
              props: {
                columns: [
                  { dataIndex: 'name', key: 'name', title: '名称' },
                  {
                    key: 'actions',
                    slotName: 'cell_actions',
                    title: '操作',
                  },
                ],
                dataSource: [{ id: '1', name: '采购单A' }],
                rowKey: 'id',
              },
              slots: {
                cell_actions: [
                  {
                    id: 'btn_slot_edit',
                    props: { text: '编辑行', type: 'primary' },
                    type: 'button',
                  },
                ],
              },
              type: 'table',
            },
          ],
        },
      ],
    };

    const antdRes = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'antd',
    });
    expect(antdRes.sfcContent).toContain('#bodyCell=');
    expect(antdRes.sfcContent).toContain("column.key === 'actions'");
    expect(antdRes.sfcContent).toContain('<a-button');
    expect(antdRes.sfcContent).toContain('编辑行');
    expect(
      validateVueSfc(antdRes.sfcContent, 'AntdSlotTable.vue').errors,
    ).toEqual([]);

    const epRes = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'element-plus',
    });
    expect(epRes.sfcContent).toContain('#default=');
    expect(epRes.sfcContent).toContain('<el-button');
    expect(epRes.sfcContent).toContain('编辑行');
    expect(validateVueSfc(epRes.sfcContent, 'EpSlotTable.vue').errors).toEqual(
      [],
    );
  });

  it('resolves reactiveRules computedValue targetField from node id to node.field (BUG-03)', async () => {
    const schema: PageSchema = {
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'qty', operator: '>', value: 0 }],
          },
          effects: {
            computedValue: {
              type: 'JSExpression',
              value: 'String(Number($formData.qty || 0) * 10)',
            },
          },
          id: 'r_calc_by_id',
          targetField: 'node_total_id',
        },
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              field: 'qty',
              id: 'node_qty_id',
              input: true,
              label: '数量',
              props: { defaultValue: '2' },
              type: 'input',
            },
            {
              field: 'totalAmount',
              id: 'node_total_id',
              input: true,
              label: '总金额',
              props: { defaultValue: '' },
              type: 'input',
            },
          ],
        },
      ],
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    expect(res.sfcContent).toContain('formData.totalAmount = nextVal');
    expect(res.sfcContent).not.toContain('formData.node_total_id');

    const { wrapper } = mountJsSfc(res.sfcContent);
    await nextTick();
    expect(
      (
        wrapper.find('[data-prop="totalAmount"] input')
          .element as HTMLInputElement
      ).value,
    ).toBe('20');

    await wrapper.find('[data-prop="qty"] input').setValue('5');
    await nextTick();
    expect(
      (
        wrapper.find('[data-prop="totalAmount"] input')
          .element as HTMLInputElement
      ).value,
    ).toBe('50');
    wrapper.unmount();
  });

  it('uses single-quoted bracket access for Chinese/special field names in templates & scripts (BUG-04)', async () => {
    expect(buildMemberAccess('formData', '订单_金额')).toBe(
      "formData['订单_金额']",
    );
    expect(buildOptionalMemberAccess('formData', '订单_金额')).toBe(
      "formData?.['订单_金额']",
    );

    const schema: PageSchema = {
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: '订单_金额', operator: '>', value: 100 }],
          },
          effects: { disabled: true },
          id: 'r_cn_field',
          targetField: 'remark',
        },
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              field: '订单_金额',
              id: 'inp_cn_amount',
              input: true,
              label: '订单金额',
              props: { defaultValue: 0 },
              type: 'input-number',
            },
            {
              field: 'remark',
              id: 'inp_remark',
              input: true,
              label: '备注',
              type: 'input',
            },
          ],
        },
      ],
    };

    for (const targetUi of ['element-plus', 'antd'] as const) {
      const res = await generatePageSfc(schema, {
        format: false,
        lang: 'ts',
        targetUi,
      });
      expect(res.sfcContent).toContain("formData['订单_金额']");
      expect(res.sfcContent).not.toContain('formData["订单_金额"]');
      expect(
        validateVueSfc(res.sfcContent, `CnField_${targetUi}.vue`).errors,
      ).toEqual([]);
    }
  });

  it('hoists double-quoted JSExpression items on breadcrumb & steps to computed in both Antd and EP (BUG-05)', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'bc_expr',
              props: {
                items: {
                  type: 'JSExpression',
                  value:
                    '[{ title: "首页", href: "#/" }, { title: $vars.pageTitle || "采购单" }]',
                },
              },
              type: 'breadcrumb',
            },
            {
              id: 'steps_expr',
              props: {
                current: 1,
                items: {
                  type: 'JSExpression',
                  value:
                    '[{ title: "起草", description: "填写" }, { title: "审批", description: $vars.stepDesc || "审核中" }]',
                },
              },
              type: 'steps',
            },
          ],
        },
      ],
      vars: { pageTitle: '采购详情', stepDesc: '财务复核' },
    };

    for (const targetUi of ['element-plus', 'antd'] as const) {
      const res = await generatePageSfc(schema, {
        format: false,
        lang: 'ts',
        targetUi,
      });
      expect(res.sfcContent).toContain('computed<Array<Record<string, any>>>(');
      expect(res.sfcContent).not.toContain('&quot;');
      expect(
        validateVueSfc(res.sfcContent, `ItemsExpr_${targetUi}.vue`).errors,
      ).toEqual([]);
    }
  });

  it('supports descriptions item.content fallback (BUG-06) and <a> node.label fallback (BUG-07)', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'desc_content',
              props: {
                title: '基础信息',
                items: [
                  { content: '星辰科技', label: '供应商' },
                  { label: '编号', value: 'PO-2026' },
                ],
              },
              type: 'descriptions',
            },
            {
              id: 'link_node_label',
              label: '查看采购详情',
              props: { href: 'https://example.com/po' },
              type: 'a',
            },
            {
              id: 'link_props_label',
              props: { href: 'https://example.com/help', label: '帮助文档' },
              type: 'a',
            },
          ],
        },
      ],
    };

    for (const targetUi of ['element-plus', 'antd'] as const) {
      const res = await generatePageSfc(schema, {
        format: false,
        lang: 'ts',
        targetUi,
      });
      expect(res.sfcContent).toContain('{{ item.value ?? item.content }}');
      expect(res.sfcContent).toContain('星辰科技');
      expect(res.sfcContent).toContain('>查看采购详情</a>');
      expect(res.sfcContent).toContain('>帮助文档</a>');
      expect(res.sfcContent).not.toContain('label="帮助文档"');
      expect(
        validateVueSfc(res.sfcContent, `DescAndLink_${targetUi}.vue`).errors,
      ).toEqual([]);
    }
  });

  it('emits ACTION_RETRY_UNSUPPORTED warning when action.onError is "retry" (BUG-09)', async () => {
    const schema: PageSchema = {
      methods: {
        doSubmit: {
          type: 'JSFunction',
          value: 'function doSubmit() {}',
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'btn_retry_fast',
              label: '重试快路径',
              on: {
                click: [
                  {
                    id: 'act_retry_1',
                    methodName: 'doSubmit',
                    onError: 'retry',
                    type: 'custom',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_retry_pipe',
              label: '重试流水线',
              on: {
                click: [
                  {
                    id: 'act_retry_2',
                    methodName: 'GET',
                    onError: 'retry',
                    target: '/api/ping',
                    type: 'api',
                  },
                ],
              },
              type: 'button',
            },
          ],
        },
      ],
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'element-plus',
    });
    const retryDiags = res.diagnostics.filter(
      (d) => d.code === 'ACTION_RETRY_UNSUPPORTED',
    );
    expect(retryDiags).toHaveLength(2);
    expect(retryDiags.every((d) => d.level === 'warning')).toBe(true);
    expect(retryDiags.map((d) => d.nodeId).sort()).toEqual([
      'btn_retry_fast',
      'btn_retry_pipe',
    ]);
  });

  it('reactively flips derived.required (.value) between false and true in generated rules', async () => {
    const schema: PageSchema = {
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'status', operator: '==', value: 'reject' }],
          },
          effects: { required: true },
          id: 'r_req',
          targetField: 'reason',
        },
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'f1',
              props: { name: 'default' },
              type: 'form',
              children: [
                {
                  field: 'status',
                  id: 's1',
                  input: true,
                  label: '状态',
                  props: { defaultValue: 'ok' },
                  type: 'input',
                },
                {
                  field: 'reason',
                  id: 's2',
                  input: true,
                  label: '原因',
                  type: 'input',
                },
              ],
            },
          ],
        },
      ],
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    const { wrapper } = mountJsSfc(res.sfcContent);
    await nextTick();
    expect(
      wrapper.find('[data-prop="reason"]').attributes('data-required'),
    ).toBe('false');

    await wrapper.find('[data-prop="status"] input').setValue('reject');
    await nextTick();
    expect(
      wrapper.find('[data-prop="reason"]').attributes('data-required'),
    ).toBe('true');

    await wrapper.find('[data-prop="status"] input').setValue('ok');
    await nextTick();
    expect(
      wrapper.find('[data-prop="reason"]').attributes('data-required'),
    ).toBe('false');

    wrapper.unmount();
  });

  it('does not corrupt field names containing "val" (e.g. approvalStatus / value) on clear/reset facade', async () => {
    const schema: PageSchema = {
      methods: {
        doClear: {
          type: 'JSFunction',
          value: 'function doClear() { this.find("inp_val")?.clear(); }',
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              field: 'approvalStatus',
              id: 'inp_val',
              input: true,
              label: '审批',
              props: { defaultValue: 'pending' },
              type: 'input',
            },
            {
              id: 'btn',
              label: '清空',
              on: {
                click: [{ id: 'c1', methodName: 'doClear', type: 'custom' }],
              },
              type: 'button',
            },
          ],
        },
      ],
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    expect(res.sfcContent).not.toContain('approundefinedStatus');
    const { wrapper } = mountJsSfc(res.sfcContent);
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe(
      'pending',
    );
    await wrapper.find('button').trigger('click');
    await nextTick();
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe('');
    wrapper.unmount();
  });

  it('produces valid Vue templates without duplicate attributes or broken :class quotes', async () => {
    const ctx = makeSfcCtx();
    const clsAttr = compileClassAttr(
      { type: 'JSExpression', value: 'vars.cls' },
      ctx,
      { extraClasses: ['aigen-page'] },
    );
    expect(
      validateVueSfc(
        `<script setup>\nconst vars = { cls: 'active' };\n</script>\n<template>\n<div ${clsAttr}></div>\n</template>`,
      ).errors,
    ).toEqual([]);

    const dupSchema: PageSchema = {
      methods: {
        onUp: { type: 'JSFunction', value: 'function onUp() {}' },
      },
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'lock', operator: '==', value: true }],
          },
          effects: { disabled: true, readonly: true },
          id: 'r1',
          targetField: 'name',
        },
      ],
      schemas: [
        {
          id: 'root',
          props: { className: 'my-page' },
          type: 'page',
          children: [
            {
              field: 'name',
              id: 'n_inp',
              input: true,
              label: '名',
              props: {
                disabled: { type: 'JSExpression', value: 'false' },
                readonly: { type: 'JSExpression', value: 'false' },
              },
              type: 'input',
            },
            {
              id: 'n_a',
              props: {
                href: 'https://example.com',
                style: { color: 'red' },
                underline: true,
              },
              type: 'a',
            },
            {
              id: 'n_icon',
              props: { className: 'extra-ic', name: 'ic' },
              type: 'icon',
            },
            {
              id: 'n_pag',
              props: { layout: 'prev, pager, next', total: 50 },
              type: 'pagination',
            },
            {
              id: 'n_tree',
              props: {
                props: { label: 'name', children: 'sub' },
                treeData: [],
              },
              type: 'tree',
            },
            {
              field: 'bio',
              id: 'n_ta',
              input: true,
              label: '简介',
              props: { type: 'textarea' },
              type: 'textarea',
            },
            {
              field: 'img',
              id: 'n_up',
              input: true,
              label: '图',
              on: {
                change: [{ id: 'u1', methodName: 'onUp', type: 'custom' }],
              },
              props: { listType: 'picture-card' },
              type: 'upload-image',
            },
          ],
        },
      ],
    };

    for (const targetUi of ['element-plus', 'antd'] as const) {
      const res = await generatePageSfc(dupSchema, {
        format: false,
        lang: 'ts',
        targetUi,
      });
      expect(
        validateVueSfc(res.sfcContent, `Dup_${targetUi}.vue`).errors,
      ).toEqual([]);
    }
  });

  it('handles ISO date string conditions, leading-comment/nested-param/reserved-name methods, indirect setAttr, and custom bindModel + named form scope', async () => {
    // 1. ISO 日期字符串条件与运行时 evaluateCondition 等价
    const dateCond = {
      logic: 'AND' as const,
      items: [
        { field: 'endDate', operator: '>' as const, value: '2026-05-01' },
      ],
    };
    const runtimeCtx = { formData: { endDate: '2026-05-10' }, vars: {} };
    const sfcCtx = makeSfcCtx();
    const expr = compileConditionGroup(dateCond, sfcCtx);
    const helpers = emitConditionHelpers(sfcCtx);
    // eslint-disable-next-line no-new-func
    const actual = new Function(
      'formData',
      'vars',
      'forms',
      `${helpers}\nreturn Boolean(${expr});`,
    )(runtimeCtx.formData, runtimeCtx.vars, {});
    expect(actual).toBe(evaluateCondition(dateCond, runtimeCtx));
    expect(actual).toBe(true);

    // 2. 复杂方法写法（头部注释 / 默认参数嵌套括号 / 保留字方法名 find）+ 间接 setAttr
    const methodSchema: PageSchema = {
      methods: {
        find: {
          type: 'JSFunction',
          value:
            '// 头部注释\nfunction find() { this.vars.hit = "reserved-ok"; }',
        },
        indirectAttr: {
          type: 'JSFunction',
          value: `/* block comment */
            async indirectAttr(_evt, fallback = (1 + 2)) {
              const target = this.find('inp_1');
              target?.setAttr('placeholder', 'dynamic-' + fallback);
              await this.find();
            }`,
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              field: 'title',
              id: 'inp_1',
              input: true,
              label: '标题',
              type: 'input',
            },
            {
              id: 'btn_1',
              label: '触发',
              on: {
                click: [
                  { id: 'a1', methodName: 'indirectAttr', type: 'custom' },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_2',
              label: '同名方法',
              on: {
                click: [{ id: 'a2', methodName: 'find', type: 'custom' }],
              },
              type: 'button',
            },
            {
              id: 'txt_hit',
              props: { text: { type: 'JSExpression', value: 'vars.hit' } },
              type: 'span',
            },
          ],
        },
      ],
      vars: { hit: '' },
    };

    const mRes = await generatePageSfc(methodSchema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    const { wrapper } = mountJsSfc(mRes.sfcContent);
    const buttons = wrapper.findAll('button');
    await buttons[0].trigger('click');
    await Promise.resolve();
    await nextTick();
    expect(wrapper.find('input').attributes('placeholder')).toBe('dynamic-3');
    await buttons[1].trigger('click');
    await Promise.resolve();
    await nextTick();
    expect(wrapper.text()).toContain('reserved-ok');
    wrapper.unmount();

    // 3. ComponentConfigModel.bindModel 与自定义适配器 renderNode 保留具名表单作用域
    const pm = createPluginManager();
    pm.component.register({
      bindModel: 'checked',
      codegen: { tag: 'CustomToggle' },
      component: 'div',
      config: {},
      defaultSchema: { type: 'custom-toggle' },
    });
    pm.component.register({
      codegen: {
        render: (input, api) =>
          `<div class="custom-wrap">${(input.node.children ?? []).map((c) => api.renderNode(c)).join('')}</div>`,
      },
      component: 'div',
      config: {},
      defaultSchema: { type: 'custom-wrap' },
    });

    const customSchema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'sub_form',
              props: { name: 'subForm' },
              type: 'form',
              children: [
                {
                  id: 'wrap_1',
                  type: 'custom-wrap',
                  children: [
                    {
                      field: 'enabled',
                      id: 'tog_1',
                      input: true,
                      label: '启用',
                      type: 'custom-toggle',
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const customRes = await generatePageSfc(customSchema, {
      format: false,
      lang: 'ts',
      pluginManager: pm,
      targetUi: 'element-plus',
    });
    expect(customRes.sfcContent).toContain(
      'v-model:checked="subFormFormData.enabled"',
    );
    expect(validateVueSfc(customRes.sfcContent).errors).toEqual([]);
  });

  it('preserves async-validator (rule, value, callback) signature, binds ctx for inline JSFunction validators, and drops invalid validators (DEEP-01)', async () => {
    const schema: PageSchema = {
      methods: {
        checkAmount: {
          type: 'JSFunction',
          value: `function checkAmount(rule, value, callback) {
            const min = this.vars.minAmount;
            if (Number(value) < min) {
              callback(new Error(rule.field + ':min=' + min));
              return;
            }
            callback();
          }`,
        },
        checkCodeAsync: {
          type: 'JSFunction',
          value: `async (rule, value) => {
            if (value !== this.vars.expectedCode) {
              throw new Error('bad:' + rule.field + ':' + value);
            }
          }`,
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'main_form',
              props: { name: 'default' },
              type: 'form',
              children: [
                {
                  field: 'amount',
                  id: 'f_amount',
                  input: true,
                  label: '金额',
                  props: { defaultValue: 5 },
                  rules: [
                    { message: '必填', required: true },
                    { message: '金额校验', validator: 'checkAmount' },
                    { message: '缺失方法', validator: 'nonExistentFn' },
                    {
                      message: '语法错误',
                      validator: {
                        type: 'JSFunction',
                        value: 'function broken( {',
                      } as any,
                    },
                  ],
                  type: 'input',
                },
                {
                  field: 'code',
                  id: 'f_code',
                  input: true,
                  label: '编码',
                  rules: [{ message: '异步校验', validator: 'checkCodeAsync' }],
                  type: 'input',
                },
                {
                  field: 'confirmPwd',
                  id: 'f_confirm',
                  input: true,
                  label: '确认密码',
                  rules: [
                    {
                      message: '不一致',
                      validator: {
                        type: 'JSFunction',
                        value: `(rule, value, callback) => {
                          if (value !== this.formData.password) {
                            callback(new Error('mismatch:' + this.vars.tag));
                          } else {
                            callback();
                          }
                        }`,
                      } as any,
                    },
                    {
                      message: '简写校验',
                      validator: {
                        type: 'JSFunction',
                        value: `checkShorthand(rule, value, callback) {
                          if (String(value || '').length < 3) {
                            callback(new Error('short:' + rule.field));
                          } else {
                            callback();
                          }
                        }`,
                      } as any,
                    },
                  ],
                  type: 'input',
                },
                {
                  field: 'password',
                  id: 'f_pwd',
                  input: true,
                  label: '密码',
                  props: { defaultValue: 'abc123' },
                  type: 'input',
                },
              ],
            },
            {
              id: 'sub_form',
              props: { name: 'orderForm' },
              type: 'form',
              children: [
                {
                  field: 'floor',
                  id: 'f_floor',
                  input: true,
                  label: '下限',
                  props: { defaultValue: 50 },
                  type: 'input',
                },
                {
                  field: 'bid',
                  id: 'f_bid',
                  input: true,
                  label: '出价',
                  rules: [
                    {
                      message: '出价过低',
                      validator: {
                        type: 'JSFunction',
                        value: `(rule, value, callback) => {
                          if (Number(value) < Number(this.formData.floor) || Number(value) < Number(formData.floor)) {
                            callback(new Error('below-floor:' + formData.floor));
                          } else {
                            callback();
                          }
                        }`,
                      } as any,
                    },
                  ],
                  type: 'input',
                },
              ],
            },
          ],
        },
      ],
      vars: { expectedCode: 'OK-99', minAmount: 10, tag: 'v1' },
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });

    const diagCodes = res.diagnostics.map((d) => d.code);
    expect(diagCodes).toContain('INVALID_VALIDATOR_METHOD');
    expect(diagCodes).toContain('INVALID_VALIDATOR_FUNCTION');

    const { wrapper } = mountJsSfc(res.sfcContent);
    const items = wrapper.findAllComponents({ name: 'ElFormItem' });
    type RuleItem = {
      required?: boolean;
      validator?: (r: any, v: any, cb: (err?: any) => void) => any;
    };
    const getRules = (propName: string): RuleItem[] => {
      const hit = items.find((c) => c.props('prop') === propName);
      expect(hit).toBeDefined();
      return (hit?.props('rules') ?? []) as RuleItem[];
    };
    const requireValidator = (ruleItem?: RuleItem) => {
      expect(typeof ruleItem?.validator).toBe('function');
      return ruleItem?.validator as (
        r: any,
        v: any,
        cb: (err?: any) => void,
      ) => any;
    };

    // amount: invalid method & broken JSFunction rules were dropped, leaving [required, checkAmount]
    const amountRules = getRules('amount');
    expect(amountRules).toHaveLength(2);
    const runCb = (
      fn: (r: any, v: any, cb: (err?: any) => void) => any,
      rule: any,
      val: any,
    ) =>
      new Promise<any>((resolve) => {
        fn(rule, val, (err?: any) => resolve(err));
      });
    const amountValidator = requireValidator(amountRules[1]);
    const errLow = await runCb(amountValidator, { field: 'amount' }, 5);
    expect(errLow).toBeInstanceOf(Error);
    expect(errLow.message).toBe('amount:min=10');
    expect(
      await runCb(amountValidator, { field: 'amount' }, 20),
    ).toBeUndefined();

    // code: async Promise validator receives (rule, value) in exact order
    const codeValidator = requireValidator(getRules('code')[0]);
    await expect(
      codeValidator({ field: 'code' }, 'WRONG', () => {}),
    ).rejects.toThrow('bad:code:WRONG');
    await expect(
      codeValidator({ field: 'code' }, 'OK-99', () => {}),
    ).resolves.toBeUndefined();

    // confirmPwd: inline arrow JSFunction (this.formData & this.vars) + ES6 shorthand
    const confirmRules = getRules('confirmPwd');
    expect(confirmRules).toHaveLength(2);
    const confirmArrowValidator = requireValidator(confirmRules[0]);
    const confirmShorthandValidator = requireValidator(confirmRules[1]);
    const mismatchErr = await runCb(
      confirmArrowValidator,
      { field: 'confirmPwd' },
      'other',
    );
    expect(mismatchErr.message).toBe('mismatch:v1');
    expect(
      await runCb(confirmArrowValidator, { field: 'confirmPwd' }, 'abc123'),
    ).toBeUndefined();
    const shortErr = await runCb(
      confirmShorthandValidator,
      { field: 'confirmPwd' },
      'ab',
    );
    expect(shortErr.message).toBe('short:confirmPwd');

    // orderForm.bid: named form inline validator reads both this.formData.floor and lexical formData.floor
    const bidValidator = requireValidator(getRules('bid')[0]);
    const bidErr = await runCb(bidValidator, { field: 'bid' }, 30);
    expect(bidErr.message).toBe('below-floor:50');
    expect(await runCb(bidValidator, { field: 'bid' }, 60)).toBeUndefined();

    wrapper.unmount();
  });

  it('merges multiple reactiveRules targeting the same node via mixed field and id into one computed (DEEP-02)', async () => {
    const schema: PageSchema = {
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'mode', operator: '==', value: 'lock' }],
          },
          effects: { disabled: true },
          id: 'r_by_field',
          targetField: 'remark',
        },
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'override', operator: '==', value: 'yes' }],
          },
          effects: { disabled: false },
          id: 'r_by_id',
          targetField: 'inp_remark',
        },
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'main_form',
              props: { name: 'default' },
              type: 'form',
              children: [
                {
                  field: 'mode',
                  id: 'inp_mode',
                  input: true,
                  label: '模式',
                  props: { defaultValue: 'open' },
                  type: 'input',
                },
                {
                  field: 'override',
                  id: 'inp_override',
                  input: true,
                  label: '覆盖',
                  props: { defaultValue: 'no' },
                  type: 'input',
                },
                {
                  field: 'remark',
                  id: 'inp_remark',
                  input: true,
                  label: '备注',
                  type: 'input',
                },
              ],
            },
          ],
        },
      ],
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    // 两条规则归并为同一个 computed，不生成第二个孤立 computed
    expect(res.sfcContent.match(/computed\(/g)?.length).toBe(1);

    const { wrapper } = mountJsSfc(res.sfcContent);
    const modeInput = wrapper.find('[data-prop="mode"] input');
    const overrideInput = wrapper.find('[data-prop="override"] input');
    const remarkInput = () =>
      wrapper.find('[data-prop="remark"] input').element as HTMLInputElement;

    await nextTick();
    // mode='open', override='no' -> r_by_id 未命中反演 disabled=true
    expect(remarkInput().disabled).toBe(true);

    // mode='open', override='yes' -> r_by_id 命中 disabled=false（若规则被静默丢弃此处将误保持 disabled=true）
    await overrideInput.setValue('yes');
    await nextTick();
    expect(remarkInput().disabled).toBe(false);

    // mode='lock', override='yes' -> 两条规则均命中，声明在后的 r_by_id 覆盖为 disabled=false
    await modeInput.setValue('lock');
    await nextTick();
    expect(remarkInput().disabled).toBe(false);

    // mode='lock', override='no' -> r_by_field 命中 disabled=true
    await overrideInput.setValue('no');
    await nextTick();
    expect(remarkInput().disabled).toBe(true);

    wrapper.unmount();
  });

  it('falls back to static props (options/disabled/readonly/hidden) when reactiveRules without elseEffects return undefined (DEEP-03)', async () => {
    const schema: PageSchema = {
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'tier', operator: '==', value: 'vip' }],
          },
          effects: {
            options: [{ label: 'VIP专享', value: 'vip_opt' }],
          },
          id: 'r_opts',
          targetField: 'channel',
        },
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'tier', operator: '==', value: 'vip' }],
          },
          effects: { disabled: true },
          id: 'r_dis',
          targetField: 'lockedInput',
        },
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'tier', operator: '==', value: 'vip' }],
          },
          effects: { readonly: true },
          id: 'r_ro',
          targetField: 'roInput',
        },
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'tier', operator: '==', value: 'vip' }],
          },
          effects: { hidden: true },
          id: 'r_hid',
          targetField: 'secretInput',
        },
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'main_form',
              props: { name: 'default' },
              type: 'form',
              children: [
                {
                  field: 'tier',
                  id: 'f_tier',
                  input: true,
                  label: '等级',
                  props: { defaultValue: 'normal' },
                  type: 'input',
                },
                {
                  field: 'channel',
                  id: 'f_channel',
                  input: true,
                  label: '渠道',
                  props: {
                    options: [
                      { label: '默认官网', value: 'web' },
                      { label: '默认门店', value: 'store' },
                    ],
                  },
                  type: 'select',
                },
                {
                  field: 'lockedInput',
                  id: 'f_locked',
                  input: true,
                  label: '静态禁用',
                  props: { disabled: true },
                  type: 'input',
                },
                {
                  field: 'roInput',
                  id: 'f_ro',
                  input: true,
                  label: '静态只读',
                  props: { readonly: true },
                  type: 'input',
                },
                {
                  field: 'secretInput',
                  id: 'f_secret',
                  input: true,
                  label: '静态隐藏',
                  props: { hidden: true },
                  type: 'input',
                },
              ],
            },
          ],
        },
      ],
    };

    for (const targetUi of ['element-plus', 'antd'] as const) {
      const res = await generatePageSfc(schema, {
        format: false,
        lang: 'js',
        targetUi,
      });
      const { wrapper } = mountJsSfc(res.sfcContent);
      await nextTick();

      const propAttr = targetUi === 'antd' ? 'data-name' : 'data-prop';
      const getOptionLabels = () =>
        wrapper
          .find(`[${propAttr}="channel"] select`)
          .findAll('option')
          .map((o) => o.text());

      // 条件未命中（derived 返回 undefined）时回退静态 props
      expect(getOptionLabels()).toEqual(['默认官网', '默认门店']);
      expect(
        (
          wrapper.find(`[${propAttr}="lockedInput"] input`)
            .element as HTMLInputElement
        ).disabled,
      ).toBe(true);
      expect(
        (
          wrapper.find(`[${propAttr}="roInput"] input`)
            .element as HTMLInputElement
        ).readOnly,
      ).toBe(true);
      expect(wrapper.find(`[${propAttr}="secretInput"]`).exists()).toBe(false);

      // 切换 tier='vip' -> 命中动态 options
      await wrapper.find(`[${propAttr}="tier"] input`).setValue('vip');
      await nextTick();
      expect(getOptionLabels()).toEqual(['VIP专享']);

      // 切回 tier='normal' -> 自动回退静态 options
      await wrapper.find(`[${propAttr}="tier"] input`).setValue('normal');
      await nextTick();
      expect(getOptionLabels()).toEqual(['默认官网', '默认门店']);

      wrapper.unmount();
    }
  });

  it('syncs FormItem label/hidden via setAttr and bridges table/tree-table getSelectedRows & clearSelection (DEEP-04)', async () => {
    const schema: PageSchema = {
      methods: {
        hideField: {
          type: 'JSFunction',
          value: `function hideField() { this.find('inp_title')?.setAttr('hidden', true); }`,
        },
        readAndClearTables: {
          type: 'JSFunction',
          value: `function readAndClearTables() {
            const rows = this.find('tbl_main')?.getSelectedRows?.() || [];
            const treeRows = this.find('tbl_tree')?.getSelectedRows?.() || [];
            this.vars.selectedSummary = rows.map(r => r.name).join(',') + '|' + treeRows.map(r => r.name).join(',');
            this.find('tbl_main')?.clearSelection?.();
            this.find('tbl_tree')?.clearSelection?.();
            const afterRows = this.find('tbl_main')?.getSelectedRows?.() || [];
            const afterTreeRows = this.find('tbl_tree')?.getSelectedRows?.() || [];
            this.vars.afterClearCount = afterRows.length + afterTreeRows.length;
          }`,
        },
        renameLabel: {
          type: 'JSFunction',
          value: `function renameLabel() { this.find('inp_title')?.setAttr('label', '更新后的标题'); }`,
        },
        showField: {
          type: 'JSFunction',
          value: `function showField() { this.find('inp_title')?.setAttr('hidden', false); }`,
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'main_form',
              props: { name: 'default' },
              type: 'form',
              children: [
                {
                  field: 'title',
                  id: 'inp_title',
                  input: true,
                  label: '原始标题',
                  type: 'input',
                },
              ],
            },
            {
              id: 'tbl_main',
              props: {
                columns: [{ dataIndex: 'name', key: 'name', title: '名称' }],
                dataSource: [
                  { id: '1', name: '甲' },
                  { id: '2', name: '乙' },
                ],
                rowKey: 'id',
                rowSelectionEnabled: true,
              },
              type: 'table',
            },
            {
              id: 'tbl_tree',
              props: {
                columns: [{ dataIndex: 'name', key: 'name', title: '节点' }],
                dataSource: [{ id: 't1', name: '树根', children: [] }],
                rowKey: 'id',
                rowSelectionEnabled: true,
              },
              type: 'tree-table',
            },
            {
              id: 'btn_rename',
              label: '改标签',
              on: {
                click: [
                  { id: 'a1', methodName: 'renameLabel', type: 'custom' },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_hide',
              label: '隐藏项',
              on: {
                click: [{ id: 'a2', methodName: 'hideField', type: 'custom' }],
              },
              type: 'button',
            },
            {
              id: 'btn_show',
              label: '显示项',
              on: {
                click: [{ id: 'a3', methodName: 'showField', type: 'custom' }],
              },
              type: 'button',
            },
            {
              id: 'btn_tbl',
              label: '读取并清空选中',
              on: {
                click: [
                  {
                    id: 'a4',
                    methodName: 'readAndClearTables',
                    type: 'custom',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'out_summary',
              props: {
                text: {
                  type: 'JSExpression',
                  value:
                    // eslint-disable-next-line no-template-curly-in-string
                    '`sel=${vars.selectedSummary};after=${vars.afterClearCount}`',
                },
              },
              type: 'span',
            },
          ],
        },
      ],
      vars: { afterClearCount: -1, selectedSummary: '' },
    };

    // 1. Element Plus 运行态验证
    const epRes = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    const epClearCalls: number[] = [];
    const { wrapper: epWrapper } = mountJsSfc(epRes.sfcContent, {
      'el-table': {
        emits: ['selection-change'],
        props: ['data', 'rowKey'],
        setup(props: any, { emit, expose }: any) {
          const selected = VueRuntime.ref<any[]>([]);
          const selectFirst = () => {
            selected.value = props.data?.slice(0, 1) ?? [];
            emit('selection-change', selected.value);
          };
          expose({
            clearSelection: () => {
              epClearCalls.push(1);
              selected.value = [];
              emit('selection-change', []);
            },
            getSelectionRows: () => selected.value,
          });
          return { selectFirst };
        },
        template:
          '<div class="mock-el-table"><button type="button" class="pick-row" @click="selectFirst">pick</button><slot /></div>',
      },
      'el-table-column': { template: '<div />' },
    });

    await nextTick();
    expect(epWrapper.find('[data-prop="title"] label').text()).toBe('原始标题');
    const epButtons = epWrapper.findAll('button:not(.pick-row)');
    await epButtons[0].trigger('click');
    await nextTick();
    expect(epWrapper.find('[data-prop="title"] label').text()).toBe(
      '更新后的标题',
    );
    await epButtons[1].trigger('click');
    await nextTick();
    expect(epWrapper.find('[data-prop="title"]').exists()).toBe(false);
    await epButtons[2].trigger('click');
    await nextTick();
    expect(epWrapper.find('[data-prop="title"]').exists()).toBe(true);
    expect(epWrapper.find('[data-prop="title"] label').text()).toBe(
      '更新后的标题',
    );

    // 触发两个 el-table 选中行，再调用 getSelectedRows & clearSelection
    const epPickBtns = epWrapper.findAll('.pick-row');
    expect(epPickBtns).toHaveLength(2);
    await epPickBtns[0].trigger('click');
    await epPickBtns[1].trigger('click');
    await nextTick();
    await epButtons[3].trigger('click');
    await nextTick();
    expect(epWrapper.text()).toContain('sel=甲|树根;after=0');
    expect(epClearCalls).toHaveLength(2);
    epWrapper.unmount();

    // 2. Ant Design Vue 运行态验证
    const antdRes = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'antd',
    });
    const { wrapper: antdWrapper } = mountJsSfc(antdRes.sfcContent, {
      'a-table': {
        props: ['columns', 'dataSource', 'rowKey', 'rowSelection'],
        setup(props: any) {
          const selectFirst = () => {
            const first = props.dataSource?.[0];
            if (first) {
              props.rowSelection?.onChange?.([first.id], [first]);
            }
          };
          return { selectFirst };
        },
        template:
          '<div class="mock-a-table" :data-keys="(rowSelection?.selectedRowKeys || []).join(\',\')"><button type="button" class="pick-row" @click="selectFirst">pick</button></div>',
      },
    });

    await nextTick();
    expect(antdWrapper.find('[data-name="title"] label').text()).toBe(
      '原始标题',
    );
    const antdButtons = antdWrapper.findAll('button:not(.pick-row)');
    await antdButtons[0].trigger('click');
    await nextTick();
    expect(antdWrapper.find('[data-name="title"] label').text()).toBe(
      '更新后的标题',
    );
    await antdButtons[1].trigger('click');
    await nextTick();
    expect(antdWrapper.find('[data-name="title"]').exists()).toBe(false);
    await antdButtons[2].trigger('click');
    await nextTick();
    expect(antdWrapper.find('[data-name="title"]').exists()).toBe(true);

    const antdPickBtns = antdWrapper.findAll('.pick-row');
    expect(antdPickBtns).toHaveLength(2);
    await antdPickBtns[0].trigger('click');
    await antdPickBtns[1].trigger('click');
    await nextTick();
    expect(
      antdWrapper
        .findAll('.mock-a-table')
        .map((el) => el.attributes('data-keys')),
    ).toEqual(['1', 't1']);

    await antdButtons[3].trigger('click');
    await nextTick();
    expect(antdWrapper.text()).toContain('sel=甲|树根;after=0');
    expect(
      antdWrapper
        .findAll('.mock-a-table')
        .map((el) => el.attributes('data-keys')),
    ).toEqual(['', '']);
    antdWrapper.unmount();
  });

  it('handles DEEP-01~04 hardening edge cases (non-function/trailing-comment/$formData validators, duplicate-field + id rules, static-prop setAttr override without label leakage, EP rowSelection & Antd initial/reactive selectedRowKeys + clearSelection callback)', async () => {
    // 1. DEEP-01: 非函数表达式必须拒绝；带尾部 // 注释的箭头/函数表达式应正常解析
    expect(normalizeValidatorFunction('function() {} + 1')).toBeNull();
    expect(normalizeValidatorFunction('function() {}, 123')).toBeNull();
    expect(normalizeValidatorFunction('() => 1, 2')).toBeNull();
    expect(
      normalizeValidatorFunction(
        '(rule, value, callback) => {\n  callback();\n} // trailing comment',
      ),
    ).not.toBeNull();
    expect(
      normalizeValidatorFunction('(rule, value) => value > 0 // positive'),
    ).not.toBeNull();

    // 2. DEEP-01 + DEEP-02 + DEEP-04 联合运行态测试（Element Plus）
    const epHardeningSchema: PageSchema = {
      methods: {
        overrideStaticAttrs: {
          type: 'JSFunction',
          value: `function overrideStaticAttrs() {
            this.find('inp_static')?.setAttr('disabled', false);
            this.find('inp_static')?.setAttr('placeholder', '新占位符');
            this.find('inp_static')?.setAttr('label', '新标签名');
            this.find('sel_static')?.setAttr('options', [{ label: '动态项', value: 'dyn' }]);
          }`,
        },
        readKeys: {
          type: 'JSFunction',
          value: `function readKeys() {
            const keys = this.find('tbl_obj_sel')?.getSelectedRowKeys?.() || [];
            this.vars.pickedKeys = keys.join(',');
          }`,
        },
      },
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'mode', operator: '==', value: 'lock' }],
          },
          effects: { disabled: true },
          id: 'r_shared_field',
          targetField: 'shared',
        },
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'unlockA', operator: '==', value: 'yes' }],
          },
          effects: { disabled: false },
          id: 'r_dup_a_id',
          targetField: 'dup_a',
        },
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'main_form',
              props: { name: 'default' },
              type: 'form',
              children: [
                {
                  field: 'mode',
                  id: 'f_mode',
                  input: true,
                  label: '模式',
                  props: { defaultValue: 'lock' },
                  type: 'input',
                },
                {
                  field: 'unlockA',
                  id: 'f_unlock',
                  input: true,
                  label: '解锁A',
                  props: { defaultValue: 'yes' },
                  type: 'input',
                },
                {
                  field: 'shared',
                  id: 'dup_a',
                  input: true,
                  label: '共享A',
                  type: 'input',
                },
                {
                  field: 'shared',
                  id: 'dup_b',
                  input: true,
                  label: '共享B',
                  type: 'input',
                },
                {
                  field: 'secret',
                  id: 'inp_static',
                  input: true,
                  label: '旧标签',
                  props: { disabled: true, placeholder: '旧占位符' },
                  rules: [
                    {
                      message: '非法表达式',
                      validator: {
                        type: 'JSFunction',
                        value: 'function() {} + 1',
                      } as any,
                    },
                    {
                      message: '带注释校验',
                      validator: {
                        type: 'JSFunction',
                        value: `(rule, value, callback) => {
                          if (value !== $formData.mode + '-' + $vars.suffix) {
                            callback(new Error('bad:' + $formData.mode));
                          } else {
                            callback();
                          }
                        } // trailing comment`,
                      } as any,
                    },
                  ],
                  type: 'input',
                },
                {
                  field: 'channel',
                  id: 'sel_static',
                  input: true,
                  label: '渠道',
                  props: { options: [{ label: '静态项', value: 'st' }] },
                  type: 'select',
                },
              ],
            },
            {
              id: 'tbl_obj_sel',
              props: {
                columns: [{ dataIndex: 'name', title: '名称' }],
                dataSource: [{ id: 'row-9', name: '第九行' }],
                rowKey: 'id',
                rowSelection: { type: 'checkbox' },
              },
              type: 'table',
            },
            {
              id: 'btn_override',
              label: '覆盖属性',
              on: {
                click: [
                  {
                    id: 'a1',
                    methodName: 'overrideStaticAttrs',
                    type: 'custom',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_keys',
              label: '读选中键',
              on: {
                click: [{ id: 'a2', methodName: 'readKeys', type: 'custom' }],
              },
              type: 'button',
            },
            {
              id: 'out_keys',
              props: {
                text: { type: 'JSExpression', value: 'vars.pickedKeys' },
              },
              type: 'span',
            },
          ],
        },
      ],
      vars: { pickedKeys: '', suffix: 'ok' },
    };

    const epRes = await generatePageSfc(epHardeningSchema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    expect(epRes.sfcContent).toContain('type="selection"');
    expect(epRes.diagnostics.map((d) => d.code)).toContain(
      'INVALID_VALIDATOR_FUNCTION',
    );

    const { wrapper: epWrap } = mountJsSfc(epRes.sfcContent, {
      'el-table': {
        emits: ['selection-change'],
        props: ['data', 'rowKey'],
        setup(props: any, { emit, expose }: any) {
          const selected = VueRuntime.ref<any[]>([]);
          const pick = () => {
            selected.value = props.data ?? [];
            emit('selection-change', selected.value);
          };
          expose({
            clearSelection: () => {
              selected.value = [];
            },
            getSelectionRows: () => selected.value,
          });
          return { pick };
        },
        template:
          '<div class="mock-el-table"><button type="button" class="pick-row" @click="pick">pick</button><slot /></div>',
      },
      'el-table-column': { template: '<div />' },
    });
    await nextTick();

    // DEEP-02: 同 field 双节点，dup_a 被 id 规则解锁为 false，dup_b 保持 field 规则 disabled=true
    const sharedInputs = epWrap.findAll('[data-prop="shared"] input');
    expect(sharedInputs).toHaveLength(2);
    expect((sharedInputs[0].element as HTMLInputElement).disabled).toBe(false);
    expect((sharedInputs[1].element as HTMLInputElement).disabled).toBe(true);

    // DEEP-01: 非法规则被剔除，保留带尾注释 + $formData/$vars 的有效内联校验器
    const secretItem = epWrap
      .findAllComponents({ name: 'ElFormItem' })
      .find((c) => c.props('prop') === 'secret');
    const secretRules = (secretItem?.props('rules') ?? []) as Array<{
      validator?: (r: any, v: any, cb: (err?: any) => void) => any;
    }>;
    expect(secretRules).toHaveLength(1);
    const valErr = await new Promise<any>((resolve) => {
      secretRules[0].validator?.({ field: 'secret' }, 'wrong', (e?: any) =>
        resolve(e),
      );
    });
    expect(valErr?.message).toBe('bad:lock');
    const valOk = await new Promise<any>((resolve) => {
      secretRules[0].validator?.({ field: 'secret' }, 'lock-ok', (e?: any) =>
        resolve(e),
      );
    });
    expect(valOk).toBeUndefined();

    // DEEP-04: setAttr 覆盖静态 disabled/placeholder/options，更新 FormItem label 且不向内层 input 泄漏 label 属性
    const staticInput = () =>
      epWrap.find('[data-prop="secret"] input').element as HTMLInputElement;
    expect(staticInput().disabled).toBe(true);
    expect(staticInput().placeholder).toBe('旧占位符');
    const actionBtns = epWrap.findAll('button:not(.pick-row)');
    await actionBtns[0].trigger('click');
    await nextTick();
    expect(staticInput().disabled).toBe(false);
    expect(staticInput().placeholder).toBe('新占位符');
    expect(staticInput().getAttribute('label')).toBeNull();
    expect(epWrap.find('[data-prop="secret"] label').text()).toBe('新标签名');
    expect(
      epWrap
        .find('[data-prop="channel"] select')
        .findAll('option')
        .map((o) => o.text()),
    ).toEqual(['动态项']);

    // EP table getSelectedRowKeys()
    await epWrap.find('.pick-row').trigger('click');
    await actionBtns[1].trigger('click');
    await nextTick();
    expect(epWrap.text()).toContain('row-9');
    epWrap.unmount();

    // 3. DEEP-04 Antd 表格：静态/响应式 selectedRowKeys 自动解析选中行 + clearSelection 触发用户 selectionChange 回调
    const antdSelSchema: PageSchema = {
      methods: {
        inspectAndClear: {
          type: 'JSFunction',
          value: `function inspectAndClear() {
            const initNames = (this.find('tbl_static_keys')?.getSelectedRows?.() || []).map(r => r.name).join(',');
            const watchNames = (this.find('tbl_watch_keys')?.getSelectedRows?.() || []).map(r => r.name).join(',');
            this.vars.before = initNames + '|' + watchNames;
            this.find('tbl_static_keys')?.clearSelection?.();
            this.find('tbl_watch_keys')?.clearSelection?.();
            this.vars.after = String((this.find('tbl_static_keys')?.getSelectedRows?.() || []).length + (this.find('tbl_watch_keys')?.getSelectedRows?.() || []).length);
          }`,
        },
        onStaticSelChange: {
          type: 'JSFunction',
          value: `function onStaticSelChange(keys, rows) {
            this.vars.cbLog = keys.length + ':' + rows.length;
          }`,
        },
        switchWatchedKeys: {
          type: 'JSFunction',
          value: `function switchWatchedKeys() {
            this.vars.watchedIds = ['c2'];
          }`,
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'tbl_static_keys',
              on: {
                selectionChange: [
                  {
                    id: 'sc1',
                    methodName: 'onStaticSelChange',
                    type: 'custom',
                  },
                ],
              },
              props: {
                columns: [{ dataIndex: 'name', key: 'name', title: '名称' }],
                dataSource: [
                  { id: '1', name: '甲' },
                  { id: '2', name: '乙' },
                ],
                rowKey: 'id',
                rowSelectionConfig: { selectedRowKeys: ['1'] },
                rowSelectionEnabled: true,
              },
              type: 'table',
            },
            {
              id: 'tbl_watch_keys',
              props: {
                columns: [{ dataIndex: 'name', key: 'name', title: '节点' }],
                dataSource: [
                  {
                    id: 'p1',
                    name: '父节点',
                    children: [
                      { id: 'c1', name: '子甲' },
                      { id: 'c2', name: '子乙' },
                    ],
                  },
                ],
                rowKey: 'id',
                rowSelectionConfig: {
                  selectedRowKeys: {
                    type: 'JSExpression',
                    value: 'vars.watchedIds',
                  },
                },
                rowSelectionEnabled: true,
              },
              type: 'tree-table',
            },
            {
              id: 'btn_check',
              label: '检查并清空',
              on: {
                click: [
                  { id: 'b1', methodName: 'inspectAndClear', type: 'custom' },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_switch',
              label: '切换受控键',
              on: {
                click: [
                  {
                    id: 'b2',
                    methodName: 'switchWatchedKeys',
                    type: 'custom',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'out_antd',
              props: {
                text: {
                  type: 'JSExpression',
                  value:
                    // eslint-disable-next-line no-template-curly-in-string
                    '`before=${vars.before};after=${vars.after};cb=${vars.cbLog}`',
                },
              },
              type: 'span',
            },
          ],
        },
      ],
      vars: { after: '', before: '', cbLog: 'none', watchedIds: ['c1'] },
    };

    const antdRes = await generatePageSfc(antdSelSchema, {
      format: false,
      lang: 'js',
      targetUi: 'antd',
    });
    const { wrapper: antdWrap } = mountJsSfc(antdRes.sfcContent, {
      'a-table': {
        props: ['columns', 'dataSource', 'rowKey', 'rowSelection'],
        template:
          '<div class="mock-a-table" :data-keys="(rowSelection?.selectedRowKeys || []).join(\',\')" />',
      },
    });
    await nextTick();
    const antdBtns = antdWrap.findAll('button');
    await antdBtns[0].trigger('click');
    await nextTick();
    expect(antdWrap.text()).toContain('before=甲|子甲;after=0;cb=0:0');

    // 响应式 selectedRowKeys 再次更新为 ['c2'] 后，getSelectedRows() 应同步返回子乙而非陈旧行
    await antdBtns[1].trigger('click');
    await nextTick();
    await antdBtns[0].trigger('click');
    await nextTick();
    expect(antdWrap.text()).toContain('before=|子乙;after=0;cb=0:0');
    antdWrap.unmount();
  });

  it('passes real vue-tsc --noEmit and vite build on exported full-coverage Vite projects (EP+TS, Antd+TS, EP+JS, Antd+JS)', async () => {
    const allTypes = [
      ...new Set([
        ...ANTD_COMPONENT_TYPES,
        ...BUILTIN_COMPONENT_TYPES.filter((t) => t !== 'page'),
        ...ELEMENT_PLUS_NATIVE_TYPES,
      ]),
    ];

    const fullComplexSchema: PageSchema = {
      css: '.custom-card { padding: 12px; }',
      methods: {
        handleArrowBind: {
          type: 'JSFunction',
          value:
            'async () => { this.find("edit_modal")?.open(); this.state.$message.info("arrow-ok"); }',
        },
        handleRowEdit: {
          type: 'JSFunction',
          value:
            'async function handleRowEdit(rowId, rowName) { this.state.$message.success(rowId + ":" + rowName); this.find("edit_modal")?.open(); }',
        },
        handleSubmit: {
          type: 'JSFunction',
          value:
            'async function handleSubmit() { await this.find("main_form")?.validate(); this.find("f_reason")?.setAttr("label", "审核意见"); this.find("tbl_slotname_gate")?.getSelectedRows?.(); this.find("tbl_slotname_gate")?.clearSelection?.(); this.state.$message.info("ok"); }',
        },
        validateApproval: {
          type: 'JSFunction',
          value:
            'function validateApproval(rule, value, callback) { if (!value && this.vars.rate > 1) { callback(new Error("需填写审批")); } else { callback(); } }',
        },
      },
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'status', operator: '==', value: 'reject' }],
          },
          effects: { hidden: false, required: true },
          elseEffects: { hidden: true, required: false },
          id: 'r1',
          targetField: 'reason',
        },
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'qty', operator: '>', value: 10 }],
          },
          effects: { computedValue: 'need_review', disabled: true },
          id: 'r2',
          targetField: 'approvalStatus',
        },
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'status', operator: '==', value: 'ok' }],
          },
          effects: { disabled: false },
          id: 'r2_by_id',
          targetField: 'f_approval',
        },
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'qty', operator: '>', value: 99 }],
          },
          effects: {
            options: [{ label: '紧急驳回', value: 'reject' }],
          },
          id: 'r_status_opts',
          targetField: 'status',
        },
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'qty', operator: '>', value: 50 }],
          },
          effects: {
            options: [{ label: '华东特区', value: 'east' }],
          },
          id: 'r_region_opts',
          targetField: 'region',
        },
      ],
      schemas: [
        {
          id: 'root',
          on: {
            aigenReady: [
              { id: 'rd1', methodName: 'handleSubmit', type: 'custom' },
            ],
          },
          type: 'page',
          children: [
            {
              id: 'main_form',
              props: { layout: 'vertical', name: 'default' },
              type: 'form',
              children: [
                {
                  field: 'status',
                  id: 'f_status',
                  input: true,
                  label: '状态',
                  props: {
                    options: [
                      { label: '通过', value: 'ok' },
                      { label: '驳回', value: 'reject' },
                    ],
                  },
                  type: 'select',
                },
                {
                  field: 'region',
                  id: 'f_region',
                  input: true,
                  label: '区域',
                  props: {
                    options: [
                      {
                        label: '浙江',
                        value: 'zj',
                        children: [{ label: '杭州', value: 'hz' }],
                      },
                    ],
                  },
                  type: 'cascader',
                },
                {
                  field: 'reason',
                  id: 'f_reason',
                  input: true,
                  label: '驳回原因',
                  props: { placeholder: '请输入' },
                  type: 'textarea',
                },
                {
                  field: 'qty',
                  id: 'f_qty',
                  input: true,
                  label: '数量',
                  props: { min: 0 },
                  type: 'input-number',
                },
                {
                  field: 'approvalStatus',
                  id: 'f_approval',
                  input: true,
                  label: '审批状态',
                  props: { disabled: true },
                  rules: [
                    { message: '审批校验', validator: 'validateApproval' },
                    {
                      message: '内联校验',
                      validator: {
                        type: 'JSFunction',
                        value:
                          '(rule, value, callback) => { if (value === "bad") callback(new Error("非法")); else callback(); }',
                      } as any,
                    },
                  ],
                  type: 'input',
                },
                {
                  field: '订单_金额',
                  id: 'f_cn_amount',
                  input: true,
                  label: '订单金额',
                  props: { min: 0 },
                  type: 'input-number',
                },
                {
                  id: 'f_expr',
                  props: {
                    text: {
                      type: 'JSExpression',
                      value: '$formData.status + "-" + $vars.rate',
                    },
                  },
                  type: 'text',
                },
              ],
            },
            {
              id: 'bc_expr_gate',
              props: {
                items: {
                  type: 'JSExpression',
                  value:
                    '[{ title: "首页", href: "#/" }, { title: "状态:" + ($vars.rate || 1) }]',
                },
              },
              type: 'breadcrumb',
            },
            {
              id: 'steps_expr_gate',
              props: {
                current: 1,
                items: {
                  type: 'JSExpression',
                  value:
                    '[{ title: "步骤1", description: "提交" }, { title: "步骤2", description: String($vars.rate || 1) }]',
                },
              },
              type: 'steps',
            },
            {
              id: 'tbl_slotname_gate',
              props: {
                columns: [
                  { dataIndex: 'name', key: 'name', title: '名称' },
                  {
                    key: 'ops',
                    slotName: 'cell_ops',
                    title: '操作',
                  },
                ],
                dataSource: [{ id: '1', name: '行1' }],
                rowKey: 'id',
                rowSelectionConfig: { selectedRowKeys: ['1'] },
                rowSelectionEnabled: true,
              },
              slots: {
                cell_ops: [
                  {
                    id: 'btn_ops_gate',
                    props: { text: '查看', type: 'primary' },
                    type: 'button',
                  },
                ],
              },
              type: 'table',
            },
            {
              id: 'edit_modal',
              label: '编辑弹窗',
              props: { title: '编辑' },
              type: 'modal',
              children: [{ id: 'm_txt', props: { text: '内容' }, type: 'p' }],
            },
            ...allTypes.map((t, idx) => makeAllComponentNode(t, idx)),
          ],
        },
      ],
      vars: {
        activeCount: {
          accessor: {
            getter: {
              type: 'JSFunction',
              value:
                'function() { return Number(this.formData.qty || 0) * Number(this.vars.rate || 1); }',
            },
            setter: {
              type: 'JSFunction',
              value: 'function(v) { this.formData.qty = Number(v || 0); }',
            },
          },
          defaultValue: 0,
        },
        rate: 1.5,
        totalHint: { type: 'JSExpression', value: '"x" + $vars.rate' },
      },
    };

    const baseDir = path.resolve(process.cwd(), 'examples/.tmp-codegen-gate');
    fs.rmSync(baseDir, { force: true, recursive: true });

    const failures: string[] = [];
    try {
      for (const targetUi of ['element-plus', 'antd'] as const) {
        for (const lang of ['ts', 'js'] as const) {
          const dir = path.join(baseDir, `${targetUi}-${lang}`);
          const res = await generateProject(fullComplexSchema, {
            format: true,
            lang,
            targetUi,
          });
          for (const f of res.files) {
            const full = path.join(dir, f.path, f.fileName);
            fs.mkdirSync(path.dirname(full), { recursive: true });
            fs.writeFileSync(full, f.fileContent, 'utf8');
          }
          if (lang === 'ts') {
            try {
              execSync(
                `pnpm exec vue-tsc --noEmit -p "${path.join(dir, 'tsconfig.json')}"`,
                { cwd: process.cwd(), stdio: 'pipe' },
              );
            } catch (error: any) {
              failures.push(
                `vue-tsc [${targetUi}-${lang}]:\n${error.stdout?.toString() || ''}\n${error.stderr?.toString() || ''}`,
              );
            }
          }
          try {
            execSync(`pnpm exec vite build "${dir}"`, {
              cwd: process.cwd(),
              stdio: 'pipe',
            });
          } catch (error: any) {
            failures.push(
              `vite build [${targetUi}-${lang}]:\n${error.stdout?.toString() || ''}\n${error.stderr?.toString() || ''}`,
            );
          }
        }
      }
    } finally {
      fs.rmSync(baseDir, { force: true, recursive: true });
    }

    expect(failures.join('\n\n')).toBe('');
  }, 90_000);

  it('supports Element Plus el-table radio selection, controlled selectedRowKeys sync, and regex literals with trailing comments', async () => {
    const schema: PageSchema = {
      methods: {
        clearAll: {
          type: 'JSFunction',
          value: `function() {
            this.find('tbl_radio')?.clearSelection();
            this.find('tbl_check')?.clearSelection();
          }`,
        },
        readSelection: {
          type: 'JSFunction',
          value: `function() {
            this.vars.radioRows = this.find('tbl_radio')?.getSelectedRows();
            this.vars.radioKeys = this.find('tbl_radio')?.getSelectedRowKeys();
            this.vars.checkRows = this.find('tbl_check')?.getSelectedRows();
            this.vars.checkKeys = this.find('tbl_check')?.getSelectedRowKeys();
          }`,
        },
        regexWithQuote: {
          type: 'JSFunction',
          value: `() => /'/ // trailing comment after regex containing quote`,
        },
        selectSecondKey: {
          type: 'JSFunction',
          value: `function() {
            this.vars.radioSelKeys = ['2'];
            this.vars.checkSelKeys = ['2'];
          }`,
        },
        userRadioChange: {
          type: 'JSFunction',
          value: `function(rows) {
            this.vars.radioChangeLog = [...(this.vars.radioChangeLog || []), rows.map((r) => r.id)];
          }`,
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'tbl_radio',
              on: {
                selectionChange: [
                  {
                    methodName: 'userRadioChange',
                    type: 'custom',
                  },
                ],
              },
              props: {
                columns: [{ dataIndex: 'name', title: '名称' }],
                dataSource: [
                  { id: '1', name: '第一行' },
                  { id: '2', name: '第二行' },
                ],
                rowKey: 'id',
                rowSelectionConfig: {
                  selectedRowKeys: {
                    type: 'JSExpression',
                    value: 'vars.radioSelKeys',
                  },
                  type: 'radio',
                },
                rowSelectionEnabled: true,
              },
              type: 'table',
            },
            {
              id: 'tbl_check',
              props: {
                columns: [{ dataIndex: 'name', title: '名称' }],
                dataSource: [
                  { id: '1', name: '甲' },
                  { id: '2', name: '乙' },
                ],
                rowKey: 'id',
                rowSelectionConfig: {
                  selectedRowKeys: {
                    type: 'JSExpression',
                    value: 'vars.checkSelKeys',
                  },
                  type: 'checkbox',
                },
                rowSelectionEnabled: true,
              },
              type: 'table',
            },
            {
              id: 'main_form',
              type: 'form',
              children: [
                {
                  field: 'rxField',
                  id: 'inp_rx',
                  input: true,
                  label: '正则校验字段',
                  rules: [
                    {
                      message: '匹配失败',
                      validator: {
                        type: 'JSFunction',
                        value: `function(_r, v) { return /"a\\/b"/i.test(String(v || '')); } // inline comment`,
                      } as any,
                    },
                  ],
                  type: 'input',
                },
              ],
            },
            {
              id: 'btn_read',
              on: { click: [{ methodName: 'readSelection', type: 'custom' }] },
              props: { text: '读取选中' },
              type: 'button',
            },
            {
              id: 'btn_switch',
              on: {
                click: [{ methodName: 'selectSecondKey', type: 'custom' }],
              },
              props: { text: '切换选中' },
              type: 'button',
            },
            {
              id: 'btn_clear',
              on: { click: [{ methodName: 'clearAll', type: 'custom' }] },
              props: { text: '清空选中' },
              type: 'button',
            },
          ],
        },
      ],
      vars: {
        checkKeys: [],
        checkRows: [],
        checkSelKeys: ['1'],
        radioChangeLog: [],
        radioKeys: [],
        radioRows: [],
        radioSelKeys: ['1'],
      },
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    expect(
      res.diagnostics.filter((d) => d.code === 'INVALID_VALIDATOR_FUNCTION'),
    ).toEqual([]);
    const sfc = res.files[0].fileContent;
    // Radio column uses <el-radio :model-value="..." :value="row.id" @change="...">
    expect(sfc).toContain('<el-radio');
    expect(sfc).toContain(':value="row.id"');
    // Regex literal with quote is preserved and trailing comment stripped cleanly
    expect(sfc).toContain("return /'/;");
    expect(sfc).not.toContain('trailing comment after regex');
    expect(sfc).toContain(String.raw`return /"a\/b"/i.test`);

    // Mount and exercise runtime behavior with mocked ElTable methods
    const check = validateVueSfc(sfc, 'EpTableParity.vue');
    expect(check.errors).toEqual([]);
    const deps = {
      'element-plus': {
        ElMessage: {
          error: vi.fn(),
          info: vi.fn(),
          success: vi.fn(),
          warning: vi.fn(),
        },
        ElMessageBox: { confirm: vi.fn().mockResolvedValue('confirm') },
      },
      vue: VueRuntime,
    };
    const rewrite = (code: string) =>
      code
        .replaceAll(
          /import\s+\*\s+as\s+(\w+)\s+from\s+['"]([^'"]+)['"];?/g,
          (_m, alias: string, src: string) =>
            `const ${alias} = __deps[${JSON.stringify(src)}];`,
        )
        .replaceAll(
          /import\s+\{([^}]+)\}\s+from\s+['"]([^'"]+)['"];?/g,
          (_m, names: string, src: string) => {
            const mapped = names
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
              .map((part) => part.replace(/\s+as\s+/, ': '))
              .join(', ');
            return `const { ${mapped} } = __deps[${JSON.stringify(src)}];`;
          },
        )
        .replace(/export\s+default\s+/, 'const __sfc__ = ')
        .replace(/export\s+function\s+render\b/, 'function render');

    // eslint-disable-next-line no-new-func
    const factory = new Function(
      '__deps',
      `${rewrite(check.compiledScript ?? '')}\n${rewrite(check.compiledTemplate ?? '')}\n__sfc__.render = render;\nreturn __sfc__;`,
    );

    const toggledRows: any[] = [];
    const clearCalls: number[] = [];
    const comp = factory(deps);
    const wrapper = mount(comp, {
      global: {
        stubs: {
          'el-button': {
            emits: ['click'],
            template:
              '<button type="button" @click="$emit(\'click\', $event)"><slot /></button>',
          },
          'el-form': { props: ['model'], template: '<form><slot /></form>' },
          'el-form-item': {
            props: ['label', 'prop', 'rules'],
            template: '<div><slot /></div>',
          },
          'el-input': {
            props: ['modelValue'],
            template: '<input :value="modelValue" />',
          },
          'el-radio': {
            emits: ['change'],
            props: ['modelValue', 'value'],
            template:
              '<input type="radio" :checked="modelValue === value" :data-val="value" @change="$emit(\'change\')" />',
          },
          'el-table': {
            emits: ['selection-change'],
            expose: [
              'clearSelection',
              'toggleRowSelection',
              'getSelectionRows',
            ],
            props: ['data', 'rowKey'],
            setup(props: any, { emit }: any) {
              const selected: any[] = [];
              const clearSelection = () => {
                clearCalls.push(1);
                selected.length = 0;
                emit('selection-change', []);
              };
              const toggleRowSelection = (row: any, flag: boolean) => {
                if (flag) {
                  selected.push(row);
                  toggledRows.push(row);
                }
                emit('selection-change', [...selected]);
              };
              const getSelectionRows = () => [...selected];
              return { clearSelection, getSelectionRows, toggleRowSelection };
            },
            template:
              '<div class="mock-el-table"><div v-for="(r, idx) in data" :key="r.id"><slot :row="r" :$index="idx" /></div></div>',
          },
          'el-table-column': {
            props: ['label', 'prop', 'type'],
            template:
              '<div><slot :row="{ id: \'1\', name: \'第一行\' }" :$index="0" /></div>',
          },
        },
      },
    });

    await nextTick();
    await nextTick();

    const vm = wrapper.vm as Record<string, any>;
    // Initial reactive selectedRowKeys ['1'] synced into checkbox table
    expect(toggledRows.map((r) => r.id)).toEqual(['1']);
    expect(clearCalls.length).toBeGreaterThanOrEqual(1);

    await wrapper.findAll('button')[0].trigger('click'); // readSelection
    expect(vm.vars.radioKeys).toEqual(['1']);
    expect(vm.vars.radioRows.map((r: any) => r.id)).toEqual(['1']);
    expect(vm.vars.checkKeys).toEqual(['1']);
    expect(vm.vars.checkRows.map((r: any) => r.id)).toEqual(['1']);

    // Switch reactive selectedRowKeys -> ['2']
    await wrapper.findAll('button')[1].trigger('click');
    await nextTick();
    await nextTick();
    await wrapper.findAll('button')[0].trigger('click');
    expect(vm.vars.radioKeys).toEqual(['2']);
    expect(vm.vars.radioRows.map((r: any) => r.id)).toEqual(['2']);
    expect(vm.vars.checkKeys).toEqual(['2']);
    expect(vm.vars.checkRows.map((r: any) => r.id)).toEqual(['2']);

    // Clear selection clears both radio and checkbox and forwards [] to userRadioChange
    await wrapper.findAll('button')[2].trigger('click');
    await nextTick();
    await wrapper.findAll('button')[0].trigger('click');
    expect(vm.vars.radioKeys).toEqual([]);
    expect(vm.vars.radioRows).toEqual([]);
    expect(vm.vars.checkKeys).toEqual([]);
    expect(vm.vars.checkRows).toEqual([]);
    expect(vm.vars.radioChangeLog).toEqual([[]]);

    // Verify regexWithQuote returns actual RegExp matching single quote
    const rx = vm.funcs.regexWithQuote();
    expect(rx).toBeInstanceOf(RegExp);
    expect(rx.test("'")).toBe(true);
    expect(rx.test('a')).toBe(false);

    wrapper.unmount();
  });

  it('escapes </style>, </script, <!-- and blocks unsafe URL protocols (P1-01)', async () => {
    const sfcCtx = makeSfcCtx();
    const styleBlock = compilePageStyleBlock(
      '.a::after { content: "</style><script>alert(1)</script>"; }\n/* </STYLE > */',
      sfcCtx,
    );
    expect(styleBlock.slice('<style>'.length, -'</style>'.length)).not.toMatch(
      /<\/style(?=\s|>)/i,
    );
    expect(styleBlock.endsWith('</style>')).toBe(true);

    const lit = toJsLiteral({
      '</script>': '</SCRIPT><!--x-->',
      fn: () => '</script><!--u-->',
      nested: 'safe',
      rx: /<\/script>|<!--/,
      rxUnicode: /<!--/u,
    });
    expect(lit).not.toMatch(/<\/script/i);
    expect(lit).not.toContain('<!--');
    // Evaluates back to original strings and unicode RegExp compiles cleanly
    // eslint-disable-next-line no-new-func
    const evaluated = new Function(`return (${lit})`)() as Record<string, any>;
    expect(evaluated['</script>']).toBe('</SCRIPT><!--x-->');
    expect(evaluated.fn()).toBe('</script><!--u-->');
    expect(evaluated.rxUnicode.test('<!--')).toBe(true);
    expect(evaluated.rxUnicode.test('abc')).toBe(false);
    expect(toSingleQuotedJsString('a"b</script><!--')).not.toMatch(
      /"|<\/script|<!--/i,
    );

    const urlSchema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'a_bad',
              props: { href: '  JaVa\tScRiPt:alert(1)', text: 'bad' },
              type: 'a',
            },
            {
              id: 'a_expr_bad',
              props: {
                href: { type: 'JSExpression', value: "'vbscript:msgbox(1)'" },
                text: 'badExpr',
              },
              type: 'a',
            },
            {
              id: 'a_expr_hex_bad',
              props: {
                href: {
                  type: 'JSExpression',
                  value: String.raw`'\x6aavascript:alert(9)'`,
                },
                text: 'badHex',
              },
              type: 'a',
            },
            {
              id: 'a_expr_unicode_bad',
              props: {
                href: {
                  type: 'JSExpression',
                  value: String.raw`'\u006aavascript:alert(10)'`,
                },
                text: 'badUnicode',
              },
              type: 'a',
            },
            {
              id: 'a_expr_tpl_bad',
              props: {
                href: {
                  type: 'JSExpression',
                  value: '`javascript:alert(11)`',
                },
                text: 'badTpl',
              },
              type: 'a',
            },
            {
              id: 'a_data_bad',
              props: {
                href: 'data:text/html,<script>alert(1)</script>',
                text: 'badData',
              },
              type: 'a',
            },
            {
              id: 'a_good',
              props: { href: 'https://example.com', text: 'good' },
              type: 'a',
            },
            {
              id: 'link_bad',
              props: { href: 'javascript:alert(2)', text: 'badLink' },
              type: 'link',
            },
            {
              id: 'img_bad',
              props: { src: 'javascript:alert(3)' },
              type: 'img',
            },
            {
              id: 'img_data_ok',
              props: { src: 'data:image/png;base64,AAAA' },
              type: 'img',
            },
            {
              id: 'video_bad',
              props: {
                poster: 'vbscript:bad',
                src: 'https://example.com/v.mp4',
              },
              type: 'video',
            },
            {
              id: 'upload_bad',
              props: { action: 'javascript:upload()' },
              type: 'upload-file',
            },
            {
              id: 'bc_bad',
              props: {
                items: [
                  { href: 'javascript:bc()', title: '危险' },
                  {
                    href: {
                      type: 'JSExpression',
                      value: "'javascript:bcExpr()'",
                    },
                    title: '危险表达式',
                  },
                  { href: '/ok', title: '正常' },
                ],
              },
              type: 'breadcrumb',
            },
          ],
        },
      ],
    };

    for (const targetUi of ['antd', 'element-plus'] as const) {
      const res = await generatePageSfc(urlSchema, {
        format: false,
        lang: 'js',
        targetUi,
      });
      expect(res.sfcContent.toLowerCase()).not.toContain('javascript:');
      expect(res.sfcContent.toLowerCase()).not.toContain('vbscript:');
      expect(res.sfcContent.toLowerCase()).not.toContain('data:text/html');
      expect(res.sfcContent.toLowerCase()).not.toContain(
        String.raw`\x6aavascript:`,
      );
      expect(res.sfcContent.toLowerCase()).not.toContain(
        String.raw`\u006aavascript:`,
      );
      expect(res.sfcContent).toContain('https://example.com');
      expect(res.sfcContent).toContain('data:image/png;base64,AAAA');
      const blocked = res.diagnostics.filter(
        (d) => d.code === 'UNSAFE_URL_BLOCKED',
      );
      expect(blocked.length).toBeGreaterThanOrEqual(7);
      expect(
        blocked.some((d) => d.message.includes('面包屑链接 href 表达式')),
      ).toBe(true);
    }
  });

  it('initializes methods before accessor.getter sync watchEffect and provides $forms (P1-03)', async () => {
    const schema: PageSchema = {
      methods: {
        double: {
          type: 'JSFunction',
          value: 'function double(n) { return (Number(n) || 0) * 2; }',
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'order_form',
              props: { name: 'orderForm' },
              type: 'form',
              children: [
                {
                  field: 'total',
                  id: 'total_field',
                  input: true,
                  label: '合计',
                  props: { defaultValue: 5 },
                  type: 'input',
                },
              ],
            },
            {
              id: 'out_text',
              props: {
                text: { type: 'JSExpression', value: 'String($vars.doubled)' },
              },
              type: 'span',
            },
          ],
        },
      ],
      vars: {
        doubled: {
          accessor: {
            getter: {
              type: 'JSFunction',
              value:
                'function getter() { return funcs.double($forms.orderForm?.total); }',
            },
          },
          defaultValue: 0,
        },
      },
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    expect(res.sfcContent.indexOf('const funcs =')).toBeLessThan(
      res.sfcContent.indexOf('watchEffect('),
    );
    expect(res.sfcContent).toContain('const $forms = forms;');

    const { wrapper } = mountJsSfc(res.sfcContent, {
      ElForm: { template: '<form><slot /></form>' },
      ElFormItem: { template: '<div><slot /></div>' },
      ElInput: {
        emits: ['update:modelValue'],
        props: ['modelValue'],
        template: '<input :value="modelValue" />',
      },
    });
    await nextTick();
    expect(wrapper.text()).toContain('10');

    const vm = wrapper.vm as Record<string, any>;
    vm.forms.orderForm.total = 7;
    await nextTick();
    expect(wrapper.text()).toContain('14');
    wrapper.unmount();
  });

  it('recomputes expression computedValue once when condition flips false without overwriting manual edits (P1-04)', async () => {
    const schema: PageSchema = {
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'flag', operator: '==', value: true }],
          },
          effects: {
            computedValue: {
              __isExpression__: true,
              content: 'IF($formData.flag, "YES", "NO")',
            },
          },
          enabled: true,
          id: 'rule_expr_computed',
          targetField: 'result',
        },
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              field: 'flag',
              id: 'flag_input',
              input: true,
              label: '开关',
              props: { defaultValue: true },
              type: 'switch',
            },
            {
              field: 'result',
              id: 'result_input',
              input: true,
              label: '结果',
              props: { defaultValue: '' },
              type: 'input',
            },
          ],
        },
      ],
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    const { wrapper } = mountJsSfc(res.sfcContent, {
      ElFormItem: { template: '<div><slot /></div>' },
      ElInput: {
        props: ['modelValue'],
        template: '<input :value="modelValue" />',
      },
      ElSwitch: {
        props: ['modelValue'],
        template: '<button type="button" />',
      },
    });
    await nextTick();
    const vm = wrapper.vm as Record<string, any>;
    expect(vm.formData.result).toBe('YES');

    vm.formData.flag = false;
    await nextTick();
    expect(vm.formData.result).toBe('NO');

    // Staying false does not overwrite manual edits
    vm.formData.result = 'MANUAL';
    await nextTick();
    expect(vm.formData.result).toBe('MANUAL');
    wrapper.unmount();
  });

  it('avoids &quot; in format:false directive expressions and handles convertDoubleToSingleQuotes edge cases (P1-05B)', async () => {
    /* eslint-disable no-template-curly-in-string */
    const tplInput =
      'x === "edit" ? "编辑 \'A\'" : `hi "${y === "z" ? "ok" : "no"}"`';

    const tplExpected =
      "x === 'edit' ? '编辑 \\'A\\'' : `hi \\x22${y === 'z' ? 'ok' : 'no'}\\x22`";
    /* eslint-enable no-template-curly-in-string */
    expect(convertDoubleToSingleQuotes(tplInput)).toBe(tplExpected);
    expect(convertDoubleToSingleQuotes(String.raw`s.replace(/"/g, "x")`)).toBe(
      String.raw`s.replace(/\x22/g, 'x')`,
    );
    expect(convertDoubleToSingleQuotes(`'say "hi"'`)).toBe(
      String.raw`'say \x22hi\x22'`,
    );
    expect(convertDoubleToSingleQuotes(String.raw`"say \"hi\""`)).toBe(
      String.raw`'say \x22hi\x22'`,
    );
    expect(escapeExprAttr(String.raw`"say \"hi\""`)).not.toContain('&quot;');
    expect(escapeExprAttr(`'say "hi"'`)).not.toContain('&quot;');
    // eslint-disable-next-line no-template-curly-in-string
    expect(escapeExprAttr('`hi "${x}"`')).not.toContain('&quot;');
    expect(escapeExprAttr(String.raw`s.replace(/"/g, "x")`)).not.toContain(
      '&quot;',
    );
    expect(escapeExprAttr('"a" /* "comment" */')).not.toContain('&quot;');
    expect(
      // eslint-disable-next-line no-new-func
      new Function(
        `return (${convertDoubleToSingleQuotes(String.raw`"say \"hi\""`)})`,
      )(),
    ).toBe('say "hi"');
    expect(
      // eslint-disable-next-line no-new-func
      new Function(
        `return (${convertDoubleToSingleQuotes(String.raw`"a\"b".replace(/"/g, "x")`)})`,
      )(),
    ).toBe('axb');
    expect(
      // eslint-disable-next-line no-new-func
      new Function(
        `return (${convertDoubleToSingleQuotes('/"/u')}).test('"')`,
      )(),
    ).toBe(true);

    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'sel_inline',
              input: true,
              field: 'mode',
              label: {
                type: 'JSExpression',
                value: String.raw`vars.edit ? "编辑 \"A\"" : "新增模式"`,
              } as unknown as string,
              props: {
                options: [
                  { label: '默认', value: 'def' },
                  { label: '高级', value: 'adv' },
                ],
              },
              type: 'select',
            },
          ],
        },
      ],
      vars: { edit: false },
    };

    for (const targetUi of ['antd', 'element-plus'] as const) {
      const res = await generatePageSfc(schema, {
        format: false,
        lang: 'ts',
        targetUi,
      });
      expect(res.sfcContent).not.toContain('&quot;');
      expect(
        validateVueSfc(res.sfcContent, `NoQuot_${targetUi}.vue`).errors,
      ).toEqual([]);
    }
  });

  it('compiles FormulaEngine dynamic bracket index, safe method chains, $forms, and blocks prototype keys (P1-06)', () => {
    const ctx = makeSfcCtx();

    expect(
      compileBoundExpression(
        { __isExpression__: true, content: '$formData.items[$vars.idx].price' },
        ctx,
      ),
    ).toBe('_safeGet(formData?.items, vars?.idx)?.price');
    expect(ctx.usesFormulaHelpers.has('_safeGet')).toBe(true);

    expect(
      compileBoundExpression(
        {
          __isExpression__: true,
          content: '$formData.items.slice(0, 1)[0].price',
        },
        ctx,
      ),
    ).toBe("_safeCall(formData?.items, 'slice', 0, 1)?.[0]?.price");
    expect(ctx.usesFormulaHelpers.has('_safeCall')).toBe(true);

    expect(
      compileBoundExpression(
        { __isExpression__: true, content: '$forms.orderForm.total' },
        ctx,
      ),
    ).toBe('forms?.orderForm?.total');

    expect(
      compileBoundExpression(
        { __isExpression__: true, content: '$formData.__proto__.polluted' },
        ctx,
      ),
    ).toBe('undefined');

    expect(
      compileBoundExpression(
        {
          __isExpression__: true,
          content: '$formData.x.constructor("return 1")()',
        },
        ctx,
      ),
    ).toBe('undefined');
  });

  it('emits TS-safe calls in non-fast-path action pipelines without TS2556 (P1-05A)', async () => {
    const schema: PageSchema = {
      methods: {
        noArg: {
          type: 'JSFunction',
          value: 'function noArg() { this.vars.count += 1; }',
        },
        state: {
          type: 'JSFunction',
          value: 'function state() { this.vars.count += 1; }',
        },
        withArg: {
          type: 'JSFunction',
          value: 'function withArg(v: string) { this.vars.last = v; }',
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'btn_reserved',
              label: '保留名方法',
              on: {
                click: [{ methodName: 'state', type: 'custom' }],
              },
              type: 'button',
            },
            {
              id: 'btn_cond',
              label: '条件触发',
              on: {
                click: [
                  {
                    condition: {
                      logic: 'AND',
                      items: [
                        { field: 'enabled', operator: '==', value: true },
                      ],
                    },
                    methodName: 'noArg',
                    type: 'custom',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_multi',
              label: '多步流水线',
              on: {
                click: [
                  { methodName: 'noArg', type: 'custom' },
                  { methodName: 'withArg', type: 'custom' },
                  { methodName: 'setVar', type: 'public' },
                  { componentId: 'm1', methodName: 'open', type: 'component' },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_api_no_args',
              label: '无参 API',
              on: {
                click: [{ methodName: 'GET', type: 'api' }],
              },
              type: 'button',
            },
            { id: 'm1', label: '弹窗', type: 'modal' },
          ],
        },
      ],
      vars: { count: 0, last: '' },
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'antd',
    });
    expect(res.sfcContent).not.toContain('String(...eventArgs)');
    expect(res.sfcContent).not.toContain('(...args) => funcs.state?.(...args)');
    expect(res.sfcContent).toContain(
      'as ((...args: any[]) => any) | undefined',
    );
    expect(res.sfcContent).toContain('(setVar as (...args: any[]) => any)');
    expect(validateVueSfc(res.sfcContent, 'PipelineCaseA.vue').errors).toEqual(
      [],
    );
  });

  it('runtime _safeGet and _safeCall helpers block prototype keys and shadowed array methods (P1-06)', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'dyn_key_out',
              props: {
                text: {
                  __isExpression__: true,
                  content: '$formData[$vars.k]',
                },
              },
              type: 'span',
            },
            {
              id: 'shadow_out',
              props: {
                text: {
                  __isExpression__: true,
                  content: '$formData.items.slice(0, 1)[0]',
                },
              },
              type: 'span',
            },
          ],
        },
      ],
      vars: { k: 'safe' },
    };
    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    const { wrapper } = mountJsSfc(res.sfcContent);
    await nextTick();
    const vm = wrapper.vm as Record<string, any>;
    vm.formData.safe = 'OK';
    const arr: any = ['FIRST', 'SECOND'];
    arr.slice = () => 'SHADOWED';
    vm.formData.items = arr;
    await nextTick();
    expect(wrapper.text()).toContain('OK');
    expect(wrapper.text()).toContain('FIRST');
    expect(wrapper.text()).not.toContain('SHADOWED');

    vm.vars.k = '__proto__';
    await nextTick();
    expect(wrapper.find('span').text()).toBe('');

    vm.vars.k = Object.create(null);
    await nextTick();
    expect(wrapper.find('span').text()).toBe('');
    wrapper.unmount();
  });

  it('passes real vue-tsc --noEmit and vite build for Case A, Case B (format:false), expression tabs, accessor.getter, and formula _safeCall', async () => {
    const schema: PageSchema = {
      methods: {
        double: {
          type: 'JSFunction',
          value: 'function double(n: unknown) { return (Number(n) || 0) * 2; }',
        },
        noArg: {
          type: 'JSFunction',
          value: 'function noArg() { this.vars.count += 1; }',
        },
        state: {
          type: 'JSFunction',
          value: 'function state() { this.vars.count += 1; }',
        },
        withArg: {
          type: 'JSFunction',
          value: 'function withArg(v: string) { this.vars.last = v; }',
        },
      },
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'flag', operator: '==', value: true }],
          },
          effects: {
            computedValue: {
              __isExpression__: true,
              content: 'IF($formData.flag, "YES", "NO")',
            },
          },
          enabled: true,
          id: 'rule_expr_tsc',
          targetField: 'result',
        },
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'order_form',
              props: { name: 'orderForm' },
              type: 'form',
              children: [
                {
                  field: 'total',
                  id: 'total_field',
                  input: true,
                  label: '合计',
                  props: { defaultValue: 5 },
                  type: 'number',
                },
              ],
            },
            {
              field: 'flag',
              id: 'flag_sw',
              input: true,
              label: '开关',
              props: { defaultValue: true },
              type: 'switch',
            },
            {
              field: 'result',
              id: 'res_in',
              input: true,
              label: '结果',
              props: { defaultValue: '' },
              type: 'input',
            },
            {
              field: 'mode',
              id: 'sel_no_quot',
              input: true,
              label: {
                type: 'JSExpression',
                value: String.raw`vars.edit ? "编辑 \"A\"" : "新增模式"`,
              } as unknown as string,
              props: {
                options: [
                  { label: '默认', value: 'def' },
                  { label: '高级', value: 'adv' },
                ],
              },
              type: 'select',
            },
            {
              id: 'expr_tabs',
              props: {
                defaultActiveKey: {
                  type: 'JSExpression',
                  value: '$vars.initialTab',
                },
              },
              type: 'tabs',
              children: [
                {
                  id: 'tp_1',
                  props: { name: 'basic' },
                  type: 'tab-pane',
                  label: '基础',
                },
                {
                  id: 'tp_2',
                  label: {
                    type: 'JSExpression',
                    value: 'vars.edit ? "编辑页签" : "新增页签"',
                  } as unknown as string,
                  props: { name: 'extra' },
                  type: 'tab-pane',
                },
              ],
            },
            {
              id: 'formula_out',
              props: {
                text: {
                  __isExpression__: true,
                  content: '$formData.items.slice(0, 1)[0].price',
                },
              },
              type: 'span',
            },
            {
              id: 'formula_dyn_idx',
              props: {
                text: {
                  __isExpression__: true,
                  content: '$formData.items[$vars.idx].price',
                },
              },
              type: 'span',
            },
            {
              id: 'btn_reserved_gate',
              label: '保留名',
              on: {
                click: [{ methodName: 'state', type: 'custom' }],
              },
              type: 'button',
            },
            {
              id: 'btn_case_a',
              label: '触发',
              on: {
                click: [
                  {
                    condition: {
                      logic: 'AND',
                      items: [{ field: 'flag', operator: '==', value: true }],
                    },
                    delay: 10,
                    methodName: 'noArg',
                    onError: 'continue',
                    type: 'custom',
                  },
                  { methodName: 'withArg', type: 'custom' },
                  { methodName: 'setVar', type: 'public' },
                  {
                    componentId: 'm_case_a',
                    methodName: 'open',
                    type: 'component',
                  },
                  { methodName: 'GET', type: 'api' },
                ],
              },
              type: 'button',
            },
            {
              id: 'tbl_case_a',
              props: {
                columns: [
                  {
                    customSlot: true,
                    dataIndex: 'op',
                    key: 'op',
                    slotName: 'op',
                    title: '操作',
                  },
                ],
                dataSource: [{ id: 1, name: 'A' }],
              },
              slots: {
                op: [
                  {
                    id: 'row_btn',
                    label: '行按钮',
                    on: {
                      click: [{ methodName: 'noArg', type: 'custom' }],
                    },
                    type: 'button',
                  },
                ],
              },
              type: 'table',
            },
            { id: 'm_case_a', label: '弹窗', type: 'modal' },
          ],
        },
      ],
      vars: {
        count: 0,
        doubled: {
          accessor: {
            getter: {
              type: 'JSFunction',
              value:
                'function getter() { return funcs.double($forms.orderForm?.total); }',
            },
          },
          defaultValue: 0,
        },
        edit: false,
        idx: 0,
        initialTab: 'basic',
        last: '',
      },
    };

    const baseDir = path.resolve(
      process.cwd(),
      'examples/.tmp-codegen-wave2a-gate',
    );
    fs.rmSync(baseDir, { force: true, recursive: true });

    const execAsync = promisify(exec);
    const failures: string[] = [];
    try {
      for (const targetUi of ['antd', 'element-plus'] as const) {
        const dir = path.join(baseDir, `${targetUi}-ts-fmtfalse`);
        const res = await generateProject(schema, {
          format: false,
          lang: 'ts',
          targetUi,
        });
        for (const f of res.files) {
          const full = path.join(dir, f.path, f.fileName);
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, f.fileContent, 'utf8');
        }
        try {
          await execAsync(
            `pnpm exec vue-tsc --noEmit -p "${path.join(dir, 'tsconfig.json')}"`,
            { cwd: process.cwd() },
          );
        } catch (error: any) {
          failures.push(
            `vue-tsc [${targetUi}-ts-fmtfalse]:\n${error.stdout?.toString() || ''}\n${error.stderr?.toString() || ''}`,
          );
        }
        try {
          await execAsync(`pnpm exec vite build "${dir}"`, {
            cwd: process.cwd(),
          });
        } catch (error: any) {
          failures.push(
            `vite build [${targetUi}-ts-fmtfalse]:\n${error.stdout?.toString() || ''}\n${error.stderr?.toString() || ''}`,
          );
        }
      }
    } finally {
      fs.rmSync(baseDir, { force: true, recursive: true });
    }

    expect(failures.join('\n\n')).toBe('');
  }, 90_000);

  it('P1-09: conditionCompiler 与 actionPipelineCompiler 正确编译 $prev / $steps.* / $event（含单步条件声明）', async () => {
    const schema: PageSchema = {
      methods: {
        afterStep: {
          type: 'JSFunction',
          value: 'function afterStep(msg) { return msg; }',
        },
        stepOne: {
          type: 'JSFunction',
          value: 'function stepOne() { return { ok: true, code: 200 }; }',
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'btn_pipe',
              label: '流水线条件',
              on: {
                click: [
                  {
                    id: 's1',
                    methodName: 'stepOne',
                    type: 'custom',
                  },
                  {
                    args: JSON.stringify(['afterPrev']),
                    condition: {
                      logic: 'AND',
                      items: [
                        { field: '$prev.ok', operator: '==', value: true },
                        { field: '$steps.s1.code', operator: '==', value: 200 },
                        {
                          field: '$event.allowed',
                          operator: '==',
                          value: true,
                        },
                      ],
                    },
                    methodName: 'afterStep',
                    type: 'custom',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_single_prev',
              label: '单步条件',
              on: {
                click: [
                  {
                    args: JSON.stringify(['x']),
                    condition: {
                      logic: 'AND',
                      items: [{ field: '$prev', operator: 'notEmpty' }],
                    },
                    methodName: 'afterStep',
                    type: 'custom',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_bracket_step',
              label: '方括号步骤',
              on: {
                click: [
                  {
                    args: JSON.stringify([]),
                    id: 'step-1',
                    methodName: 'firstStep',
                    type: 'custom',
                  },
                  {
                    args: JSON.stringify(['ok']),
                    condition: {
                      logic: 'AND',
                      items: [
                        {
                          field: "$steps['step-1'].ok",
                          operator: '==',
                          value: true,
                        },
                      ],
                    },
                    methodName: 'afterStep',
                    type: 'custom',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_literal_steps',
              label: '字面量steps',
              on: {
                click: [
                  {
                    args: JSON.stringify(['y']),
                    condition: {
                      logic: 'AND',
                      items: [
                        { field: 'mode', operator: '==', value: 'steps' },
                      ],
                    },
                    methodName: 'afterStep',
                    type: 'custom',
                  },
                ],
              },
              type: 'button',
            },
          ],
        },
      ],
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'antd',
    });
    expect(res.sfcContent).toContain('$prev?.ok == true');
    expect(res.sfcContent).toContain('$steps?.s1?.code == 200');
    expect(res.sfcContent).toContain("$steps?.['step-1']?.ok == true");
    expect(res.sfcContent).toContain('$event?.allowed == true');
    expect(res.sfcContent).not.toContain('formData?.$prev');
    expect(res.sfcContent).not.toContain('formData?.$steps');
    expect(res.sfcContent).not.toContain('formData?.$event');
    expect(res.sfcContent).toMatch(/let \$prev(?::\s*unknown)? = undefined;/);
    // 单步条件仅比较字面量 'steps' 时不得误声明 $prev / $steps
    const literalHandlerBlock =
      res.sfcContent.match(
        /async function onBtn_literal_stepsClick[\s\S]*?\n\}/,
      )?.[0] ?? '';
    expect(literalHandlerBlock).not.toContain('let $prev');
    expect(literalHandlerBlock).not.toContain('const $steps');
    expect(validateVueSfc(res.sfcContent, 'CondPipe.vue').errors).toEqual([]);
    // 单步条件引用 $prev 也必须声明 $prev
    const singleHandlerBlock =
      res.sfcContent.match(
        /async function onBtn_single_prevClick[\s\S]*?\n\}/,
      )?.[0] ?? '';
    expect(singleHandlerBlock).toMatch(
      /let \$prev(?::\s*unknown)? = undefined;/,
    );
  });

  it('P1-10: api 动作缺 target 时不复用 args[1] 作为 url 与 body，无有效 URL 时产生告警并跳过', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'btn_url_body',
              label: 'URL+Body',
              on: {
                click: [
                  {
                    args: JSON.stringify(['/api/save', { id: 1 }]),
                    methodName: 'POST',
                    type: 'api',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_body_url',
              label: 'Body+URL',
              on: {
                click: [
                  {
                    args: JSON.stringify([{ id: 2 }, '/api/legacy']),
                    methodName: 'PUT',
                    type: 'api',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_missing_url',
              label: '缺URL',
              on: {
                click: [
                  {
                    args: JSON.stringify([null, { id: 3 }]),
                    methodName: 'POST',
                    type: 'api',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_target_null_second',
              label: 'Target+Null',
              on: {
                click: [
                  {
                    args: JSON.stringify([{ id: 4 }, null]),
                    methodName: 'POST',
                    target: '/api/explicit',
                    type: 'api',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_expr_second_url',
              label: 'Body+ExprURL',
              on: {
                click: [
                  {
                    args: [
                      { id: 5 },
                      { type: 'JSExpression', value: '$vars.endpoint' },
                    ] as any,
                    methodName: 'PATCH',
                    type: 'api',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_both_expr',
              label: 'DualExpr',
              on: {
                click: [
                  {
                    args: [
                      { type: 'JSExpression', value: '$vars.payload' },
                      { type: 'JSExpression', value: '$vars.endpoint' },
                    ] as any,
                    methodName: 'POST',
                    type: 'api',
                  },
                ],
              },
              type: 'button',
            },
          ],
        },
      ],
      vars: { endpoint: '/api/dynamic', payload: { id: 6 } },
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'antd',
    });
    expect(res.sfcContent).toContain(
      'await ctx.request(String("/api/save"), { method: "POST", body: { id: 1 } })',
    );
    expect(res.sfcContent).toContain(
      'await ctx.request(String("/api/legacy"), { method: "PUT", body: { id: 2 } })',
    );
    expect(res.sfcContent).toContain(
      'await ctx.request(String("/api/explicit"), { method: "POST", body: { id: 4 } })',
    );
    expect(res.sfcContent).toContain(
      'await ctx.request(String(vars.endpoint), { method: "PATCH", body: { id: 5 } })',
    );
    expect(res.sfcContent).toContain(
      "const _u = typeof _a0 === 'string' && _a0.trim() !== '' ? _a0 : (typeof _a1 === 'string' && _a1.trim() !== '' ? _a1 : '');",
    );
    expect(res.sfcContent).not.toContain('String({ id: 3 })');
    expect(res.sfcContent).not.toContain('String({ id: 1 })');
    expect(res.diagnostics.some((d) => d.code === 'API_MISSING_URL')).toBe(
      true,
    );
    expect(validateVueSfc(res.sfcContent, 'ApiArgs.vue').errors).toEqual([]);
  });

  it('P1-11: modal props.open/visible/defaultOpen 为 JSExpression 时生成响应式 ref(false) + watch 而非常量 ref(true)', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'm_expr',
              label: '动态弹窗',
              props: {
                open: { type: 'JSExpression', value: '$vars.modalFlag' },
              },
              type: 'modal',
            },
            {
              id: 'm_static',
              label: '静态弹窗',
              props: { defaultOpen: true },
              type: 'modal',
            },
          ],
        },
      ],
      vars: { modalFlag: false },
    };

    for (const targetUi of ['antd', 'element-plus'] as const) {
      const res = await generatePageSfc(schema, {
        format: false,
        lang: 'ts',
        targetUi,
      });
      expect(res.sfcContent).toContain('const m_exprOpen = ref(false);');
      expect(res.sfcContent).toContain('() => Boolean(vars.modalFlag)');
      expect(res.sfcContent).toContain('m_exprOpen.value = next;');
      expect(res.sfcContent).toContain('{ immediate: true }');
      expect(res.sfcContent).toContain('const m_staticOpen = ref(true);');
      expect(
        validateVueSfc(res.sfcContent, `ModalExpr_${targetUi}.vue`).errors,
      ).toEqual([]);
    }
  });

  it('P1-12: Antd modal 正确响应 hideConfirm / hideCancel / showOk / showCancel 与双「关闭」去重', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'm_readonly',
              label: '只读详情',
              props: {
                cancelText: '关闭',
                hideConfirm: true,
                okText: '关闭',
              },
              type: 'modal',
            },
            {
              id: 'm_ok_only',
              label: '仅确认',
              props: { hideCancel: true, okText: '知道了' },
              type: 'modal',
            },
            {
              id: 'm_no_btns',
              label: '无按钮',
              props: { showCancel: false, showOk: false },
              type: 'modal',
            },
            {
              id: 'm_dedupe',
              label: '双关闭自动去重',
              props: { cancelText: '关闭', okText: '关闭' },
              type: 'modal',
            },
            {
              id: 'm_dynamic',
              label: '动态显隐',
              props: {
                hideConfirm: { type: 'JSExpression', value: '$vars.readOnly' },
              },
              type: 'modal',
            },
            {
              id: 'm_expr_text',
              label: '动态文案与取消事件',
              on: {
                cancel: [
                  {
                    args: JSON.stringify(['cancelled']),
                    methodName: 'setVar',
                    type: 'public',
                  },
                ],
              },
              props: {
                cancelText: { type: 'JSExpression', value: '$vars.closeText' },
                hideConfirm: true,
              },
              type: 'modal',
            },
            {
              id: 'm_kebab_text',
              label: '短横线文案',
              props: {
                'cancel-text': '收起',
                'hide-confirm': true,
              },
              type: 'modal',
            },
          ],
        },
      ],
      vars: { closeText: '返回列表', readOnly: true },
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'antd',
    });
    const readonlyBlock =
      res.sfcContent.match(
        /<a-modal[^>]*m_readonlyOpen[\s\S]*?<\/a-modal>/,
      )?.[0] ?? '';
    expect(readonlyBlock).toContain('<template #footer>');
    expect(readonlyBlock.match(/>关闭<\/a-button>/g)).toHaveLength(1);
    expect(readonlyBlock).not.toContain('type="primary"');

    const okOnlyBlock =
      res.sfcContent.match(
        /<a-modal[^>]*m_ok_onlyOpen[\s\S]*?<\/a-modal>/,
      )?.[0] ?? '';
    expect(okOnlyBlock).toContain('<template #footer>');
    expect(okOnlyBlock).toContain('>知道了</a-button>');
    expect(okOnlyBlock).not.toContain('>取消</a-button>');

    const noBtnBlock =
      res.sfcContent.match(
        /<a-modal[^>]*m_no_btnsOpen[\s\S]*?<\/a-modal>/,
      )?.[0] ?? '';
    expect(noBtnBlock).toContain(':footer="null"');

    const dedupeBlock =
      res.sfcContent.match(
        /<a-modal[^>]*m_dedupeOpen[\s\S]*?<\/a-modal>/,
      )?.[0] ?? '';
    expect(dedupeBlock.match(/>关闭<\/a-button>/g)).toHaveLength(1);

    const dynamicBlock =
      res.sfcContent.match(
        /<a-modal[^>]*m_dynamicOpen[\s\S]*?<\/a-modal>/,
      )?.[0] ?? '';
    expect(dynamicBlock).toContain('v-if="!(vars.readOnly)"');

    const exprTextBlock =
      res.sfcContent.match(
        /<a-modal[^>]*m_expr_textOpen[\s\S]*?<\/a-modal>/,
      )?.[0] ?? '';
    expect(exprTextBlock).toContain('{{ vars.closeText }}');
    expect(exprTextBlock).toContain('onM_expr_textCancel($event)');

    const kebabTextBlock =
      res.sfcContent.match(
        /<a-modal[^>]*m_kebab_textOpen[\s\S]*?<\/a-modal>/,
      )?.[0] ?? '';
    expect(kebabTextBlock).toContain('>收起</a-button>');

    expect(
      validateVueSfc(res.sfcContent, 'AntdModalButtons.vue').errors,
    ).toEqual([]);
  });

  it('P1-13: Antd/EP card 与 modal 保留显式空字符串 title/header 且不输出重复属性', async () => {
    const antdSchema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'c_empty',
              label: '内部布局容器',
              props: { title: '' },
              type: 'card',
            },
            {
              id: 'c_null',
              label: '空值回退标题',
              props: { title: null },
              type: 'card',
            },
            {
              id: 'm_empty',
              label: '弹窗默认标题',
              props: { title: '' },
              type: 'modal',
            },
          ],
        },
      ],
    };

    const antdRes = await generatePageSfc(antdSchema, {
      format: false,
      lang: 'ts',
      targetUi: 'antd',
    });
    const cEmpty = antdRes.sfcContent.match(/<a-card[^>]*>/)?.[0] ?? '';
    expect(cEmpty).toBe('<a-card title="">');
    expect(cEmpty.match(/\btitle=/g)).toHaveLength(1);
    expect(antdRes.sfcContent).not.toContain('内部布局容器');
    const cNull =
      antdRes.sfcContent.match(/<a-card[^>]*空值回退标题[^>]*>/)?.[0] ?? '';
    expect(cNull.match(/\btitle=/g)).toHaveLength(1);
    expect(cNull).not.toContain(':title="null"');
    const mEmpty = antdRes.sfcContent.match(/<a-modal[^>]*>/)?.[0] ?? '';
    expect(mEmpty).toContain('title=""');
    expect(mEmpty.match(/\btitle=/g)).toHaveLength(1);
    expect(mEmpty).not.toContain('弹窗默认标题');

    const epSchema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'ep_c_empty',
              label: 'EP内部容器',
              props: { header: '' },
              type: 'card',
            },
            {
              id: 'ep_m_empty',
              label: 'EP默认弹窗',
              props: { title: '' },
              type: 'modal',
            },
          ],
        },
      ],
    };
    const epRes = await generatePageSfc(epSchema, {
      format: false,
      lang: 'ts',
      targetUi: 'element-plus',
    });
    const epCard = epRes.sfcContent.match(/<el-card[^>]*>/)?.[0] ?? '';
    expect(epCard).toContain('header=""');
    expect(epCard.match(/\bheader=/g)).toHaveLength(1);
    expect(epCard).not.toContain('EP内部容器');
    const epModal = epRes.sfcContent.match(/<el-dialog[^>]*>/)?.[0] ?? '';
    expect(epModal).toContain('title=""');
    expect(epModal.match(/\btitle=/g)).toHaveLength(1);
    expect(epModal).not.toContain('EP默认弹窗');
  });

  it('P1-15: Antd/EP table 保留 title/footer/emptyText/expandedRowRender/summary 且 EP 分页带双向绑定与事件', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'tbl_adv',
              props: {
                columns: [{ dataIndex: 'name', key: 'name', title: '名称' }],
                dataSource: [{ id: 1, name: 'A' }],
                emptyText: '暂无记录',
                paginationConfig: {
                  current: 2,
                  pageSize: 20,
                  total: 100,
                },
              },
              slots: {
                emptyText: [
                  { id: 'slot_empty', label: '空态组件', type: 'tag' },
                ],
                expandedRowRender: [
                  {
                    id: 'slot_exp',
                    label: { type: 'JSExpression', value: 'row.name' } as any,
                    type: 'tag',
                  },
                ],
                footer: [{ id: 'slot_footer', label: '表尾', type: 'tag' }],
                summary: [{ id: 'slot_sum', label: '汇总', type: 'tag' }],
                title: [{ id: 'slot_title', label: '表头', type: 'tag' }],
              },
              type: 'table',
            },
            {
              id: 'tbl_empty_prop',
              props: {
                columns: [{ dataIndex: 'name', key: 'name', title: '名称' }],
                dataSource: [],
                emptyText: '自定义空文案',
                pagination: false,
              },
              type: 'table',
            },
          ],
        },
      ],
    };

    const antdRes = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'antd',
    });
    expect(antdRes.sfcContent).toContain('<template #title>');
    expect(antdRes.sfcContent).toContain('<template #footer>');
    expect(antdRes.sfcContent).toContain('<template #emptyText>');
    expect(antdRes.sfcContent).toContain('<template #summary>');
    expect(antdRes.sfcContent).toContain(
      '<template #expandedRowRender="{ record, row = record, index: rowIndex }">',
    );
    expect(antdRes.sfcContent).toContain('自定义空文案');
    expect(
      validateVueSfc(antdRes.sfcContent, 'AntdTableAdv.vue').errors,
    ).toEqual([]);

    const epRes = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'element-plus',
    });
    expect(epRes.sfcContent).toContain('class="aigen-table-title"');
    expect(epRes.sfcContent).toContain('class="aigen-table-footer"');
    expect(epRes.sfcContent).toContain('<template #empty>');
    expect(epRes.sfcContent).toContain('type="expand"');
    expect(epRes.sfcContent).toContain('empty-text="自定义空文案"');
    expect(epRes.sfcContent).toContain(':current-page="tbl_advCurrentPage"');
    expect(epRes.sfcContent).toContain(':page-size="tbl_advPageSize"');
    expect(epRes.sfcContent).toContain(
      '@current-change="onTbl_advCurrentChange"',
    );
    expect(epRes.sfcContent).toContain('@size-change="onTbl_advSizeChange"');
    expect(epRes.sfcContent).toContain('const tbl_advCurrentPage = ref(2);');
    expect(epRes.sfcContent).toContain('const tbl_advPageSize = ref(20);');
    expect(validateVueSfc(epRes.sfcContent, 'EpTableAdv.vue').errors).toEqual(
      [],
    );

    // 运行时挂载验证 EP 分页双向联动（翻页 + 切换每页条数重置第 1 页）
    const epJsRes = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    const { wrapper } = mountJsSfc(epJsRes.sfcContent, {
      'el-pagination': {
        emits: ['current-change', 'size-change'],
        props: ['currentPage', 'pageSize', 'total'],
        template:
          '<div class="stub-pg" :data-page="currentPage" :data-size="pageSize"><button class="next-page" @click="$emit(\'current-change\', 3)">p3</button><button class="resize-50" @click="$emit(\'size-change\', 50)">s50</button></div>',
      },
      'el-table': { template: '<div class="stub-tbl"><slot /></div>' },
      'el-table-column': { template: '<div class="stub-col" />' },
      'el-tag': { template: '<span class="stub-tag"><slot /></span>' },
    });
    const pg = wrapper.find('.stub-pg');
    expect(pg.attributes('data-page')).toBe('2');
    expect(pg.attributes('data-size')).toBe('20');
    await wrapper.find('.next-page').trigger('click');
    await nextTick();
    expect(wrapper.find('.stub-pg').attributes('data-page')).toBe('3');
    await wrapper.find('.resize-50').trigger('click');
    await nextTick();
    expect(wrapper.find('.stub-pg').attributes('data-size')).toBe('50');
    expect(wrapper.find('.stub-pg').attributes('data-page')).toBe('1');
    wrapper.unmount();

    // 运行时挂载验证 Antd modal 自定义 footer @cancel 与单「关闭」按钮
    const modalJsRes = await generatePageSfc(
      {
        methods: {
          onCancelHit: {
            type: 'JSFunction',
            value: 'function onCancelHit() { this.vars.cancelled = true; }',
          },
        },
        schemas: [
          {
            id: 'root',
            type: 'page',
            children: [
              {
                id: 'm_ro',
                label: '详情',
                on: {
                  cancel: [{ methodName: 'onCancelHit', type: 'custom' }],
                },
                props: {
                  cancelText: '关闭',
                  defaultOpen: true,
                  hideConfirm: true,
                  okText: '关闭',
                },
                type: 'modal',
              },
              {
                id: 'cancel_state_tag',
                label: {
                  type: 'JSExpression',
                  value: 'String($vars.cancelled)',
                } as any,
                type: 'tag',
              },
            ],
          },
        ],
        vars: { cancelled: false },
      },
      { format: false, lang: 'js', targetUi: 'antd' },
    );
    const modalMount = mountJsSfc(modalJsRes.sfcContent, {
      'a-modal': {
        emits: ['cancel', 'update:open'],
        props: ['footer', 'open', 'title'],
        template:
          '<div class="stub-modal" :data-open="String(open)"><slot /><div class="stub-footer"><slot name="footer" /></div></div>',
      },
      'a-tag': { template: '<span class="stub-tag"><slot /></span>' },
    });
    const footerButtons = modalMount.wrapper.findAll('.stub-footer button');
    expect(footerButtons).toHaveLength(1);
    expect(footerButtons[0].text()).toBe('关闭');
    expect(modalMount.wrapper.find('.stub-tag').text()).toBe('false');
    await footerButtons[0].trigger('click');
    await nextTick();
    expect(modalMount.wrapper.find('.stub-modal').attributes('data-open')).toBe(
      'false',
    );
    expect(modalMount.wrapper.find('.stub-tag').text()).toBe('true');
    modalMount.wrapper.unmount();
  });
});
