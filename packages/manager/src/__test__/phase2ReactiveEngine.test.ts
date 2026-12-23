import '@aigen-designer/manager';
import type { PageSchema, ReactiveRule } from '@aigen-designer/types';
import { describe, expect, it } from 'vitest';
import { nextTick, reactive } from 'vue';
import { adaptLegacySchema } from '@aigen-designer/utils';
import { createPageManager } from '../pageManager';
import { createReactiveEngine } from '../reactiveRuleEngine';

describe('Phase 2: 响应式规则引擎与双轨兼容解析测试', () => {
  describe('adaptLegacySchema 双轨兼容解析', () => {
    it('将存量 schema.links 自动升轨转换为 reactiveRules', () => {
      const legacyPageSchema = {
        schemas: [
          {
            field: 'vipType',
            id: 'vip_select',
            type: 'select',
            links: [
              {
                behavior: 'SHOW',
                id: 'link_1',
                sourceField: 'vipType',
                targetId: 'discount_input',
                when: {
                  items: [{ field: 'vipType', operator: '==', value: 'VIP' }],
                  logic: 'AND',
                },
              },
            ],
            on: {
              change: [
                // 旧编译器生成的动作（带 linkId）
                {
                  componentId: 'discount_input',
                  linkId: 'link_1',
                  methodName: 'setAttr',
                  type: 'component',
                },
                // 用户手工配置的真实业务动作（不带 linkId）
                {
                  methodName: 'logAnalytics',
                  type: 'custom',
                },
              ],
            },
          },
          {
            field: 'discount',
            id: 'discount_input',
            type: 'input',
          },
        ],
      };

      const adapted = adaptLegacySchema(legacyPageSchema);

      // 1. 验证升轨成功生成 reactiveRules
      expect(adapted.reactiveRules).toHaveLength(1);
      expect(adapted.reactiveRules![0].targetField).toBe('discount_input');
      expect(adapted.reactiveRules![0].effects.hidden).toBe(false);

      // 2. 💥 关键校验：验证已剔除带 linkId 的预编译冗余动作，保留真实业务动作
      const comp = adapted.schemas[0];
      expect(comp.on?.change).toHaveLength(1);
      expect(comp.on?.change[0].methodName).toBe('logAnalytics');
    });
  });

  describe('createReactiveEngine 响应式计算与状态自愈', () => {
    it('首屏即时计算，并在条件反转时自动清除派生状态（自愈）', async () => {
      const pageManager = createPageManager();
      const testSchema: PageSchema = {
        schemas: [],
        reactiveRules: [
          {
            id: 'rule_vip',
            targetField: 'discount',
            condition: {
              items: [{ field: 'vip', operator: '==', value: 'yes' }],
              logic: 'AND',
            },
            effects: {
              disabled: true,
              hidden: false,
            },
          },
        ],
      };

      const formData = reactive({ vip: 'no' });
      pageManager.forms.value = { default: formData };

      const engine = createReactiveEngine(testSchema, pageManager);

      // 1. 初始 vip: 'no' 不满足条件：disabled 无反向推断被清除，hidden: false 反向推断为 hidden: true
      expect(engine.reactiveStateMap['default:discount']).toEqual({
        hidden: true,
      });

      // 2. 修改 vip 为 'yes'，满足条件
      formData.vip = 'yes';
      await nextTick();

      expect(engine.reactiveStateMap['default:discount']).toEqual({
        disabled: true,
        hidden: false,
      });

      // 3. 💥 条件反转测试：修改 vip 为 'no'，disabled 必须被自动清除，hidden 恢复为反向默认值 true
      formData.vip = 'no';
      await nextTick();

      expect(engine.reactiveStateMap['default:discount']).toEqual({
        hidden: true,
      });

      engine.destroy();
    });

    it('computedValue 派生计算带脏检查，不触发死循环', async () => {
      const pageManager = createPageManager();
      const testSchema = {
        schemas: [],
        reactiveRules: [
          {
            id: 'rule_calc',
            targetField: 'total',
            effects: {
              computedValue: {
                __isExpression__: true,
                content: '$formData.price * $formData.count',
              },
            },
          },
        ],
      };

      const formData = reactive({
        count: 2,
        price: 50,
        total: 0,
      });
      pageManager.forms.value = { default: formData };

      const engine = createReactiveEngine(testSchema, pageManager);

      // 首屏计算
      await nextTick();
      expect(formData.total).toBe(100);

      // 修改 count
      formData.count = 3;
      await nextTick();
      expect(formData.total).toBe(150);

      engine.destroy();
    });

    it('条件赋值规则：条件由命中转失效时应重算公式，目标值不冻结', async () => {
      const pageManager = createPageManager();
      const testSchema = {
        schemas: [],
        reactiveRules: [
          {
            condition: {
              items: [{ field: 'switch', operator: '==', value: true }],
              logic: 'AND',
            },
            effects: {
              computedValue: {
                __isExpression__: true,
                content: "IF($formData.switch, '123', '456')",
              },
            },
            id: 'rule_cond_assign',
            targetField: 'input',
          },
        ] as ReactiveRule[],
      };

      const formData = reactive({ input: '', switch: false });
      pageManager.forms.value = { default: formData };

      const engine = createReactiveEngine(testSchema, pageManager);

      // 首屏：条件未命中（且从未命中过），不写值
      await nextTick();
      expect(formData.input).toBe('');

      // 开关打开：条件命中 → 写入 '123'
      formData.switch = true;
      await nextTick();
      expect(formData.input).toBe('123');

      // 开关关闭：条件由命中转失效 → 重算公式写入 '456'（修复前会冻结在 '123'）
      formData.switch = false;
      await nextTick();
      expect(formData.input).toBe('456');

      // 再次打开 → 重新命中写回 '123'
      formData.switch = true;
      await nextTick();
      expect(formData.input).toBe('123');

      engine.destroy();
    });

    it('条件常量赋值：条件失效时应恢复写入前的原值（撤销赋值）', async () => {
      const pageManager = createPageManager();
      const testSchema = {
        schemas: [],
        reactiveRules: [
          {
            condition: {
              items: [{ field: 'switch', operator: '==', value: true }],
              logic: 'AND',
            },
            effects: {
              // 常量赋值：不随数据变化，失效时应恢复原值而非重算（重算结果不变会冻结）
              computedValue: 13,
            },
            id: 'rule_const_assign',
            targetField: 'input',
          },
        ] as ReactiveRule[],
      };

      const formData = reactive({ input: '', switch: false });
      pageManager.forms.value = { default: formData };

      const engine = createReactiveEngine(testSchema, pageManager);

      // 首屏：条件未命中且从未命中过，不写值
      await nextTick();
      expect(formData.input).toBe('');

      // 开关打开：命中 → 写入常量 13（此时记录原值 ''）
      formData.switch = true;
      await nextTick();
      expect(formData.input).toBe(13);

      // 开关关闭：失效 → 撤销赋值，恢复原值 ''（修复前会冻结在 13）
      formData.switch = false;
      await nextTick();
      expect(formData.input).toBe('');

      // 再次打开 → 重新写入 13
      formData.switch = true;
      await nextTick();
      expect(formData.input).toBe(13);

      engine.destroy();
    });

    it('pageManager 集成：页面级共享表单数据可驱动规则，并在条件反转时自愈', async () => {
      const pageManager = createPageManager();
      pageManager.setPageSchema({
        schemas: [
          {
            field: 'input_1',
            id: 'input_1',
            input: true,
            label: '输入框',
            type: 'input',
          },
          {
            field: 'select_1',
            id: 'select_1',
            input: true,
            label: '选择框',
            type: 'select',
          },
        ],
        reactiveRules: [
          {
            condition: {
              items: [{ field: 'select_1', operator: '==', value: '选项2' }],
              logic: 'AND',
            },
            effects: { hidden: true },
            id: 'rule_hide_input',
            targetField: 'input_1',
          },
        ],
      });

      // 首屏数据回填（无 <form>，走页面级共享数据）
      pageManager.pageFormData.select_1 = '选项2';
      await nextTick();
      expect(pageManager.reactiveStateMap['default:input_1']).toEqual({
        hidden: true,
      });

      // 条件反转：规则施加的状态必须被自动清除
      pageManager.pageFormData.select_1 = '选项1';
      await nextTick();
      expect(pageManager.reactiveStateMap['default:input_1']).toBeUndefined();
    });

    it('pageManager 集成：页面变量 submitSuccess 变化可驱动 success_alert 显隐（REG-003）', async () => {
      const pageManager = createPageManager();
      pageManager.setPageSchema({
        reactiveRules: [
          {
            condition: {
              items: [{ field: 'submitSuccess', operator: '==', value: true }],
              logic: 'AND',
            },
            effects: { hidden: false },
            elseEffects: { hidden: true },
            enabled: true,
            id: 'rule_success_alert',
            targetField: 'success_alert',
          },
        ],
        schemas: [
          {
            id: 'success_alert',
            label: '提交成功',
            props: { message: '提交成功', type: 'success' },
            type: 'alert',
          },
        ],
        vars: { submitSuccess: false },
      });

      await nextTick();
      expect(pageManager.reactiveStateMap['default:success_alert']).toEqual({
        hidden: true,
      });

      pageManager.setVar('submitSuccess', true);
      await nextTick();
      expect(pageManager.reactiveStateMap['default:success_alert']).toEqual({
        hidden: false,
      });
    });

    it('pageManager 集成：computedValue 支持按组件 id 解析字段并写入页面级数据', async () => {
      const pageManager = createPageManager();
      pageManager.setPageSchema({
        schemas: [
          {
            field: 'total',
            id: 'total_1',
            input: true,
            label: '合计',
            type: 'number',
          },
        ],
        reactiveRules: [
          {
            effects: {
              computedValue: {
                __isExpression__: true,
                content: '$formData.price * $formData.count',
              },
            },
            id: 'rule_total',
            targetField: 'total_1',
          },
        ],
      });

      pageManager.pageFormData.price = 50;
      pageManager.pageFormData.count = 2;
      await nextTick();
      expect(pageManager.pageFormData.total).toBe(100);

      pageManager.pageFormData.count = 3;
      await nextTick();
      expect(pageManager.pageFormData.total).toBe(150);
    });

    it('条件 SHOW / ENABLE / EDIT 规则在条件未命中时施加反向默认状态，多条同目标 SHOW 规则命中优先覆盖未命中', async () => {
      const pageManager = createPageManager();
      pageManager.setPageSchema({
        reactiveRules: [
          {
            condition: {
              items: [{ field: 'select_1', operator: '==', value: '选项1' }],
              logic: 'AND',
            },
            effects: { hidden: false },
            elseEffects: { hidden: true },
            id: 'rule_show_opt1',
            targetField: 'input_1',
          },
          {
            condition: {
              items: [{ field: 'select_1', operator: '==', value: '选项2' }],
              logic: 'AND',
            },
            effects: { hidden: false },
            elseEffects: { hidden: true },
            id: 'rule_show_opt2',
            targetField: 'input_1',
          },
          {
            // 存量未写 elseEffects 的单效应 ENABLE 规则也应自动推断默认禁用
            condition: {
              items: [{ field: 'sw_1', operator: '==', value: true }],
              logic: 'AND',
            },
            effects: { disabled: false },
            id: 'rule_enable_legacy',
            targetField: 'input_2',
          },
        ],
        schemas: [],
      });

      // 1. 初始均未命中：input_1 应默认隐藏，input_2 应默认禁用
      expect(pageManager.reactiveStateMap['default:input_1']?.hidden).toBe(
        true,
      );
      expect(pageManager.reactiveStateMap['default:input_2']?.disabled).toBe(
        true,
      );

      // 2. 选择「选项1」：规则 1 命中（Pass 2 覆盖规则 2 的 elseEffects），input_1 立即显示
      pageManager.pageFormData.select_1 = '选项1';
      await nextTick();
      expect(pageManager.reactiveStateMap['default:input_1']?.hidden).toBe(
        false,
      );

      // 3. 选择「选项3」：两条 SHOW 规则均未命中，input_1 恢复隐藏
      pageManager.pageFormData.select_1 = '选项3';
      await nextTick();
      expect(pageManager.reactiveStateMap['default:input_1']?.hidden).toBe(
        true,
      );

      // 4. 开启开关：input_2 恢复可用；关闭开关：重新禁用
      pageManager.pageFormData.sw_1 = true;
      await nextTick();
      expect(pageManager.reactiveStateMap['default:input_2']?.disabled).toBe(
        false,
      );
      pageManager.pageFormData.sw_1 = false;
      await nextTick();
      expect(pageManager.reactiveStateMap['default:input_2']?.disabled).toBe(
        true,
      );
    });

    it('动态增删或停用 reactiveRules 时自动重算并清理残留派生状态', async () => {
      const pageManager = createPageManager();
      pageManager.setPageSchema({
        reactiveRules: [],
        schemas: [],
      });

      expect(pageManager.reactiveStateMap['default:input_1']).toBeUndefined();

      // 动态新增一条条件 SHOW 规则，无需修改表单数据即应自动求值
      pageManager.pageSchema.reactiveRules = [
        {
          condition: {
            items: [{ field: 'select_1', operator: '==', value: 'A' }],
            logic: 'AND',
          },
          effects: { hidden: false },
          elseEffects: { hidden: true },
          enabled: true,
          id: 'rule_dynamic',
          targetField: 'input_1',
        },
      ];
      await nextTick();
      expect(pageManager.reactiveStateMap['default:input_1']?.hidden).toBe(
        true,
      );

      // 停用规则后残留状态必须清除
      pageManager.pageSchema.reactiveRules[0].enabled = false;
      await nextTick();
      expect(pageManager.reactiveStateMap['default:input_1']).toBeUndefined();
    });

    it('退出试运行 setInteractiveMode(false) 清空临时交互表单数据', async () => {
      const pageManager = createPageManager();
      pageManager.setDesignMode(true);
      pageManager.setInteractiveMode(true);
      pageManager.pageFormData.select_1 = '选项1';

      pageManager.setInteractiveMode(false);
      expect(pageManager.pageFormData.select_1).toBeUndefined();
    });

    it('具名表单、多表单与页面级字段共存时，SET_VALUE 与条件求值精准读写各自所属容器', async () => {
      const pageManager = createPageManager();
      const orderForm = pageManager.setFormData({ amount: 0 }, 'orderForm');
      const userForm = pageManager.setFormData({ vip: false }, 'userForm');

      pageManager.setPageSchema({
        reactiveRules: [
          {
            condition: {
              items: [{ field: 'vip', operator: '==', value: true }],
              logic: 'AND',
            },
            effects: { computedValue: 99 },
            id: 'rule_named_form_set',
            targetField: 'amount_input',
          },
          {
            condition: {
              items: [{ field: 'vip', operator: '==', value: true }],
              logic: 'AND',
            },
            effects: { computedValue: 'VIP用户' },
            id: 'rule_page_level_set',
            targetField: 'note_input',
          },
        ],
        schemas: [
          {
            children: [
              {
                children: [
                  {
                    field: 'amount',
                    id: 'amount_input',
                    input: true,
                    type: 'number',
                  },
                ],
                id: 'form_order',
                props: { name: 'orderForm' },
                type: 'form',
              },
              {
                children: [
                  {
                    field: 'vip',
                    id: 'vip_switch',
                    input: true,
                    type: 'switch',
                  },
                ],
                id: 'form_user',
                props: { name: 'userForm' },
                type: 'form',
              },
              {
                field: 'note',
                id: 'note_input',
                input: true,
                type: 'input',
              },
            ],
            id: 'root',
            type: 'page',
          },
        ],
      });

      userForm.vip = true;
      await nextTick();

      // 位于 orderForm 内的字段写入 orderForm，而不是 pageFormData
      expect(orderForm.amount).toBe(99);
      expect(pageManager.pageFormData.amount).toBeUndefined();
      // 位于表单外的页面级字段写入 pageFormData，而不是 orderForm/userForm
      expect(pageManager.pageFormData.note).toBe('VIP用户');
      expect((orderForm as Record<string, unknown>).note).toBeUndefined();
    });

    it('P1-01：多效应规则 { hidden: false, required: true } 自动反向推断为 { hidden: true, required: false }', async () => {
      const pageManager = createPageManager();
      const formData = pageManager.setFormData({ type: 'general' }, 'default');

      pageManager.setPageSchema({
        reactiveRules: [
          {
            condition: {
              items: [{ field: 'type', operator: '==', value: 'trip' }],
              logic: 'AND',
            },
            effects: { hidden: false, required: true },
            id: 'rule_trip_detail',
            targetField: 'tripCity',
          },
          {
            // 部分显式 elseEffects 时，未显式声明的 required 仍应被推断为 false
            condition: {
              items: [{ field: 'type', operator: '==', value: 'trip' }],
              logic: 'AND',
            },
            effects: { hidden: false, required: true },
            elseEffects: { hidden: true },
            id: 'rule_trip_hotel',
            targetField: 'hotelName',
          },
        ],
        schemas: [],
      });

      expect(pageManager.reactiveStateMap['default:tripCity']).toEqual({
        hidden: true,
        required: false,
      });
      expect(pageManager.reactiveStateMap['default:hotelName']).toEqual({
        hidden: true,
        required: false,
      });

      formData.type = 'trip';
      await nextTick();
      expect(pageManager.reactiveStateMap['default:tripCity']).toEqual({
        hidden: false,
        required: true,
      });
      expect(pageManager.reactiveStateMap['default:hotelName']).toEqual({
        hidden: false,
        required: true,
      });

      formData.type = 'general';
      await nextTick();
      expect(pageManager.reactiveStateMap['default:tripCity']).toEqual({
        hidden: true,
        required: false,
      });
      expect(pageManager.reactiveStateMap['default:hotelName']).toEqual({
        hidden: true,
        required: false,
      });
    });

    it('P3-01：具名表单严格隔离，query_form.type 与 reimburse_form.type 互不串扰且不写入裸键', async () => {
      const pageManager = createPageManager();
      const queryForm = pageManager.setFormData({ type: 'all' }, 'query_form');
      const reimburseForm = pageManager.setFormData(
        { type: 'general' },
        'reimburse_form',
      );

      pageManager.setPageSchema({
        reactiveRules: [
          {
            condition: {
              items: [{ field: 'type', operator: '==', value: 'trip' }],
              logic: 'AND',
            },
            effects: { hidden: false, required: true },
            id: 'rule_query_trip',
            scopeName: 'query_form',
            targetField: 'extraField',
          },
          {
            condition: {
              items: [{ field: 'type', operator: '==', value: 'trip' }],
              logic: 'AND',
            },
            effects: { hidden: false, required: true },
            id: 'rule_reimburse_trip',
            scopeName: 'reimburse_form',
            targetField: 'extraField',
          },
        ],
        schemas: [],
      });

      // 初始均不命中；不得写入裸 key 'extraField'
      expect(pageManager.reactiveStateMap.extraField).toBeUndefined();
      expect(pageManager.reactiveStateMap['query_form:extraField']).toEqual({
        hidden: true,
        required: false,
      });
      expect(pageManager.reactiveStateMap['reimburse_form:extraField']).toEqual(
        {
          hidden: true,
          required: false,
        },
      );

      // 仅修改 reimburse_form.type 为 'trip'：query_form 不得受到影响，且仍不写入裸 key
      reimburseForm.type = 'trip';
      await nextTick();
      expect(pageManager.reactiveStateMap.extraField).toBeUndefined();
      expect(pageManager.reactiveStateMap['reimburse_form:extraField']).toEqual(
        {
          hidden: false,
          required: true,
        },
      );
      expect(pageManager.reactiveStateMap['query_form:extraField']).toEqual({
        hidden: true,
        required: false,
      });

      // 反过来修改 query_form.type 为 'trip'，reimburse_form 改回 'general'
      queryForm.type = 'trip';
      reimburseForm.type = 'general';
      await nextTick();
      expect(pageManager.reactiveStateMap.extraField).toBeUndefined();
      expect(pageManager.reactiveStateMap['query_form:extraField']).toEqual({
        hidden: false,
        required: true,
      });
      expect(pageManager.reactiveStateMap['reimburse_form:extraField']).toEqual(
        {
          hidden: true,
          required: false,
        },
      );
    });

    it('P3-01 回归：未显式声明 scopeName 时，唯一命中具名表单内节点则归入该表单作用域且不泄漏裸键；跨多表单重名 field 不得串扰', async () => {
      const pageManager = createPageManager();
      const leaveForm = pageManager.setFormData(
        { customerType: 'personal' },
        'leaveForm',
      );
      pageManager.setFormData({ sharedField: '', type: 'all' }, 'query_form');
      pageManager.setFormData(
        { sharedField: '', type: 'general' },
        'reimburse_form',
      );

      pageManager.setPageSchema({
        reactiveRules: [
          {
            condition: {
              items: [
                { field: 'customerType', operator: '==', value: 'company' },
              ],
              logic: 'AND',
            },
            effects: { hidden: false, required: true },
            elseEffects: { hidden: true, required: false },
            id: 'rule_tax_id_unscoped',
            targetField: 'field_tax_id',
          },
          {
            condition: {
              items: [{ field: 'type', operator: '==', value: 'trip' }],
              logic: 'AND',
            },
            effects: { hidden: false, required: true },
            elseEffects: { hidden: true, required: false },
            id: 'rule_ambiguous_shared_field',
            targetField: 'sharedField',
          },
        ],
        schemas: [
          {
            children: [
              {
                children: [
                  {
                    field: 'customerType',
                    id: 'field_customer_type',
                    input: true,
                    type: 'select',
                  },
                  {
                    field: 'taxId',
                    id: 'field_tax_id',
                    input: true,
                    type: 'input',
                  },
                ],
                id: 'leave_form',
                props: { name: 'leaveForm' },
                type: 'form',
              },
              {
                children: [
                  {
                    field: 'sharedField',
                    id: 'query_shared_input',
                    input: true,
                    type: 'input',
                  },
                ],
                id: 'q_form',
                props: { name: 'query_form' },
                type: 'form',
              },
              {
                children: [
                  {
                    field: 'sharedField',
                    id: 'reimburse_shared_input',
                    input: true,
                    type: 'input',
                  },
                ],
                id: 'r_form',
                props: { name: 'reimburse_form' },
                type: 'form',
              },
            ],
            id: 'root',
            type: 'page',
          },
        ],
      });

      // (a) 唯一命中 leaveForm 内节点 id：写入 leaveForm:field_tax_id，且绝不写入裸键或 default:
      expect(pageManager.reactiveStateMap['leaveForm:field_tax_id']).toEqual({
        hidden: true,
        required: false,
      });
      expect(pageManager.reactiveStateMap.field_tax_id).toBeUndefined();
      expect(
        pageManager.reactiveStateMap['default:field_tax_id'],
      ).toBeUndefined();

      leaveForm.customerType = 'company';
      await nextTick();
      expect(pageManager.reactiveStateMap['leaveForm:field_tax_id']).toEqual({
        hidden: false,
        required: true,
      });
      expect(pageManager.reactiveStateMap.field_tax_id).toBeUndefined();

      // (b) 模糊匹配（query_form 与 reimburse_form 均存在 sharedField）：不得任意归入任一具名表单
      expect(
        pageManager.reactiveStateMap['query_form:sharedField'],
      ).toBeUndefined();
      expect(
        pageManager.reactiveStateMap['reimburse_form:sharedField'],
      ).toBeUndefined();
    });
  });
});
