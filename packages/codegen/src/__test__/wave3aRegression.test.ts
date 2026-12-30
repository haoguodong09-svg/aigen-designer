import type { CodegenPlugin, PageSchema } from '@aigen-designer/types';

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';

import { describe, expect, it } from 'vitest';
/* eslint-disable perfectionist/sort-imports */
import { pluginManager } from '@aigen-designer/manager';
import { DESIGNER_CONTEXT_KEY } from '@aigen-designer/hooks';
/* eslint-enable perfectionist/sort-imports */

import {
  AIGEN_ICON_BASE_CSS,
  AIGEN_ICON_RULES,
} from '../adapters/components/aigenIconsCss';
import { CodeGenerator } from '../core/codeGenerator';
import { createVirtualFile, getFullVirtualFilePath } from '../core/virtualFs';
import { generateCode, generatePageSfc, generateProject } from '../generate';
import { createGenDependenciesPlugin } from '../plugins/genDependenciesPlugin';
import CodegenModal from '../ui/CodegenModal.vue';
import { useCodegenModalState } from '../ui/runtime';
import { validateVueSfc } from '../validator/sfcValidator';

function assertValidSfc(sfc: string) {
  const parsed = validateVueSfc(sfc);
  expect(parsed.errors).toEqual([]);
  return parsed;
}

async function waitForCondition(
  predicate: () => boolean,
  label: string,
  timeoutMs = 5000,
): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start >= timeoutMs) {
      throw new Error(`Timed out waiting for: ${label}`);
    }
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await nextTick();
}

describe('Wave 3A regression suite (P2-01~P2-09, P3 clearSort, EP modal parity)', () => {
  it('P2-01: diagnoses broken JS/TS methods and accessors without crashing <script setup>', async () => {
    const schema: PageSchema = {
      methods: {
        brokenBlockComment: {
          type: 'JSFunction',
          value: 'function brokenBlockComment() { /* unclosed comment',
        },
        brokenSyntax: {
          type: 'JSFunction',
          value: 'function brokenSyntax() { const x = ; }',
        },
        commaCompound: {
          type: 'JSFunction',
          value: '() => 1, 2',
        },
        healthy: {
          type: 'JSFunction',
          value: 'function healthy() { return 42; }',
        },
        trailingUnclosed: {
          type: 'JSFunction',
          value: 'function trailingUnclosed() { return 1; } /* oops',
        },
        typedTs: {
          type: 'JSFunction',
          value:
            'function typedTs(n: unknown): number { return Number(n) || 0; }',
        },
        unclosedBrace: {
          type: 'JSFunction',
          value: 'function unclosedBrace() { return 1;',
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'btn_call_broken',
              label: '调用',
              on: {
                click: [{ methodName: 'brokenBlockComment', type: 'custom' }],
              },
              type: 'button',
            },
          ],
        },
      ],
      vars: {
        badAccessor: {
          accessor: {
            getter: {
              type: 'JSFunction',
              value: 'function getter() { /* unclosed',
            },
            setter: {
              type: 'JSFunction',
              value: 'function setter(v) { const y = ; }',
            },
          },
          defaultValue: 0,
        },
      },
    };

    const tsRes = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'element-plus',
    });
    const tsSyntaxDiags = tsRes.diagnostics.filter(
      (d) => d.code === 'INVALID_METHOD_SYNTAX',
    );
    expect(tsSyntaxDiags.length).toBe(7);
    expect(tsRes.sfcContent).toContain('function healthy()');
    expect(tsRes.sfcContent).toContain('function typedTs(n: unknown): number');
    expect(tsRes.sfcContent).toContain('await (funcs.brokenBlockComment as');
    assertValidSfc(tsRes.sfcContent);

    // JS 模式下含 TS 类型标注的方法也会被语法校验拦截
    const jsRes = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'antd',
    });
    const jsSyntaxDiags = jsRes.diagnostics.filter(
      (d) => d.code === 'INVALID_METHOD_SYNTAX',
    );
    expect(jsSyntaxDiags.length).toBe(8);
    expect(jsRes.sfcContent).toContain('function healthy()');
    expect(jsRes.sfcContent).not.toContain('function typedTs(');
    assertValidSfc(jsRes.sfcContent);
  });

  it('P2-02: CodegenModal disables export buttons when PLUGIN_TRANSFORM_ERROR occurs or entry page is missing', async () => {
    pluginManager.global.uiLibrary = 'antd';
    const modalState = useCodegenModalState();
    modalState.close();

    const failingSchema = reactive({
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [],
        },
      ],
    });

    // 通过自定义插件在 CodegenModal 内部注入缺少入口页 + PLUGIN_TRANSFORM_ERROR 场景
    const { setupCodegen } = await import('../setupCodegen');
    const errorPlugin: CodegenPlugin = {
      name: 'wave3a-force-error',
      transform() {
        throw new Error('simulated plugin crash');
      },
    };
    setupCodegen(pluginManager, {
      defaultLang: 'ts',
      defaultMode: 'project',
      plugins: [errorPlugin],
    });

    const modalWrapper = mount(CodegenModal, {
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: {
            pageSchema: failingSchema,
            props: {},
          },
        },
        stubs: { Teleport: true },
      },
    });

    modalState.open();
    await waitForCondition(
      () =>
        !modalWrapper.find('.aigen-cg-progress-bar').exists() &&
        modalWrapper.text().includes('PLUGIN_TRANSFORM_ERROR'),
      'modal plugin error state',
    );

    expect(modalWrapper.text()).toContain('导出已阻止');
    const zipBtn = modalWrapper
      .findAll('footer button')
      .find((b) => b.text().includes('下载 ZIP'));
    const dirBtn = modalWrapper
      .findAll('footer button')
      .find(
        (b) =>
          b.text().includes('写入本地目录') || b.text().includes('导出工程'),
      );
    expect(zipBtn?.attributes('disabled')).toBeDefined();
    expect(dirBtn?.attributes('disabled')).toBeDefined();

    // 清理安装选项，避免污染其他测试
    setupCodegen(pluginManager, {
      defaultLang: 'ts',
      defaultMode: 'project',
      plugins: [],
    });

    modalState.close();
    modalWrapper.unmount();

    // 同步测试「无错误诊断但缺少入口页 GeneratedPage.vue」也阻止导出
    const removeEntryPlugin: CodegenPlugin = {
      name: 'wave3a-remove-entry',
      transform(ctx) {
        if (ctx.shared.entryFile) {
          ctx.removeFile(String(ctx.shared.entryFile));
        }
      },
    };
    setupCodegen(pluginManager, {
      defaultLang: 'ts',
      defaultMode: 'project',
      plugins: [removeEntryPlugin],
    });

    const modalWrapper2 = mount(CodegenModal, {
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: {
            pageSchema: failingSchema,
            props: {},
          },
        },
        stubs: { Teleport: true },
      },
    });

    modalState.open();
    await waitForCondition(
      () =>
        !modalWrapper2.find('.aigen-cg-progress-bar').exists() &&
        modalWrapper2.text().includes('缺少入口页面文件'),
      'missing entry page blocked state',
    );
    const zipBtn2 = modalWrapper2
      .findAll('footer button')
      .find((b) => b.text().includes('下载 ZIP'));
    expect(zipBtn2?.attributes('disabled')).toBeDefined();

    setupCodegen(pluginManager, {
      defaultLang: 'ts',
      defaultMode: 'project',
      plugins: [],
    });
    modalState.close();
    modalWrapper2.unmount();
  });

  it('P2-03: normalizes numeric gap/padding to px and filters/diagnoses unknown builtin props on flex-box and heading', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'fb_num',
              props: {
                'aria-label': '布局区',
                'data-testid': 'my-flex',
                gap: 16,
                justify: 'space-between',
                marginTop: '12px',
                padding: '10',
                width: '100%',
              },
              type: 'flex-box',
              children: [],
            },
            {
              id: 'hd_bad',
              label: '主标题',
              props: {
                level: 1,
                marginTop: 8,
                tag: 'h2',
                text: '欢迎',
                width: '50%',
              },
              type: 'heading',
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

    expect(res.sfcContent).toContain('class="aigen-flex-row"');
    expect(res.sfcContent).toContain('gap: 16px;');
    expect(res.sfcContent).toContain('padding: 10px;');
    expect(res.sfcContent).toContain('aria-label="布局区"');
    expect(res.sfcContent).toContain('data-testid="my-flex"');
    expect(res.sfcContent).not.toContain('justify="space-between"');
    expect(res.sfcContent).not.toContain('margin-top="12px"');
    expect(res.sfcContent).not.toContain('width="100%"');
    expect(res.sfcContent).not.toContain(':level="1"');
    expect(res.sfcContent).not.toContain(':margin-top="8"');
    expect(res.sfcContent).not.toContain('width="50%"');

    const unknownDiags = res.diagnostics.filter(
      (d) => d.code === 'UNKNOWN_BUILTIN_PROP',
    );
    expect(unknownDiags).toHaveLength(2);
    expect(unknownDiags.some((d) => d.nodeId === 'fb_num')).toBe(true);
    expect(unknownDiags.some((d) => d.nodeId === 'hd_bad')).toBe(true);
    assertValidSfc(res.sfcContent);
  });

  it('P2-05: passes formDataVar and inTableCell to renderTextContent for EP statistic prefix/suffix and divider text', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'summary_form',
              props: { name: 'summaryForm' },
              type: 'form',
              children: [
                {
                  id: 'stat_amt',
                  props: {
                    prefix: {
                      type: 'JSExpression',
                      value: 'formData.currency',
                    },
                    suffix: { type: 'JSExpression', value: 'formData.unit' },
                    value: 100,
                  },
                  type: 'statistic',
                },
                {
                  id: 'div_lbl',
                  props: {
                    text: { type: 'JSExpression', value: 'formData.section' },
                  },
                  type: 'divider',
                },
              ],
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

    expect(res.sfcContent).toContain(
      '<template #prefix>{{ summaryFormData.currency }}</template>',
    );
    expect(res.sfcContent).toContain(
      '<template #suffix>{{ summaryFormData.unit }}</template>',
    );
    expect(res.sfcContent).toContain('{{ summaryFormData.section }}');
    expect(res.sfcContent).not.toContain('{{ formData.currency }}');
    expect(res.sfcContent).not.toContain('{{ formData.unit }}');
    assertValidSfc(res.sfcContent);
  });

  it('P2-06: aligns action.type=event 2-arg payload semantics in Codegen with runtime', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'btn_ev_diff',
              label: '双参不同',
              on: {
                click: [
                  {
                    args: JSON.stringify(['firstArg', 'secondArg']),
                    methodName: 'orderUpdated',
                    type: 'event',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_ev_same',
              label: '旧版双参',
              on: {
                click: [
                  {
                    args: JSON.stringify(['orderUpdated', 'secondArg']),
                    methodName: 'orderUpdated',
                    type: 'event',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'btn_ev_dyn',
              label: '动态双参',
              on: {
                click: [
                  {
                    args: JSON.stringify([
                      { type: 'JSExpression', value: 'vars.first' },
                      'secondArg',
                    ]),
                    methodName: 'orderUpdated',
                    type: 'event',
                  },
                ],
              },
              type: 'button',
            },
          ],
        },
      ],
      vars: { first: 'firstArg' },
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'element-plus',
    });

    expect(res.sfcContent).toContain('emitEvent("orderUpdated", "firstArg")');
    expect(res.sfcContent).toContain('emitEvent("orderUpdated", "secondArg")');
    expect(res.sfcContent).toContain(
      '(_a0: unknown) => (_a0 === "orderUpdated" ? "secondArg" : _a0)',
    );
    assertValidSfc(res.sfcContent);
  });

  it('P2-07: respects props.key/name/label/tab/header/title parity in Antd & EP tabs and collapse-item codegen', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'tabs_keyed',
              props: { defaultValue: 'pane_two_id' },
              type: 'tabs',
              children: [
                {
                  id: 'pane_one_id',
                  label: '标签一',
                  props: { key: 'k_one', tab: '来自tab一' },
                  type: 'tab-pane',
                  children: [],
                },
                {
                  id: 'pane_two_id',
                  label: '标签二',
                  props: { key: 'k_two', name: 'n_two', tab: '来自tab二' },
                  type: 'tab-pane',
                  children: [],
                },
              ],
            },
            {
              id: 'tabs_first_key',
              type: 'tabs',
              children: [
                {
                  id: 'tp_first',
                  label: '首项',
                  props: { key: 'overview' },
                  type: 'tab-pane',
                  children: [],
                },
              ],
            },
            {
              id: 'col_keyed',
              type: 'collapse',
              children: [
                {
                  id: 'ci_1',
                  label: '默认标题',
                  props: {
                    header: '来自header',
                    key: 'ck_1',
                    name: 'cn_1',
                  },
                  type: 'collapse-item',
                  children: [],
                },
              ],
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
    expect(antdRes.sfcContent).toContain('ref("k_two")');
    expect(antdRes.sfcContent).toContain('ref("overview")');
    expect(antdRes.sfcContent).toContain('key="k_one" tab="来自tab一"');
    expect(antdRes.sfcContent).toContain('header="来自header" key="ck_1"');
    assertValidSfc(antdRes.sfcContent);

    const epRes = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'element-plus',
    });
    expect(epRes.sfcContent).toContain('ref("k_two")');
    expect(epRes.sfcContent).toContain('ref("overview")');
    expect(epRes.sfcContent).toContain('label="来自tab一" name="k_one"');
    expect(epRes.sfcContent).not.toMatch(/<el-tab-pane[^>]*\s:?tab=/);
    expect(epRes.sfcContent).not.toMatch(/<el-tab-pane[^>]*\s:?key=/);
    expect(epRes.sfcContent).toContain('title="来自header" name="ck_1"');
    assertValidSfc(epRes.sfcContent);
  });

  it('P2-08: emits aigen-icons.css in project mode for icon nodes and ignores comment/string dayjs mentions in genDependenciesPlugin', async () => {
    const schemaWithIcon: PageSchema = {
      methods: {
        commentOnly: {
          type: 'JSFunction',
          value:
            'function commentOnly() { /* dayjs */ const s = "import dayjs from \'dayjs\'"; const icon = "from \'@ant-design/icons-vue\'"; return { dayjs: 1, s, icon }; }',
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'ic_known',
              props: { name: 'icon--aigen--add-rounded' },
              type: 'icon',
            },
            {
              id: 'ic_unknown',
              props: { name: 'icon--aigen--does-not-exist' },
              type: 'icon',
            },
          ],
        },
      ],
    };

    const project = await generateProject(schemaWithIcon, {
      format: false,
      lang: 'ts',
      targetUi: 'antd',
    });

    const entry = project.files.find(
      (f) => getFullVirtualFilePath(f) === 'src/views/GeneratedPage.vue',
    );
    expect(entry?.fileContent).toContain(
      'class="aigen-icon icon--aigen icon--aigen--add-rounded"',
    );
    const iconsCss = project.files.find(
      (f) => getFullVirtualFilePath(f) === 'src/styles/aigen-icons.css',
    );
    expect(iconsCss?.fileContent).toContain('.icon--aigen {');
    expect(iconsCss?.fileContent).toContain('.icon--aigen--add-rounded {');
    expect(iconsCss?.fileContent).not.toContain('.icon--aigen--does-not-exist');

    const mainTs = project.files.find(
      (f) => getFullVirtualFilePath(f) === 'src/main.ts',
    );
    expect(mainTs?.fileContent).toContain("import './styles/aigen-icons.css';");

    const missingDiag = project.diagnostics.find(
      (d) => d.code === 'MISSING_ICON_ASSET',
    );
    expect(missingDiag?.message).toContain('icon--aigen--does-not-exist');

    const pkg = JSON.parse(
      project.files.find((f) => getFullVirtualFilePath(f) === 'package.json')
        ?.fileContent ?? '{}',
    );
    expect(pkg.dependencies.dayjs).toBeUndefined();
    expect(pkg.dependencies['@ant-design/icons-vue']).toBeUndefined();

    // 不含 icon 节点的工程不得冗余产出 aigen-icons.css
    const noIconProject = await generateCode(
      { schemas: [{ id: 'root', type: 'page', children: [] }] },
      { format: false, lang: 'ts', mode: 'project', targetUi: 'element-plus' },
    );
    expect(
      noIconProject.files.some(
        (f) => getFullVirtualFilePath(f) === 'src/styles/aigen-icons.css',
      ),
    ).toBe(false);

    // 真实 dayjs 调用或 import 仍需准确写入依赖
    const generator = new CodeGenerator([
      {
        name: 'seed-dayjs',
        transform(ctx) {
          ctx.addFile(
            createVirtualFile(
              'src/utils/date.ts',
              `// comment\nimport dayjs from 'dayjs';\nexport const now = () => dayjs();`,
              { language: 'ts' },
            ),
          );
        },
      },
      createGenDependenciesPlugin(),
    ]);
    const depRes = await generator.generate(
      { schemas: [] },
      { mode: 'project', targetUi: 'antd' },
    );
    const depPkg = JSON.parse(
      depRes.files.find((f) => f.fileName === 'package.json')?.fileContent ??
        '{}',
    );
    expect(depPkg.dependencies.dayjs).toBe('^1.11.13');
  });

  it('P2-09: routes public.$confirm and public.message/$message without false PUBLIC_METHOD_STUB warnings', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'btn_pub',
              label: '公共方法',
              on: {
                click: [
                  {
                    args: JSON.stringify(['确认删除？']),
                    methodName: '$confirm',
                    type: 'public',
                  },
                  {
                    args: JSON.stringify(['warning', '请注意']),
                    methodName: 'message',
                    type: 'public',
                  },
                  {
                    args: JSON.stringify(['普通提示']),
                    methodName: 'message',
                    type: 'public',
                  },
                  {
                    args: JSON.stringify([
                      { content: '已保存', type: 'success' },
                    ]),
                    methodName: '$message',
                    type: 'public',
                  },
                  {
                    args: JSON.stringify(['arg']),
                    methodName: 'unknownHostFn',
                    type: 'public',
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

    expect(res.sfcContent).toContain('await $confirm("确认删除？")');
    expect(res.sfcContent).toContain(
      'ctx.state.$message.warning(String("请注意" ?? \'\'))',
    );
    expect(res.sfcContent).toContain(
      'ctx.state.$message.info(String("普通提示" ?? \'\'))',
    );
    expect(res.sfcContent).toContain(
      'ctx.state.$message.success(String("已保存" ?? \'\'))',
    );
    expect(res.sfcContent).not.toContain("(ctx as any)?.['$confirm']");
    expect(res.sfcContent).not.toContain("(ctx as any)?.['message']");
    expect(res.sfcContent).not.toContain("(ctx as any)?.['$message']");

    const stubs = res.diagnostics.filter(
      (d) => d.code === 'PUBLIC_METHOD_STUB',
    );
    expect(stubs).toHaveLength(1);
    expect(stubs[0].message).toContain('unknownHostFn');
    assertValidSfc(res.sfcContent);
  });

  it('P3: exposes clearSort on usePageContext table facade for both Antd and EP', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'btn_clear_sort',
              label: '重置排序',
              on: {
                click: [
                  {
                    componentId: 'tbl_sort',
                    methodName: 'clearSort',
                    type: 'component',
                  },
                ],
              },
              type: 'button',
            },
            {
              id: 'tbl_sort',
              props: {
                columns: [{ dataIndex: 'name', key: 'name', title: '姓名' }],
                dataSource: [{ id: 1, name: 'Alice' }],
              },
              type: 'table',
            },
          ],
        },
      ],
    };

    for (const targetUi of ['antd', 'element-plus'] as const) {
      const res = await generatePageSfc(schema, {
        format: false,
        lang: 'ts',
        targetUi,
      });
      expect(res.sfcContent).toContain('clearSort: () => void;');
      expect(res.sfcContent).toContain('clearSort: () => {},');
      expect(res.sfcContent).toMatch(
        /clearSort:\s*\(\)\s*=>\s*\{\s*[\w$]+\.value\?\.clearSort\?\.\(\);\s*\}/,
      );
      assertValidSfc(res.sfcContent);
    }
  });

  it('EP modal parity: compiles JSExpression okText/cancelText, kebab-case props, dynamic hide/show, and @cancel forwarding', async () => {
    const schema: PageSchema = {
      methods: {
        onCancelModal: {
          type: 'JSFunction',
          value: 'function onCancelModal() { this.vars.cancelled = true; }',
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'ep_modal_parity',
              label: '详情弹窗',
              on: {
                cancel: [{ methodName: 'onCancelModal', type: 'custom' }],
              },
              props: {
                'cancel-text': {
                  type: 'JSExpression',
                  value: "vars.readonly ? '关闭' : '取消'",
                },
                'hide-confirm': {
                  type: 'JSExpression',
                  value: 'vars.readonly',
                },
                'ok-text': {
                  type: 'JSExpression',
                  value: "vars.readonly ? '' : '提交'",
                },
              },
              type: 'modal',
            },
          ],
        },
      ],
      vars: { cancelled: false, readonly: true },
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'element-plus',
    });

    expect(res.sfcContent).not.toContain('[object Object]');
    expect(res.sfcContent).toContain("{{ vars.readonly ? '关闭' : '取消' }}");
    expect(res.sfcContent).toContain('v-if="!(vars.readonly)"');
    expect(res.sfcContent).toContain("{{ vars.readonly ? '' : '提交' }}");
    expect(res.sfcContent).toContain('onCancelModal($event)');
    expect(res.sfcContent).not.toMatch(/<el-dialog[^>]*@cancel=/);
    assertValidSfc(res.sfcContent);
  });

  it('P2-01/03/05/06/07/08/09/P3 review regressions: edge cases and icon CSS drift check', async () => {
    // 1. P2-01: compound comma+ident, function keyword+unary, nested template literals
    const mRes = await generatePageSfc(
      {
        methods: {
          badCommaIdent: { type: 'JSFunction', value: '() => 1, bar' },
          badFuncComma: {
            type: 'JSFunction',
            value: 'function() { return 1; }, bar',
          },
          badFuncUnary: {
            type: 'JSFunction',
            value: 'function foo(x) { return 1; } + 1',
          },
          okNestedTpl: {
            type: 'JSFunction',
            // eslint-disable-next-line no-template-curly-in-string
            value: 'function okNestedTpl() { return `hi ${`world`}`; } // ok',
          },
        },
        schemas: [{ id: 'r', type: 'page', children: [] }],
      },
      { format: false, lang: 'ts', targetUi: 'element-plus' },
    );
    const mDiags = mRes.diagnostics.filter(
      (d) => d.code === 'INVALID_METHOD_SYNTAX',
    );
    expect(mDiags.map((d) => d.message).join('\n')).toContain('badCommaIdent');
    expect(mDiags.map((d) => d.message).join('\n')).toContain('badFuncComma');
    expect(mDiags.map((d) => d.message).join('\n')).toContain('badFuncUnary');
    expect(mRes.sfcContent).not.toMatch(/\bbadCommaIdent\s*:/);
    expect(mRes.sfcContent).not.toMatch(/\bbadFuncComma\s*:/);
    expect(mRes.sfcContent).not.toMatch(/\bbadFuncUnary\s*:/);
    expect(mRes.sfcContent).toContain('function okNestedTpl()');
    assertValidSfc(mRes.sfcContent);

    // 2. P2-03 & P2-05: dynamic flex-box gap/padding expression & divider text 0
    const layoutRes = await generatePageSfc(
      {
        schemas: [
          {
            id: 'r',
            type: 'page',
            children: [
              {
                id: 'fb_expr',
                props: {
                  gap: { type: 'JSExpression', value: 'vars.gapVal' },
                  padding: { type: 'JSExpression', value: 'vars.padVal' },
                },
                type: 'flex-box',
              },
              { id: 'dv_zero', props: { text: 0 }, type: 'divider' },
            ],
          },
        ],
        vars: { gapVal: 12, padVal: '8px' },
      },
      { format: false, lang: 'ts', targetUi: 'element-plus' },
    );
    expect(layoutRes.sfcContent).not.toContain('[object Object]');
    expect(layoutRes.sfcContent).not.toContain('=&gt;');
    expect(layoutRes.sfcContent).toContain('_toCssLength(vars.gapVal)');
    expect(layoutRes.sfcContent).toContain('<el-divider>0</el-divider>');
    assertValidSfc(layoutRes.sfcContent);

    const antdDivRes = await generatePageSfc(
      {
        schemas: [
          {
            id: 'r',
            type: 'page',
            children: [{ id: 'dv_zero', props: { text: 0 }, type: 'divider' }],
          },
        ],
      },
      { format: false, lang: 'ts', targetUi: 'antd' },
    );
    expect(antdDivRes.sfcContent).toContain('<a-divider>0</a-divider>');

    // 3. P2-06: table-cell bare 'row' var must use runtime check when eventName === 'row'
    const evTblRes = await generatePageSfc(
      {
        schemas: [
          {
            id: 'r',
            type: 'page',
            children: [
              {
                id: 'tbl_ev',
                props: {
                  columns: [
                    {
                      customSlot: true,
                      key: 'op',
                      slotName: 'cell_op',
                      title: 'op',
                    },
                  ],
                  dataSource: [],
                },
                slots: {
                  cell_op: [
                    {
                      id: 'b_ev',
                      on: {
                        click: [
                          {
                            args: JSON.stringify(['row', 'fallback']),
                            methodName: 'row',
                            type: 'event',
                          },
                        ],
                      },
                      type: 'button',
                    },
                  ],
                },
                type: 'table',
              },
            ],
          },
        ],
      },
      { format: false, lang: 'ts', targetUi: 'element-plus' },
    );
    expect(evTblRes.sfcContent).toContain(
      '((_a0: unknown) => (_a0 === "row" ? "fallback" : _a0))(row)',
    );
    assertValidSfc(evTblRes.sfcContent);

    // 4. P2-07: Antd tabs must not leak duplicate active-key alongside v-model:active-key
    const antdTabsRes = await generatePageSfc(
      {
        schemas: [
          {
            id: 'r',
            type: 'page',
            children: [
              {
                id: 'tabs_dup',
                props: { activeKey: 'k1', defaultValue: 'k1' },
                type: 'tabs',
                children: [
                  { id: 'p1', props: { key: 'k1' }, type: 'tab-pane' },
                ],
              },
            ],
          },
        ],
      },
      { format: false, lang: 'ts', targetUi: 'antd' },
    );
    expect(antdTabsRes.sfcContent).toContain(
      '<a-tabs v-model:active-key="tabsDupActive">',
    );
    expect(antdTabsRes.sfcContent).not.toMatch(/<a-tabs[^>]*\sactive-key=/);

    // 5. P2-08: genDependenciesPlugin regex literals, template literal ${...}, and icon CSS drift
    const scanDeps = async (fileName: string, content: string) => {
      const gen = new CodeGenerator([
        {
          name: 'seed-edge',
          transform(ctx) {
            ctx.addFile(
              createVirtualFile(fileName, content, { language: 'ts' }),
            );
          },
        },
        createGenDependenciesPlugin(),
      ]);
      const depRes = await gen.generate(
        { schemas: [] },
        { mode: 'project', targetUi: 'antd' },
      );
      return JSON.parse(
        depRes.files.find((f) => f.fileName === 'package.json')?.fileContent ??
          '{}',
      ).dependencies;
    };

    expect(
      (
        await scanDeps(
          'src/re.ts',
          "const r = /'/; import dayjs from 'dayjs'; export const x = [r, dayjs()];",
        )
      ).dayjs,
    ).toBe('^1.11.13');
    expect(
      (
        await scanDeps(
          'src/re2.ts',
          String.raw`const r = /\/\*/; export const x = dayjs();`,
        )
      ).dayjs,
    ).toBe('^1.11.13');
    expect(
      (
        await scanDeps(
          'src/tpl.ts',
          // eslint-disable-next-line no-template-curly-in-string
          'export const s = `now: ${dayjs()}`;',
        )
      ).dayjs,
    ).toBe('^1.11.13');
    expect(
      (
        await scanDeps(
          'src/Tpl.vue',
          // eslint-disable-next-line no-template-curly-in-string
          '<script setup lang="ts">\nconst s = `${dayjs()}`;\n</script>\n<template>{{ s }}</template>',
        )
      ).dayjs,
    ).toBe('^1.11.13');
    expect(
      (await scanDeps('src/fake1.ts', 'export const r = /dayjs()/;')).dayjs,
    ).toBeUndefined();
    expect(
      (await scanDeps('src/fake2.ts', 'export const r = /[/]dayjs()/;')).dayjs,
    ).toBeUndefined();
    expect(
      (await scanDeps('src/div.ts', 'export const x = 1 / 2;')).dayjs,
    ).toBeUndefined();

    // Automated drift check against packages/core/src/static/icons/iconify.css
    const iconifyCssPath = resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../../core/src/static/icons/iconify.css',
    );
    const iconifyCss = readFileSync(iconifyCssPath, 'utf8');
    const normalizeWs = (s: string) => s.replaceAll(/\s+/g, ' ').trim();
    const baseMatch = iconifyCss.match(/\.icon--aigen\s*\{[^}]*\}/);
    expect(baseMatch).not.toBeNull();
    expect(normalizeWs(AIGEN_ICON_BASE_CSS)).toBe(
      normalizeWs(baseMatch?.[0] ?? ''),
    );
    const cssRules = Object.fromEntries(
      [
        ...iconifyCss.matchAll(/\.(icon--aigen--[a-z0-9-]+)\s*\{([^}]+)\}/gi),
      ].map((m) => [m[1], normalizeWs(m[2])]),
    );
    expect(Object.keys(AIGEN_ICON_RULES).sort()).toEqual(
      Object.keys(cssRules).sort(),
    );
    for (const [iconKey, decl] of Object.entries(cssRules)) {
      expect(normalizeWs(AIGEN_ICON_RULES[iconKey] ?? '')).toBe(decl);
    }

    // 6. P2-09: public.$confirm 0/2 explicit args cast (no TS2554) and public.message empty args
    const pubEdgeRes = await generatePageSfc(
      {
        schemas: [
          {
            id: 'r',
            type: 'page',
            children: [
              {
                id: 'b_pub',
                on: {
                  click: [
                    { args: '[]', methodName: '$confirm', type: 'public' },
                    {
                      args: JSON.stringify(['标题', '内容']),
                      methodName: '$confirm',
                      type: 'public',
                    },
                    { args: '[]', methodName: 'message', type: 'public' },
                  ],
                },
                type: 'button',
              },
            ],
          },
        ],
      },
      { format: false, lang: 'ts', targetUi: 'element-plus' },
    );
    expect(pubEdgeRes.sfcContent).toContain('function confirmAction(');
    expect(pubEdgeRes.sfcContent).toContain('ElMessageBox.confirm(');
    expect(pubEdgeRes.sfcContent).toContain("ElMessage.info('')");
    expect(pubEdgeRes.sfcContent).not.toContain('usePageContext');
    expect(pubEdgeRes.sfcContent).not.toMatch(/await \$confirm\(\);/);
    expect(pubEdgeRes.sfcContent).not.toMatch(
      /await \$confirm\("标题", "内容"\);/,
    );
    assertValidSfc(pubEdgeRes.sfcContent);

    // 7. P3: Antd sortable table tracks sortOrder in sortState and resets it in clearSort()
    const antdSortRes = await generatePageSfc(
      {
        methods: {
          onUserChange: {
            type: 'JSFunction',
            value: 'function onUserChange(p, f, s, e) { return e; }',
          },
        },
        schemas: [
          {
            id: 'r',
            type: 'page',
            children: [
              {
                id: 'btn_reset_sort',
                label: '清空排序',
                on: {
                  click: [
                    {
                      componentId: 'tbl_sortable',
                      methodName: 'clearSort',
                      type: 'component',
                    },
                  ],
                },
                type: 'button',
              },
              {
                id: 'tbl_sortable',
                on: {
                  change: [{ methodName: 'onUserChange', type: 'custom' }],
                },
                props: {
                  columns: [
                    {
                      dataIndex: 'name',
                      key: 'name',
                      sorter: true,
                      title: '姓名',
                    },
                  ],
                  dataSource: [{ id: 1, name: 'Alice' }],
                },
                type: 'table',
              },
            ],
          },
        ],
      },
      { format: false, lang: 'ts', targetUi: 'antd' },
    );
    expect(antdSortRes.sfcContent).toContain(
      "const tblSortableSortState = ref<Record<string, 'ascend' | 'descend' | null>>({});",
    );
    expect(antdSortRes.sfcContent).toContain(
      'sortOrder: tblSortableSortState.value[',
    );
    expect(antdSortRes.sfcContent).toContain("if (extra?.action === 'sort')");
    expect(antdSortRes.sfcContent).toContain(
      'tblSortableSortState.value = {};',
    );
    expect(antdSortRes.sfcContent).toContain('@change="onTblSortableChange"');
    expect(antdSortRes.sfcContent).toContain(
      'onUserChange(pagination, filters, sorter, extra)',
    );
    assertValidSfc(antdSortRes.sfcContent);
  });
});
