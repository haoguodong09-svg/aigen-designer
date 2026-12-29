import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, reactive, ref } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化触发 useFormSchema 未定义
import { pluginManager } from '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import {
  DESIGNER_CONTEXT_KEY,
  MIN_SCALE,
  provideCanvasDrag,
  provideCanvasModalContext,
  provideLinkMode,
  useStore,
} from '@aigen-designer/hooks';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let EditScreenContainer: any;

beforeAll(async () => {
  pluginManager.component.add(
    'select',
    defineComponent({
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
  const mod = await import('./editScreenContainer.vue');
  EditScreenContainer = mod.default;
});

beforeEach(() => {
  const { canvasScale, disabledZoom } = useStore();
  canvasScale.value = 1;
  disabledZoom.value = false;
});

function mountContainer(options: {
  canvas?: { height?: string; mode?: string; width?: string };
  viewportHeight?: number;
  viewportWidth: number;
}) {
  const {
    canvas = { mode: 'desktop' },
    viewportHeight = 800,
    viewportWidth,
  } = options;
  const pageSchema = reactive({
    canvas: { ...canvas },
    reactiveRules: [],
    schemas: [{ id: 'root', props: {}, type: 'page', children: [] }],
    vars: {},
  });

  const designerContext = {
    clearHoverNode: vi.fn(),
    handleDelete: vi.fn(),
    handleDuplicate: vi.fn(),
    handleImported: vi.fn(),
    handleToggleDeviceMode: vi.fn(),
    importSchema: vi.fn(),
    pageSchema,
    preview: vi.fn(),
    props: { draggable: true, hiddenHeader: true },
    reset: vi.fn(),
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
  };

  // Mock bounding rect before mount so onMounted -> computedScale(true) sees exact viewport size
  const origGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
  const origScrollTo = HTMLElement.prototype.scrollTo;
  HTMLElement.prototype.scrollTo = vi.fn();
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.classList?.contains('aigen-edit-screen-container')) {
      return {
        bottom: viewportHeight,
        height: viewportHeight,
        left: 0,
        right: viewportWidth,
        toJSON: () => ({}),
        top: 0,
        width: viewportWidth,
        x: 0,
        y: 0,
      } as DOMRect;
    }
    return origGetBoundingClientRect.call(this);
  };

  const Wrapper = defineComponent({
    setup() {
      provideCanvasDrag();
      provideCanvasModalContext();
      provideLinkMode();
      return () =>
        h(EditScreenContainer, null, {
          default: () => h('div', { class: 'aigen-edit-range' }, 'canvas'),
        });
    },
  });

  const wrapper = mount(Wrapper, {
    global: {
      provide: {
        [DESIGNER_CONTEXT_KEY as symbol]: designerContext,
      },
      stubs: {
        CanvasBreadcrumb: true,
        CanvasModalDock: true,
        Toolbar: true,
      },
    },
  });

  const restore = () => {
    HTMLElement.prototype.getBoundingClientRect = origGetBoundingClientRect;
    HTMLElement.prototype.scrollTo = origScrollTo;
    wrapper.unmount();
  };

  return { pageSchema, restore, wrapper };
}

describe('editScreenContainer 桌面端窄视口虚拟宽度与缩放钳制', () => {
  it('桌面端窄视口（620px，contentRectWidth=580 < 1024）启用 1200px 虚拟桌面宽度并将 canvasScale 钳制至 MIN_SCALE(0.5)', async () => {
    const { restore, wrapper } = mountContainer({
      canvas: { mode: 'desktop' },
      viewportHeight: 800,
      viewportWidth: 620,
    });
    try {
      await nextTick();
      const { canvasScale } = useStore();
      expect(canvasScale.value).toBe(MIN_SCALE);
      const canvasBox = wrapper.find('#canvasContainer > div > div');
      expect(canvasBox.attributes('style')).toContain('width: 1200px');
    } finally {
      restore();
    }
  });

  it('桌面端中等窄视口（780px，contentRectWidth=740 < 1024）等比缩放到 0.6 且保持 1200px 虚拟桌面宽度', async () => {
    const { restore, wrapper } = mountContainer({
      canvas: { mode: 'desktop' },
      viewportHeight: 800,
      viewportWidth: 780,
    });
    try {
      await nextTick();
      const { canvasScale } = useStore();
      // (740 - 20) / 1200 = 0.6
      expect(canvasScale.value).toBe(0.6);
      const canvasBox = wrapper.find('#canvasContainer > div > div');
      expect(canvasBox.attributes('style')).toContain('width: 1200px');
    } finally {
      restore();
    }
  });

  it('桌面端宽视口（1280px，contentRectWidth=1240 >= 1024）保持原生 100% 铺满不缩放', async () => {
    const { restore, wrapper } = mountContainer({
      canvas: { mode: 'desktop' },
      viewportHeight: 800,
      viewportWidth: 1280,
    });
    try {
      await nextTick();
      const { canvasScale } = useStore();
      expect(canvasScale.value).toBe(1);
      const canvasBox = wrapper.find('#canvasContainer > div > div');
      expect(canvasBox.attributes('style')).toContain('width: 1240px');
    } finally {
      restore();
    }
  });
});
