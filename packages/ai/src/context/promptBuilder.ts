import type {
  AiAssistantOptions,
  AiMode,
  HarnessPlanStep,
  PageContextOverview,
  PageSchema,
} from '@aigen-designer/types';

import type { ComponentKnowledgeBase } from './componentKnowledge';

export interface BuildPromptInput {
  currentPlan?: HarnessPlanStep[];
  dataDictionary?: AiAssistantOptions['dataDictionary'];
  knowledgeBase: ComponentKnowledgeBase;
  mode: AiMode;
  overview: PageContextOverview;
  pageSchema?: PageSchema;
  verificationFeedback?: string[];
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
    currentPlan,
    dataDictionary,
    knowledgeBase,
    mode,
    overview,
    pageSchema,
    verificationFeedback,
  } = input;
  const manifest = knowledgeBase.formatManifestForPrompt(60);
  const dictBlock = formatDataDictionary(dataDictionary);

  const schemaContract = [
    '## aigen-designer Schema 硬性规范',
    '- 顶层键固定顺序: `canvas`, `css`, `vars`, `schemas`, `reactiveRules`, `methods`。',
    '- **严禁生成或写入已废弃的 `script` 字段**；页面 JS 方法必须放在 `methods` 对象中，结构严格为 `{ [methodName]: { type: "JSFunction", value: "function name(...) { ... }" } }`。',
    '- 根节点通常为 `{ id: "root", type: "page", label: "页面", children: [] }`，禁止删除 `root`。',
    '- **严禁生成 `form-item` 节点**：设计器会为表单输入组件（`input`/`select`/`number`/`date` 等）自动包裹 FormItem（`form-item` 本身不会渲染 `children`）。请将输入控件与按钮直接放入 `form.children`，在输入控件上设置 `input: true`, `field: "字段名"`, `label: "显示标签"`（不要把字段名塞进 `props.name`）。',
    '- **校验规则 `rules` 必须放在输入控件节点顶层 `node.rules`**（如 `{ id, type: "input", input: true, field: "name", label: "姓名", rules: [{ required: true, message: "请输入姓名", trigger: "blur" }], props: { ... } }`），**不要**放在 `props.rules`；`form` 设置 `labelWidth` 时需同时设置 `labelLayout: "fixed"`。',
    '- **按钮文字写在顶层 `label` 字段**（如 `{ type: "button", label: "提交", props: { type: "primary" } }`），不要写在 `props.text`。',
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
    '1. 多步构建任务先调用 `update_plan` 拆分步骤，执行期间保持状态更新。',
    '2. **先查再改**：添加或修改节点前先确认父节点 ID，必要时调用 `get_component_detail` 查清属性/插槽/约束，切忌臆造不存在的组件类型或属性。',
    '3. 若某个写/删操作被用户拒绝，立刻尊重用户决定并简洁收束，不要反复重试同一操作。',
    '4. 每次批量修改结束后简明汇总改动内容及可验证点。',
    schemaContract,
    workspaceBlock,
    planBlock.trim(),
    verifyBlock.trim(),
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
