import { mount } from '@vue/test-utils';
import { ElCard, ElCol, ElRow } from 'element-plus';
import { describe, expect, it } from 'vitest';

import AigenElCard from '../card/card';
import AigenElCol from '../col/col';
import AigenElRow from '../row/row';

describe('elementPlus layout adapter prop unwrapping', () => {
  it('unwraps componentSchema.props onto ElCol, ElRow, and ElCard', () => {
    const colWrapper = mount(AigenElCol, {
      props: {
        componentSchema: {
          id: 'col_1',
          label: '列',
          props: { span: 12 },
          type: 'col',
        },
      },
    });
    expect(colWrapper.findComponent(ElCol).props('span')).toBe(12);

    const rowWrapper = mount(AigenElRow, {
      props: {
        componentSchema: {
          id: 'row_1',
          label: '行',
          props: { gutter: 16, justify: 'center' },
          type: 'row',
        },
      },
    });
    const row = rowWrapper.findComponent(ElRow);
    expect(row.props('gutter')).toBe(16);
    expect(row.props('justify')).toBe('center');

    const cardWrapper = mount(AigenElCard, {
      props: {
        componentSchema: {
          id: 'card_1',
          label: '卡片标题',
          props: { header: '自定义头', shadow: 'hover' },
          type: 'card',
        },
      },
    });
    const card = cardWrapper.findComponent(ElCard);
    expect(card.props('shadow')).toBe('hover');
    expect(card.props('header')).toBe('自定义头');
  });
});
