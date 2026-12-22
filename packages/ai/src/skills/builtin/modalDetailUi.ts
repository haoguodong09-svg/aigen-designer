import type { SkillDefinition } from '@aigen-designer/types';

export const MODAL_DETAIL_UI_SKILL: SkillDefinition = {
  body: [
    '### 弹窗、描述列表与文案占位 UI 规范',
    '',
    '1. **弹窗 `modal` 显隐与可达性**：',
    '   - 优先通过按钮/方法调用 `this.find(modalId).open()` / `.close()`，或将 `props.open` / `modelValue` 绑定到布尔变量 `JSExpression`。',
    '   - 严禁创建没有任何触发入口的孤立弹窗。',
    '   - 弹窗内表单可在打开前调用 `form.setData(...)` / `form.resetData()`（未挂载时会自动排队并在挂载完成后按顺序回放）。',
    '',
    '2. **弹窗标题规范**：',
    '   - 业务弹窗**严禁**保留 `"模态框"` / `"对话框"` / `"弹窗"` 等默认占位标题。',
    '   - 新增/编辑共用弹窗请绑定动态标题（如 `label: { "type": "JSExpression", "value": "vars.formMode === \'edit\' ? \'编辑工单\' : \'新增工单\'" }`）。',
    '   - **不要**在已有 `modal` 标题的同时在正文顶部再放同名 `heading` 或 `descriptions.props.title`；在已有标题的弹窗内放置 `descriptions` 等区块时，请**省略 `props.title`（或设为 `props.title: ""`）**，避免出现重复或默认副标题。',
    '',
    '3. **描述列表 `descriptions` 规范**：',
    '   - 使用 `props.items: [{ label, value, span? }]`（`value` 支持 `{ type: "JSExpression", value: "vars.detailData.orderNo" }`）。',
    '   - 每行 `item.span ?? 1` 累加必须严格等于 `props.column`（单项 `span` 不可超过 `column`，末行需对齐），避免控制台列宽不匹配告警。',
    '',
    '4. **按钮、标签与文本字段归属**：',
    '   - **按钮 `button` 与标签 `tag` 文字写在顶层 `label` 字段**（如 `{ type: "button", label: "提交", props: { type: "primary" } }`、`{ type: "tag", label: { type: "JSExpression", value: "row.status" }, props: { color: { type: "JSExpression", value: "..." } } }`），不要写在 `props.text`。',
    '   - **`heading` / `p` 等文本组件展示内容写在 `props.text`**（同步替换为业务文案，勿保留默认占位 `"标题文本"` / `"这是一段文本内容"`）。',
    '   - **`alert` 提示条**：文案必须写入 `props.message` 或 `props.description`，不要留空或将提示正文误放进 `children`。',
    '',
    '5. **布局 `card` 头部标题与页面层级**：',
    '   - `card` 默认将 `props.title ?? label` 渲染为可见头部标题；用于包裹 KPI 卡片行、筛选条或表格等**无标题布局容器**的 `card`，**必须显式设置 `props.title: ""`**，避免将内部 `label` 误暴露为可见卡片标题。',
    '   - 页面级 H1 标题区（`page_header`）应置于 `kpi_row` 上方，保持清晰的视觉阅读顺序。',
  ].join('\n'),
  id: 'modal-detail-ui',
  keywords: [
    'alert',
    'button',
    'descriptions',
    'heading',
    'modal',
    'span',
    'tag',
    '弹窗',
    '描述列表',
    '详情',
  ],
  manifest: {
    allowedTools: ['batch_add_nodes', 'get_component_detail', 'update_node'],
    description:
      '弹窗显隐可达性与动态标题、descriptions 行 span 对齐、button/tag/heading/p/alert 文案属性规范。',
    name: '弹窗详情与 UI 文案规范',
    whenToUse:
      '搭建 modal 弹窗、descriptions 详情页、alert 提示条或检查标题/占位文案时加载',
  },
  source: 'builtin',
  summary:
    '- `modal` 必须有打开入口与业务/动态标题，勿与内部 `heading`/`descriptions.props.title` 标题重复\n- `descriptions` 每行 `span ?? 1` 之和须严格等于 `props.column`\n- `button`/`tag` 用顶层 `label`；`heading`/`p` 用 `props.text`；`alert` 用 `props.message`/`props.description`',
};
