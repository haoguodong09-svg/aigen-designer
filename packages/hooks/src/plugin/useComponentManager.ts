import type {
  ActionModel,
  ComponentConfigModel,
  ComponentConfigModelRecords,
  ComponentGroup,
  Components,
  ComponentSchemaGroups,
  ComponentType,
} from '@aigen-designer/types';

import type { AsyncComponentLoader, Component } from 'vue';

import { markRaw, ref } from 'vue';

import { loadAsyncComponent } from '@aigen-designer/utils';

export function useComponentManager() {
  // 基础组件type，切换ui时，可先移除该数组记录的type
  let baseComponentTypes: string[] = [];

  // 组件配置记录字典，key 为组件type，value 为组件配置
  const componentConfigs: ComponentConfigModelRecords = {};

  // 组件分组名称映射，key 为组件原名称，value 为组件分组映射名称
  let componentGroupNameMap: Record<string, string> = {};

  // 组件对象字典，key 为组件type，value 为组件
  const components: Components = {};

  // 保留原始异步 loader 及已解析组件缓存，支持提前预加载与同步直出
  const rawLoaders = new Map<string, AsyncComponentLoader>();
  const resolvedComponents = new Map<string, Component>();
  const inFlightLoads = new Map<string, Promise<Component | null>>();

  const priorities = new Map<string, number>();

  // 组件模式分组，使用 Vue Composition API 的 ref 进行响应式处理
  const componentSchemaGroups = ref<ComponentSchemaGroups>([]);
  // 隐藏的组件列表，存储需要隐藏的组件名称
  let hiddenComponents: string[] = [];
  // 组件分组排序列表(设置之后，按该数组下标排序)
  let sortedGroups: string[] = [
    '基础元素',
    '表单',
    '布局',
    '数据展示',
    '反馈',
    '导航',
    '高级',
    '其他',
  ];

  // 分组重算脏标记与微任务刷新（注册批量化，性能文档 P-W4）：
  // 连续多次 registerComponent / hideComponent / showComponent / setHideComponents /
  // setSortedGroups 等操作只触发一次全量分组重算，而不是每次都全量重算
  let groupsDirty = false;
  let flushScheduled = false;

  /**
   * 将组件分组重算标记为待执行，并在微任务中统一刷新一次。
   * 注意：刷新时机为当前同步代码执行完毕后的微任务，保证 setupAntd/setupPanel
   * 这类同步批量注册场景在组件挂载渲染前完成分组重算。
   */
  function scheduleGroupsRecompute() {
    groupsDirty = true;
    if (flushScheduled) {
      return;
    }
    flushScheduled = true;
    Promise.resolve().then(() => {
      flushScheduled = false;
      if (groupsDirty) {
        groupsDirty = false;
        computedComponentSchemaGroups();
      }
    });
  }

  /**
   * 添加基础组件类型
   * @param baseComponentType 基础组件类型
   */
  function addBaseComponentType(baseComponentType: string) {
    baseComponentTypes.push(baseComponentType);
  }

  /**
   * 清空组件分组名称到映射名称的关系
   */
  function clearComponentGroupNameMap() {
    componentGroupNameMap = {};
  }

  /**
   * 清空组件分组的排序
   */
  function clearSortedGroups() {
    sortedGroups = [];
    scheduleGroupsRecompute();
  }

  /**
   * 记录基础组件类型
   * @param baseTypes 基础组件类型数组
   */
  function setBaseComponentTypes(baseTypes: string[]) {
    baseComponentTypes = baseTypes;
  }

  /**
   * 设置组件分组名称到映射名称的关系
   * @param groupName 组件分组名称
   * @param mapName 映射的名称
   */
  function setComponentGroupNameMap(groupName: string, mapName: string) {
    componentGroupNameMap[groupName] = mapName;
  }

  /**
   * 设置需要隐藏的组件类型数组
   * @param types 组件类型数组
   */
  function setHideComponents(types: string[]) {
    hiddenComponents = types;
    scheduleGroupsRecompute();
  }

  /**
   * 添加组件到插件管理器中
   * @param componentType 组件类型
   * @param component 组件
   * @param priority 组件优先级, 数字越大, 优先级越高
   */
  function addComponent(
    componentType: string,
    component: ComponentType,
    priority = 99,
  ): void {
    const oldPriority = priorities.get(componentType) ?? 99;

    // 如果旧优先级大于新优先级，则直接返回
    if (oldPriority > priority) {
      return;
    }
    priorities.set(componentType, priority);
    inFlightLoads.delete(componentType);

    if (typeof component === 'function') {
      const rawLoader = component as AsyncComponentLoader;
      rawLoaders.set(componentType, rawLoader);
      resolvedComponents.delete(componentType);
      component = loadAsyncComponent(
        () => loadRawComponent(componentType, rawLoader),
        'control',
      );
    } else if (
      component &&
      typeof component === 'object' &&
      (component as { name?: string }).name !== 'AsyncComponentWrapper'
    ) {
      rawLoaders.delete(componentType);
      resolvedComponents.set(componentType, markRaw(component as Component));
    } else {
      rawLoaders.delete(componentType);
      resolvedComponents.delete(componentType);
    }
    // 注册组件
    components[componentType] = component;
  }

  /**
   * 同步获取已解析缓存的组件实例（若仍为异步包装器则返回 null）
   */
  function getResolvedComponent(componentType: string): Component | null {
    const cached = resolvedComponents.get(componentType);
    if (cached) return cached;
    const comp = components[componentType];
    if (
      comp &&
      typeof comp === 'object' &&
      (comp as { name?: string }).name !== 'AsyncComponentWrapper'
    ) {
      const rawComp = markRaw(comp as Component);
      resolvedComponents.set(componentType, rawComp);
      return rawComp;
    }
    return null;
  }

  function loadRawComponent(
    componentType: string,
    loader: AsyncComponentLoader,
  ): Promise<Component> {
    const cached = getResolvedComponent(componentType);
    if (cached) return Promise.resolve(cached);

    let pending = inFlightLoads.get(componentType);
    if (!pending) {
      pending = Promise.resolve(loader())
        .then((mod) => {
          const comp = markRaw(
            ((mod as { default?: Component })?.default ?? mod) as Component,
          );
          if (rawLoaders.get(componentType) === loader) {
            resolvedComponents.set(componentType, comp);
            components[componentType] = comp;
          }
          return comp;
        })
        .finally(() => {
          inFlightLoads.delete(componentType);
        });
      inFlightLoads.set(componentType, pending);
    }
    return pending as Promise<Component>;
  }

  /**
   * 预加载异步组件，解析完成后替换 components 字典引用并缓存，消除 drop 后冷启动等待
   */
  async function preloadComponent(
    componentType: string,
  ): Promise<Component | null> {
    const cached = getResolvedComponent(componentType);
    if (cached) return cached;
    const loader = rawLoaders.get(componentType);
    if (!loader) return null;

    return loadRawComponent(componentType, loader).catch(() => null);
  }

  /**
   * 计算componentSchemaGroups
   */
  function computedComponentSchemaGroups() {
    const componentGroups: ComponentSchemaGroups = [];

    // 遍历组件配置字典的值
    Object.values(componentConfigs).forEach((componentConfig) => {
      // 如果组件的默认模式的类型在隐藏组件列表中，则跳过
      if (hiddenComponents.includes(componentConfig.defaultSchema.type)) {
        // 跳过当前循环，继续下一个组件
        return;
      }

      // 如果组件配置中有分组名
      if (componentConfig.groupName) {
        // 查找当前分组在列表中的索引

        const groupName =
          componentGroupNameMap[componentConfig.groupName] ??
          componentConfig.groupName;

        let groupIndex = componentGroups.findIndex(
          (item) => item.title === groupName,
        );

        // 如果找不到分组，表示该分组还未添加过，需要新建一个分组
        if (groupIndex === -1) {
          // 创建新的分组，并将其添加到分组列表中
          componentGroups.push({
            title: groupName,
            list: [],
          });
          // 获取新添加的分组的索引
          groupIndex = componentGroups.length - 1;
        }

        // 查找当前组件在分组的列表中的索引
        const componentIndex = componentGroups[groupIndex].list.findIndex(
          (item) => item.type === componentConfig.defaultSchema.type,
        );

        // 如果找到相同类型的组件，则更新该组件结构数据
        if (componentIndex === -1) {
          // 否则将新的组件结构数据添加到相应的分组中
          componentGroups[groupIndex].list.push(componentConfig.defaultSchema);
        } else {
          componentGroups[groupIndex].list[componentIndex] =
            componentConfig.defaultSchema;
        }
      }
    });

    // 调整分组排序
    componentGroups.sort((a: ComponentGroup, b: ComponentGroup) => {
      const indexA = sortedGroups.indexOf(a.title);
      const indexB = sortedGroups.indexOf(b.title);
      if (indexA === -1) {
        return 1; // a.title 不在 orderArray 中，排在后面
      }
      if (indexB === -1) {
        return -1; // b.title 不在 orderArray 中，排在前面
      }
      return indexA - indexB; // 按照 orderArray 中的顺序排序
    });

    // 对每个分组内部的组件按照 componentConfig.sort 字段排序
    componentGroups.forEach((group) => {
      group.list.sort((a, b) => {
        const sortA = componentConfigs[a.type]?.sort ?? 1000;
        const sortB = componentConfigs[b.type]?.sort ?? 1000;
        return sortA - sortB;
      });
    });

    componentSchemaGroups.value = componentGroups;
  }

  /**
   * 通过type 查询相应的组件
   * @returns components
   */
  function getComponent(type: string) {
    return components[type];
  }

  /**
   * 获取
   * @param type
   * @returns label
   */
  function getLabel(type: string) {
    return componentConfigs[type]?.defaultSchema.label ?? '';
  }

  /**
   * 获取图标
   * @param type
   * @returns icon
   */
  function getIcon(type: string) {
    return componentConfigs[type]?.icon ?? 'icon--aigen--component';
  }

  /**
   * 获取锁定状态
   * @param type
   * @returns locked
   */
  function getLocked(type: string) {
    return componentConfigs[type]?.editConstraints?.locked;
  }

  /**
   * 通过type获取ComponentConfig
   */
  function getComponentConfigByType(type: string): ComponentConfigModel {
    const componentConfig = componentConfigs[type];
    return componentConfig;
  }

  /**
   * 获取所有插件管理中的所有组件配置
   * @returns componentAttrs
   */
  function getComponentConfigs(): ComponentConfigModelRecords {
    return componentConfigs;
  }

  /**
   * 获取所有插件管理中的所有组件
   * @returns components
   */
  function getComponents(): Components {
    return components;
  }
  /**
   * 按照分组获取componentSchemaGroups 暂时没啥用
   * @returns componentSchemaGroups
   */
  function getComponentSchemaGroups() {
    return componentSchemaGroups;
  }

  /**
   * 添加需要隐藏的组件类型
   * @param {*} type
   */
  function hideComponent(type: string) {
    hiddenComponents.push(type);
    scheduleGroupsRecompute();
  }

  /**
   * 惰性构建组件默认动作配置（setValue / getValue / setAttr），避免批量注册阶段同步生成全部参数表单元数据
   */
  function buildComponentActions(
    componentConfig: ComponentConfigModel,
    initialActions: ActionModel[],
  ): ActionModel[] {
    const actions = [...initialActions];

    // 输入组件增加动作配置（幂等：已存在 setValue/getValue 时不再重复添加）
    if (componentConfig.defaultSchema.input) {
      const hasValueActions = actions.some(
        (item) => item.type === 'setValue' || item.type === 'getValue',
      );
      if (!hasValueActions) {
        actions.unshift(
          {
            argsConfigs: [
              {
                ...componentConfig.defaultSchema,
                field: '0',
                label: '设置数据',
              },
            ],
            description: '设置值',
            type: 'setValue',
          },
          {
            description: '获取值',
            type: 'getValue',
          },
          {
            description: '重置值',
            type: 'reset',
          },
        );
      }
    }

    const componentAttributes = [
      ...(componentConfig.config.attribute || []),
    ].filter(({ field }) => String(field).startsWith('props'));

    if (!actions.some((item) => item.type === 'setAttr')) {
      actions.push({
        argsConfigs: [
          {
            field: '0',
            label: '选择属性',
            props: {
              clearable: true,
              options: componentAttributes.map(({ field, label }) => ({
                label,
                value: String(field).replace('props.', ''),
              })),
              placeholder: '请选择',
            },
            type: 'select',
          },
          ...componentAttributes.map((attribute, index) => {
            const attributeField = String(attribute.field).replace(
              'props.',
              '',
            );
            return {
              field: String(index + 1),
              label: attribute.label || '属性值',
              props: attribute.props,
              show: ({ values }: any) => values['0'] === attributeField,
              type: attribute.type || 'input',
            };
          }),
        ],
        description: '修改属性',
        type: 'setAttr',
      });
    }

    return actions;
  }

  /**
   * 注册组件到插件管理器中
   * @param componentConfig 组件配置
   */
  function registerComponent(componentConfig: ComponentConfigModel): void {
    const type = componentConfig.defaultSchema.type;

    // 幂等注册：同一 type 重复注册时先移除旧记录（组件/配置/优先级一并清理），
    // 避免重复注册导致旧记录残留、动作配置重复累积（修复 4.10）
    if (componentConfigs[type]) {
      removeComponent(type);
    }

    // 添加组件
    addComponent(type, componentConfig.component, componentConfig.priority);

    // 浅拷贝 config 并保留原始 action（若已是惰性 getter 则直接沿用，不触发提前求值）
    const prevConfig = componentConfig.config ?? {};
    const actionDescriptor = Object.getOwnPropertyDescriptor(
      prevConfig,
      'action',
    );
    const nextConfig: ComponentConfigModel['config'] = {};
    for (const key of Object.keys(prevConfig) as Array<
      keyof typeof prevConfig
    >) {
      if (key !== 'action') {
        (nextConfig as Record<string, unknown>)[key] = prevConfig[key];
      }
    }

    if (actionDescriptor?.get) {
      Object.defineProperty(nextConfig, 'action', actionDescriptor);
    } else {
      const initialActions = Array.isArray(prevConfig.action)
        ? [...prevConfig.action]
        : [];
      let cachedActions: ActionModel[] | null = null;
      Object.defineProperty(nextConfig, 'action', {
        configurable: true,
        enumerable: true,
        get() {
          if (!cachedActions) {
            cachedActions = buildComponentActions(
              componentConfig,
              initialActions,
            );
          }
          return cachedActions;
        },
        set(next: ActionModel[] | undefined) {
          cachedActions = next ?? [];
        },
      });
    }
    componentConfig.config = nextConfig;

    // 兼容旧版本的 componentProps
    if (componentConfig.defaultSchema.componentProps) {
      componentConfig.defaultSchema.props =
        componentConfig.defaultSchema.componentProps;
      delete componentConfig.defaultSchema.componentProps;
      console.warn(
        `[Aigen] 注册组件 ${componentConfig.defaultSchema.type} 的 componentProps 属性已被弃用，请使用 props 代替。`,
      );
    }

    // 添加组件配置
    componentConfigs[type] = componentConfig;

    scheduleGroupsRecompute();
  }

  /**
   * 移除已记录的基础组件类型
   */
  function removeBaseComponents() {
    baseComponentTypes.forEach((componentType) => {
      removeComponent(componentType);
    });
    setBaseComponentTypes([]);

    scheduleGroupsRecompute();
  }

  /**
   * 从已记录的基础组件类型中移除特定类型的组件
   * @param componentType 要移除的组件类型
   */
  function removeComponent(componentType: string) {
    // 在数组中查找要移除的组件类型的索引
    delete componentConfigs[componentType];
    delete components[componentType];
    rawLoaders.delete(componentType);
    resolvedComponents.delete(componentType);
    inFlightLoads.delete(componentType);
    // 同步清理优先级记录，避免残留影响重新注册（修复 4.10）
    priorities.delete(componentType);
    // 移除后重算组件分组
    scheduleGroupsRecompute();
  }

  /**
   * 设置组件分组的排序
   * @param groups 包含组名和排序字段的对象数组
   */
  function setSortedGroups(groups: string[]) {
    sortedGroups = groups;
    scheduleGroupsRecompute();
  }

  /**
   * 移除需要隐藏的组件类型
   * @param {*} type
   */
  function showComponent(type: string) {
    hiddenComponents = hiddenComponents.filter((item) => item !== type);
    scheduleGroupsRecompute();
  }

  return {
    addBaseComponentType,
    addComponent,
    baseComponentTypes,
    clearComponentGroupNameMap,
    clearSortedGroups,
    componentConfigs,
    componentGroupNameMap,
    components,
    componentSchemaGroups,
    // 组件获取
    getComponent,
    getComponentConfigByType,
    getComponentConfigs,
    getComponents,
    getComponentSchemaGroups,
    getIcon,
    getLabel,
    getLocked,
    getResolvedComponent,
    hiddenComponents,

    // 组件显示控制
    hideComponent,
    preloadComponent,

    // 组件注册
    registerComponent,
    removeBaseComponents,
    // 组件移除
    removeComponent,

    setBaseComponentTypes,
    setComponentGroupNameMap,

    setHideComponents,
    setSortedGroups,
    showComponent,

    sortedGroups,
  };
}
