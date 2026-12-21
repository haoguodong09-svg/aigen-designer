import { describe, expect, it } from 'vitest';

import {
  createLeakedMarkupStreamFilter,
  extractLeakedDsmlToolCalls,
  stripLeakedToolMarkup,
} from './toolCallMarkupFilter';

const SAMPLE_LEAK = [
  '我需要把它们移动到 leave_form 内。',
  '<｜｜DSML｜｜ calls>',
  '<｜｜DSML｜｜ invoke name="move_node">',
  '<｜｜DSML｜｜ parameter name="sourceId" string="true">date_start_time</｜｜DSML｜｜ parameter>',
  '<｜｜DSML｜｜ parameter name="position" string="true">in</｜｜DSML｜｜ parameter>',
  '<｜｜DSML｜｜ parameter name="targetId" string="true">leave_form</｜｜DSML｜｜ parameter>',
  '</｜｜DSML｜｜ invoke>',
  '</｜｜DSML｜｜ calls>',
].join('\n');

describe('toolCallMarkupFilter', () => {
  it('strips leaked full-width DSML tool-call markup from text', () => {
    const { cleaned, hadMarkup } = stripLeakedToolMarkup(SAMPLE_LEAK);
    expect(hadMarkup).toBe(true);
    expect(cleaned).toBe('我需要把它们移动到 leave_form 内。');
    expect(cleaned).not.toContain('DSML');
  });

  it('extracts structured tool calls from leaked DSML blocks', () => {
    const calls = extractLeakedDsmlToolCalls(SAMPLE_LEAK);
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe('move_node');
    expect(JSON.parse(calls[0].arguments)).toEqual({
      position: 'in',
      sourceId: 'date_start_time',
      targetId: 'leave_form',
    });
  });

  it('holds back split DSML prefixes during streaming and recovers calls on flush', () => {
    const filter = createLeakedMarkupStreamFilter();
    const chunks = [
      '先说明一下。<｜',
      '｜DSML｜',
      '｜ calls><｜DSML｜invoke name="get_vars"></｜DSML｜invoke></｜DSML｜calls>',
    ];

    let emitted = '';
    for (const chunk of chunks) {
      emitted += filter.push(chunk);
    }
    const tail = filter.flush();
    emitted += tail.text;

    expect(emitted).toBe('先说明一下。');
    expect(tail.leakedToolCalls).toHaveLength(1);
    expect(tail.leakedToolCalls[0].name).toBe('get_vars');
  });
});
