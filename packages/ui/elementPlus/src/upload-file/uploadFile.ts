import type { UploadFileLike } from '@aigen-designer/hooks';
import type { UploadProps, UploadUserFile } from 'element-plus';

import type { PropType } from 'vue';

import { computed, defineComponent, h, ref, watch } from 'vue';

import { normalizeUploadModelValue } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';
import { getFileNameByUrl } from '@aigen-designer/utils';
import { ElButton, ElMessage, ElUpload } from 'element-plus';

import {
  pickRootAttrs,
  stripInternalWrapperAttrs,
} from '../shared/wrapperAttrs';

export default defineComponent({
  emits: ['update:modelValue', 'change'],
  inheritAttrs: false,
  props: {
    fileList: {
      default: undefined,
      type: Array as PropType<UploadUserFile[]>,
    },
    modelValue: {
      default: '',
      type: [String, Array] as PropType<string | UploadFileLike[]>,
    },
  },
  setup(props, { attrs, emit }) {
    const fileList = ref<UploadUserFile[]>([]);
    let urlString = '';
    watch(
      () => fileList.value,
      (list) => {
        const nextUrl = (list ?? [])
          .filter(
            (file) =>
              (file.status === 'success' ||
                (file.status as string) === 'done') &&
              file.url,
          )
          .map((file) => file.url)
          .join(',');
        const prevUrl = urlString;
        urlString = nextUrl;
        if (prevUrl !== nextUrl) {
          emit('update:modelValue', urlString);
          emit('change', urlString);
        }
      },
      { deep: true },
    );
    let uidSeq = 1;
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
            defaultStatus: 'success',
            getName: getFileNameByUrl,
            makeUid: () => Date.now() + uidSeq++,
          },
        ) as UploadUserFile[];

        urlString = normalized
          .filter(
            (file) =>
              (file.status === 'success' ||
                (file.status as string) === 'done') &&
              file.url,
          )
          .map((file) => file.url)
          .join(',');
        fileList.value = normalized;
      },
      { deep: true, immediate: true },
    );

    // 删除文件
    const handleRemove = (
      _file: UploadUserFile,
      uploadFiles: UploadUserFile[],
    ) => {
      fileList.value = uploadFiles;
    };

    // 上传前处理
    const beforeUpload: UploadProps['beforeUpload'] = (): void => {
      // const isJpgOrPng = file.type === 'image/jpeg' || file.type === 'image/png';
      // if (!isJpgOrPng) {
      //   message.error('您只能上传JPG/PNG文件!');
      // }
      // const isLt2M = file.size / 1024 / 1024 < 2;
      // if (!isLt2M) {
      //   message.error('图片大小超过 2MB!');
      // }
      // return isJpgOrPng && isLt2M;
    };

    const handleSuccess: UploadProps['onSuccess'] = (
      _response,
      _uploadFile,
      uploadFiles,
    ) => {
      fileList.value = uploadFiles.map((file: any) => ({
        ...file,
        url: file.response?.data?.url ?? file.response?.data ?? file.url,
      }));
    };
    const handleError: UploadProps['onError'] = (error) => {
      ElMessage.error('上传失败');
      console.error(error);
    };
    // ts报错先忽略了
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-expect-error
    const getUploadProps = computed<UploadProps>(() => {
      const {
        fileList: _ignoredFileList,
        model: _ignoredModel,
        onChange: _ignoredOnChange,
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
      return {
        ...restAttrs,
        action: pluginManager.global.uploadFile ?? attrs.action,
        beforeUpload:
          (attrs.beforeUpload as UploadProps['beforeUpload']) ?? beforeUpload,
        headers: {
          ...pluginManager.global.axiosConfig?.headers,
          ...(attrs.headers as Record<string, string> | undefined),
        },
        limit: attrs.maxCount ?? attrs.limit,
        onError: handleError,
        onRemove: handleRemove,
        onSuccess: handleSuccess,
        'file-list': fileList.value,
      };
    });

    return () => {
      return h('div', pickRootAttrs(attrs), {
        default: () => [
          h(ElUpload, getUploadProps.value, {
            default: () => [
              h(
                ElButton,
                {},
                {
                  default: () => [
                    h('span', {
                      class:
                        'icon--aigen icon--aigen--cloud-upload-outlined text-lg',
                      style: { 'margin-right': '2px' },
                    }),
                    h('span', null, { default: () => '上传文件' }),
                  ],
                },
              ),
            ],
          }),
        ],
      });
    };
  },
});
