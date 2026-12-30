<script lang="ts" setup>
import type { UploadFileLike } from '@aigen-designer/hooks';
import type {
  UploadChangeParam,
  UploadFile,
  UploadProps,
} from 'ant-design-vue';

import { computed, nextTick, ref, useAttrs, watch } from 'vue';

import { normalizeUploadModelValue } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';
import { getUUID } from '@aigen-designer/utils';
import { Form, Image, message, Upload } from 'ant-design-vue';

import {
  pickRootAttrs,
  stripInternalWrapperAttrs,
} from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
});

const props = withDefaults(
  defineProps<{
    fileList?: UploadProps['fileList'];
    maxCount?: number;
    modelValue?: string | UploadFileLike[];
  }>(),
  {
    fileList: undefined,
    maxCount: 99,
    modelValue: '',
  },
);

const emits = defineEmits(['update:modelValue', 'change']);
const formItemContext = Form.useInjectFormItemContext();
const attrs = useAttrs();
const innerFileList = ref<UploadProps['fileList']>([]);
let urlString = '';

const imgUrl = ref('');
const visible = ref(false);
const setVisible = (value: boolean): void => {
  visible.value = value;
};

watch(
  () => innerFileList.value,
  (list, oldList) => {
    const nextUrl = (list ?? [])
      .filter((file) => file.status === 'done' && file.url)
      .map((file) => file.url)
      .join(',');
    if (
      nextUrl === urlString &&
      (oldList?.length ?? 0) === (list?.length ?? 0)
    ) {
      return;
    }
    const prevUrl = urlString;
    urlString = nextUrl;
    if (prevUrl !== nextUrl) {
      emits('update:modelValue', urlString);
      emits('change', urlString);
      formItemContext.onFieldChange();
    }
  },
  { deep: true },
);
// 处理传递进来的值（支持逗号分隔 URL 字符串、对象数组与 fallback fileList）
watch(
  [() => props.modelValue, () => props.fileList],
  ([modelValue, fallbackFileList]) => {
    if (
      typeof modelValue === 'string' &&
      modelValue.trim().length > 0 &&
      urlString === modelValue
    ) {
      return;
    }

    const normalized = normalizeUploadModelValue(
      modelValue,
      fallbackFileList as undefined | UploadFileLike[],
      {
        defaultStatus: 'done',
        getName: (url) => url,
        makeUid: () => getUUID() as string,
      },
    ) as UploadProps['fileList'];

    urlString = (normalized ?? [])
      .filter((file) => file.status === 'done' && file.url)
      .map((file) => file.url)
      .join(',');
    innerFileList.value = normalized;
  },
  { deep: true, immediate: true },
);

function handleUpdate(e: UploadProps['fileList']): void {
  nextTick(() => {
    innerFileList.value = e;
  });
}

function formatUploadError(info: UploadChangeParam): string {
  const err = info.file.error as (Error & { status?: number }) | undefined;
  const resp = info.file.response as
    | undefined
    | { message?: string; msg?: string };
  if (resp?.message || resp?.msg) {
    return `图片上传失败：${resp.message || resp.msg}`;
  }
  if (err?.status) {
    return `图片上传失败（HTTP ${err.status}）：${info.file.name || '图片'}`;
  }
  if (err?.message) {
    return `图片上传失败：${err.message}`;
  }
  return `图片上传失败：${info.file.name || '图片'}（请检查上传接口配置或网络状态）`;
}

// 处理数据结果
const handleChange = (info: UploadChangeParam): void => {
  if (info.file.status === 'uploading') {
    return;
  }

  if (info.file.status === 'done') {
    const url: string | undefined =
      info.file.response?.data?.url ??
      info.file.response?.data ??
      info.file.url;
    if (!url || typeof url !== 'string') {
      // 仅当真实上传响应（response !== undefined）缺少地址时标记为 error；
      // 预填的 status: 'done' 元数据条目保持 'done' 不被篡改。
      if (info.file.response !== undefined) {
        info.file.status = 'error';
        message.error(
          '图片上传失败：接口响应缺少图片地址（期望 data.url 或 data）',
        );
      }
      return;
    }
    info.file.url = url;
    info.file.thumbUrl = url;
    return;
  }

  if (info.file.status === 'error') {
    message.error(formatUploadError(info));
  }
};

// 上传前处理
const beforeUpload = (): boolean | void => {
  const resolvedAction = pluginManager.global.uploadImage ?? attrs.action;
  const resolvedCustomRequest =
    attrs.customRequest ?? pluginManager.global.customUploadRequest;
  if (!resolvedAction && typeof resolvedCustomRequest !== 'function') {
    message.error('未配置图片上传接口地址或 customUploadRequest，无法上传图片');
    return false;
  }
};

const rootAttrs = computed(() => pickRootAttrs(attrs));

const getUploadProps = computed<UploadProps>(() => {
  const {
    customRequest: attrCustomRequest,
    fileList: _ignoredFileList,
    model: _ignoredModel,
    'onUpdate:modelValue': _ignoredUpdate,
    'file-list': _ignoredFileListKebab,
    ...restAttrs
  } = stripInternalWrapperAttrs(attrs, [
    'class',
    'data-aigen-id',
    'id',
    'readonly',
    'style',
  ]);
  const customRequest =
    attrCustomRequest ?? pluginManager.global.customUploadRequest;
  return {
    ...restAttrs,
    accept:
      (attrs.accept as string | undefined) ??
      'image/gif,image/jpeg,image/png,image/webp,image/svg+xml',
    action: pluginManager.global.uploadImage ?? attrs.action,
    beforeUpload:
      (attrs.beforeUpload as UploadProps['beforeUpload']) ?? beforeUpload,
    ...(typeof customRequest === 'function' ? { customRequest } : {}),
    headers: {
      ...pluginManager.global.axiosConfig?.headers,
      ...(attrs.headers as Record<string, string> | undefined),
    },
    onChange: handleChange,
    onPreview: handlePreview,
    'file-list': innerFileList.value,
    'list-type': (attrs['list-type'] ??
      attrs.listType ??
      'picture-card') as UploadProps['listType'],
    'onUpdate:file-list': handleUpdate,
  };
});

/**
 * 预览功能
 * @param {*} e
 */
function handlePreview(e: UploadFile): void {
  if (!e.url) return;
  imgUrl.value = e.url;
  setVisible(true);
}

/**
 * 预览异常处理
 */
function previewError(): void {
  if (!imgUrl.value) return;
  message.error('图片地址无法访问!');
}
</script>

<template>
  <div
    :data-aigen-id="rootAttrs['data-aigen-id']"
    :id="rootAttrs.id"
    :style="rootAttrs.style"
    class="aigen-upload-image"
    :class="[rootAttrs.class]"
  >
    <Upload v-bind="getUploadProps">
      <div v-if="(innerFileList?.length ?? 0) < props.maxCount">
        <span
          class="icon--aigen icon--aigen--cloud-upload-outlined mr-2px text-$aigen-text-main text-lg"
        ></span>
        <div class="ant-upload-text">点击上传</div>
      </div>
    </Upload>
    <Image
      style="display: none"
      :src="imgUrl"
      :preview="{
        visible,
        onVisibleChange: setVisible,
      }"
      @error="previewError"
    />
  </div>
</template>
