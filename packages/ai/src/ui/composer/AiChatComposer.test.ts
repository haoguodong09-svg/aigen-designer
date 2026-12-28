import type { AiContextAttachment, PageSchema } from '@aigen-designer/types';

import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';

import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { ComponentKnowledgeBase } from '../../context/componentKnowledge';

// 必须在导入依赖 @aigen-designer/base-ui 的组件前求值 manager，避免循环 barrel 初始化异常
import '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import AiChatComposer from './AiChatComposer.vue';

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

const mountedWrappers: Array<ReturnType<typeof mount>> = [];

afterEach(() => {
  while (mountedWrappers.length > 0) {
    mountedWrappers.pop()?.unmount();
  }
});

function createWrapper(
  overrides: Record<string, unknown> = {},
  attachToBody = false,
) {
  const pageSchema: PageSchema = {
    methods: {
      handleSave: {
        type: 'JSFunction',
        value: 'function handleSave() {}',
      },
    },
    schemas: [
      {
        id: 'root',
        label: '页面',
        type: 'page',
        children: [{ id: 'btn_1', label: '提交按钮', type: 'button' }],
      },
    ],
    vars: { userName: 'Alice' },
  };

  const kb = new ComponentKnowledgeBase(() => ({
    button: {
      component: {},
      config: { action: [], attribute: [], event: [], slots: {} },
      defaultSchema: { id: 'btn_tpl', label: '按钮', type: 'button' },
      groupName: '基础元素',
    },
  }));

  const wrapper = mount(AiChatComposer, {
    attachTo: attachToBody ? document.body : undefined,
    props: {
      activeModel: 'GLM-5.3-Flash',
      availableModels: ['GLM-5.3-Flash', 'deepseek-reasoner'],
      isBusy: false,
      knowledgeBase: kb,
      mode: 'agent',
      pageSchema,
      selectedNode: pageSchema.schemas[0].children?.[0] ?? null,
      thinkingEnabled: false,
      tools: [],
      vaultLocked: false,
      ...overrides,
    },
  });
  mountedWrappers.push(wrapper);
  return wrapper;
}

describe('aiChatComposer', () => {
  it('opens @ mention menu, adds chip on Enter, deduplicates, and emits attachments on send', async () => {
    const wrapper = createWrapper();
    const textarea = wrapper.find('textarea');

    await textarea.setValue('@提交');
    await textarea.element.setSelectionRange(3, 3);
    await textarea.trigger('input');
    await nextTick();

    expect(wrapper.find('[role="listbox"]').exists()).toBe(true);
    await textarea.trigger('keydown', { key: 'Enter' });
    await nextTick();

    expect(wrapper.find('.ai-ctx-chip').exists()).toBe(true);
    expect(wrapper.find('.ai-ctx-chip__label').text()).toBe('提交按钮');

    await textarea.setValue('把颜色改成红色');
    await textarea.trigger('keydown', { key: 'Enter' });
    await nextTick();

    const emitted = wrapper.emitted('send');
    expect(emitted).toHaveLength(1);
    expect(emitted?.[0]?.[0]).toBe('把颜色改成红色');
    expect(
      (emitted?.[0]?.[1] as Array<{ id: string }> | undefined)?.[0].id,
    ).toBe('btn_1');
  });

  it('removes last chip with Backspace when input is empty', async () => {
    const wrapper = createWrapper();
    const textarea = wrapper.find('textarea');

    await textarea.setValue('@提交');
    await textarea.trigger('input');
    await textarea.trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(wrapper.findAll('.ai-ctx-chip')).toHaveLength(1);

    await textarea.trigger('keydown', { key: 'Backspace' });
    await nextTick();
    expect(wrapper.findAll('.ai-ctx-chip')).toHaveLength(0);
  });

  it('navigates / nested submenu and updates mode', async () => {
    const wrapper = createWrapper();
    const textarea = wrapper.find('textarea');

    await textarea.setValue('/');
    await textarea.trigger('input');
    await nextTick();

    expect(wrapper.find('[role="listbox"]').exists()).toBe(true);
    // 第一项为「模式 >」，进入二级子菜单
    await textarea.trigger('keydown', { key: 'ArrowRight' });
    await nextTick();
    expect(wrapper.find('.ai-cmenu__head-title').text()).toBe('切换运行模式');

    // 选择第二项「只读问答」
    await textarea.trigger('keydown', { key: 'ArrowDown' });
    await textarea.trigger('keydown', { key: 'Enter' });
    await nextTick();

    expect(wrapper.emitted('updateMode')).toEqual([['ask']]);
  });

  it('toggles independent thinking pill and supports /think slash command', async () => {
    const wrapper = createWrapper({ thinkingEnabled: false });
    const thinkBtn = wrapper.find('.ai-think-pill');

    expect(thinkBtn.attributes('aria-pressed')).toBe('false');
    await thinkBtn.trigger('click');
    expect(wrapper.emitted('updateThinking')).toEqual([[true]]);

    const textarea = wrapper.find('textarea');
    await textarea.setValue('/think');
    await textarea.trigger('input');
    await textarea.trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('updateThinking')).toEqual([[true], [true]]);
  });

  it('does not send or confirm menu while IME is composing', async () => {
    const wrapper = createWrapper();
    const textarea = wrapper.find('textarea');
    await textarea.setValue('你好');
    await textarea.trigger('keydown', { isComposing: true, key: 'Enter' });
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('switches configured provider and model from the grouped picker', async () => {
    const wrapper = createWrapper({
      activeModel: 'GLM-5.3-Flash',
      activeProviderId: 'scnet',
      providerGroups: [
        {
          badge: '代理',
          models: ['GLM-5.3-Flash'],
          providerId: 'scnet',
          providerName: 'SCNet (超算互联网)',
        },
        {
          badge: '已加密',
          models: ['DeepSeek-V4.1-Flash-1214-Event'],
          providerId: 'scnet_ds',
          providerName: 'SCNet (DeepSeek)',
        },
      ],
    });

    await wrapper.find('button[aria-label="选择模型"]').trigger('click');
    await nextTick();

    const groups = wrapper.findAll('.ai-mpicker__group-name');
    expect(groups.map((g) => g.text())).toEqual([
      'SCNet (超算互联网)',
      'SCNet (DeepSeek)',
    ]);

    const options = wrapper.findAll('.ai-mpicker__row');
    await options[1].trigger('click');
    expect(wrapper.emitted('updateProviderModel')).toEqual([
      ['scnet_ds', 'DeepSeek-V4.1-Flash-1214-Event'],
    ]);
  });

  it('hides thinking button when unsupported and locks it when always-on', async () => {
    const unsupportedWrapper = createWrapper({ thinkingMode: 'unsupported' });
    expect(unsupportedWrapper.find('.ai-think-pill').exists()).toBe(false);

    const alwaysOnWrapper = createWrapper({ thinkingMode: 'always-on' });
    const pill = alwaysOnWrapper.find('.ai-think-pill');
    expect(pill.exists()).toBe(true);
    expect(pill.attributes('disabled')).toBeDefined();
    expect(pill.text()).toContain('始终思考');
  });

  it('clears slash query when entering /skills submenu via ArrowRight so skill options are shown', async () => {
    const wrapper = createWrapper({
      skills: [
        {
          body: '表单校验规范正文',
          id: 'form-validation',
          keywords: ['form', 'validation', '校验'],
          manifest: {
            description: '表单字段校验规则',
            name: '表单校验',
          },
          source: 'builtin',
        },
        {
          body: '表格分页规范正文',
          id: 'table-pagination',
          keywords: ['table', 'pagination', '分页'],
          manifest: {
            description: '表格分页与刷新约定',
            name: '表格分页',
          },
          source: 'builtin',
        },
      ],
    });
    const textarea = wrapper.find('textarea');

    await textarea.setValue('/skills');
    textarea.element.setSelectionRange(7, 7);
    await textarea.trigger('input');
    await nextTick();

    expect(wrapper.find('[role="listbox"]').exists()).toBe(true);

    await textarea.trigger('keydown', { key: 'ArrowRight' });
    await nextTick();

    expect(wrapper.find('.ai-cmenu__head-title').text()).toBe(
      '选择要挂载的技能',
    );
    expect(textarea.element.value).toBe('/');
    expect(textarea.element.selectionStart).toBe(1);
    expect(textarea.element.selectionEnd).toBe(1);
    const options = wrapper.findAll('[role="option"]');
    expect(options).toHaveLength(2);
    expect(options.map((o) => o.text())).toEqual([
      expect.stringContaining('表单校验'),
      expect.stringContaining('表格分页'),
    ]);
  });

  it('emits steer and followup actions when busy with non-empty text while keeping stop button accessible', async () => {
    const wrapper = createWrapper({ isBusy: true });
    const textarea = wrapper.find('textarea');

    expect(wrapper.find('button[aria-label="停止生成"]').exists()).toBe(true);
    expect(wrapper.find('.ai-busy-actions').exists()).toBe(false);

    await textarea.setValue('补充一个校验条件');
    await nextTick();

    const steerBtn = wrapper.find('button[aria-label="插话"]');
    const followupBtn = wrapper.find('button[aria-label="排队"]');
    expect(steerBtn.exists()).toBe(true);
    expect(followupBtn.exists()).toBe(true);
    expect(wrapper.find('button[aria-label="停止生成"]').exists()).toBe(true);

    await steerBtn.trigger('click');
    expect(wrapper.emitted('steer')).toEqual([
      [{ attachments: [], text: '补充一个校验条件' }],
    ]);
    expect(textarea.element.value).toBe('');

    await textarea.setValue('结束后帮我检查配色');
    await nextTick();
    await wrapper.find('button[aria-label="排队"]').trigger('click');
    expect(wrapper.emitted('followup')).toEqual([
      [{ attachments: [], text: '结束后帮我检查配色' }],
    ]);
    expect(textarea.element.value).toBe('');
  });

  it('queues followup on Enter while busy instead of dropping input', async () => {
    const wrapper = createWrapper({ isBusy: true });
    const textarea = wrapper.find('textarea');

    await textarea.setValue('下一轮再改按钮文案');
    await textarea.trigger('keydown', { key: 'Enter' });
    await nextTick();

    expect(wrapper.emitted('send')).toBeUndefined();
    expect(wrapper.emitted('followup')).toEqual([
      [{ attachments: [], text: '下一轮再改按钮文案' }],
    ]);
    expect(textarea.element.value).toBe('');
  });

  it('emits compactContext from /compact slash command and direct input', async () => {
    const wrapper = createWrapper();
    const textarea = wrapper.find('textarea');

    await textarea.setValue('/compact');
    textarea.element.setSelectionRange(8, 8);
    await textarea.trigger('input');
    await nextTick();
    await textarea.trigger('keydown', { key: 'Enter' });
    await nextTick();

    expect(wrapper.emitted('compactContext')).toHaveLength(1);
    expect(wrapper.emitted('send')).toBeUndefined();

    // 直接在文本末尾回车发送 /compact 同样触发 compactContext
    await textarea.setValue('/compact');
    await textarea.trigger('keydown', { key: 'Enter' });
    await nextTick();

    expect(wrapper.emitted('compactContext')).toHaveLength(2);
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('appends multiple independent annotation cards on the same node while deduplicating plain refs', async () => {
    const wrapper = createWrapper();
    const vm = wrapper.vm as unknown as {
      addAttachment: (item: AiContextAttachment) => void;
    };

    const plainRef: AiContextAttachment = {
      content: '{"id":"btn_1","type":"button"}',
      id: 'btn_1',
      kind: 'node',
      label: '提交按钮',
    };
    vm.addAttachment(plainRef);
    vm.addAttachment(plainRef);
    vm.addAttachment({
      ...plainRef,
      annotationId: 'ann_1',
      note: '把背景改成浅蓝',
    });
    vm.addAttachment({
      ...plainRef,
      annotationId: 'ann_2',
      note: '文案改为立即提交',
    });
    await nextTick();

    const chips = wrapper.findAll('.ai-ctx-chip');
    expect(chips).toHaveLength(3);
    const annotationChips = wrapper.findAll('.ai-ctx-chip.is-annotation');
    expect(annotationChips).toHaveLength(2);
    expect(
      annotationChips.map((c) => c.find('.ai-ctx-chip__note').text()),
    ).toEqual(['把背景改成浅蓝', '文案改为立即提交']);
  });

  it('edits and saves only the targeted annotation card and cancels on Escape without losing original note', async () => {
    const wrapper = createWrapper({}, true);
    const vm = wrapper.vm as unknown as {
      addAttachment: (item: AiContextAttachment) => void;
      hasActiveMenu: boolean;
    };

    vm.addAttachment({
      annotationId: 'ann_1',
      content: '{"id":"btn_1","type":"button"}',
      id: 'btn_1',
      kind: 'node',
      label: '提交按钮',
      note: '把背景改成浅蓝',
    });
    vm.addAttachment({
      annotationId: 'ann_2',
      content: '{"id":"btn_1","type":"button"}',
      id: 'btn_1',
      kind: 'node',
      label: '提交按钮',
      note: '文案改为立即提交',
    });
    await nextTick();

    // 点击第一张卡片并编辑保存，仅更新第一张
    const firstMain = wrapper.findAll('.ai-ctx-chip__main')[0];
    await firstMain.trigger('click');
    await nextTick();

    expect(vm.hasActiveMenu).toBe(true);
    const popover = document.body.querySelector('.ai-note-popover');
    expect(popover).not.toBeNull();
    // 编辑弹窗不应误打开 @ / 指令菜单
    expect(wrapper.find('.ai-cmenu').exists()).toBe(false);
    expect(popover?.querySelector('.ai-note-popover__title')?.textContent).toBe(
      '修改说明',
    );
    expect(popover?.querySelector('.ai-note-popover__tag')?.textContent).toBe(
      '提交按钮',
    );
    expect(popover?.querySelector('.icon--aigen--close')).not.toBeNull();

    const editTextarea = popover?.querySelector(
      'textarea',
    ) as HTMLTextAreaElement;
    expect(editTextarea.classList.contains('ai-no-ring')).toBe(true);
    expect(editTextarea.value).toBe('把背景改成浅蓝');

    const saveBtn = popover?.querySelector(
      '.ai-note-popover__btn.is-save',
    ) as HTMLButtonElement;
    editTextarea.value = '   ';
    editTextarea.dispatchEvent(new Event('input'));
    await nextTick();
    expect(saveBtn.disabled).toBe(true);

    editTextarea.value = '把背景改成深蓝并加粗';
    editTextarea.dispatchEvent(new Event('input'));
    await nextTick();
    expect(saveBtn.disabled).toBe(false);

    // 点击弹窗内部不会误关闭弹窗
    editTextarea.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await nextTick();
    expect(document.body.querySelector('.ai-note-popover')).not.toBeNull();

    saveBtn.click();
    await nextTick();

    expect(document.body.querySelector('.ai-note-popover')).toBeNull();
    expect(vm.hasActiveMenu).toBe(false);
    expect(wrapper.findAll('.ai-ctx-chip__note').map((n) => n.text())).toEqual([
      '把背景改成深蓝并加粗',
      '文案改为立即提交',
    ]);

    // 再次打开第二张卡片并按 Escape（组合态忽略，正常态取消），原说明不丢失
    await wrapper.findAll('.ai-ctx-chip__main')[1].trigger('click');
    await nextTick();
    const popover2 = document.body.querySelector('.ai-note-popover');
    const editTextarea2 = popover2?.querySelector(
      'textarea',
    ) as HTMLTextAreaElement;
    editTextarea2.value = '临时未保存草稿';
    editTextarea2.dispatchEvent(new Event('input'));
    await nextTick();

    editTextarea2.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        isComposing: true,
        key: 'Escape',
      }),
    );
    await nextTick();
    expect(document.body.querySelector('.ai-note-popover')).not.toBeNull();

    editTextarea2.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Escape',
      }),
    );
    await nextTick();

    expect(document.body.querySelector('.ai-note-popover')).toBeNull();
    expect(wrapper.findAll('.ai-ctx-chip__note').map((n) => n.text())).toEqual([
      '把背景改成深蓝并加粗',
      '文案改为立即提交',
    ]);
  });

  it('propagates container-scoped .dark class onto teleported note edit popover', async () => {
    const darkHost = document.createElement('div');
    darkHost.className = 'dark';
    document.body.append(darkHost);

    const kb = new ComponentKnowledgeBase(() => ({}));
    const wrapper = mount(AiChatComposer, {
      attachTo: darkHost,
      props: {
        activeModel: 'GLM-5.3-Flash',
        availableModels: ['GLM-5.3-Flash'],
        isBusy: false,
        knowledgeBase: kb,
        mode: 'agent',
        pageSchema: {
          methods: {},
          schemas: [{ id: 'root', label: '页面', type: 'page' }],
          vars: {},
        },
        selectedNode: null,
        thinkingEnabled: false,
        tools: [],
        vaultLocked: false,
      },
    });
    mountedWrappers.push(wrapper);

    try {
      const vm = wrapper.vm as unknown as {
        addAttachment: (item: AiContextAttachment) => void;
      };
      vm.addAttachment({
        annotationId: 'ann_dark',
        content: '{}',
        id: 'btn_1',
        kind: 'node',
        label: '提交按钮',
        note: '调整暗色对比度',
      });
      await nextTick();

      await wrapper.find('.ai-ctx-chip__main').trigger('click');
      await nextTick();

      const popover = document.body.querySelector('.ai-note-popover');
      expect(popover?.classList.contains('dark')).toBe(true);
    } finally {
      wrapper.unmount();
      darkHost.remove();
    }
  });

  it('deletes only the clicked annotation card and emits annotation fallback prompt on empty send', async () => {
    const wrapper = createWrapper();
    const vm = wrapper.vm as unknown as {
      addAttachment: (item: AiContextAttachment) => void;
    };

    vm.addAttachment({
      annotationId: 'ann_1',
      content: '{"id":"btn_1","type":"button"}',
      id: 'btn_1',
      kind: 'node',
      label: '提交按钮',
      note: '把背景改成浅蓝',
    });
    vm.addAttachment({
      annotationId: 'ann_2',
      content: '{"id":"btn_1","type":"button"}',
      id: 'btn_1',
      kind: 'node',
      label: '提交按钮',
      note: '文案改为立即提交',
    });
    vm.addAttachment({
      annotationId: 'ann_3',
      content: '{"id":"btn_1","type":"button"}',
      id: 'btn_1',
      kind: 'node',
      label: '提交按钮',
      note: '增加悬停阴影',
    });
    await nextTick();

    // 删除中间那张卡片
    await wrapper.findAll('.ai-ctx-chip__rm')[1].trigger('click');
    await nextTick();

    const remaining = wrapper
      .findAll('.ai-ctx-chip__note')
      .map((n) => n.text());
    expect(remaining).toEqual(['把背景改成浅蓝', '增加悬停阴影']);

    // 主输入框留空直接发送
    await wrapper.find('button[aria-label="发送消息"]').trigger('click');
    await nextTick();

    const emitted = wrapper.emitted('send');
    expect(emitted).toHaveLength(1);
    expect(emitted?.[0]?.[0]).toBe(
      '请按以上节点批注进行修改（提交按钮、提交按钮）',
    );
    expect(emitted?.[0]?.[1]).toEqual([
      expect.objectContaining({
        annotationId: 'ann_1',
        id: 'btn_1',
        note: '把背景改成浅蓝',
      }),
      expect.objectContaining({
        annotationId: 'ann_3',
        id: 'btn_1',
        note: '增加悬停阴影',
      }),
    ]);
  });
});
