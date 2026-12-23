import type { FormDataModel } from '@aigen-designer/types';

import type { ComputedRef, InjectionKey, Ref } from 'vue';

import { computed, inject, isRef, provide, ref, unref } from 'vue';

import { usePageManager } from '../designer/usePageManager';

// 表单上下文，key 为表单名称，value 为表单数据
export const FORM_CONTEXT_KEY: InjectionKey<FormDataModel> =
  Symbol('FormContext');

// 表单名称上下文，用于 reactiveStateMap 等运行时作用域隔离（与校验路径前缀 FIELD_PATH_PREFIX_KEY 解耦）
export const FORM_NAME_KEY: InjectionKey<
  ComputedRef<string> | Ref<string> | string
> = Symbol('FormName');

// 表单实例，key 为表单名称，value 为表单实例
export const FORM_INSTANCES_KEY: InjectionKey<{ [name: string]: any }> =
  Symbol('FormInstances');

export function useFormName(): ComputedRef<string> {
  const injected = inject<ComputedRef<string> | Ref<string> | string>(
    FORM_NAME_KEY,
    '',
  );
  return computed(() => unref(injected) || '');
}

export function useForm(formName: ComputedRef<string> | Ref<string> | string) {
  const resolvedName = unref(formName) || 'default';
  const pageManager = usePageManager();
  const formData = pageManager.setFormData({}, resolvedName);
  const formInstances = inject<Ref<{ [name: string]: any }>>(
    FORM_INSTANCES_KEY,
    ref({}),
  );

  provide(FORM_CONTEXT_KEY, formData);
  provide(
    FORM_NAME_KEY,
    isRef(formName) ? formName : computed(() => formName || 'default'),
  );

  // 兼容旧版 inject('formData'),后续可能会移除，推荐使用 useFormItem 获取
  provide('formData', formData);

  /**
   * 原子替换当前表单数据（删除不在 data 中的旧键，保留 formData 响应式引用身份）
   */
  const replaceData = (data: FormDataModel) => {
    const currentName = unref(formName) || 'default';
    if (typeof pageManager.replaceFormData === 'function') {
      return pageManager.replaceFormData(data, currentName);
    }
    return pageManager.setFormData(data, currentName, { replace: true });
  };

  /**
   * 原子重置当前表单数据为 Schema 默认基线（清除隐藏/未挂载/多余键）
   */
  const resetFormData = () => {
    const currentName = unref(formName) || 'default';
    if (typeof pageManager.resetFormData === 'function') {
      return pageManager.resetFormData(currentName);
    }
    Object.keys(formData).forEach((key) => {
      delete formData[key];
    });
    return {};
  };

  return { formData, formInstances, replaceData, resetFormData };
}
