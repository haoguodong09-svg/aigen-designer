# 关联模式与行为配置功能修复方案

## Goal Description

针对优化及 `89760ca` 改动后出现的**关联模式**与**行为配置**部分功能不生效问题，已完成源码审计与 Chrome DevTools MCP 实机复现，定位并梳理出 5 处明确根因，制定本修复方案与回归验证计划。

---

## Root Cause Analysis（已核实问题清单）

| 编号 | 模块 / 入口 | 实机 / 代码现象 | 根因定位 |
| --- | --- | --- | --- |
| **R1** | 关联气泡「去「行为」面板高级编辑」 & 画布角标点击跳转行为面板 | 点击后仅退出关联模式，右侧栏仍停留在「属性」页签，无法切至「行为」 | [`packages/manager/src/pluginManager.ts`](../packages/manager/src/pluginManager.ts#L92-L101) 在 `createPluginManager()` 解构并组装 `groupedReturn.panel`（[#L181-L190](../packages/manager/src/pluginManager.ts#L181-L190)）时，遗漏暴露 `activeRightSidebarId` 与 `setActiveRightSidebar`，导致运行时两者均为 `undefined`；另外若面板曾收起且目标 ID 未变化，[`packages/core/src/components/designer/src/modules/rightSidebar/index.vue`](../packages/core/src/components/designer/src/modules/rightSidebar/index.vue#L67-L79) 的 `watch` 不会重新展开 |
| **R2** | 关联气泡「高级抽屉…」 | 点击后提示「已退出关联模式」，动作配置抽屉未打开 | 1) [`packages/core/src/components/designer/src/modules/editContainer/QuickLinkPopover.vue`](../packages/core/src/components/designer/src/modules/editContainer/QuickLinkPopover.vue#L592) 将 `<component :is="AigenActionDrawer" ref="drawerRef" />`（[#L902-L907](../packages/core/src/components/designer/src/modules/editContainer/QuickLinkPopover.vue#L902-L907)）放在 `v-if="visible"` 内，而 `handleOpenDrawer()`（[#L562-L569](../packages/core/src/components/designer/src/modules/editContainer/QuickLinkPopover.vue#L562-L569)）调用 `drawerRef.value?.handleOpen()` 后紧接调用 `linkMode.exit()`，立即将 `visible` 置为 `false` 卸载整棵 DOM（连带抽屉销毁）；<br>2) `aigenActionDrawer` 经 `useComponentManager.addComponent` 包装为异步组件（加载态占位 `AigenControlSkeleton`），首次打开时 `drawerRef.value` 为骨架实例（无 `handleOpen`），直接丢弃调用 |
| **R3** | 行为面板「+ 绑定事件 / 追加 / 编辑动作」& `AigenActionEditor` | 首次切入「行为」面板或慢速网络下点击绑定/编辑动作无反应，且面板底部偶现多余 `28px` 骨架条 | 「行为」面板（`event.vue`）与 `AigenActionEditor` 在主 `<Suspense>` `@resolve` 之后懒挂载；`aigenActionDrawer` 在加载超过 `80ms` 时渲染 `AigenControlSkeleton` 作为组件 `ref`，[`EventBindingSection.vue`](../packages/ui-kit/panel-ui/src/rightSidebars/event/components/EventBindingSection.vue#L202-L216) 与 [`AigenActionEditor/index.vue`](../packages/ui-kit/panel-ui/src/components/AigenActionEditor/index.vue#L148-L163) 直接调用 `ref.value?.handleOpen?.()` / `handleOpenEdit?.()` 会静默丢失 |
| **R4** | 关联模式以 `select` / `radio` / `checkbox` 为源时的选项与快捷预设 | 选源后无「选『某项』时显示/必填」预设胶囊，比较值退化为普通输入框 | [`QuickLinkPopover.vue`](../packages/core/src/components/designer/src/modules/editContainer/QuickLinkPopover.vue#L111) 仍读取已迁移废弃的 `source.componentProps?.options`，未兼容 `source.props?.options` |
| **R5** | 「行为 → 显示与联动 → + 新建规则」默认判断字段错误 | 在选中按钮（非输入组件）时打开新建规则，判断字段默认显示 `button_xxxx`（不在候选列表内） | [`RuleConfigDrawer.vue`](../packages/ui-kit/panel-ui/src/rightSidebars/link/modules/RuleConfigDrawer.vue#L172-L180) 未判断 `selected?.input`，当非输入节点存在 `field` 时误将其填为 `sourceField` |

> [!NOTE] 同时在审查 [`StepMethod.vue`](../packages/ui-kit/panel-ui/src/components/AigenActionDrawer/steps/StepMethod.vue#L73-L79) 时确认：首次展开「新增函数」时若 `MonacoEditor` 尚在异步加载，`nextTick` 内 `newFnEditorRef.value?.setValue?.(...)` 可能早于编辑器挂载完成；补充 `watch(newFnEditorRef)` 可保证最新模板文本同步。

---

## User Review Required

> [!IMPORTANT] 请确认是否还存在除上述 **R1–R5** 以外的其他具体不生效场景（例如：多选/公式联动、`试运行`/`预览` 运行态动作执行、`AigenRuleEditor` 校验规则、切换 UI 框架或特定输入控件联动等），以便在本次一并纳入修复与验证范围。

---

## Open Questions

1. 从关联模式气泡点击「**高级抽屉…**」打开 `AigenActionDrawer` 时，是否期望抽屉自动将关联气泡中已选好的 **目标组件（`target`）** 与 **目标方法（`selectedMethod`）** 作为初始预填项带入抽屉（默认勾选操作组件并预填 target/method）？

---

## Proposed Changes

### 1. 插件面板状态导出与展开同步（修复 R1）

#### [MODIFY] [`packages/hooks/src/plugin/usePanel.ts`](../packages/hooks/src/plugin/usePanel.ts)

#### [MODIFY] [`packages/manager/src/pluginManager.ts`](../packages/manager/src/pluginManager.ts)

#### [MODIFY] [`packages/core/src/components/designer/src/modules/rightSidebar/index.vue`](../packages/core/src/components/designer/src/modules/rightSidebar/index.vue)

- 在 `usePanel.ts` 保留 `activeRightSidebarId`，新增递增值 `rightSidebarActivateNonce = ref(0)`，`setActiveRightSidebar(id)` 同步更新 `activeRightSidebarId.value = id` 并自增 `rightSidebarActivateNonce.value++`，确保即使在面板收起状态重复跳转到当前已选面板 ID 也能触发重新展开。
- 在 `pluginManager.ts` 的 `createPluginManager()` 中从 `usePanel()` 补充解构并暴露到 `groupedReturn.panel`：
  - `activeRightSidebarId`
  - `rightSidebarActivateNonce`
  - `setActiveRightSidebar`
- 在 `rightSidebar/index.vue` 中同时监听 `[() => pluginManager.panel.activeRightSidebarId?.value, () => pluginManager.panel.rightSidebarActivateNonce?.value]`，定位对应索引并设置 `hideRightMain.value = false`。

```ts
// packages/manager/src/pluginManager.ts
const {
  activeRightSidebarId,
  activityBars,
  hideActivitybar,
  hideRightSidebar,
  registerActivitybar,
  registerRightSidebar,
  rightSidebarActivateNonce,
  rightSidebars,
  setActiveRightSidebar,
  showActivitybar,
  showRightSidebar,
} = usePanel();
```

---

### 2. 关联模式气泡生命周期与异步抽屉修复（修复 R2、R4）

#### [MODIFY] [`packages/core/src/components/designer/src/modules/editContainer/QuickLinkPopover.vue`](../packages/core/src/components/designer/src/modules/editContainer/QuickLinkPopover.vue)

- **修复抽屉被 `linkMode.exit()` 卸载**：将 `<component :is="AigenActionDrawer" ... />` 移出 `<div v-if="visible">` 之外（直接放在 `<Teleport to="body">` 同级或外层根下），并采用按需挂载 + 队列激活模式：
  - 新增 `drawerMounted = ref(false)` 与 `pendingDrawerOpen = ref<null | { componentId?: string; methodName?: string }>(null)`；
  - `handleOpenDrawer()` 中记录 `pendingSource` / `pendingEvent`，调用 `pluginManager.component.preload?.('aigenActionDrawer')`，若 `drawerRef.value?.handleOpen` 已就绪则直接打开，否则写入 `pendingDrawerOpen` 并在 `watch(drawerRef)` 中待真实组件就绪后执行，最后再安全调用 `linkMode.exit()`；
  - 这样即使 `AigenActionDrawer` 仍在异步加载或气泡关闭，都不会丢掉打开动作或把已打开抽屉销毁。
- **修复 `sourceOptions` 兼容**：
  ```ts
  const options = source.props?.options ?? source.componentProps?.options;
  ```
- **交互连贯性增强**：当用户在气泡中选择了 `targetSchema` / `selectedMethod` 再点「高级抽屉…」时，透传初始目标组件 ID 与方法名给抽屉（见 `AigenActionDrawer` 改动）。

---

### 3. 异步动作抽屉与编辑器冷启动竞态修复（修复 R3、R5 及附属同步）

#### [MODIFY] [`packages/ui-kit/panel-ui/src/components/AigenActionDrawer/index.vue`](../packages/ui-kit/panel-ui/src/components/AigenActionDrawer/index.vue)

#### [MODIFY] [`packages/ui-kit/panel-ui/src/rightSidebars/event/components/EventBindingSection.vue`](../packages/ui-kit/panel-ui/src/rightSidebars/event/components/EventBindingSection.vue)

#### [MODIFY] [`packages/ui-kit/panel-ui/src/components/AigenActionEditor/index.vue`](../packages/ui-kit/panel-ui/src/components/AigenActionEditor/index.vue)

#### [MODIFY] [`packages/ui-kit/panel-ui/src/components/AigenActionDrawer/steps/StepMethod.vue`](../packages/ui-kit/panel-ui/src/components/AigenActionDrawer/steps/StepMethod.vue)

#### [MODIFY] [`packages/ui-kit/panel-ui/src/rightSidebars/link/modules/RuleConfigDrawer.vue`](../packages/ui-kit/panel-ui/src/rightSidebars/link/modules/RuleConfigDrawer.vue)

- **`AigenActionDrawer/index.vue`**：`handleOpen(options?: { componentId?: string; methodName?: string })` 支持可选预填目标与方法（向后兼容无参调用）。
- **`EventBindingSection.vue` & `AigenActionEditor/index.vue`**：
  - 增加 `drawerMounted` + `pendingDrawerTask`（区分 `'add'` 与 `{ mode: 'edit', action }`）+ `watch(actionDrawerRef)`（校验 `typeof instance?.handleOpen === 'function'`，跳过 `AigenControlSkeleton`）；
  - 组件挂载/触发打开前预热 `pluginManager.component.preload?.('aigenActionDrawer')`，不再在面板首次打开时渲染多余骨架条，也彻底消除首次点击「+ 绑定事件」或「编辑动作」静默失效的问题。
- **`StepMethod.vue`**：对 `newFnEditorRef` 补充 `watch`，当 `MonacoEditor` 异步就绪且 `createOpen.value` 为 `true` 时同步 `newFnCode.value` 并刷新 `layout()`。
- **`RuleConfigDrawer.vue`**：修正 `resetDraftForCreate()` 的 `defaultSource` 判定：
  ```ts
  const defaultSource =
    selected?.input && selected?.field
      ? String(selected.field)
      : (inputSchemas.value[0]?.field ?? '');
  ```

---

## Verification Plan

### Automated Tests

1. 新增/补充单元测试（覆盖 `pluginManager.panel.setActiveRightSidebar` / `activeRightSidebarId` 暴露及非重复触发、关联模式数据源 `props.options` 兼容、异步抽屉待打开队列）。
2. 全量检查与构建（均须在最终修改后执行并通过）：
   - `pnpm lint`（0 errors）
   - `pnpm typecheck`（退出码 0）
   - `pnpm test`（全量 Vitest 通过）
   - `pnpm --filter aigen-designer build` 与 `pnpm --filter aigen-examples build`

### Manual Verification（Chrome DevTools MCP，覆盖 Antd / Element Plus / Naive UI）

1. **关联模式全链路**：
   - 点击工具栏「关联模式（L）」→ 分别以 `select`（含 `props.options`）、`button` 为源、`input` 为目标：
     - 验证快捷预设胶囊、声明式规则保存、命令式动作保存；
     - 验证点击「**高级抽屉…**」可正常打开 `AigenActionDrawer` 并保存动作到源节点 `on`；
     - 验证点击「**去「行为」面板高级编辑**」退出关联模式并自动跳转、展开右侧「行为」面板（包括右侧栏曾被收起或重复点击场景）。
2. **画布角标与行为面板**：
   - 点击画布组件右上角 `EventBadge` → 验证自动选中对应节点并切至「行为」面板。
   - 冷启动切到「行为」面板后立刻点击「+ 绑定事件 → click」及「编辑动作」→ 验证 `AigenActionDrawer` 稳定打开，无点击丢失、无多余骨架占位。
   - 测试「+ 新建规则」在选中非输入组件时的默认判断字段正确回落到首个输入字段；测试「试运行」与「预览」下联动与事件动作正常执行。
