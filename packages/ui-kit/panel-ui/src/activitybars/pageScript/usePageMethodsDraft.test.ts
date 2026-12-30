import type { PageSchema } from '@aigen-designer/types';

import { describe, expect, it, vi } from 'vitest';

import { buildScriptFromMethods } from './methodCodec';
import { usePageMethodsDraft } from './usePageMethodsDraft';

describe('usePageMethodsDraft', () => {
  it('管理草稿、脏状态、保存与历史回调', async () => {
    const onAfterSave = vi.fn();
    const pageSchema: PageSchema = {
      methods: {
        init: {
          type: 'JSFunction',
          value: 'function init() {\n  return 1;\n}',
        },
      },
      schemas: [],
    };

    const draft = usePageMethodsDraft({ onAfterSave, pageSchema });
    expect(draft.isDirty.value).toBe(false);
    expect(draft.draftScript.value).toContain('function init()');

    draft.setDraft('function init() {\n  return 2;\n}');
    expect(draft.isDirty.value).toBe(true);

    const saved = await draft.save();
    expect(saved).toBe(true);
    expect(draft.isDirty.value).toBe(false);
    expect(pageSchema.methods?.init.value).toContain('return 2;');
    expect(onAfterSave).toHaveBeenCalledTimes(1);
  });

  it('语法错误时不写入 Schema 且不触发保存回调', async () => {
    const onAfterSave = vi.fn();
    const pageSchema: PageSchema = {
      methods: {},
      schemas: [],
    };

    const draft = usePageMethodsDraft({ onAfterSave, pageSchema });
    draft.setDraft('function broken( {');
    const saved = await draft.save();

    expect(saved).toBe(false);
    expect(draft.parseError.value).toBeTruthy();
    expect(pageSchema.methods).toEqual({});
    expect(onAfterSave).not.toHaveBeenCalled();
  });

  it('外部 methods 更新时干净草稿自动同步，脏草稿标记冲突不覆盖', () => {
    const pageSchema: PageSchema = {
      methods: {},
      schemas: [],
    };

    const draft = usePageMethodsDraft({ pageSchema });
    pageSchema.methods = {
      refresh: {
        type: 'JSFunction',
        value: 'function refresh() {}',
      },
    };
    draft.syncFromPageSchema(false);
    expect(draft.conflict.value).toBe(false);
    expect(draft.draftScript.value).toContain('function refresh()');

    draft.setDraft('function localDraft() {}');
    pageSchema.methods = {
      external: {
        type: 'JSFunction',
        value: 'function external() {}',
      },
    };
    draft.syncFromPageSchema(false);
    expect(draft.conflict.value).toBe(true);
    expect(draft.draftScript.value).toContain('localDraft');

    draft.resetDraft();
    expect(draft.conflict.value).toBe(false);
    expect(draft.draftScript.value).toContain('function external()');
  });

  it('脏草稿与外部新文本一致时视为已同步，不再误报冲突', () => {
    const pageSchema: PageSchema = {
      methods: {},
      schemas: [],
    };
    const draft = usePageMethodsDraft({ pageSchema });
    const nextMethods = {
      synced: {
        type: 'JSFunction' as const,
        value: 'function synced() {\n  return 1;\n}',
      },
    };
    draft.setDraft(buildScriptFromMethods(nextMethods));
    expect(draft.isDirty.value).toBe(true);

    pageSchema.methods = nextMethods;
    draft.syncFromPageSchema(false);

    expect(draft.conflict.value).toBe(false);
    expect(draft.isDirty.value).toBe(false);
    expect(draft.savedScript.value).toContain('function synced()');
    expect(draft.draftScript.value).toContain('function synced()');
  });

  it('脏草稿下外部回退到旧基线（nextText 与 savedScript 相同）仍保持冲突提示', () => {
    const initialMethods = {
      init: {
        type: 'JSFunction' as const,
        value: 'function init() {\n  return 1;\n}',
      },
    };
    const pageSchema: PageSchema = {
      methods: initialMethods,
      schemas: [],
    };
    const draft = usePageMethodsDraft({ pageSchema });
    draft.setDraft('function localDraft() {\n  return 2;\n}');
    expect(draft.isDirty.value).toBe(true);

    pageSchema.methods = {
      init: {
        type: 'JSFunction',
        value: 'function init() {\n  return 1;\n}',
      },
    };
    draft.syncFromPageSchema(false);

    expect(draft.conflict.value).toBe(true);
    expect(draft.isDirty.value).toBe(true);
    expect(draft.draftScript.value).toContain('localDraft');
  });
});
