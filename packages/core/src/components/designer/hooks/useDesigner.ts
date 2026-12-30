import type {
  ComponentSchema,
  DesignerProps,
  DesignerState,
  PageSchema,
} from '@aigen-designer/types';

import { reactive, ref, watch, watchEffect } from 'vue';

import { useClipboard } from '@aigen-designer/hooks';
import {
  createPageManager,
  pluginManager,
  useRevoke,
} from '@aigen-designer/manager';
import {
  adaptLegacySchema,
  deepClone,
  deepEqual,
  findSchemaById,
  findSchemaInfoById,
  findSchemas,
  getMatchedById,
} from '@aigen-designer/utils';

/**
 * 创建内部默认页面数据
 * @description 每次调用返回全新对象，避免多实例共享模块级可变状态导致互相污染
 */
function createDefaultSchema(): PageSchema {
  return {
    css: '',
    methods: {},
    reactiveRules: [],
    schemas: [
      {
        id: 'root',
        label: '页面',
        props: {},
        type: 'page',
        children: [],
      },
    ],
    vars: {},
  };
}

/**
 * 规范化默认 Schema 副本：补齐缺省字段并升轨旧版 FieldLink，
 * 保证 init()/reset() 后 pageSchema 与 innerDefaultSchema 结构一致，早退判断不会永久失效。
 */
function normalizeDefaultSchema(schema?: PageSchema): PageSchema {
  const source = schema ? deepClone(schema) : createDefaultSchema();
  const normalized: PageSchema = {
    ...source,
    css: source.css ?? '',
    methods: source.methods ?? {},
    reactiveRules: source.reactiveRules ?? [],
    schemas: Array.isArray(source.schemas) ? source.schemas : [],
    vars: source.vars ?? {},
  };
  adaptLegacySchema(normalized);
  return normalized;
}

export function useDesigner(
  props: DesignerProps,
  emit: (event: 'reset', ...args: any[]) => void,
) {
  const ready = ref<boolean>(false);
  const pageManager = createPageManager();
  const pageSchema = pageManager.pageSchema;

  // 实例作用域的内部默认页面数据，避免多实例共享模块级状态互相污染
  let innerDefaultSchema = normalizeDefaultSchema(props.defaultSchema);

  const state = reactive<DesignerState>({
    disabledHover: false,
    hoverNode: null,
    matched: [],
    selectedNode: null,
  });
  const revoke = useRevoke(pageSchema, state, setSelectedNode);

  // 使用封装的clipboard hook
  const { duplicate } = useClipboard(pageSchema, setSelectedNode, (message) =>
    revoke.push(message),
  );

  // 画布配置：与 toolbar.vue 中的定义保持一致（含旧模式兼容项）
  const canvasConfigs: Record<
    'desktop' | 'mobile' | 'pad' | 'pc' | 'tablet',
    { mode?: 'desktop' | 'mobile' | 'tablet'; width?: string }
  > = {
    desktop: {},
    mobile: {
      mode: 'mobile',
      width: '390px',
    },
    // 保留旧配置以兼容旧数据
    pad: {
      mode: 'tablet',
      width: '780px',
    },
    pc: {
      mode: 'desktop',
    },
    tablet: {
      mode: 'tablet',
      width: '780px',
    },
  };

  // 更新初始化数据
  watchEffect(() => {
    // 如果props.defaultSchema有值，则优先使用props.defaultSchema
    if (props.defaultSchema) {
      innerDefaultSchema = normalizeDefaultSchema(props.defaultSchema);
    } else if (props.formMode) {
      // 切换表单模式默认schema数据
      innerDefaultSchema = normalizeDefaultSchema({
        ...innerDefaultSchema,
        schemas: pluginManager.designer.formSchema ?? [],
      });
      pluginManager.component.hide('form');
    }
    if (!props.formMode) {
      pluginManager.component.show('form');
    }
    const canvasMode = props.canvasMode ?? 'desktop';
    // 根据canvasMode设置对应的画布属性
    pageSchema.canvas = {
      mode: canvasMode,
      ...canvasConfigs[canvasMode],
      ...innerDefaultSchema.canvas,
    };
    // 记录默认组件id
    pageManager.setDefaultComponentIds(innerDefaultSchema.schemas ?? []);
  });

  // 设计模式
  pageManager.setDesignMode();

  /**
   * 表单模式下通过数据表更新表单name
   */
  function updateFormName() {
    if (!props.formMode || !props.tableJson) return;

    const dataTable = props.tableJson.find(
      (item) => item.tableType === 'parent',
    );
    if (!dataTable) return;

    const formSchemas = findSchemas(
      pageSchema.schemas ?? [],
      (schema) => schema.type === 'form',
    ) as ComponentSchema[];

    if (formSchemas.length === 1) {
      formSchemas[0].props.name = dataTable.tableName;
    }
  }

  // 独立监听表单模式相关数据更新表单 name，避免在画布 watchEffect 中隐式读取
  // pageSchema.schemas 导致 reset() 触发 watchEffect 重跑并把 canvasMode 覆写回 props.canvasMode
  watch(
    [() => props.formMode, () => props.tableJson, () => pageSchema.schemas],
    () => {
      updateFormName();
    },
    { deep: true, immediate: true },
  );

  /**
   * 复制并立即粘贴节点（复制当前节点）
   */
  function handleDuplicate() {
    return duplicate(state.selectedNode?.id);
  }

  /**
   * 删除元素
   */
  function handleDelete() {
    const schemas = pageSchema.schemas ?? [];
    // 如果未选中节点或选中的是根节点则不执行删除
    if (!state.selectedNode?.id || state.selectedNode.id === schemas[0]?.id) {
      return;
    }

    const data = findSchemaInfoById(schemas, state.selectedNode.id);
    if (!data) return false;

    let { index, list } = data;
    list.splice(index, 1);

    if (index === list.length) {
      index--;
    }

    setSelectedNode(list[index]);
    revoke.push('删除组件');
    // 被删节点可能仍是当前悬停节点，立即清理避免悬停虚线框残留
    clearHoverNode();
  }

  /**
   * 选中节点（单遍 getMatchedById 查找并同步回溯未锁定节点，避免多遍树遍历）
   * @param schema 要选中的组件
   */
  function setSelectedNode(schema?: ComponentSchema) {
    const schemas = pageSchema.schemas ?? [];
    if (!schema) {
      schema = schemas[0];
    }
    if (!schema) {
      state.matched = [];
      state.selectedNode = null;
      state.hoverNode = null;
      return;
    }

    let matched = getMatchedById(schemas, schema.id || '');
    let selectedSchema = matched[matched.length - 1];

    // 如果选中的节点是锁定的，沿着同一 matched 路径向上回溯未锁定节点
    if (selectedSchema && isComponentLocked(selectedSchema)) {
      for (let i = matched.length - 2; i >= 0; i--) {
        if (!isComponentLocked(matched[i])) {
          matched = matched.slice(0, i + 1);
          selectedSchema = matched[i];
          break;
        }
      }
    }

    if (!selectedSchema) {
      state.matched = [];
      state.selectedNode = null;
      return;
    }

    state.matched = matched;
    state.selectedNode = selectedSchema;
  }

  /**
   * 检查组件是否锁定
   * @param schema
   */
  function isComponentLocked(schema: ComponentSchema) {
    // 判断组件是否锁定
    return (
      schema.status?.lock || pluginManager.component.getLocked(schema.type)
    );
  }

  /**
   * 设置悬停节点
   * @param schema 悬停的组件模式
   */
  function setHoverNode(schema: ComponentSchema | null = null) {
    if (!schema || state.disabledHover) {
      state.hoverNode = null;
      return false;
    }
    // 如果选中的节点是锁定的，则不执行选中操作
    if (isComponentLocked(schema)) {
      const matched = getMatchedById(
        pageManager.pageSchema.schemas ?? [],
        schema?.id || '',
      );
      // 排除最后一个节点
      const lastIndex = matched.length - 2;

      // 倒序查找符合条件的节点，排除最后一个节点
      for (let i = lastIndex; i >= 0; i--) {
        if (!isComponentLocked(matched[i])) {
          schema = matched[i];
          break;
        }
      }
    }

    if (schema?.id === state.hoverNode?.id) {
      return false;
    }

    state.hoverNode = schema;
  }

  /**
   * 清理悬停节点：悬停节点已从页面结构移除时置空，
   * 避免删除/剪切/撤销重做后画布悬停虚线框残留
   */
  function clearHoverNode() {
    if (
      state.hoverNode?.id &&
      !findSchemaById(pageSchema.schemas ?? [], state.hoverNode.id)
    ) {
      state.hoverNode = null;
    }
  }

  /**
   * 重置页面数据为默认数据
   */
  function reset() {
    const defaultSchemas = innerDefaultSchema.schemas ?? [];
    const defaultMethods = innerDefaultSchema.methods ?? {};
    const defaultVars = innerDefaultSchema.vars ?? {};
    const defaultReactiveRules = innerDefaultSchema.reactiveRules ?? [];
    const defaultCss = innerDefaultSchema.css ?? '';

    // Schema 与运行态都干净时才早退；仅运行态脏（交互演练/ setVar / setAttr 等）
    // 时仍需清理运行态，否则脏数据会残留
    const isSchemaClean =
      deepEqual(pageSchema.schemas, defaultSchemas) &&
      deepEqual(pageSchema.methods ?? {}, defaultMethods) &&
      deepEqual(pageSchema.vars ?? {}, defaultVars) &&
      deepEqual(pageSchema.reactiveRules ?? [], defaultReactiveRules) &&
      (pageSchema.css ?? '') === defaultCss;
    if (isSchemaClean && !pageManager.hasDirtyRuntimeState()) {
      return;
    }

    // 清空前先同步落链挂起防抖窗口内的最后编辑，确保撤销能回到清空前一刻
    if (isSchemaClean) {
      // 仅运行态脏：直接清理运行态并按当前默认 Schema 重新同步
      pageManager.resetRuntimeState();
    } else {
      revoke.flush();
      // 统一清理全部运行态表单数据、规则引擎缓存、事件总线、待决操作与变量访问器
      pageManager.resetRuntimeState();
      // 深拷贝重置组件树，避免共享默认 schema 引用被后续编辑反向污染
      pageSchema.schemas = deepClone(defaultSchemas);
      // 重置页面 JS 方法表、状态变量、联动规则与全局 CSS
      pageSchema.methods = deepClone(defaultMethods);
      pageSchema.vars = deepClone(defaultVars);
      pageSchema.reactiveRules = deepClone(defaultReactiveRules);
      pageSchema.css = defaultCss;
      // 默认数据若仍为旧版 FieldLink，升轨为声明式规则（幂等，按 id 去重）
      adaptLegacySchema(pageSchema);
    }
    // 同步刷新运行态：方法表、状态变量（含访问器清理）与联动规则派生状态；
    // 内部记录已同步快照，避免排队的延迟 watch 重复执行或覆盖后续 setVar
    pageManager.syncSchemaRuntime(pageSchema);
    // 选中根节点
    setSelectedNode(pageSchema.schemas?.[0]);
    // 页面结构已整体替换，清理可能残留的悬停节点
    state.hoverNode = null;
    if (!isSchemaClean) {
      // 破坏性整页清空跳过防抖立即同步写入历史链，确保撤销可完整恢复
      revoke.push('重置操作', true);
    }

    emit('reset', pageSchema);
  }

  /**
   * 初始化页面数据
   */
  function init() {
    const defaultSchemas = innerDefaultSchema.schemas ?? [];
    // 初始化默认节点、方法表、状态变量、联动规则与全局 CSS
    pageSchema.schemas = deepClone(defaultSchemas);
    pageSchema.methods = deepClone(innerDefaultSchema.methods ?? {});
    pageSchema.vars = deepClone(innerDefaultSchema.vars ?? {});
    pageSchema.reactiveRules = deepClone(
      innerDefaultSchema.reactiveRules ?? [],
    );
    pageSchema.css = innerDefaultSchema.css ?? '';
    // 默认数据若仍为旧版 FieldLink，升轨为声明式规则，保证设计态联动可预览
    adaptLegacySchema(pageSchema);
    // 同步刷新运行态并记录已同步快照，抑制同 tick 排队的延迟 watch 重复执行
    pageManager.syncSchemaRuntime(pageSchema);
    // 选中根节点
    setSelectedNode(pageSchema.schemas?.[0]);
    // 初始化立即同步落基线快照，避免 200ms 防抖窗口内 reset 导致基线丢失
    revoke.push('初始化', true);
  }

  init();

  return {
    clearHoverNode,
    handleDelete,
    handleDuplicate,
    pageManager,
    pageSchema,
    ready,
    reset,
    revoke,
    setHoverNode,
    setSelectedNode,
    state,
  };
}
