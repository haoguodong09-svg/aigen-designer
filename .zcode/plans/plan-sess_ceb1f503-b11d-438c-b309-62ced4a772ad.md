# 状态变量面板企业化改造计划

## Context

用户在 examples（http://localhost:9980/ant-designe-vue/designer/basic）中指出：左侧"状态变量"面板仍是 demo 风格，需改造为企业级产品化风格（简洁、大气、交互动线分明、风格统一），对标 TinyEngine。经与用户确认：**范围 = 变量面板整体（列表 + 头部 + 编辑抽屉）**；**布局 = 紧凑行式列表**；**功能增强 = 删除确认 + 变量引用次数展示**（搜索过滤与复制反馈已存在，仅需样式统一）。

探索结论：

- 面板唯一实现于 `packages/ui-kit/panel-ui/src/activitybars/variables/variables.vue`（1814 行，模板 505-1106，scoped 样式 1108-1422，抽屉全局样式 1424-1814）
- 设计令牌在 `packages/core/src/theme/base.less`（oklch，含 .dark）+ `application.less`（语义别名）；仓库约定：`aigen-` BEM + `is-*` 状态类、正文 12px/meta 11px、图标钮 24px、过渡 0.15s ease、圆角 `var(--aigen-radius)`
- 已知问题：`is-expr` 琥珀徽标 `rgba(245,158,11,.12)/#b45309` 完全硬编码（暗色模式破损）、`is-active` 边框 `rgba(22,119,255,.35)` 硬编码、大量误导性回退 hex（#1677ff/#94a3b8/#ef4444）、"VAR" 徽标信息冗余（每项都是变量）、删除无确认（variables.vue:475-484 直接删）
- 变量绑定协议：`{ type:'JSExpression', value:'vars.xxx' }`（裸 JS 表达式，无 mustache），公式为 `{__isExpression__, content}` 用 `$vars.`；引用位置：节点 props 各值、`show`、`on` 事件动作、`reactiveRules`、其它变量的表达式初值/getter/setter 代码
- 单页面架构，计数范围 = 当前 `designer.pageSchema.schemas` 一棵树；现成遍历工具 `findSchemas`（`packages/utils/src/common/data.ts:730`，覆盖 children+slots）；断链检测先例 `isTargetMissing`（FieldLinkEditor.vue:384）

## 改动内容

### 1. 新增 warning 令牌 — `packages/core/src/theme/base.less`

- :root 增加 `--aigen-warning: oklch(0.55 0.14 60)`，`.dark` 增加 `oklch(0.8 0.13 70)`（实现时按现值微调）；`application.less` 增加 `--aigen-warning-faded: color-mix(in oklab, var(--aigen-warning) 12%, transparent)`

### 2. 新增引用计数纯函数 — `packages/utils/src/expression/variableReferences.ts`（新建）

- `countVariableRefs(pageSchema, name): number`：词边界正则 `\bvars\.<name>\b`（转义特殊字符）匹配：
  - `findSchemas(pageSchema.schemas, ...)` 遍历全树，扫描每个节点 `props` 各属性值、顶层 `show`、`on` 事件中 `type==='JSExpression'` 的 `value`
  - `pageSchema.reactiveRules` 中公式 `content` 的 `$vars\.<name>\b` 与 JSExpression
  - 其它变量定义的表达式初值与 getter/setter JSFunction 代码（自引用排除）
- 从 utils 表达式导出入口 re-export；新增 vitest 单测覆盖：props/show/事件/规则/嵌套 slots/无引用/同名前缀不误匹配（如 `vars.priceTotal` 不匹配 `vars.price`）

### 3. 面板改造 — `variables.vue`（核心）

**模板/交互：**

- 列表项重构（紧凑行式）：行1 = `vars.` 弱化前缀 + 等宽变量名（ellipsis）+ 右侧引用数徽标 + hover 操作钮（编辑/复制/删除）；行2 = 类型徽标 + `·` + 值预览。**移除冗余 "VAR" 徽标**
- 引用徽标：refs>0 显示中性 chip（`N 处引用`，11px，secondary 底）；refs=0 不渲染；title 提示"被 N 处绑定引用"
- 删除确认：Teleport 紧凑确认框（对齐 activityBar `.aigen-leave-confirm` 交互模式但令牌化）：标题"删除变量"、`vars.name` code 展示、refs>0 时 warning 色提示"该变量被 N 处引用，删除后相关绑定将失效"、取消/删除（danger 实底）按钮；Esc/遮罩关闭，打开时聚焦取消钮
- 工具栏由纵向两行改为单行：搜索框 flex-1 + "添加变量"按钮（28px），减少垂直占用、动线更清晰
- 引用计数 computed：`designer.pageSchema` 变化自动重算（usePageSchema Proxy 响应式已支持）

**样式（scoped + 抽屉全局块统一治理）：**

- 清除全部硬编码色：`is-expr` → `--aigen-warning`/`--aigen-warning-faded`；`is-active` 边框 → `color-mix(in oklch, var(--aigen-primary) 35%, transparent)`；删除误导回退 hex（#1677ff/#94a3b8/#ef4444/rgba(22,119,255)）
- 列表项密度统一：padding 6px 8px、gap 4px 保持；hover/active 按既有约定；为可交互元素补 `:focus-visible` 描边（无障碍）
- 空状态、抽屉（表单/radio/collapse/保存钮）仅做令牌清理与细节对齐（12px 字号、radius 令牌、过渡 0.15s），不改结构

## 关键复用

- `findSchemas`（utils/common/data.ts:730）遍历含 slots
- 断链检测模式（FieldLinkEditor.vue:384）思路
- `$message.success`（pluginManager.global）反馈通道
- 既有令牌与 `.aigen-button`/sourceCode 面板样式约定（22-28px 控件、is-primary 实底 hover opacity 0.88）

## 验证

1. 单测：`pnpm vitest run packages/utils`（新引用计数用例全绿）；`pnpm test` 不回归
2. 视觉/交互走查（dev server 已在 9980 运行，页面 /ant-designe-vue/designer/basic 有 4 个变量）：
   - 列表项新布局、hover 操作、引用徽标数量正确（示例页 vars 在表单绑定中有引用）
   - 删除流程：0 引用直接确认框；有引用显示 warning；Esc/取消不删除；确认后 $message 反馈
   - 搜索过滤、添加/编辑抽屉、复制 toast 正常
   - 暗色模式切换无破色（原琥珀/蓝硬编码问题消除）
3. `pnpm typecheck` 相关包通过（至少 utils + panel-ui）
