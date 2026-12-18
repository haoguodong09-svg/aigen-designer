import { defineComponent } from 'vue';

import { describe, expect, it } from 'vitest';

import { createPageManager } from '../../';

describe('createPageManager 函数测试', () => {
  it('应该正确创建 PageManager 实例', () => {
    const pageManager = createPageManager();
    expect(pageManager).toBeDefined();
    expect(pageManager.componentInstances).toBeInstanceOf(Object);
    expect(pageManager.funcs).toBeInstanceOf(Object);
    expect(pageManager.isDesignMode).toBeInstanceOf(Object);
    expect(pageManager.defaultComponentIds).toBeInstanceOf(Object);
    expect(pageManager.forms).toBeInstanceOf(Object);
  });

  it('应该正确添加和移除组件实例', () => {
    const pageManager = createPageManager();
    const mockInstance = defineComponent({
      name: 'Cmp',
    }) as any; // 模拟 Vue 组件实例

    pageManager.addComponentInstance('component1', mockInstance);
    expect(pageManager.findInstance('component1')).toEqual(mockInstance);

    pageManager.removeComponentInstance('component1');
    expect(pageManager.findInstance('component1')).toBeNull();
  });

  it('应该正确编译并获取 pageSchema.methods 中的方法', () => {
    const pageManager = createPageManager();
    pageManager.setPageMethods({
      test: {
        type: 'JSFunction',
        value: `function test() { return 'mock result'; }`,
      },
    });

    expect(pageManager.funcs.value.test).toBeDefined();
    expect(pageManager.funcs.value.test()).toBe('mock result');
  });

  it('应该过滤危险 key 并报告单个方法的语法错误', () => {
    const pageManager = createPageManager();
    pageManager.setPageMethods({
      broken: {
        type: 'JSFunction',
        value: 'function broken( { return 1; }',
      },
      ok: {
        type: 'JSFunction',
        value: 'function ok() { return 42; }',
      },
    });

    expect(pageManager.funcs.value.ok?.()).toBe(42);
    expect(pageManager.funcs.value.broken).toBeUndefined();
    expect(pageManager.scriptError.value?.message).toContain('broken');
  });

  it('应该正确设置设计模式', () => {
    const pageManager = createPageManager();

    pageManager.setDesignMode(true);
    expect(pageManager.isDesignMode.value).toBe(true);

    pageManager.setDesignMode(false);
    expect(pageManager.isDesignMode.value).toBe(false);
  });

  it('应该正确设置表单数据', () => {
    const pageManager = createPageManager();
    const formData = { field1: 'value1' };

    pageManager.setFormData(formData, 'form1');
    // forms 容器为 shallowRef（W6-6.11），表单数据位于 .value 下
    expect(pageManager.forms.value.form1).toEqual(formData);
  });

  it('应该正确设置默认组件 IDs', () => {
    const pageManager = createPageManager();
    const schemas = [
      { id: 'component1', type: 'component' },
      { id: 'component2', type: 'component' },
    ];

    pageManager.setDefaultComponentIds(schemas);
    expect(pageManager.defaultComponentIds.value).toEqual([
      'component2',
      'component1',
    ]);
  });
});
