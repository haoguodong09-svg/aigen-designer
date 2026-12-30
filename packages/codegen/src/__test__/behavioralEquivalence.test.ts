import type { ConditionGroup, PageSchema } from '@aigen-designer/types';

import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import * as VueRuntime from 'vue';

import { createPageManager } from '@aigen-designer/manager';
import { evaluateCondition, FormulaEngine } from '@aigen-designer/utils';
import { describe, expect, it, vi } from 'vitest';

import {
  compileConditionGroup,
  emitConditionHelpers,
} from '../compilers/conditionCompiler';
import {
  compileBoundExpression,
  emitFormulaHelpers,
} from '../compilers/expressionCompiler';
import { normalizePageSchemaToIR } from '../core/irNormalizer';
import { SfcBuildContext } from '../core/sfcBuildContext';
import { generatePageSfc } from '../generate';
import { validateVueSfc } from '../validator/sfcValidator';

/**
 * 将生成的 JS 单页 SFC 经 `vue/compiler-sfc` 编译并在真实 Vue 3 运行时中实例化执行（用于行为等价双跑门禁）
 */
function compileAndMountGeneratedJsSfc(sfcSource: string) {
  const check = validateVueSfc(sfcSource, 'DualRunPage.vue');
  expect(check.errors).toEqual([]);
  expect(check.compiledScript).toBeDefined();
  expect(check.compiledTemplate).toBeDefined();

  // 将 ES import 映射为传入的依赖对象（零 @aigen-designer 依赖，仅 vue + element-plus/antd stub）
  const epMessages: Array<{ level: string; text: string }> = [];
  const stubs = {
    'element-plus': {
      ElMessage: {
        error: (t: string) => epMessages.push({ level: 'error', text: t }),
        info: (t: string) => epMessages.push({ level: 'info', text: t }),
        success: (t: string) => epMessages.push({ level: 'success', text: t }),
        warning: (t: string) => epMessages.push({ level: 'warning', text: t }),
      },
      ElMessageBox: {
        confirm: vi.fn().mockResolvedValue('confirm'),
      },
    },
    vue: VueRuntime,
  };

  const rewriteImports = (code: string) =>
    code
      .replaceAll(
        /import\s+\*\s+as\s+(\w+)\s+from\s+['"]([^'"]+)['"];?/g,
        'const $1 = __deps[$2];'.replace('$2', "'$2'"),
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

  const scriptBody = rewriteImports(check.compiledScript ?? '');
  const templateBody = rewriteImports(check.compiledTemplate ?? '');

  // eslint-disable-next-line no-new-func
  const factory = new Function(
    '__deps',
    `${scriptBody}\n${templateBody}\n__sfc__.render = render;\nreturn __sfc__;`,
  );
  const componentDef = factory(stubs);

  const wrapper = mount(componentDef, {
    global: {
      stubs: {
        'el-button': {
          emits: ['click'],
          template:
            '<button type="button" @click="$emit(\'click\', $event)"><slot /></button>',
        },
        'el-dialog': {
          props: ['modelValue', 'title'],
          template:
            '<div v-if="modelValue" class="mock-dialog"><slot /><slot name="footer" /></div>',
        },
        'el-form': {
          props: ['model'],
          template: '<form><slot /></form>',
        },
        'el-form-item': {
          props: ['label', 'prop', 'rules'],
          template:
            '<div class="mock-form-item" :data-prop="prop"><label>{{ label }}</label><slot /></div>',
        },
        'el-input': {
          emits: ['update:modelValue'],
          props: ['disabled', 'modelValue', 'readonly'],
          template:
            '<input :value="modelValue" :disabled="disabled" :readonly="readonly" @input="$emit(\'update:modelValue\', $event.target.value)" />',
        },
      },
    },
  });

  return { epMessages, wrapper };
}

describe('Behavioral equivalence dual-run gate (aigen-designer runtime vs generated Vue 3 SFC)', () => {
  it('matches FormulaEngine semantics (+ numeric coercion, / div-by-zero, == strict, SUM/AVERAGE/IF/MU_TO_SQM)', () => {
    const engine = new FormulaEngine();
    const ir = normalizePageSchemaToIR({ schemas: [] });
    const sfcCtx = new SfcBuildContext({
      ir,
      lang: 'js',
      mode: 'sfc',
      scopedCss: false,
      targetUi: 'element-plus',
    });

    const cases = [
      '$formData.a + $formData.b',
      '$formData.total / $formData.zero',
      '$formData.total / $formData.divisor',
      '$formData.a == 10',
      'SUM($formData.a, $formData.b, 5)',
      'AVERAGE($formData.a, $formData.b)',
      'IF($formData.flag, MAX(3, 9), MIN(3, 9))',
      'ABS(-42) + MU_TO_SQM(2)',
    ];

    const runtimeCtx = {
      formData: {
        a: '10',
        b: '20',
        divisor: 4,
        flag: true,
        total: 100,
        zero: 0,
      },
      vars: {},
    };

    for (const formula of cases) {
      const expected = engine.calculate(formula, runtimeCtx);
      const compiledExpr = compileBoundExpression(
        { __isExpression__: true, content: formula },
        sfcCtx,
      );
      const helpers = emitFormulaHelpers(sfcCtx);
      // eslint-disable-next-line no-new-func
      const actual = new Function(
        'formData',
        'vars',
        `${helpers}\nreturn (${compiledExpr});`,
      )(runtimeCtx.formData, runtimeCtx.vars);
      expect(actual, `Formula mismatch for "${formula}"`).toBe(expected);
    }
  });

  it('matches ConditionGroup semantics (loose ==/!=, contains, in, empty, notEmpty, nested AND/OR)', () => {
    const ir = normalizePageSchemaToIR({
      schemas: [],
      vars: { role: 'admin', tags: ['vue', 'ts'] },
    });
    const sfcCtx = new SfcBuildContext({
      ir,
      lang: 'js',
      mode: 'sfc',
      scopedCss: false,
      targetUi: 'element-plus',
    });

    const conditions: ConditionGroup[] = [
      {
        logic: 'AND',
        items: [
          { field: 'count', operator: '==', value: 2 },
          { field: 'tags', operator: 'contains', value: 'vue' },
          { field: 'status', operator: 'in', value: 'open, pending' },
          { field: 'note', operator: 'empty' },
          { field: 'vars.role', operator: 'notEmpty' },
        ],
      },
      {
        logic: 'OR',
        items: [
          { field: 'count', operator: '>', value: 5 },
          { field: 'title', operator: 'contains', value: '审批' },
        ],
      },
      {
        logic: 'AND',
        items: [
          { field: 'multi', operator: 'in', value: ['x', 'y'] },
          { field: 'count', operator: '!=', value: '3' },
        ],
      },
    ];

    const ctx = {
      formData: {
        count: '2',
        multi: ['y', 'z'],
        note: '',
        status: 'pending',
        title: '请假审批单',
      },
      vars: { role: 'admin', tags: ['vue', 'ts'] },
    };

    for (const cond of conditions) {
      const expected = evaluateCondition(cond, ctx);
      const compiledExpr = compileConditionGroup(cond, sfcCtx);
      const helpers = emitConditionHelpers(sfcCtx);
      // eslint-disable-next-line no-new-func
      const actual = new Function(
        'formData',
        'vars',
        'forms',
        `${helpers}\nreturn Boolean(${compiledExpr});`,
      )(ctx.formData, ctx.vars, {});
      expect(actual, `Condition mismatch for ${JSON.stringify(cond)}`).toBe(
        expected,
      );
    }
  });

  it('dual-runs full PageSchema (vars topo sort, reactiveRules hidden/disabled/computedValue revert, methods this/aigen, aigenReady, modal open) identically', async () => {
    const schema: PageSchema = {
      methods: {
        incrementBase: {
          type: 'JSFunction',
          value: `function incrementBase() {
            this.vars.base = this.vars.base + 5;
            aigen.state.$message.success('updated:' + this.vars.base);
            this.openConfirmModal();
          }`,
        },
        markReady: {
          type: 'JSFunction',
          value: `function markReady() {
            this.vars.mountedFlag = true;
          }`,
        },
        openConfirmModal: {
          type: 'JSFunction',
          value: `function openConfirmModal() {
            this.find('detail_modal')?.open?.();
          }`,
        },
      },
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'type', operator: '==', value: 'leave' }],
          },
          effects: { disabled: false, hidden: false },
          id: 'rule_show_reason',
          targetField: 'reason',
        },
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'type', operator: '==', value: 'leave' }],
          },
          effects: { computedValue: 'P1' },
          id: 'rule_const_level',
          targetField: 'level',
        },
      ],
      schemas: [
        {
          id: 'root_page',
          on: {
            aigenReady: [{ id: 'r1', methodName: 'markReady', type: 'custom' }],
          },
          type: 'page',
          children: [
            {
              id: 'main_form',
              type: 'form',
              props: { name: 'default' },
              children: [
                {
                  id: 'f_type',
                  type: 'input',
                  field: 'type',
                  input: true,
                  label: '类型',
                  props: { defaultValue: 'normal' },
                },
                {
                  id: 'f_reason',
                  type: 'input',
                  field: 'reason',
                  input: true,
                  label: '原因',
                },
                {
                  id: 'f_level',
                  type: 'input',
                  field: 'level',
                  input: true,
                  label: '级别',
                  props: { defaultValue: 'P3' },
                },
              ],
            },
            {
              id: 'summary_text',
              type: 'span',
              props: {
                text: {
                  type: 'JSExpression',
                  value:
                    // eslint-disable-next-line no-template-curly-in-string
                    '`base=${vars.base},doubled=${vars.doubled},ready=${vars.mountedFlag}`',
                },
              },
            },
            {
              id: 'btn_inc',
              type: 'button',
              label: '增加',
              on: {
                click: [
                  { id: 'c1', methodName: 'incrementBase', type: 'custom' },
                ],
              },
            },
            {
              id: 'detail_modal',
              type: 'modal',
              label: '详情弹窗',
              children: [
                { id: 'm_txt', type: 'span', props: { text: '弹窗已打开' } },
              ],
            },
          ],
        },
      ],
      vars: {
        base: 15,
        // 故意倒序声明，验证 Kahn 拓扑排序：doubled 依赖 base
        doubled: { type: 'JSExpression', value: 'vars.base * 2' },
        mountedFlag: false,
      },
    };

    // 1. 运行 aigen-designer 原生 runtime 验证基准结果
    const pageManager = createPageManager();
    pageManager.setDesignMode(false);
    pageManager.setPageSchema(schema);
    expect(pageManager.vars.value.base).toBe(15);
    expect(pageManager.vars.value.doubled).toBe(30);

    // 2. 生成纯净 JS 单页 SFC，经 vue/compiler-sfc 编译并真实挂载运行
    const generated = await generatePageSfc(schema, {
      format: false,
      lang: 'js',
      targetUi: 'element-plus',
    });
    const { epMessages, wrapper } = compileAndMountGeneratedJsSfc(
      generated.sfcContent,
    );
    await nextTick();

    // 验证 Kahn 拓扑排序 + aigenReady onMounted 与原生一致
    expect(wrapper.text()).toContain('base=15,doubled=30,ready=true');

    // 验证 reactiveRules：初始 type='normal' 时 reason 被隐藏（elseEffects 自动反演），level='P3'
    expect(wrapper.find('[data-prop="reason"]').exists()).toBe(false);
    const levelInput = wrapper.find('[data-prop="level"] input');
    expect((levelInput.element as HTMLInputElement).value).toBe('P3');

    // 切换 type='leave' -> reason 显示，level 自动写入 'P1'
    const typeInput = wrapper.find('[data-prop="type"] input');
    await typeInput.setValue('leave');
    await nextTick();
    expect(wrapper.find('[data-prop="reason"]').exists()).toBe(true);
    expect((levelInput.element as HTMLInputElement).value).toBe('P1');

    // 切回 type='normal' -> reason 再次隐藏，level 常量 computedValue 复位回原值 'P3'！
    await typeInput.setValue('normal');
    await nextTick();
    expect(wrapper.find('[data-prop="reason"]').exists()).toBe(false);
    expect((levelInput.element as HTMLInputElement).value).toBe('P3');

    // 点击按钮触发 pageSchema.methods（含 this.vars、aigen.state.$message、this.openConfirmModal 兄弟方法互调、this.find('detail_modal').open()）
    expect(wrapper.find('.mock-dialog').exists()).toBe(false);
    await wrapper.find('button').trigger('click');
    await nextTick();
    expect(wrapper.text()).toContain('base=20,doubled=30,ready=true');
    expect(epMessages).toEqual([{ level: 'success', text: 'updated:20' }]);
    expect(wrapper.find('.mock-dialog').exists()).toBe(true);

    wrapper.unmount();
  });
});
