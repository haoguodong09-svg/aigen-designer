# Aigen Designer Vue 3 工程化源码直出规范 v1.0

本文档沉淀 `@aigen-designer/codegen` 将页面 Schema 直出为可维护 Vue 3 SFC 的工程化红线与自动治理策略，覆盖模板表达式、三元判断、抽象回退边界、`<script setup>` 分区、命名、样式提取与自动化质量门禁。

## 1. DOM / `<template>` 表达式与三元判断 L0 / L1 / L2 红线标准

模板表达式必须保持“一眼可读、可静态推理、可被 `vue-tsc` 与 ESLint 稳定校验”。按复杂度划分为三级：

### L0：允许直接内联

仅限以下极简表达式：

- 直接属性访问：`item.name`、`row.status`、`vars.count`；
- 单层三元且同时满足：
  - 表达式总长度 `≤ 40` 字符；
  - 不含函数调用；
  - 不含 `+` 字符串拼接；
  - 不含嵌套三元；
  - 同一组件内同一条件不重复出现；
- 静态字面量与普通受控绑定。

示例（允许）：

```vue
<a-tag :color="row.status === 'ok' ? 'success' : 'default'"></a-tag>
```

### L1：提升为 `computed` 或具名纯函数

满足任一条件即超出 L0，必须提升：

- 单层三元超过 `40` 字符、含函数调用、含 `+` 拼接；
- 同一组件内同一条件重复出现（如弹窗 `title` 与 `ok-text` 共用 `vars.formMode === 'edit'`）：
  - 先提取共享布尔 `computed`（如 `isEditMode`），或各自生成语义清晰的 `computed` 并复用共享条件；
- 含 `≥ 2` 次 `+` 拼接（多段字符串拼接）；
- 长度 `> 60` 且包含方法链调用（如 `toLocaleString`）；
- 模板动态对象字面量属性个数 `> 2`（如 `:pagination="{ current, pageSize, total }"`），且非行内作用域，必须提升为 `computed(() => ({ ... }))`；
- 行作用域（表格单元格插槽内或表达式中引用 `row` / `record` / `rowIndex` / `text`）的上述复杂表达式，提升为具名纯函数，按实际用到的行变量作为参数传入。

典型自动治理结果：

```vue
<!-- 原始 -->
<a-tag
  :color="
    row.status === '已通过'
      ? 'success'
      : row.status === '已驳回'
        ? 'error'
        : 'processing'
  "
/>

<!-- 直出 -->
<a-tag :color="getStatusColor(row.status)" />
```

```ts
const STATUS_COLOR_MAP: Record<string, string> = {
  已通过: 'success',
  已驳回: 'error',
};
function getStatusColor(val: unknown): string {
  if (val === null || val === undefined) return 'processing';
  const key = String(val);
  return Object.prototype.hasOwnProperty.call(STATUS_COLOR_MAP, key)
    ? STATUS_COLOR_MAP[key]
    : 'processing';
}
```

金额格式化统一复用公共纯函数：

```vue
<!-- 原始 -->
<span>{{ '¥' + Number(row.amount || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }}</span>

<!-- 直出 -->
<span>{{ formatCurrency(row.amount) }}</span>
```

### L2：强制禁止（红线）

以下形态在任何模板中都是红线，必须自动改造：

- **严禁嵌套三元**（`depth >= 2`）：
  - 同左值等值映射链（`x === 'a' ? v1 : x === 'b' ? v2 : fallback`）自动提升为静态 `Record` 映射表常量 + 轻量查表纯函数；
  - 异构嵌套三元：行作用域提升为含 `if (...) return ...;` 的具名纯函数，页面作用域提升为 `computed(() => { if (...) return ...; })`；
- 表格单元格单步事件必须直连 `@click="fn(record)"`（或 `@click="fn(row)"`、`@click="fn(row.id)"`），禁止生成 `(...args) => wrapper({ row, record, rowIndex, text }, ...args)` 形式的冗余包装；
- 禁止输出无意义默认空属性：`title=""`、`header=""`、`prefix=""`、`suffix=""`、按钮 `type="default"`；
- 安全回退原则：任何无法被安全解析的表达式必须原样回退，解析器绝不抛错、不破坏用户表达式语义；
- URL 安全校验优先级高于表达式提升。

## 2. 两级去抽象化策略

源码直出坚持“默认零抽象、按需局部兼容”的两级策略：

### Tier 1：静态可解析默认直出原生 Vue 3

绝大多数静态或可静态解析的页面直接输出原生 Vue 3 SFC：

- 原生 DOM / UI 组件标签、静态属性、普通事件与 `v-model`；
- 静态 `style` 声明按规范提取为 `<style>` 语义类；
- 复杂表达式按 L1 / L2 自动提升为 `computed`、映射表或纯函数；
- 模板动态对象属性过多时提升为 `computed`，避免模板内联大对象。

Tier 1 不引入额外运行时封装或抽象层，保证生成代码与手写代码一致。

### Tier 2：仅在动态能力处按需局部回退兼容

只有页面确实依赖动态运行时能力时才局部回退：

- 页面方法/动作中调用 `find(expr)`、`setAttr` 等动态操作时，才为目标节点生成 ref、动态属性响应式覆盖对象与 `usePageContext` 门面注册；
- 表格只有实际调用 `getSelectedRows` 或引用选中行数据时，才生成 `tableSelectedRows` 与 `_collectRowsByKeys` 辅助函数；仅使用 `selectedRowKeys` 时保持精简；
- 仅在复杂表达式需要时才引入 `computed`、映射表与纯函数。

禁止为了“可能用到”而全局生成冗余抽象。

## 3. `<script setup>` 固定 7 段式分区顺序

生成脚本必须按固定顺序分区输出，保证稳定 diff 与可读性：

1. `imports`：Vue 导入、本地组件与依赖导入；
2. `helpers`：纯函数辅助（映射表、查表函数、`formatCurrency`、公式/条件/行收集辅助等）；
3. `state`：响应式状态（`ref` / `reactive`）、表单数据与初始状态；
4. `hoisted & context`：提升常量、页面上下文、`vars`、`forms` 与 `funcs` 绑定；
5. `computed & facades`：`computed` 派生值、`watch` / `watchEffect` 与节点门面注册；
6. `methods & handlers`：页面方法、事件处理函数与动作流水线；
7. `lifecycle`：`onMounted` 等生命周期钩子。

每个分区按模板编译期间反向收集的依赖按需生成，禁止输出未使用导入与死代码。

## 4. 命名规范

### 4.1 标识符与词根

- 统一使用 `camelCase`（变量/函数/方法）与 `PascalCase`（组件/类型），常量映射表使用 `SCREAMING_SNAKE_CASE`；
- 分词必须同时识别 `_`、`-`、空格与路径分隔符，禁止蛇形与驼峰混拼：
  - `create_modal` → `createModal` / `createModalOpen` / `createModalRef`；
  - `detail_modal` → `detailModal`；
  - `onBtn_detailClick` → `onBtnDetailClick`；
- 禁止词根重复：
  - 表单作用域 `queryForm` / `applyForm` / `approveForm` 先剥离尾部 `Form` 词根再拼接：
    - 数据变量：`queryFormData`、`applyFormData`、`approveFormData`；
    - 表单 ref：`queryFormRef`、`applyFormRef`、`approveFormRef`；
  - 弹窗开关与节点 ref 统一基于 `node.field || node.id || node.type` 生成：
    - `create_modal` → `createModalOpen`、`createModalRef`；
    - `detail_modal` → `detailModalOpen`、`detailModalRef`。

### 4.2 语义命名

- 提升后的 `computed` / 纯函数使用可读语义名：
  - 同组件共享条件：`isEditMode`；
  - 页面文案派生：`approveAlertMessage`；
  - 映射表：`STATUS_COLOR_MAP` + `getStatusColor`；
  - 公共金额格式化：`formatCurrency`；
  - 表格分页对象：`tablePagination`。

## 5. 静态布局样式提取规范

- 模板 `style` 属性目标为“最小必要内联”：
  - 纯静态且声明条目 `≥ 3`（如 `display`、`justify-content`、`gap` 等多属性布局）时，提取为 `<style>` 中的语义类；
  - 语义类名按布局特征生成并自动递增去重，例如：
    - `flex-direction: row` + `justify-content: space-between` → `aigen-flex-row` / `aigen-toolbar-bar` / `aigen-action-row`；
    - 通用容器 → `aigen-panel-box` / `aigen-style-box`；
  - 按标准化 CSS 声明指纹去重，同一组声明只生成一个类；
- 提取出的类必须与节点已有 `class` / `:class` 合并到同一个 `class="..."` 或 `:class="[...]"` 属性中，**严禁同一标签出现两个 `class` 属性**；
- 提取样式统一输出到页面 `<style>`，与 `pageSchema.css` 合并；`scopedCss` 默认行为保持不变（默认非 scoped，开启后输出 `<style scoped>` 并保持既有提示诊断）；
- 动态样式表达式继续走 `:style` 绑定，不参与静态提取。

## 6. 7 项自动化质量门禁指标

每次 codegen 变更与发布前必须通过以下 7 项门禁：

1. **SFC 语法与模板编译门禁**：`validateVueSfc` 零 error，`vue/compiler-sfc` 可正常编译；
2. **TypeScript 类型门禁**：导出工程执行 `vue-tsc --noEmit` 零错误（TS / JS 双模式）；
3. **构建门禁**：导出工程 `vite build` 成功；
4. **模板红线门禁**：模板中零嵌套三元（`depth >= 2`）、零超限单层三元、零 `(...args) => wrapper({ row, ... })` 表格包装、零无意义默认空属性；
5. **未使用与死代码门禁**：无未使用导入、无未使用的 `tableSelectedRows` / `_collectRowsByKeys` / 行参数解构；
6. **命名门禁**：零词根重复（如 `queryFormFormData`）、零蛇形驼峰混拼（如 `create_modalOpen`、`onBtn_detailClick`）；
7. **样式与属性唯一性门禁**：同一标签零重复 `class` / `:class` 属性，静态多属性样式已提取为语义类并输出去重后的 `<style>`。

## 7. 变更检查清单

- [ ] 浏览器端 `packages/codegen` 主入口未引入 Node 专属依赖（如 `fs`、`@babel/parser`、`vue/compiler-sfc`）；
- [ ] 表达式提升失败时安全原样回退，绝不抛错；
- [ ] URL 安全校验先于表达式提升执行；
- [ ] 生成脚本满足 7 段式分区与命名规范；
- [ ] 样式提取后 `class` 属性唯一；
- [ ] 相关行为等价测试与导出工程门禁测试已同步更新并通过。
