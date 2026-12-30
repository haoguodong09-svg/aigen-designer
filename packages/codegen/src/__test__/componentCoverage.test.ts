import type {
  CodegenLang,
  CodegenMode,
  CodegenTargetUi,
  ComponentSchema,
  PageSchema,
} from '@aigen-designer/types';

import { createPluginManager } from '@aigen-designer/manager';
import { describe, expect, it } from 'vitest';

import { ANTD_COMPONENT_TYPES } from '../adapters/antd';
import { BUILTIN_COMPONENT_TYPES } from '../adapters/builtin';
import { ELEMENT_PLUS_NATIVE_TYPES } from '../adapters/elementPlus';
import { escapeAttr } from '../core/naming';
import { generateCode, generatePageSfc, generateProject } from '../generate';
import { validateVueSfc } from '../validator/sfcValidator';

function makeSampleNode(type: string, idx: number): ComponentSchema {
  const id = `${type.replaceAll('-', '_')}_${idx}`;
  switch (type) {
    case 'breadcrumb': {
      return {
        id,
        props: { items: [{ href: '#/', title: '首页' }, { title: '列表' }] },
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
        field: `field_${id}`,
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
        field: `field_${id}`,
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
            id: `${id}_ci1`,
            type: 'collapse-item',
            label: '面板1',
            children: [],
          },
        ],
      };
    }
    case 'date':
    case 'date-picker': {
      return {
        field: `field_${id}`,
        id,
        input: true,
        label: '日期范围',
        props: { type: 'daterange', valueFormat: 'YYYY-MM-DD' },
        type,
      };
    }
    case 'descriptions': {
      return {
        id,
        props: {
          title: '详情',
          items: [
            { label: '姓名', value: '张三' },
            {
              label: '状态',
              value: { type: 'JSExpression', value: 'vars.status' },
            },
          ],
        },
        type,
      };
    }
    case 'form': {
      return {
        id,
        props: { layout: 'horizontal', name: `form_${idx}` },
        type: 'form',
        children: [
          {
            id: `${id}_input`,
            type: 'input',
            field: 'nested.username',
            input: true,
            label: '用户名',
            props: { placeholder: '请输入用户名' },
            rules: [{ message: '请输入用户名', required: true }],
          },
        ],
      };
    }
    case 'form-item': {
      return {
        field: 'extraField',
        id,
        label: '扩展项',
        type: 'form-item',
        children: [{ id: `${id}_span`, type: 'span', props: { text: '内容' } }],
      };
    }
    case 'modal': {
      return {
        id,
        label: '编辑弹窗',
        props: { cancelText: '取消', okText: '保存', width: '560px' },
        slots: { footer: [] }, // 空数组 slot 必须跳过，不生成空 <template #footer>
        type: 'modal',
        children: [{ id: `${id}_p`, type: 'p', props: { text: '弹窗内容' } }],
      };
    }
    case 'page': {
      return { id, type: 'page', children: [] };
    }
    case 'row': {
      return {
        id,
        props: { gutter: 12 },
        type: 'row',
        children: [
          { id: `${id}_col1`, type: 'col', props: { span: 12 }, children: [] },
        ],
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
          items: [{ description: '说明', title: '步骤1' }],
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
            { dataIndex: 'name', key: 'name', sorter: true, title: '名称' },
            {
              customSlot: true,
              dataIndex: 'action',
              key: 'action',
              slotName: 'cell_action',
              title: '操作',
            },
          ],
          dataSource: [
            {
              id: '1',
              name: '研发中心',
              children: [{ id: '1-1', name: '前端组' }],
            },
          ],
          paginationConfig: { pageSize: 10, total: 20 },
          rowKey: 'id',
          rowSelectionEnabled: true,
          ...(type === 'tree-table'
            ? { defaultExpandAllRows: true, childrenColumnName: 'children' }
            : {}),
        },
        slots: {
          cell_action: [
            {
              id: `${id}_act_btn`,
              label: '查看',
              props: {
                size: 'small',
                text: { type: 'JSExpression', value: 'row.name' },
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
        props: { defaultValue: '标签1' },
        type: 'tabs',
        children: [
          { id: `${id}_tp1`, type: 'tab-pane', label: '标签1', children: [] },
          { id: `${id}_tp2`, type: 'tab-pane', label: '标签2', children: [] },
        ],
      };
    }
    case 'tree': {
      return {
        id,
        props: {
          treeData: [{ key: '0-0', title: '根节点' }],
        },
        type,
      };
    }
    default: {
      return {
        id,
        label: `组件_${type}`,
        props: {},
        type,
      };
    }
  }
}

describe('Full component coverage (Builtin 13 + EP 28 + Antd 43) & @vue/compiler-sfc gate', () => {
  it('covers all real setupAntd/setupElementPlus registrations + Builtin 13 with zero fallback warnings', async () => {
    const pmAntd = createPluginManager();
    const { setupAntd } = await import('@aigen-designer/antd');
    setupAntd(pmAntd);
    const realAntdTypes = [
      ...new Set(pmAntd.component.baseComponentTypes),
    ].sort();

    const pmEp = createPluginManager();
    const { setupElementPlus } = await import('@aigen-designer/element-plus');
    setupElementPlus(pmEp);
    const realEpTypes = [...new Set(pmEp.component.baseComponentTypes)].sort();

    expect(BUILTIN_COMPONENT_TYPES).toHaveLength(13);
    expect(realEpTypes).toHaveLength(28);
    expect(realAntdTypes).toHaveLength(43);
    expect([...ELEMENT_PLUS_NATIVE_TYPES].sort()).toEqual(realEpTypes);
    expect([...ANTD_COMPONENT_TYPES].sort()).toEqual(realAntdTypes);

    const allUniqueTypes = [
      ...new Set([
        ...BUILTIN_COMPONENT_TYPES.filter((t) => t !== 'page'),
        ...realAntdTypes,
        ...realEpTypes,
      ]),
    ];

    const fullSchema: PageSchema = {
      css: '.custom-card { padding: 12px; }',
      schemas: [
        {
          id: 'root_page',
          type: 'page',
          children: allUniqueTypes.map((t, idx) => makeSampleNode(t, idx)),
        },
      ],
      vars: { status: '进行中' },
    };

    const matrix: Array<{
      lang: CodegenLang;
      mode: CodegenMode;
      targetUi: CodegenTargetUi;
    }> = [
      { lang: 'ts', mode: 'project', targetUi: 'element-plus' },
      { lang: 'js', mode: 'project', targetUi: 'element-plus' },
      { lang: 'ts', mode: 'sfc', targetUi: 'element-plus' },
      { lang: 'js', mode: 'sfc', targetUi: 'element-plus' },
      { lang: 'ts', mode: 'project', targetUi: 'antd' },
      { lang: 'js', mode: 'project', targetUi: 'antd' },
      { lang: 'ts', mode: 'sfc', targetUi: 'antd' },
      { lang: 'js', mode: 'sfc', targetUi: 'antd' },
    ];

    for (const combo of matrix) {
      const res = await generateCode(fullSchema, {
        ...combo,
        format: false,
      });

      // 不应存在未知组件降级警告
      const unknownFallbacks = res.diagnostics.filter(
        (d) => d.code === 'UNKNOWN_COMPONENT_FALLBACK',
      );
      expect(unknownFallbacks).toEqual([]);

      // 校验产物零 @aigen-designer 依赖、零 window.eval、零冗余 defineProps/defineEmits 导入
      for (const file of res.files) {
        expect(file.fileContent).not.toContain('@aigen-designer/');
        expect(file.fileContent).not.toContain('window.eval');
        expect(file.fileContent).not.toMatch(
          /import\s+\{[^}]*\bdefine(?:Props|Emits)\b[^}]*\}\s+from\s+['"]vue['"]/,
        );

        // 对所有 .vue 文件执行 @vue/compiler-sfc 严格解析 + 脚本/模板编译门禁
        if (file.fileName.endsWith('.vue')) {
          const check = validateVueSfc(file.fileContent, file.fileName);
          expect(
            check.errors,
            `SFC compile failed for ${combo.targetUi}/${combo.lang}/${combo.mode}/${file.fileName}`,
          ).toEqual([]);
          expect(check.ok).toBe(true);
        }
      }

      // 空数组 slots: { footer: [] } 不应生成空 <template #footer></template>
      const entry = res.files.find((f) => f.fileName === 'GeneratedPage.vue');
      expect(entry).toBeDefined();
      expect(entry?.fileContent).not.toContain('<template #footer></template>');
    }
  }, 60_000);

  it('handles heavy components (Antd ColorPicker & Upload) per Project vs SFC strategy', async () => {
    const heavySchema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'cp1',
              type: 'color-picker',
              field: 'themeColor',
              input: true,
              label: '主题色',
            },
            {
              id: 'up1',
              type: 'upload-image',
              field: 'avatar',
              input: true,
              label: '头像',
              props: { action: '/api/upload', maxCount: 2 },
            },
          ],
        },
      ],
    };

    // 工程模式：抽离 ColorPicker.vue & UploadField.vue 到 src/components/
    const projectRes = await generateProject(heavySchema, {
      format: false,
      lang: 'ts',
      targetUi: 'antd',
    });
    const filePaths = projectRes.files.map((f) =>
      f.path ? `${f.path}/${f.fileName}` : f.fileName,
    );
    expect(filePaths).toContain('src/components/ColorPicker.vue');
    expect(filePaths).toContain('src/components/UploadField.vue');
    expect(filePaths).not.toContain('src/composables/usePageContext.ts');

    // 单页 SFC 模式：ColorPicker 降级 <input type="color">，Upload 内联 fileList，且均输出明确诊断 warning
    const sfcRes = await generatePageSfc(heavySchema, {
      format: false,
      lang: 'ts',
      targetUi: 'antd',
    });
    expect(sfcRes.files).toHaveLength(1);
    expect(sfcRes.sfcContent).toContain('type="color"');
    expect(sfcRes.sfcContent).toContain('_parseUploadUrls');
    expect(
      sfcRes.diagnostics.some(
        (d) =>
          d.code === 'ANTD_COLOR_PICKER_SFC_DOWNGRADE' && d.level === 'warning',
      ),
    ).toBe(true);
    expect(
      sfcRes.diagnostics.some(
        (d) => d.code === 'UPLOAD_SFC_INLINE' && d.level === 'warning',
      ),
    ).toBe(true);
    expect(validateVueSfc(sfcRes.sfcContent).ok).toBe(true);
  });

  it('supports ComponentConfigModel.codegen extension protocol (declarative & custom render)', async () => {
    const pm = createPluginManager();
    pm.component.register({
      bindModel: 'modelValue',
      codegen: {
        imports: [{ named: ['RichEditor'], source: 'my-rich-editor' }],
        packages: { 'my-rich-editor': '^2.1.0' },
        propMap: { editorHeight: 'height' },
        tag: 'RichEditor',
      },
      component: 'div',
      config: {},
      defaultSchema: { type: 'my-rich-editor' },
    });

    pm.component.register({
      codegen: {
        render: (input, api) => {
          api.addImport('dayjs', { default: 'dayjs' });
          return `<div class="custom-clock">{{ dayjs().format('YYYY-MM-DD') }} - ${input.node.label || ''}</div>`;
        },
      },
      component: 'div',
      config: {},
      defaultSchema: { type: 'my-clock' },
    });

    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'ed1',
              type: 'my-rich-editor',
              field: 'content',
              input: true,
              label: '正文',
              props: { editorHeight: '300px' },
            },
            {
              id: 'clk1',
              type: 'my-clock',
              label: '当前日期',
            },
          ],
        },
      ],
    };

    const res = await generateProject(schema, {
      format: false,
      lang: 'ts',
      pluginManager: pm,
      targetUi: 'element-plus',
    });

    const pageFile = res.files.find((f) => f.fileName === 'GeneratedPage.vue');
    expect(pageFile).toBeDefined();
    expect(pageFile?.fileContent).toContain(
      "import { RichEditor } from 'my-rich-editor'",
    );
    expect(pageFile?.fileContent).toContain("import dayjs from 'dayjs'");
    expect(pageFile?.fileContent).toContain('height="300px"');
    expect(pageFile?.fileContent).toContain('custom-clock');

    const pkgFile = res.files.find((f) => f.fileName === 'package.json');
    expect(pkgFile).toBeDefined();
    const pkg = JSON.parse(pkgFile?.fileContent ?? '{}');
    expect(pkg.dependencies['my-rich-editor']).toBe('^2.1.0');
    expect(pkg.dependencies.dayjs).toBe('^1.11.13');
    expect(validateVueSfc(pageFile?.fileContent ?? '').ok).toBe(true);
  });

  it('respects scopedCss toggle (default unscoped, optional scoped with diagnostic hint)', async () => {
    const schema: PageSchema = {
      css: '.hero-title { color: red; }',
      schemas: [{ id: 'p1', type: 'page', children: [] }],
    };

    const defaultRes = await generatePageSfc(schema, { format: false });
    expect(defaultRes.sfcContent).toContain('<style>\n.hero-title');
    expect(defaultRes.sfcContent).not.toContain('<style scoped>');

    const scopedRes = await generatePageSfc(schema, {
      format: false,
      scopedCss: true,
    });
    expect(scopedRes.sfcContent).toContain('<style scoped>\n.hero-title');
    expect(
      scopedRes.diagnostics.some((d) => d.code === 'SCOPED_CSS_ENABLED'),
    ).toBe(true);
  });

  it('supports controlled expression props as readonly one-way binding (no v-model)', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'p1',
          type: 'page',
          children: [
            {
              id: 'inp_ro',
              type: 'input',
              field: 'roField',
              input: true,
              label: '受控输入',
              props: {
                modelValue: {
                  type: 'JSExpression',
                  value: 'vars.computedName',
                },
              },
            },
          ],
        },
      ],
      vars: { computedName: '只读值' },
    };

    const res = await generatePageSfc(schema, {
      format: false,
      targetUi: 'element-plus',
    });
    expect(res.sfcContent).toContain(':model-value="vars.computedName"');
    expect(res.sfcContent).not.toContain('v-model="formData.roField"');
    expect(validateVueSfc(res.sfcContent).ok).toBe(true);
  });

  it('compiles JSExpression and Formula node.label safely across modal/form-item/tab-pane/card and hardens escapeAttr', async () => {
    expect(escapeAttr('a<b>"c&d')).toBe('a&lt;b&gt;&quot;c&amp;d');
    expect(escapeAttr(null as unknown as string)).toBe('');
    expect(escapeAttr(undefined as unknown as string)).toBe('');
    expect(escapeAttr(123 as unknown as string)).toBe('123');
    expect(
      escapeAttr({
        type: 'JSExpression',
        value: 'vars.x',
      } as unknown as string),
    ).toBe('');
    expect(escapeAttr((() => 1) as unknown as string)).toBe('');
    expect(escapeAttr(Symbol('x') as unknown as string)).toBe('');

    const schema: PageSchema = {
      methods: {
        updateDynLabel: {
          type: 'JSFunction',
          value:
            "function updateDynLabel() { this.find('fi_dyn')?.setAttr('label', '动态覆盖'); }",
        },
      },
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'vars.formMode', operator: '==', value: 'edit' }],
          },
          effects: { required: true },
          elseEffects: { required: false },
          id: 'r_req',
          targetField: 'exprInput',
        },
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'vars.formMode', operator: '==', value: 'edit' }],
          },
          effects: { required: true },
          elseEffects: { required: false },
          id: 'r_req_bad',
          targetField: 'badObjInput',
        },
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'orderModal',
              label: {
                type: 'JSExpression',
                value: "vars.formMode === 'edit' ? '编辑工单' : '新增工单'",
              } as unknown as string,
              props: { width: '560px' },
              type: 'modal',
              children: [
                {
                  id: 'dyn_card',
                  label: {
                    type: 'JSExpression',
                    value: "'卡片:' + vars.formMode",
                  } as unknown as string,
                  type: 'card',
                  children: [
                    {
                      field: 'exprField',
                      id: 'fi_expr',
                      label: {
                        type: 'JSExpression',
                        value: "vars.formMode === 'edit' ? '原单号' : '新单号'",
                      } as unknown as string,
                      type: 'form-item',
                      children: [
                        { id: 'fi_expr_in', type: 'input', props: {} },
                      ],
                    },
                    {
                      field: 'dynField',
                      id: 'fi_dyn',
                      label: {
                        type: 'JSExpression',
                        value: "vars.formMode + '标签'",
                      } as unknown as string,
                      type: 'form-item',
                      children: [{ id: 'fi_dyn_in', type: 'input', props: {} }],
                    },
                    {
                      field: 'exprInput',
                      id: 'expr_input',
                      input: true,
                      label: {
                        type: 'JSExpression',
                        value: "vars.formMode === 'edit' ? '变更原因' : '备注'",
                      } as unknown as string,
                      type: 'input',
                    },
                    {
                      field: 'badObjInput',
                      id: 'bad_obj_input',
                      input: true,
                      label: { foo: 'bar' } as unknown as string,
                      type: 'input',
                    },
                    {
                      field: 'fiEmptyPropLabel',
                      id: 'fi_empty_prop_label',
                      label: {
                        type: 'JSExpression',
                        value: "'空propLabel兜底'",
                      } as unknown as string,
                      props: { label: '' },
                      type: 'form-item',
                      children: [{ id: 'fi_epl_in', type: 'input', props: {} }],
                    },
                    {
                      id: 'bad_obj_btn',
                      label: { foo: 'bar' } as unknown as string,
                      type: 'button',
                    },
                  ],
                },
                {
                  id: 'col_expr',
                  type: 'collapse',
                  children: [
                    {
                      id: 'ci_expr',
                      label: {
                        type: 'JSExpression',
                        value: "'折叠:' + vars.count",
                      } as unknown as string,
                      props: {
                        name: {
                          type: 'JSExpression',
                          value: "'panel_' + vars.count",
                        },
                      },
                      type: 'collapse-item',
                      children: [],
                    },
                  ],
                },
                {
                  id: 'empty_label_tabs',
                  type: 'tabs',
                  children: [
                    {
                      id: 'tp_empty',
                      label: '',
                      type: 'tab-pane',
                      children: [],
                    },
                    {
                      id: 'tp_ep_empty_props',
                      label: '有标题',
                      props: { label: '', name: '' },
                      type: 'tab-pane',
                      children: [],
                    },
                  ],
                },
                {
                  id: 'expr_name_tabs',
                  type: 'tabs',
                  children: [
                    {
                      id: 'tp_expr_name',
                      label: '标签A',
                      props: {
                        name: {
                          type: 'JSExpression',
                          value: "'k_' + vars.count",
                        },
                      },
                      type: 'tab-pane',
                      children: [],
                    },
                  ],
                },
                {
                  id: 'dyn_tabs',
                  type: 'tabs',
                  children: [
                    {
                      id: 'tp_expr',
                      label: {
                        type: 'JSExpression',
                        value: "'订单(' + vars.count + ')'",
                      } as unknown as string,
                      type: 'tab-pane',
                      children: [],
                    },
                    {
                      id: 'tp_prop_tab',
                      label: '静态标签',
                      props: {
                        name: 'prop_tab',
                        tab: {
                          type: 'JSExpression',
                          value: "'明细(' + vars.count + ')'",
                        },
                      },
                      type: 'tab-pane',
                      children: [],
                    },
                    {
                      id: 'tp_formula',
                      label: {
                        __isExpression__: true,
                        content: 'IF($vars.count > 0, "有数据", "空")',
                      } as unknown as string,
                      type: 'tab-pane',
                      children: [],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      vars: { count: 2, formMode: 'edit' },
    };

    for (const targetUi of ['antd', 'element-plus'] as const) {
      const res = await generatePageSfc(schema, {
        format: false,
        lang: 'ts',
        targetUi,
      });
      expect(
        res.diagnostics.filter((d) => d.level === 'error'),
        `unexpected errors for ${targetUi}`,
      ).toEqual([]);
      expect(res.sfcContent).not.toContain('[object Object]');
      expect(res.sfcContent).not.toContain('{"type":"JSExpression"');
      expect(res.sfcContent).toContain(':title="orderModalTitle"');
      expect(res.sfcContent).toContain(
        'const orderModalTitle = computed(() => {',
      );
      expect(res.sfcContent).toContain("return '编辑工单';");
      expect(res.sfcContent).toContain("return '新增工单';");
      expect(res.sfcContent).toContain(
        ":label=\"vars.formMode === 'edit' ? '原单号' : '新单号'\"",
      );
      expect(res.sfcContent).toContain('ref("tp_expr")');
      expect(res.sfcContent).toContain('ref("tp_empty")');
      expect(res.sfcContent).toContain("ref('k_' + vars.count)");
      const varsBindingIndex = res.sfcContent.indexOf('vars } = ctx');
      expect(varsBindingIndex).toBeGreaterThan(-1);
      expect(res.sfcContent.indexOf("ref('k_' + vars.count)")).toBeGreaterThan(
        varsBindingIndex,
      );
      expect(res.sfcContent).toContain('请输入exprInput');
      expect(res.sfcContent).toContain('请输入badObjInput');
      expect(res.sfcContent).not.toContain('label="" :label=');
      if (targetUi === 'antd') {
        expect(res.sfcContent).toContain(':title="\'卡片:\' + vars.formMode"');
        expect(res.sfcContent).toContain(':tab="tpExprTab"');
        expect(res.sfcContent).toContain(':tab="tpPropTabTab"');
        expect(res.sfcContent).toContain(
          "const tpExprTab = computed(() => ('订单(' + vars.count + ')'));",
        );
        expect(res.sfcContent).toContain(
          "const tpPropTabTab = computed(() => ('明细(' + vars.count + ')'));",
        );
        expect(res.sfcContent).toContain('key="tp_expr"');
        expect(res.sfcContent).toContain('key="tp_formula"');
        expect(res.sfcContent).toContain(':key="\'panel_\' + vars.count"');
        expect(res.sfcContent).not.toContain(":name=\"'panel_'");
        expect(res.sfcContent).toContain(':tab="tpFormulaTab"');
        expect(res.sfcContent).toContain(
          'const tpFormulaTab = computed(() => {',
        );
        expect(res.sfcContent).toContain('有数据');
        const propTabMatches = res.sfcContent.match(/:?tab="[^"]*"/g) ?? [];
        const detailTabs = propTabMatches.filter(
          (m) => m.includes('明细') || m.includes('tpPropTabTab'),
        );
        expect(detailTabs).toHaveLength(1);
      } else {
        expect(res.sfcContent).toContain(':header="\'卡片:\' + vars.formMode"');
        expect(res.sfcContent).toContain(':label="tpExprLabel"');
        expect(res.sfcContent).toContain(':label="tpPropTabLabel"');
        expect(res.sfcContent).toContain(
          "const tpExprLabel = computed(() => ('订单(' + vars.count + ')'));",
        );
        expect(res.sfcContent).toContain(
          "const tpPropTabLabel = computed(() => ('明细(' + vars.count + ')'));",
        );
        expect(res.sfcContent).toContain('name="tp_expr"');
        expect(res.sfcContent).toContain('name="tp_formula"');
        expect(res.sfcContent).toContain(':name="\'panel_\' + vars.count"');
        expect(res.sfcContent).toContain('name="tp_empty"');
        expect(res.sfcContent).toContain('label="有标题" name="有标题"');
        expect(res.sfcContent).toContain(':label="tpFormulaLabel"');
        expect(res.sfcContent).toContain(
          'const tpFormulaLabel = computed(() => {',
        );
        expect(res.sfcContent).toContain('有数据');
      }
      expect(validateVueSfc(res.sfcContent).errors).toEqual([]);
    }
  });

  it('supports canonical number/date/time and legacy input-number/date-picker/time-picker identically', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              field: 'qty',
              id: 'qty_num',
              input: true,
              label: '数量',
              props: { defaultValue: 5, min: 1 },
              type: 'number',
            },
            {
              field: 'zeroQty',
              id: 'zero_qty_num',
              input: true,
              label: '零数量',
              props: { defaultValue: 0 },
              type: 'number',
            },
            {
              field: 'negMin',
              id: 'neg_min_num',
              input: true,
              label: '负下限',
              props: { min: -5 },
              type: 'number',
            },
            {
              field: 'badMin',
              id: 'bad_min_num',
              input: true,
              label: '非法下限',
              props: { min: 'abc' },
              type: 'number',
            },
            {
              field: 'amount',
              id: 'amt_num',
              input: true,
              label: '金额',
              props: { min: 10 },
              type: 'number',
            },
            {
              field: 'legacyQty',
              id: 'legacy_num',
              input: true,
              label: '旧数量',
              props: { min: 2 },
              type: 'input-number',
            },
            {
              field: 'orderDate',
              id: 'order_date',
              input: true,
              label: '日期',
              props: { type: 'date' },
              type: 'date',
            },
            {
              field: 'legacyDate',
              id: 'legacy_date',
              input: true,
              label: '旧日期',
              props: { type: 'daterange' },
              type: 'date-picker',
            },
            {
              field: 'orderTime',
              id: 'order_time',
              input: true,
              label: '时间',
              type: 'time',
            },
            {
              field: 'legacyTime',
              id: 'legacy_time',
              input: true,
              label: '旧时间',
              type: 'time-picker',
            },
          ],
        },
      ],
    };

    for (const targetUi of ['antd', 'element-plus'] as const) {
      for (const lang of ['ts', 'js'] as const) {
        const res = await generatePageSfc(schema, {
          format: false,
          lang,
          targetUi,
        });
        expect(
          res.diagnostics.filter(
            (d) => d.code === 'UNKNOWN_COMPONENT_FALLBACK',
          ),
        ).toEqual([]);
        expect(res.sfcContent).toContain('qty: 5');
        expect(res.sfcContent).toContain('zeroQty: 0');
        expect(res.sfcContent).toContain('negMin: -5');
        expect(res.sfcContent).toContain('badMin: 0');
        expect(res.sfcContent).not.toContain('badMin: NaN');
        expect(res.sfcContent).toContain('amount: 10');
        expect(res.sfcContent).toContain('legacyQty: 2');
        const prefix = targetUi === 'antd' ? 'a' : 'el';
        expect(res.sfcContent).toContain(`<${prefix}-input-number`);
        expect(res.sfcContent).toContain(`<${prefix}-date-picker`);
        expect(res.sfcContent).toContain(`<${prefix}-time-picker`);
        expect(validateVueSfc(res.sfcContent).errors).toEqual([]);
      }
    }
  });
});
