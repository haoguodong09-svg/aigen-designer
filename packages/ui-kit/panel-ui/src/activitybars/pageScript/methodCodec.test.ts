import { describe, expect, it } from 'vitest';

import {
  buildScriptFromMethods,
  ensureFunctionName,
  isValidMethodName,
  parseScriptToMethods,
} from './methodCodec';

describe('methodCodec', () => {
  it('空 methods 生成空编辑器文本', () => {
    expect(buildScriptFromMethods(undefined)).toBe('');
    expect(buildScriptFromMethods({})).toBe('');
  });

  it('methods 生成标准命名函数文本', () => {
    const code = buildScriptFromMethods({
      handleSubmit: {
        type: 'JSFunction',
        value: 'async function handleSubmit() {\n  return 1;\n}',
      },
      refresh: {
        type: 'JSFunction',
        value: 'function refresh() {\n  return 2;\n}',
      },
    });
    expect(code).toContain('async function handleSubmit()');
    expect(code).toContain('function refresh()');
  });

  it('正确解析普通函数与 async 函数为 JSFunction schema', async () => {
    const result = await parseScriptToMethods(`
      const ignored = 123;
      console.log('ignored');

      function refresh() {
        return 1;
      }

      async function handleSubmit(val) {
        return await Promise.resolve(val);
      }
    `);

    expect(result.ok).toBe(true);
    expect(Object.keys(result.methods ?? {})).toEqual([
      'refresh',
      'handleSubmit',
    ]);
    expect(result.methods?.refresh.type).toBe('JSFunction');
    expect(result.methods?.handleSubmit.value).toContain(
      'async function handleSubmit(val)',
    );
  });

  it('语法错误返回行列信息', async () => {
    const result = await parseScriptToMethods(
      'function broken( {\n  return 1;\n}',
    );
    expect(result.ok).toBe(false);
    expect(result.error?.line).toBeDefined();
    expect(result.error?.column).toBeDefined();
  });

  it('校验方法名并拦截危险 key', () => {
    expect(isValidMethodName('handleSubmit')).toBe(true);
    expect(isValidMethodName('123invalid')).toBe(false);
    expect(isValidMethodName('__proto__')).toBe(false);
    expect(isValidMethodName('constructor')).toBe(false);
    expect(isValidMethodName('prototype')).toBe(false);
  });

  it('ensureFunctionName 规范化函数名', () => {
    expect(ensureFunctionName('function old() { return 1; }', 'nextFn')).toBe(
      'function nextFn() { return 1; }',
    );
    expect(ensureFunctionName('return 1;', 'nextFn')).toContain(
      'function nextFn()',
    );
  });
});
