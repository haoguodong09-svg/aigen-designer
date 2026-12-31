import type * as Monaco from 'monaco-editor';

/**
 * 为 MonacoEditor 注册轻量 Vue 3 SFC Monarch 语法高亮：
 * - `<script lang="ts|typescript">` 嵌入 `text/typescript`
 * - `<script>` 嵌入 `text/javascript`
 * - `<style lang="less|scss">` 嵌入对应预处理器或 `text/css`
 * - `<template>` 支持 HTML 标签、多行属性、Vue 指令（`v-*` / `:` / `@` / `#`）与 `{{ ... }}` 插值高亮
 *
 * 状态栈约定：`<script>` / `<style>` 各子状态之间均使用 `switchTo` 替换，
 * 栈深恒为 2（`root -> 当前块状态`），确保任意 `/>` 自闭合或闭合标签都精确退回 `root`。
 * 若外部（如 `@shikijs/monaco`）已提前注册 `vue` 语言，则跳过以避免覆盖。
 */
export function registerVueLanguage(monaco: typeof Monaco): void {
  const alreadyRegistered = monaco.languages
    .getLanguages()
    .some((lang) => lang.id === 'vue');
  if (alreadyRegistered) return;

  monaco.languages.register({
    aliases: ['Vue', 'vue'],
    extensions: ['.vue'],
    id: 'vue',
  });

  monaco.languages.setLanguageConfiguration('vue', {
    autoClosingPairs: [
      { close: '}', open: '{' },
      { close: ']', open: '[' },
      { close: ')', open: '(' },
      { close: '"', open: '"' },
      { close: "'", open: "'" },
      { close: ' -->', open: '<!--' },
    ],
    brackets: [
      ['<!--', '-->'],
      ['<', '>'],
      ['{', '}'],
      ['(', ')'],
    ],
    comments: {
      blockComment: ['<!--', '-->'],
    },
    surroundingPairs: [
      { close: '"', open: '"' },
      { close: "'", open: "'" },
      { close: '}', open: '{' },
      { close: ']', open: '[' },
      { close: ')', open: '(' },
      { close: '>', open: '<' },
    ],
  });

  monaco.languages.setMonarchTokensProvider('vue', {
    defaultToken: '',
    ignoreCase: false,
    start: 'root',
    /* eslint-disable perfectionist/sort-objects */
    tokenizer: {
      root: [
        [/<!DOCTYPE/i, 'metatag', '@doctype'],
        [/<!--/, 'comment', '@comment'],
        [/\{\{/, { next: '@interpolation', token: 'delimiter.bracket' }],
        [
          /(<)((?:[\w-]+:)?[\w-]+)(\s*)(\/>)/,
          ['delimiter', 'tag', '', 'delimiter'],
        ],
        [
          /(<)(script)(?=[\s/>]|$)/,
          ['delimiter', { next: '@script', token: 'tag' }],
        ],
        [
          /(<)(style)(?=[\s/>]|$)/,
          ['delimiter', { next: '@style', token: 'tag' }],
        ],
        [
          /(<)((?:[\w-]+:)?[\w-]+)/,
          ['delimiter', { next: '@otherTag', token: 'tag' }],
        ],
        [
          /(<\/)((?:[\w-]+:)?[\w-]+)/,
          ['delimiter', { next: '@otherTag', token: 'tag' }],
        ],
        [/</, 'delimiter'],
        [/[^<{]+/, ''],
        [/\{/, ''],
      ],
      comment: [
        [/-->/, 'comment', '@pop'],
        [/[^-]+/, 'comment.content'],
        [/./, 'comment.content'],
      ],
      doctype: [
        [/[^>]+/, 'metatag.content'],
        [/>/, 'metatag', '@pop'],
      ],
      interpolation: [
        [/\}\}/, { next: '@pop', token: 'delimiter.bracket' }],
        [/'[^']*'/, 'string'],
        [/"[^"]*"/, 'string'],
        [/\b\d+(?:\.\d+)?\b/, 'number'],
        [/[a-z_$][\w$]*/i, 'identifier'],
        [/[.?()[\]+\-/*!&|=<>:,]+/, 'operator'],
        [/[ \t\r\n]+/, ''],
        [/./, ''],
      ],
      attrDoubleQuoted: [
        [/"/, 'attribute.value', '@pop'],
        [/[^"]+/, 'attribute.value'],
      ],
      attrSingleQuoted: [
        [/'/, 'attribute.value', '@pop'],
        [/[^']+/, 'attribute.value'],
      ],
      otherTag: [
        [/\/?>/, 'delimiter', '@pop'],
        [/"/, 'attribute.value', '@attrDoubleQuoted'],
        [/'/, 'attribute.value', '@attrSingleQuoted'],
        [/(?:[@:#]|v-)[\w\-:.]+/, 'attribute.name'],
        [/[\w\-:.]+/, 'attribute.name'],
        [/=/, 'delimiter'],
        [/[ \t\r\n]+/, ''],
      ],
      script: [
        [
          /\blang(?=\s*=)/,
          { switchTo: '@scriptAfterLang', token: 'attribute.name' },
        ],
        [/\/>/, 'delimiter', '@pop'],
        [/"/, 'attribute.value', '@attrDoubleQuoted'],
        [/'/, 'attribute.value', '@attrSingleQuoted'],
        [/[\w-]+/, 'attribute.name'],
        [/=/, 'delimiter'],
        [
          />/,
          {
            nextEmbedded: 'text/javascript',
            switchTo: '@scriptEmbedded',
            token: 'delimiter',
          },
        ],
        [/[ \t\r\n]+/, ''],
        [
          /(<\/)(script\s*)(>)/,
          ['delimiter', 'tag', { next: '@pop', token: 'delimiter' }],
        ],
      ],
      scriptAfterLang: [
        [/=/, { switchTo: '@scriptAfterLangEquals', token: 'delimiter' }],
        [/\/>/, 'delimiter', '@pop'],
        [
          />/,
          {
            nextEmbedded: 'text/javascript',
            switchTo: '@scriptEmbedded',
            token: 'delimiter',
          },
        ],
        [/[ \t\r\n]+/, ''],
        [
          /(<\/)(script\s*)(>)/,
          ['delimiter', 'tag', { next: '@pop', token: 'delimiter' }],
        ],
      ],
      scriptAfterLangEquals: [
        [
          /"(?:ts|tsx|typescript)"/,
          {
            switchTo: '@scriptWithLang.text/typescript',
            token: 'attribute.value',
          },
        ],
        [
          /'(?:ts|tsx|typescript)'/,
          {
            switchTo: '@scriptWithLang.text/typescript',
            token: 'attribute.value',
          },
        ],
        [
          /"[^"]*"/,
          {
            switchTo: '@scriptWithLang.text/javascript',
            token: 'attribute.value',
          },
        ],
        [
          /'[^']*'/,
          {
            switchTo: '@scriptWithLang.text/javascript',
            token: 'attribute.value',
          },
        ],
        [/\/>/, 'delimiter', '@pop'],
        [
          />/,
          {
            nextEmbedded: 'text/javascript',
            switchTo: '@scriptEmbedded',
            token: 'delimiter',
          },
        ],
        [/[ \t\r\n]+/, ''],
        [
          /(<\/)(script\s*)(>)/,
          ['delimiter', 'tag', { next: '@pop', token: 'delimiter' }],
        ],
      ],
      scriptWithLang: [
        [/\/>/, 'delimiter', '@pop'],
        [
          />/,
          {
            nextEmbedded: '$S2',
            switchTo: '@scriptEmbedded',
            token: 'delimiter',
          },
        ],
        [/"/, 'attribute.value', '@attrDoubleQuoted'],
        [/'/, 'attribute.value', '@attrSingleQuoted'],
        [/[\w-]+/, 'attribute.name'],
        [/=/, 'delimiter'],
        [/[ \t\r\n]+/, ''],
        [
          /(<\/)(script\s*)(>)/,
          ['delimiter', 'tag', { next: '@pop', token: 'delimiter' }],
        ],
      ],
      scriptEmbedded: [
        [
          /<\/script(?=\s*>)/,
          { nextEmbedded: '@pop', switchTo: '@scriptClose', token: '@rematch' },
        ],
        [/[^<]+/, ''],
      ],
      scriptClose: [
        [
          /(<\/)(script\s*)(>)/,
          ['delimiter', 'tag', { next: '@pop', token: 'delimiter' }],
        ],
      ],
      style: [
        [
          /\blang(?=\s*=)/,
          { switchTo: '@styleAfterLang', token: 'attribute.name' },
        ],
        [/\/>/, 'delimiter', '@pop'],
        [/"/, 'attribute.value', '@attrDoubleQuoted'],
        [/'/, 'attribute.value', '@attrSingleQuoted'],
        [/[\w-]+/, 'attribute.name'],
        [/=/, 'delimiter'],
        [
          />/,
          {
            nextEmbedded: 'text/css',
            switchTo: '@styleEmbedded',
            token: 'delimiter',
          },
        ],
        [/[ \t\r\n]+/, ''],
        [
          /(<\/)(style\s*)(>)/,
          ['delimiter', 'tag', { next: '@pop', token: 'delimiter' }],
        ],
      ],
      styleAfterLang: [
        [/=/, { switchTo: '@styleAfterLangEquals', token: 'delimiter' }],
        [/\/>/, 'delimiter', '@pop'],
        [
          />/,
          {
            nextEmbedded: 'text/css',
            switchTo: '@styleEmbedded',
            token: 'delimiter',
          },
        ],
        [/[ \t\r\n]+/, ''],
        [
          /(<\/)(style\s*)(>)/,
          ['delimiter', 'tag', { next: '@pop', token: 'delimiter' }],
        ],
      ],
      styleAfterLangEquals: [
        [
          /"less"/,
          { switchTo: '@styleWithLang.text/less', token: 'attribute.value' },
        ],
        [
          /'less'/,
          { switchTo: '@styleWithLang.text/less', token: 'attribute.value' },
        ],
        [
          /"scss"/,
          { switchTo: '@styleWithLang.text/x-scss', token: 'attribute.value' },
        ],
        [
          /'scss'/,
          { switchTo: '@styleWithLang.text/x-scss', token: 'attribute.value' },
        ],
        [
          /"[^"]*"/,
          { switchTo: '@styleWithLang.text/css', token: 'attribute.value' },
        ],
        [
          /'[^']*'/,
          { switchTo: '@styleWithLang.text/css', token: 'attribute.value' },
        ],
        [/\/>/, 'delimiter', '@pop'],
        [
          />/,
          {
            nextEmbedded: 'text/css',
            switchTo: '@styleEmbedded',
            token: 'delimiter',
          },
        ],
        [/[ \t\r\n]+/, ''],
        [
          /(<\/)(style\s*)(>)/,
          ['delimiter', 'tag', { next: '@pop', token: 'delimiter' }],
        ],
      ],
      styleWithLang: [
        [/\/>/, 'delimiter', '@pop'],
        [
          />/,
          {
            nextEmbedded: '$S2',
            switchTo: '@styleEmbedded',
            token: 'delimiter',
          },
        ],
        [/"/, 'attribute.value', '@attrDoubleQuoted'],
        [/'/, 'attribute.value', '@attrSingleQuoted'],
        [/[\w-]+/, 'attribute.name'],
        [/=/, 'delimiter'],
        [/[ \t\r\n]+/, ''],
        [
          /(<\/)(style\s*)(>)/,
          ['delimiter', 'tag', { next: '@pop', token: 'delimiter' }],
        ],
      ],
      styleEmbedded: [
        [
          /<\/style(?=\s*>)/,
          { nextEmbedded: '@pop', switchTo: '@styleClose', token: '@rematch' },
        ],
        [/[^<]+/, ''],
      ],
      styleClose: [
        [
          /(<\/)(style\s*)(>)/,
          ['delimiter', 'tag', { next: '@pop', token: 'delimiter' }],
        ],
      ],
    },
    /* eslint-enable perfectionist/sort-objects */
    tokenPostfix: '.vue',
  });
}
