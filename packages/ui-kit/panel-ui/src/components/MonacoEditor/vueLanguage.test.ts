import type * as Monaco from 'monaco-editor';

import { describe, expect, it, vi } from 'vitest';

import { registerVueLanguage } from './vueLanguage';

function createMockMonaco(existingLanguages: Array<{ id: string }> = []) {
  let registeredDef: any = null;
  let languageConfig: any = null;
  let monarchDef: any = null;

  const monaco = {
    languages: {
      getLanguages: vi.fn(() => existingLanguages),
      register: vi.fn((def) => {
        registeredDef = def;
        existingLanguages.push(def);
      }),
      setLanguageConfiguration: vi.fn((_id, cfg) => {
        languageConfig = cfg;
      }),
      setMonarchTokensProvider: vi.fn((_id, def) => {
        monarchDef = def;
      }),
    },
  } as unknown as typeof Monaco;

  return {
    getLanguageConfig: () => languageConfig,
    getMonarchDef: () => monarchDef,
    getRegisteredDef: () => registeredDef,
    monaco,
  };
}

/**
 * 轻量 Monarch 状态机执行器：用于验证状态压栈、switchTo 替换与 @pop 退栈，
 * 避免仅靠静态正则扫描漏检自闭合标签状态残留问题。
 */
function runMonarchStateTrace(
  tokenizer: Record<string, Array<[RegExp, ...any[]]>>,
  lines: string[],
) {
  const stack: string[] = ['root'];
  const embeddedStack: string[] = [];
  const emitted: Array<{ line: number; text: string; token: string }> = [];

  const baseState = (s: string) => s.split('.')[0];
  const stateParam = (s: string) => s.split('.').slice(1).join('.');

  for (const [lineIdx, line] of lines.entries()) {
    let rest = line ?? '';
    let guard = 0;
    while (rest.length > 0 && guard++ < 500) {
      const currentFull = stack.at(-1) ?? 'root';
      const rules = tokenizer[baseState(currentFull)] ?? [];
      let matched = false;

      for (const rule of rules) {
        const re = rule[0];
        const anchored = new RegExp(`^(?:${re.source})`, re.flags);
        const m = anchored.exec(rest);
        if (!m || m[0].length === 0) continue;
        matched = true;

        const applyAction = (action: any, text: string) => {
          if (typeof action === 'string') {
            emitted.push({ line: lineIdx + 1, text, token: action });
            return false;
          }
          if (!action || typeof action !== 'object') return false;
          const rematch = action.token === '@rematch';
          if (!rematch && typeof action.token === 'string') {
            emitted.push({ line: lineIdx + 1, text, token: action.token });
          }
          if (action.nextEmbedded === '@pop') {
            embeddedStack.pop();
          } else if (typeof action.nextEmbedded === 'string') {
            const lang = action.nextEmbedded.replace(
              '$S2',
              stateParam(currentFull),
            );
            embeddedStack.push(lang);
          }
          if (action.switchTo) {
            const target = String(action.switchTo).replace(/^@/, '');
            stack[stack.length - 1] = target;
          } else if (action.next === '@pop') {
            if (stack.length > 1) stack.pop();
          } else if (typeof action.next === 'string') {
            stack.push(action.next.replace(/^@/, ''));
          }
          return rematch;
        };

        let rematch = false;
        if (Array.isArray(rule[1])) {
          const actions = rule[1];
          for (const [i, action] of actions.entries()) {
            const groupText = m[i + 1] ?? '';
            if (applyAction(action, groupText)) rematch = true;
          }
        } else if (rule.length >= 3) {
          emitted.push({
            line: lineIdx + 1,
            text: m[0],
            token: String(rule[1]),
          });
          const next = String(rule[2]);
          if (next === '@pop') {
            if (stack.length > 1) stack.pop();
          } else {
            stack.push(next.replace(/^@/, ''));
          }
        } else {
          rematch = applyAction(rule[1], m[0]);
        }

        if (!rematch) {
          rest = rest.slice(m[0].length);
        }
        break;
      }

      if (!matched) {
        rest = rest.slice(1);
      }
    }
  }

  return { embeddedStack, emitted, stack };
}

describe('registerVueLanguage (Monaco Vue 3 SFC Monarch)', () => {
  it('registers vue language once and never overrides an externally registered vue language', () => {
    const external = createMockMonaco([{ id: 'vue' }]);
    registerVueLanguage(external.monaco);
    expect(external.monaco.languages.register).not.toHaveBeenCalled();
    expect(
      external.monaco.languages.setMonarchTokensProvider,
    ).not.toHaveBeenCalled();

    const fresh = createMockMonaco([]);
    registerVueLanguage(fresh.monaco);
    expect(fresh.monaco.languages.register).toHaveBeenCalledTimes(1);
    expect(fresh.getRegisteredDef()?.id).toBe('vue');
    expect(fresh.getMonarchDef()?.start).toBe('root');
    expect(Object.keys(fresh.getMonarchDef()?.tokenizer ?? {})[0]).toBe('root');

    // 幂等：重复调用不覆盖
    registerVueLanguage(fresh.monaco);
    expect(fresh.monaco.languages.register).toHaveBeenCalledTimes(1);
    expect(
      fresh.monaco.languages.setMonarchTokensProvider,
    ).toHaveBeenCalledTimes(1);
  });

  it('enforces tag boundaries so <script-editor> / <style-panel> do not enter script/style states', () => {
    const { getMonarchDef, monaco } = createMockMonaco([]);
    registerVueLanguage(monaco);
    const tokenizer = getMonarchDef().tokenizer;

    const trace = runMonarchStateTrace(tokenizer, [
      '<template>',
      '  <script-editor /><style-panel>hi</style-panel>',
      '</template>',
    ]);
    expect(trace.stack).toEqual(['root']);
    expect(trace.embeddedStack).toEqual([]);
    expect(
      trace.emitted.some((t) => t.token === 'tag' && t.text === 'style-panel'),
    ).toBe(true);
  });

  it('returns cleanly to root after self-closing <script lang="ts" /> and <style lang="scss" />', () => {
    const { getMonarchDef, monaco } = createMockMonaco([]);
    registerVueLanguage(monaco);
    const tokenizer = getMonarchDef().tokenizer;

    const trace = runMonarchStateTrace(tokenizer, [
      '<script setup lang="ts" src="./logic.ts" />',
      '<style scoped lang="scss" src="./page.scss" />',
      '<template>',
      '  <div class="box">{{ count }}</div>',
      '</template>',
    ]);
    expect(trace.stack).toEqual(['root']);
    expect(trace.embeddedStack).toEqual([]);
    expect(
      trace.emitted.some(
        (t) => t.line === 3 && t.token === 'tag' && t.text === 'template',
      ),
    ).toBe(true);
    expect(
      trace.emitted.some(
        (t) => t.line === 4 && t.token === 'tag' && t.text === 'div',
      ),
    ).toBe(true);
  });

  it('handles normal <script setup lang="ts">, <style scoped lang="less">, and multiline > / => template attributes', () => {
    const { getMonarchDef, monaco } = createMockMonaco([]);
    registerVueLanguage(monaco);
    const tokenizer = getMonarchDef().tokenizer;

    const trace = runMonarchStateTrace(tokenizer, [
      '<script setup lang="ts">',
      'const vars = reactive<Record<string, any>>({});',
      '</script>',
      '<template>',
      '  <a-button',
      '    :disabled="count > 0"',
      '    @click="',
      '      () => count > 1',
      '    "',
      '  >{{ count }}</a-button>',
      '</template>',
      '<style scoped lang="less">',
      '.box { color: red; }',
      '</style>',
    ]);

    expect(trace.stack).toEqual(['root']);
    expect(trace.embeddedStack).toEqual([]);
    // 确认多行属性中的 () => count > 1 全部保持在 attribute.value 内
    expect(
      trace.emitted.some(
        (t) =>
          t.line === 8 &&
          t.token === 'attribute.value' &&
          t.text.includes('() => count > 1'),
      ),
    ).toBe(true);
    // 确认 </style> 后完整退回 root
    expect(
      trace.emitted.some(
        (t) => t.line === 14 && t.token === 'tag' && t.text === 'style',
      ),
    ).toBe(true);
  });
});
