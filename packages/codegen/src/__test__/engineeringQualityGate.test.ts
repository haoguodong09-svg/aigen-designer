import type { ComponentSchema, PageSchema } from '@aigen-designer/types';

import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import * as VueRuntime from 'vue';

import { describe, expect, it, vi } from 'vitest';

import { getFullVirtualFilePath } from '../core/virtualFs';
import { generatePageSfc, generateProject } from '../generate';
import {
  auditGeneratedSfcQuality,
  validateVueSfc,
} from '../validator/sfcValidator';

const SECTION_FLEX_STYLE = {
  alignItems: 'center',
  display: 'flex',
  gap: '12px',
  justifyContent: 'space-between',
};

const STAT_CARD_STYLE = {
  borderRadius: '8px',
  display: 'flex',
  flex: '1',
  flexDirection: 'column',
  gap: '8px',
  padding: '12px',
};

function makeStatCard(
  id: string,
  title: string,
  valueExpression: string,
): ComponentSchema {
  return {
    id,
    props: {
      style: STAT_CARD_STYLE,
      title: '',
    },
    type: 'card',
    children: [
      {
        id: `${id}_value`,
        props: {
          prefix: '',
          suffix: '',
          title,
          value: { type: 'JSExpression', value: valueExpression },
        },
        type: 'statistic',
      },
    ],
  };
}

function makeApprovalPageSchema(): PageSchema {
  return {
    methods: {
      closeApproveModal: {
        type: 'JSFunction',
        value: `function closeApproveModal() {
  this.find('approve_modal').close();
}`,
      },
      closeCreateModal: {
        type: 'JSFunction',
        value: `function closeCreateModal() {
  this.find('create_modal').close();
}`,
      },
      handleQuery: {
        type: 'JSFunction',
        value: `function handleQuery() {
  const data = this.find('query_form').getData();
  this.vars.queryKeyword = String(data.keyword || '').trim();
  this.vars.currentPage = 1;
  this.state.$message?.info('查询条件已应用');
}`,
      },
      initPage: {
        type: 'JSFunction',
        value: `function initPage() {
  this.vars.currentPage = 1;
  this.vars.pageReady = true;
}`,
      },
      onDeleteRow: {
        type: 'JSFunction',
        value: `async function onDeleteRow(row) {
  const ok = await this.$confirm({
    title: '确认删除',
    content: '确认删除申请“' + row.title + '”吗？',
    danger: true,
  });
  if (!ok) return;
  this.vars.approvalList = this.vars.approvalList.filter((item) => item.id !== row.id);
  this.state.$message?.success('删除成功');
}`,
      },
      onSelectionChange: {
        type: 'JSFunction',
        value: `function onSelectionChange(keys, rows) {
  this.vars.selectedRowKeys = [...keys];
  this.vars.selectedRows = [...rows];
}`,
      },
      openApproveModal: {
        type: 'JSFunction',
        value: `function openApproveModal(row) {
  this.vars.currentRow = { ...row };
  this.find('approve_modal').open();
}`,
      },
      openCreateModal: {
        type: 'JSFunction',
        value: `function openCreateModal() {
  this.vars.formMode = 'create';
  this.find('apply_form').resetData();
  this.find('create_modal').open();
}`,
      },
      openDetailModal: {
        type: 'JSFunction',
        value: `function openDetailModal(row) {
  this.vars.currentRow = { ...row };
  this.find('detail_modal').open();
}`,
      },
      openEditModal: {
        type: 'JSFunction',
        value: `function openEditModal(row) {
  this.vars.formMode = 'edit';
  this.vars.currentRow = { ...row };
  const payload = { ...row };
  const form = this.find('apply_form');
  if (form && form.replaceData) {
    form.replaceData(payload);
  } else if (form && form.setData) {
    form.setData(payload);
  }
  this.find('create_modal').open();
}`,
      },
      resetQuery: {
        type: 'JSFunction',
        value: `function resetQuery() {
  this.find('query_form').resetData();
  this.vars.queryKeyword = '';
  this.vars.currentPage = 1;
  this.state.$message?.info('已重置查询条件');
}`,
      },
      submitApply: {
        type: 'JSFunction',
        value: `async function submitApply() {
  var self = this;
  try {
    const form = self.find('apply_form');
    await form.validate();
    const data = form.getData();
    const nextRow = {
      ...data,
      id: self.vars.nextId,
      status: '待审批',
      applyDate: '2024-05-20',
    };
    self.vars.nextId = self.vars.nextId + 1;
    self.vars.approvalList = [...self.vars.approvalList, nextRow];
    self.state.$message?.success('新增申请成功');
    self.find('create_modal').close();
  } catch {
    self.state.$message?.error('提交失败');
  }
}`,
      },
      submitApprove: {
        type: 'JSFunction',
        value: `function submitApprove() {
  const current = this.vars.currentRow;
  this.vars.approvalList = this.vars.approvalList.map((item) =>
    item.id === current.id ? { ...item, status: '已通过' } : item
  );
  this.state.$message?.success('审批已完成');
  this.find('approve_modal').close();
}`,
      },
    },
    reactiveRules: [],
    schemas: [
      {
        id: 'root',
        label: '请求申请审批页',
        on: {
          aigenReady: [
            { id: 'a_ready', methodName: 'initPage', type: 'custom' },
          ],
        },
        type: 'page',
        children: [
          {
            children: [
              makeStatCard('stat_pending_card', '待审批', 'vars.pendingCount'),
              makeStatCard(
                'stat_approved_card',
                '已通过',
                'vars.approvedCount',
              ),
              makeStatCard(
                'stat_rejected_card',
                '已驳回',
                'vars.rejectedCount',
              ),
              makeStatCard('stat_total_card', '申请总额', 'vars.totalAmount'),
            ],
            id: 'stats_row',
            props: { style: SECTION_FLEX_STYLE },
            type: 'div',
          },
          {
            id: 'page_status_text',
            props: {
              text: {
                type: 'JSExpression',
                value: "vars.pageReady ? '页面已初始化' : '初始化中'",
              },
            },
            type: 'text',
          },
          {
            children: [
              {
                field: 'keyword',
                id: 'query_keyword',
                input: true,
                label: '关键字',
                props: {
                  placeholder: '申请标题/申请人',
                  style: { minWidth: '180px' },
                },
                type: 'input',
              },
              {
                id: 'btn_search',
                label: '查询',
                on: {
                  click: [
                    {
                      id: 'a_search',
                      methodName: 'handleQuery',
                      type: 'custom',
                    },
                  ],
                },
                props: { type: 'primary' },
                type: 'button',
              },
              {
                id: 'btn_reset',
                label: '重置',
                on: {
                  click: [
                    { id: 'a_reset', methodName: 'resetQuery', type: 'custom' },
                  ],
                },
                props: { type: 'default' },
                type: 'button',
              },
            ],
            id: 'query_form',
            props: {
              layout: 'inline',
              name: 'queryForm',
              style: SECTION_FLEX_STYLE,
            },
            type: 'form',
          },
          {
            children: [
              {
                id: 'btn_create',
                label: '新增申请',
                on: {
                  click: [
                    {
                      id: 'a_create',
                      methodName: 'openCreateModal',
                      type: 'custom',
                    },
                  ],
                },
                props: { type: 'primary' },
                type: 'button',
              },
            ],
            id: 'toolbar_actions',
            props: {
              style: {
                alignItems: 'center',
                display: 'flex',
                gap: '8px',
                justifyContent: 'flex-end',
              },
            },
            type: 'div',
          },
          {
            children: [
              {
                id: 'approval_table',
                on: {
                  selectionChange: [
                    {
                      id: 'a_selection',
                      methodName: 'onSelectionChange',
                      type: 'custom',
                    },
                  ],
                },
                props: {
                  bordered: true,
                  columns: [
                    {
                      dataIndex: 'title',
                      key: 'title',
                      title: '申请标题',
                      width: 180,
                    },
                    {
                      dataIndex: 'applicant',
                      key: 'applicant',
                      title: '申请人',
                      width: 100,
                    },
                    {
                      customSlot: true,
                      dataIndex: 'amount',
                      key: 'amount',
                      slotName: 'cell_amount',
                      title: '申请金额',
                      width: 160,
                    },
                    {
                      customSlot: true,
                      dataIndex: 'status',
                      key: 'status',
                      slotName: 'cell_status',
                      title: '审批状态',
                      width: 120,
                    },
                    {
                      customSlot: true,
                      key: 'actions',
                      slotName: 'cell_actions',
                      title: '操作',
                      width: 280,
                    },
                  ],
                  dataSource: {
                    type: 'JSExpression',
                    value: 'vars.approvalList',
                  },
                  paginationConfig: {
                    current: {
                      type: 'JSExpression',
                      value: 'vars.currentPage',
                    },
                    pageSize: { type: 'JSExpression', value: 'vars.pageSize' },
                    showSizeChanger: true,
                    total: {
                      type: 'JSExpression',
                      value: 'vars.approvalList.length',
                    },
                  },
                  rowKey: 'id',
                  rowSelectionConfig: {
                    selectedRowKeys: {
                      type: 'JSExpression',
                      value: 'vars.selectedRowKeys',
                    },
                  },
                  rowSelectionEnabled: true,
                  scroll: { x: 900 },
                },
                slots: {
                  cell_actions: [
                    {
                      id: 'btn_row_detail',
                      label: '详情',
                      on: {
                        click: [
                          {
                            args: '[{"type":"JSExpression","value":"row"}]',
                            id: 'a_row_detail',
                            methodName: 'openDetailModal',
                            type: 'custom',
                          },
                        ],
                      },
                      props: { size: 'small', type: 'link' },
                      type: 'button',
                    },
                    {
                      id: 'btn_row_edit',
                      label: '编辑',
                      on: {
                        click: [
                          {
                            args: '["row"]',
                            id: 'a_row_edit',
                            methodName: 'openEditModal',
                            type: 'custom',
                          },
                        ],
                      },
                      props: { size: 'small', type: 'link' },
                      type: 'button',
                    },
                    {
                      id: 'btn_row_approve',
                      label: '审批',
                      on: {
                        click: [
                          {
                            args: '["row"]',
                            id: 'a_row_approve',
                            methodName: 'openApproveModal',
                            type: 'custom',
                          },
                        ],
                      },
                      props: { size: 'small', type: 'link' },
                      type: 'button',
                    },
                    {
                      id: 'btn_row_delete',
                      label: '删除',
                      on: {
                        click: [
                          {
                            args: '["row"]',
                            id: 'a_row_delete',
                            methodName: 'onDeleteRow',
                            type: 'custom',
                          },
                        ],
                      },
                      props: { danger: true, size: 'small', type: 'link' },
                      type: 'button',
                    },
                  ],
                  cell_amount: [
                    {
                      id: 'amount_text',
                      props: {
                        text: {
                          type: 'JSExpression',
                          value:
                            "'¥' + Number(row.amount || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })",
                        },
                      },
                      type: 'text',
                    },
                  ],
                  cell_status: [
                    {
                      id: 'status_tag',
                      label: '状态',
                      props: {
                        color: {
                          type: 'JSExpression',
                          value:
                            "row.status === '已通过' ? 'success' : row.status === '已驳回' ? 'error' : 'processing'",
                        },
                        text: {
                          type: 'JSExpression',
                          value: 'row.status',
                        },
                      },
                      type: 'tag',
                    },
                  ],
                },
                type: 'table',
              },
            ],
            id: 'table_section',
            props: { style: SECTION_FLEX_STYLE },
            type: 'div',
          },
          {
            children: [
              {
                children: [
                  {
                    field: 'title',
                    id: 'apply_title',
                    input: true,
                    label: '申请标题',
                    props: { defaultValue: '新采购申请' },
                    rules: [
                      {
                        message: '请输入申请标题',
                        required: true,
                        trigger: 'blur',
                      },
                    ],
                    type: 'input',
                  },
                  {
                    field: 'applicant',
                    id: 'apply_applicant',
                    input: true,
                    label: '申请人',
                    props: { defaultValue: '赵六' },
                    rules: [
                      {
                        message: '请输入申请人姓名',
                        required: true,
                        trigger: 'blur',
                      },
                    ],
                    type: 'input',
                  },
                  {
                    field: 'amount',
                    id: 'apply_amount',
                    input: true,
                    label: '申请金额',
                    props: { defaultValue: 1200, min: 0 },
                    type: 'number',
                  },
                  {
                    field: 'category',
                    id: 'apply_category',
                    input: true,
                    label: '申请类别',
                    props: {
                      defaultValue: '采购',
                      options: [
                        { label: '采购', value: '采购' },
                        { label: '报销', value: '报销' },
                        { label: '维修', value: '维修' },
                      ],
                    },
                    type: 'select',
                  },
                ],
                id: 'apply_form',
                props: { name: 'applyForm' },
                type: 'form',
              },
            ],
            id: 'create_modal',
            label: '申请表单',
            on: {
              cancel: [
                {
                  id: 'a_create_cancel',
                  methodName: 'closeCreateModal',
                  type: 'custom',
                },
              ],
              ok: [
                {
                  id: 'a_create_ok',
                  methodName: 'submitApply',
                  type: 'custom',
                },
              ],
            },
            props: {
              cancelText: '取消',
              okText: {
                type: 'JSExpression',
                value: "vars.formMode === 'edit' ? '保存修改' : '提交申请'",
              },
              title: {
                type: 'JSExpression',
                value: "vars.formMode === 'edit' ? '编辑申请' : '新增申请'",
              },
            },
            type: 'modal',
          },
          {
            children: [
              {
                id: 'detail_descriptions',
                props: {
                  bordered: true,
                  column: 2,
                  size: 'middle',
                  title: '申请详情',
                  items: [
                    {
                      label: '申请标题',
                      span: 1,
                      value: {
                        type: 'JSExpression',
                        value: 'vars.currentRow?.title || "-"',
                      },
                    },
                    {
                      label: '申请人',
                      span: 1,
                      value: {
                        type: 'JSExpression',
                        value: 'vars.currentRow?.applicant || "-"',
                      },
                    },
                    {
                      label: '申请金额',
                      span: 1,
                      value: {
                        type: 'JSExpression',
                        value: 'vars.currentRow?.amount || 0',
                      },
                    },
                    {
                      label: '审批状态',
                      span: 1,
                      value: {
                        type: 'JSExpression',
                        value: 'vars.currentRow?.status || "-"',
                      },
                    },
                  ],
                },
                type: 'descriptions',
              },
            ],
            id: 'detail_modal',
            label: '申请详情',
            props: {
              cancelText: '关闭',
              footer: false,
              title: '申请详情',
            },
            type: 'modal',
          },
          {
            children: [
              {
                id: 'approve_alert',
                props: {
                  message: {
                    type: 'JSExpression',
                    value:
                      "'正在审批申请：' + (vars.currentRow?.title || '') + '，申请人：' + (vars.currentRow?.applicant || '') + '，金额：¥' + Number(vars.currentRow?.amount || 0)",
                  },
                  showIcon: true,
                  type: 'info',
                },
                type: 'alert',
              },
            ],
            id: 'approve_modal',
            label: '审批申请',
            on: {
              cancel: [
                {
                  id: 'a_approve_cancel',
                  methodName: 'closeApproveModal',
                  type: 'custom',
                },
              ],
              ok: [
                {
                  id: 'a_approve_ok',
                  methodName: 'submitApprove',
                  type: 'custom',
                },
              ],
            },
            props: {
              cancelText: '取消',
              okText: '确认审批',
              title: '审批申请',
            },
            type: 'modal',
          },
        ],
      },
    ],
    vars: {
      approvalList: [
        {
          amount: 1000,
          applicant: '张三',
          applyDate: '2024-05-01',
          category: '采购',
          id: 1,
          status: '待审批',
          title: '采购申请',
        },
        {
          amount: 2500.5,
          applicant: '李四',
          applyDate: '2024-05-02',
          category: '报销',
          id: 2,
          status: '已通过',
          title: '差旅报销',
        },
        {
          amount: 800,
          applicant: '王五',
          applyDate: '2024-05-03',
          category: '维修',
          id: 3,
          status: '已驳回',
          title: '设备维修',
        },
      ],
      approvedCount: {
        accessor: {
          getter: {
            type: 'JSFunction',
            value:
              'function getter() { return vars.approvalList.filter((item) => item.status === "已通过").length; }',
          },
        },
        defaultValue: 0,
      },
      currentPage: 1,
      currentRow: {
        amount: 0,
        applicant: '',
        id: 0,
        status: '',
        title: '',
      },
      formMode: 'create',
      nextId: 4,
      pageReady: false,
      pageSize: 10,
      pendingCount: {
        accessor: {
          getter: {
            type: 'JSFunction',
            value:
              'function getter() { return vars.approvalList.filter((item) => item.status === "待审批").length; }',
          },
        },
        defaultValue: 0,
      },
      queryKeyword: '',
      rejectedCount: {
        accessor: {
          getter: {
            type: 'JSFunction',
            value:
              'function getter() { return vars.approvalList.filter((item) => item.status === "已驳回").length; }',
          },
        },
        defaultValue: 0,
      },
      selectedRowKeys: [],
      selectedRows: [],
      totalAmount: {
        accessor: {
          getter: {
            type: 'JSFunction',
            value:
              'function getter() { return Math.round(vars.approvalList.reduce((sum, item) => sum + Number(item.amount || 0), 0) * 100) / 100; }',
          },
        },
        defaultValue: 0,
      },
    },
  };
}

function assertTier1GoldenSfc(sfcSource: string): void {
  const validation = validateVueSfc(sfcSource, 'ApprovalRequestPage.vue');
  expect(validation.errors).toEqual([]);
  expect(validation.ok).toBe(true);

  const audit = auditGeneratedSfcQuality(sfcSource, { expectTier1: true });
  expect(audit.violations).toEqual([]);
  expect(audit.ok).toBe(true);
  expect(audit.metrics).toEqual({
    computingWatchEffectCount: 0,
    inlineEventWrapperCount: 0,
    inlineHeavyStyleCount: 0,
    nestedTernaryCount: 0,
    overlongTemplateExprCount: 0,
    runtimeBoilerplateCount: 0,
    unusedTopLevelBindings: 0,
  });

  expect(sfcSource).toContain('STATUS_COLOR_MAP');
  expect(sfcSource).toContain('function formatCurrency(');
  expect(sfcSource).not.toContain('ctx.registerComponent');
  expect(sfcSource).not.toContain('ctx.bindMethods');
  expect(sfcSource).not.toContain('usePageContext');
  expect(sfcSource).not.toContain('_computing_');
  expect(sfcSource).not.toContain('queryFormFormData');
  expect(sfcSource).not.toContain('modalRef2');
  expect(sfcSource).not.toContain('(...args) =>');
  expect(sfcSource).not.toContain('=&gt;');
  expect(sfcSource).not.toContain('var self = this');
  expect(sfcSource).not.toContain('title=""');
  expect(sfcSource).not.toContain('prefix=""');
  expect(sfcSource).not.toContain('suffix=""');
  expect(sfcSource).not.toContain('type="default"');
}

function compileAndMountGeneratedAntdSfc(sfcSource: string) {
  const check = validateVueSfc(sfcSource, 'ApprovalRuntime.vue');
  expect(check.errors).toEqual([]);
  expect(check.compiledScript).toBeDefined();
  expect(check.compiledTemplate).toBeDefined();

  const message = {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
  };
  const modalConfirm = vi.fn((options: { onOk?: () => void }) => {
    options.onOk?.();
  });
  const deps = {
    'ant-design-vue': {
      message,
      Modal: { confirm: modalConfirm },
    },
    vue: VueRuntime,
  };

  const rewriteImports = (code: string) =>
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
    `${rewriteImports(check.compiledScript ?? '')}\n${rewriteImports(check.compiledTemplate ?? '')}\n__sfc__.render = render;\nreturn __sfc__;`,
  );

  const wrapper = mount(factory(deps), {
    global: {
      stubs: {
        'a-alert': {
          props: ['message', 'showIcon', 'type'],
          template: '<div class="mock-alert">{{ message }}</div>',
        },
        'a-button': {
          emits: ['click'],
          template:
            '<button type="button" @click="$emit(\'click\', $event)"><slot /></button>',
        },
        'a-card': {
          props: ['title'],
          template:
            '<div class="mock-card"><div class="mock-card-title">{{ title }}</div><slot /></div>',
        },
        'a-descriptions': {
          props: ['column', 'title'],
          template: '<div class="mock-descriptions"><slot /></div>',
        },
        'a-descriptions-item': {
          props: ['label', 'span'],
          template:
            '<div class="mock-desc-item"><span class="mock-desc-label">{{ label }}</span><slot /></div>',
        },
        'a-form': {
          props: ['layout', 'model'],
          template: '<form :data-layout="layout"><slot /></form>',
        },
        'a-form-item': {
          props: ['label', 'name', 'rules'],
          template:
            '<div class="mock-form-item" :data-name="name" :data-label="label"><label>{{ label }}</label><slot /></div>',
        },
        'a-input': {
          emits: ['update:value'],
          props: ['disabled', 'placeholder', 'readonly', 'value'],
          template:
            '<input :value="value" :disabled="disabled" :readonly="readonly" :placeholder="placeholder" @input="$emit(\'update:value\', $event.target.value)" />',
        },
        'a-input-number': {
          emits: ['update:value'],
          props: ['disabled', 'max', 'min', 'value'],
          template:
            '<input type="number" :value="value" :disabled="disabled" @input="$emit(\'update:value\', Number($event.target.value))" />',
        },
        'a-modal': {
          emits: ['cancel', 'ok', 'update:open'],
          props: ['cancelText', 'footer', 'okText', 'open', 'title'],
          template:
            '<div v-if="open" class="mock-modal"><div class="mock-modal-title">{{ title }}</div><slot /><div class="mock-modal-actions"><button type="button" class="mock-modal-cancel" @click="$emit(\'cancel\')">{{ cancelText || \'取消\' }}</button><button type="button" class="mock-modal-ok" @click="$emit(\'ok\')">{{ okText || \'确定\' }}</button></div></div>',
        },
        'a-select': {
          emits: ['update:value'],
          props: ['options', 'placeholder', 'value'],
          template:
            '<select :value="value"><option v-for="o in (options || [])" :key="o.value" :value="o.value">{{ o.label }}</option></select>',
        },
        'a-statistic': {
          props: ['prefix', 'suffix', 'title', 'value'],
          template:
            '<div class="mock-stat"><span class="mock-stat-title">{{ title }}</span><span class="mock-stat-value">{{ prefix }}{{ value }}{{ suffix }}</span></div>',
        },
        'a-table': {
          props: [
            'columns',
            'dataSource',
            'pagination',
            'rowKey',
            'rowSelection',
            'scroll',
          ],
          template:
            '<div class="mock-table"><div v-for="(row, rowIndex) in (dataSource || [])" :key="row[rowKey || \'id\']" class="mock-table-row" :data-row-id="row[rowKey || \'id\']"><template v-for="col in (columns || [])" :key="col.key || col.dataIndex"><slot name="bodyCell" :text="row[col.dataIndex]" :record="row" :row="row" :index="rowIndex" :column="col" /></template></div></div>',
        },
        'a-tag': {
          props: ['color'],
          template:
            '<span class="mock-tag" :data-color="color"><slot /></span>',
        },
      },
    },
  });

  return { message, modalConfirm, wrapper };
}

function readStatMap(wrapper: ReturnType<typeof mount>): Map<string, string> {
  const result = new Map<string, string>();
  for (const stat of wrapper.findAll('.mock-stat')) {
    result.set(
      stat.find('.mock-stat-title').text(),
      stat.find('.mock-stat-value').text(),
    );
  }
  return result;
}

describe('Wave 3 engineering quality gate & approval page golden regression', () => {
  it('Antd + TS/JS 单页 SFC 与 Vite Project 导出全部通过 7 项质量门禁', async () => {
    const schema = makeApprovalPageSchema();
    for (const lang of ['ts', 'js'] as const) {
      const sfcRes = await generatePageSfc(schema, {
        format: false,
        lang,
        pageName: 'ApprovalRequestPage',
        targetUi: 'antd',
      });
      expect(sfcRes.diagnostics.filter((d) => d.level === 'error')).toEqual([]);
      assertTier1GoldenSfc(sfcRes.sfcContent);

      const projectRes = await generateProject(schema, {
        format: false,
        lang,
        pageName: 'ApprovalRequestPage',
        targetUi: 'antd',
      });
      expect(projectRes.diagnostics.filter((d) => d.level === 'error')).toEqual(
        [],
      );
      const entry = projectRes.files.find(
        (file) => getFullVirtualFilePath(file) === projectRes.entryFile,
      );
      expect(entry).toBeTruthy();
      assertTier1GoldenSfc(entry?.fileContent ?? '');

      const projectFileNames = projectRes.files.map(getFullVirtualFilePath);
      expect(projectFileNames).not.toContain(
        'src/composables/usePageContext.ts',
      );
      expect(projectFileNames).not.toContain(
        'src/composables/usePageContext.js',
      );
      expect(
        projectFileNames.some((name) => name.includes('usePageContext')),
      ).toBe(false);
      // 4. flex-box 行内样式已转 class、表格 JSExpression 行参数直连、表单规则按表单合并为对象链式调用
      expect(sfcRes.sfcContent).not.toMatch(/style="[^"]*display:\s*flex/);
      expect(sfcRes.sfcContent).not.toContain('onBtnRowDetailClick');
      expect(sfcRes.sfcContent).not.toContain('onBtnRowEditClick');
      expect(sfcRes.sfcContent).not.toContain('onBtnRowDeleteClick');
      expect(sfcRes.sfcContent).toContain('@click="openDetailModal(row)"');
      expect(sfcRes.sfcContent).toContain('@click="openEditModal(row)"');
      expect(sfcRes.sfcContent).toContain('@click="onDeleteRow(row)"');
      expect(sfcRes.sfcContent).toContain('applyFormRules');
      expect(sfcRes.sfcContent).toContain(':rules="applyFormRules.');
      expect(sfcRes.sfcContent).not.toContain('const applicantRules');
    }
  });

  it('真实 Vue 3 运行时双跑：初始化统计、新增提交与删除确认后列表/指标响应式联动', async () => {
    const generated = await generatePageSfc(makeApprovalPageSchema(), {
      format: false,
      lang: 'js',
      pageName: 'ApprovalRequestPage',
      targetUi: 'antd',
    });
    const { message, modalConfirm, wrapper } = compileAndMountGeneratedAntdSfc(
      generated.sfcContent,
    );
    await flushPromises();
    await nextTick();

    expect(wrapper.text()).toContain('页面已初始化');
    const initialStats = readStatMap(wrapper);
    expect(initialStats.get('待审批')).toBe('1');
    expect(initialStats.get('已通过')).toBe('1');
    expect(initialStats.get('已驳回')).toBe('1');
    expect(initialStats.get('申请总额')).toBe('4300.5');
    expect(wrapper.findAll('.mock-table-row')).toHaveLength(3);

    const addButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('新增申请'));
    expect(addButton).toBeTruthy();
    await addButton?.trigger('click');
    await nextTick();
    expect(wrapper.find('.mock-modal').exists()).toBe(true);

    await wrapper.find('.mock-modal-ok').trigger('click');
    await flushPromises();
    await nextTick();

    expect(wrapper.findAll('.mock-table-row')).toHaveLength(4);
    const afterAddStats = readStatMap(wrapper);
    expect(afterAddStats.get('待审批')).toBe('2');
    expect(afterAddStats.get('已通过')).toBe('1');
    expect(afterAddStats.get('已驳回')).toBe('1');
    expect(afterAddStats.get('申请总额')).toBe('5500.5');
    expect(message.success).toHaveBeenCalledWith('新增申请成功');

    const firstRow = wrapper.find('[data-row-id="1"]');
    expect(firstRow.exists()).toBe(true);
    const deleteButton = firstRow
      .findAll('button')
      .find((button) => button.text().includes('删除'));
    expect(deleteButton).toBeTruthy();
    await deleteButton?.trigger('click');
    await flushPromises();
    await nextTick();

    expect(modalConfirm).toHaveBeenCalledTimes(1);
    expect(wrapper.findAll('.mock-table-row')).toHaveLength(3);
    const afterDeleteStats = readStatMap(wrapper);
    expect(afterDeleteStats.get('待审批')).toBe('1');
    expect(afterDeleteStats.get('已通过')).toBe('1');
    expect(afterDeleteStats.get('已驳回')).toBe('1');
    expect(afterDeleteStats.get('申请总额')).toBe('4500.5');
    expect(message.success).toHaveBeenCalledWith('删除成功');

    wrapper.unmount();
  });

  it('含动态 this.find(targetId) 与 setAttr 时安全回退 Tier 2，纯 getter 仍编译为 computed', async () => {
    const tier2Schema: PageSchema = {
      methods: {
        dynamicFind: {
          type: 'JSFunction',
          value:
            'function dynamicFind(targetId) { return this.find(targetId)?.getValue?.(); }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              field: 'note',
              id: 'dynamic_input',
              input: true,
              label: '动态输入',
              props: { defaultValue: 'hello' },
              type: 'input',
            },
            {
              id: 'btn_dynamic_find',
              label: '动态读取',
              on: {
                click: [
                  {
                    args: '["dynamic_input"]',
                    id: 'a_dynamic_find',
                    methodName: 'dynamicFind',
                    type: 'custom',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_set_attr',
              label: '动态禁用',
              on: {
                click: [
                  {
                    args: '["disabled", true]',
                    componentId: 'dynamic_input',
                    id: 'a_set_attr',
                    methodName: 'setAttr',
                    type: 'component',
                  },
                ],
              },
              type: 'button',
            },
          ],
        },
      ],
      vars: {
        doubleTotal: {
          accessor: {
            getter: {
              type: 'JSFunction',
              value: 'function getter() { return vars.total * 2; }',
            },
          },
          defaultValue: 0,
        },
        locked: false,
        total: 21,
      },
    };

    const result = await generatePageSfc(tier2Schema, {
      format: false,
      lang: 'ts',
      pageName: 'Tier2FallbackPage',
      targetUi: 'antd',
    });
    expect(result.diagnostics.filter((d) => d.level === 'error')).toEqual([]);
    const sfc = result.sfcContent;
    expect(validateVueSfc(sfc, 'Tier2FallbackPage.vue').errors).toEqual([]);
    expect(sfc).toContain('usePageContext');
    expect(sfc).toContain('ctx.registerComponent');
    expect(sfc).toContain('const doubleTotal = computed(');
    expect(sfc).not.toContain('_computing_doubleTotal');
    expect(sfc).not.toContain('_computing_');
  });

  it('P0-1 映射链查表函数对 falsy 值与原型键保持语义正确', async () => {
    const renderLevel = async (level: string): Promise<string> => {
      const schema: PageSchema = {
        methods: {},
        reactiveRules: [],
        schemas: [
          {
            id: 'root',
            type: 'page',
            children: [
              {
                id: 'level_text',
                props: {
                  text: {
                    type: 'JSExpression',
                    value:
                      "vars.level === 'a' ? 0 : vars.level === 'b' ? 1 : 2",
                  },
                },
                type: 'text',
              },
            ],
          },
        ],
        vars: { level },
      };
      const generated = await generatePageSfc(schema, {
        format: false,
        lang: 'js',
        pageName: 'MappingChainPage',
        targetUi: 'antd',
      });
      expect(generated.diagnostics.filter((d) => d.level === 'error')).toEqual(
        [],
      );
      expect(validateVueSfc(generated.sfcContent).errors).toEqual([]);
      const { wrapper } = compileAndMountGeneratedAntdSfc(generated.sfcContent);
      await flushPromises();
      await nextTick();
      const text = wrapper.text().trim();
      wrapper.unmount();
      return text;
    };

    expect(await renderLevel('a')).toBe('0');
    expect(await renderLevel('toString')).toBe('2');
  });

  it('P1-1 对象/数组字面量双单三元不误报且条件嵌套三元正确提升过门禁', async () => {
    const literalSchema: PageSchema = {
      methods: {},
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'object_expr',
              props: {
                text: {
                  type: 'JSExpression',
                  value:
                    "{ color: vars.ok ? 'green' : 'red', size: vars.big ? 16 : 12 }",
                },
              },
              type: 'text',
            },
            {
              id: 'array_expr',
              props: {
                text: {
                  type: 'JSExpression',
                  value: "[vars.x ? 'a' : 'b', vars.y ? 'c' : 'd']",
                },
              },
              type: 'text',
            },
          ],
        },
      ],
      vars: { big: true, ok: true, x: 1, y: 0 },
    };
    const literalSfc = await generatePageSfc(literalSchema, {
      format: false,
      lang: 'js',
      pageName: 'LiteralTernaryPage',
      targetUi: 'antd',
    });
    expect(literalSfc.diagnostics.filter((d) => d.level === 'error')).toEqual(
      [],
    );
    expect(validateVueSfc(literalSfc.sfcContent).errors).toEqual([]);
    const literalAudit = auditGeneratedSfcQuality(literalSfc.sfcContent, {
      expectTier1: true,
    });
    expect(literalAudit.metrics.nestedTernaryCount).toBe(0);
    expect(literalAudit.ok).toBe(true);

    const nestedCondSchema: PageSchema = {
      methods: {},
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'cond_nested_text',
              props: {
                text: {
                  type: 'JSExpression',
                  value: '(vars.a ? vars.b : vars.c) ? vars.d : vars.e',
                },
              },
              type: 'text',
            },
          ],
        },
      ],
      vars: { a: true, b: false, c: true, d: 'yes', e: 'no' },
    };
    const nestedCondSfc = await generatePageSfc(nestedCondSchema, {
      format: false,
      lang: 'js',
      pageName: 'NestedCondTernaryPage',
      targetUi: 'antd',
    });
    expect(
      nestedCondSfc.diagnostics.filter((d) => d.level === 'error'),
    ).toEqual([]);
    const validation = validateVueSfc(nestedCondSfc.sfcContent);
    expect(validation.errors).toEqual([]);
    const nestedAudit = auditGeneratedSfcQuality(nestedCondSfc.sfcContent, {
      expectTier1: true,
    });
    expect(nestedAudit.metrics.nestedTernaryCount).toBe(0);
    expect(nestedAudit.ok).toBe(true);
    expect(nestedCondSfc.sfcContent).toContain('computed(() =>');
  });

  it('P1-4 if 守卫带 else 分支时回退 Tier 2 且生成 SFC 无语法错误', async () => {
    const schema: PageSchema = {
      methods: {
        toggleModal: {
          type: 'JSFunction',
          value: `function toggleModal() {
  if (this.find('modal1').open()) {
    this.find('modal1').close();
  } else {
    this.find('modal1').open();
  }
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
              id: 'btn_toggle',
              label: '切换弹窗',
              on: {
                click: [
                  {
                    id: 'a_toggle',
                    methodName: 'toggleModal',
                    type: 'custom',
                  },
                ],
              },
              type: 'button',
            },
            {
              children: [],
              id: 'modal1',
              label: '切换弹窗',
              props: { title: '切换弹窗' },
              type: 'modal',
            },
          ],
        },
      ],
    };
    const result = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      pageName: 'IfElseGuardPage',
      targetUi: 'antd',
    });
    expect(result.diagnostics.filter((d) => d.level === 'error')).toEqual([]);
    expect(result.sfcContent).toContain('usePageContext');
    const validation = validateVueSfc(result.sfcContent, 'IfElseGuardPage.vue');
    expect(validation.errors).toEqual([]);
    expect(validation.ok).toBe(true);
  });

  it('门禁负向测试：各类故意违规 SFC 均返回 ok=false 与对应 violation code', () => {
    const cases: Array<{
      code: string;
      expectTier1?: boolean;
      sfc: string;
    }> = [
      {
        code: 'NESTED_TERNARY',
        sfc: '<template><div>{{ a ? b : c ? d : e }}</div></template>',
      },
      {
        code: 'INLINE_EVENT_WRAPPER',
        sfc: '<template><button @click="(...args) => handler(...args)">x</button></template>',
      },
      {
        code: 'SFC_PARSE_ERROR',
        sfc: '<template><div class="a" class="b">x</div></template>',
      },
      {
        code: 'COMPUTING_WATCH_EFFECT',
        sfc: `<script setup>
import { watchEffect } from 'vue';
watchEffect(() => {
  if (_computing_total) return;
  _computing_total = true;
});
</script>
<template><div /></template>`,
      },
      {
        code: 'RUNTIME_BOILERPLATE',
        expectTier1: true,
        sfc: `<script setup>
ctx.registerComponent('x');
</script>
<template><div /></template>`,
      },
      {
        code: 'INLINE_HEAVY_STYLE',
        sfc: '<template><div style="width: 100%; color: red; margin: 0">x</div></template>',
      },
      {
        code: 'UNUSED_TOP_LEVEL_BINDING',
        sfc: `<script setup>
const unusedHelper = 1;
</script>
<template><div /></template>`,
      },
    ];
    for (const item of cases) {
      const audit = auditGeneratedSfcQuality(
        item.sfc,
        item.expectTier1 ? { expectTier1: true } : undefined,
      );
      expect(audit.ok).toBe(false);
      expect(audit.violations.map((v) => v.code)).toContain(item.code);
    }

    const duplicatedSinglePropStyle = auditGeneratedSfcQuality(
      '<template><div><span style="width: 100%">a</span><span style="width: 100%">b</span></div></template>',
    );
    expect(duplicatedSinglePropStyle.metrics.inlineHeavyStyleCount).toBe(0);
    expect(duplicatedSinglePropStyle.ok).toBe(true);
  });

  it('生成的 confirmAction 与 replaceFormData 辅助函数保持直白可读（无嵌套三元、无下划线前缀与 !(k in data) 晦涩判断）', async () => {
    const schema: PageSchema = {
      methods: {
        onDelete: {
          type: 'JSFunction',
          value: `async function onDelete() {
  const ok = await this.$confirm({ title: '确认删除', content: '确认删除吗？', danger: true });
  return ok;
}`,
        },
        onEdit: {
          type: 'JSFunction',
          value: `function onEdit(row) {
  const form = this.find('apply_form');
  if (form && form.replaceData) {
    form.replaceData({ applicant: row.applicant });
  }
}`,
        },
      },
      schemas: [
        {
          id: 'page_root',
          props: {},
          type: 'page',
          children: [
            {
              id: 'apply_form',
              props: { layout: 'vertical' },
              type: 'form',
              children: [
                {
                  field: 'applicant',
                  id: 'applicant_input',
                  label: '申请人',
                  props: {
                    name: 'applicant',
                  },
                  type: 'input',
                },
              ],
            },
            {
              id: 'btn_edit',
              label: '编辑',
              on: {
                click: [{ id: 'a_edit', methodName: 'onEdit', type: 'custom' }],
              },
              type: 'button',
            },
            {
              id: 'btn_del',
              label: '删除',
              on: {
                click: [
                  { id: 'a_del', methodName: 'onDelete', type: 'custom' },
                ],
              },
              type: 'button',
            },
          ],
        },
      ],
    };

    const result = await generatePageSfc(schema, {
      format: true,
      lang: 'ts',
      pageName: 'ReadableHelperPage',
      targetUi: 'antd',
    });

    expect(result.sfcContent).toContain('function confirmAction(');
    expect(result.sfcContent).toContain("if (typeof opts === 'string')");
    expect(result.sfcContent).toContain('if (content === undefined)');
    expect(result.sfcContent).not.toContain(
      "typeof opts === 'string'\n      ? content === undefined",
    );
    expect(result.sfcContent).not.toContain(
      "typeof opts === 'string' ? (content === undefined",
    );

    expect(result.sfcContent).toContain('function replaceFormData(');
    expect(result.sfcContent).not.toContain('_replaceFormData');
    expect(result.sfcContent).not.toContain('!(k in ');
    expect(result.sfcContent).toContain('const nextKeys = new Set(');
    expect(result.sfcContent).toContain('if (!nextKeys.has(key))');

    const validation = validateVueSfc(
      result.sfcContent,
      'ReadableHelperPage.vue',
    );
    expect(validation.errors).toEqual([]);
    expect(validation.ok).toBe(true);
  });
});
