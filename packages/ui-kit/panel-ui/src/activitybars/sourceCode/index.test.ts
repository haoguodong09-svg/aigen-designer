import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, reactive, ref, watch } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化触发 useFormSchema 未定义
import { pluginManager } from '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import { DESIGNER_CONTEXT_KEY } from '@aigen-designer/hooks';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatPageSchema } from './schemaCodec';

let fakeEditor: any = null;

const FakeMonaco = defineComponent({
  emits: ['update:modelValue'],
  name: 'FakeMonaco',
  props: {
    modelValue: { default: '', type: String },
    readOnly: Boolean,
  },
  setup(props, { emit, expose }) {
    const value = ref(props.modelValue);
    const editor = {
      deltaDecorations: vi.fn((_oldIds: string[], decorations: unknown[]) =>
        decorations.length ? ['decoration_1'] : [],
      ),
      getModel: () => ({ getLineMaxColumn: () => 200 }),
      getValue: () => value.value,
      revealLineInCenter: vi.fn(),
      setValue: (nextText: string) => {
        value.value = nextText;
        emit('update:modelValue', nextText);
      },
      updateOptions: vi.fn(),
    };
    fakeEditor = editor;
    expose({
      getEditor: () => editor,
      setValue: (nextText: string) => {
        value.value = nextText;
        emit('update:modelValue', nextText);
      },
    });

    watch(
      () => props.modelValue,
      (nextText) => {
        if (nextText !== value.value) value.value = nextText;
      },
    );

    return () => h('div', { class: 'fake-monaco' });
  },
});

let SourceCodePanel: any;
let pageSchema: any;
let importSchema: any;

const initialSchema = {
  css: '',
  schemas: [
    {
      id: 'root',
      props: {},
      type: 'page',
    },
  ],
  script: '',
  vars: {},
};

beforeAll(async () => {
  pluginManager.component.add('monacoEditor', FakeMonaco, 1000);
  vi.spyOn(pluginManager.global.$message, 'error').mockImplementation(() => {});
  vi.spyOn(pluginManager.global.$message, 'success').mockImplementation(
    () => {},
  );
  const module = await import('./index.vue');
  SourceCodePanel = module.default;
});

beforeEach(() => {
  vi.mocked(pluginManager.global.$message.error).mockClear();
  vi.mocked(pluginManager.global.$message.success).mockClear();
});

function findButton(wrapper: any, label: string) {
  const button = wrapper
    .findAll('.aigen-page-schema-btn')
    .find((item: any) => item.text() === label);
  if (!button) throw new Error(`未找到按钮：${label}`);
  return button;
}

async function openMoreMenu(wrapper: any) {
  await findButton(wrapper, '更多').trigger('click');
  await nextTick();
}

function findMoreItem(wrapper: any, label: string) {
  const item = wrapper
    .findAll('.aigen-page-schema-more-item')
    .find((node: any) => node.text() === label);
  if (!item) throw new Error(`未找到更多菜单项：${label}`);
  return item;
}

async function clickMoreItem(wrapper: any, label: string) {
  await openMoreMenu(wrapper);
  await findMoreItem(wrapper, label).trigger('click');
  await nextTick();
}

function createDesignerContext() {
  pageSchema = reactive(structuredClone(initialSchema));
  const currentRecord = ref<any>({ type: '初始化' });
  const recordList = ref<any[]>([]);
  const undoList = ref<any[]>([]);
  const state = reactive({
    selectedNode: pageSchema.schemas[0],
  });
  importSchema = vi.fn((schema: any) => {
    pageSchema.css = schema.css;
    pageSchema.script = schema.script;
    pageSchema.vars = schema.vars;
    pageSchema.reactiveRules = schema.reactiveRules;
    pageSchema.schemas = schema.schemas;
    currentRecord.value = { type: '保存页面 Schema' };
  });

  return {
    importSchema,
    pageSchema,
    props: { sourceCodeReadOnly: false },
    revoke: { currentRecord, recordList, undoList },
    state,
  };
}

function mountPanel(context: ReturnType<typeof createDesignerContext>) {
  return mount(SourceCodePanel, {
    global: {
      provide: {
        [DESIGNER_CONTEXT_KEY as symbol]: context,
      },
    },
  });
}

describe('页面 Schema 源码面板', () => {
  it('初始展示完整 PageSchema，编辑草稿不会直接修改画布', async () => {
    const context = createDesignerContext();
    const wrapper = mountPanel(context);
    await nextTick();

    expect(fakeEditor.getValue()).toBe(formatPageSchema(initialSchema));

    const draft = {
      css: '.draft { color: red; }',
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          props: {},
          type: 'form',
          children: [{ id: 'input_1', props: {}, type: 'input' }],
        },
      ],
      script: 'console.log("draft")',
      vars: { draft: true },
    };
    fakeEditor.setValue(JSON.stringify(draft, null, 2));
    await nextTick();

    expect((wrapper.vm as any).hasUnsavedChanges()).toBe(true);
    expect(pageSchema.schemas).toEqual(initialSchema.schemas);
    expect(context.importSchema).not.toHaveBeenCalled();
    expect(wrapper.find('.aigen-page-schema-dirty-dot').exists()).toBe(true);

    await wrapper.find('.aigen-page-schema-btn.is-primary').trigger('click');
    await nextTick();

    expect(context.importSchema).toHaveBeenCalledTimes(1);
    const savedSchema = context.importSchema.mock.calls[0][0];
    expect(savedSchema.css).toBe('.draft { color: red; }');
    expect(savedSchema.vars).toEqual({ draft: true });
    expect(savedSchema.script).toBe('console.log("draft")');
    expect(savedSchema.schemas[0].children[0].id).toBe('input_1');
    expect((wrapper.vm as any).hasUnsavedChanges()).toBe(false);
    expect(wrapper.find('.aigen-page-schema-dirty-dot').exists()).toBe(false);

    wrapper.unmount();
  });

  it('非法 JSON / 缺少 type 时拦截保存且不修改画布', async () => {
    const context = createDesignerContext();
    const wrapper = mountPanel(context);
    await nextTick();

    fakeEditor.setValue('{ bad json');
    await nextTick();
    await wrapper.find('.aigen-page-schema-btn.is-primary').trigger('click');
    await nextTick();

    expect(context.importSchema).not.toHaveBeenCalled();
    expect(wrapper.find('.aigen-page-schema-error').text()).toContain(
      'JSON 格式错误',
    );
    expect(pageSchema.schemas).toEqual(initialSchema.schemas);

    fakeEditor.setValue(
      JSON.stringify({
        schemas: [{ id: 'root', type: 'page', children: [{ id: 'child_1' }] }],
      }),
    );
    await nextTick();
    await wrapper.find('.aigen-page-schema-btn.is-primary').trigger('click');
    await nextTick();

    expect(context.importSchema).not.toHaveBeenCalled();
    expect(wrapper.find('.aigen-page-schema-error').text()).toContain(
      '缺少有效的 type',
    );

    wrapper.unmount();
  });

  it('只读模式下禁用保存', async () => {
    const context = createDesignerContext();
    context.props.sourceCodeReadOnly = true;
    const wrapper = mountPanel(context);
    await nextTick();

    const saveBtn = wrapper.find('.aigen-page-schema-btn.is-primary');
    expect(saveBtn.attributes('disabled')).toBeDefined();
    await openMoreMenu(wrapper);
    expect(findMoreItem(wrapper, '导入').attributes('disabled')).toBeDefined();

    wrapper.unmount();
  });

  it('更多菜单聚合低频操作，支持外部点击和 Escape 关闭', async () => {
    const context = createDesignerContext();
    const wrapper = mountPanel(context);
    await nextTick();

    expect(
      wrapper
        .findAll('.aigen-page-schema-btn')
        .map((button: any) => button.text()),
    ).toEqual(['更多', '保存']);
    expect(wrapper.find('.aigen-page-schema-more-menu').exists()).toBe(false);

    await openMoreMenu(wrapper);
    expect(
      wrapper
        .findAll('.aigen-page-schema-more-item')
        .map((item: any) => item.text()),
    ).toEqual(['导入', '复制', '导出']);
    expect(findButton(wrapper, '更多').attributes('aria-expanded')).toBe(
      'true',
    );

    await wrapper.find('.aigen-page-schema-more').trigger('keydown', {
      key: 'Escape',
    });
    await nextTick();
    expect(wrapper.find('.aigen-page-schema-more-menu').exists()).toBe(false);

    await openMoreMenu(wrapper);
    document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await nextTick();
    expect(wrapper.find('.aigen-page-schema-more-menu').exists()).toBe(false);

    wrapper.unmount();
  });

  it('更多菜单支持鼠标移入展开、移出收起，箭头使用标准 iconfont 图标', async () => {
    const context = createDesignerContext();
    const wrapper = mountPanel(context);
    await nextTick();

    const more = wrapper.find('.aigen-page-schema-more');
    const caret = wrapper.find('.aigen-page-schema-caret');
    expect(caret.classes()).toContain('iconfont');
    expect(caret.classes()).toContain('icon--aigen');
    expect(caret.classes()).toContain('icon--aigen--arrow-forward-ios-rounded');
    expect(caret.classes()).not.toContain('is-open');

    await more.trigger('pointerenter');
    await nextTick();
    expect(wrapper.find('.aigen-page-schema-more-menu').exists()).toBe(true);
    expect(caret.classes()).toContain('is-open');
    expect(findButton(wrapper, '更多').attributes('aria-expanded')).toBe(
      'true',
    );

    // 鼠标移入已展开时，点击按钮不应把菜单误收起
    await findButton(wrapper, '更多').trigger('click');
    await nextTick();
    expect(wrapper.find('.aigen-page-schema-more-menu').exists()).toBe(true);

    await more.trigger('pointerleave');
    await nextTick();
    expect(wrapper.find('.aigen-page-schema-more-menu').exists()).toBe(false);
    expect(caret.classes()).not.toContain('is-open');

    // 键盘/点击等非悬停路径仍可展开
    await findButton(wrapper, '更多').trigger('click');
    await nextTick();
    expect(wrapper.find('.aigen-page-schema-more-menu').exists()).toBe(true);

    wrapper.unmount();
  });

  it('支持从 JSON 文件导入草稿、复制和导出', async () => {
    const context = createDesignerContext();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const wrapper = mountPanel(context);
    await nextTick();

    const importedSchema = {
      ...initialSchema,
      vars: { imported: true },
    };
    // 模拟 Windows 常见的 UTF-8 BOM 文件
    const file = new File(
      [`\uFEFF${JSON.stringify(importedSchema, null, 2)}`],
      'aigen-data.json',
      { type: 'application/json' },
    );
    const input = wrapper.find('input[type="file"]');
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [file],
    });
    await input.trigger('change');

    await vi.waitFor(() => {
      expect(fakeEditor.getValue()).toContain('"imported": true');
    });
    await nextTick();

    expect(context.importSchema).not.toHaveBeenCalled();
    expect(wrapper.find('.aigen-page-schema-dirty-dot').exists()).toBe(true);

    await findButton(wrapper, '保存').trigger('click');
    await nextTick();
    expect(context.importSchema).toHaveBeenCalledTimes(1);
    expect(context.importSchema.mock.calls[0][0].vars).toEqual({
      imported: true,
    });
    expect(fakeEditor.getValue().startsWith('{')).toBe(true);

    await clickMoreItem(wrapper, '复制');
    expect(wrapper.find('.aigen-page-schema-more-menu').exists()).toBe(false);
    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(fakeEditor.getValue());
    });
    expect(pluginManager.global.$message.success).toHaveBeenCalledWith(
      '复制成功',
    );

    const createObjectURL = vi.fn(() => 'blob:aigen-schema');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectURL,
    });
    let clickedHref = '';
    let clickedDownload = '';
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        clickedHref = this.getAttribute('href') ?? '';
        clickedDownload = this.getAttribute('download') ?? '';
      });
    await clickMoreItem(wrapper, '导出');
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickedHref).toBe('blob:aigen-schema');
    expect(clickedDownload).toBe('aigen-data.json');
    await vi.waitFor(() => {
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:aigen-schema');
    });
    clickSpy.mockRestore();

    fakeEditor.setValue('{ bad');
    await nextTick();
    await clickMoreItem(wrapper, '导出');
    expect(pluginManager.global.$message.error).toHaveBeenCalledWith(
      '当前草稿不是合法的 JSON，无法导出',
    );

    wrapper.unmount();
  });

  it('画布 canvas 与嵌套节点属性变化时自动同步，且不覆盖未保存草稿', async () => {
    const context = createDesignerContext();
    const wrapper = mountPanel(context);
    await nextTick();

    context.pageSchema.canvas = { mode: 'mobile', width: '390px' };
    context.pageSchema.schemas[0].props.title = '画布新标题';
    await nextTick();

    await vi.waitFor(() => {
      expect(fakeEditor.getValue()).toContain('"mode": "mobile"');
      expect(fakeEditor.getValue()).toContain('"title": "画布新标题"');
    });
    expect((wrapper.vm as any).hasUnsavedChanges()).toBe(false);

    const draftText = JSON.stringify(
      {
        ...initialSchema,
        vars: { draft: true },
      },
      null,
      2,
    );
    fakeEditor.setValue(draftText);
    await nextTick();
    expect((wrapper.vm as any).hasUnsavedChanges()).toBe(true);

    context.pageSchema.schemas[0].props.title = '画布再次变化';
    await nextTick();
    await vi.waitFor(() => {
      expect(wrapper.find('.aigen-page-schema-conflict').exists()).toBe(true);
    });
    expect(fakeEditor.getValue()).toBe(draftText);

    await findButton(wrapper, '重新加载').trigger('click');
    await nextTick();
    expect(fakeEditor.getValue()).toContain('"title": "画布再次变化"');
    expect((wrapper.vm as any).hasUnsavedChanges()).toBe(false);
    expect(wrapper.find('.aigen-page-schema-conflict').exists()).toBe(false);

    wrapper.unmount();
  });

  it('草稿无修改时 Ctrl+S 不会重复导入或写入历史', async () => {
    const context = createDesignerContext();
    const wrapper = mountPanel(context);
    await nextTick();

    const panel = wrapper.find('.aigen-page-schema-panel');
    await panel.trigger('keydown', {
      ctrlKey: true,
      key: 's',
    });
    expect(context.importSchema).not.toHaveBeenCalled();

    fakeEditor.setValue(
      JSON.stringify({
        ...initialSchema,
        vars: { shortcut: true },
      }),
    );
    await nextTick();
    await panel.trigger('keydown', {
      ctrlKey: true,
      key: 's',
    });
    expect(context.importSchema).toHaveBeenCalledTimes(1);
    expect(context.importSchema.mock.calls[0][0].vars).toEqual({
      shortcut: true,
    });

    wrapper.unmount();
  });

  it('剪贴板 API 被拒绝且降级复制失败时提示复制失败', async () => {
    const context = createDesignerContext();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    const execCommand = vi.fn().mockReturnValue(false);
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: execCommand,
    });
    const wrapper = mountPanel(context);
    await nextTick();

    await clickMoreItem(wrapper, '复制');
    await vi.waitFor(() => {
      expect(pluginManager.global.$message.error).toHaveBeenCalledWith(
        '复制失败',
      );
    });
    expect(execCommand).toHaveBeenCalledWith('copy');

    wrapper.unmount();
  });

  it('脏草稿与画布外部新内容一致时不误报冲突并视为已同步', async () => {
    const context = createDesignerContext();
    const wrapper = mountPanel(context);
    await nextTick();

    const syncedSchema = {
      ...structuredClone(initialSchema),
      vars: { synced: true },
    };
    const syncedText = formatPageSchema(syncedSchema);
    fakeEditor.setValue(syncedText);
    await nextTick();
    expect((wrapper.vm as any).hasUnsavedChanges()).toBe(true);

    context.pageSchema.vars = { synced: true };
    await nextTick();

    await vi.waitFor(() => {
      expect(wrapper.find('.aigen-page-schema-conflict').exists()).toBe(false);
      expect((wrapper.vm as any).hasUnsavedChanges()).toBe(false);
    });
    expect(fakeEditor.getValue()).toBe(syncedText);

    wrapper.unmount();
  });

  it('脏草稿下画布重置回旧基线时仍保持冲突与脏态提示', async () => {
    const context = createDesignerContext();
    const wrapper = mountPanel(context);
    await nextTick();

    const draftText = formatPageSchema({
      ...structuredClone(initialSchema),
      vars: { draft: true },
    });
    fakeEditor.setValue(draftText);
    await nextTick();
    expect((wrapper.vm as any).hasUnsavedChanges()).toBe(true);

    // 画布先发生变化，再重置回旧基线（与 savedText 一致但不同于草稿）
    context.pageSchema.vars = { temp: 1 };
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 150));
    context.pageSchema.vars = {};
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 180));
    await nextTick();

    expect(wrapper.find('.aigen-page-schema-conflict').exists()).toBe(true);
    expect((wrapper.vm as any).hasUnsavedChanges()).toBe(true);
    expect(fakeEditor.getValue()).toBe(draftText);

    wrapper.unmount();
  });
});
