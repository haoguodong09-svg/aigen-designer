import type { ComponentSchema } from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import { getFormSchemas, resolveFormScopeName } from '../../common/data';

describe('resolveFormScopeName 多表单自动作用域隔离与单表单兼容', () => {
  it('单表单未配置 name 或为 default 时回退 default（保持存量兼容）', () => {
    const singleUnnamed: ComponentSchema[] = [
      { id: 'form_only', props: {}, type: 'form', children: [] },
    ];
    expect(resolveFormScopeName(singleUnnamed[0], singleUnnamed)).toBe(
      'default',
    );

    const singleDefault: ComponentSchema[] = [
      {
        id: 'form_only',
        props: { name: 'default' },
        type: 'form',
        children: [],
      },
    ];
    expect(resolveFormScopeName(singleDefault[0], singleDefault)).toBe(
      'default',
    );
  });

  it('多表单场景下，未命名或 name="default" 的表单自动以 formSchema.id 隔离作用域', () => {
    const queryForm: ComponentSchema = {
      id: 'query_form_id',
      props: { name: 'default' },
      type: 'form',
      children: [{ field: 'orderNo', id: 'q_no', input: true, type: 'input' }],
    };
    const editForm: ComponentSchema = {
      id: 'edit_form_id',
      props: {},
      type: 'form',
      children: [{ field: 'orderNo', id: 'e_no', input: true, type: 'input' }],
    };
    const explicitForm: ComponentSchema = {
      id: 'explicit_form_id',
      props: { name: 'detailForm' },
      type: 'form',
      children: [],
    };
    const allSchemas: ComponentSchema[] = [
      {
        id: 'root',
        type: 'page',
        children: [queryForm, editForm, explicitForm],
      },
    ];

    expect(resolveFormScopeName(queryForm, allSchemas)).toBe('query_form_id');
    expect(resolveFormScopeName(editForm, allSchemas)).toBe('edit_form_id');
    expect(resolveFormScopeName(explicitForm, allSchemas)).toBe('detailForm');

    // getFormSchemas 同步兼容按自动作用域查找对应表单字段
    expect(
      getFormSchemas(allSchemas, 'query_form_id').map((n) => n.id),
    ).toEqual(['q_no']);
    expect(getFormSchemas(allSchemas, 'edit_form_id').map((n) => n.id)).toEqual(
      ['e_no'],
    );
  });

  it('1 个缺省表单 + 1 个具名表单无 default 冲突时，缺省表单保持 default 不被误改名', () => {
    const defaultForm: ComponentSchema = {
      id: 'main_form',
      props: {},
      type: 'form',
      children: [{ field: 'title', id: 'f_title', input: true, type: 'input' }],
    };
    const modalForm: ComponentSchema = {
      id: 'order_modal_form',
      props: { name: 'orderForm' },
      type: 'form',
      children: [{ field: 'orderNo', id: 'm_no', input: true, type: 'input' }],
    };
    const allSchemas: ComponentSchema[] = [
      {
        id: 'root',
        type: 'page',
        children: [defaultForm, modalForm],
      },
    ];

    expect(resolveFormScopeName(defaultForm, allSchemas)).toBe('default');
    expect(resolveFormScopeName(modalForm, allSchemas)).toBe('orderForm');
  });

  it('缺少 allSchemas 或 formSchema.id 时安全回退为显式名称或 default', () => {
    expect(resolveFormScopeName(null)).toBe('default');
    expect(resolveFormScopeName({ props: { name: 'customForm' } })).toBe(
      'customForm',
    );
    expect(resolveFormScopeName({ id: 'f1', props: {} })).toBe('default');
  });
});
