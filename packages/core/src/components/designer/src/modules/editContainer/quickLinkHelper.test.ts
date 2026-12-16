import type { ComponentSchema } from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import {
  buildModalSmartPresets,
  isDescendantSchema,
  resolveDefaultTriggerEvent,
  resolveQuickLinkDefaultMode,
  resolveSourceOptions,
  resolveTargetMethodOptions,
  resolveTriggerEventOptions,
} from './quickLinkHelper';

describe('quickLinkHelper', () => {
  it('resolveTargetMethodOptions 兼容 description 与 describe 字段，不再退回纯英文 type', () => {
    const modal: ComponentSchema = {
      id: 'modal_1',
      label: '用户弹窗',
      type: 'modal',
    };
    const options = resolveTargetMethodOptions(modal, [
      { description: '打开模态框', type: 'open' },
      { describe: '自定义关闭', type: 'close' },
      { type: 'toggle' },
    ]);

    expect(options).toEqual([
      { describe: '打开模态框', type: 'open' },
      { describe: '自定义关闭', type: 'close' },
      { describe: 'toggle', type: 'toggle' },
    ]);
  });

  it('链接/标签/按钮与模态框连线时默认切入 method 模式', () => {
    const modal: ComponentSchema = { id: 'm1', type: 'modal' };
    const link: ComponentSchema = { id: 'l1', input: false, type: 'link' };
    const switchNode: ComponentSchema = {
      id: 's1',
      input: true,
      type: 'switch',
    };

    expect(resolveQuickLinkDefaultMode(link, modal, true)).toBe('method');
    expect(resolveQuickLinkDefaultMode(switchNode, modal, true)).toBe('rule');
  });

  it('按钮位于弹窗内部时将关闭弹窗置于快捷预设首位', () => {
    const pageSchemas: ComponentSchema[] = [
      {
        id: 'root',
        type: 'page',
        children: [
          {
            children: [
              { id: 'btn_outer', type: 'button' },
              {
                children: [{ id: 'btn_body', type: 'button' }],
                id: 'modal_1',
                slots: {
                  footer: [{ id: 'btn_footer', type: 'button' }],
                },
                type: 'modal',
              },
            ],
            id: 'root',
            type: 'page',
          },
        ],
      },
    ];

    expect(isDescendantSchema(pageSchemas, 'modal_1', 'btn_body')).toBe(true);
    expect(isDescendantSchema(pageSchemas, 'modal_1', 'btn_footer')).toBe(true);
    expect(isDescendantSchema(pageSchemas, 'modal_1', 'btn_outer')).toBe(false);

    const innerPresets = buildModalSmartPresets({
      isSourceInsideTarget: true,
      triggerEvent: 'click',
    });
    expect(innerPresets.map((p) => p.methodName)).toEqual([
      'close',
      'open',
      'toggle',
    ]);

    const outerPresets = buildModalSmartPresets({
      isSourceInsideTarget: false,
      triggerEvent: 'click',
    });
    expect(outerPresets.map((p) => p.methodName)).toEqual([
      'open',
      'close',
      'toggle',
    ]);
  });

  it('resolveDefaultTriggerEvent 与 resolveTriggerEventOptions 按触发组件事件生成默认事件', () => {
    expect(
      resolveDefaultTriggerEvent({ id: 'l1', type: 'link' }, [
        { type: 'click' },
      ]),
    ).toBe('click');
    expect(
      resolveDefaultTriggerEvent({ id: 't1', type: 'tag' }, [
        { type: 'close' },
      ]),
    ).toBe('close');

    const tagEvents = resolveTriggerEventOptions([
      { description: '关闭标签时', type: 'close' },
    ]);
    expect(tagEvents[0]).toEqual({
      label: '关闭标签时 (close)',
      value: 'close',
    });
  });

  it('resolveSourceOptions 优先读取 props.options 并兼容旧版 componentProps.options', () => {
    const selectNode: ComponentSchema = {
      id: 'sel_1',
      input: true,
      props: {
        options: [
          { label: '通过', value: 'pass' },
          { label: '驳回', value: 'reject' },
        ],
      },
      type: 'select',
    };
    expect(resolveSourceOptions(selectNode)).toEqual([
      { label: '通过', value: 'pass' },
      { label: '驳回', value: 'reject' },
    ]);

    const legacyRadioNode: ComponentSchema = {
      componentProps: {
        options: ['A', 'B'],
      },
      id: 'rad_1',
      input: true,
      type: 'radio',
    };
    expect(resolveSourceOptions(legacyRadioNode)).toEqual([
      { label: 'A', value: 'A' },
      { label: 'B', value: 'B' },
    ]);

    const checkboxWithOptions: ComponentSchema = {
      id: 'chk_1',
      input: true,
      props: {
        options: [{ label: '选项1', value: 'opt1' }],
      },
      type: 'checkbox',
    };
    expect(resolveSourceOptions(checkboxWithOptions)).toEqual([
      { label: '选项1', value: 'opt1' },
    ]);

    const booleanSwitch: ComponentSchema = {
      id: 'sw_1',
      input: true,
      type: 'switch',
    };
    expect(resolveSourceOptions(booleanSwitch)).toEqual([
      { label: '开启 / 选中 (true)', value: true },
      { label: '关闭 / 未选 (false)', value: false },
    ]);
  });
});
