import type {
  ActionsModel,
  ComponentCodegenAdapter,
  ComponentConfigModel,
  ComponentSchema,
  PageSchema,
  ReactiveRule,
} from '@aigen-designer/types';

import {
  adaptLegacySchema,
  deepClone,
  migrateComponentProps,
} from '@aigen-designer/utils';

import { toCamelCase, UniqueNameAllocator } from './naming';

export interface FormScopeIR {
  /** 表单在脚本中的响应式数据变量名（如 formData 或 userFormData） */
  dataVarName: string;
  /** 表单节点 id */
  formNodeId?: string;
  /** 表单组件的 ref 变量名（仅当实际存在 form 节点时有值） */
  formRefName?: string;
  /** 表单初始数据骨架（含深层点路径如 user.address.city） */
  initialData: Record<string, unknown>;
  /** 表单作用域名称（'default' 或具名表单 name） */
  scopeName: string;
}

export interface ReadyHookIR {
  actions: ActionsModel[];
  nodeId: string;
  scopeName: string;
}

export interface NodeMetaIR {
  field?: string;
  id: string;
  inTableCell: boolean;
  node: ComponentSchema;
  scopeName: string;
}

export interface NormalizedPageIR {
  /** 节点总数 */
  componentCount: number;
  /** 所有被 setAttr 操作的目标节点 ID（需在模板渲染前预分配动态属性对象） */
  dynamicAttrNodeIds: Set<string>;
  /** 页面所有具名表单 + 默认表单作用域 */
  formScopes: Map<string, FormScopeIR>;
  /** 是否存在非 default 的具名表单 */
  hasNamedForms: boolean;
  /** 全树节点元数据映射（按 node.id） */
  nodeById: Map<string, NodeMetaIR>;
  /** 目标字段对应的节点元数据（可能跨作用域重名） */
  nodesByField: Map<string, NodeMetaIR[]>;
  /** 从 pluginManager 读取到的自定义组件 codegen 扩展适配器 */
  pluginAdapters: Record<string, ComponentCodegenAdapter>;
  /** 从 pluginManager 读取到的自定义组件 bindModel 映射 */
  pluginBindModels: Record<string, string>;
  /** 标准化后的响应式联动规则 */
  reactiveRules: ReactiveRule[];
  /** 收集全树的 on.aigenReady 生命周期动作 */
  readyHooks: ReadyHookIR[];
  /** 所有需要通过 ref / usePageContext.registerComponent 注册的节点 ID */
  referencedNodeIds: Set<string>;
  /** 标准化后的 PageSchema 深拷贝 */
  schema: PageSchema;
  /** 全树中实际使用的组件类型集合 */
  usedTypes: Set<string>;
}

function setNestedInitialValue(
  target: Record<string, unknown>,
  fieldPath: string,
  value: unknown,
): void {
  const cleanPath = fieldPath.replace(/-design-mode$/, '').trim();
  if (!cleanPath) return;
  const segments = cleanPath
    .replaceAll(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean);
  if (segments.length === 0) return;

  let cursor: Record<string, unknown> = target;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    const existing = cursor[seg];
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      cursor[seg] = {};
    }
    cursor = cursor[seg] as Record<string, unknown>;
  }
  const last = segments[segments.length - 1];
  if (!(last in cursor) || cursor[last] === undefined) {
    cursor[last] = value;
  }
}

function inferFieldDefaultValue(node: ComponentSchema): unknown {
  const props = node.props ?? {};
  if (props.defaultValue !== undefined) {
    return deepClone(props.defaultValue);
  }
  if (props.defaultChecked !== undefined) {
    return Boolean(props.defaultChecked);
  }
  switch (node.type) {
    case 'cascader': {
      return [];
    }
    case 'checkbox': {
      return [];
    }
    case 'input-number':
    case 'number':
    case 'rate':
    case 'slider': {
      if (props.min === undefined || props.min === null || props.min === '') {
        return 0;
      }
      const minNum = Number(props.min);
      return Number.isFinite(minNum) ? minNum : 0;
    }
    case 'select': {
      return props.multiple ||
        props.mode === 'multiple' ||
        props.mode === 'tags'
        ? []
        : undefined;
    }
    case 'switch': {
      return false;
    }
    case 'upload-file':
    case 'upload-image': {
      return '';
    }
    default: {
      return '';
    }
  }
}

function extractFindTargetsFromCode(code: string): string[] {
  const ids: string[] = [];
  const regex =
    /\b(?:find|findInstance|findAll|findInstanceAll|getComponent)\s*\(\s*['"`]([^'"`]+)['"`]/g;
  for (const match of code.matchAll(regex)) {
    if (match[1]) ids.push(match[1]);
  }
  return ids;
}

function extractSetAttrTargetsFromCode(code: string): string[] {
  const ids = new Set<string>();
  const directRegex =
    /\b(?:find|findInstance|getComponent)\s*\(\s*['"`]([^'"`]+)['"`]\s*\)\s*(?:\?\.|\.)\s*setAttr\s*\(/g;
  for (const match of code.matchAll(directRegex)) {
    if (match[1]) ids.add(match[1]);
  }
  // 兼容经局部变量间接调用：const btn = this.find('x'); btn.setAttr(...)
  if (/\bsetAttr\s*\(/.test(code)) {
    for (const targetId of extractFindTargetsFromCode(code)) {
      ids.add(targetId);
    }
  }
  return [...ids];
}

function isModalLikeType(type: string): boolean {
  return type === 'modal';
}

function stripFormSuffix(scopeName: string): string {
  const camel = toCamelCase(scopeName, 'named');
  const stripped = camel.replace(/form$/i, '');
  return stripped || camel || 'named';
}

function extractPluginMetadata(pluginManager: unknown): {
  adapters: Record<string, ComponentCodegenAdapter>;
  bindModels: Record<string, string>;
} {
  const adapters: Record<string, ComponentCodegenAdapter> = {};
  const bindModels: Record<string, string> = {};
  if (!pluginManager || typeof pluginManager !== 'object') {
    return { adapters, bindModels };
  }
  const compMgr = (
    pluginManager as {
      component?: {
        componentConfigs?: Record<string, ComponentConfigModel>;
        getComponentConfigs?: () => Record<string, ComponentConfigModel>;
      };
    }
  ).component;
  const configs =
    compMgr?.getComponentConfigs?.() ?? compMgr?.componentConfigs ?? {};

  for (const [type, cfg] of Object.entries(configs)) {
    if (!cfg || typeof cfg !== 'object') continue;
    if (cfg.codegen) {
      adapters[type] = cfg.codegen;
    }
    if (cfg.bindModel) {
      bindModels[type] = cfg.bindModel;
    }
  }
  return { adapters, bindModels };
}

/**
 * 将原始 PageSchema 标准化为出码中间表示（NormalizedPageIR）：
 * 1. 复用运行时一致的 migrateComponentProps + adaptLegacySchema（含 links -> reactiveRules 迁移）
 * 2. 提取默认与具名表单作用域，构建点路径字段骨架
 * 3. 静态扫描组件动作、methods 中的 find()、modal/form 等确定需要 ref 注册的节点集合
 * 4. 收集全树 on.aigenReady 钩子
 */
export function normalizePageSchemaToIR(
  rawSchema: PageSchema,
  pluginManager?: unknown,
): NormalizedPageIR {
  const cloned = deepClone(rawSchema ?? { schemas: [] });
  if (!Array.isArray(cloned.schemas)) {
    cloned.schemas = [];
  }

  // 与 builder.vue 运行态预处理 100% 对齐
  migrateComponentProps(cloned, true);
  adaptLegacySchema(cloned);

  const formScopes = new Map<string, FormScopeIR>();
  const scopeNameAllocator = new UniqueNameAllocator([
    'ctx',
    'forms',
    'formData',
    'vars',
    'funcs',
    'state',
    'props',
    'emit',
  ]);

  const ensureFormScope = (
    scopeName: string,
    formNode?: ComponentSchema,
  ): FormScopeIR => {
    const existing = formScopes.get(scopeName);
    if (existing) {
      if (formNode && !existing.formNodeId) {
        existing.formNodeId = formNode.id;
        existing.formRefName = scopeNameAllocator.allocate(
          `${stripFormSuffix(scopeName)}FormRef`,
          'formRef',
        );
      }
      return existing;
    }
    const isDefault = scopeName === 'default';
    const baseName = stripFormSuffix(scopeName);
    const dataVarName = isDefault
      ? 'formData'
      : scopeNameAllocator.allocate(
          `${toCamelCase(baseName)}FormData`,
          'namedFormData',
        );
    const created: FormScopeIR = {
      dataVarName,
      formNodeId: formNode?.id,
      formRefName: formNode
        ? scopeNameAllocator.allocate(
            isDefault ? 'formRef' : `${toCamelCase(baseName)}FormRef`,
            'formRef',
          )
        : undefined,
      initialData: {},
      scopeName,
    };
    formScopes.set(scopeName, created);
    return created;
  };

  // 默认表单作用域始终存在（便于页面无 form 容器时的输入组件与 usePageContext 使用）
  ensureFormScope('default');

  const referencedNodeIds = new Set<string>();
  const dynamicAttrNodeIds = new Set<string>();
  const readyHooks: ReadyHookIR[] = [];
  const nodeById = new Map<string, NodeMetaIR>();
  const nodesByField = new Map<string, NodeMetaIR[]>();
  const usedTypes = new Set<string>();
  let componentCount = 0;
  let autoIdCounter = 0;

  const ensureNodeId = (node: ComponentSchema): string => {
    if (typeof node.id === 'string' && node.id.trim()) {
      return node.id.trim();
    }
    autoIdCounter += 1;
    const generated = `${node.type || 'node'}_${autoIdCounter}`;
    node.id = generated;
    return generated;
  };

  const scanActionsForRefs = (actions?: ActionsModel[]) => {
    if (!Array.isArray(actions)) return;
    for (const act of actions) {
      if (!act || act.enabled === false) continue;
      if (act.type === 'component') {
        const targetId = act.componentId || act.target;
        if (targetId) {
          referencedNodeIds.add(targetId);
          if (act.methodName === 'setAttr') {
            dynamicAttrNodeIds.add(targetId);
          }
        }
      }
    }
  };

  const walkNode = (
    node: ComponentSchema,
    currentScope: string,
    inTableCell: boolean,
  ): void => {
    if (!node || typeof node !== 'object') return;
    const id = ensureNodeId(node);
    const type = String(node.type || 'div');
    componentCount += 1;
    usedTypes.add(type);

    // 剥离设计态遗留的 -design-mode 字段后缀
    if (typeof node.field === 'string' && node.field.endsWith('-design-mode')) {
      node.field = node.field.replace(/-design-mode$/, '');
    }

    let nextScope = currentScope;
    if (type === 'form') {
      const formName =
        String(
          node.props?.name ??
            (node as Record<string, unknown>).name ??
            'default',
        ).trim() || 'default';
      nextScope = formName;
      ensureFormScope(formName, node);
      // 表单始终注册进上下文，确保 this.find(formId/formName).validate()/resetData() 可用
      referencedNodeIds.add(id);
      if (formName !== id) {
        referencedNodeIds.add(formName);
      }
    }

    if (isModalLikeType(type)) {
      // 弹窗往往通过动作或脚本 open()/close() 控制，默认注册
      referencedNodeIds.add(id);
    }

    const meta: NodeMetaIR = {
      field: typeof node.field === 'string' ? node.field : undefined,
      id,
      inTableCell,
      node,
      scopeName: type === 'form' ? nextScope : currentScope,
    };
    nodeById.set(id, meta);

    if (meta.field) {
      const list = nodesByField.get(meta.field) ?? [];
      list.push(meta);
      nodesByField.set(meta.field, list);

      if (node.input && !inTableCell) {
        const formScope = ensureFormScope(currentScope);
        setNestedInitialValue(
          formScope.initialData,
          meta.field,
          inferFieldDefaultValue(node),
        );
      }
    }

    // 收集事件与 aigenReady
    if (node.on && typeof node.on === 'object') {
      for (const [eventName, actions] of Object.entries(node.on)) {
        scanActionsForRefs(actions);
        if (
          eventName === 'aigenReady' &&
          Array.isArray(actions) &&
          actions.length > 0
        ) {
          readyHooks.push({
            actions,
            nodeId: id,
            scopeName: nextScope,
          });
        }
      }
    }

    // 递归子节点
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        walkNode(child, nextScope, inTableCell);
      }
    }

    // 递归具名插槽（表格单元格槽标记 inTableCell = true）
    if (node.slots && typeof node.slots === 'object') {
      const isTableNode = type === 'table' || type === 'tree-table';
      for (const [slotName, slotChildren] of Object.entries(node.slots)) {
        if (slotName === 'node' || slotName === 'edit-node') continue;
        if (!Array.isArray(slotChildren) || slotChildren.length === 0) continue;
        const childInTableCell =
          inTableCell || (isTableNode && slotName.startsWith('cell_'));
        for (const child of slotChildren) {
          walkNode(child, nextScope, childInTableCell);
        }
      }
    }
  };

  for (const root of cloned.schemas) {
    walkNode(root, 'default', false);
  }

  // 扫描 pageSchema.methods 中的 find('xxx') 与 find('xxx').setAttr(...) 调用
  if (cloned.methods && typeof cloned.methods === 'object') {
    for (const def of Object.values(cloned.methods)) {
      if (def && typeof def.value === 'string') {
        for (const targetId of extractFindTargetsFromCode(def.value)) {
          referencedNodeIds.add(targetId);
        }
        for (const targetId of extractSetAttrTargetsFromCode(def.value)) {
          dynamicAttrNodeIds.add(targetId);
        }
      }
    }
  }

  const { adapters: pluginAdapters, bindModels: pluginBindModels } =
    extractPluginMetadata(pluginManager);

  const hasNamedForms = [...formScopes.keys()].some((k) => k !== 'default');

  return {
    componentCount,
    dynamicAttrNodeIds,
    formScopes,
    hasNamedForms,
    nodeById,
    nodesByField,
    pluginAdapters,
    pluginBindModels,
    reactiveRules: Array.isArray(cloned.reactiveRules)
      ? cloned.reactiveRules
      : [],
    readyHooks,
    referencedNodeIds,
    schema: cloned,
    usedTypes,
  };
}
