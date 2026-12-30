import type { AsyncComponentLoader, Component, ShallowRef } from 'vue';

import type { ComponentSchema } from './aigen-designer';
import type { ComponentCodegenAdapter } from './codegen';
// 定义 ComponentType 类型
export type ComponentType = AsyncComponentLoader | Component | string;

export interface HeaderActionModel {
  component: ComponentType;
  id: string;
  placement?: 'left' | 'right-action' | 'right-prefix' | 'right-suffix';
  sort?: number;
  title?: string;
  visible?: boolean;
}

export interface DesignerOverlayModel {
  component: ComponentType;
  id: string;
  sort?: number;
  title?: string;
  visible?: boolean;
}

export interface ActivitybarModel {
  component: ComponentType;
  icon: string;
  id: string;
  sort?: number;
  title: string;
  visible?: boolean;
}

export interface RightSidebarModel {
  component: ComponentType;
  icon?: string;
  id: string;
  sort?: number;
  title: string;
  visible?: boolean;
}

export interface ViewsContainersModel {
  activityBars: ShallowRef<ActivitybarModel[]>;
  headerActions?: ShallowRef<HeaderActionModel[]>;
  overlays?: ShallowRef<DesignerOverlayModel[]>;
  rightSidebars: ShallowRef<RightSidebarModel[]>;
}

export type Components = Record<string, ComponentType>;

export interface EventModel {
  /** 业务化命名（人话，事件面板展示用），可选；缺省时回退使用 description */
  businessName?: string;
  /**
   * @deprecated 此属性用于兼容旧版，后期可能会移除，请使用description属性代替。
   */
  describe?: string;
  description: string;

  type: string;
}

export interface ActionModel extends EventModel {
  args?: unknown[];
  argsConfigs?: ComponentSchema[];
  isAsync?: boolean;
  parameters?: import('./aigen-designer').MethodParamSchema[];
  returnType?: 'array' | 'boolean' | 'object' | 'string' | 'void';
}

export interface EditConstraintsModel {
  // 子节点是否固定不可拖动,只控制下一级，可选
  childImmovable?: boolean;
  // 允许直接放入 children 的子组件类型白名单（对标 TinyEngine childWhitelist）
  childWhitelist?: string[];
  // 表单字段是否固定 不添加随机UUID
  fixedField?: boolean;
  // 当前组件是否固定不可拖动，可选
  immovable?: boolean;
  // 是否为内联组件
  inline?: boolean;
  // 是否为模态框/浮层类组件（画布中支持独立展开/收起与大纲唤起）
  isModal?: boolean;
  // 组件锁定，不可编辑，不可选中，不可复制删除
  locked?: boolean;
  // 允许放置该组件的父容器类型白名单（对标 TinyEngine parentWhitelist）
  parentWhitelist?: string[];
  // 非空时保留容器默认 children 的块级落点盒（不退化为 display: contents），防止边缘拖放逃逸
  preserveDropBox?: boolean;
}

export interface SlotConfigModel {
  description?: string;
  label: string;
  params?: string[];
}

export type ComponentDomain =
  | 'action'
  | 'data-display'
  | 'feedback'
  | 'form'
  | 'layout'
  | 'navigation'
  | 'upload';

export type ComponentDataType =
  | 'any'
  | 'boolean'
  | 'color'
  | 'date'
  | 'dateRange'
  | 'datetime'
  | 'file'
  | 'image'
  | 'number'
  | 'option'
  | 'option-multi'
  | 'richtext'
  | 'slider'
  | 'string'
  | 'time';

export interface ComponentAiMetadata {
  aliases?: {
    en?: string[];
    synonyms: string[];
  };
  dataType?: ComponentDataType;
  description: string;
  domain?: ComponentDomain;
  examples?: Array<{
    description: string;
    scenario: string[];
    schema: ComponentSchema;
  }>;
  recommendedDefaults?: Record<string, unknown>;
  relations?: {
    allowedChildren?: string[];
    allowedParents?: string[];
    incompatibleWith?: string[];
    requireChildren?: boolean;
  };
  tags?: string[];
}

export interface ComponentConfigModel {
  // 可选 AI 增强元数据（向后兼容，缺省时由 AI 知识库自动推断）
  ai?: ComponentAiMetadata;
  // 输入表单组件v-model绑定变量名称 默认 modelValue
  bindModel?: string;
  // 可选自定义组件源码直出适配器（向后兼容，供业务/三方组件扩展出码能力）
  codegen?: ComponentCodegenAdapter;
  // 组件
  component: ComponentType;
  // 配置
  config: {
    // 可执行函数
    action?: ActionModel[];
    // 属性编辑列表
    attribute?: ComponentSchema[];
    // 可触发事件
    event?: EventModel[];
    // 组件开放的具名插槽元数据
    slots?: Record<string, SlotConfigModel>;
    // 样式编辑组件列表
    style?: ComponentSchema[];
  };
  // 默认组件结构数据
  defaultSchema: ComponentSchema;
  // 设计编辑约束
  editConstraints?: EditConstraintsModel;
  // 分组名称（组件分组），不设置分组时仅注册，但不会显示在组件列表中，可选
  groupName?: string;
  // 组件图标
  icon?: string;
  // 是否为子表组件
  isSubTable?: boolean;
  // 组件优先级, 默认值99,数字越大, 优先级越高, 优先使用高优先级组件
  priority?: number;
  // 用于组件排序，可选 默认值1000, 值越小，组件越靠前
  sort?: number;
}

export type ComponentConfigModelRecords = Record<string, ComponentConfigModel>;

export interface PublicMethodModel {
  /**
   * @deprecated 此属性用于兼容旧版，后期可能会移除，请使用description属性代替。
   */
  describe?: string;
  description?: string;
  // 公共方法处理函数
  handler: (...args: unknown[]) => unknown;

  /**
   * @deprecated 此属性用于兼容旧版，后期可能会移除，请使用handler属性代替。
   */
  // 已弃用，请使用 handler 代替
  method?: (...args: unknown[]) => unknown;

  /**
   * @deprecated 此属性用于兼容旧版，后期可能会移除，请使用name属性代替。
   */
  methodName?: string;

  name: string;
}

export type PublicMethodsModel = Record<string, PublicMethodModel>;

export interface ComponentGroup {
  list: ComponentSchema[];
  title: string;
}

export type ComponentSchemaGroups = ComponentGroup[];
