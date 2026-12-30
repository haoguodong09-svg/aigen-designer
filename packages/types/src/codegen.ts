import type { ComponentSchema, PageSchema } from './aigen-designer';

export type CodegenTargetUi = 'antd' | 'element-plus';
export type CodegenLang = 'js' | 'ts';
export type CodegenMode = 'project' | 'sfc';
export type CodegenDiagnosticLevel = 'error' | 'info' | 'warning';

export interface CodegenDiagnostic {
  code: string;
  detail?: string;
  filePath?: string;
  level: CodegenDiagnosticLevel;
  message: string;
  nodeId?: string;
  nodeType?: string;
}

export type VirtualFileLanguage =
  | 'css'
  | 'html'
  | 'js'
  | 'json'
  | 'markdown'
  | 'text'
  | 'ts'
  | 'vue';

export type VirtualFileCategory =
  | 'component'
  | 'composable'
  | 'config'
  | 'entry'
  | 'other'
  | 'page'
  | 'style';

export interface VirtualFile {
  category?: VirtualFileCategory;
  fileContent: string;
  fileName: string;
  language?: VirtualFileLanguage;
  path: string;
}

export interface ComponentCodegenHelperApi {
  /** 记录一条编译诊断 */
  addDiagnostic: (diagnostic: CodegenDiagnostic) => void;
  /** 添加静态导入语句 */
  addImport: (
    source: string,
    specifier:
      | string
      | { default?: string; named?: string[]; typeOnly?: boolean },
  ) => void;
  /** 注册一个提取的零外部依赖本地组件（仅工程模式写入虚拟文件，SFC 模式调用方自行降级） */
  addLocalComponent: (componentName: string, file: VirtualFile) => void;
  /** 注册一段具名响应式状态声明 */
  addState: (key: string, code: string) => void;
  /** 注册一段通用脚本语句（按插入点分组去重） */
  addStatement: (key: string, code: string, section?: string) => void;
  /** 编译表达式（JSExpression / Formula）为纯 JS/TS 表达式字符串 */
  compileExpression: (
    val: unknown,
    options?: { inTableCell?: boolean },
  ) => string;
  /** 为节点分配或查询唯一 ref 变量名 */
  ensureNodeRef: (node: ComponentSchema) => string;
  /** 将复杂对象/数组 prop 提升到 script 变量中并返回变量名 */
  hoistValue: (hint: string, value: unknown) => string;
  /** 当前目标语言（ts / js） */
  lang: CodegenLang;
  /** 当前生成模式（sfc / project） */
  mode: CodegenMode;
  /** 渲染节点自身的子节点数组为模板字符串 */
  renderChildren: (
    children?: ComponentSchema[],
    indent?: number,
    scope?: { inTableCell?: boolean },
  ) => string;
  /** 渲染单个子节点为模板字符串 */
  renderNode: (
    child: ComponentSchema,
    indent?: number,
    scope?: { inTableCell?: boolean },
  ) => string;
  /** 编译某个属性值（支持静态值、JSExpression、Formula）为模板属性绑定 */
  serializeProp: (
    propName: string,
    propValue: unknown,
    options?: {
      hoistHint?: string;
      hoistThreshold?: number;
      inTableCell?: boolean;
    },
  ) => string;
  /** 当前目标 UI 框架 */
  targetUi: CodegenTargetUi;
}

export interface ComponentCodegenRenderInput {
  /** 预计算好的派生状态属性（v-if / :disabled / :readonly 等） */
  directiveAttrs: string[];
  /** 已经编译好的通用事件属性字符串列表（如 `@click="handleClick"`） */
  events: string[];
  /** 当前节点所在表单作用域的数据变量名（如 `formData` 或 `userFormData`） */
  formDataVar: string;
  /** 是否处于表格单元格插槽上下文中 */
  inTableCell: boolean;
  /** 原始节点（已做 IR 标准化） */
  node: ComponentSchema;
  /** 节点 ref 属性（如需） */
  refAttr?: string;
  /** 预计算好的样式/类名属性列表 */
  styleAttrs: string[];
  /** 是否应绑定 v-model / 受控单向绑定 */
  vModelBinding?: string;
}

/**
 * 第三方自定义组件出码扩展协议（挂载于 ComponentConfigModel.codegen）
 * 支持声明式配置或完全自定义 render 函数。
 */
export interface ComponentCodegenAdapter {
  /** 可选自定义绑定模型名（覆盖 ComponentConfigModel.bindModel） */
  bindModel?: string;
  /** 可选额外静态导入（如 `{ source: 'my-lib', named: ['MyInput'] }`） */
  imports?: Array<{
    default?: string;
    named?: string[];
    source: string;
  }>;
  /** 可选按需注入到 package.json 的依赖（`{ 'my-lib': '^1.0.0' }`） */
  packages?: Record<string, string>;
  /** 声明式 prop 重命名映射（如 `{ text: 'label' }`） */
  propMap?: Record<string, string>;
  /** 完全自定义模板渲染函数（返回 Vue 模板片段；优先级高于 tag） */
  render?: (
    input: ComponentCodegenRenderInput,
    api: ComponentCodegenHelperApi,
  ) => string;
  /** 目标原生组件标签名（如 `my-custom-input`） */
  tag?: string;
  /** 若组件仅针对特定 UI 框架生效，可指定 targetUi；留空表示通用 */
  targetUi?: CodegenTargetUi;
}

export interface CodegenOptions {
  /** 自定义组件适配器覆盖（键为 ComponentSchema.type） */
  customAdapters?: Record<string, ComponentCodegenAdapter>;
  /** 是否启用 Prettier 异步格式化（默认 true） */
  format?: boolean;
  /** 目标脚本语言（默认 'ts'） */
  lang?: CodegenLang;
  /** 生成模式：'sfc' 单页 SFC | 'project' 完整 Vite 工程（默认 'project'） */
  mode?: CodegenMode;
  /** 页面文件名 / 组件名（PascalCase，默认 'GeneratedPage'） */
  pageName?: string;
  /** 可选传入 pluginManager，用于自动识别 UI 框架与读取自定义组件的 codegen 配置 */
  pluginManager?: unknown;
  /** 工程名称（project 模式写入 package.json，默认 'aigen-generated-app'） */
  projectName?: string;
  /** pageSchema.css 是否启用 scoped（默认 false，保证与设计器 100% 视觉一致） */
  scopedCss?: boolean;
  /** 目标 UI 组件库（缺省时优先从 pluginManager.global.uiLibrary 自动识别，兜底 'element-plus'） */
  targetUi?: CodegenTargetUi;
  /** 插件出错时是否容错继续（默认 true） */
  tolerateError?: boolean;
}

export interface CodegenResult {
  diagnostics: CodegenDiagnostic[];
  entryFile: string;
  files: VirtualFile[];
  meta: {
    componentCount: number;
    formatted: boolean;
    lang: CodegenLang;
    mode: CodegenMode;
    pageName: string;
    scopedCss: boolean;
    targetUi: CodegenTargetUi;
  };
}

export interface CodegenPluginContext {
  addDiagnostic: (diagnostic: CodegenDiagnostic) => void;
  addFile: (file: VirtualFile) => void;
  getFile: (filePath: string) => undefined | VirtualFile;
  getFiles: () => VirtualFile[];
  options: Pick<CodegenOptions, 'customAdapters' | 'pluginManager'> &
    Required<
      Pick<
        CodegenOptions,
        | 'format'
        | 'lang'
        | 'mode'
        | 'pageName'
        | 'projectName'
        | 'scopedCss'
        | 'targetUi'
        | 'tolerateError'
      >
    >;
  removeFile: (filePath: string) => void;
  schema: PageSchema;
  shared: Record<string, unknown>;
}

export interface CodegenPlugin {
  name: string;
  transform?: (ctx: CodegenPluginContext) => Promise<void> | void;
  transformEnd?: (ctx: CodegenPluginContext) => Promise<void> | void;
  transformStart?: (ctx: CodegenPluginContext) => Promise<void> | void;
}
