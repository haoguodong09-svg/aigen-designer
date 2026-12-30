import type { PageSchema } from '@aigen-designer/types';

import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import * as VueRuntime from 'vue';

import { createPluginManager } from '@aigen-designer/manager';
import { describe, expect, it, vi } from 'vitest';

import { detectTargetUi } from '../core/codeGenerator';
import { generatePageSfc, generateProject } from '../generate';
import { validateVueSfc } from '../validator/sfcValidator';

function mountGeneratedJsSfc(sfcSource: string) {
  const check = validateVueSfc(sfcSource, 'EdgePage.vue');
  expect(check.errors).toEqual([]);

  const deps = {
    'element-plus': {
      ElMessage: {
        error: vi.fn(),
        info: vi.fn(),
        success: vi.fn(),
        warning: vi.fn(),
      },
      ElMessageBox: {
        confirm: vi.fn().mockResolvedValue('confirm'),
      },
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
        'el-button': {
          emits: ['click'],
          props: ['disabled', 'type'],
          template:
            '<button type="button" :data-type="type" :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>',
        },
        'el-form': {
          props: ['model'],
          template: '<form><slot /></form>',
        },
        'el-form-item': {
          props: ['label', 'prop', 'rules'],
          template: '<div :data-prop="prop"><slot /></div>',
        },
        'el-input': {
          emits: ['update:modelValue'],
          props: ['disabled', 'modelValue', 'placeholder'],
          template:
            '<input :value="modelValue" :disabled="disabled" :placeholder="placeholder" @input="$emit(\'update:modelValue\', $event.target.value)" />',
        },
      },
    },
  });

  return { deps, wrapper };
}

describe('Edge cases, async action pipelines, multi-forms, accessors & diagnostics', () => {
  it('handles empty schema gracefully in both SFC and Project modes', async () => {
    const empty: PageSchema = { schemas: [] };
    const sfcRes = await generatePageSfc(empty, { format: false });
    expect(validateVueSfc(sfcRes.sfcContent).ok).toBe(true);
    expect(sfcRes.meta.componentCount).toBe(0);

    const projRes = await generateProject(empty, { format: false, lang: 'js' });
    expect(projRes.files.some((f) => f.fileName === 'package.json')).toBe(true);
    expect(projRes.files.some((f) => f.fileName === 'jsconfig.json')).toBe(
      true,
    );
    expect(projRes.files.some((f) => f.fileName === 'vite.config.js')).toBe(
      true,
    );
    expect(projRes.files.some((f) => f.fileName === 'usePageContext.js')).toBe(
      true,
    );
  });

  it('executes async action pipeline ($prev, $steps, condition, onError:continue, delay, component setAttr)', async () => {
    vi.useFakeTimers();

    const schema: PageSchema = {
      methods: {
        stepDelayed: {
          type: 'JSFunction',
          value: `function stepDelayed() { this.vars.log = this.vars.log + '|delayed'; }`,
        },
        stepFail: {
          type: 'JSFunction',
          value: `function stepFail() { throw new Error('expected-err'); }`,
        },
        stepOne: {
          type: 'JSFunction',
          value: `async function stepOne() { return 40; }`,
        },
        stepRecord: {
          type: 'JSFunction',
          value: `function stepRecord(val) { this.vars.log = 'res:' + val; }`,
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'target_input',
              type: 'input',
              field: 'note',
              input: true,
              label: '备注',
            },
            {
              id: 'run_btn',
              type: 'button',
              label: '执行管道',
              on: {
                click: [
                  { id: 's1', methodName: 'stepOne', type: 'custom' },
                  {
                    args: '["SHOULD_NOT_RUN"]',
                    condition: {
                      logic: 'AND',
                      items: [
                        { field: 'note', operator: '==', value: 'never' },
                      ],
                    },
                    id: 's_skip',
                    methodName: 'stepRecord',
                    type: 'custom',
                  },
                  {
                    id: 's_err',
                    methodName: 'stepFail',
                    onError: 'continue',
                    type: 'custom',
                  },
                  {
                    args: JSON.stringify([
                      { __isExpression__: true, content: '$steps.s1 + 2' },
                    ]),
                    id: 's_rec',
                    methodName: 'stepRecord',
                    type: 'custom',
                  },
                  {
                    args: '["placeholder", "已动态更新"]',
                    componentId: 'target_input',
                    id: 's_attr',
                    methodName: 'setAttr',
                    type: 'component',
                  },
                  {
                    delay: 150,
                    id: 's_delay',
                    methodName: 'stepDelayed',
                    type: 'custom',
                  },
                ],
              },
            },
            {
              id: 'log_out',
              type: 'span',
              props: { text: { type: 'JSExpression', value: 'vars.log' } },
            },
          ],
        },
      ],
      vars: { log: '' },
    };

    const consoleErrSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    const { wrapper } = mountGeneratedJsSfc(res.sfcContent);
    await wrapper.find('button').trigger('click');
    await Promise.resolve();
    await nextTick();

    // $steps.s1 (40) + 2 = 42, skipped s_skip, survived s_err (onError: continue), updated placeholder via setAttr
    expect(wrapper.text()).toContain('res:42');
    expect(wrapper.find('input').attributes('placeholder')).toBe('已动态更新');

    // 非阻塞 delay=150ms 到期后追加 |delayed
    vi.advanceTimersByTime(160);
    await Promise.resolve();
    await nextTick();
    expect(wrapper.text()).toContain('res:42|delayed');

    wrapper.unmount();
    consoleErrSpy.mockRestore();
    vi.useRealTimers();
  });

  it('supports vars getter/setter accessors, named forms, and dot-path field skeletons at runtime', async () => {
    const schema: PageSchema = {
      methods: {
        applyNegativePrice: {
          type: 'JSFunction',
          value: `function applyNegativePrice() {
            this.vars.price = -50;
            this.find('profileForm').setData({ city: '上海' });
          }`,
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'profile_form',
              type: 'form',
              props: { name: 'profileForm' },
              children: [
                {
                  id: 'city_input',
                  type: 'input',
                  field: 'user.address.city',
                  input: true,
                  label: '城市',
                  props: { defaultValue: '北京' },
                },
              ],
            },
            {
              id: 'out_span',
              type: 'span',
              props: {
                text: {
                  type: 'JSExpression',
                  value:
                    // eslint-disable-next-line no-template-curly-in-string
                    "`raw=${vars._rawPrice},disc=${vars.discounted},city=${forms.profileForm.user.address.city},extra=${forms.profileForm.city || ''}`",
                },
              },
            },
            {
              id: 'act_btn',
              type: 'button',
              label: '测试',
              on: {
                click: [
                  {
                    id: 'a1',
                    methodName: 'applyNegativePrice',
                    type: 'custom',
                  },
                ],
              },
            },
          ],
        },
      ],
      vars: {
        _rawPrice: 100,
        discounted: {
          accessor: {
            getter: {
              type: 'JSFunction',
              value: `function getDiscounted() { return this.vars._rawPrice * 0.8; }`,
            },
          },
          defaultValue: 80,
        },
        price: {
          accessor: {
            setter: {
              type: 'JSFunction',
              value: `function setPrice(val) { this.vars._rawPrice = Math.max(0, Number(val) || 0); }`,
            },
          },
          defaultValue: 100,
        },
      },
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    const { wrapper } = mountGeneratedJsSfc(res.sfcContent);
    await nextTick();

    expect(wrapper.text()).toContain('raw=100,disc=80,city=北京,extra=');

    await wrapper.find('button').trigger('click');
    await nextTick();
    // setter 将 -50 钳制为 0，getter 同步将 discounted 重算为 0，named form setData 生效
    expect(wrapper.text()).toContain('raw=0,disc=0,city=北京,extra=上海');

    wrapper.unmount();
  });

  it('handles multi-rule reactiveRules priority, legacy links migration, and diagnostic warnings gracefully', async () => {
    const schema: PageSchema = {
      methods: {
        'bad-method-name': { type: 'JSFunction', value: 'function x() {}' },
        checkCustom: {
          type: 'JSFunction',
          value: 'function checkCustom(v) { return v !== "bad"; }',
        },
      },
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'mode', operator: '==', value: 'lock' }],
          },
          effects: { disabled: true },
          id: 'r1',
          targetField: 'target',
        },
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'override', operator: '==', value: 'yes' }],
          },
          effects: { disabled: false },
          id: 'r2',
          targetField: 'target',
        },
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'unknown_1',
              type: 'some-unknown-widget',
              label: '未知组件',
            },
            {
              id: 'target_inp',
              type: 'input',
              field: 'target',
              input: true,
              label: '目标',
              rules: [{ message: '非法值', validator: 'checkCustom' }],
              on: {
                change: [
                  {
                    args: '{invalid json',
                    id: 'bad_args',
                    methodName: 'checkCustom',
                    type: 'custom',
                  },
                ],
              },
            },
          ],
        },
      ],
      vars: {
        a: { type: 'JSExpression', value: 'vars.b + 1' },
        b: { type: 'JSExpression', value: 'vars.a + 1' },
      },
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'element-plus',
    });

    const codes = res.diagnostics.map((d) => d.code);
    expect(codes).toContain('VARS_CYCLE_DEPENDENCY');
    expect(codes).toContain('INVALID_METHOD_NAME');
    expect(codes).toContain('UNKNOWN_COMPONENT_FALLBACK');
    expect(codes).toContain('INVALID_ACTION_ARGS_JSON');
    expect(validateVueSfc(res.sfcContent).ok).toBe(true);
  });

  it('auto-detects uiLibrary written by setupElementPlus / setupAntd', async () => {
    const pmEp = createPluginManager();
    const { setupElementPlus } = await import('@aigen-designer/element-plus');
    setupElementPlus(pmEp);
    expect(pmEp.global.uiLibrary).toBe('element-plus');
    expect(detectTargetUi(pmEp)).toBe('element-plus');

    const pmAntd = createPluginManager();
    const { setupAntd } = await import('@aigen-designer/antd');
    setupAntd(pmAntd);
    expect(pmAntd.global.uiLibrary).toBe('antd');
    expect(detectTargetUi(pmAntd)).toBe('antd');
  }, 20_000);

  it('handles malformed el-table columns, slotName edge cases, and paginationConfig safely', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'tbl_malformed_cols',
              type: 'table',
              props: {
                columns: [
                  null,
                  undefined,
                  42,
                  'bad',
                  ['nested'],
                  {
                    columnType: 'index',
                    title: '序号',
                    width: '60" data-x="1',
                  },
                  { dataIndex: 'name', title: '名称' },
                  { customSlot: true },
                  { key: 'num_slot', slotName: 123, title: '数字插槽' },
                ],
                paginationConfig: true,
              },
              slots: {
                '123': [
                  {
                    id: 'slot_num_btn',
                    props: { text: '数字' },
                    type: 'button',
                  },
                ],
                cell_undefined: [
                  {
                    id: 'slot_undef_btn',
                    props: { text: '不应命中' },
                    type: 'button',
                  },
                ],
              },
            },
            {
              id: 'tbl_pg_expr',
              type: 'table',
              props: {
                columns: [{ dataIndex: 'id', title: 'ID' }],
                paginationConfig: {
                  pageSize: { type: 'JSExpression', value: 'state.pageSize' },
                  total: 100,
                },
              },
            },
            {
              id: 'tbl_pg_invalid',
              type: 'table',
              props: {
                columns: [{ dataIndex: 'id', title: 'ID' }],
                paginationConfig: {
                  pageSize: 'abc',
                  total: 50,
                },
              },
            },
            {
              id: 'tbl_pg_str_num',
              type: 'table',
              props: {
                columns: [{ dataIndex: 'id', title: 'ID' }],
                paginationConfig: {
                  pageSize: '20',
                  total: 40,
                },
              },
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

    expect(res.sfcContent).toContain('width="60&quot; data-x=&quot;1"');
    expect(res.sfcContent).toContain('prop="name"');
    expect(res.sfcContent).toContain('数字');
    expect(res.sfcContent).not.toContain('不应命中');
    // paginationConfig: true should not emit <el-pagination>
    const paginationCount = (res.sfcContent.match(/<el-pagination\b/g) ?? [])
      .length;
    expect(paginationCount).toBe(3);
    // Expression pageSize compiles cleanly to a reactive ref + immediate watch instead of :page-size="NaN"
    expect(res.sfcContent).toContain('const tbl_pg_exprPageSize = ref(10);');
    expect(res.sfcContent).toContain('() => state.pageSize');
    expect(res.sfcContent).toContain(':page-size="tbl_pg_exprPageSize"');
    expect(res.sfcContent).toContain(':current-page="tbl_pg_exprCurrentPage"');
    expect(res.sfcContent).toContain(
      '@current-change="onTbl_pg_exprCurrentChange"',
    );
    expect(res.sfcContent).toContain('@size-change="onTbl_pg_exprSizeChange"');
    expect(res.sfcContent).not.toContain(':page-size="NaN"');
    // Numeric string pageSize initializes the reactive ref to the numeric value
    expect(res.sfcContent).toContain('const tbl_pg_str_numPageSize = ref(20);');
    expect(res.sfcContent).toContain(':page-size="tbl_pg_str_numPageSize"');
    expect(validateVueSfc(res.sfcContent).ok).toBe(true);
  });

  it('handles malformed a-table columns and non-string slotName safely', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'antd_tbl_malformed',
              type: 'table',
              props: {
                columns: [
                  null,
                  undefined,
                  42,
                  'bad',
                  ['nested'],
                  { dataIndex: 'name', title: '名称' },
                  { key: 'num_slot', slotName: 123, title: '数字插槽' },
                  { key: 'proto_slot', slotName: 'toString', title: '原型键' },
                  { customSlot: true, title: '默认插槽' },
                ],
              },
              slots: {
                '123': [
                  {
                    id: 'antd_slot_num_btn',
                    props: { text: '数字' },
                    type: 'button',
                  },
                ],
                cell_col_3: [
                  {
                    id: 'antd_slot_default_btn',
                    props: { text: '默认单元格' },
                    type: 'button',
                  },
                ],
              },
            },
            {
              id: 'antd_tbl_non_array',
              type: 'table',
              props: {
                columns: 'invalid',
              },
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

    expect(res.sfcContent).toContain('dataIndex: "name"');
    expect(res.sfcContent).toContain('const antd_tbl_non_arrayColumns = [];');
    expect(res.sfcContent).toContain("column.key === 'num_slot'");
    expect(res.sfcContent).toContain('数字');
    expect(res.sfcContent).toContain("column.key === 'col_3'");
    expect(res.sfcContent).toContain('默认单元格');
    expect(res.sfcContent).not.toContain("column.key === 'proto_slot'");
    expect(validateVueSfc(res.sfcContent).ok).toBe(true);
  });
});
