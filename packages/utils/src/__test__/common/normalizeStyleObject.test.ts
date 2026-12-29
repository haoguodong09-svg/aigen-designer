import { describe, expect, it } from 'vitest';

import { normalizeStyleObject } from '../../common/data';

describe('normalizeStyleObject 样式规整防字符串展开崩溃', () => {
  it('解析 CSS 字符串并转换 kebab-case，保留 --* 自定义属性与括号内分号/冒号', () => {
    expect(normalizeStyleObject('width: 180px')).toEqual({ width: '180px' });

    expect(
      normalizeStyleObject(
        "width: 180px; background-color: rgb(255, 0, 0); background-image: url('https://example.com/a;b.png'); --aigen-gap: 8px; -webkit-line-clamp: 2;",
      ),
    ).toEqual({
      '--aigen-gap': '8px',
      backgroundColor: 'rgb(255, 0, 0)',
      backgroundImage: "url('https://example.com/a;b.png')",
      WebkitLineClamp: '2',
      width: '180px',
    });
  });

  it('忽略空声明、畸形声明与数字索引键', () => {
    expect(
      normalizeStyleObject(': invalid; noColon; width: ; 0: bad; color: red'),
    ).toEqual({ color: 'red' });
  });

  it('递归合并样式数组并清理对象中的数字索引键、危险键与冲突 kebab 键', () => {
    expect(
      normalizeStyleObject([
        'width: 120px; margin-top: 8px; background-color: red',
        {
          '0': 'w',
          '1': 'i',
          '--aigen-x': '1',
          'background-color': 'blue',
          height: '40px',
          width: '200px',
        },
        null,
      ]),
    ).toEqual({
      '--aigen-x': '1',
      backgroundColor: 'blue',
      height: '40px',
      marginTop: '8px',
      width: '200px',
    });
  });

  it('过滤对象中的数字索引键与非样式原始值', () => {
    expect(
      normalizeStyleObject({ '0': 'w', '1': 'i', width: '180px' }),
    ).toEqual({ width: '180px' });
    expect(normalizeStyleObject(null)).toEqual({});
    expect(normalizeStyleObject(undefined)).toEqual({});
    expect(normalizeStyleObject(123)).toEqual({});
  });
});
