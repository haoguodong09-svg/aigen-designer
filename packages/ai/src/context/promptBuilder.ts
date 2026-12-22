import type {
  AiAssistantOptions,
  AiContextAttachment,
  AiMode,
  HarnessPlanStep,
  PageContextOverview,
  PageSchema,
} from '@aigen-designer/types';

import type { ComponentKnowledgeBase } from './componentKnowledge';

export interface BuildPromptInput {
  contextAttachments?: AiContextAttachment[];
  currentPlan?: HarnessPlanStep[];
  dataDictionary?: AiAssistantOptions['dataDictionary'];
  knowledgeBase: ComponentKnowledgeBase;
  mode: AiMode;
  overview: PageContextOverview;
  pageSchema?: PageSchema;
  transientDirective?: string;
  verificationFeedback?: string[];
}

const MAX_ATTACHMENT_CHARS = 2000;
const MAX_TOTAL_ATTACHMENT_CHARS = 6000;

function formatContextAttachments(attachments?: AiContextAttachment[]): string {
  if (!attachments || attachments.length === 0) return '';
  let remaining = MAX_TOTAL_ATTACHMENT_CHARS;
  const blocks: string[] = [];
  for (const item of attachments) {
    if (remaining <= 0) break;
    const raw = (item.content ?? '').trim();
    const limit = Math.min(MAX_ATTACHMENT_CHARS, remaining);
    const body =
      raw.length > limit ? `${raw.slice(0, limit)}\n...(内容过长已截断)` : raw;
    remaining -= Math.min(raw.length, limit);
    const header = `### @${item.label} [${item.kind}:${item.id}]${item.subtitle ? ` (${item.subtitle})` : ''}`;
    blocks.push(body ? `${header}\n${body}` : header);
  }
  return blocks.length > 0
    ? `## 用户显式引用的上下文 (@)\n${blocks.join('\n\n')}`
    : '';
}

function formatDataDictionary(
  dict?: AiAssistantOptions['dataDictionary'],
): string {
  if (!dict || Object.keys(dict).length === 0) return '';
  const sections = Object.entries(dict).map(([key, table]) => {
    const enums = table.enum?.length
      ? table.enum
          .map((e) => `${e.label}=${JSON.stringify(e.value)}`)
          .join(', ')
      : '';
    return `- ${table.name} (${key})${table.description ? `: ${table.description}` : ''}${enums ? ` [枚举: ${enums}]` : ''}`;
  });
  return `\n## 业务数据字典\n${sections.join('\n')}\n`;
}

/**
 * 分层 System Prompt 组装器（所有模式强绑定注入，彻底解决 TinyEngine chat-prompt 断链问题）
 */
export function buildSystemPrompt(input: BuildPromptInput): string {
  const {
    contextAttachments,
    currentPlan,
    dataDictionary,
    knowledgeBase,
    mode,
    overview,
    pageSchema,
    transientDirective,
    verificationFeedback,
  } = input;
  const manifest = knowledgeBase.formatManifestForPrompt(60);
  const dictBlock = formatDataDictionary(dataDictionary);
  const attachmentsBlock = formatContextAttachments(contextAttachments);
  const directiveBlock = transientDirective
    ? `## 当前轮次调度提醒\n${transientDirective}`
    : '';

  const schemaContract = [
    '## aigen-designer Schema 硬性规范',
    '- 顶层键固定顺序: `canvas`, `css`, `vars`, `schemas`, `reactiveRules`, `methods`。',
    '- **严禁生成或写入已废弃的 `script` 字段**；页面 JS 方法必须放在 `methods` 对象中，结构严格为 `{ [methodName]: { type: "JSFunction", value: "function name(...) { ... }" } }`。',
    '- 根节点通常为 `{ id: "root", type: "page", label: "页面", children: [] }`，禁止删除 `root`。',
    '- **严禁生成 `form-item` 节点**：设计器会为表单输入组件（`input`/`select`/`number`/`date` 等）自动包裹 FormItem（`form-item` 本身不会渲染 `children`）。请将输入控件与按钮直接放入 `form.children`，在输入控件上设置 `input: true`, `field: "字段名"`, `label: "显示标签"`（不要把字段名塞进 `props.name`）。',
    '- **校验规则 `rules` 必须放在输入控件节点顶层 `node.rules`**（如 `{ id, type: "input", input: true, field: "name", label: "姓名", rules: [{ required: true, message: "请输入姓名", trigger: "blur" }], props: { ... } }`），**不要**放在 `props.rules`；`form` 设置 `labelWidth` 时需同时设置 `labelLayout: "fixed"`。',
    '- **按钮与标签文字写在顶层 `label` 字段**（如 `{ type: "button", label: "提交", props: { type: "primary" } }`、`{ type: "tag", label: { type: "JSExpression", value: "row.status" }, props: { color: { type: "JSExpression", value: "..." } } }`），不要写在 `props.text`；而 **`heading` / `p` 等文本组件展示内容写在 `props.text`**（同时同步业务标题，勿保留默认占位 `"标题文本"` / `"这是一段文本内容"`）。',
    '- **描述列表 `descriptions` 规范**：使用 `props.items: [{ label, value, span? }]`（`value` 支持 `{ type: "JSExpression", value: "vars.detailData.orderNo" }`）；每行 `item.span ?? 1` 累加必须严格等于 `props.column`，避免控制台列宽不匹配告警。',
    '- **表格 `table` 与独立分页 `pagination` 闭环规范**：① `props.dataSource` 绑定页面变量或计算数组（`vars.xxx`，严禁 `state.xxx`）；② **列表派生数据权威模型**：统一使用普通初值（`allData: [...]`, `filteredData: []`, `tableData: []`, `total: 0`, `page: 1`, `pageSize: 10`）+ 单一 `refreshTable()` 方法（对 `allData` 执行筛选、更新 `filteredData` 和 `total`、按 `page/pageSize` 切片写入 `tableData`）；`initPage`、`onSearch`、`onReset`、`onPageChange`、CRUD 新增/编辑/删除后**必须调用 `this.refreshTable()`**；③ 若开启分页且设置了 `paginationConfig.total`（或做客户端分页切片），必须同步绑定 `on.change` 方法更新 `vars.page` / `vars.pageSize` 并调用 `this.refreshTable()`，切忌只改页码不切片；**参数签名严格区分**：`table` 的 `on.change` 传入 `(pagination, filters, sorter)`（读取 `pagination.current`），而**独立 `pagination` 组件**的 `on.change` 传入 **`(page: number, pageSize: number)`** 两个数字，禁止直接按对象读取 `.current`；④ 状态列插槽内 `tag` 的 `label` 与 `props.color` 均使用 `JSExpression` 读取行作用域 `row.status`；⑤ **行操作列插槽按钮传递当前行时，必须使用 `{ "type": "JSExpression", "value": "row" }`**（例如 `{ "args": [{ "type": "JSExpression", "value": "row" }], "methodName": "openDetailModal", "type": "custom" }`），**严禁**写裸字符串 `"args": ["row"]`；⑥ **查询区必须与过滤/重置方法闭环**：若使用查询 `<form>`（如 `id: "query_form"`），`onSearch()` 必须调用 `this.find("query_form").getData()` 读取表单字段后再过滤，`onReset()` 必须调用 `this.find("query_form").resetData()` 并清空过滤变量；若不使用 `<form>`，则每个查询控件须显式绑定 `props.value`（`JSExpression`）与 `on.change` 写回 `vars`；⑦ 批量删除按钮应绑定 `disabled` 到选中行数（`!vars.selectedRowKeys.length`）；⑧ 金额列建议格式化显示（千分位 / 货币符号），宽表建议收敛低频列并将操作列设为 `fixed: "right"`（`width: 160`~`180`）。',
    '- **页面变量 `vars` 硬性契约**：**严禁生成非标准 `spell` 字段**（运行时不执行 `spell`）；普通 `JSExpression` 变量**只在初始化时求值一次，不是持续 computed**，若使用 `JSExpression` 初值必须通过 `vars.xxx` 访问其他变量（严禁裸写 `allData` / `filteredData`）；如需持续响应式自动派生，请使用 `{ defaultValue, accessor: { getter: { type: "JSFunction", value: "function getter() { return ...; }" } } }`（函数内通过 `vars.xxx` 读取依赖）。',
    '- **弹窗 `modal` 显隐与标题规范**：优先通过按钮/方法调用 `this.find(modalId).open()` / `.close()`，或将 `props.open` / `modelValue` 绑定到布尔变量 `JSExpression`；严禁创建没有任何触发入口的孤立弹窗。**业务弹窗严禁保留 `"模态框"` / `"对话框"` 等默认占位标题**；新增/编辑共用弹窗请绑定动态标题（如 `label: { "type": "JSExpression", "value": "vars.formMode === \'edit\' ? \'编辑工单\' : \'新增工单\'" }`）。**不要在已有 `modal` 标题的同时在正文顶部再放同名 `heading` 或 `descriptions.props.title`**，避免弹窗标题重复。弹窗内表单可在打开前调用 `form.setData(...)` / `form.resetData()`（未挂载时会自动排队并在挂载完成后按顺序回放）。',
    '- **数字框 `number` 校验与钳制冲突规范**：若业务要求输入越界值（如工作年限输入 100）后**显示范围校验错误文案**，请仅在 `node.rules` 中配置范围校验，**不要**同时设置会在失焦时静默钳制数值的硬性 `props.min` / `props.max`。',
    '- **事件绑定必须使用顶层 `node.on`（严禁使用 `node.events`）**：每个事件名的值必须是动作数组 `ActionsModel[]`。调用 `methods` 中自定义函数必须写成 `{ "type": "custom", "methodName": "方法名" }`（可选 `args`），**严禁**写 `{ "type": "action", "value": "..." }`；其他合法 `type` 仅限 `"component" | "custom" | "public" | "api" | "event" | "navigate"`。',
    '- **页面方法 `methods` 运行时 `this` 上下文**：提供 `this.<methodName>()`（**支持兄弟方法互调**，如 `this.refreshTable()`）、`this.find(id)`（**必须传节点真实 `id`，而非 `props.name`！**；**严禁**在 `this.findInstance(...)` 上调用 `.getData()/.validate()/.resetData()`，因为 `findInstance` 返回原始 Vue 实例而非 `exposed` 代理，请一律用 `this.find(id)`）、`this.find(value, queryField)`（如 `this.find("leaveForm", "props.name")`，即使目标在关闭态弹窗内未挂载也会返回安全代理并排队回放）、`this.findAll`、`this.findInstance`、`this.findInstanceAll`、`this.getVar(key)`、`this.setVar(key, value)`、`this.vars`（页面响应式变量代理，支持 `this.vars.xxx = ...` 直接触发响应式更新与 setter）、`this.pluginManager`、`this.publicMethods`、`this.state`（跨页面全局非响应式对象 `pluginManager.global`；**全局轻提示请统一使用 `this.state.$message?.success/info/warning/error("...")`**，推荐在 CRUD 新增/编辑/删除成功分支给出明确提示）；**严禁将 `pageSchema.vars` 中的页面变量写入 `this.state`**；`upsert_var` 初值请传真实 JSON 类型（`0`、`null`、`false`，不要传 `"0"` / `"null"` 字符串）；**严禁臆造 `this.$form`、`this.$message`、`this.$notification`、`this.$refs`**。表单代理实例暴露 `getData()`（返回实时响应式引用，保存提交快照到变量时建议写 `{ ...form.getData() }`）、`setData(data)`、`validate()`、`resetData()`。',
    '- **动态属性绑定协议（严禁 Vue `{{ }}` 模板语法）**：设计器**不解析** `"{{ ... }}"` 字符串；若需将 `props.text` 等属性动态绑定到页面变量或表单字段，**必须**写成对象 `{ "type": "JSExpression", "value": "vars.leaveDuration > 0 ? \'请假时长：\' + vars.leaveDuration + \' 小时\' : \'请选择起止时间\'" }`（表达式作用域提供 `vars`、`formData`、`funcs`，**不要**写 `state.xxx`）。注意 `text` 为行内元素，在表单内与按钮同级放置时请用独立 `div` 容器包裹或设为只读表单字段，避免水平重叠。',
    '- **响应式联动规则 `reactiveRules` 格式**：`condition` 必须为 `{ logic: "AND" | "OR", items: [{ field, operator, value? }] }`（`field` 支持表单字段或 `vars.xxx` 页面变量，不要扁平对象）；`effects` / `elseEffects` 必须为普通对象 `{ hidden?, disabled?, readonly?, required?, computedValue?, options? }`（**严禁传数组或 `visible`**）；目标用 `field` 或节点 `id`。极简示例：`{ "id": "r_alert", "targetField": "success_alert", "condition": { "logic": "AND", "items": [{ "field": "vars.submitSuccess", "operator": "==", "value": true }] }, "effects": { "hidden": false }, "elseEffects": { "hidden": true } }`。',
    '- **嵌套节点示例**：`batch_add_nodes` 的 `children` 中直接放组件对象，**严禁**再包 `{ node: ... }`；示例：`{ "type": "form", "id": "f1", "children": [{ "type": "input", "field": "name", "label": "姓名", "input": true }] }`。',
    '- **日期时间选择器**：统一使用 `type: "date"` + `props.showTime: true` + `props.format` / `props.valueFormat`（如 `"YYYY-MM-DD HH:mm:ss"`），不要臆造 `props.type: "datetime"`。',
    '- 在 `schema-patch` 模式下，优先直接往 `/schemas/0/children/-` 插入包含完整 `children` 的容器节点（如整个 `form` 对象），避免拆成过多依赖下标的零碎操作。',
    '- 遵守组件 `parents` / `children` 白名单与 `slots` 约束。',
  ].join('\n');

  const workspaceBlock = [
    '## 当前画布状态快照',
    `- 画布模式: ${overview.canvasMode}`,
    `- 节点总数: ${overview.nodeCount}`,
    `- 选中节点: ${overview.selectedNode ? `${overview.selectedNode.type}#${overview.selectedNode.id} (${overview.selectedNode.label ?? ''})` : '无'}`,
    `- 状态变量 (${overview.varNames.length}): ${overview.varNames.slice(0, 20).join(', ') || '无'}`,
    `- 页面方法 (${overview.methodNames.length}): ${overview.methodNames.slice(0, 20).join(', ') || '无'}`,
    `- 联动规则数: ${overview.reactiveRuleCount}，CSS 长度: ${overview.cssLength}`,
  ].join('\n');

  const planBlock =
    currentPlan && currentPlan.length > 0
      ? `\n## 当前任务计划\n${currentPlan
          .map(
            (s) => `- [${s.status}] ${s.title}${s.note ? ` (${s.note})` : ''}`,
          )
          .join('\n')}\n`
      : '';

  const verifyBlock =
    verificationFeedback && verificationFeedback.length > 0
      ? `\n## 上一步写后自检发现的待修复问题\n${verificationFeedback
          .map((w) => `- ${w}`)
          .join('\n')}\n请优先修正上述问题。\n`
      : '';

  if (mode === 'schema-patch') {
    const schemaJson = pageSchema ? JSON.stringify(pageSchema) : '{}';
    return [
      '你是 aigen-designer 的结构化页面生成器。你只输出合法的 RFC 6902 JSON Patch 数组，不要输出解释性废话。',
      '每个操作对象仅允许 `op` 为 `"add" | "remove" | "replace"`，包含 JSON Pointer `path`，`add`/`replace` 包含 `value`。',
      schemaContract,
      workspaceBlock,
      attachmentsBlock,
      '## 可用组件摘要',
      manifest,
      dictBlock,
      '## 当前页面 PageSchema（Patch 基准）',
      schemaJson,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  if (mode === 'ask') {
    return [
      '你是 aigen-designer 低代码设计器只读问答助手。当前处于只读模式（ask），你只能读取并分析页面与组件信息，不得声称已修改画布。',
      '如需实际修改，请建议用户切换至 Agent 模式。',
      schemaContract,
      workspaceBlock,
      attachmentsBlock,
      '## 可用组件摘要',
      manifest,
      dictBlock,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  // agent / node-copilot 默认使用标准工具规划执行协议
  return [
    '你是 aigen-designer 的低代码页面构建 Agent，遵循 Plan → Execute → Observe → Verify → Repair 循环。',
    '## 工作准则',
    '1. 多步构建任务先调用 `update_plan` 拆分步骤；每完成一步或结束前务必将对应步骤更新为 `completed`。',
    '2. **读操作并行**：需要查询多个组件详情时，在**同一轮**并行发出全部 `get_component_detail` 调用。',
    '3. **优先批量构建**：往同一容器添加 2 个及以上节点时优先调用 `batch_add_nodes` 一次插入（**严禁在同一项中同时传 `node` 与 `children`/`props`**）；创建/更新 2 个及以上变量、方法或联动规则时，**必须优先调用 `batch_upsert_vars` / `batch_upsert_methods` / `batch_upsert_reactive_rules`** 一次性写入，避免逐条往返消耗轮数预算；**向表单/容器内追加节点必须同时显式传入 `targetId`（如 `targetId: "leave_form"`）和 `position: "in"`**（`bottom` 表示同级下方兄弟节点，会跑到容器外！）。',
    '4. **先查再改 / 非空画布整页替换**：添加或修改节点前先确认父节点 ID 与组件属性/插槽/约束；**替换非空画布时优先调用 `reset_canvas_content`（单次确认、级联清空旧节点/变量/方法/规则）或先调用 `get_reactive_rules` + `get_vars` + `get_methods` 获取精确 ID 后再使用 `batch_delete_nodes` / 删除工具，严禁靠猜测 ID 删除联动规则**。',
    '5. **需要用户决策时必须调用 `ask_user`**：遇到互斥方案（如「直接删除替换」vs「隐藏保留」）、关键取舍或缺失业务默认值时，**禁止只用纯文本输出 `1. ... 2. ...` 并停下等待用户重打字**，必须调用 `ask_user` 弹出可点击选项与手动自定义输入的决策面板（最优方案标 `recommended: true`，默认保留 `allowCustom: true`）；收到结果后在同一回合直接按用户选择或手动输入继续执行。',
    '6. 若某个写/删操作被用户拒绝，立刻尊重用户决定；若拒绝结果中包含 `note`（用户填写的替代指令），直接按 `note` 改道执行，不要反复重试被拒操作。',
    '7. 每次批量修改结束后简明汇总改动内容及可验证点；统计变量数与方法数时必须严格引用工具返回的 `totalVars` / `totalMethods` 精确值，勿自行估算。',
    schemaContract,
    workspaceBlock,
    attachmentsBlock,
    planBlock.trim(),
    verifyBlock.trim(),
    directiveBlock,
    '## 可用组件摘要（详情请按需调用 get_component_detail）',
    manifest,
    dictBlock,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * 构造 JSON Patch 自动修复提示词
 */
export function buildJsonFixPrompt(
  rawOutput: string,
  errorMessage: string,
): string {
  return [
    '你上一次输出的 RFC 6902 JSON Patch 无法解析或应用失败。',
    `错误信息: ${errorMessage}`,
    '请仅修复并返回一个合法的 JSON Patch 数组（只允许 op: add | remove | replace，不要包含 markdown 说明）。',
    '原始输出:',
    rawOutput.slice(0, 6000),
  ].join('\n\n');
}
