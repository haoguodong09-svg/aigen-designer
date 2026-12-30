import type { PageSchema } from '@aigen-designer/types';

import { mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';

import { describe, expect, it, vi } from 'vitest';
/* eslint-disable perfectionist/sort-imports */
import { createPluginManager, pluginManager } from '@aigen-designer/manager';
import { DESIGNER_CONTEXT_KEY } from '@aigen-designer/hooks';
import { setupAntd } from '@aigen-designer/antd';
import { setupElementPlus } from '@aigen-designer/element-plus';

import { ANTD_ONLY_COMPONENT_TYPES } from '../../../ai/src/context/componentKnowledge';
/* eslint-enable perfectionist/sort-imports */
import * as generateMod from '../generate';
import { generatePageSfc } from '../generate';
import CodegenModal from '../ui/CodegenModal.vue';
import { useCodegenModalState } from '../ui/runtime';
import { validateVueSfc } from '../validator/sfcValidator';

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

describe('Wave 3B follow-up checks (TS return type annotations, CodegenModal error footer, EP component gap parity)', () => {
  it('ANTD_ONLY_COMPONENT_TYPES matches actual setupAntd minus setupElementPlus registrations', () => {
    const antdPm = createPluginManager();
    const epPm = createPluginManager();
    setupAntd(antdPm);
    setupElementPlus(epPm);

    const antdTypes = new Set(
      Object.keys(antdPm.component.getComponentConfigs()),
    );
    const epTypes = new Set(Object.keys(epPm.component.getComponentConfigs()));
    const diff = [...antdTypes].filter((t) => !epTypes.has(t)).sort();
    expect(diff).toEqual([...ANTD_ONLY_COMPONENT_TYPES].sort());
  });

  it('hasTrailingTokensAfterFunctionBody accepts valid TS object return type unions/intersections/arrays/generics and rejects trailing junk', async () => {
    const validMethods: Record<string, { type: 'JSFunction'; value: string }> =
      {
        retArray: {
          type: 'JSFunction',
          value: 'function retArray(): { a: number }[] { return []; }',
        },
        retBigInt: {
          type: 'JSFunction',
          value: 'function retBigInt(): { a: number } | 0n { return 0n; }',
        },
        retCommentBeforeColon: {
          type: 'JSFunction',
          value:
            'function retCommentBeforeColon() /* note */ : { a: number } | null { return null; }',
        },
        retCommentUnion: {
          type: 'JSFunction',
          value:
            'function retCommentUnion(): { a: number } /* note */ | null { return null; }',
        },
        retFnReturnObj: {
          type: 'JSFunction',
          value:
            'function retFnReturnObj(): () => { a: number } { return () => ({ a: 1 }); }',
        },
        retGeneric: {
          type: 'JSFunction',
          value:
            'function retGeneric(): Promise<{ a: number } | null> { return Promise.resolve(null); }',
        },
        retGenericArrowDefault: {
          type: 'JSFunction',
          value:
            'function retGenericArrowDefault<T = () => { a: number }>(): { a: number } | null { return null; }',
        },
        retIndexed: {
          type: 'JSFunction',
          value: "function retIndexed(): { a: number }['a'] { return 1; }",
        },
        retIntersection: {
          type: 'JSFunction',
          value:
            "function retIntersection(): { a: number } & { b: string } { return { a: 1, b: 'x' }; }",
        },
        retNegNum: {
          type: 'JSFunction',
          value: 'function retNegNum(): { a: number } | -1 { return -1; }',
        },
        retNested: {
          type: 'JSFunction',
          value:
            'function retNested(): { a: { b: number } } | undefined { return undefined; }',
        },
        retNestedTemplate: {
          type: 'JSFunction',
          value:
            // eslint-disable-next-line no-template-curly-in-string
            "function retNestedTemplate(): `${`a_${string}`}` | { a: number } { return 'a_1'; }",
        },
        retNumUnion: {
          type: 'JSFunction',
          value: 'function retNumUnion(): { a: number } | 1 { return 1; }',
        },
        retParenArray: {
          type: 'JSFunction',
          value:
            'function retParenArray(): ({ a: number } | null)[] { return []; }',
        },
        retPredicate: {
          type: 'JSFunction',
          value:
            'function retPredicate(x: unknown): x is { a: number } { return Boolean(x); }',
        },
        retTemplateUnion: {
          type: 'JSFunction',
          value:
            // eslint-disable-next-line no-template-curly-in-string
            "function retTemplateUnion(): `k_${string}` | { a: number } { return 'k_1'; }",
        },
        retUnion: {
          type: 'JSFunction',
          value: 'function retUnion(): { a: number } | null { return null; }',
        },
        retUnionReversed: {
          type: 'JSFunction',
          value:
            'function retUnionReversed(): string | { a: number } { return { a: 1 }; }',
        },
      };

    const validSchema: PageSchema = {
      methods: validMethods,
      schemas: [{ id: 'root', type: 'page', children: [] }],
      vars: {},
    };
    const validRes = await generatePageSfc(validSchema, {
      format: false,
      lang: 'ts',
      targetUi: 'element-plus',
    });
    expect(
      validRes.diagnostics.filter((d) => d.code === 'INVALID_METHOD_SYNTAX'),
    ).toEqual([]);
    const parsed = validateVueSfc(validRes.files[0].fileContent);
    expect(parsed.errors).toEqual([]);

    const invalidSchema: PageSchema = {
      methods: {
        badArray: {
          type: 'JSFunction',
          value: 'function badArray(): { a: number }[] { return []; } + 1',
        },
        badBigInt: {
          type: 'JSFunction',
          value: 'function badBigInt(): { a: number } | 0n { return 0n; } + 1',
        },
        badCommentBeforeColon: {
          type: 'JSFunction',
          value:
            'function badCommentBeforeColon() /* note */ : { a: number } | null { return null; } + 1',
        },
        badCondNum: {
          type: 'JSFunction',
          value:
            'function badCondNum<T>(x: T): T extends string ? 1 : 2 { return 1 as any; } + 1',
        },
        badGenericArrowDefault: {
          type: 'JSFunction',
          value:
            'function badGenericArrowDefault<T = () => { a: number }>(): { a: number } | null { return null; } + 1',
        },
        badNegNum: {
          type: 'JSFunction',
          value: 'function badNegNum(): { a: number } | -1 { return -1; } + 1',
        },
        badNestedTemplate: {
          type: 'JSFunction',
          value:
            // eslint-disable-next-line no-template-curly-in-string
            "function badNestedTemplate(): `${`a_${string}`}` { return 'a_x'; } + 1",
        },
        badNumUnion: {
          type: 'JSFunction',
          value: 'function badNumUnion(): { a: number } | 1 { return 1; } + 1',
        },
        badTmplComment: {
          type: 'JSFunction',
          value:
            // eslint-disable-next-line no-template-curly-in-string
            "function badTmplComment(): `${string /* } */}` { return 'x'; } + 1",
        },
        badUnion: {
          type: 'JSFunction',
          value:
            'function badUnion(): { a: number } | null { return null; } + 1',
        },
      },
      schemas: [{ id: 'root', type: 'page', children: [] }],
      vars: {},
    };
    const invalidRes = await generatePageSfc(invalidSchema, {
      format: false,
      lang: 'ts',
      targetUi: 'element-plus',
    });
    const syntaxDiags = invalidRes.diagnostics.filter(
      (d) => d.code === 'INVALID_METHOD_SYNTAX',
    );
    expect(syntaxDiags).toHaveLength(10);
  });

  it('CodegenModal displays footer error pill when generateCode throws before returning a result', async () => {
    const genSpy = vi
      .spyOn(generateMod, 'generateCode')
      .mockRejectedValue(new Error('模拟出码异常 boom'));
    const modalState = useCodegenModalState();
    const prevErr = pluginManager.global.$message?.error;
    const errSpy = vi.fn();
    pluginManager.global.$message = {
      ...pluginManager.global.$message,
      error: errSpy,
      info: pluginManager.global.$message?.info ?? vi.fn(),
      success: pluginManager.global.$message?.success ?? vi.fn(),
      warning: pluginManager.global.$message?.warning ?? vi.fn(),
    };

    try {
      const wrapper = mount(CodegenModal, {
        attachTo: document.body,
        global: {
          provide: {
            [DESIGNER_CONTEXT_KEY as symbol]: {
              pageSchema: reactive<PageSchema>({
                schemas: [{ id: 'root', type: 'page', children: [] }],
              }),
            },
          },
        },
      });

      modalState.open();
      await waitForCondition(
        () =>
          Boolean(
            document
              .querySelector('.aigen-cg-footer')
              ?.textContent?.includes('模拟出码异常 boom'),
          ),
        'footer error pill',
      );

      const footer = document.querySelector('.aigen-cg-footer');
      if (!footer) throw new Error('footer not found');
      expect(footer.textContent).toContain('出码失败：模拟出码异常 boom');
      const primaryBtn = footer.querySelector(
        '.aigen-cg-btn--primary',
      ) as HTMLButtonElement | null;
      expect(primaryBtn?.disabled).toBe(true);
      expect(errSpy).toHaveBeenCalledWith('出码失败：模拟出码异常 boom');

      modalState.close();
      wrapper.unmount();
    } finally {
      genSpy.mockRestore();
      if (prevErr && pluginManager.global.$message) {
        pluginManager.global.$message.error = prevErr;
      }
    }
  });
});
