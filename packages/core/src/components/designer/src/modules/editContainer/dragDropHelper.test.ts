import { createCanvasDrag } from '@aigen-designer/hooks';
import { describe, expect, it, vi } from 'vitest';

import {
  commitCanvasDrop,
  findDirectChildNodeEl,
  findDirectChildNodeElFromTarget,
  getContainerMeasureRect,
  isSchemaInline,
  isValidContainerSlot,
  resolveDropNestingValidation,
  validateParentChildNesting,
} from './dragDropHelper';

const mockConfigs: Record<string, any> = {
  button: {
    config: { slots: { icon: { label: '图标插槽' } } },
    defaultSchema: { label: '按钮', type: 'button' },
    editConstraints: { inline: true },
  },
  collapse: {
    defaultSchema: { label: '折叠面板', type: 'collapse', children: [] },
    editConstraints: {
      childImmovable: true,
      childWhitelist: ['collapse-item'],
    },
  },
  'collapse-item': {
    defaultSchema: { label: '面板项', type: 'collapse-item', children: [] },
    editConstraints: {
      immovable: true,
      preserveDropBox: true,
      parentWhitelist: ['collapse'],
    },
  },
  div: {
    defaultSchema: { label: '盒子容器', type: 'div', children: [] },
    editConstraints: { inline: false },
  },
  modal: {
    config: {
      slots: {
        footer: { label: '底部操作区' },
        title: { label: '标题插槽' },
      },
    },
    defaultSchema: { label: '模态框', type: 'modal', children: [] },
    editConstraints: { isModal: true },
  },
  rate: {
    defaultSchema: { label: '评分', type: 'rate' },
    editConstraints: { inline: true },
  },
};

vi.mock('@aigen-designer/manager', () => ({
  pluginManager: {
    component: {
      getComponentConfigByType: (type: string) =>
        mockConfigs[type] ?? { editConstraints: { inline: false } },
      getConfigByType: (type: string) =>
        mockConfigs[type] ?? { editConstraints: { inline: false } },
    },
  },
}));

describe('dragDropHelper 无壳直出碰撞与容器测量', () => {
  it('isSchemaInline：优先尊重 props.style.display，再回退到 editConstraints.inline', () => {
    expect(isSchemaInline({ id: '1', type: 'button' })).toBe(true);
    expect(
      isSchemaInline({
        id: '2',
        props: { style: { display: 'block' } },
        type: 'button',
      }),
    ).toBe(false);
    expect(
      isSchemaInline({
        id: '3',
        props: { style: { display: 'inline-block' } },
        type: 'div',
      }),
    ).toBe(true);
    expect(isSchemaInline({ id: '4', type: 'div' })).toBe(false);
  });

  it('findDirectChildNodeEl：在无 .aigen-node-item 包装壳下精准定位直接子节点', () => {
    const container = document.createElement('div');
    container.className = 'aigen-draggable-range';

    const childA = document.createElement('div');
    childA.dataset.aigenId = 'child_a';
    container.append(childA);

    const nestedRange = document.createElement('div');
    nestedRange.className = 'aigen-draggable-range';
    const nestedChild = document.createElement('span');
    nestedChild.dataset.aigenId = 'child_b';
    nestedRange.append(nestedChild);
    childA.append(nestedRange);

    expect(findDirectChildNodeEl(container, 'child_a')).toBe(childA);
  });

  it('findDirectChildNodeElFromTarget：从深层内部元素回溯到当前容器的直接子节点', () => {
    const container = document.createElement('div');
    container.className = 'aigen-draggable-range';

    const card = document.createElement('div');
    card.dataset.aigenId = 'card_1';
    const innerSpan = document.createElement('span');
    card.append(innerSpan);
    container.append(card);

    const childIds = new Set(['card_1']);
    expect(
      findDirectChildNodeElFromTarget(innerSpan, container, childIds),
    ).toBe(card);
    expect(
      findDirectChildNodeElFromTarget(innerSpan, container, new Set(['other'])),
    ).toBeNull();
  });

  it('getContainerMeasureRect：当 .aigen-draggable-range 为 display: contents 时回退到宿主容器 rect', () => {
    const host = document.createElement('div');
    host.dataset.aigenId = 'box_1';
    host.getBoundingClientRect = () =>
      ({
        bottom: 200,
        height: 150,
        left: 10,
        right: 310,
        top: 50,
        width: 300,
      }) as DOMRect;

    const range = document.createElement('div');
    range.className = 'aigen-draggable-range is-contents';
    range.style.display = 'contents';
    host.append(range);
    document.body.append(host);

    const rect = getContainerMeasureRect(range, 'box_1');
    expect(rect.width).toBe(300);
    expect(rect.height).toBe(150);

    host.remove();
  });

  it('isValidContainerSlot 识别声明插槽与动态表格列插槽并拒绝无插槽容器', () => {
    expect(isValidContainerSlot({ id: 'd1', type: 'div' }, 'title')).toBe(
      false,
    );
    expect(isValidContainerSlot({ id: 'm1', type: 'modal' }, 'title')).toBe(
      true,
    );
    expect(isValidContainerSlot({ id: 'b1', type: 'button' }, 'icon')).toBe(
      true,
    );
    expect(
      isValidContainerSlot(
        {
          id: 't1',
          props: {
            columns: [
              { customSlot: true, key: 'action', slotName: 'cell_action' },
            ],
          },
          type: 'table',
        },
        'cell_action',
      ),
    ).toBe(true);
    expect(isValidContainerSlot({ id: 'd1', type: 'div' }, undefined)).toBe(
      true,
    );
  });

  it('向插槽内的子容器 div 拖入组件时：不污染 div.slots.title，精准落入 div.children', () => {
    const canvasDrag = createCanvasDrag();
    const pageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              children: [],
              id: 'modal_1',
              slots: {
                title: [
                  {
                    id: 'div_1',
                    type: 'div',
                    children: [{ id: 'icon_1', type: 'icon' }],
                  },
                ],
              },
              type: 'modal',
            },
          ],
        },
      ],
    };

    const selectedNodes: any[] = [];
    const designer = {
      pageSchema,
      revoke: { push: vi.fn() },
      setSelectedNode: (n: any) => selectedNodes.push(n),
    };

    canvasDrag.startDrag({ label: '标题', type: 'heading' }, 'new');
    // 命中 div_1 中心进入 POSITION.IN，slotName 应为 undefined
    canvasDrag.updateDragOver(
      'div_1',
      { bottom: 120, height: 100, left: 0, right: 200, top: 20, width: 200 },
      { x: 100, y: 70 },
      {
        componentName: '盒子容器',
        isContainer: true,
        isInline: false,
        schemas: pageSchema.schemas,
        slotName: undefined,
      },
    );
    expect(canvasDrag.lineState.position).toBe('in');
    expect(canvasDrag.lineState.slotName).toBe('');

    commitCanvasDrop(canvasDrag, designer);

    const divNode = pageSchema.schemas[0].children[0].slots.title[0] as any;
    expect(divNode.slots).toBeUndefined();
    expect(divNode.children.map((n: any) => n.type)).toEqual([
      'icon',
      'heading',
    ]);
    expect(selectedNodes[0]?.type).toBe('heading');
  });

  it('非 IN 放置时 useCanvasDrag 自动清空 slotName；即便错误携带非法 slotName，commitCanvasDrop 也会清洗回 children', () => {
    const canvasDrag = createCanvasDrag();
    const pageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              children: [],
              id: 'div_1',
              type: 'div',
            },
          ],
        },
      ],
    };

    canvasDrag.startDrag({ label: '标题', type: 'heading' }, 'new');
    // 模拟处于底边缘（POSITION.BOTTOM）：即使误传 slotName，lineState.slotName 也必须被清空
    canvasDrag.updateDragOver(
      'div_1',
      { bottom: 120, height: 100, left: 0, right: 200, top: 20, width: 200 },
      { x: 100, y: 118 },
      {
        componentName: '盒子容器',
        isContainer: true,
        isInline: false,
        schemas: pageSchema.schemas,
        slotName: 'title',
      },
    );
    expect(canvasDrag.lineState.position).toBe('bottom');
    expect(canvasDrag.lineState.slotName).toBe('');
    canvasDrag.endDrag();

    // 模拟 POSITION.IN 意外收到非法的 slotName='title' 落入 div_1 时，清洗后安全进入 div_1.children
    canvasDrag.startDrag({ label: '标题', type: 'heading' }, 'new');
    canvasDrag.updateDragOver(
      'div_1',
      { bottom: 120, height: 100, left: 0, right: 200, top: 20, width: 200 },
      { x: 100, y: 70 },
      {
        componentName: '盒子容器',
        isContainer: true,
        isInline: false,
        schemas: pageSchema.schemas,
        slotName: 'title',
      },
    );
    commitCanvasDrop(canvasDrag, {
      pageSchema,
      revoke: { push: vi.fn() },
      setSelectedNode: vi.fn(),
    });

    const divNode = pageSchema.schemas[0].children[0] as any;
    expect(divNode.slots).toBeUndefined();
    expect(divNode.children.map((n: any) => n.type)).toEqual(['heading']);
  });

  it('validateParentChildNesting 与 resolveDropNestingValidation：严格执行折叠面板父子白名单约束', () => {
    const collapseNode = {
      id: 'c1',
      label: '折叠面板',
      type: 'collapse',
      children: [
        { children: [], id: 'ci_1', label: '面板1', type: 'collapse-item' },
      ],
    };
    const collapseItemNode = collapseNode.children[0];
    const rateNode = { id: 'r1', label: '评分', type: 'rate' };
    const pageNode = { id: 'root', type: 'page', children: [collapseNode] };
    const divNode = { id: 'd1', type: 'div', children: [] };

    // rate 不允许直接进入 collapse，允许进入 collapse-item
    const invalidInCollapse = validateParentChildNesting(
      collapseNode,
      rateNode,
    );
    expect(invalidInCollapse.allowed).toBe(false);
    expect(invalidInCollapse.reason).toContain('面板项');
    expect(validateParentChildNesting(collapseItemNode, rateNode).allowed).toBe(
      true,
    );

    // collapse-item 只允许放在 collapse 中，禁止放到 page/div
    const invalidChildParent = validateParentChildNesting(
      pageNode,
      collapseItemNode,
    );
    expect(invalidChildParent.allowed).toBe(false);
    expect(invalidChildParent.reason).toContain('折叠面板');
    expect(validateParentChildNesting(divNode, collapseItemNode).allowed).toBe(
      false,
    );
    expect(
      validateParentChildNesting(collapseNode, collapseItemNode).allowed,
    ).toBe(true);

    // 同级前后插入时解析其宿主父容器：向 ci_1 之后放 rate 应按父容器 collapse 校验拒绝
    const schemas = [pageNode];
    const siblingCheck = resolveDropNestingValidation(
      schemas,
      'ci_1',
      rateNode,
      'bottom',
    );
    expect(siblingCheck.allowed).toBe(false);
    // 而向 collapse 之后（父容器为 root/page）放 rate 允许
    expect(
      resolveDropNestingValidation(schemas, 'c1', rateNode, 'bottom').allowed,
    ).toBe(true);
  });

  it('向折叠面板拖放组件：禁止直接落入 collapse.children，允许正确落入 collapse-item.children', () => {
    const canvasDrag = createCanvasDrag();
    const pageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              children: [
                {
                  children: [],
                  id: 'ci_1',
                  label: '面板1',
                  type: 'collapse-item',
                },
                {
                  children: [],
                  id: 'ci_2',
                  label: '面板2',
                  type: 'collapse-item',
                },
              ],
              id: 'collapse_1',
              label: '折叠面板',
              type: 'collapse',
            },
          ],
        },
      ],
    };

    const revokePush = vi.fn();
    const selected: any[] = [];
    const designer = {
      pageSchema,
      revoke: { push: revokePush },
      setSelectedNode: (n: any) => selected.push(n),
    };

    // 1. 尝试非法放入 collapse_1 自身，拖拽态势标记 forbidden 且 commit 不写入 collapse.children
    canvasDrag.startDrag({ label: '评分', type: 'rate' }, 'new');
    canvasDrag.updateDragOver(
      'collapse_1',
      { bottom: 200, height: 180, left: 0, right: 300, top: 20, width: 300 },
      { x: 150, y: 110 },
      {
        componentName: '折叠面板',
        isContainer: true,
        onlyIn: true,
        schemas: pageSchema.schemas,
        validateNesting: (pos, slot) =>
          resolveDropNestingValidation(
            pageSchema.schemas,
            'collapse_1',
            canvasDrag.dragState.dragData,
            pos,
            slot,
          ),
      },
    );
    expect(canvasDrag.lineState.forbidden).toBe(true);
    expect(canvasDrag.lineState.forbiddenReason).toContain('面板项');
    commitCanvasDrop(canvasDrag, designer);

    const collapse = pageSchema.schemas[0].children[0] as any;
    expect(collapse.children.map((c: any) => c.type)).toEqual([
      'collapse-item',
      'collapse-item',
    ]);
    expect(revokePush).not.toHaveBeenCalled();

    // 2. 放入子面板 ci_1，顺利落入 ci_1.children
    canvasDrag.startDrag({ label: '评分', type: 'rate' }, 'new');
    canvasDrag.updateDragOver(
      'ci_1',
      { bottom: 120, height: 60, left: 10, right: 290, top: 60, width: 280 },
      { x: 150, y: 90 },
      {
        componentName: '面板1',
        isContainer: true,
        onlyIn: true,
        schemas: pageSchema.schemas,
        validateNesting: (pos, slot) =>
          resolveDropNestingValidation(
            pageSchema.schemas,
            'ci_1',
            canvasDrag.dragState.dragData,
            pos,
            slot,
          ),
      },
    );
    expect(canvasDrag.lineState.forbidden).toBe(false);
    commitCanvasDrop(canvasDrag, designer);

    expect(collapse.children[0].children.map((c: any) => c.type)).toEqual([
      'rate',
    ]);
    expect(selected[0]?.type).toBe('rate');
    expect(revokePush).toHaveBeenCalledTimes(1);
  });

  it('commitCanvasDrop 在 endDrag 重置 lineState 后仍正确提交插槽/坐标，不因 rect 引用复用丢失落点信息', () => {
    const canvasDrag = createCanvasDrag();
    const initialRectRef = canvasDrag.lineState.rect;
    const pageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [{ id: 'div_1', type: 'div', children: [] }],
        },
      ],
    };
    const selected: any[] = [];
    const revokePush = vi.fn();

    canvasDrag.startDrag({ label: '按钮', type: 'button' }, 'new');
    canvasDrag.updateDragOver(
      'div_1',
      { bottom: 120, height: 100, left: 0, right: 200, top: 20, width: 200 },
      { x: 100, y: 70 },
      {
        componentName: '盒子容器',
        isContainer: true,
        schemas: pageSchema.schemas,
      },
    );

    commitCanvasDrop(canvasDrag, {
      pageSchema,
      revoke: { push: revokePush },
      setSelectedNode: (n) => selected.push(n),
    });

    const divNode = pageSchema.schemas[0].children[0] as any;
    expect(divNode.children).toHaveLength(1);
    expect(divNode.children[0].type).toBe('button');
    expect(selected[0]?.type).toBe('button');
    expect(revokePush).toHaveBeenCalledWith('插入组件', true);
    expect(canvasDrag.lineState.rect).toBe(initialRectRef);
    expect(canvasDrag.lineState.id).toBe('');
  });
});
