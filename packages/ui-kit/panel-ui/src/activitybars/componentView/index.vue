<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import { computed, ref, watch } from 'vue';

import {
  AigenCollapse,
  AigenCollapsePanel,
  AigenIcon,
  useBindModel,
} from '@aigen-designer/base-ui';
import { useCanvasDrag, useDesignerContext } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';
import {
  debounce,
  findSchemaInfoById,
  generateNewSchema,
} from '@aigen-designer/utils';
import { useStorage } from '@vueuse/core';

const Input = pluginManager.component.get('input');
const { bindModel } = useBindModel('input');
const designer = useDesignerContext();
const revoke = designer.revoke;
const pageSchema = designer.pageSchema;
const groups = pluginManager.component.getComponentSchemaGroups();
const keyword = ref('');
// 搜索关键字（防抖后用于过滤，避免每次按键对组件列表进行过滤计算）
const filterKeyword = ref('');
const activeKeys = useStorage('aigen-component-view-keys', []);

/**
 * 计算组件分类列表
 */
// 输入防抖 150ms 后进入过滤计算
const debouncedSetKeyword = debounce((value: unknown) => {
  filterKeyword.value = value as string;
}, 150);
watch(keyword, (value) => debouncedSetKeyword(value));

const getSchemaTypeList = computed(() => {
  return groups.value
    .map((item) => ({
      ...item,
      list: item.list.filter((item) =>
        item.label?.includes(filterKeyword.value),
      ),
    }))
    .filter((item) => item.list.length > 0);
});

/**
 * 点击添加节点
 */
function handleClick(schema: ComponentSchema) {
  const data = findSchemaInfoById(
    pageSchema.schemas,
    designer.state.selectedNode?.id ?? 'root',
  );
  if (!data) {
    return false;
  }
  let { index, parentSchema, schema: checkedSchema, list } = data;

  const addingConfig = pluginManager.component.getConfigByType(schema.type);
  const selectedConfig = pluginManager.component.getConfigByType(
    checkedSchema.type,
  );
  const isAddingModal = Boolean(addingConfig?.editConstraints?.isModal);
  const isSelectedModal = Boolean(selectedConfig?.editConstraints?.isModal);

  const selectedChildWhitelist =
    selectedConfig?.editConstraints?.childWhitelist;
  const addingParentWhitelist = addingConfig?.editConstraints?.parentWhitelist;
  const canInsertIntoSelected =
    Boolean(checkedSchema.children) &&
    !selectedConfig?.editConstraints?.childImmovable &&
    !(isAddingModal && isSelectedModal) &&
    (!selectedChildWhitelist?.length ||
      selectedChildWhitelist.includes(schema.type)) &&
    (!addingParentWhitelist?.length ||
      addingParentWhitelist.includes(checkedSchema.type));

  // 如果选中元素允许作为目标父容器，则添加到其 children 中；
  // 否则插入到其同级，并校验同级父容器的嵌套白名单
  if (canInsertIntoSelected && checkedSchema.children) {
    list = checkedSchema.children;
    index = checkedSchema.children.length - 1;
  } else {
    const resolvedParent =
      parentSchema && parentSchema.type ? parentSchema : null;
    const parentConfig = resolvedParent
      ? pluginManager.component.getConfigByType(resolvedParent.type)
      : undefined;
    const parentChildWhitelist = parentConfig?.editConstraints?.childWhitelist;
    if (
      parentChildWhitelist?.length &&
      !parentChildWhitelist.includes(schema.type)
    ) {
      return false;
    }
    if (
      addingParentWhitelist?.length &&
      (!resolvedParent?.type ||
        !addingParentWhitelist.includes(resolvedParent.type))
    ) {
      return false;
    }
  }

  const newSchema = generateNewSchema(schema, pageSchema.schemas);

  list.splice(index + 1, 0, newSchema);
  designer.setSelectedNode(newSchema);
  revoke.push('插入组件', true);
}
const canvasDrag = useCanvasDrag();

/**
 * 物料拖拽发起（完全解耦 DOM，直接向全局画布拖拽状态机分发）
 */
function handleDragStart(schema: ComponentSchema, event: DragEvent) {
  if (event.dataTransfer) {
    event.dataTransfer.setData('application/json', JSON.stringify(schema));
    event.dataTransfer.effectAllowed = 'copy';
  }
  canvasDrag.startDrag(
    schema,
    'new',
    event.currentTarget as HTMLElement,
    event,
  );
}

function handleDragEnd() {
  canvasDrag.endDrag();
}
</script>
<template>
  <div class="aigen-component-view flex flex-col">
    <!-- 搜素框 start -->
    <div class="aigen-search-box px-10px">
      <Input
        v-model:[bindModel]="keyword"
        placeholder="搜索组件"
        clearable
        allow-clear
      >
        <template #prefix>
          <AigenIcon
            class="text-$aigen-text-helper"
            name="icon--aigen--search-rounded"
          />
        </template>
      </Input>
    </div>
    <!-- 搜素框 end -->
    <div class="flex flex-1 overflow-auto">
      <!-- 分类选项 start  -->

      <div class="box-border h-full flex-1 overflow-auto">
        <AigenCollapse
          :default-expand-all="!activeKeys.length"
          v-model="activeKeys"
        >
          <AigenCollapsePanel
            v-for="group in getSchemaTypeList"
            :name="group.title"
            :title="group.title"
            :key="group.title"
          >
            <div class="grid grid-cols-[auto_auto] gap-2 px-2 pb-2 pt-1">
              <div
                v-for="item in group.list"
                :key="item.type"
                class="aigen-component-item flex cursor-grab items-center truncate"
                draggable="true"
                @dragstart="handleDragStart(item, $event)"
                @dragend="handleDragEnd"
                @click="handleClick(item)"
              >
                <AigenIcon
                  :name="
                    pluginManager.component.getConfigByType(item.type).icon ??
                    ''
                  "
                />
                <div class="aigen-component-label w-0 flex-1 truncate">
                  {{ item.label }}
                </div>
              </div>
            </div>
          </AigenCollapsePanel>
        </AigenCollapse>
        <div
          v-show="getSchemaTypeList.length === 0"
          class="pt-42px text-center text-gray-400"
        >
          没有查询到的组件
        </div>
      </div>
    </div>
  </div>
</template>
