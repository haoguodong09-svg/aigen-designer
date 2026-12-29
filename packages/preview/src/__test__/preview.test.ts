import type { PageSchema } from '@aigen-designer/types';

import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AigenPreviewStage from '../AigenPreviewStage.vue';
import {
  extractFormDescriptors,
  extractFormNames,
  formatPreviewJson,
  hasFormSchemas,
  hasPreviewContent,
  isPreviewElementVisible,
  normalizePreviewViewport,
  PREVIEW_VIEWPORT_PRESETS,
  resolveCanvasPadding,
} from '../helper';
import {
  buildPreviewUrl,
  cleanupExpiredPreviewSnapshots,
  createPreviewSessionId,
  parsePreviewLocationParams,
  PREVIEW_STORAGE_PREFIX,
  publishPreviewUpdate,
  readPreviewSnapshot,
  removePreviewSnapshot,
  savePreviewSnapshot,
  subscribePreviewSession,
} from '../protocol';

function createSampleSchema(withForm = true): PageSchema {
  return {
    canvas: { mode: 'desktop' },
    schemas: [
      {
        id: 'root',
        type: 'page',
        children: withForm
          ? [
              {
                children: [
                  {
                    field: 'username',
                    id: 'input_1',
                    label: '用户名',
                    type: 'input',
                  },
                ],
                id: 'form_1',
                props: { name: 'userForm' },
                type: 'form',
              },
            ]
          : [],
      },
    ],
  };
}

describe('@aigen-designer/preview helper', () => {
  it('规范化新旧视口模式值并对齐平板预设宽度为 780px', () => {
    expect(normalizePreviewViewport(undefined)).toBe('desktop');
    expect(normalizePreviewViewport('pc')).toBe('desktop');
    expect(normalizePreviewViewport('pad')).toBe('tablet');
    expect(normalizePreviewViewport('tablet')).toBe('tablet');
    expect(normalizePreviewViewport('mobile')).toBe('mobile');
    expect(normalizePreviewViewport('unknown')).toBe('desktop');

    const tabletPreset = PREVIEW_VIEWPORT_PRESETS.find(
      (preset) => preset.key === 'tablet',
    );
    expect(tabletPreset).toEqual({
      key: 'tablet',
      label: '平板',
      width: '780px',
      widthLabel: '780px',
    });
  });

  it('正确识别空画布与非空画布', () => {
    expect(hasPreviewContent(null)).toBe(false);
    expect(hasPreviewContent(createSampleSchema(false))).toBe(false);
    expect(hasPreviewContent(createSampleSchema(true))).toBe(true);
  });

  it('提取去重后的表单名称与画布内边距', () => {
    const schema = createSampleSchema(true);
    expect(hasFormSchemas(schema)).toBe(true);
    expect(hasFormSchemas(createSampleSchema(false))).toBe(false);
    // 未显式配置 props.name 的默认表单也应被识别
    expect(
      hasFormSchemas({
        schemas: [
          { id: 'root', type: 'page', children: [{ id: 'f1', type: 'form' }] },
        ],
      }),
    ).toBe(true);
    expect(extractFormNames(schema)).toEqual(['userForm']);
    expect(extractFormNames(createSampleSchema(false))).toEqual([]);
    expect(extractFormDescriptors(schema)).toEqual([
      { id: 'form_1', name: 'userForm' },
    ]);
    expect(
      extractFormDescriptors({
        schemas: [
          {
            id: 'root',
            type: 'page',
            children: [{ id: 'f_default', type: 'form' }],
          },
        ],
      }),
    ).toEqual([{ id: 'f_default', name: 'default' }]);
    expect(resolveCanvasPadding(16)).toBe('16px');
    expect(resolveCanvasPadding('24px 32px')).toBe('24px 32px');
    expect(resolveCanvasPadding(undefined)).toBeUndefined();
    expect(formatPreviewJson({ a: 1 })).toBe('{\n  "a": 1\n}');
  });

  it('准确识别可见表单元素与已关闭弹窗内的隐藏表单元素', () => {
    const modalWrap = document.createElement('div');
    modalWrap.className = 'ant-modal-wrap';
    const formEl = document.createElement('form');
    modalWrap.append(formEl);

    // 未挂载到 document 时判定为不可见
    expect(isPreviewElementVisible(formEl)).toBe(false);

    document.body.append(modalWrap);
    expect(isPreviewElementVisible(formEl)).toBe(true);

    // 模拟弹窗关闭（祖先容器 display: none）
    modalWrap.style.display = 'none';
    expect(isPreviewElementVisible(formEl)).toBe(false);

    modalWrap.style.display = '';
    modalWrap.style.visibility = 'hidden';
    expect(isPreviewElementVisible(formEl)).toBe(false);

    modalWrap.remove();
  });
});

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    get length() {
      return store.size;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('@aigen-designer/preview protocol', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('支持快照写入、读取、删除与过期清理', () => {
    const sessionId = createPreviewSessionId();
    const schema = createSampleSchema(true);
    const now = Date.now();

    expect(
      savePreviewSnapshot(sessionId, {
        canvasMode: 'desktop',
        schema,
        title: '测试页',
        updatedAt: now,
      }),
    ).toBe(true);

    const loaded = readPreviewSnapshot(sessionId);
    expect(loaded?.title).toBe('测试页');
    expect(loaded?.schema.schemas[0]?.id).toBe('root');

    // 连续写入 3 条 48 小时前的过期记录，验证全量清理不会因索引前移跳漏相邻项
    for (const staleKey of ['stale_1', 'stale_2', 'stale_3']) {
      window.localStorage.setItem(
        `${PREVIEW_STORAGE_PREFIX}${staleKey}`,
        JSON.stringify({
          schema,
          updatedAt: now - 48 * 60 * 60 * 1000,
        }),
      );
    }
    const removed = cleanupExpiredPreviewSnapshots(sessionId, now);
    expect(removed).toBe(3);
    expect(readPreviewSnapshot('stale_1')).toBeNull();
    expect(readPreviewSnapshot('stale_2')).toBeNull();
    expect(readPreviewSnapshot('stale_3')).toBeNull();
    expect(readPreviewSnapshot(sessionId)).not.toBeNull();

    removePreviewSnapshot(sessionId);
    expect(readPreviewSnapshot(sessionId)).toBeNull();
  });

  it('安全构建并解析 history 与 hash 路由的预览 URL', () => {
    const historyUrl = buildPreviewUrl('/ant-designe-vue/preview', {
      sessionId: 'abc_1',
      theme: 'dark',
    });
    expect(historyUrl).toBe(
      '/ant-designe-vue/preview?session=abc_1&theme=dark',
    );
    expect(
      parsePreviewLocationParams({
        hash: '',
        search: '?session=abc_1&theme=dark',
      }),
    ).toEqual({
      sessionId: 'abc_1',
      theme: 'dark',
    });

    const hashUrl = buildPreviewUrl('/index.html#/preview?foo=bar', {
      sessionId: 'xyz_2',
      theme: 'light',
    });
    expect(hashUrl).toBe(
      '/index.html#/preview?foo=bar&session=xyz_2&theme=light',
    );
    expect(
      parsePreviewLocationParams({
        hash: '#/preview?foo=bar&session=xyz_2&theme=light',
        search: '',
      }),
    ).toEqual({
      sessionId: 'xyz_2',
      theme: 'light',
    });
  });

  it('通过 storage 事件向同会话订阅方分发实时更新', () => {
    const onUpdate = vi.fn();
    const stop = subscribePreviewSession('sess_sync', onUpdate);
    const payload = {
      schema: createSampleSchema(true),
      title: '同步测试',
      updatedAt: Date.now() + 100,
    };

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: `${PREVIEW_STORAGE_PREFIX}sess_sync`,
        newValue: JSON.stringify(payload),
      }),
    );

    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(onUpdate.mock.calls[0]?.[0]?.title).toBe('同步测试');
    stop();
  });

  it('单次序列化透传 rawPayload 且同毫秒连续 publish 单调递增不丢包', () => {
    const posted: unknown[] = [];
    const listeners: Array<(event: MessageEvent) => void> = [];

    class MockBroadcastChannel {
      addEventListener(_type: string, cb: (event: MessageEvent) => void) {
        listeners.push(cb);
      }
      close() {}
      postMessage(data: unknown) {
        posted.push(data);
        for (const cb of listeners) {
          cb({ data } as MessageEvent);
        }
      }
      removeEventListener(_type: string, cb: (event: MessageEvent) => void) {
        const idx = listeners.indexOf(cb);
        if (idx !== -1) listeners.splice(idx, 1);
      }
    }

    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);

    const onUpdate = vi.fn();
    const fixedNow = 1_700_000_000_000;
    const stop = subscribePreviewSession('sess_mono', onUpdate, fixedNow - 1);

    publishPreviewUpdate('sess_mono', {
      schema: createSampleSchema(true),
      theme: 'light',
      title: '第一次',
      updatedAt: fixedNow,
    });
    publishPreviewUpdate('sess_mono', {
      schema: createSampleSchema(true),
      theme: 'dark',
      title: '同毫秒第二次',
      updatedAt: fixedNow,
    });

    expect(posted).toHaveLength(2);
    expect(typeof (posted[0] as any).rawPayload).toBe('string');
    expect(onUpdate).toHaveBeenCalledTimes(2);
    expect(onUpdate.mock.calls[0]?.[0]?.title).toBe('第一次');
    expect(onUpdate.mock.calls[1]?.[0]?.title).toBe('同毫秒第二次');
    expect(onUpdate.mock.calls[1]?.[0]?.theme).toBe('dark');
    expect(onUpdate.mock.calls[1]?.[0]?.updatedAt).toBeGreaterThan(
      onUpdate.mock.calls[0]?.[0]?.updatedAt,
    );
    stop();
  });

  it('localStorage 写入触发配额溢出时自动清理过期快照并重试成功', () => {
    const baseStorage = createMemoryStorage();
    const now = Date.now();
    baseStorage.setItem(
      `${PREVIEW_STORAGE_PREFIX}expired_quota`,
      JSON.stringify({
        schema: createSampleSchema(true),
        updatedAt: now - 48 * 60 * 60 * 1000,
      }),
    );

    let failedOnce = false;
    const quotaStorage: Storage = {
      clear: () => baseStorage.clear(),
      getItem: (k) => baseStorage.getItem(k),
      key: (i) => baseStorage.key(i),
      get length() {
        return baseStorage.length;
      },
      removeItem: (k) => baseStorage.removeItem(k),
      setItem: (k, v) => {
        if (
          !failedOnce &&
          baseStorage.getItem(`${PREVIEW_STORAGE_PREFIX}expired_quota`)
        ) {
          failedOnce = true;
          throw new Error('QuotaExceededError');
        }
        baseStorage.setItem(k, v);
      },
    };
    vi.stubGlobal('localStorage', quotaStorage);

    const saved = savePreviewSnapshot('fresh_session', {
      schema: createSampleSchema(true),
      title: '配额自愈测试',
      updatedAt: now,
    });
    expect(saved).toBe(true);
    expect(readPreviewSnapshot('expired_quota')).toBeNull();
    expect(readPreviewSnapshot('fresh_session')?.title).toBe('配额自愈测试');
  });
});

describe('AigenPreviewStage 极简预览工作台交互', () => {
  it('默认态保持 40px 极简顶栏与 100% 纯净预览，不挂载调试分屏', () => {
    const wrapper = mount(AigenPreviewStage, {
      props: {
        hasForms: true,
        schema: createSampleSchema(true),
        standalone: true,
        title: '创建主机',
      },
      slots: {
        default: '<div class="mock-runtime-page">运行态页面内容</div>',
      },
    });

    expect(wrapper.find('.aigen-preview-breadcrumb').text()).toContain(
      '创建主机',
    );
    expect(wrapper.find('.aigen-preview-back-btn').exists()).toBe(false);
    expect(wrapper.find('.aigen-preview-debug-pane').exists()).toBe(false);
    expect(wrapper.find('.mock-runtime-page').text()).toBe('运行态页面内容');
  });

  it('开启调试模式后展开左右分屏，支持切换 Tab、视口、只读与重置', async () => {
    const wrapper = mount(AigenPreviewStage, {
      props: {
        formData: { username: 'alice' },
        hasForms: true,
        schema: createSampleSchema(true),
        standalone: false,
        title: '用户表单',
      },
      slots: {
        default: '<div class="mock-runtime-page">表单内容</div>',
      },
    });

    // 非独立页（降级模式）显示返回按钮
    expect(wrapper.find('.aigen-preview-back-btn').exists()).toBe(true);

    // 打开调试模式
    await wrapper.find('[data-aigen-preview-debug-switch]').trigger('click');
    await nextTick();

    expect(wrapper.emitted('debugModeChange')?.[0]).toEqual([true]);
    expect(wrapper.find('.aigen-preview-debug-pane').exists()).toBe(true);
    expect(wrapper.find('.aigen-preview-code').text()).toContain('"alice"');

    // 切换至页面 Schema Tab
    await wrapper.find('[data-aigen-preview-tab="schema"]').trigger('click');
    expect(wrapper.find('.aigen-preview-code').text()).toContain('"userForm"');

    // 切换至手机视口（390px），并验证外部 initialViewport 热同步更新不会劫持调试态自选视口
    await wrapper
      .find('[data-aigen-preview-viewport="mobile"]')
      .trigger('click');
    expect(wrapper.emitted('viewportChange')?.[0]).toEqual(['mobile']);
    expect(wrapper.find('.aigen-preview-surface').classes()).toContain(
      'is-framed',
    );
    await wrapper.setProps({ initialViewport: 'tablet' });
    expect(
      wrapper.find('[data-aigen-preview-viewport="mobile"]').classes(),
    ).toContain('is-active');

    // 切换只读与重置
    await wrapper.find('[data-aigen-preview-readonly]').trigger('click');
    expect(wrapper.emitted('readonlyChange')?.[0]).toEqual([true]);
    await wrapper.find('[data-aigen-preview-reset]').trigger('click');
    expect(wrapper.emitted('reset')).toHaveLength(1);

    // 关闭调试模式后自动恢复纯净 100% 桌面全幅
    await wrapper.find('[data-aigen-preview-debug-switch]').trigger('click');
    await nextTick();
    expect(wrapper.find('.aigen-preview-debug-pane').exists()).toBe(false);
    expect(wrapper.find('.aigen-preview-surface').classes()).not.toContain(
      'is-framed',
    );
  });

  it('空画布与缺失会话场景呈现克制空态提示', () => {
    const emptyWrapper = mount(AigenPreviewStage, {
      props: {
        schema: createSampleSchema(false),
        standalone: false,
      },
    });
    expect(emptyWrapper.find('.aigen-preview-empty__title').text()).toBe(
      '当前页面暂无内容',
    );

    const missingWrapper = mount(AigenPreviewStage, {
      props: {
        emptyReason: 'missing-session',
        schema: null,
        standalone: true,
      },
    });
    expect(missingWrapper.find('.aigen-preview-empty__title').text()).toBe(
      '未找到可用的预览会话快照',
    );
  });
});
