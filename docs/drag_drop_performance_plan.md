# 拖拽元素到画布卡顿延迟加载 — 深度诊断与性能优化方案

## Goal Description

针对用户反馈的在 `http://localhost:9980/ant-designe-vue/designer/basic` 中“老电脑或 CPU 占用高时，从左侧面板拖拽组件到画布，会卡住一会儿才会在画布上加载显示出来”的问题，本方案通过 **源码全链路走查 + 浏览器实时性能采样** 定位了全部主线程阻塞与异步瀑布瓶颈，并提出分四层落地的系统性优化方案，目标是：

- **消除松手后的同步阻塞**：让新拖入的组件在 **1 帧（< 16~50ms）内** 优先在画布完成挂载与首帧绘制（哪怕在 CPU 降速 4x~6x 的设备上也不会长时间卡死）。
- **消除首次拖入的冷启动等待**：在拖拽悬停/启动前完成组件模块与配套编辑器的静默预加载，消除 `drop` 后再发起动态 `import()` 与 `AigenBaseLoader` 80ms 闪烁等待。
- **消除 `dragover` 与选框/覆盖层的布局抖动（Layout Thrashing）**：消除拖拽过程中每帧多次强制重排（`getBoundingClientRect`）与级联 `MutationObserver` 回流风暴。

---

## 深度根因诊断（源码走查 + 实测数据）

### 1. 实测数据基线（`http://localhost:9980/ant-designe-vue/designer/basic`）

在未降速的开发机上对当前页面执行真实拖拽采样结果如下：

| 拖拽操作 | 场景 | `dragTo` 总耗时 (ms) | 画布节点可见耗时 (ms) | 右侧属性面板更新耗时 (ms) | 页面 DOM 节点数变化 | 新触发网络请求 |
| --- | --- | --: | --: | --: | --- | --- |
| 1. 拖入 `输入框` | 首次（冷） | `306` | `306` | `465` | `504 -> 672` (`+168`) | `0`（壳层已预载） |
| 2. 拖入 `输入框` | 二次（热） | `227` | `227` | `313` | `672 -> 680` (`+8`) | `0` |
| 3. 拖入 `数据表格` | 首次（冷） | `541` | `541` | `721` | `680 -> 1141` (`+461`) | `0` |
| 4. 拖入 `按钮`（紧随表格之后） | **离开重组件** | **`1225`** | **`1225`** | **`1368`** | `1141 -> 729` (`-412`) | `0` |
| 5. 拖入 `树形控件` | 首次（未预载） | `367` | `375` | — | — | `2` (`tree.vue` + `__uno.css`) |
| 6. 拖入 `数据表格` | 二次（热） | **`1378`** | **`1397`** | — | — | `0` |

> [!IMPORTANT] **关键发现**：即使是 `0` 网络请求的热拖放，拖入 `数据表格` 或紧随其后拖入一个极轻量的 `按钮`，在高性能开发机上仍耗时 **`1.22s ~ 1.40s`**；在老旧电脑或 CPU 占用过高（单核性能下降 4x~6x）时，这一同步主线程阻塞会直接放大为 **5~8 秒以上的明显卡死**，导致画布迟迟无法绘制出刚拖入的元素。

### 2. 阻塞关键路径时序图（优化前 vs 优化后）

```mermaid
flowchart TD
    A["1. 左侧组件鼠标悬停 / dragstart"] -->|现状: 无预加载| B["2. dragover 画布碰撞判定"]
    B -->|"现状: 每帧重建 Set + findSchemaById + 多次 getBoundingClientRect + MutationObserver 级联触发"| C["3. drop 提交 (commitCanvasDrop)"]
    C --> D["insertSchema 写入响应式 pageSchema"]
    C --> E["同步调用 designer.setSelectedNode(newSchema)"]
    C --> F["同步调用 designer.revoke.push('插入组件', true)"]
    D -->|"首次组件才发起 import() + 80ms delay + UnoCSS 重编译"| G["画布 AigenNode 挂载"]
    E -->|"attribute.vue :key=selectedNode.id 整树销毁重建 + 13~33个 AigenNode + 13~33个 VariableBindModal"| H["右侧属性栏同步占用主线程 300~1200ms+"]
    F -->|"首次 drop 才启动 SchemaWorker + 两次 deepToRaw/cloneRawState"| I["Worker 初始化与序列化开销"]
    G & H & I --> J["主线程长任务阻塞结束 → 浏览器终于首次绘制画布元素"]
```

### 3. 四大核心性能瓶颈拆解

1. **瓶颈一（最大主线程阻塞，每次 `drop` 必触发）：右侧属性面板同步整树销毁重建与过度包装**
   - `packages/ui-kit/panel-ui/src/rightSidebars/attribute/attribute.vue:154` 使用 `<div :key="selectedNode?.id" class="aigen-attribute-view">`，导致**每次拖放新元素或切换节点**（哪怕同类型），都会整树销毁再重建所有 `AttributeGroup`、`AigenAttributeItem`、`OtherAttrSection`。
   - `packages/ui-kit/panel-ui/src/rightSidebars/attribute/modules/attributeItem.vue` 中：
     - **每个属性行都挂载一个 `<VariableBindModal>`（第 313 行）**：一个表格（33 个属性）会同时创建 33 个 `<Teleport to="body"><Transition>` 实例、33 次 `MonacoEditor` 组件查询、33 份全量遍历 `pageSchema.schemas` 的 `allFormFields` 计算属性。
     - **每个属性行都重复创建 `useTableMeta(pluginManager)`（第 37 行）与 `componentAttributes` computed（第 58 行）**。
     - **每个属性控件都用 `<AigenNode is-property :component-schema="{ ... }" />`（第 274 行）包裹**：每次传入新对象字面量触发 `AigenNode` 的深度 `watch`，且 `isProperty` 模式仍完整执行 `deepClone`、`reactive(innerSchema)`、`syncDesignModeField`、`fieldStateType` watch/watchEffect、`derivedState`、`getFormItemProps`、`mountMonitor` 与 `pageManager.addComponentInstance`。
     - **所有 `AttributeGroup` 默认全部展开**（`packages/core/.../rightSidebar/index.vue:12` `attrAllExpanded = true`），拖入表格时同步挂载全部 7 个分组、33 个配置项与 `AigenTableColumnsEditor`。
   - 最致命的是：`commitCanvasDrop` 同步调用 `designer.setSelectedNode(newSchema)`，使上述数百个 DOM 节点的销毁/重建与画布首帧渲染**抢占同一帧主线程**，画布必须等右侧属性栏全部算完才能 `paint`。

2. **瓶颈二（首次拖入组件冷启动延迟与加载器闪烁）：`drop` 后才启动异步 `import()`**
   - `packages/hooks/src/plugin/useComponentManager.ts:141-143` 将所有 `() => import(...)` 立即包装成 `defineAsyncComponent`（`loadAsyncComponent` 默认 `delay: 80`），且**未保存原始 `loader` 引用**，无法提前预加载。
   - 除设计器外壳已用到的少数组件（`input`/`select`/`button`/`switch`/`table`）外，其余 40+ 个组件（如 `tree`、`date-picker`、`cascader`、`slider`、`tabs`、`card` 等）以及 `form-item`、`AigenRuleEditor`、`AigenOptionsEditor` 等编辑器，全部在 **`drop` 发生后** 才开始网络拉取、模块解析，并（在 Vite 开发态）触发 `/__uno.css` 重新扫描生成。

3. **瓶颈三（拖拽过程与落点后 DOM 观察风暴）：`dragover` 热路径回流 + `MutationObserver` 闭环反馈**
   - `packages/core/src/components/designer/src/modules/editContainer/index.vue:276-278` 中，`<AigenPreviewWidgets>` 与 `<AigenCanvasNodeOverlay>` 同处 `aigenEditRangeRef` 容器内部。
   - `CanvasNodeOverlay.vue:175-182` 对 `aigenEditRangeRef` 挂载了 `MutationObserver({ attributeFilter: ['style', 'class'], attributes: true, childList: true, subtree: true })`：每次拖拽 `dragover` 改写 `dropIndicatorStyle`、悬停改写 `hoverWidgetRef.style`、或选中改写 `selectorRef.style`，都会触发 `CanvasNodeOverlay` 调度 `rAF -> updatePositions() -> getBoundingClientRect()`；即便页面没有任何事件/联动规则（`overlayTargets.length === 0`），仍执行 `container.getBoundingClientRect()` 并重赋 `entries.value = []`。
   - `previewWidgets.vue` 的 `dropIndicatorStyle`（第 380 行）每次 `dragover` 都重新调用 `aigenEditRange.getBoundingClientRect()`；同时 `useCanvasDrag.ts:193` 每次 `updateDragOver` 都新建 `lineState.rect = { ... }` 对象引用，即使目标节点和位置完全没变也强制触发 `dropIndicatorStyle` 重算与重排（使用 `top/left/width/height` 且 `.aigen-drop-in-badge` 带有 `backdrop-filter: blur(8px)`）。
   - `previewWidgets.vue:150-191, 227-345` 中，`mutationObserver` 同步直接调用 `setSeletorStyle()`（未做 `rAF` 合并），`setSeletorStyle` 内读 2 次 `getBoundingClientRect()` 后调 `scrollIntoView()` 再读 2 次 `getBoundingClientRect()`（单次回调 4 次强制布局读取）；画布内部移动节点还开启了 `setInterval(..., 16.66)`（`useTimedQuery`）。
   - `nodes.vue:98-211` 每一次 `dragover` 都新建 `Set<string>`、遍历整棵树 `findSchemaById` 与 `findSchemaInfoById`，未做位置/目标缓存或帧节流；`editScreenContainer.vue:45-67` 每次 `dragover` 都 `querySelector('.aigen-edit-range')` + `getBoundingClientRect()`。
   - `packages/ui/antd/src/form-item/formItem.vue:41-43, 61-63` 的 `syncAttrsToHost` 在每次 `onUpdated` 都重复 `addEventListener`（未移除旧监听，且无变化也重写 `style`/`dataset` 触发 `MutationObserver`）。

4. **瓶颈四（首拖 Worker 启动与克隆/监听开销）：`revoke` 与规则/弹窗监听**
   - `packages/manager/src/revoke.ts:527`：`init()` 走基线快照分支未启动 `SchemaWorker`，导致**首次拖放组件**时才在主线程 `new Worker('./schema.worker.ts')`；同时 `commitCurrentState` 执行 `rawPageSchema()`（`deepToRaw`）+ `cloneCurrentState(raw)`，Worker 返回后 `applyCommit` 又再执行一次 `cloneCurrentState(raw)` 并立刻向 Worker 发送整条历史链的 `prefetchMaterialize`。
   - `packages/core/src/components/designer/src/designer.vue:179` 每次 `pageSchema.schemas` 变化都会同步执行全树 `findSchemas` 检查弹窗列表。

---

- **核心对比（与 `opentiny/tiny-engine` 机制对照）**：

| 环节 | `opentiny/tiny-engine` 处理机制 | `aigen-designer` 现状与瓶颈 | 本方案优化吸收策略 |
| --- | --- | --- | --- |
| **物料加载** | `runner.ts` 启动前 `Promise.all` 预加载 `bundle.json` 组件库至 `window.TinyLowcodeComponent`，`render.ts` 同步获取；仅自定义区块走 `defineAsyncComponent` | 43 个 AntD 组件均包成 `defineAsyncComponent({ delay: 80 })` 且未保留 raw loader，`drop` 后才开始 `import()` | 保留按需拆分，但增加 `pointerenter`/`dragstart` 预加载 + 空闲批处理预热，`node.vue` 命中缓存时同步直出 |
| **节点渲染封装** | `render.ts` 使用无状态 `h()` 递归生成 VNode，配合 `shallowReactive` + `toRaw` | 每个画布节点与右侧属性控件都包一层完整有状态 `AigenNode` SFC（`deepClone` + `reactive` + 多层 `watch`） | 右侧 `isProperty` 控件走轻量直出快路径（跳过 `deepClone`/联动/`mountMonitor`），元数据标 `markRaw` |
| **松手与选中时序** | `insertNode` 插入后用 `setTimeout(() => selectNode(...))` 将选中与 `useProperties().getProps()` 推迟到下一宏任务，让画布先完成渲染 | `commitCanvasDrop` 同步调用 `setSelectedNode(newSchema)` 与 `revoke.push`，右侧面板重建直接阻塞画布首帧绘制 | 保持 `setSelectedNode` 状态同步，但右侧 `attribute.vue` 用 `rAF` 跨帧切换重面板，保证画布首帧优先绘制 |
| **右侧属性面板** | `Main.vue` 无 `:key="id"`；`ConfigGroup` 用 `collapse.number` 折叠长列表；`VariableConfigurator` 默认 `lazyLoad: true` 仅打开弹窗时挂载 Monaco | `attribute.vue` 硬写 `:key="selectedNode?.id"` 每次销毁整树；所有分组全展开；每行各挂一个 `VariableBindModal` | 移除 `:key="id"`（同类型 100% 复用）；`VariableBindModal` 提升为全局唯一按需单例；`AttributeGroup` 展开才挂载 |
| **选框与覆盖层** | 选框/操作条在 `iframe` 外层父容器，无容器级 `subtree` `MutationObserver`，靠 `updateRect`（含 `watchPostEffect`/`nextTick`）显式刷新 | `previewWidgets` 与 `CanvasNodeOverlay` 同处 `.aigen-edit-range` 内，`MutationObserver` 互相触发闭环 + 每帧多读 4 次 `getBoundingClientRect` | 无规则节点时关闭 `CanvasNodeOverlay` 观察器并过滤自身/选框变更；`dragover`/选框统一 `rAF` 合并与矩形缓存 |

---

## User Review Required

> [!IMPORTANT] **以下两项优化涉及轻微的交互体验或渲染策略调整，请确认是否接受：**
>
> 1. **画布优先渲染（两阶段调度）**：当从左侧拖入或切换选中重型组件（如 `table`）时，画布节点与选中框在**当前帧**立即完成渲染与绘制；右侧「属性面板」若需要切换组件类型，延迟到**下一动画帧（`requestAnimationFrame`）** 之后再挂载重型属性项，避免与画布首帧抢占 CPU。视觉上画布组件“零等待秒出”，属性面板约 16~32ms 后随之刷新。
> 2. **属性面板分组折叠策略与懒挂载**：对于包含较多属性分组的复杂组件（如 `table` 有 7 个分组、33 个配置项），建议：
>    - 保留核心分组（如 `基础信息`、`外观与布局`）默认展开，或对折叠分组（首次展开时才挂载内容，而非 `v-show` 全量提前实例化）按需挂载；
>    - 若希望保持“所有分组默认全部展开”的现状，我们依然可以通过**全局单例 `VariableBindModal` + 消除 `:key="id"` + `AigenNode` `isProperty` 轻量直出路径 + 下一帧调度**获得绝大部分加速，是否默认折叠次要分组可由你决定。

---

## Open Questions

1. **属性面板次要分组默认状态**：对于像 `table` 这样超过 3 个属性分组的组件，你是否希望只默认展开前 2 个核心分组（`基础信息`、`外观与布局`），其余分组（`分页配置`、`行选择`、`滚动与固定`、`展开与树形`、`排序与交互`）默认收起并在展开时懒挂载？还是保持全部默认展开、仅做懒渲染/跨帧调度优化？
2. **后台静默预热范围**：是否同意在设计器 `ready` 后的浏览器空闲时间（`requestIdleCallback`）内，分批静默预加载常用组件及表单项包装器（`form-item`、`AigenRuleEditor` 等），并在鼠标悬停左侧物料项（`pointerenter`）时提前预加载对应组件？

---

## Proposed Changes

按依赖层级由底层到上层分为 **4 个优化模块**，相互解耦且可逐层验证。

---

### 模块 1：组件异步加载预热与零等待解析（Hooks & Base-UI & Panel-UI）

消除首次拖放未预载组件时 `drop` 后才触发 `import()`、80ms loading 占位切换及 Dev 态 CSS 重新扫描的延迟。

#### [MODIFY] [useComponentManager.ts](file:///d:/workspace/Github/aigen-designer/packages/hooks/src/plugin/useComponentManager.ts)

- 维护 `rawLoaders = new Map<string, AsyncComponentLoader>()`、`resolvedComponents = new Map<string, Component>()` 与并发去重表 `inFlightLoads = new Map<string, Promise<Component | null>>()`。
- 新增 `preloadComponent(componentType: string): Promise<Component | null>` 与 `getResolvedComponent(componentType: string): Component | null` 方法并暴露到 `pluginManager.component.preload` / `getResolved`（同步更新 [pluginManager.ts](file:///d:/workspace/Github/aigen-designer/packages/manager/src/pluginManager.ts) 的返回类型与代理）：
  - `preloadComponent` 调用原始 `loader()`（若未缓存），完成后 `markRaw` 存入 `resolvedComponents` 并同步将 `components[componentType]` 替换为已解析组件（后续所有地方无需再经过 `defineAsyncComponent` 包装层）。
- 在 `removeComponent(componentType)` 时同步清理 `rawLoaders`、`resolvedComponents` 与 `inFlightLoads`。

```ts
async function preloadComponent(
  componentType: string,
): Promise<Component | null> {
  const cached = resolvedComponents.get(componentType);
  if (cached) return cached;
  const loader = rawLoaders.get(componentType);
  if (!loader) return null;

  let pending = inFlightLoads.get(componentType);
  if (!pending) {
    pending = Promise.resolve(loader())
      .then((mod) => {
        const comp = markRaw((mod as { default?: Component })?.default ?? mod);
        resolvedComponents.set(componentType, comp);
        components[componentType] = comp;
        return comp;
      })
      .catch(() => null)
      .finally(() => {
        inFlightLoads.delete(componentType);
      });
    inFlightLoads.set(componentType, pending);
  }
  return pending;
}
```

#### [MODIFY] [node.vue](file:///d:/workspace/Github/aigen-designer/packages/ui-kit/base-ui/src/node/node.vue)

- 在 `initComponent()` 中优先检查 `pluginManager.component.getResolved?.(innerSchema.type)`，命中时**同步直接赋值** `componentRef.value = resolved`，完全跳过 `AsyncComponentWrapper` 与 `AigenBaseLoader`。

#### [MODIFY] [componentView/index.vue](file:///d:/workspace/Github/aigen-designer/packages/ui-kit/panel-ui/src/activitybars/componentView/index.vue)

- 为左侧每个 `.aigen-component-item` 添加 `@pointerenter="preloadItem(item)"`，并在 `handleDragStart(item, $event)` 第一时间调用 `preloadItem(item)`：
  - 预加载目标组件 `pluginManager.component.preload?.(item.type)`；
  - 若 `item.input` 为真，同时预加载 `'form-item'`（及常用属性编辑器 `'AigenRuleEditor'` / `'AigenOptionsEditor'`）。
- 在 `onMounted` 后使用 `requestIdleCallback`（带 `setTimeout` 降级）分批错峰预热高频基础组件（`form-item`、`div`、`flex-box`、`button`、`input`、`select`、`row`、`col`、`date`、`switch`），不阻塞首屏渲染。

---

### 模块 2：右侧属性面板轻量化与画布优先渲染（Panel-UI & Base-UI）

解决核心 1200ms~1400ms（老电脑 5s+）同步主线程阻塞——消除整树销毁、33 个重复 Modal、33 个全量 `AigenNode` 封装与同帧抢占。

#### [MODIFY] [attribute.vue](file:///d:/workspace/Github/aigen-designer/packages/ui-kit/panel-ui/src/rightSidebars/attribute/attribute.vue)

1. **消除 `:key="selectedNode?.id"` 整树重建**：
   - 移除根容器 `<div :key="selectedNode?.id" class="aigen-attribute-view">`，改为保留外壳稳定挂载；
   - `AigenAttributeItem` 的 key 改为 `${renderedNode?.type}:${item.field || item.label}`：拖入或切换**同类型组件**时 100% 复用现有属性项 DOM 与组件实例，仅原地更新值。
2. **两阶段画布优先调度（`renderedNode` 跨帧切换）**：
   - 当 `selectedNode.value?.type` 发生变化（或切换为重节点）时，通过 `requestAnimationFrame` 将属性列表的主体切换推迟到**画布完成首帧绘制之后**（同类型切换直接同步刷新），彻底保证画布拖入即显；顶部节点 ID 显示保持同步即时反馈。
3. **单例化 `VariableBindModal`**：
   - 将 `<VariableBindModal>` 从 `attributeItem.vue` 上移至 `attribute.vue` 作为**全局唯一实例**（通过 `provide` 提供 `openVariableBindModal(options)`，并配合 `v-if="bindModalOpen"` 按需挂载），将每节点 13~33 个 `<Teleport>` + `<Transition>` + `allFormFields` 全树计算降为 **0 个（点击 `>_` 时才创建 1 个）**。
4. **通过 `provide` 共享 `tableMeta` 与 `componentAttributes`**：
   - 消除每个 `AigenAttributeItem` 内部重复创建 `useTableMeta` 和 `componentAttributes` 计算属性。

#### [MODIFY] [attributeItem.vue](file:///d:/workspace/Github/aigen-designer/packages/ui-kit/panel-ui/src/rightSidebars/attribute/modules/attributeItem.vue)

- 移除内部 `<VariableBindModal>` 实例、移除重复的 `useTableMeta` 与 `componentAttributes` computed（改为 `inject`）。
- 使用 `computed` 稳定缓存传给 `<AigenNode is-property>` 的 `:component-schema="propertyNodeSchema"`，避免每次父组件重渲染生成全新对象字面量触发 `AigenNode` 内部 `deepEqual` + `deepCompareAndModify`。

#### [MODIFY] [AttributeGroup.vue](file:///d:/workspace/Github/aigen-designer/packages/ui-kit/panel-ui/src/rightSidebars/attribute/modules/AttributeGroup.vue)

- 将折叠面板内容由 `v-show="expanded"` 改为**首次展开才渲染的惰性挂载**（`hasBeenExpanded || expanded` 配合 `v-show="expanded"`）：一旦用户展开过即保留状态，未展开的折叠分组在拖入时零挂载成本。

#### [MODIFY] [node.vue](file:///d:/workspace/Github/aigen-designer/packages/ui-kit/base-ui/src/node/node.vue)

- 为 `props.isProperty === true`（属性面板控件）增加**轻量直出路径**：
  - 跳过 `deepClone(props.componentSchema)` + `reactive(innerSchema)` 深度代理；
  - 跳过 `syncDesignModeField()`、`fieldStateType` `watch` + `watchEffect`、`derivedState` 计算、`getFormItemProps` 计算、`namedSlots` 计算、`pageManager.mountMonitor` 追踪以及 `pageManager.addComponentInstance` 注册；
  - 大幅降低右侧属性栏 13~33 个属性控件的实例化耗时与内存分配。

---

### 模块 3：消除 `dragover` 热路径重排与 `MutationObserver` 闭环风暴（Core & Hooks & AntD）

#### [MODIFY] [useCanvasDrag.ts](file:///d:/workspace/Github/aigen-designer/packages/hooks/src/designer/useCanvasDrag.ts)

- 在 `updateDragOver` 中增加脏检查：
  - 仅当 `targetId`、`result.type`、`forbidden`、`forbiddenReason`、`resolvedSlotName` 或 `targetRect` 数值真正变化时才更新 `lineState` 对应字段，且**禁止**每次都用 `{ ...targetRect }` 新建对象覆盖 `lineState.rect` 引用。

#### [MODIFY] [nodes.vue](file:///d:/workspace/Github/aigen-designer/packages/core/src/components/designer/src/modules/editContainer/nodes.vue)

- 将 `childIds` 抽为 `computed<Set<string>>`，避免每次 `dragover` 事件都 `new Set()` 遍历构造。
- 对 `handleDragOver` 增加 **`requestAnimationFrame` 节流 + 同坐标/同 target 快速去重**（仅当指针移动超过 2px 或 `event.target` 变化时才执行碰撞测量）。

#### [MODIFY] [editScreenContainer.vue](file:///d:/workspace/Github/aigen-designer/packages/core/src/components/designer/src/modules/editContainer/editScreenContainer.vue)

- 缓存 `.aigen-edit-range` DOM 引用（在 `onMounted` 获取或失效时刷新），避免 `handleContainerDragOver` 每次 `dragover` 都执行 `querySelector('.aigen-edit-range')`；并将边缘滚动检测合并到 `rAF` 节流中。

#### [MODIFY] [previewWidgets.vue](file:///d:/workspace/Github/aigen-designer/packages/core/src/components/designer/src/modules/editContainer/previewWidgets.vue) & [index.less](file:///d:/workspace/Github/aigen-designer/packages/core/src/components/designer/src/modules/editContainer/index.less)

1. **消除 `dropIndicatorStyle` 强制回流**：
   - 在 `canvasDrag.dragState.isDragging` 开启时缓存一次 `aigenEditRange.getBoundingClientRect()`（并在容器 `scroll`/`resize` 时更新），`dropIndicatorStyle` 改用缓存偏移量定位，不再每帧触发同步布局读取与重排。
   - 去除 `.aigen-drop-indicator` 拖拽期间的 CSS `transition` 与 `.aigen-drop-in-badge` 的 `backdrop-filter: blur(8px)`（`index.less` 中改用纯半透明背景）。
2. **合并 `MutationObserver` 回调并消除重复 `getBoundingClientRect`**：
   - `initObserve` 回调通过 `requestAnimationFrame` 合并（每帧最多执行 1 次 `setSeletorStyle` / `setHoverStyle`），避免组件挂载时多次微任务同步触发布局抖动。
   - `setSeletorStyle` 将读取到的 `aigenEditRange` 与 `element` 的 `DOMRect` 直接透传给 `scrollIntoView`，消除每次选框更新多出 2 次重复 `getBoundingClientRect()`。
   - 选中元素切换的 `watch` 去掉双重 `nextTick` 叠加。
   - 将 `useTimedQuery(setSeletorStyle)` 的 `setInterval(..., 16.66)` 替换为 `requestAnimationFrame` 驱动。

#### [MODIFY] [CanvasNodeOverlay.vue](file:///d:/workspace/Github/aigen-designer/packages/core/src/components/designer/src/modules/editContainer/CanvasNodeOverlay.vue)

- 当 `overlayTargets.value.length === 0`（无联动规则/事件徽标且未开启关联模式，即常规拖拽场景）时：
  - **动态断开 `MutationObserver` 与 `ResizeObserver`**，且 `scheduleUpdate` / `updatePositions` 直接早退（不调用 `container.getBoundingClientRect()`，不重复写入 `entries.value = []`）。
- 当观察器开启时，过滤掉来自 `.aigen-selected-widget`、`.aigen-hover-widget`、`.aigen-drop-indicator`、`.aigen-canvas-node-overlay` 自身内部的 `MutationRecord`，彻底切断 `previewWidgets -> MutationObserver -> CanvasNodeOverlay` 的闭环触发链。

#### [MODIFY] [formItem.vue](file:///d:/workspace/Github/aigen-designer/packages/ui/antd/src/form-item/formItem.vue)

- 修复 `syncAttrsToHost` 在每次 `onUpdated` 重复 `addEventListener('dragstart'/'dragend'/'contextmenu')` 导致的监听器泄漏与额外开销：事件监听仅在 `handleMounted` 绑定一次（并在 `onBeforeUnmount` 清理），`dataset`/`style` 仅在值变化时写入 DOM，避免无意义触发外部 `MutationObserver`。

---

### 模块 4：Schema Worker 预热与 `revoke` / `designer` 冗余计算消减（Manager & Core）

#### [MODIFY] [schemaWorkerBridge.ts](file:///d:/workspace/Github/aigen-designer/packages/manager/src/schemaWorkerBridge.ts) & [revoke.ts](file:///d:/workspace/Github/aigen-designer/packages/manager/src/revoke.ts) & [designer.vue](file:///d:/workspace/Github/aigen-designer/packages/core/src/components/designer/src/designer.vue)

- 在 `schemaWorkerBridge.ts` 导出 `prewarmSchemaWorker()`（在空闲时懒实例化单例 Worker 并容错），在 `designer.vue` `handleReady()` 后通过 `requestIdleCallback` 提前预热，避免首次 `drop` 时才触发 Worker 脚本请求与编译。
- 在 `revoke.ts` 中：
  - `applyCommit` 复用 `raw` 剥离结果并减少重复深拷贝；
  - 将 `prefetchMaterialize(pushedRecord)` 延迟到 `requestIdleCallback` / `setTimeout(..., 50)` 执行，避免与 `drop` 后的渲染帧竞争 Worker 与主线程通信。
- 在 `designer.vue:179` 的弹窗同步 `watch` 中，优化触发频率，避免每次微小编辑都全树扫描 `findSchemas`。

---

## Verification Plan

### Automated Tests

1. **全量单元测试**：验证核心拖拽逻辑、`useComponentManager` 预加载缓存、`AigenNode` `isProperty` 轻量模式、`revoke` 竞态与历史回放、`FormItem` 挂载/更新行为：
   ```powershell
   pnpm test
   ```

   - 需重点补充并覆盖的新增单测：
     - `packages/hooks/src/__test__/useComponentManager.test.ts`：新增 `preload` 去重、并发命中、同步 `getResolved` 返回及 `removeComponent` 清理测试。
     - `packages/hooks/src/__test__/useCanvasDrag.test.ts`：验证相同 `targetId` / `position` / `rect` 下 `updateDragOver` 不破坏 `lineState.rect` 引用。
     - `packages/ui-kit/base-ui/src/__test__/nodeClass.test.ts`（或新增 `nodePropertyFastPath.test.ts`）：验证 `AigenNode` 在 `isProperty=true` 时双向绑定、props 透传与事件触发正常，且不向 `pageManager.mountMonitor` / `componentInstances` 注册。
     - `packages/core/src/components/designer/src/modules/editContainer/dragDropHelper.test.ts`：验证拖放提交、嵌套校验与选中状态保持完全一致。
2. **TypeScript 类型检查**：
   ```powershell
   pnpm typecheck
   ```
3. **代码规范检查**：
   ```powershell
   pnpm lint
   ```

### Manual Verification

1. **浏览器端到端回归与前后性能对比（`http://localhost:9980/ant-designe-vue/designer/basic`）**：
   - 在浏览器 DevTools Performance 面板中开启 **CPU 6x slowdown** 模拟老旧/高负载设备：
     1. 鼠标移入左侧组件并拖拽 `输入框`、`按钮`、`树形控件`、`日期选择器` 到画布释放：验证拖入组件在画布上**首帧瞬时显示**，无 80ms 加载器闪烁与长时间卡死；
     2. 连续拖入 `数据表格` 并在表格与 `按钮` 间切换拖拽/点击：对比优化前 `1225ms~1397ms` 基线，确认松手到画布渲染可见耗时显著下降（目标降至 `< 100ms` 量级，CPU 6x 降速下仍保持流畅响应）；
     3. 在画布已包含 15+ 个组件（含嵌套容器、折叠面板、标签页、表格）的复杂页面上持续拖拽悬停（`dragover`）：验证指示线跟手流畅、无掉帧卡顿；
     4. 验证右侧属性面板：所有属性编辑、折叠/展开分组、点击 `>_` 打开 `VariableBindModal` 绑定变量、表格列配置器、表单校验规则编辑器、撤销/重做（`Ctrl+Z`/`Ctrl+Y`）功能 100% 正常。
