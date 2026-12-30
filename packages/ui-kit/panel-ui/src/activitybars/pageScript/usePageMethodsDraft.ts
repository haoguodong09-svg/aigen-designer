import type { PageMethods, PageSchema } from '@aigen-designer/types';

import { computed, ref } from 'vue';

import {
  buildScriptFromMethods,
  normalizeLineBreaks,
  parseScriptToMethods,
} from './methodCodec';

export interface UsePageMethodsDraftOptions {
  onAfterSave?: (methods: PageMethods) => void;
  pageSchema: PageSchema;
}

export function usePageMethodsDraft(options: UsePageMethodsDraftOptions) {
  const { onAfterSave, pageSchema } = options;

  const savedScript = ref(buildScriptFromMethods(pageSchema.methods));
  const draftScript = ref(savedScript.value);
  const parseError = ref('');
  const conflict = ref(false);
  const isSaving = ref(false);

  const isDirty = computed(
    () =>
      normalizeLineBreaks(draftScript.value) !==
      normalizeLineBreaks(savedScript.value),
  );

  function setDraft(code: string) {
    draftScript.value = code ?? '';
    parseError.value = '';
  }

  function syncFromPageSchema(force = false) {
    const nextText = buildScriptFromMethods(pageSchema.methods);
    if (!force && isDirty.value) {
      // 外部变更与当前草稿一致：视为已同步，不再误报冲突
      if (
        normalizeLineBreaks(nextText) === normalizeLineBreaks(draftScript.value)
      ) {
        conflict.value = false;
        parseError.value = '';
        savedScript.value = nextText;
        return;
      }
      // 外部文本与草稿不同（即使回退到旧基线 savedScript）仍需提示冲突
      conflict.value = true;
      return;
    }
    conflict.value = false;
    parseError.value = '';
    savedScript.value = nextText;
    draftScript.value = nextText;
  }

  function resetDraft() {
    syncFromPageSchema(true);
  }

  async function save(rawCode?: string): Promise<boolean> {
    const code = rawCode ?? draftScript.value;
    draftScript.value = code;

    if (normalizeLineBreaks(code) === normalizeLineBreaks(savedScript.value)) {
      return false;
    }

    isSaving.value = true;
    try {
      const result = await parseScriptToMethods(code);
      if (!result.ok || !result.methods) {
        const loc =
          result.error?.line === undefined
            ? ''
            : `（第 ${result.error.line} 行${
                result.error.column === undefined
                  ? ''
                  : `，第 ${result.error.column} 列`
              }）`;
        parseError.value = `${result.error?.message ?? '语法错误'}${loc}`;
        return false;
      }

      pageSchema.methods = result.methods;
      const canonical = buildScriptFromMethods(result.methods);
      savedScript.value = canonical;
      draftScript.value = canonical;
      parseError.value = '';
      conflict.value = false;
      onAfterSave?.(result.methods);
      return true;
    } finally {
      isSaving.value = false;
    }
  }

  return {
    conflict,
    draftScript,
    isDirty,
    isSaving,
    parseError,
    resetDraft,
    save,
    savedScript,
    setDraft,
    syncFromPageSchema,
  };
}
