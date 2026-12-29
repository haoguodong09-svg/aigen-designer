import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, reactive, ref } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化触发 useFormSchema 未定义
import { pluginManager } from '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import { DESIGNER_CONTEXT_KEY, useStore } from '@aigen-designer/hooks';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

let Toolbar: any;

beforeAll(async () => {
  pluginManager.component.add(
    'select',
    defineComponent({
      emits: ['update:value'],
      name: 'FakeSelect',
      props: {
        options: { default: () => [], type: Array },
        size: { default: '', type: String },
        value: { default: '', type: String },
      },
      setup() {
        return () => h('div', { class: 'fake-select' });
      },
    }),
  );
  const module = await import('./toolbar.vue');
  Toolbar = module.default;
});

function createDesignerContext() {
  const pageSchema = reactive({
    canvas: {},
    reactiveRules: [],
    schemas: [{ id: 'root', props: {}, type: 'page' }],
    script: '',
    vars: {},
  });
  const reset = vi.fn();

  return {
    context: {
      clearHoverNode: vi.fn(),
      handleDelete: vi.fn(),
      handleDuplicate: vi.fn(),
      handleImported: vi.fn(),
      handleToggleDeviceMode: vi.fn(),
      importSchema: vi.fn(),
      pageSchema,
      preview: vi.fn(),
      props: { hiddenHeader: true, sourceCodeReadOnly: false },
      reset,
      revoke: {
        currentRecord: ref({ type: '初始化' }),
        recordList: ref([]),
        undoList: ref([]),
      },
      save: vi.fn(),
      setDisabledHover: vi.fn(),
      setHoverNode: vi.fn(),
      setSelectedNode: vi.fn(),
      state: reactive({
        disabledHover: false,
        hoverNode: null,
        matched: [],
        selectedNode: pageSchema.schemas[0],
      }),
    },
    reset,
  };
}

function mountToolbar() {
  const { context, reset } = createDesignerContext();
  const wrapper = mount(Toolbar, {
    global: {
      provide: {
        [DESIGNER_CONTEXT_KEY as symbol]: context,
      },
    },
  });
  return { reset, wrapper };
}

function getResetDialog() {
  return document.body.querySelector<HTMLElement>('[role="alertdialog"]');
}

function getTrashItem(wrapper: ReturnType<typeof mount>) {
  const trash = wrapper
    .findAll('.aigen-action-item')
    .find((item) => item.find('.icon--aigen--trash').exists());
  if (!trash) {
    throw new Error('未找到工具栏清空按钮');
  }
  return trash;
}

describe('设计器画布工具栏清空确认', () => {
  afterEach(() => {
    useStore().showEventBadges.value = false;
  });

  it('工具栏「行为透视」按钮默认关闭，点击切换 showEventBadges 与激活态高亮', async () => {
    const { showEventBadges } = useStore();
    showEventBadges.value = false;
    const { wrapper } = mountToolbar();

    const toggleBtn = wrapper
      .findAll('.aigen-action-item')
      .find((item) => item.find('.icon--behavior--thunderbolt').exists());
    expect(toggleBtn).toBeTruthy();
    if (!toggleBtn) {
      throw new Error('未找到工具栏行为透视按钮');
    }
    expect(toggleBtn.classes()).not.toContain('aigen-action-item--active');

    await toggleBtn.trigger('click');
    await nextTick();
    expect(showEventBadges.value).toBe(true);
    expect(toggleBtn.classes()).toContain('aigen-action-item--active');

    await toggleBtn.trigger('click');
    await nextTick();
    expect(showEventBadges.value).toBe(false);
    expect(toggleBtn.classes()).not.toContain('aigen-action-item--active');

    wrapper.unmount();
  });

  it('点击清空先弹出二次确认，取消或 Escape 不触发重置', async () => {
    const { reset, wrapper } = mountToolbar();
    const trash = getTrashItem(wrapper);

    await trash.trigger('click');
    await nextTick();
    const dialog = getResetDialog();
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain('确定要清空当前画布吗');
    expect(reset).not.toHaveBeenCalled();

    dialog?.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }),
    );
    await nextTick();
    expect(getResetDialog()).toBeNull();
    expect(reset).not.toHaveBeenCalled();

    await trash.trigger('click');
    await nextTick();
    const cancelButton =
      getResetDialog()?.querySelector<HTMLButtonElement>('button');
    expect(cancelButton?.textContent).toContain('取消');
    cancelButton?.click();
    await nextTick();
    expect(getResetDialog()).toBeNull();
    expect(reset).not.toHaveBeenCalled();

    wrapper.unmount();
  });

  it('确认后执行重置并关闭确认框', async () => {
    const { reset, wrapper } = mountToolbar();
    const trash = getTrashItem(wrapper);

    await trash.trigger('click');
    await nextTick();
    const confirmButton = Array.from(
      getResetDialog()?.querySelectorAll<HTMLButtonElement>('button') ?? [],
    ).find((button) => button.textContent?.includes('确认清空'));
    expect(confirmButton).toBeTruthy();

    confirmButton?.click();
    await nextTick();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(getResetDialog()).toBeNull();

    wrapper.unmount();
  });
});
