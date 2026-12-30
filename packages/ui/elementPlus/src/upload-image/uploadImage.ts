import type { UploadProps, UploadUserFile } from 'element-plus';

import { computed, defineComponent, h, ref, watch } from 'vue';

import { pluginManager } from '@aigen-designer/manager';
import { ElImageViewer, ElMessage, ElUpload } from 'element-plus';

import {
  pickRootAttrs,
  stripInternalWrapperAttrs,
} from '../shared/wrapperAttrs';

// 封装上传文件组件
export default defineComponent({
  emits: ['update:modelValue', 'change'],
  inheritAttrs: false,
  props: {
    modelValue: {
      default: '',
      type: String,
    },
  },
  setup(props, { attrs, emit }) {
    const fileList = ref<UploadUserFile[]>([]);
    let urlString = '';

    const imgUrl = ref('');
    const visible = ref(false);
    const setVisible = (value: boolean): void => {
      visible.value = value;
    };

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
        if (fileList.value) {
          fileList.value = modelValue.split(',').map((url) => ({
            name: url,
            status: 'success',
            uid: Date.now() + uidSeq++,
            url,
          }));
        }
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

    /**
     * 预览功能
     */
    const handlePreview: UploadProps['onPreview'] = (uploadFile) => {
      if (!uploadFile.url) return;
      imgUrl.value = uploadFile.url;
      setVisible(true);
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

    // 上传前处理
    const beforeUpload = (): void => {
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
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-expect-error
    const getUploadProps = computed<UploadProps>(() => {
      const {
        model: _ignoredModel,
        onChange: _ignoredOnChange,
        'onUpdate:modelValue': _ignoredUpdate,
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
        accept:
          (attrs.accept as string | undefined) ??
          'image/gif,image/jpeg,image/png,image/webp,image/svg+xml',
        action: pluginManager.global.uploadImage ?? attrs.action,
        beforeUpload:
          (attrs.beforeUpload as UploadProps['beforeUpload']) ?? beforeUpload,
        headers: {
          ...pluginManager.global.axiosConfig?.headers,
          ...(attrs.headers as Record<string, string> | undefined),
        },
        limit: attrs.maxCount ?? attrs.limit,
        onError: handleError,
        onPreview: handlePreview,
        onRemove: handleRemove,
        onSuccess: handleSuccess,
        'file-list': fileList.value,
        'list-type': (attrs['list-type'] ??
          attrs.listType ??
          'picture-card') as UploadProps['listType'],
      };
    });

    return () => {
      const rootAttrs = pickRootAttrs(attrs);
      // const type = attrs.type;
      return h(
        'div',
        {
          ...rootAttrs,
          class: ['aigen-upload-image', rootAttrs.class],
        },
        {
          default: () => [
            h(ElUpload, getUploadProps.value, {
              default: () => [
                h(
                  'div',
                  { style: { 'text-align': 'center' } },
                  {
                    default: () => [
                      h('span', {
                        class:
                          'icon--aigen icon--aigen--cloud-upload-outlined mr-2px text-lg',
                      }),
                      h(
                        'div',
                        { class: 'ant-upload-text' },
                        { default: () => '点击上传' },
                      ),
                    ],
                  },
                ),
              ],
            }),
            (() => {
              if (!visible.value) {
                return;
              }
              return h(ElImageViewer, {
                onClose: () => {
                  setVisible(false);
                },
                urlList: [imgUrl.value],
              });
            })(),
          ],
        },
      );
    };
  },
});
