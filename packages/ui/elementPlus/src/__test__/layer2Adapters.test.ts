import { mount } from '@vue/test-utils';
import { h, markRaw, nextTick, reactive, ref } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import { createPluginManager } from '@aigen-designer/manager';
import { ElFormItem, ElInput, ElMessageBox, ElUpload } from 'element-plus';
import { afterEach, describe, expect, it, vi } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import { FORM_INSTANCES_KEY, PAGE_MANAGER_KEY } from '@aigen-designer/hooks';

import AigenElForm from '../form/form.vue';
import { setupElementPlus } from '../index';
import AigenElUploadFile from '../upload-file/uploadFile';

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

describe('elementPlus Layer 2 适配器修复（P1-01 / P2-04 / P3-04）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('form.vue: replaceData / setData({ replace: true }) 删除多余旧键且保持引用，resetData() 原子恢复基线', async () => {
    const pm = createMockPageManager({ status: 'draft' });
    pm.setFormData(
      { amount: 8888, name: '张三', trip: true },
      'elReimburseForm',
    );

    const wrapper = mount(AigenElForm, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pm,
        },
      },
      props: {
        componentSchema: {
          id: 'el_reimburse_form',
          props: { name: 'elReimburseForm' },
          type: 'form',
        },
      },
      slots: {
        'edit-node': () =>
          h(
            ElFormItem,
            { label: '姓名', prop: 'name' },
            { default: () => h(ElInput) },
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
    exposed.replaceData({ name: '赵六' });
    await nextTick();
    expect(exposed.getData()).toBe(refBefore);
    expect(exposed.getData()).toEqual({ name: '赵六' });
    expect('trip' in exposed.getData()).toBe(false);
    expect('amount' in exposed.getData()).toBe(false);

    exposed.setData({ amount: 120 }, { replace: true });
    await nextTick();
    expect(exposed.getData()).toEqual({ amount: 120 });

    exposed.resetData();
    await nextTick();
    expect(exposed.getData()).toBe(refBefore);
    expect(exposed.getData()).toEqual({ status: 'draft' });
    expect('amount' in exposed.getData()).toBe(false);

    wrapper.unmount();
  });

  it('setupElementPlus: 注册 $confirm 并正确返回 true / false', async () => {
    const confirmSpy = vi
      .spyOn(ElMessageBox, 'confirm')
      .mockResolvedValueOnce('confirm' as any)
      .mockRejectedValueOnce('cancel');

    const pm = createPluginManager();
    setupElementPlus(pm);
    expect(typeof pm.global.$confirm).toBe('function');

    const ok = await pm.global.$confirm('确认删除？');
    expect(ok).toBe(true);
    expect(confirmSpy).toHaveBeenNthCalledWith(
      1,
      '确认删除？',
      '提示',
      expect.objectContaining({
        cancelButtonText: '取消',
        confirmButtonText: '确定',
        type: 'info',
      }),
    );

    const cancelled = await pm.global.$confirm({
      cancelText: '取消操作',
      content: '确认清空全部数据？',
      danger: true,
      okText: '清空',
      title: '危险操作',
    });
    expect(cancelled).toBe(false);
    expect(confirmSpy).toHaveBeenNthCalledWith(
      2,
      '确认清空全部数据？',
      '危险操作',
      expect.objectContaining({
        cancelButtonText: '取消操作',
        confirmButtonText: '清空',
        type: 'warning',
      }),
    );
  });

  it('upload-file: 兼容对象数组预填（不崩、不覆盖为 empty、保留 done），且不覆盖显式 fileList', async () => {
    const wrapper = mount(AigenElUploadFile, {
      props: {
        modelValue: [{ name: 'doc.pdf', status: 'done', uid: 'u1' }],
      },
    });
    await nextTick();
    const uploadComp = wrapper.findComponent(ElUpload);
    expect(uploadComp.props('fileList')).toEqual([
      { name: 'doc.pdf', status: 'done', uid: 'u1' },
    ]);
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    wrapper.unmount();

    const fallbackWrapper = mount(AigenElUploadFile, {
      props: {
        fileList: [{ name: 'keep.pdf', status: 'success', uid: 1 }],
        modelValue: '',
      },
    });
    await nextTick();
    expect(fallbackWrapper.findComponent(ElUpload).props('fileList')).toEqual([
      { name: 'keep.pdf', status: 'success', uid: 1 },
    ]);
    fallbackWrapper.unmount();

    const urlWrapper = mount(AigenElUploadFile, {
      props: {
        modelValue: 'https://cdn.example/a.pdf,https://cdn.example/b.pdf',
      },
    });
    await nextTick();
    const list = urlWrapper.findComponent(ElUpload).props('fileList') as any[];
    expect(list).toHaveLength(2);
    expect(list[0].url).toBe('https://cdn.example/a.pdf');
    expect(list[1].name).toBe('b.pdf');
    urlWrapper.unmount();
  });

  it('form.vue: 多表单同为默认名时自动按 schema.id 隔离作用域，卸载时仅清理自身 formInstances 引用', async () => {
    const formASchema = {
      id: 'form_query',
      props: { name: 'default' },
      type: 'form',
    };
    const formBSchema = {
      id: 'form_edit',
      props: { name: 'default' },
      type: 'form',
    };
    const pm: any = createMockPageManager({ orderNo: '' });
    pm.pageSchema = { schemas: [formASchema, formBSchema] };
    const formInstances = ref<Record<string, any>>({});

    const wrapperA = mount(AigenElForm, {
      global: {
        provide: {
          [FORM_INSTANCES_KEY as symbol]: formInstances,
          [PAGE_MANAGER_KEY as symbol]: pm,
        },
      },
      props: { componentSchema: formASchema },
    });
    const wrapperB = mount(AigenElForm, {
      global: {
        provide: {
          [FORM_INSTANCES_KEY as symbol]: formInstances,
          [PAGE_MANAGER_KEY as symbol]: pm,
        },
      },
      props: { componentSchema: formBSchema },
    });
    await nextTick();

    expect(formInstances.value.form_query).toBeTruthy();
    expect(formInstances.value.form_edit).toBeTruthy();
    expect(formInstances.value.default).toBeUndefined();

    (wrapperA.vm as any).replaceData({ orderNo: 'SO-Q1' });
    (wrapperB.vm as any).replaceData({ orderNo: 'SO-E1' });
    expect(pm.forms.form_query).toEqual({ orderNo: 'SO-Q1' });
    expect(pm.forms.form_edit).toEqual({ orderNo: 'SO-E1' });
    expect(pm.replaceFormData).toHaveBeenCalledWith(
      { orderNo: 'SO-Q1' },
      'form_query',
    );
    expect(pm.replaceFormData).toHaveBeenCalledWith(
      { orderNo: 'SO-E1' },
      'form_edit',
    );

    const setFormDataSpy = vi.spyOn(pm, 'setFormData');
    (wrapperA.vm as any).setData({ orderNo: 'SO-Q2' });
    expect(setFormDataSpy).toHaveBeenCalledWith(
      { orderNo: 'SO-Q2' },
      'form_query',
    );
    expect(pm.forms.form_query).toEqual({ orderNo: 'SO-Q2' });

    (wrapperA.vm as any).resetData();
    expect(pm.resetFormData).toHaveBeenCalledWith('form_query');
    expect(pm.forms.form_edit).toEqual({ orderNo: 'SO-E1' });

    // 卸载 form_query 应清理自身引用而不影响 form_edit
    wrapperA.unmount();
    expect(formInstances.value.form_query).toBeUndefined();
    expect(formInstances.value.form_edit).toBeTruthy();

    // 若 form_edit 引用已被新实例覆盖，旧实例卸载不应误删新实例
    const newerStub = markRaw({ newer: true });
    formInstances.value.form_edit = newerStub;
    wrapperB.unmount();
    expect(formInstances.value.form_edit).toBe(newerStub);
  });
});
