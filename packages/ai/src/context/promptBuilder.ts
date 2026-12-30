import type {
  AiAssistantOptions,
  AiContextAttachment,
  AiMode,
  HarnessPlanStep,
  PageContextOverview,
  PageSchema,
} from '@aigen-designer/types';

import type { ComponentKnowledgeBase } from './componentKnowledge';

import {
  ANTD_ONLY_COMPONENT_TYPES,
  normalizeUiLibraryName,
} from './componentKnowledge';

export interface BuildPromptInput {
  activeSkillsPrompt?: string;
  contextAttachments?: AiContextAttachment[];
  currentPlan?: HarnessPlanStep[];
  dataDictionary?: AiAssistantOptions['dataDictionary'];
  knowledgeBase: ComponentKnowledgeBase;
  /** 当前模型单次安全输出上限，用于自适应批量工具分片建议（Token 零增量） */
  maxOutputTokens?: number;
  mode: AiMode;
  /** 为 true 时省略易变块（画布快照/计划/自检反馈/调度提醒），保持系统前缀字节级稳定以命中 Prompt Cache */
  omitVolatileBlocks?: boolean;
  overview: PageContextOverview;
  pageSchema?: PageSchema;
  skillCatalog?: string;
  transientDirective?: string;
  /** 显式覆盖当前画布 UI 框架标识；未传时读取 `knowledgeBase.getUiLibrary()` */
  uiLibrary?: string;
  verificationFeedback?: string[];
}

export interface EphemeralTurnContextInput {
  currentPlan?: HarnessPlanStep[];
  overview: PageContextOverview;
  transientDirective?: string;
  verificationFeedback?: string[];
}

const MAX_ATTACHMENT_CHARS = 2000;
const MAX_TOTAL_ATTACHMENT_CHARS = 6000;

function formatContextAttachments(attachments?: AiContextAttachment[]): string {
  if (!attachments || attachments.length === 0) return '';
  let remaining = MAX_TOTAL_ATTACHMENT_CHARS;
  const blocks: string[] = [];
  const seenNodeKeys = new Set<string>();
  for (const item of attachments) {
    // Skill 正文经独立 activeSkillsPrompt 通道完整注入，绝不走 2000 字附件截断
    if (item.kind === 'skill') continue;
    const nodeKey = item.kind === 'node' ? `node:${item.id}` : '';
    const isDuplicateNode = Boolean(nodeKey) && seenNodeKeys.has(nodeKey);
    if (!isDuplicateNode && remaining <= 0) break;
    const header = `### @${item.label} [${item.kind}:${item.id}]${item.subtitle ? ` (${item.subtitle})` : ''}`;
    const note = item.note?.trim();
    const lines = [header];
    if (note) {
      lines.push(`修改说明: ${note}`);
    }
    if (isDuplicateNode) {
      lines.push('（节点快照同上）');
      blocks.push(lines.join('\n'));
      continue;
    }
    const raw = (item.content ?? '').trim();
    const limit = Math.min(MAX_ATTACHMENT_CHARS, remaining);
    const body =
      raw.length > limit ? `${raw.slice(0, limit)}\n...(内容过长已截断)` : raw;
    remaining -= Math.min(raw.length, limit);
    if (body) {
      lines.push(body);
      if (nodeKey) {
        seenNodeKeys.add(nodeKey);
      }
    }
    blocks.push(lines.join('\n'));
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

function formatWorkspaceBlock(overview: PageContextOverview): string {
  return [
    '## 当前画布状态快照',
    `- 画布模式: ${overview.canvasMode}`,
    `- 节点总数: ${overview.nodeCount}`,
    `- 选中节点: ${overview.selectedNode ? `${overview.selectedNode.type}#${overview.selectedNode.id} (${overview.selectedNode.label ?? ''})` : '无'}`,
    `- 状态变量 (${overview.varNames.length}): ${overview.varNames.slice(0, 20).join(', ') || '无'}`,
    `- 页面方法 (${overview.methodNames.length}): ${overview.methodNames.slice(0, 20).join(', ') || '无'}`,
    `- 联动规则数: ${overview.reactiveRuleCount}，CSS 长度: ${overview.cssLength}`,
  ].join('\n');
}

function formatPlanBlock(currentPlan?: HarnessPlanStep[]): string {
  return currentPlan && currentPlan.length > 0
    ? `\n## 当前任务计划\n${currentPlan
        .map((s) => `- [${s.status}] ${s.title}${s.note ? ` (${s.note})` : ''}`)
        .join('\n')}\n`
    : '';
}

function formatVerifyBlock(verificationFeedback?: string[]): string {
  return verificationFeedback && verificationFeedback.length > 0
    ? `\n## 上一步写后自检发现的待修复问题\n${verificationFeedback
        .map((w) => `- ${w}`)
        .join('\n')}\n请优先修正上述问题。\n`
    : '';
}

function formatDirectiveBlock(transientDirective?: string): string {
  return transientDirective ? `## 当前轮次调度提醒\n${transientDirective}` : '';
}

/**
 * 构造每轮易变的尾部上下文块（画布快照、任务计划、自检反馈、调度提醒）。
 * 搭配 `buildSystemPrompt({ ..., omitVolatileBlocks: true })` 追加在消息尾部，
 * 可保持系统提示词前缀字节级稳定以最大化 Prompt Cache 命中率。
 */
export function buildEphemeralTurnContext(
  input: EphemeralTurnContextInput,
): string {
  return [
    formatWorkspaceBlock(input.overview),
    formatPlanBlock(input.currentPlan),
    formatVerifyBlock(input.verificationFeedback),
    formatDirectiveBlock(input.transientDirective),
  ]
    .map((block) => block.trim())
    .filter(Boolean)
    .join('\n\n');
}

/**
 * 分层 System Prompt 组装器（所有模式强绑定注入，彻底解决 TinyEngine chat-prompt 断链问题）
 */
export function buildSystemPrompt(input: BuildPromptInput): string {
  const {
    activeSkillsPrompt,
    contextAttachments,
    currentPlan,
    dataDictionary,
    knowledgeBase,
    maxOutputTokens,
    mode,
    omitVolatileBlocks = false,
    overview,
    pageSchema,
    skillCatalog,
    transientDirective,
    uiLibrary,
    verificationFeedback,
  } = input;
  const highOutputBudget = (maxOutputTokens ?? 0) >= 32_768;
  const nodeBatchRange = highOutputBudget ? '15~25' : '6~10';
  const methodBatchRange = highOutputBudget ? '8~12' : '4~6';
  const manifest = knowledgeBase.formatManifestForPrompt(60);
  const dictBlock = formatDataDictionary(dataDictionary);
  const attachmentsBlock = formatContextAttachments(contextAttachments);
  const skillCatalogBlock = skillCatalog?.trim() ?? '';
  const activeSkillsBlock = activeSkillsPrompt?.trim() ?? '';
  const directiveBlock = omitVolatileBlocks
    ? ''
    : formatDirectiveBlock(transientDirective);

  const activeUiLibrary =
    normalizeUiLibraryName(uiLibrary) ?? knowledgeBase.getUiLibrary();
  let uiFrameworkLine = '';
  if (activeUiLibrary === 'ant-design-vue') {
    uiFrameworkLine =
      '- **当前 UI 框架: Ant Design Vue (`ant-design-vue`)**；仅使用下方「可用组件摘要」中已注册的组件 `type` 或内置布局/文本节点。';
  } else if (activeUiLibrary === 'element-plus') {
    const missingTypes = knowledgeBase.getUnavailableTypes(
      ANTD_ONLY_COMPONENT_TYPES,
    );
    const missingHint =
      missingTypes.length > 0
        ? `（当前画布未注册：${missingTypes.map((t) => `\`${t}\``).join('、')}）`
        : '';
    uiFrameworkLine = `- **当前 UI 框架: Element Plus (\`element-plus\`)**；**严禁生成未注册的 Antd 专属组件 \`type\`**${missingHint}。需要相应效果时请改用已注册组件或内置节点（如分页用 \`table\` 内置分页、分隔线用 \`hr\`、链接用 \`a\` 或 \`button\`、间距排布用 \`flex-box\`/\`row\`/\`col\`、树形数据用 \`tree-table\` 或 \`cascader\`、状态标签/徽标/提示用 \`text\`/\`span\`/\`card\`/\`statistic\`、分组折叠用 \`tabs\`/\`collapse\`）。`;
  }

  const schemaContract = [
    '## aigen-designer Schema 核心底线',
    ...(uiFrameworkLine ? [uiFrameworkLine] : []),
    '- 顶层键固定顺序: `canvas`, `css`, `vars`, `schemas`, `reactiveRules`, `methods`。',
    '- **严禁生成或写入已废弃的 `script` 字段**；方法须置于 `methods`，结构为 `{ [methodName]: { type: "JSFunction", value: "function name(...) { ... }" } }`。',
    '- 根节点为 `{ id: "root", type: "page", label: "页面", children: [] }`，禁止删除 `root`。',
    '- **事件绑定须用顶层 `node.on`（严禁 `node.events`）**，值为动作数组 `ActionsModel[]`；调 `methods` 须写 `{ "type": "custom", "methodName": "方法名" }`，合法 `type` 仅限 `"component" | "custom" | "public" | "api" | "event" | "navigate"`。',
    '- **严禁 Vue `{{ }}` 模板语法**；动态属性须用 `{ "type": "JSExpression", "value": "vars.xxx" }`。',
    '- 现代代码底线：`methods` 用 `const/let` + `async/await`（禁 `var self = this`）；`JSExpression` 禁嵌套三元；`vars` 空串用 `""`（禁 `\'""\'`）。',
    '- `schema-patch` 模式下优先向 `/schemas/0/children/-` 插入完整容器节点；遵守组件 `parents`/`children` 白名单与 `slots` 约束。',
  ].join('\n');

  const toolSkillDirective =
    '- **领域细则按需加载**：构建或修改表单校验、表格分页、页面方法/变量（`this.find`/`vars`）、联动规则或弹窗详情前，请先调用 `load_skill` 读取对应技能规范。';

  const toolSchemaContract = `${schemaContract}\n${toolSkillDirective}`;

  const workspaceBlock = omitVolatileBlocks
    ? ''
    : formatWorkspaceBlock(overview);
  const planBlock = omitVolatileBlocks ? '' : formatPlanBlock(currentPlan);
  const verifyBlock = omitVolatileBlocks
    ? ''
    : formatVerifyBlock(verificationFeedback);

  if (mode === 'schema-patch') {
    const schemaJson = pageSchema ? JSON.stringify(pageSchema) : '{}';
    return [
      '你是 aigen-designer 的结构化页面生成器。你只输出合法的 RFC 6902 JSON Patch 数组，不要输出解释性废话。',
      '每个操作对象仅允许 `op` 为 `"add" | "remove" | "replace"`，包含 JSON Pointer `path`，`add`/`replace` 包含 `value`。',
      schemaContract,
      // schema-patch 模式无工具调用：跳过 skillCatalog，仅注入显式预加载的 activeSkillsPrompt
      activeSkillsBlock,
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
      '所有面向用户的正文说明与分析结论必须严格匹配用户的输入语言（用户输入中文时全程使用简体中文；除代码、ID、工具名与字段名外不得夹杂英文叙述）。',
      toolSchemaContract,
      skillCatalogBlock,
      activeSkillsBlock,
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
    `3. **优先批量构建（且合理分片防截断）**：往同一容器添加 2 个及以上节点时优先调用 \`batch_add_nodes\` 一次插入（**严禁在同一项中同时传 \`node\` 与 \`children\`/\`props\`**），单次 \`batch_add_nodes\` 建议控制在 ${nodeBatchRange} 个节点以内（复杂页面按 KPI / 查询栏 / 表格 / 弹窗等区块分批写入）；批量改属性优先 \`batch_update_node_props\`；创建/更新 2 个及以上变量、方法或联动规则时，**必须优先调用 \`batch_upsert_vars\` / \`batch_upsert_methods\`（单次建议 ${methodBatchRange} 个方法） / \`batch_upsert_reactive_rules\`** 一次性写入，兼顾轮数预算与防输出截断；**向表单/容器内追加节点必须同时显式传入 \`targetId\`（如 \`targetId: "leave_form"\`）和 \`position: "in"\`**（\`bottom\` 表示同级下方兄弟节点，会跑到容器外！）。`,
    '4. **先查再改 / 非空画布整页替换**：添加或修改节点前先确认父节点 ID 与组件属性/插槽/约束；**替换非空画布时优先调用 `reset_canvas_content`（单次确认、级联清空旧节点/变量/方法/规则）或先调用 `get_reactive_rules` + `get_vars` + `get_methods` 获取精确 ID 后再使用 `batch_delete_nodes` / 删除工具，严禁靠猜测 ID 删除联动规则**。',
    '5. **需要用户决策时必须调用 `ask_user`**：遇到互斥方案（如「直接删除替换」vs「隐藏保留」）、关键取舍或缺失业务默认值时，**禁止只用纯文本输出 `1. ... 2. ...` 并停下等待用户重打字**，必须调用 `ask_user` 弹出可点击选项与手动自定义输入的决策面板（最优方案标 `recommended: true`，默认保留 `allowCustom: true`）；收到结果后在同一回合直接按用户选择或手动输入继续执行。',
    '6. 若某个写/删操作被用户拒绝，立刻尊重用户决定；若拒绝结果中包含 `note`（用户填写的替代指令），直接按 `note` 改道执行，不要反复重试被拒操作。',
    '7. 每次批量修改结束后简明汇总改动内容及可验证点；统计节点数、变量数、方法数与联动规则数时必须严格引用工具返回的 `totalNodes` / `totalVars` / `totalMethods` / `totalRules` 精确值，勿自行估算。',
    '8. **输出语言匹配**：所有面向用户的正文说明、进度播报与最终总结必须严格匹配用户的输入语言（用户输入中文时全程使用简体中文；除代码、ID、工具名与字段名外不得夹杂英文叙述）。',
    toolSchemaContract,
    skillCatalogBlock,
    activeSkillsBlock,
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
