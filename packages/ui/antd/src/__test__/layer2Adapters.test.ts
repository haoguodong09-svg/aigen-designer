import { mount } from '@vue/test-utils';
import { h, nextTick, reactive } from 'vue';

import { Input, message, Modal as AntdModal, Upload } from 'ant-design-vue';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import { createPluginManager } from '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import { PAGE_MANAGER_KEY } from '@aigen-designer/hooks';

import AigenFormItem from '../form-item/formItem.vue';
import AigenForm from '../form/form.vue';
import { setupAntd } from '../index';
import AigenModal from '../modal/modal.vue';
import AigenUploadFile from '../upload-file/uploadFile.vue';
import AigenUploadImage from '../upload-image/uploadImage.vue';

function ensureMatchMedia() {
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      value: vi.fn().mockImplementation((query: string) => ({
        addEventListener: vi.fn(),
        addListener: vi.fn(),
        dispatchEvent: vi.fn(),
        matches: false,
        media: query,
        onchange: null,
        removeEventListener: vi.fn(),
        removeListener: vi.fn(),
      })),
      writable: true,
    });
  }
}

function createMockPageManager(initialBaseline: Record<string, any> = {}) {
  const forms = reactive<Record<string, Record<string, any>>>({});
  const pageFormData = reactive<Record<string, any>>({});
  return {
    collectFormInitialData: vi.fn((_name: string) => ({ ...initialBaseline })),
    forms,
    pageFormData,
    replaceFormData: vi.fn((data: Record<string, any>, name = 'default') => {
      if (!forms[name]) {
        forms[name] = reactive({ ...data });
        return forms[name];
      }
      const target = forms[name];
      for (const key of Object.keys(target)) {
        if (!Object.prototype.hasOwnProperty.call(data, key)) {
          delete target[key];
        }
      }
      for (const key of Object.keys(data)) {
        target[key] = data[key];
      }
      return target;
    }),
    resetFormData: vi.fn((name = 'default') => {
      const baseline = { ...initialBaseline };
      if (!forms[name]) {
        forms[name] = reactive({ ...baseline });
        return forms[name];
      }
      const target = forms[name];
      for (const key of Object.keys(target)) {
        delete target[key];
      }
      for (const key of Object.keys(baseline)) {
        target[key] = baseline[key];
      }
      return target;
    }),
    setFormData(
      data: Record<string, any>,
      name = 'default',
      options?: { replace?: boolean },
    ) {
      if (options?.replace) {
        return this.replaceFormData(data, name);
      }
      if (forms[name]) {
        Object.assign(forms[name], data);
      } else {
        forms[name] = reactive({ ...data });
      }
      return forms[name];
    },
  };
}

describe('antd Layer 2 适配器修复（P1-01 / P2-04 / P3-04）', () => {
  beforeAll(() => {
    ensureMatchMedia();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('form.vue: replaceData / setData({ replace: true }) 删除多余旧键且保持响应式引用，resetData() 原子恢复基线', async () => {
    const pm = createMockPageManager({ status: 'draft' });
    // 模拟编辑态先写入数据后再挂载表单（会导致 Antd FormItem 捕获过期 initialValue）
    pm.setFormData(
      { amount: 9999, approvalComment: '旧审批意见', name: '李四', trip: true },
      'reimburseForm',
    );

    const wrapper = mount(AigenForm, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pm,
        },
      },
      props: {
        componentSchema: {
          id: 'reimburse_form',
          props: { name: 'reimburseForm' },
          type: 'form',
        },
      },
      slots: {
        'edit-node': () =>
          h(
            AigenFormItem,
            {
              field: 'name',
              label: '姓名',
              rules: [{ message: '请输入姓名', required: true }],
            },
            {
              default: () => h(Input),
            },
          ),
      },
    });
    await nextTick();

    const exposed = wrapper.vm as any;
    expect(typeof exposed.replaceData).toBe('function');
    expect(typeof exposed.resetData).toBe('function');
    expect(typeof exposed.setData).toBe('function');
    expect(typeof exposed.clearValidate).toBe('function');

    const refBefore = exposed.getData();
    exposed.replaceData({ name: '王五' });
    await nextTick();
    expect(exposed.getData()).toBe(refBefore);
    expect(exposed.getData()).toEqual({ name: '王五' });
    expect('trip' in exposed.getData()).toBe(false);
    expect('approvalComment' in exposed.getData()).toBe(false);
    expect('amount' in exposed.getData()).toBe(false);

    // setData({ replace: true }) 同样清除多余键
    exposed.setData({ amount: 50, extra: 'x' }, { replace: true });
    await nextTick();
    expect(exposed.getData()).toEqual({ amount: 50, extra: 'x' });
    expect('name' in exposed.getData()).toBe(false);

    // resetData() 应原子回到基线（即使 FormItem 挂载时捕获了 name: '李四'）
    exposed.resetData();
    await nextTick();
    expect(exposed.getData()).toBe(refBefore);
    expect(exposed.getData()).toEqual({ status: 'draft' });
    expect('name' in exposed.getData()).toBe(false);
    expect('amount' in exposed.getData()).toBe(false);

    wrapper.unmount();
  });

  it('form.vue: 即使 pageManager 无新方法，fallback 仍可 replace 与 reset', async () => {
    const forms: Record<string, Record<string, any>> = {};
    const minimalPm = {
      pageFormData: reactive({}),
      setFormData(data: Record<string, any>, name = 'default') {
        if (forms[name]) {
          Object.assign(forms[name], data);
        } else {
          forms[name] = reactive({ ...data });
        }
        return forms[name];
      },
    };
    const wrapper = mount(AigenForm, {
      global: {
        provide: { [PAGE_MANAGER_KEY as symbol]: minimalPm },
      },
      props: {
        componentSchema: {
          id: 'fallback_form',
          props: { name: 'fallbackForm' },
          type: 'form',
        },
      },
    });
    await nextTick();
    const exposed = wrapper.vm as any;
    const refBefore = exposed.getData();
    exposed.setData({ a: 1, b: 2 });
    exposed.replaceData({ c: 3 });
    expect(exposed.getData()).toBe(refBefore);
    expect(exposed.getData()).toEqual({ c: 3 });
    exposed.resetData();
    expect(exposed.getData()).toEqual({});
    wrapper.unmount();
  });

  it('modal.vue: 默认启用 destroyOnClose，支持显式覆盖并转发 afterClose', async () => {
    const afterCloseProp = vi.fn();
    const wrapper = mount(AigenModal, {
      attrs: {
        afterClose: afterCloseProp,
      },
      global: {
        stubs: {
          teleport: true,
        },
      },
      props: {
        componentSchema: {
          id: 'modal_after_close',
          label: '测试弹窗',
          type: 'modal',
        },
      },
    });
    const antModal = wrapper.findComponent(AntdModal);
    expect(antModal.props('destroyOnClose')).toBe(true);
    const cb = antModal.props('afterClose') as () => void;
    expect(typeof cb).toBe('function');
    cb();
    expect(afterCloseProp).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('afterClose')).toHaveLength(1);
    wrapper.unmount();

    const wrapperExplicit = mount(AigenModal, {
      global: {
        stubs: {
          teleport: true,
        },
      },
      props: {
        componentSchema: {
          id: 'modal_keep_alive',
          label: '保留弹窗',
          type: 'modal',
        },
        destroyOnClose: false,
      },
    });
    expect(
      wrapperExplicit.findComponent(AntdModal).props('destroyOnClose'),
    ).toBe(false);
    wrapperExplicit.unmount();
  });

  it('setupAntd: 注册 $confirm（字符串简写/对象配置/danger）并返回 Promise<boolean>', async () => {
    const confirmSpy = vi
      .spyOn(AntdModal, 'confirm')
      .mockImplementation(() => ({ destroy: vi.fn(), update: vi.fn() }));
    const pm = createPluginManager();
    setupAntd(pm);

    expect(typeof pm.global.$confirm).toBe('function');

    const p1 = pm.global.$confirm('确认删除？');
    const call1 = confirmSpy.mock.calls[0]?.[0];
    expect(call1?.content).toBe('确认删除？');
    expect(call1?.okType).toBe('primary');
    call1?.onOk?.();
    await expect(p1).resolves.toBe(true);

    const p2 = pm.global.$confirm({
      cancelText: '再想想',
      content: '删除后不可恢复',
      danger: true,
      okText: '确认删除',
      title: '危险操作',
    });
    const call2 = confirmSpy.mock.calls[1]?.[0];
    expect(call2?.title).toBe('危险操作');
    expect(call2?.okText).toBe('确认删除');
    expect(call2?.cancelText).toBe('再想想');
    expect(call2?.okType).toBe('danger');
    call2?.onCancel?.();
    await expect(p2).resolves.toBe(false);
  });

  it('upload-file / upload-image: 兼容对象数组预填（无 url 的 done 不变 error），且不覆盖显式 fileList', async () => {
    const noopPromise = Promise.resolve(true);
    const errSpy = vi.spyOn(message, 'error').mockImplementation(() =>
      Object.assign(() => {}, {
        then: noopPromise.then.bind(noopPromise),
      }),
    );
    const prefilled = [{ name: 'invoice.pdf', status: 'done', uid: 'u1' }];

    const fileWrapper = mount(AigenUploadFile, {
      props: {
        modelValue: prefilled,
      },
    });
    await nextTick();
    const uploadComp = fileWrapper.findComponent(Upload);
    expect(uploadComp.props('fileList')).toEqual([
      { name: 'invoice.pdf', status: 'done', uid: 'u1' },
    ]);
    // 触发 onChange（无 response）不得篡改预填 done 为 error
    const onChange = uploadComp.props('onChange') as (info: any) => void;
    const prefillEntry = { name: 'invoice.pdf', status: 'done', uid: 'u1' };
    onChange({ file: prefillEntry, fileList: [prefillEntry] });
    expect(prefillEntry.status).toBe('done');
    expect(errSpy).not.toHaveBeenCalled();

    // 真实上传响应缺少 url 仍应标为 error
    const realUploadEntry = {
      name: 'bad.pdf',
      response: {},
      status: 'done',
      uid: 'u2',
    };
    onChange({ file: realUploadEntry, fileList: [realUploadEntry] });
    expect(realUploadEntry.status).toBe('error');
    expect(errSpy).toHaveBeenCalledTimes(1);
    fileWrapper.unmount();

    // modelValue 为空时保留显式 fileList
    const fallbackFileWrapper = mount(AigenUploadFile, {
      props: {
        fileList: [{ name: 'receipt.pdf', status: 'done', uid: 'f1' }],
        modelValue: '',
      },
    });
    await nextTick();
    expect(fallbackFileWrapper.findComponent(Upload).props('fileList')).toEqual(
      [{ name: 'receipt.pdf', status: 'done', uid: 'f1' }],
    );
    fallbackFileWrapper.unmount();

    // upload-image 同样兼容对象数组预填与逗号 URL 字符串
    const imgWrapper = mount(AigenUploadImage, {
      props: {
        modelValue: [{ name: 'cover.png', status: 'done', uid: 'img1' }],
      },
    });
    await nextTick();
    expect(imgWrapper.findComponent(Upload).props('fileList')).toEqual([
      { name: 'cover.png', status: 'done', uid: 'img1' },
    ]);
    await imgWrapper.setProps({
      modelValue: 'https://cdn.example/a.png,https://cdn.example/b.png',
    });
    await nextTick();
    const urlItems = imgWrapper
      .findComponent(Upload)
      .props('fileList') as any[];
    expect(urlItems).toHaveLength(2);
    expect(urlItems[0].url).toBe('https://cdn.example/a.png');
    expect(urlItems[1].url).toBe('https://cdn.example/b.png');
    imgWrapper.unmount();
  });
});
