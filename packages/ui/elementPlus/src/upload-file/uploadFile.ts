import type { UploadProps, UploadUserFile } from 'element-plus';

import { computed, defineComponent, h, ref, watch } from 'vue';

import { pluginManager } from '@aigen-designer/manager';
import { getFileNameByUrl } from '@aigen-designer/utils';
import { ElButton, ElMessage, ElUpload } from 'element-plus';

export default defineComponent({
  emits: ['update:modelValue', 'change'],
  props: {
    modelValue: {
      default: '',
      type: String,
    },
  },
  setup(props, { attrs, emit }) {
    const fileList = ref<UploadUserFile[]>([]);
    let urlString = '';
    watch(
      () => fileList.value,
      (list) => {
        urlString = (list ?? [])
          .filter((file) => file.status === 'success' && file.url)
          .map((file) => file.url)
          .join(',');
        emit('update:modelValue', urlString);
        emit('change', urlString);
      },
    );
    let uidSeq = 1;
    // 处理传递进来的值
    watch(
      () => props.modelValue,
      (modelValue) => {
        // urlString 等于 data 不进行处理
        if (urlString === modelValue) return;

        if (!modelValue) {
          urlString = '';
          fileList.value = [];
          return;
        }

        if (fileList.value !== null) {
          fileList.value = modelValue.split(',').map((url) => ({
            name: getFileNameByUrl(url),
            status: 'success',
            uid: Date.now() + uidSeq++,
            url,
          }));
        }
      },
      { immediate: true },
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
        model: _ignoredModel,
        onChange: _ignoredOnChange,
        'onUpdate:modelValue': _ignoredUpdate,
        ...restAttrs
      } = attrs as Record<string, any>;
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
      return h('div', null, {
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
