<script lang="ts" setup>
import { computed, ref, watch } from 'vue';

import { AigenIcon, AigenTooltip } from '@aigen-designer/base-ui';
import {
  useDesignerContext,
  useLinkMode,
  useStore,
} from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';
import {
  convertKFormData,
  deepCompareAndModify,
  loadAsyncComponent,
  migrateComponentProps,
} from '@aigen-designer/utils';

const AigenPreviewJson = loadAsyncComponent(
  () => import('./previewJson.vue'),
  undefined,
  false,
);

const Select = pluginManager.component.get('select');

const { canvasScale, disabledZoom } = useStore();
const designer = useDesignerContext();
const linkMode = useLinkMode();
const pageSchema = designer.pageSchema;
const revoke = designer.revoke;
const previewJson = ref<null | { handleOpen: () => void }>(null);
const previewJsonMounted = ref(false);
const pendingOpenPreviewJson = ref(false);

watch(previewJson, (instance) => {
  if (
    typeof instance?.handleOpen === 'function' &&
    pendingOpenPreviewJson.value
  ) {
    pendingOpenPreviewJson.value = false;
    instance.handleOpen();
  }
});

const deviceOptions = [
  {
    icon: 'icon--aigen--computer-outline-rounded',
    key: 'desktop',
    title: 'pc',
  },
  {
    icon: 'icon--aigen--tablet-android-outline-rounded',
    key: 'tablet',
    title: '平板',
  },
  {
    icon: 'icon--aigen--phone-iphone-outline-sharp',
    key: 'mobile',
    title: '手机',
  },
];

const actionOptions = computed(() => {
  return [
    {
      icon: 'icon--aigen--code',
      on: handlePreviewJSON,
      title: '查看数据',
    },
    {
      icon: 'icon--aigen--exit-to-app-rounded',
      on: handleOpenFileSelector,
      title: '导入数据',
    },
    {
      icon: 'icon--aigen--trash',
      on: designer.reset,
      title: '清空',
    },
    {
      disabled: revoke.recordList.value.length === 0,
      divider: true,
      icon: 'icon--aigen--undo',
      on: handleUndo,
      title: '撤销',
    },
    {
      disabled: revoke.undoList.value.length === 0,
      icon: 'icon--aigen--redo',
      on: handleRedo,
      title: '重做',
    },
    {
      active: true,
      divider: true,
      icon: 'icon--aigen--account-tree-outline-rounded',
      on: () => linkMode.toggle(),
      title: '关联模式（快捷键 L）',
    },
    {
      divider: true,
      icon: 'icon--aigen--eye',
      on: designer.preview,
      show: () => designer.props.hiddenHeader,
      title: '预览',
    },
    {
      icon: 'icon--aigen--save-outline-rounded',
      on: designer.save,
      show: () => designer.props.hiddenHeader,
      title: '保存',
    },
  ];
});

// 兼容旧数据的映射关系
const legacyModeMap = {
  mobile: 'mobile',
  pad: 'tablet',
  pc: 'desktop',
} as const;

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

// 规范化模式值，将旧模式枚举转换为新模式枚举
function normalizeMode(
  mode: string | undefined,
): 'desktop' | 'mobile' | 'tablet' {
  if (!mode) return 'desktop';

  // 如果是旧模式枚举，转换为新模式枚举
  if (mode in legacyModeMap) {
    return legacyModeMap[mode as keyof typeof legacyModeMap];
  }

  // 如果已经是新模式枚举，直接返回
  if (['desktop', 'mobile', 'tablet'].includes(mode)) {
    return mode as 'desktop' | 'mobile' | 'tablet';
  }

  // 默认返回 desktop
  return 'desktop';
}

const selectedKey = computed({
  get() {
    const currentMode = pageSchema.canvas?.mode;
    return normalizeMode(currentMode);
  },
  set(type: string) {
    designer.handleToggleDeviceMode(type);
    // 展开为新对象后再赋值，避免直接引用共享配置对象造成相互污染
    pageSchema.canvas = {
      ...canvasConfigs[type as keyof typeof canvasConfigs],
    };
  },
});

const fileRef = ref<HTMLInputElement | null>(null);
const canvasScaleComuted = computed({
  get() {
    return `${(canvasScale.value * 100).toFixed(0)}%`;
  },
  set(value) {
    const percentage = Number.parseFloat(value);
    canvasScale.value = percentage / 100;
  },
});

const canvasScaleOptions = [
  {
    label: '60%',
    value: '60%',
  },
  {
    label: '80%',
    value: '80%',
  },
  {
    label: '100%',
    value: '100%',
  },
  {
    label: '120%',
    value: '120%',
  },
  {
    label: '140%',
    value: '140%',
  },
];

function isShow(show: any) {
  // show属性为function类型则执行
  if (typeof show === 'function') {
    return show();
  }

  return true;
}

/**
 * 撤销操作
 */
function handleUndo() {
  revoke.undo();
}

/**
 * 重做操作
 */
function handleRedo() {
  revoke.redo();
}

// 预览数据（按需挂载 JSON 弹窗，避免首屏触发 MonacoEditor 与 Modal）
function handlePreviewJSON() {
  previewJsonMounted.value = true;
  if (typeof previewJson.value?.handleOpen === 'function') {
    previewJson.value.handleOpen();
  } else {
    pendingOpenPreviewJson.value = true;
  }
}

/**
 * 打开文件选择器
 */
function handleOpenFileSelector() {
  fileRef.value?.click();
}

// 选择文件
function handleFileSelected(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  input.value = null as unknown as string;

  // 通过json文件导入
  const reader = new FileReader();
  reader.readAsText(file);
  reader.addEventListener('load', (res) => {
    handleImportData(res.target?.result as string);
  });
}

/**
 * 导入数据
 */
function handleImportData(content?: string) {
  // 导入JSON
  try {
    let schema = JSON.parse(content ?? '');
    if (!schema.schemas) {
      // 兼容 处理kform表单数据
      schema = convertKFormData(schema);
    }

    // 迁移旧的 canvas mode 数据
    if (schema.canvas?.mode) {
      const currentMode = schema.canvas.mode;
      if (currentMode in legacyModeMap) {
        schema.canvas.mode =
          legacyModeMap[currentMode as keyof typeof legacyModeMap];
      }
    }

    // 调用 deepCompareAndModify 函数比较 pageSchema 和传入的 schema，进行修改
    // 迁移旧的 componentProps 数据
    migrateComponentProps(schema);
    deepCompareAndModify(pageSchema, schema);

    designer.handleImported(schema);

    // 选中根节点
    designer.setSelectedNode(pageSchema.schemas[0]);
    // 记录导入数据操作，支持撤销回退（与 designer.setData 的历史记录行为保持一致）
    revoke.push('导入数据');
  } catch (error) {
    console.error(error);
  }
}

/**
 * 设置画布宽高
 * @param type
 */
function handleSetCanvas(type: string) {
  designer.handleToggleDeviceMode(type);
  selectedKey.value = type;
}
</script>
<template>
  <!-- 工具条 start  -->
  <div class="aigen-edit-toolbar flex items-center justify-between px-2">
    <!-- 操作按钮 start  -->
    <div class="flex h-full flex-1 items-center">
      <template v-for="(action, index) in actionOptions" :key="index">
        <div
          v-if="action.divider && isShow(action.show)"
          class="aigen-divider"
        ></div>
        <AigenTooltip :content="action.title">
          <div
            v-if="isShow(action.show)"
            class="aigen-action-item h-90% px-10px flex cursor-pointer items-center text-base"
            :class="{
              disabled: action.disabled,
              'aigen-action-item--active':
                action.active && linkMode.isActive.value,
            }"
            @click="action.on"
          >
            <AigenIcon :name="action.icon" />
          </div>
        </AigenTooltip>
      </template>
    </div>
    <!-- 操作按钮 end  -->

    <input
      v-show="false"
      ref="fileRef"
      type="file"
      accept=".json,.txt"
      @change="handleFileSelected"
    />

    <div class="flex h-full flex-1 items-center justify-end">
      <!-- 缩放操作 start  -->
      <div v-if="!disabledZoom" class="ml-12px flex items-center">
        <div class="pr-8px w-82px cursor-pointer">
          <Select
            v-model:value="canvasScaleComuted"
            :options="canvasScaleOptions"
            size="small"
          />
        </div>
      </div>
      <!-- 缩放操作 end  -->
      <!-- 画布类型切换 start -->
      <div
        class="aigen-device h-28px p-2px flex items-center gap-1 rounded-md border"
      >
        <template v-for="item in deviceOptions" :key="item.key">
          <div
            :title="item.title"
            class="aigen-device-item rounded-$aigen-radius flex h-full cursor-pointer items-center px-1 text-base transition-colors"
            :class="{ checked: item.key === selectedKey }"
            @click="handleSetCanvas(item.key)"
          >
            <AigenIcon :name="item.icon" />
          </div>
        </template>
      </div>
      <!-- 画布类型切换 end -->
    </div>
  </div>
  <AigenPreviewJson v-if="previewJsonMounted" ref="previewJson" />
  <!-- 工具条 end  -->
</template>
<style scoped>
/* 「关联」开关激活态高亮 */
.aigen-action-item--active {
  color: var(--aigen-primary);
  background: var(--aigen-primary-faded);
}
</style>
