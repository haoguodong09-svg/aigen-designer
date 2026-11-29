import '@aigen-designer/manager';

import {
  isJSExpressionBinding,
  resolveBoundValue,
} from '@aigen-designer/utils';
import { describe, expect, it } from 'vitest';

/**
 * 验证 node.vue 运行时显隐求值链路依赖的底层契约：
 * - `props.hidden` 为 `{ type: 'JSExpression', value }` 时必须经过 resolveBoundValue 求值；
 * - `show` 为 `{ type: 'JSExpression', value }` 时支持联动 vars / formData 控制可见性。
 */
describe('node 运行时显示条件表达式求值契约', () => {
  it('解析 props.hidden 与 show 的 JSExpressionBinding 布尔结果', () => {
    const hiddenExpr = { type: 'JSExpression', value: 'vars.isHidden' };
    const showExpr = {
      type: 'JSExpression',
      value: "formData.userType === 'vip' && vars.featureOn",
    };

    expect(isJSExpressionBinding(hiddenExpr)).toBe(true);
    expect(
      Boolean(
        resolveBoundValue(hiddenExpr, {
          formData: {},
          funcs: {},
          vars: { isHidden: false },
        }),
      ),
    ).toBe(false);

    expect(
      Boolean(
        resolveBoundValue(showExpr, {
          formData: { userType: 'vip' },
          funcs: {},
          vars: { featureOn: true },
        }),
      ),
    ).toBe(true);

    expect(
      Boolean(
        resolveBoundValue(showExpr, {
          formData: { userType: 'guest' },
          funcs: {},
          vars: { featureOn: true },
        }),
      ),
    ).toBe(false);
  });
});
