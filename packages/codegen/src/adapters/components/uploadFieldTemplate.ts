import type { CodegenLang, CodegenTargetUi } from '@aigen-designer/types';

/**
 * 为工程模式生成零 `@aigen-designer` 依赖、可直接编辑的 `src/components/UploadField.vue`
 * 封装逗号分隔 URL 字符串 <-> fileList 双向同步，同时支持文件上传与图片上传。
 */
export function buildUploadFieldComponent(
  targetUi: CodegenTargetUi,
  lang: CodegenLang,
): string {
  const isTs = lang === 'ts';
  const scriptTag = isTs ? '<script setup lang="ts">' : '<script setup>';

  if (targetUi === 'antd') {
    const propsBlock = isTs
      ? `interface UploadItem {
  uid: string;
  name: string;
  status?: 'done' | 'error' | 'removed' | 'uploading';
  url?: string;
  response?: any;
}

const props = withDefaults(
  defineProps<{
    modelValue?: string;
    action?: string;
    mode?: 'file' | 'image';
    maxCount?: number;
    multiple?: boolean;
    disabled?: boolean;
    accept?: string;
    buttonText?: string;
  }>(),
  {
    modelValue: '',
    action: '/api/upload',
    mode: 'file',
    maxCount: 9,
    multiple: false,
    disabled: false,
    accept: '',
    buttonText: '上传文件',
  },
);

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void;
  (e: 'change', value: string): void;
}>();`
      : `const props = defineProps({
  modelValue: { type: String, default: '' },
  action: { type: String, default: '/api/upload' },
  mode: { type: String, default: 'file' },
  maxCount: { type: Number, default: 9 },
  multiple: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  accept: { type: String, default: '' },
  buttonText: { type: String, default: '上传文件' },
});

const emit = defineEmits(['update:modelValue', 'change']);`;

    return `${scriptTag}
import { ref, watch } from 'vue';

${propsBlock}

const fileList = ref${isTs ? '<UploadItem[]>' : ''}([]);

function parseUrls(raw${isTs ? ': string' : ''})${isTs ? ': UploadItem[]' : ''} {
  return String(raw || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean)
    .map((url, idx) => ({
      uid: \`file-\${idx}-\${url}\`,
      name: url.split('/').pop() || url,
      status: 'done'${isTs ? ' as const' : ''},
      url,
    }));
}

function serializeUrls(list${isTs ? ': UploadItem[]' : ''})${isTs ? ': string' : ''} {
  return list
    .filter((item) => item.status === 'done' && item.url)
    .map((item) => item.url)
    .join(',');
}

watch(
  () => props.modelValue,
  (next) => {
    const current = serializeUrls(fileList.value);
    if (next !== current) {
      fileList.value = parseUrls(next || '');
    }
  },
  { immediate: true },
);

function handleChange(info${isTs ? ': { fileList: UploadItem[] }' : ''}) {
  const normalized = (info.fileList || []).map((item) => {
    const resolvedUrl =
      item.url || item.response?.data?.url || item.response?.url || '';
    return resolvedUrl ? { ...item, url: resolvedUrl } : item;
  });
  fileList.value = normalized;
  const serialized = serializeUrls(normalized);
  if (serialized !== (props.modelValue || '')) {
    emit('update:modelValue', serialized);
    emit('change', serialized);
  }
}
</script>

<template>
  <a-upload
    v-model:file-list="fileList"
    :action="action"
    :list-type="mode === 'image' ? 'picture-card' : 'text'"
    :max-count="maxCount"
    :multiple="multiple"
    :disabled="disabled"
    :accept="accept || (mode === 'image' ? 'image/*' : undefined)"
    @change="handleChange"
  >
    <div v-if="mode === 'image'">+ 上传图片</div>
    <a-button v-else :disabled="disabled">{{ buttonText }}</a-button>
  </a-upload>
</template>
`;
  }

  // Element Plus 版本
  const propsBlock = isTs
    ? `interface UploadItem {
  name: string;
  url?: string;
  status?: string;
  response?: any;
}

const props = withDefaults(
  defineProps<{
    modelValue?: string;
    action?: string;
    mode?: 'file' | 'image';
    limit?: number;
    multiple?: boolean;
    disabled?: boolean;
    accept?: string;
    buttonText?: string;
  }>(),
  {
    modelValue: '',
    action: '/api/upload',
    mode: 'file',
    limit: 9,
    multiple: false,
    disabled: false,
    accept: '',
    buttonText: '上传文件',
  },
);

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void;
  (e: 'change', value: string): void;
}>();`
    : `const props = defineProps({
  modelValue: { type: String, default: '' },
  action: { type: String, default: '/api/upload' },
  mode: { type: String, default: 'file' },
  limit: { type: Number, default: 9 },
  multiple: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  accept: { type: String, default: '' },
  buttonText: { type: String, default: '上传文件' },
});

const emit = defineEmits(['update:modelValue', 'change']);`;

  return `${scriptTag}
import { ref, watch } from 'vue';

${propsBlock}

const fileList = ref${isTs ? '<UploadItem[]>' : ''}([]);

function parseUrls(raw${isTs ? ': string' : ''})${isTs ? ': UploadItem[]' : ''} {
  return String(raw || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean)
    .map((url) => ({
      name: url.split('/').pop() || url,
      url,
      status: 'success',
    }));
}

function serializeUrls(list${isTs ? ': UploadItem[]' : ''})${isTs ? ': string' : ''} {
  return list
    .map((item) => item.url || item.response?.data?.url || item.response?.url)
    .filter(Boolean)
    .join(',');
}

watch(
  () => props.modelValue,
  (next) => {
    const current = serializeUrls(fileList.value);
    if (next !== current) {
      fileList.value = parseUrls(next || '');
    }
  },
  { immediate: true },
);

function syncList(nextList${isTs ? ': UploadItem[]' : ''}) {
  fileList.value = nextList;
  const serialized = serializeUrls(nextList);
  if (serialized !== (props.modelValue || '')) {
    emit('update:modelValue', serialized);
    emit('change', serialized);
  }
}

function handleSuccess(_res${isTs ? ': any' : ''}, _file${isTs ? ': any' : ''}, nextList${isTs ? ': UploadItem[]' : ''}) {
  syncList(nextList);
}

function handleRemove(_file${isTs ? ': any' : ''}, nextList${isTs ? ': UploadItem[]' : ''}) {
  syncList(nextList);
}
</script>

<template>
  <el-upload
    v-model:file-list="fileList"
    :action="action"
    :list-type="mode === 'image' ? 'picture-card' : 'text'"
    :limit="limit"
    :multiple="multiple"
    :disabled="disabled"
    :accept="accept || (mode === 'image' ? 'image/*' : undefined)"
    :on-success="handleSuccess"
    :on-remove="handleRemove"
  >
    <span v-if="mode === 'image'">+</span>
    <el-button v-else type="primary" :disabled="disabled">{{ buttonText }}</el-button>
  </el-upload>
</template>
`;
}
