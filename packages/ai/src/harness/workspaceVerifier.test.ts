import type { PageSchema } from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import {
  verifyWorkspaceSchema,
  verifyWorkspaceSchemaIssues,
} from './workspaceVerifier';

const noopConfig = () => undefined;

describe('verifyWorkspaceSchema', () => {
  it('检测 node.events 与方法体内幻觉 this.$form / this.$message API', () => {
    const schema = {
      methods: {
        calcLeaveDays: {
          type: 'JSFunction',
          value:
            "function calcLeaveDays() { const form = this.$form('leaveForm'); this.$message.warning('hi'); }",
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              events: {
                change: { type: 'action', value: 'calcLeaveDays' },
              },
              field: 'startTime',
              id: 'field_start_time',
              input: true,
              props: {
                showTime: true,
                type: 'datetime',
              },
              type: 'date',
            },
          ],
        },
      ],
    } as unknown as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(warnings.some((w) => w.includes('this.$form'))).toBe(true);
    expect(warnings.some((w) => w.includes('this.$message'))).toBe(true);
    expect(warnings.some((w) => w.includes('无效的 events 字段'))).toBe(true);
    expect(warnings.some((w) => w.includes('props.type="datetime"'))).toBe(
      true,
    );
  });

  it('校验 node.on 的数组结构、合法动作 type 与 custom methodName 引用', () => {
    const schema = {
      methods: {
        validMethod: {
          type: 'JSFunction',
          value:
            "function validMethod() { return this.find('leave_form')?.getData(); }",
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'btn_bad_array',
              on: {
                click: { methodName: 'validMethod', type: 'custom' },
              },
              type: 'button',
            },
            {
              id: 'btn_bad_type',
              on: {
                click: [{ type: 'action', value: 'validMethod' }],
              },
              type: 'button',
            },
            {
              id: 'btn_missing_method',
              on: {
                click: [{ methodName: 'noSuchMethod', type: 'custom' }],
              },
              type: 'button',
            },
            {
              id: 'leave_form',
              type: 'form',
            },
            {
              id: 'btn_ok',
              on: {
                click: [{ methodName: 'validMethod', type: 'custom' }],
              },
              type: 'button',
            },
          ],
        },
      ],
    } as unknown as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(
      warnings.some((w) => w.includes('btn_bad_array') && w.includes('数组')),
    ).toBe(true);
    expect(
      warnings.some(
        (w) => w.includes('btn_bad_type') && w.includes('无效动作 type'),
      ),
    ).toBe(true);
    expect(
      warnings.some(
        (w) => w.includes('btn_missing_method') && w.includes('noSuchMethod'),
      ),
    ).toBe(true);
    expect(warnings.some((w) => w.includes('btn_ok'))).toBe(false);
    expect(warnings.some((w) => w.includes('validMethod'))).toBe(false);
  });

  it('检测 methods 误用 this.state 读写 pageSchema.vars 及属性误用 {{ }} 插值', () => {
    const schema = {
      methods: {
        calcLeaveDuration: {
          type: 'JSFunction',
          value:
            'function calcLeaveDuration() { this.state.leaveDuration = 33; }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'duration_text',
              label: '请假时长',
              props: {
                text: '{{ state.leaveDuration }}',
              },
              type: 'text',
            },
          ],
        },
      ],
      vars: {
        leaveDuration: 0,
      },
    } as unknown as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(
      warnings.some(
        (w) =>
          w.includes('calcLeaveDuration') &&
          w.includes('this.state') &&
          w.includes('leaveDuration'),
      ),
    ).toBe(true);
    expect(
      warnings.some(
        (w) =>
          w.includes('duration_text') &&
          w.includes('props.text') &&
          w.includes('JSExpression'),
      ),
    ).toBe(true);
  });

  it('检测 methods 中 this.find 误传 props.name 或不存在的节点 id', () => {
    const schema = {
      methods: {
        onSubmit: {
          type: 'JSFunction',
          value:
            'function onSubmit() { this.find("leave_form"); this.find("missing_id"); this.find("form_6n6o69"); }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'form_6n6o69',
              props: { name: 'leave_form' },
              type: 'form',
            },
          ],
        },
      ],
    } as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(
      warnings.some(
        (w) =>
          w.includes('this.find("leave_form")') &&
          w.includes('props.name') &&
          w.includes('form_6n6o69'),
      ),
    ).toBe(true);
    expect(
      warnings.some(
        (w) => w.includes('this.find("missing_id")') && w.includes('未匹配'),
      ),
    ).toBe(true);
    expect(
      warnings.some((w) => w.includes('this.find("form_6n6o69") 未匹配')),
    ).toBe(false);
  });

  it('检测 methods 中误在 this.findInstance(...) 上调用 .getData()/.validate()', () => {
    const schema = {
      methods: {
        onSubmit: {
          type: 'JSFunction',
          value:
            'function onSubmit() { const f = this.findInstance("leaveForm"); return this.findInstance("leaveForm").getData(); }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'leave_form',
              props: { name: 'leaveForm' },
              type: 'form',
            },
          ],
        },
      ],
    } as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(
      warnings.some(
        (w) =>
          w.includes('this.findInstance("leaveForm")') &&
          w.includes('leave_form'),
      ),
    ).toBe(true);
    expect(
      warnings.some(
        (w) => w.includes('findInstance') && w.includes('.getData()'),
      ),
    ).toBe(true);
  });

  it('检测 reactiveRules 非法结构及 this.find(id, "props.name") 参数颠倒', () => {
    const schema = {
      methods: {
        handleSubmit: {
          type: 'JSFunction',
          value:
            'function handleSubmit() { return this.find("customer_form", "props.name"); }',
        },
      },
      reactiveRules: [
        {
          condition: { field: 'customerType', operator: '==', value: '企业' },
          effects: [{ type: 'visible', value: true }],
          id: 'r_bad',
          targetField: 'taxNo',
        },
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'customer_form',
              props: { name: 'customerForm' },
              type: 'form',
              children: [
                { field: 'taxNo', id: 'tax_no', input: true, type: 'input' },
              ],
            },
          ],
        },
      ],
    } as unknown as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(
      warnings.some(
        (w) => w.includes('r_bad') && w.includes('condition 格式非法'),
      ),
    ).toBe(true);
    expect(
      warnings.some((w) => w.includes('r_bad') && w.includes('普通对象')),
    ).toBe(true);
    expect(
      warnings.some(
        (w) =>
          w.includes('this.find("customer_form", "props.name")') &&
          w.includes('节点 id'),
      ),
    ).toBe(true);
  });

  it('检测嵌套 {{ }}、未声明 vars、占位文本、descriptions span、不可达 modal、table 分页无 on.change 与 number 钳制冲突', () => {
    const schema = {
      methods: {},
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'h_default',
              label: '标题',
              props: { text: '标题文本' },
              type: 'heading',
            },
            {
              id: 'desc_bad',
              props: {
                column: 2,
                items: [
                  { label: '订单号', value: '{{ vars.orderNo }}' },
                  {
                    label: '客户',
                    value: {
                      type: 'JSExpression',
                      value: 'vars.missingDetail.customer',
                    },
                  },
                  { label: '地址', span: 3, value: '北京市' },
                ],
              },
              type: 'descriptions',
            },
            {
              id: 'order_table',
              props: {
                columns: [
                  { dataIndex: 'status', key: 'status', title: '状态' },
                ],
                dataSource: [],
                pagination: true,
                paginationConfig: { total: 14 },
              },
              slots: {
                cell_status: [
                  { id: 'tag_static', label: '状态标签', type: 'tag' },
                ],
              },
              type: 'table',
            },
            {
              id: 'work_years',
              input: true,
              props: { max: 60, min: 0 },
              rules: [{ max: 60, message: '0~60', min: 0, type: 'number' }],
              type: 'number',
            },
            {
              id: 'orphan_modal',
              props: {},
              type: 'modal',
            },
          ],
        },
      ],
      vars: {
        orderList: [],
      },
    } as unknown as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(warnings.some((w) => w.includes('h_default'))).toBe(true);
    expect(
      warnings.some(
        (w) => w.includes('desc_bad') && w.includes('items[0].value'),
      ),
    ).toBe(true);
    expect(warnings.some((w) => w.includes('vars.missingDetail'))).toBe(true);
    expect(
      warnings.some((w) => w.includes('desc_bad') && w.includes('span')),
    ).toBe(true);
    expect(
      warnings.some((w) => w.includes('tag_static') && w.includes('状态标签')),
    ).toBe(true);
    expect(
      warnings.some(
        (w) => w.includes('order_table') && w.includes('on.change'),
      ),
    ).toBe(true);
    expect(
      warnings.some((w) => w.includes('work_years') && w.includes('钳制')),
    ).toBe(true);
    expect(
      warnings.some(
        (w) => w.includes('orphan_modal') && w.includes('无法打开'),
      ),
    ).toBe(true);
  });

  it('检测 alert 缺失 props.message/description 以及误将文案放入 children', () => {
    const schema = {
      methods: {},
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'alert_children',
              props: { message: '', type: 'success' },
              type: 'alert',
              children: [
                { id: 'p_msg', props: { text: '提交成功' }, type: 'p' },
              ],
            },
            {
              id: 'alert_empty',
              props: { type: 'info' },
              type: 'alert',
            },
            {
              id: 'alert_ok',
              props: { message: '已保存', type: 'success' },
              type: 'alert',
            },
          ],
        },
      ],
    } as unknown as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(
      warnings.some(
        (w) => w.includes('alert_children') && w.includes('children'),
      ),
    ).toBe(true);
    expect(
      warnings.some(
        (w) =>
          w.includes('alert_empty') &&
          w.includes('props.message') &&
          w.includes('props.description'),
      ),
    ).toBe(true);
    expect(warnings.some((w) => w.includes('alert_ok'))).toBe(false);
  });

  it('检测独立 pagination 参数签名错配与 modal 标题重复', () => {
    const schema = {
      methods: {
        badPageChange: {
          type: 'JSFunction',
          value:
            'function badPageChange(pagination) { this.vars.page = pagination.current || 1; }',
        },
        dualPageChange: {
          type: 'JSFunction',
          value:
            'function dualPageChange(arg, size) { const p = typeof arg === "number" ? arg : arg.current; this.vars.page = p; }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'pag_bad',
              on: {
                change: [{ methodName: 'badPageChange', type: 'custom' }],
              },
              type: 'pagination',
            },
            {
              id: 'pag_ok',
              on: {
                change: [{ methodName: 'dualPageChange', type: 'custom' }],
              },
              type: 'pagination',
            },
            {
              id: 'detail_modal',
              label: '供应商详情',
              props: {
                open: { type: 'JSExpression', value: 'vars.showDetail' },
              },
              type: 'modal',
              children: [
                {
                  id: 'dup_heading',
                  props: { text: '供应商详情' },
                  type: 'heading',
                },
              ],
            },
            {
              id: 'desc_modal',
              label: '客户详情',
              props: { open: { type: 'JSExpression', value: 'vars.showCust' } },
              type: 'modal',
              children: [
                {
                  id: 'dup_desc',
                  props: { column: 1, title: '客户详情', items: [] },
                  type: 'descriptions',
                },
              ],
            },
          ],
        },
      ],
      vars: { page: 1, showCust: false, showDetail: false },
    } as unknown as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(
      warnings.some(
        (w) => w.includes('badPageChange') && w.includes('(page, pageSize)'),
      ),
    ).toBe(true);
    expect(warnings.some((w) => w.includes('dualPageChange'))).toBe(false);
    expect(
      warnings.some(
        (w) => w.includes('detail_modal') && w.includes('标题重复'),
      ),
    ).toBe(true);
    expect(
      warnings.some((w) => w.includes('desc_modal') && w.includes('标题重复')),
    ).toBe(true);
  });

  it('检测 V7-P0-01 表格插槽裸字符串参数、V7-P1-01 查询表单状态断裂与 V7-P2-01 弹窗占位标题', () => {
    const schema = {
      methods: {
        onReset: {
          type: 'JSFunction',
          value:
            'function onReset() { this.vars.keyword = ""; this.vars.statusFilter = ""; }',
        },
        onSearch: {
          type: 'JSFunction',
          value:
            'function onSearch() { return this.vars.keyword && this.vars.statusFilter; }',
        },
        openDetailModal: {
          type: 'JSFunction',
          value: 'function openDetailModal(row) { return row && row.id; }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'query_form',
              props: { layout: 'inline', name: 'queryForm' },
              type: 'form',
              children: [
                { field: 'keyword', id: 'q_kw', input: true, type: 'input' },
                { field: 'status', id: 'q_st', input: true, type: 'select' },
              ],
            },
            {
              id: 'wo_table',
              props: { columns: [], dataSource: [] },
              slots: {
                cell_action: [
                  {
                    id: 'btn_detail',
                    label: '详情',
                    on: {
                      click: [
                        {
                          args: ['row'],
                          methodName: 'openDetailModal',
                          type: 'custom',
                        },
                      ],
                    },
                    type: 'button',
                  },
                  {
                    id: 'btn_ok',
                    label: '编辑',
                    on: {
                      click: [
                        {
                          args: [{ type: 'JSExpression', value: 'row' }],
                          methodName: 'openDetailModal',
                          type: 'custom',
                        },
                      ],
                    },
                    type: 'button',
                  },
                ],
              },
              type: 'table',
            },
            {
              id: 'form_modal',
              label: '模态框',
              props: { open: { type: 'JSExpression', value: 'vars.open' } },
              type: 'modal',
            },
            {
              id: 'dyn_modal',
              label: {
                type: 'JSExpression',
                value: 'vars.mode === "edit" ? "编辑" : "新增"',
              },
              props: { open: { type: 'JSExpression', value: 'vars.open' } },
              type: 'modal',
            },
          ],
        },
      ],
      vars: { keyword: '', mode: 'add', open: false, statusFilter: '' },
    } as unknown as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(
      warnings.some(
        (w) =>
          w.includes('btn_detail') &&
          w.includes('裸字符串 "row"') &&
          w.includes('JSExpression'),
      ),
    ).toBe(true);
    expect(warnings.some((w) => w.includes('btn_ok'))).toBe(false);
    expect(
      warnings.some((w) => w.includes('onSearch') && w.includes('getData()')),
    ).toBe(true);
    expect(
      warnings.some((w) => w.includes('onReset') && w.includes('resetData()')),
    ).toBe(true);
    expect(
      warnings.some(
        (w) => w.includes('form_modal') && w.includes('默认占位 "模态框"'),
      ),
    ).toBe(true);
    expect(warnings.some((w) => w.includes('dyn_modal'))).toBe(false);
  });

  it('检测 Round 8 spell 幻觉字段、变量裸标识符引用、循环依赖及未调用刷新方法', () => {
    const schema = {
      methods: {
        onPageChange: {
          type: 'JSFunction',
          value:
            'function onPageChange(p, ps) { this.vars.page = p; this.vars.pageSize = ps; this.refreshTable(); }',
        },
        onSearch: {
          type: 'JSFunction',
          value: 'function onSearch() { this.vars.page = 1; }',
        },
        refreshTable: {
          type: 'JSFunction',
          value: 'function refreshTable() { this.vars.tableData = []; }',
        },
      },
      reactiveRules: [],
      schemas: [{ id: 'root', type: 'page', children: [] }],
      vars: {
        allData: [{ id: '1' }],
        cycA: { type: 'JSExpression', value: 'vars.cycB + 1' },
        cycB: { type: 'JSExpression', value: 'vars.cycA + 1' },
        filteredData: {
          spell: 'return allData',
          type: 'JSExpression',
          value: 'allData',
        },
        page: 1,
        pageSize: 10,
        tableData: [],
      },
    } as unknown as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(
      warnings.some((w) => w.includes('filteredData') && w.includes('spell')),
    ).toBe(true);
    expect(
      warnings.some(
        (w) => w.includes('filteredData') && w.includes('裸标识符'),
      ),
    ).toBe(true);
    expect(warnings.some((w) => w.includes('循环依赖'))).toBe(true);
    expect(
      warnings.some(
        (w) => w.includes('onSearch') && w.includes('refreshTable()'),
      ),
    ).toBe(true);
    expect(warnings.some((w) => w.includes('onPageChange'))).toBe(false);
  });

  it('为命中的契约告警附带 recommendedSkill 并在文本中推荐 load_skill', () => {
    const schema = {
      methods: {
        badMethod: {
          type: 'JSFunction',
          value: "function badMethod() { this.$form('f1'); }",
        },
      },
      reactiveRules: [
        {
          condition: { field: 'a', operator: '==' },
          effects: [{ type: 'visible' }],
          id: 'r_invalid',
          targetField: 'missing_target',
        },
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            { id: 'fi_1', type: 'form-item' },
            {
              id: 't_1',
              props: { pagination: true, paginationConfig: { total: 20 } },
              type: 'table',
            },
            { id: 'm_1', label: '模态框', props: {}, type: 'modal' },
          ],
        },
      ],
    } as unknown as PageSchema;

    const issues = verifyWorkspaceSchemaIssues(schema, noopConfig);
    const recommended = new Set(issues.map((i) => i.recommendedSkill));
    expect(recommended.has('page-methods-vars')).toBe(true);
    expect(recommended.has('reactive-linkage')).toBe(true);
    expect(recommended.has('form-validation')).toBe(true);
    expect(recommended.has('table-pagination')).toBe(true);
    expect(recommended.has('modal-detail-ui')).toBe(true);

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(
      warnings.some((w) => w.includes("load_skill('page-methods-vars')")),
    ).toBe(true);
    expect(
      warnings.some((w) => w.includes("load_skill('table-pagination')")),
    ).toBe(true);
    expect(
      warnings.some((w) => w.includes("load_skill('form-validation')")),
    ).toBe(true);
    expect(
      warnings.some((w) => w.includes("load_skill('reactive-linkage')")),
    ).toBe(true);
    expect(
      warnings.some((w) => w.includes("load_skill('modal-detail-ui')")),
    ).toBe(true);
  });

  it('检测箭头函数分页签名错配、props.rules 误嵌套、缺失 aigenReady 与受控行选择缺 selectionChange', () => {
    const schema = {
      methods: {
        arrowPageChange: {
          type: 'JSFunction',
          value:
            '(pagination) => { this.vars.page = pagination.current || 1; }',
        },
        constPageChange: {
          type: 'JSFunction',
          value:
            'const constPageChange = (pg, size) => { this.vars.page = pg.pageSize; };',
        },
        initPage: {
          type: 'JSFunction',
          value: 'function initPage() { this.refreshTable(); }',
        },
        refreshTable: {
          type: 'JSFunction',
          value:
            'function refreshTable() { this.vars.tableData = this.vars.allData; }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'p_arrow',
              on: {
                change: [{ methodName: 'arrowPageChange', type: 'custom' }],
              },
              type: 'pagination',
            },
            {
              id: 'p_const',
              on: {
                change: [{ methodName: 'constPageChange', type: 'custom' }],
              },
              type: 'pagination',
            },
            {
              field: 'username',
              id: 'u_input',
              input: true,
              props: {
                rules: [{ message: '必填', required: true }],
              },
              type: 'input',
            },
            {
              id: 'sel_table',
              props: {
                columns: [],
                dataSource: { type: 'JSExpression', value: 'vars.tableData' },
                rowSelectionConfig: {
                  selectedRowKeys: {
                    type: 'JSExpression',
                    value: 'vars.selectedRowKeys',
                  },
                },
                rowSelectionEnabled: true,
              },
              type: 'table',
            },
          ],
        },
      ],
      vars: {
        allData: [{ id: '1' }],
        page: 1,
        selectedRowKeys: [],
        tableData: [],
      },
    } as unknown as PageSchema;

    const issues = verifyWorkspaceSchemaIssues(schema, noopConfig);
    expect(
      issues.some(
        (i) =>
          i.message.includes('arrowPageChange') &&
          i.recommendedSkill === 'table-pagination',
      ),
    ).toBe(true);
    expect(
      issues.some(
        (i) =>
          i.message.includes('constPageChange') &&
          i.recommendedSkill === 'table-pagination',
      ),
    ).toBe(true);
    expect(
      issues.some(
        (i) =>
          i.message.includes('props.rules') &&
          i.recommendedSkill === 'form-validation',
      ),
    ).toBe(true);
    expect(
      issues.some(
        (i) =>
          i.message.includes('root.on.aigenReady') &&
          i.recommendedSkill === 'table-pagination',
      ),
    ).toBe(true);
    expect(
      issues.some(
        (i) =>
          i.message.includes('sel_table') &&
          i.message.includes('on.selectionChange') &&
          i.recommendedSkill === 'table-pagination',
      ),
    ).toBe(true);
  });

  it('当已绑定 root.on.aigenReady 与 table.on.selectionChange 时不误报', () => {
    const schema = {
      methods: {
        initPage: {
          type: 'JSFunction',
          value: 'function initPage() { this.refreshTable(); }',
        },
        onSelectionChange: {
          type: 'JSFunction',
          value:
            'function onSelectionChange(keys) { this.vars.selectedRowKeys = keys; }',
        },
        refreshTable: {
          type: 'JSFunction',
          value:
            'function refreshTable() { this.vars.tableData = this.vars.allData; }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          on: {
            aigenReady: [{ methodName: 'initPage', type: 'custom' }],
          },
          type: 'page',
          children: [
            {
              id: 'ok_table',
              on: {
                selectionChange: [
                  { methodName: 'onSelectionChange', type: 'custom' },
                ],
              },
              props: {
                columns: [],
                dataSource: { type: 'JSExpression', value: 'vars.tableData' },
                rowSelectionConfig: {
                  selectedRowKeys: {
                    type: 'JSExpression',
                    value: 'vars.selectedRowKeys',
                  },
                },
                rowSelectionEnabled: true,
              },
              type: 'table',
            },
          ],
        },
      ],
      vars: {
        allData: [{ id: '1' }],
        selectedRowKeys: [],
        tableData: [],
      },
    } as unknown as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(warnings.some((w) => w.includes('aigenReady'))).toBe(false);
    expect(warnings.some((w) => w.includes('selectionChange'))).toBe(false);
  });

  it('检测 table / tree-table 的 customSlot 列缺失 slots[slotName] 或误放进 node.children', () => {
    const schema = {
      methods: {},
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'bad_table',
              props: {
                columns: [
                  {
                    customSlot: true,
                    dataIndex: 'amount',
                    slotName: 'cell_amount',
                    title: '金额',
                  },
                  {
                    customSlot: true,
                    dataIndex: 'action',
                    slotName: 'cell_action',
                    title: '操作',
                  },
                  {
                    customSlot: true,
                    dataIndex: 'status',
                    slotName: 'cell_status',
                    title: '状态',
                  },
                ],
                dataSource: [],
              },
              slots: {
                cell_status: [
                  {
                    id: 'status_tag',
                    label: { type: 'JSExpression', value: 'row.status' },
                    type: 'tag',
                  },
                ],
              },
              type: 'table',
              children: [
                {
                  id: 'cell_amount',
                  props: {
                    text: { type: 'JSExpression', value: 'row.amount' },
                  },
                  type: 'text',
                },
              ],
            },
            {
              id: 'bad_tree_table',
              props: {
                columns: [
                  {
                    customSlot: true,
                    dataIndex: 'op',
                    slotName: 'cell_op',
                    title: '操作',
                  },
                ],
                dataSource: [],
              },
              type: 'tree-table',
            },
          ],
        },
      ],
    } as unknown as PageSchema;

    const issues = verifyWorkspaceSchemaIssues(schema, noopConfig);
    expect(
      issues.some(
        (i) =>
          i.message.includes('bad_table') &&
          i.message.includes('cell_amount') &&
          i.message.includes('node.children') &&
          i.recommendedSkill === 'table-pagination',
      ),
    ).toBe(true);
    expect(
      issues.some(
        (i) =>
          i.message.includes('bad_table') &&
          i.message.includes('cell_action') &&
          !i.message.includes('node.children') &&
          i.recommendedSkill === 'table-pagination',
      ),
    ).toBe(true);
    expect(
      issues.some(
        (i) =>
          i.message.includes('bad_tree_table') &&
          i.message.includes('cell_op') &&
          i.recommendedSkill === 'table-pagination',
      ),
    ).toBe(true);
    expect(issues.some((i) => i.message.includes('cell_status'))).toBe(false);
  });

  it('检测新增/编辑弹窗表单缺失 resetData()/replaceData()', () => {
    const baseSchema: PageSchema = {
      methods: {
        closeModal: {
          type: 'JSFunction',
          value: 'function closeModal() { this.find("edit_modal").close(); }',
        },
        openCreate: {
          type: 'JSFunction',
          value: 'function openCreate() { this.find("edit_modal").open(); }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              children: [
                {
                  children: [
                    { field: 'name', id: 'f_name', input: true, type: 'input' },
                  ],
                  id: 'edit_form',
                  props: { name: 'editForm' },
                  type: 'form',
                },
              ],
              id: 'edit_modal',
              label: '新增工单',
              type: 'modal',
            },
          ],
        },
      ],
    } as unknown as PageSchema;

    const badIssues = verifyWorkspaceSchemaIssues(baseSchema, noopConfig);
    expect(
      badIssues.some(
        (i) =>
          i.message.includes('edit_modal') &&
          i.message.includes('resetData()') &&
          i.recommendedSkill === 'modal-detail-ui',
      ),
    ).toBe(true);

    const fixedSchema: PageSchema = {
      ...baseSchema,
      methods: {
        ...baseSchema.methods,
        openCreate: {
          type: 'JSFunction',
          value:
            'function openCreate() { this.find("edit_form").resetData(); this.find("edit_modal").open(); }',
        },
      },
    };
    const fixedIssues = verifyWorkspaceSchemaIssues(fixedSchema, noopConfig);
    expect(fixedIssues.some((i) => i.message.includes('resetData()'))).toBe(
      false,
    );
  });

  it('多表单重名 field：独立命名且无裸规则引用时不误报；同作用域或未限定联动规则时告警', () => {
    const cleanScopedSchema = {
      methods: {},
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              children: [
                {
                  field: 'status',
                  id: 'q_status',
                  input: true,
                  type: 'select',
                },
              ],
              id: 'query_form',
              props: { name: 'queryForm' },
              type: 'form',
            },
            {
              children: [
                {
                  field: 'status',
                  id: 'e_status',
                  input: true,
                  type: 'select',
                },
              ],
              id: 'edit_form',
              props: { name: 'editForm' },
              type: 'form',
            },
          ],
        },
      ],
    } as unknown as PageSchema;

    // 独立命名表单且无未限定跨表单联动规则：不应产生误报引发无谓修复轮次
    const cleanIssues = verifyWorkspaceSchemaIssues(
      cleanScopedSchema,
      noopConfig,
    );
    expect(
      cleanIssues.some((i) => i.message.includes('forms.<formName>.status')),
    ).toBe(false);

    // 存在未限定表单作用域的裸字段联动规则：应触发 Contract 11
    const unscopedRuleSchema = {
      ...cleanScopedSchema,
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'status', operator: '==', value: 'paid' }],
          },
          effects: { hidden: false },
          id: 'r_status',
          targetField: 'e_status',
        },
      ],
    } as unknown as PageSchema;
    const ruleIssues = verifyWorkspaceSchemaIssues(
      unscopedRuleSchema,
      noopConfig,
    );
    expect(
      ruleIssues.some(
        (i) =>
          i.message.includes('status') &&
          i.message.includes('forms.<formName>.status') &&
          i.recommendedSkill === 'reactive-linkage',
      ),
    ).toBe(true);

    // 两个未命名表单均落入 default 作用域发生真实冲突：应触发 Contract 11
    const collidingDefaultSchema = {
      methods: {},
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              children: [
                {
                  field: 'orderNo',
                  id: 'q_order',
                  input: true,
                  type: 'input',
                },
              ],
              id: 'query_form',
              props: {},
              type: 'form',
            },
            {
              children: [
                {
                  field: 'orderNo',
                  id: 'e_order',
                  input: true,
                  type: 'input',
                },
              ],
              id: 'edit_form',
              props: {},
              type: 'form',
            },
          ],
        },
      ],
    } as unknown as PageSchema;
    const collisionIssues = verifyWorkspaceSchemaIssues(
      collidingDefaultSchema,
      noopConfig,
    );
    expect(
      collisionIssues.some(
        (i) =>
          i.message.includes('orderNo') &&
          i.message.includes('相同表单作用域名称') &&
          i.recommendedSkill === 'reactive-linkage',
      ),
    ).toBe(true);
  });

  it('检测多效果 reactiveRules 在非自动回退键上缺失显式 elseEffects', () => {
    const schema = {
      methods: {},
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'vip', operator: '==', value: 'yes' }],
          },
          effects: { computedValue: 100, hidden: false },
          id: 'r_ambiguous',
          targetField: 'discount',
        },
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'vip', operator: '==', value: 'yes' }],
          },
          effects: { hidden: false, required: true },
          id: 'r_auto_ok',
          targetField: 'discount',
        },
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'vip', operator: '==', value: 'yes' }],
          },
          effects: { computedValue: 100, hidden: false },
          elseEffects: { computedValue: 0, hidden: true },
          id: 'r_explicit_ok',
          targetField: 'discount',
        },
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            { field: 'vip', id: 'f_vip', input: true, type: 'select' },
            {
              field: 'discount',
              id: 'f_discount',
              input: true,
              type: 'number',
            },
          ],
        },
      ],
    } as unknown as PageSchema;

    const issues = verifyWorkspaceSchemaIssues(schema, noopConfig);
    expect(
      issues.some(
        (i) =>
          i.message.includes('r_ambiguous') &&
          i.message.includes('computedValue') &&
          i.recommendedSkill === 'reactive-linkage',
      ),
    ).toBe(true);
    expect(issues.some((i) => i.message.includes('r_auto_ok'))).toBe(false);
    expect(issues.some((i) => i.message.includes('r_explicit_ok'))).toBe(false);
  });

  it('检测 remove*/delete* 方法修改表格数据但未调用 $confirm', () => {
    const schema = {
      methods: {
        batchDeleteRows: {
          type: 'JSFunction',
          value:
            'function batchDeleteRows() { this.vars.allData = this.vars.allData.filter((r) => !this.vars.selectedRowKeys.includes(r.id)); }',
        },
        removeRowSafe: {
          type: 'JSFunction',
          value:
            'async function removeRowSafe(row) { const ok = await this.$confirm({ title: "确认删除", danger: true }); if (!ok) return; this.vars.allData = this.vars.allData.filter((r) => r.id !== row.id); }',
        },
      },
      reactiveRules: [],
      schemas: [{ id: 'root', type: 'page', children: [] }],
      vars: { allData: [], selectedRowKeys: [] },
    } as unknown as PageSchema;

    const issues = verifyWorkspaceSchemaIssues(schema, noopConfig);
    expect(
      issues.some(
        (i) =>
          i.message.includes('batchDeleteRows') &&
          i.message.includes('$confirm') &&
          i.recommendedSkill === 'page-methods-vars',
      ),
    ).toBe(true);
    expect(issues.some((i) => i.message.includes('removeRowSafe'))).toBe(false);
  });

  it('检测表格插槽内可编辑输入控件缺失 props.value JSExpression 绑定（N2）', () => {
    const schema = {
      methods: {
        onPriceChange: {
          type: 'JSFunction',
          value: 'function onPriceChange() {}',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'detail_table',
              props: {
                columns: [
                  {
                    customSlot: true,
                    dataIndex: 'qty',
                    slotName: 'cell_qty',
                    title: '数量',
                  },
                  {
                    customSlot: true,
                    dataIndex: 'price',
                    slotName: 'cell_price',
                    title: '单价',
                  },
                ],
              },
              slots: {
                cell_price: [
                  {
                    field: 'price',
                    id: 'cell_price_input',
                    input: true,
                    on: {
                      change: [{ methodName: 'onPriceChange', type: 'custom' }],
                    },
                    props: {
                      value: { type: 'JSExpression', value: 'row.price' },
                    },
                    type: 'number',
                  },
                ],
                cell_qty: [
                  {
                    field: 'qty',
                    id: 'cell_qty_input',
                    input: true,
                    props: {},
                    type: 'number',
                  },
                ],
              },
              type: 'table',
            },
          ],
        },
      ],
    } as unknown as PageSchema;

    const issues = verifyWorkspaceSchemaIssues(schema, noopConfig);
    expect(
      issues.some(
        (i) =>
          i.message.includes('cell_qty_input') &&
          i.recommendedSkill === 'table-pagination',
      ),
    ).toBe(true);
    expect(issues.some((i) => i.message.includes('cell_price_input'))).toBe(
      false,
    );
  });

  it('检测实时计算方法 recalcTax 未绑定到任何输入控件 on.change 事件（N1）', () => {
    const baseSchema = {
      methods: {
        recalcTax: {
          type: 'JSFunction',
          value: 'function recalcTax() { this.vars.taxAmount = 100; }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              field: 'amount',
              id: 'pf_amount',
              input: true,
              props: {},
              type: 'number',
            },
          ],
        },
      ],
      vars: { taxAmount: 0 },
    } as unknown as PageSchema;

    const badIssues = verifyWorkspaceSchemaIssues(baseSchema, noopConfig);
    expect(
      badIssues.some(
        (i) =>
          i.message.includes('recalcTax') &&
          i.recommendedSkill === 'page-methods-vars',
      ),
    ).toBe(true);

    const fixedSchema = {
      ...baseSchema,
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              field: 'amount',
              id: 'pf_amount',
              input: true,
              on: {
                change: [{ methodName: 'recalcTax', type: 'custom' }],
              },
              props: {},
              type: 'number',
            },
          ],
        },
      ],
    } as unknown as PageSchema;

    const fixedIssues = verifyWorkspaceSchemaIssues(fixedSchema, noopConfig);
    expect(fixedIssues.some((i) => i.message.includes('recalcTax'))).toBe(
      false,
    );
  });

  it('检测表格插槽内可编辑输入控件已绑定受控值但缺少 on.change 回写事件（R2-02）', () => {
    const missingWritebackSchema = {
      methods: {
        recalcDetailAmounts: {
          type: 'JSFunction',
          value: 'function recalcDetailAmounts() {}',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'detail_table',
              props: {
                columns: [
                  {
                    customSlot: true,
                    dataIndex: 'itemName',
                    slotName: 'cell_itemName',
                    title: '物资名称',
                  },
                ],
                dataSource: { type: 'JSExpression', value: 'vars.detailList' },
              },
              slots: {
                cell_itemName: [
                  {
                    field: 'cell_itemName_input',
                    id: 'cell_itemName_input',
                    input: true,
                    props: {
                      value: { type: 'JSExpression', value: 'row.itemName' },
                    },
                    type: 'input',
                  },
                ],
              },
              type: 'table',
            },
          ],
        },
      ],
      vars: { detailList: [] },
    } as unknown as PageSchema;

    const badIssues = verifyWorkspaceSchemaIssues(
      missingWritebackSchema,
      noopConfig,
    );
    expect(
      badIssues.some(
        (i) =>
          i.message.includes('cell_itemName_input') &&
          i.message.includes('on.change'),
      ),
    ).toBe(true);

    const fixedSchema = {
      ...missingWritebackSchema,
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'detail_table',
              props: {
                columns: [
                  {
                    customSlot: true,
                    dataIndex: 'itemName',
                    slotName: 'cell_itemName',
                    title: '物资名称',
                  },
                ],
                dataSource: { type: 'JSExpression', value: 'vars.detailList' },
              },
              slots: {
                cell_itemName: [
                  {
                    field: 'cell_itemName_input',
                    id: 'cell_itemName_input',
                    input: true,
                    on: {
                      change: [
                        {
                          args: [
                            { type: 'JSExpression', value: 'row.id' },
                            'itemName',
                            { type: 'JSExpression', value: '$event' },
                          ],
                          methodName: 'recalcDetailAmounts',
                          type: 'custom',
                        },
                      ],
                    },
                    props: {
                      value: { type: 'JSExpression', value: 'row.itemName' },
                    },
                    type: 'input',
                  },
                ],
              },
              type: 'table',
            },
          ],
        },
      ],
    } as unknown as PageSchema;

    const fixedIssues = verifyWorkspaceSchemaIssues(fixedSchema, noopConfig);
    expect(
      fixedIssues.some((i) => i.message.includes('cell_itemName_input')),
    ).toBe(false);
  });

  it('检测 R3-O1 动作 args 双重引号参数与 R3-O2 表格 setData 冗余调用', () => {
    const badSchema = {
      methods: {
        updateRow: {
          type: 'JSFunction',
          value: `function updateRow(rowId, field, val) {
            this.find('detailTable').setData(this.vars.detailRows);
          }`,
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'detailTable',
              props: {
                columns: [
                  {
                    customSlot: true,
                    dataIndex: 'qty',
                    slotName: 'cell_qty',
                    title: '数量',
                  },
                ],
                dataSource: { type: 'JSExpression', value: 'vars.detailRows' },
              },
              slots: {
                cell_qty: [
                  {
                    field: 'cell_qty_input',
                    id: 'cell_qty_input',
                    input: true,
                    on: {
                      change: [
                        {
                          args: [
                            { type: 'JSExpression', value: 'row.id' },
                            '"qty"',
                            { type: 'JSExpression', value: '$event' },
                          ],
                          methodName: 'updateRow',
                          type: 'custom',
                        },
                      ],
                    },
                    props: {
                      value: { type: 'JSExpression', value: 'row.qty' },
                    },
                    type: 'number',
                  },
                ],
              },
              type: 'table',
            },
          ],
        },
      ],
      vars: { detailRows: [] },
    } as unknown as PageSchema;

    const issues = verifyWorkspaceSchemaIssues(badSchema, noopConfig);
    expect(
      issues.some(
        (i) =>
          i.message.includes('多余引号包裹') && i.message.includes('"qty"'),
      ),
    ).toBe(true);
    expect(
      issues.some(
        (i) =>
          i.message.includes('table#detailTable') &&
          i.message.includes('.setData()'),
      ),
    ).toBe(true);
  });

  it('检测 R3-B1 含税拆分税额与价税合计重复加税及 mock 税额口径冲突', () => {
    const doubleTaxSchema = {
      methods: {
        normalizeRow: {
          type: 'JSFunction',
          value: `function normalizeRow(row) {
            const amount = Number(row.amount) || 0;
            const taxRate = Number(row.taxRate) || 0;
            const netAmount = taxRate > 0 ? amount / (1 + taxRate / 100) : amount;
            const taxAmount = Math.round((amount - netAmount) * 100) / 100;
            return { ...row, taxAmount };
          }`,
        },
      },
      reactiveRules: [],
      schemas: [{ id: 'root', type: 'page', children: [] }],
      vars: {
        detailRows: [
          { amount: 553, id: '1', taxAmount: 49.77, taxRate: 9 },
          { amount: 680, id: '2', taxAmount: 40.8, taxRate: 6 },
        ],
        grandTotal: {
          accessor: {
            getter: {
              type: 'JSFunction',
              value:
                'function getter() { return Math.round((vars.totalAmount + vars.totalTax) * 100) / 100; }',
            },
          },
          defaultValue: 0,
        },
        totalAmount: 1233,
        totalTax: 90.57,
      },
    } as unknown as PageSchema;

    const issues = verifyWorkspaceSchemaIssues(doubleTaxSchema, noopConfig);
    expect(issues.some((i) => i.message.includes('重复加税'))).toBe(true);
    expect(
      issues.some(
        (i) =>
          i.message.includes('vars.detailRows') &&
          i.message.includes('口径不一致'),
      ),
    ).toBe(true);

    // 口径统一为含税价拆分且 grandTotal = totalAmount 时不再告警
    const consistentSchema = {
      ...doubleTaxSchema,
      vars: {
        detailRows: [
          { amount: 553, id: '1', taxAmount: 45.66, taxRate: 9 },
          { amount: 680, id: '2', taxAmount: 38.49, taxRate: 6 },
        ],
        grandTotal: {
          accessor: {
            getter: {
              type: 'JSFunction',
              value: 'function getter() { return vars.totalAmount; }',
            },
          },
          defaultValue: 0,
        },
        totalAmount: 1233,
        totalTax: 84.15,
      },
    } as unknown as PageSchema;

    const cleanIssues = verifyWorkspaceSchemaIssues(
      consistentSchema,
      noopConfig,
    );
    expect(cleanIssues.some((i) => i.message.includes('重复加税'))).toBe(false);
    expect(cleanIssues.some((i) => i.message.includes('口径不一致'))).toBe(
      false,
    );
  });

  it('零成本检测：弹窗双关闭按钮/双页脚、编辑弹窗嵌套明细表未回填/浅引用、固定列缺宽/scroll.x 与重置未清排序', () => {
    const buggySchema = {
      methods: {
        closeModal: {
          type: 'JSFunction',
          value:
            'function closeModal() { this.vars.editItems.splice(0); this.find("edit_modal").close(); }',
        },
        onReset: {
          type: 'JSFunction',
          value:
            'function onReset() { this.find("query_form").resetData(); this.refreshTable(); }',
        },
        openDetail: {
          type: 'JSFunction',
          value: 'function openDetail() { this.find("detail_modal").open(); }',
        },
        openEdit: {
          type: 'JSFunction',
          value:
            'function openEdit(row) { this.find("edit_form").replaceData(row); this.find("edit_modal").open(); }',
        },
        refreshTable: {
          type: 'JSFunction',
          value:
            'function refreshTable() { this.vars.tableData = this.vars.allData; }',
        },
        submitOrder: {
          type: 'JSFunction',
          value:
            'function submitOrder() { const data = this.find("edit_form").getData(); this.vars.allData = [...this.vars.allData, data]; }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              children: [
                { field: 'keyword', id: 'q_kw', input: true, type: 'input' },
              ],
              id: 'query_form',
              props: { layout: 'inline', name: 'queryForm' },
              type: 'form',
            },
            {
              id: 'order_table',
              props: {
                columns: [
                  {
                    dataIndex: 'orderNo',
                    fixed: 'left',
                    key: 'orderNo',
                    title: '订单号',
                  },
                  {
                    dataIndex: 'amount',
                    key: 'amount',
                    sorter: true,
                    title: '金额',
                  },
                ],
                dataSource: { type: 'JSExpression', value: 'vars.tableData' },
              },
              type: 'table',
            },
            {
              children: [
                {
                  id: 'detail_desc',
                  props: { column: 2, items: [] },
                  type: 'descriptions',
                },
                {
                  children: [
                    { id: 'btn_close', label: '关闭', type: 'button' },
                  ],
                  id: 'detail_footer_bar',
                  type: 'space',
                },
              ],
              id: 'detail_modal',
              label: '订单详情',
              props: { cancelText: '关闭', footer: true, okText: '关闭' },
              type: 'modal',
            },
            {
              children: [
                {
                  children: [
                    {
                      field: 'orderNo',
                      id: 'e_order',
                      input: true,
                      type: 'input',
                    },
                  ],
                  id: 'edit_form',
                  props: { name: 'editForm' },
                  type: 'form',
                },
                {
                  id: 'edit_items_table',
                  props: {
                    columns: [{ dataIndex: 'sku', key: 'sku', title: '商品' }],
                    dataSource: {
                      type: 'JSExpression',
                      value: 'vars.editItems',
                    },
                  },
                  type: 'table',
                },
              ],
              id: 'edit_modal',
              label: '编辑订单',
              props: {},
              type: 'modal',
            },
          ],
        },
      ],
      vars: { allData: [], editItems: [], tableData: [] },
    } as unknown as PageSchema;

    const issues = verifyWorkspaceSchemaIssues(buggySchema, noopConfig);
    expect(issues.some((i) => i.message.includes('未设置明确数值 width'))).toBe(
      true,
    );
    expect(issues.some((i) => i.message.includes('缺少 props.scroll.x'))).toBe(
      true,
    );
    expect(
      issues.some((i) => i.message.includes('okText 与 cancelText 均为')),
    ).toBe(true);
    expect(
      issues.some((i) => i.message.includes('正文末尾放置了关闭/取消按钮')),
    ).toBe(true);
    expect(
      issues.some((i) =>
        i.message.includes('编辑打开方法未回填 this.vars.editItems'),
      ),
    ).toBe(true);
    expect(
      issues.some((i) =>
        i.message.includes('提交方法未读取 this.vars.editItems'),
      ),
    ).toBe(true);
    expect(issues.some((i) => i.message.includes('未清理表格排序状态'))).toBe(
      true,
    );

    // 浅引用检测：直接赋值 row.items 且存在 splice 清空
    const aliasSchema = {
      ...buggySchema,
      methods: {
        ...buggySchema.methods,
        onReset: {
          type: 'JSFunction',
          value:
            'function onReset() { this.find("query_form").resetData(); this.find("order_table").clearSort(); this.refreshTable(); }',
        },
        openEdit: {
          type: 'JSFunction',
          value:
            'function openEdit(row) { this.find("edit_form").replaceData(row); this.vars.editItems = row.items; this.find("edit_modal").open(); }',
        },
        submitOrder: {
          type: 'JSFunction',
          value:
            'function submitOrder() { const data = { ...this.find("edit_form").getData(), items: this.vars.editItems }; this.vars.allData = [...this.vars.allData, data]; }',
        },
      },
    } as unknown as PageSchema;
    const aliasIssues = verifyWorkspaceSchemaIssues(aliasSchema, noopConfig);
    expect(aliasIssues.some((i) => i.message.includes('直接浅引用'))).toBe(
      true,
    );
    expect(
      aliasIssues.some((i) => i.message.includes('未清理表格排序状态')),
    ).toBe(false);

    // P2 #7: 弹窗已显式配置 showOk: false / hideCancel: true / showCancel: false 时不误报双关闭按钮
    const hiddenFooterModalSchema = {
      methods: {
        openDetail: {
          type: 'JSFunction',
          value:
            'function openDetail() { this.find("m_showok").open(); this.find("m_hidecancel").open(); this.find("m_showcancel").open(); }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'm_showok',
              label: '详情1',
              props: { cancelText: '关闭', okText: '关闭', showOk: false },
              type: 'modal',
            },
            {
              id: 'm_hidecancel',
              label: '详情2',
              props: { cancelText: '关闭', hideCancel: true, okText: '关闭' },
              type: 'modal',
            },
            {
              id: 'm_showcancel',
              label: '详情3',
              props: { cancelText: '关闭', okText: '关闭', showCancel: false },
              type: 'modal',
            },
          ],
        },
      ],
      vars: {},
    } as unknown as PageSchema;
    const hiddenIssues = verifyWorkspaceSchemaIssues(
      hiddenFooterModalSchema,
      noopConfig,
    );
    expect(
      hiddenIssues.some((i) => i.message.includes('okText 与 cancelText 均为')),
    ).toBe(false);
  });

  it('检测 pageSchema.vars 中双重引号空串脏值并给出修复建议', () => {
    const schema = {
      methods: {},
      reactiveRules: [],
      schemas: [{ id: 'root', type: 'page', children: [] }],
      vars: {
        emptyOk: '',
        keyword: '""',
        remark: { defaultValue: "''" },
      },
    } as unknown as PageSchema;

    const issues = verifyWorkspaceSchemaIssues(schema, noopConfig);
    const keywordIssue = issues.find(
      (issue) =>
        issue.message.includes('vars.keyword') &&
        issue.message.includes('双重引号'),
    );
    expect(keywordIssue).toBeTruthy();
    expect(keywordIssue?.message).toContain('""');
    expect(keywordIssue?.recommendedSkill).toBe('page-methods-vars');

    const remarkIssue = issues.find(
      (issue) =>
        issue.message.includes('vars.remark') &&
        issue.message.includes('双重引号'),
    );
    expect(remarkIssue).toBeTruthy();

    expect(issues.some((issue) => issue.message.includes('vars.emptyOk'))).toBe(
      false,
    );
  });

  it('检测组件 props 中 JSExpression 嵌套三元且不误报 URL/正则/可选链', () => {
    const schema = {
      methods: {},
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'status_tag',
              label: '状态',
              props: {
                color: {
                  type: 'JSExpression',
                  value:
                    "row.status === '已通过' ? 'success' : row.status === '已驳回' ? 'error' : 'processing'",
                },
              },
              type: 'tag',
            },
            {
              id: 'url_link',
              label: '跳转',
              props: {
                href: {
                  type: 'JSExpression',
                  value: "'https://example.com?a=1&b=2'",
                },
              },
              type: 'link',
            },
            {
              id: 'opt_text',
              label: '用户',
              props: {
                text: {
                  type: 'JSExpression',
                  value: "vars.user?.name ?? 'guest'",
                },
              },
              type: 'text',
            },
            {
              id: 'regex_text',
              label: '编码',
              props: {
                text: {
                  type: 'JSExpression',
                  value: "/a?b/.test(vars.code) ? 'yes' : 'no'",
                },
              },
              type: 'text',
            },
          ],
        },
      ],
      vars: { code: 'ab', user: { name: '张三' } },
    } as unknown as PageSchema;

    const issues = verifyWorkspaceSchemaIssues(schema, noopConfig);
    expect(
      issues.some(
        (issue) =>
          issue.message.includes('status_tag') &&
          issue.message.includes('嵌套三元') &&
          issue.message.includes('映射表'),
      ),
    ).toBe(true);
    expect(
      issues.some(
        (issue) =>
          (issue.message.includes('url_link') ||
            issue.message.includes('opt_text') ||
            issue.message.includes('regex_text')) &&
          issue.message.includes('嵌套三元'),
      ),
    ).toBe(false);
  });

  it('对象/数组字面量内多个单层三元不误报嵌套三元', () => {
    const schema = {
      methods: {},
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'object_ternary',
              props: {
                color: {
                  type: 'JSExpression',
                  value: "{ color: ok ? 'green' : 'red', size: big ? 16 : 12 }",
                },
              },
              type: 'tag',
            },
            {
              id: 'array_ternary',
              props: {
                options: {
                  type: 'JSExpression',
                  value: "[x ? 'a' : 'b', y ? 'c' : 'd']",
                },
              },
              type: 'select',
            },
          ],
        },
      ],
      vars: { big: false, ok: true, x: 1, y: 2 },
    } as unknown as PageSchema;

    const issues = verifyWorkspaceSchemaIssues(schema, noopConfig);
    expect(
      issues.some(
        (issue) =>
          issue.message.includes('嵌套三元') &&
          (issue.message.includes('object_ternary') ||
            issue.message.includes('array_ternary')),
      ),
    ).toBe(false);
  });

  it('深度嵌套括号表达式毫秒级安全完成且不抛错', () => {
    const deepParens = `${'('.repeat(1000)}x${')'.repeat(1000)}`;
    const deepTernary = `${'('.repeat(600)}x ? 'a' : 'b'${')'.repeat(600)}`;
    const schema = {
      methods: {},
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'deep_parens',
              props: {
                text: { type: 'JSExpression', value: deepParens },
              },
              type: 'text',
            },
            {
              id: 'deep_ternary',
              props: {
                text: { type: 'JSExpression', value: deepTernary },
              },
              type: 'text',
            },
          ],
        },
      ],
      vars: { x: 1 },
    } as unknown as PageSchema;

    const startedAt = Date.now();
    const issues = verifyWorkspaceSchemaIssues(schema, noopConfig);
    const elapsed = Date.now() - startedAt;
    expect(elapsed).toBeLessThan(1000);
    expect(issues.some((issue) => issue.message.includes('嵌套三元'))).toBe(
      false,
    );
  });
});
