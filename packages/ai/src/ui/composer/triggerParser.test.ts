import { describe, expect, it } from 'vitest';

import { detectActiveTrigger, replaceTriggerRange } from './triggerParser';

describe('triggerParser', () => {
  it('detects @ trigger at start of input', () => {
    expect(detectActiveTrigger('@btn', 4)).toEqual({
      end: 4,
      query: 'btn',
      start: 0,
      trigger: '@',
    });
  });

  it('detects @ trigger after whitespace or Chinese punctuation', () => {
    expect(detectActiveTrigger('修改 @提交', 6)).toEqual({
      end: 6,
      query: '提交',
      start: 3,
      trigger: '@',
    });
    expect(detectActiveTrigger('请参考，@var', 8)).toEqual({
      end: 8,
      query: 'var',
      start: 4,
      trigger: '@',
    });
  });

  it('does not trigger @ inside an email address', () => {
    expect(detectActiveTrigger('user@example.com', 10)).toBeNull();
  });

  it('detects / trigger at start of line or after whitespace', () => {
    expect(detectActiveTrigger('/mo', 3)).toEqual({
      end: 3,
      query: 'mo',
      start: 0,
      trigger: '/',
    });
    expect(detectActiveTrigger('hello\n/new', 10)).toEqual({
      end: 10,
      query: 'new',
      start: 6,
      trigger: '/',
    });
  });

  it('does not trigger / inside URLs or paths', () => {
    expect(detectActiveTrigger('https://chatgpt.com/test', 24)).toBeNull();
    expect(detectActiveTrigger('src/components/button', 18)).toBeNull();
  });

  it('returns null after whitespace closes a trigger', () => {
    expect(detectActiveTrigger('@button 样式', 10)).toBeNull();
    expect(detectActiveTrigger('/mode agent', 11)).toBeNull();
  });

  it('replaces the exact trigger range and keeps trailing text', () => {
    const text = '帮我修改 @btn 的样式';
    const match = detectActiveTrigger(text, 9);
    expect(match).not.toBeNull();
    if (!match) return;
    const replaced = replaceTriggerRange(text, match, '提交按钮 ');
    expect(replaced).toEqual({
      caret: 10,
      text: '帮我修改 提交按钮  的样式',
    });
  });
});
