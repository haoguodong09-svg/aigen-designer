<script lang="ts" setup>
import type { ComponentSchema, SlotConfigModel } from '@aigen-designer/types';

import type { Ref } from 'vue';

import type { VariableBindModalOptions } from './context';

import {
  computed,
  inject,
  onBeforeUnmount,
  provide,
  ref,
  shallowRef,
  watch,
  watchEffect,
} from 'vue';

import { AigenIcon } from '@aigen-designer/base-ui';
import { useDesignerContext, useTableMeta } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';
import { useClipboard } from '@vueuse/core';

import { ATTR_PANEL_CONTEXT_KEY } from './context';
import AttributeGroup from './modules/AttributeGroup.vue';
import AigenAttributeItem from './modules/attributeItem.vue';
import AttrSwitch from './modules/controls/AttrSwitch.vue';
import { resolvePropertyControl } from './modules/controls/resolvePropertyControl';
import OtherAttrSection from './modules/OtherAttrSection.vue';
import VariableBindModal from './modules/VariableBindModal.vue';

const GROUP_INLINE_ITEM_LIMIT = 6;

interface RenderAttrItem {
  key: string;
  schema: ComponentSchema;
}

interface RenderAttrGroup {
  extraItems: RenderAttrItem[];
  primaryItems: RenderAttrItem[];
  title: string;
  totalCount: number;
}

const designer = useDesignerContext();
const pageSchema = designer.pageSchema;
const searchKeyword = ref('');
const injectedExpanded = inject<null | Ref<boolean>>(
  'aigen-attr-all-expanded',
  null,
);
const allExpanded = injectedExpanded ?? ref(true);

const { copied, copy } = useClipboard();
watchEffect(() => {
  if (copied.value) {
    pluginManager.global.$message.success('节点ID复制成功');
  }
});

const componentConfigs = pluginManager.component.getComponentConfigs();
const selectedNode = computed(() => {
  return designer.state.selectedNode;
});

// 两阶段画布优先调度：同类型节点切换同步复用更新，跨类型切换推迟到下一帧，
// 让画布节点与选框先完成首帧绘制，避免同帧抢占主线程
const renderedNode = shallowRef<ComponentSchema | null | undefined>(
  selectedNode.value,
);
let pendingFrameId: null | number = null;
let pendingTimerId: null | number = null;

// 分片渐进挂载状态：先挂核心首组，其余分组及次要分区延后至后续帧完成
const mountedGroupLimit = ref(1);
let groupMountRafId: null | number = null;
let groupMountTimerId: null | number = null;

function cancelScheduledNodeSwitch() {
  if (
    pendingFrameId !== null &&
    typeof window !== 'undefined' &&
    typeof window.cancelAnimationFrame === 'function'
  ) {
    window.cancelAnimationFrame(pendingFrameId);
    pendingFrameId = null;
  }
  if (pendingTimerId !== null) {
    clearTimeout(pendingTimerId);
    pendingTimerId = null;
  }
}

function cancelGroupMountSchedule() {
  if (
    groupMountRafId !== null &&
    typeof window !== 'undefined' &&
    typeof window.cancelAnimationFrame === 'function'
  ) {
    window.cancelAnimationFrame(groupMountRafId);
    groupMountRafId = null;
  }
  if (groupMountTimerId !== null) {
    clearTimeout(groupMountTimerId);
    groupMountTimerId = null;
  }
}

function scheduleNextFrameOrTick(fn: () => void) {
  if (
    typeof window !== 'undefined' &&
    typeof window.requestAnimationFrame === 'function'
  ) {
    groupMountRafId = window.requestAnimationFrame(() => {
      groupMountRafId = null;
      fn();
    });
  } else {
    groupMountTimerId = setTimeout(() => {
      groupMountTimerId = null;
      fn();
    }, 0) as unknown as number;
  }
}

function scheduleProgressiveGroupMount() {
  cancelGroupMountSchedule();
  mountedGroupLimit.value = 1;

  if (!renderedNode.value) {
    mountedGroupLimit.value = Number.MAX_SAFE_INTEGER;
    return;
  }

  scheduleNextFrameOrTick(() => {
    mountedGroupLimit.value = 2;
    scheduleNextFrameOrTick(() => {
      mountedGroupLimit.value = Number.MAX_SAFE_INTEGER;
    });
  });
}

const expandOverride = ref<boolean | null>(null);

watch(
  () => selectedNode.value,
  (nextNode) => {
    cancelScheduledNodeSwitch();
    if (!nextNode) {
      cancelGroupMountSchedule();
      renderedNode.value = nextNode;
      expandOverride.value = null;
      return;
    }

    const prevType = renderedNode.value?.type;
    if (prevType === nextNode.type) {
      renderedNode.value = nextNode;
      return;
    }

    const commitSwitch = () => {
      pendingFrameId = null;
      pendingTimerId = null;
      renderedNode.value = nextNode;
      expandOverride.value = null;
      scheduleProgressiveGroupMount();
    };

    if (
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function'
    ) {
      // rAF 在当前帧 Paint 之前执行，再切到下一宏任务更新重型属性面板，确保画布先完成首帧绘制
      pendingFrameId = window.requestAnimationFrame(() => {
        pendingFrameId = null;
        pendingTimerId = window.setTimeout(commitSwitch, 0);
      });
    } else {
      pendingTimerId = window.setTimeout(commitSwitch, 0);
    }
  },
);

if (renderedNode.value) {
  scheduleProgressiveGroupMount();
}

watch(allExpanded, (val) => {
  expandOverride.value = val;
});

onBeforeUnmount(() => {
  cancelScheduledNodeSwitch();
  cancelGroupMountSchedule();
});

// 单例变量绑定弹窗：所有属性行共享同一个 Modal，仅点击 >_ 时才按需挂载
const bindModalOpen = ref(false);
const bindModalOptions = shallowRef<null | VariableBindModalOptions>(null);

function openVariableBindModal(options: VariableBindModalOptions) {
  bindModalOptions.value = options;
  bindModalOpen.value = true;
}

const tableMeta = useTableMeta(pluginManager);

// 获取组件属性配置（基于延迟切帧后的 renderedNode，避免与画布首帧竞争）
const componentAttributes = computed(() => {
  const node = renderedNode.value;
  if (!node || !node.type) {
    return [];
  }

  const baseAttributes = componentConfigs[node.type]?.config?.attribute ?? [];
  const allAttributes = [...baseAttributes];

  if (node.id === pageSchema.schemas[0]?.id) {
    allAttributes.push(
      {
        editData: pageSchema,
        field: 'canvas.width',
        label: '画布宽度',
        type: 'AigenInputSize',
      },
      {
        editData: pageSchema,
        field: 'canvas.height',
        label: '画布高度',
        type: 'AigenInputSize',
      },
    );
  }

  return allAttributes;
});

provide(ATTR_PANEL_CONTEXT_KEY, {
  componentAttributes,
  openVariableBindModal,
  tableMeta,
  targetNode: computed(() => renderedNode.value),
});

/**
 * 为属性项分配复用键：
 * 轻量基础控件按分组 + 类型 + 同型出现序号跨组件类型复用，复杂/有草稿态编辑器按组件类型隔离
 */
function buildGroupRenderEntries(
  items: ComponentSchema[],
  grpTitle: string,
  nodeType: string,
): RenderAttrItem[] {
  const typeCounters = new Map<string, number>();

  return items.map((item) => {
    const { isLight } = resolvePropertyControl(item, renderedNode.value);
    if (isLight && item.type) {
      const normalizedType = item.type === 'AigenField' ? 'input' : item.type;
      const idx = typeCounters.get(normalizedType) ?? 0;
      typeCounters.set(normalizedType, idx + 1);
      return {
        key: `${grpTitle}:slot:${normalizedType}:${idx}`,
        schema: item,
      };
    }

    return {
      key: `${nodeType}:${item.field || item.label}`,
      schema: item,
    };
  });
}

/**
 * 按关键字过滤并按 group 分组归类（默认归入 '基础信息'）
 */
const groupedAttributes = computed<RenderAttrGroup[]>(() => {
  const kw = searchKeyword.value.trim().toLowerCase();
  const filtered = kw
    ? componentAttributes.value.filter((item) => {
        const label = (item.label ?? '').toLowerCase();
        const field = (item.field ?? '').toLowerCase();
        return label.includes(kw) || field.includes(kw);
      })
    : componentAttributes.value;

  const groupMap = new Map<string, ComponentSchema[]>();
  for (const item of filtered) {
    const groupTitle = item.group || '基础信息';
    const list = groupMap.get(groupTitle);
    if (list) {
      list.push(item);
    } else {
      groupMap.set(groupTitle, [item]);
    }
  }

  const nodeType = renderedNode.value?.type ?? '';

  return Array.from(groupMap.entries()).map(([title, items]) => {
    const entries = buildGroupRenderEntries(items, title, nodeType);
    const shouldSplit = !kw && entries.length > GROUP_INLINE_ITEM_LIMIT;
    return {
      extraItems: shouldSplit ? entries.slice(GROUP_INLINE_ITEM_LIMIT) : [],
      primaryItems: shouldSplit
        ? entries.slice(0, GROUP_INLINE_ITEM_LIMIT)
        : entries,
      title,
      totalCount: entries.length,
    };
  });
});

const effectiveGroupLimit = computed(() =>
  searchKeyword.value.trim()
    ? Number.MAX_SAFE_INTEGER
    : mountedGroupLimit.value,
);

const visibleGroupedAttributes = computed(() =>
  groupedAttributes.value.slice(0, effectiveGroupLimit.value),
);

const showSecondarySections = computed(
  () =>
    !searchKeyword.value.trim() &&
    effectiveGroupLimit.value > groupedAttributes.value.length,
);

// 获取组件声明的具名插槽配置
const slotConfigs = computed<Record<string, SlotConfigModel>>(() => {
  const node = renderedNode.value;
  if (!node || !node.type) {
    return {};
  }
  return componentConfigs[node.type]?.config?.slots ?? {};
});

const hasSlotConfigs = computed(
  () => Object.keys(slotConfigs.value).length > 0,
);

// 总分组数计入「属性组 + 插槽信息 + 其他」，超过 3 组时默认仅展开前 2 个核心分组
const totalGroupCount = computed(
  () =>
    groupedAttributes.value.length +
    (hasSlotConfigs.value ? 1 : 0) +
    (renderedNode.value ? 1 : 0),
);

const hasManyGroups = computed(() => totalGroupCount.value > 3);

function isGroupExpanded(groupIndex: number): boolean {
  if (searchKeyword.value.trim()) {
    return true;
  }
  if (expandOverride.value !== null) {
    return expandOverride.value;
  }
  if (!allExpanded.value) {
    return false;
  }
  return hasManyGroups.value ? groupIndex < 2 : true;
}

const secondarySectionExpanded = computed(() => {
  if (expandOverride.value !== null) {
    return expandOverride.value;
  }
  if (!allExpanded.value) {
    return false;
  }
  return !hasManyGroups.value;
});

function isSlotEnabled(slotKey: string): boolean {
  const node = renderedNode.value;
  return Boolean(node?.slots && slotKey in node.slots);
}

/**
 * 切换具名插槽启用状态并记录撤销栈
 */
function handleToggleSlot(slotKey: string, enabled: boolean) {
  const node = renderedNode.value;
  if (!node) {
    return;
  }

  if (enabled) {
    if (!node.slots) {
      node.slots = {};
    }
    node.slots[slotKey] = [];
    designer.revoke.push('启用插槽', true);
    return;
  }

  if (node.slots) {
    delete node.slots[slotKey];
    if (Object.keys(node.slots).length === 0) {
      delete node.slots;
    }
  }
  designer.revoke.push('关闭插槽', true);
}
</script>
<template>
  <div class="aigen-attribute-view">
    <!-- 顶部节点ID复制 + 快捷属性筛选 start -->
    <div
      class="aigen-attr-item mb-1 mt-2 flex h-8 cursor-pointer items-center px-3"
    >
      <div
        class="bg-$aigen-secondary rounded-1 h-full flex-1 px-2 leading-8"
        title="点击复制节点 ID"
        @click="copy(selectedNode?.id ?? '')"
      >
        <AigenIcon
          class="aigen-component-icon translate-y-2px mr-1"
          :name="pluginManager.component.getIcon(selectedNode?.type ?? '')"
        />
        {{ selectedNode?.id }}
      </div>
    </div>
    <div class="aigen-attr-search-bar">
      <AigenIcon
        name="icon--aigen--search-rounded"
        class="text-13px shrink-0 opacity-60"
      />
      <input
        v-model="searchKeyword"
        type="text"
        class="aigen-attr-search-input"
        placeholder="筛选属性名称或字段..."
      />
      <AigenIcon
        v-if="searchKeyword"
        name="icon--aigen--minus-rounded"
        class="aigen-attr-search-clear"
        title="清空筛选"
        @click="searchKeyword = ''"
      />
    </div>
    <!-- 顶部节点ID复制 + 快捷属性筛选 end -->
    <!-- 数据表 start -->
    <div
      v-if="tableMeta?.tableRemark && renderedNode?.input"
      class="aigen-attr-item mb-2 flex h-8 cursor-pointer items-center px-3"
    >
      <div class="aigen-attr-label">数据表</div>
      <div class="bg-$aigen-secondary rounded-1 h-full flex-1 px-2 leading-8">
        {{ tableMeta.tableRemark }}
      </div>
    </div>
    <!-- 数据表 end -->
    <AttributeGroup
      v-for="(grp, groupIndex) in visibleGroupedAttributes"
      :key="grp.title"
      :title="grp.title"
      :count="grp.totalCount"
      :extra-count="grp.extraItems.length"
      :default-expanded="isGroupExpanded(groupIndex)"
      :reset-key="renderedNode?.type ?? ''"
    >
      <AigenAttributeItem
        v-for="item in grp.primaryItems"
        :key="item.key"
        :schema="item.schema"
      />
      <template v-if="grp.extraItems.length > 0" #extra>
        <AigenAttributeItem
          v-for="item in grp.extraItems"
          :key="item.key"
          :schema="item.schema"
        />
      </template>
    </AttributeGroup>
    <!-- 插槽信息 start -->
    <AttributeGroup
      v-if="hasSlotConfigs && showSecondarySections"
      title="插槽信息"
      :count="Object.keys(slotConfigs).length"
      :default-expanded="secondarySectionExpanded"
      :reset-key="renderedNode?.type ?? ''"
    >
      <div
        v-for="(slotConfig, slotKey) in slotConfigs"
        :key="slotKey"
        class="aigen-attr-item items-center"
      >
        <div class="aigen-attr-label" :title="slotConfig.description">
          {{ slotConfig.label }}
        </div>
        <div class="aigen-attr-input">
          <AttrSwitch
            :model-value="isSlotEnabled(slotKey)"
            @update:model-value="
              (val: unknown) => handleToggleSlot(slotKey, Boolean(val))
            "
          />
        </div>
      </div>
    </AttributeGroup>
    <!-- 插槽信息 end -->
    <OtherAttrSection
      v-if="showSecondarySections"
      :default-expanded="secondarySectionExpanded"
    />
    <VariableBindModal
      v-if="bindModalOpen && bindModalOptions"
      v-model:open="bindModalOpen"
      :model-value="bindModalOptions.modelValue"
      :field-label="bindModalOptions.fieldLabel"
      :field-name="bindModalOptions.fieldName"
      @confirm="(binding) => bindModalOptions?.onConfirm(binding)"
      @remove="() => bindModalOptions?.onRemove()"
    />
  </div>
</template>
