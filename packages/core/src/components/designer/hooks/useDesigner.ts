import type {
  ComponentSchema,
  DesignerProps,
  DesignerState,
  PageSchema,
} from '@aigen-designer/types';

import { reactive, ref, watchEffect } from 'vue';

import { useClipboard } from '@aigen-designer/hooks';
import {
  createPageManager,
  pluginManager,
  useRevoke,
} from '@aigen-designer/manager';
import {
  adaptLegacySchema,
  deepClone,
  deepCompareAndModify,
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
    schemas: [
      {
        id: 'root',
        label: '页面',
        props: {},
        type: 'page',
        children: [],
      },
    ],
    script: `const { defineExpose, find } = aigen;

function test (){
    console.log('test')
}

// 通过defineExpose暴露的函数或者属性
defineExpose({
 test
})`,
  };
}

export function useDesigner(
  props: DesignerProps,
  emit: (event: 'reset', ...args: any[]) => void,
) {
  const ready = ref<boolean>(false);
  const pageManager = createPageManager();
  const pageSchema = pageManager.pageSchema;

  // 实例作用域的内部默认页面数据，避免多实例共享模块级状态互相污染
  let innerDefaultSchema = createDefaultSchema();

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
      innerDefaultSchema = props.defaultSchema;
    } else if (props.formMode) {
      // 切换表单模式默认schema数据
      innerDefaultSchema.schemas = pluginManager.designer.formSchema;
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
    updateFormName();
    // 记录默认组件id
    pageManager.setDefaultComponentIds(innerDefaultSchema.schemas);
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
      pageSchema.schemas,
      (schema) => schema.type === 'form',
    ) as ComponentSchema[];

    if (formSchemas.length === 1) {
      formSchemas[0].props.name = dataTable.tableName;
    }
  }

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
    // 如果未选中节点或选中的是根节点则不执行删除
    if (
      !state.selectedNode?.id ||
      state.selectedNode.id === pageSchema.schemas[0].id
    ) {
      return;
    }

    const data = findSchemaInfoById(pageSchema.schemas, state.selectedNode.id);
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
   * 选中节点
   * @param schema 要选中的组件
   */
  function setSelectedNode(schema?: ComponentSchema) {
    if (!schema) {
      schema = pageSchema.schemas[0];
    }
    if (!schema) return;
    // 如果选中的节点是锁定的，则不执行选中操作
    if (isComponentLocked(schema)) {
      const matched = getMatchedById(
        pageManager.pageSchema.schemas,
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

    // 通过ID查找该组件在页面结构中是否存在
    const selectedSchema = findSchemaById(pageSchema.schemas, schema?.id || '');

    // 获取从根节点到当前节点的路径匹配数组
    state.matched = getMatchedById(
      pageSchema.schemas,
      selectedSchema?.id || '',
    );
    // 更新选中节点状态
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
        pageManager.pageSchema.schemas,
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
      !findSchemaById(pageSchema.schemas, state.hoverNode.id)
    ) {
      state.hoverNode = null;
    }
  }

  /**
   * 重置页面数据为默认数据
   */
  function reset() {
    // 判断数据是否已修改，如果未修改，则取消重置操作
    if (
      deepEqual(pageSchema.schemas, innerDefaultSchema.schemas) &&
      pageSchema.script === innerDefaultSchema.script
    )
      return;

    // 调用 deepCompareAndModify 函数比较并修改
    deepCompareAndModify(pageSchema.schemas, innerDefaultSchema.schemas);
    // 更新 script
    pageSchema.script = innerDefaultSchema.script;
    // 重置联动规则（避免上一页/上一版本的规则残留并作用到新画布）
    pageSchema.reactiveRules = deepClone(
      innerDefaultSchema.reactiveRules ?? [],
    );
    // 默认数据若仍为旧版 FieldLink，升轨为声明式规则（幂等，按 id 去重）
    adaptLegacySchema(pageSchema);
    // 选中根节点
    setSelectedNode(pageSchema.schemas[0]);
    // 页面结构已整体替换，清理可能残留的悬停节点
    state.hoverNode = null;
    revoke.push('重置操作');

    emit('reset', pageSchema);
  }

  /**
   * 初始化页面数据
   */
  function init() {
    // 初始化默认节点
    pageSchema.schemas = deepClone(innerDefaultSchema.schemas);
    // 默认数据若仍为旧版 FieldLink，升轨为声明式规则，保证设计态联动可预览
    adaptLegacySchema(pageSchema);
    // 选中根节点
    setSelectedNode(pageSchema.schemas[0]);
    revoke.push('初始化');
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
