import type {
  ActivitybarModel,
  DesignerOverlayModel,
  HeaderActionModel,
  RightSidebarModel,
  ViewsContainersModel,
} from '@aigen-designer/types';

import type { AsyncComponentLoader } from 'vue';

import { computed, ref, shallowRef } from 'vue';

import { loadAsyncComponent } from '@aigen-designer/utils';

export type Attr = 'id' | 'title';

export function usePanel() {
  // 视图容器模型，包含活动栏、右侧边栏、顶部操作与浮层扩展点
  const viewsContainers: ViewsContainersModel = {
    activityBars: shallowRef([]), // 活动栏配置列表
    headerActions: shallowRef([]), // 顶部 Header 扩展按钮列表
    overlays: shallowRef([]), // 设计器浮层/弹窗扩展列表
    rightSidebars: shallowRef([]), // 右侧边栏配置列表
  };

  const hiddenActivityBars = ref<string[]>([]); // 隐藏的活动栏配置列表
  const hiddenRightSidebars = ref<string[]>([]); // 隐藏的右侧边栏配置列表
  const hiddenHeaderActions = ref<string[]>([]); // 隐藏的顶部扩展按钮列表
  const hiddenOverlays = ref<string[]>([]); // 隐藏的浮层扩展列表
  const activeActivitybarId = ref<string>('component_view'); // 当前激活的左侧活动栏 ID
  const activityActivateNonce = ref<number>(0); // 每次激活递增，确保面板收起后跳转同一 ID 仍能重新展开
  const activeRightSidebarId = ref<string>('attribute_view'); // 当前激活的右侧边栏 ID
  const rightSidebarActivateNonce = ref<number>(0); // 每次激活递增，确保面板收起后跳转同一 ID 仍能重新展开

  function setActiveActivitybar(id: string): void {
    activeActivitybarId.value = id;
    activityActivateNonce.value += 1;
  }

  function setActiveRightSidebar(id: string): void {
    activeRightSidebarId.value = id;
    rightSidebarActivateNonce.value += 1;
  }

  // 获取未隐藏的活动栏
  const activityBars = computed(() => {
    return viewsContainers.activityBars.value.filter(
      (item) =>
        !(
          hiddenActivityBars.value.includes(item.title) ||
          hiddenActivityBars.value.includes(item.id)
        ),
    );
  });

  // 获取未隐藏的右侧边栏
  const rightSidebars = computed(() => {
    return viewsContainers.rightSidebars.value.filter(
      (item) =>
        !(
          hiddenRightSidebars.value.includes(item.title) ||
          hiddenRightSidebars.value.includes(item.id)
        ),
    );
  });

  // 获取未隐藏的顶部 Header 扩展按钮（按 sort 升序）
  const headerActions = computed(() => {
    return [...(viewsContainers.headerActions?.value ?? [])]
      .filter(
        (item) =>
          item.visible !== false &&
          !hiddenHeaderActions.value.includes(item.id) &&
          !(item.title && hiddenHeaderActions.value.includes(item.title)),
      )
      .sort((a, b) => (a.sort ?? 1000) - (b.sort ?? 1000));
  });

  // 获取未隐藏的设计器浮层扩展（按 sort 升序）
  const overlays = computed(() => {
    return [...(viewsContainers.overlays?.value ?? [])]
      .filter(
        (item) =>
          item.visible !== false &&
          !hiddenOverlays.value.includes(item.id) &&
          !(item.title && hiddenOverlays.value.includes(item.title)),
      )
      .sort((a, b) => (a.sort ?? 1000) - (b.sort ?? 1000));
  });

  /**
   * 注册或更新活动栏（Activitybar）模型。
   * 如果模型中的组件是一个函数，则异步加载该组件。
   * @param activitybar 要注册或更新的活动栏模型
   */
  function registerActivitybar(activitybar: ActivitybarModel): void {
    // 如果组件是一个函数，则异步加载该组件，使用侧栏骨架屏占位
    if (typeof activitybar.component === 'function') {
      activitybar.component = loadAsyncComponent(
        activitybar.component as AsyncComponentLoader,
        'panel',
      );
    }

    // 默认visible为true
    if (activitybar.visible === undefined) {
      activitybar.visible = true;
    }

    // 默认sort设置为1000
    if (activitybar.sort === undefined) {
      activitybar.sort = 1000;
    }

    // 查找活动栏在列表中的索引
    const index = viewsContainers.activityBars.value.findIndex(
      (item) => item.id === activitybar.id,
    );

    // 如果找到相同 id 的活动栏，则更新该活动栏模型
    // 注意：列表为 shallowRef，原地 push/下标赋值不会触发响应式，
    // 必须整体替换 value 才能让运行时注册的活动栏刷新到界面上
    if (index === -1) {
      // 否则将新的活动栏模型添加到活动栏列表中
      viewsContainers.activityBars.value = [
        ...viewsContainers.activityBars.value,
        activitybar,
      ];
    } else {
      const next = [...viewsContainers.activityBars.value];
      next[index] = activitybar;
      viewsContainers.activityBars.value = next;
    }
  }

  /**
   * 注册右侧栏
   */
  function registerRightSidebar(rightSidebar: RightSidebarModel): void {
    if (typeof rightSidebar.component === 'function') {
      rightSidebar.component = loadAsyncComponent(
        rightSidebar.component as AsyncComponentLoader,
        'panel',
      );
    }

    // 默认visible为true
    if (rightSidebar.visible === undefined) {
      rightSidebar.visible = true;
    }

    // 默认sort设置为1000
    if (rightSidebar.sort === undefined) {
      rightSidebar.sort = 1000;
    }

    const index = viewsContainers.rightSidebars.value.findIndex(
      (sidebar) => sidebar.id === rightSidebar.id,
    );

    // 同上：shallowRef 需要整体替换 value 才能触发响应式
    if (index === -1) {
      viewsContainers.rightSidebars.value = [
        ...viewsContainers.rightSidebars.value,
        rightSidebar,
      ];
    } else {
      const next = [...viewsContainers.rightSidebars.value];
      next[index] = rightSidebar;
      viewsContainers.rightSidebars.value = next;
    }
  }

  /**
   * 隐藏活动栏
   * @param value 活动栏的title或id
   */
  function hideActivitybar(value: string) {
    hiddenActivityBars.value.push(value);
  }

  /**
   * 隐藏右侧边栏
   * @param value 右侧边栏的id 或 title
   */
  function hideRightSidebar(value: string) {
    hiddenRightSidebars.value.push(value);
  }

  /**
   * 显示活动栏
   * @param value 活动栏的title或id
   */
  function showActivitybar(value: string) {
    const index = hiddenActivityBars.value.indexOf(value);
    if (index !== -1) {
      hiddenActivityBars.value.splice(index, 1);
    }
  }

  /**
   * 显示右侧边栏
   * @param value 右侧边栏的id 或 title
   */
  function showRightSidebar(value: string) {
    const index = hiddenRightSidebars.value.indexOf(value);
    if (index !== -1) {
      hiddenRightSidebars.value.splice(index, 1);
    }
  }
  /**
   * 注册或更新顶部 Header 操作扩展点
   */
  function registerHeaderAction(action: HeaderActionModel): void {
    const item: HeaderActionModel = {
      placement: 'right-prefix',
      sort: 1000,
      visible: true,
      ...action,
    };
    if (typeof item.component === 'function') {
      item.component = loadAsyncComponent(
        item.component as AsyncComponentLoader,
        undefined,
        false,
      );
    }
    const list = viewsContainers.headerActions?.value ?? [];
    const index = list.findIndex((existing) => existing.id === item.id);
    if (viewsContainers.headerActions) {
      if (index === -1) {
        viewsContainers.headerActions.value = [...list, item];
      } else {
        const next = [...list];
        next[index] = item;
        viewsContainers.headerActions.value = next;
      }
    }
  }

  /**
   * 注册或更新设计器浮层/弹窗扩展点
   */
  function registerOverlay(overlay: DesignerOverlayModel): void {
    const item: DesignerOverlayModel = {
      sort: 1000,
      visible: true,
      ...overlay,
    };
    if (typeof item.component === 'function') {
      item.component = loadAsyncComponent(
        item.component as AsyncComponentLoader,
        undefined,
        false,
      );
    }
    const list = viewsContainers.overlays?.value ?? [];
    const index = list.findIndex((existing) => existing.id === item.id);
    if (viewsContainers.overlays) {
      if (index === -1) {
        viewsContainers.overlays.value = [...list, item];
      } else {
        const next = [...list];
        next[index] = item;
        viewsContainers.overlays.value = next;
      }
    }
  }

  function hideHeaderAction(value: string) {
    if (!hiddenHeaderActions.value.includes(value)) {
      hiddenHeaderActions.value.push(value);
    }
  }

  function showHeaderAction(value: string) {
    const index = hiddenHeaderActions.value.indexOf(value);
    if (index !== -1) {
      hiddenHeaderActions.value.splice(index, 1);
    }
  }

  function hideOverlay(value: string) {
    if (!hiddenOverlays.value.includes(value)) {
      hiddenOverlays.value.push(value);
    }
  }

  function showOverlay(value: string) {
    const index = hiddenOverlays.value.indexOf(value);
    if (index !== -1) {
      hiddenOverlays.value.splice(index, 1);
    }
  }

  return {
    activeActivitybarId,
    activeRightSidebarId,
    activityActivateNonce,
    activityBars,
    headerActions,
    hideActivitybar,
    hideHeaderAction,
    hideOverlay,
    hideRightSidebar,
    overlays,
    registerActivitybar,
    registerHeaderAction,
    registerOverlay,
    registerRightSidebar,
    rightSidebarActivateNonce,
    rightSidebars,
    setActiveActivitybar,
    setActiveRightSidebar,
    showActivitybar,
    showHeaderAction,
    showOverlay,
    showRightSidebar,
    viewsContainers,
  };
}
