import type { ComponentSchema, FormDataModel } from '@aigen-designer/types';

import { ref, watch } from 'vue';

import { createPageManager } from '@aigen-designer/manager';
import { deepClone, findSchemas } from '@aigen-designer/utils';

export function useBuilder() {
  const ready = ref<boolean>(false);
  const pageManager = createPageManager();
  const formInstances = ref<any>({});

  /**
   * 等待组件初始化
   */
  function waitReady(): Promise<void> {
    return new Promise((resolve) => {
      if (ready.value) {
        resolve();
      } else {
        const unwatch = watch(ready, () => {
          unwatch();
          resolve();
        });
      }
    });
  }

  /**
   * 获取表单实例
   * @param {string} formName 表单名称
   */
  async function getFormInstance(formName = 'default'): Promise<any> {
    await waitReady();

    // 获取所有表单的键
    const formKeys = Object.keys(formInstances.value || {});

    // 如果只有一个表单，直接返回该表单
    if (formKeys.length === 1) {
      return formInstances.value[formKeys[0]];
    }

    // 多个表单时按formName获取
    const form = formInstances.value?.[formName];
    if (!form) throw new Error(`表单 [name=${formName}] 不存在`);
    return form;
  }

  /**
   * 处理表单数据
   * @param {string} formName 表单名称
   * @param {Function} action 处理函数
   */
  async function handleFormData(
    formName: string,
    action: (form: any) => Promise<FormDataModel>,
  ) {
    const form = await getFormInstance(formName);
    return deepClone(await action(form));
  }

  /**
   * 获取单个表单数据
   * @param {string} formName 表单名称
   */
  async function getData(formName = 'default'): Promise<FormDataModel> {
    return await handleFormData(formName, (form) => form.getData());
  }

  /**
   * 规范化目标表单名称：若页面仅包含一个表单，则回退使用该唯一表单名称
   */
  function resolveBuilderFormName(formName = 'default'): string {
    const formSchemas = findSchemas(
      pageManager.pageSchema.schemas,
      (schema) => schema.type === 'form',
    ) as ComponentSchema[];

    if (formSchemas && formSchemas.length === 1) {
      return formSchemas[0].props?.name ?? formSchemas[0].name ?? 'default';
    }
    return formName;
  }

  /**
   * 设置单个表单数据
   * @param {FormDataModel} data 表单数据
   * @param {string} formName 表单名称
   * @param {{ replace?: boolean }} options 可选配置（replace: true 时清除不在 data 中的旧键）
   */
  function setData(
    data: FormDataModel,
    formName = 'default',
    options?: { replace?: boolean },
  ) {
    const targetFormName = resolveBuilderFormName(formName);
    pageManager.setFormData(data, targetFormName, options);
    const form = formInstances.value?.[targetFormName];

    // 清除表单验证
    form?.clearValidate?.() ?? form?.restoreValidation?.();
  }

  /**
   * 原子替换单个表单数据（清除不在 data 中的旧键，保留响应式引用身份）
   * @param {FormDataModel} data 表单数据
   * @param {string} formName 表单名称
   */
  function replaceData(data: FormDataModel, formName = 'default') {
    setData(data, formName, { replace: true });
  }

  /**
   * 验证单个表单并获取数据
   * @param {string} formName 表单名称
   */
  async function validate(formName = 'default'): Promise<FormDataModel> {
    return await handleFormData(formName, async (form) => {
      await form.validate();
      return await form.getData();
    });
  }

  /**
   * 处理所有表单数据
   * @param {Function} action 处理函数
   */
  async function handleAllFormsData(
    action: (form: any) => Promise<FormDataModel>,
  ) {
    await waitReady();
    const data: Record<string, FormDataModel> = {};
    for (const formName in formInstances.value) {
      const form = formInstances.value[formName];
      if (form) {
        data[formName] = deepClone(await action(form));
      }
    }
    return data;
  }

  /**
   * 获取所有表单数据
   */
  async function getForms(): Promise<Record<string, FormDataModel>> {
    return await handleAllFormsData((form) => form.getData());
  }

  /**
   * 设置所有表单数据
   * @param {Record<string, FormDataModel>} data 表单数据
   */
  function setForms(data: Record<string, FormDataModel>) {
    for (const formName in data) {
      setData(data[formName], formName);
    }
  }

  /**
   * 验证所有表单并获取数据
   */
  async function validateAll(): Promise<Record<string, FormDataModel>> {
    return await handleAllFormsData(async (form) => {
      await form.validate();
      return await form.getData();
    });
  }

  /**
   * 重置表单数据（指定 formName 时重置单个表单，缺省时重置所有表单）
   * 未挂载或缺少 resetData 方法的表单通过 pageManager.resetFormData 原子复位。
   */
  function resetData(formName?: string) {
    if (formName !== undefined) {
      const targetFormName = resolveBuilderFormName(formName);
      const form = formInstances.value?.[targetFormName];
      if (typeof form?.resetData === 'function') {
        form.resetData();
      } else {
        pageManager.resetFormData(targetFormName);
      }
      return;
    }
    const knownNames = new Set<string>([
      ...Object.keys(formInstances.value || {}),
      ...Object.keys(pageManager.forms?.value || {}),
    ]);
    for (const name of knownNames) {
      const form = formInstances.value?.[name];
      if (typeof form?.resetData === 'function') {
        form.resetData();
      } else {
        pageManager.resetFormData(name);
      }
    }
  }

  return {
    formInstances,
    getData,
    getFormInstance,
    getForms,
    pageManager,
    ready,
    replaceData,
    resetData,
    setData,
    setForms,
    validate,
    validateAll,
  };
}
