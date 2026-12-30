import type { CodegenLang } from '@aigen-designer/types';

/**
 * 为 Ant Design Vue 工程模式生成零外部依赖、可直接二次编辑的 `src/components/ColorPicker.vue`
 */
export function buildColorPickerComponent(lang: CodegenLang): string {
  const isTs = lang === 'ts';
  const scriptTag = isTs ? '<script setup lang="ts">' : '<script setup>';

  const propsBlock = isTs
    ? `const props = withDefaults(
  defineProps<{
    value?: string;
    disabled?: boolean;
    allowClear?: boolean;
    placeholder?: string;
    presets?: string[];
  }>(),
  {
    value: '',
    disabled: false,
    allowClear: true,
    placeholder: '#1677ff',
    presets: () => [
      '#1677ff',
      '#52c41a',
      '#faad14',
      '#ff4d4f',
      '#722ed1',
      '#13c2c2',
      '#eb2f96',
      '#1f2937',
    ],
  },
);

const emit = defineEmits<{
  (e: 'update:value', val: string): void;
  (e: 'change', val: string): void;
}>();`
    : `const props = defineProps({
  value: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  allowClear: { type: Boolean, default: true },
  placeholder: { type: String, default: '#1677ff' },
  presets: {
    type: Array,
    default: () => [
      '#1677ff',
      '#52c41a',
      '#faad14',
      '#ff4d4f',
      '#722ed1',
      '#13c2c2',
      '#eb2f96',
      '#1f2937',
    ],
  },
});

const emit = defineEmits(['update:value', 'change']);`;

  const handlersBlock = isTs
    ? `function updateColor(next: string) {
  if (props.disabled) return;
  emit('update:value', next);
  emit('change', next);
}

function handleNativeInput(event: Event) {
  const target = event.target as HTMLInputElement | null;
  if (target) updateColor(target.value);
}

function handleTextInput(event: Event) {
  const target = event.target as HTMLInputElement | null;
  if (target) updateColor(target.value.trim());
}`
    : `function updateColor(next) {
  if (props.disabled) return;
  emit('update:value', next);
  emit('change', next);
}

function handleNativeInput(event) {
  if (event && event.target) updateColor(event.target.value);
}

function handleTextInput(event) {
  if (event && event.target) updateColor(event.target.value.trim());
}`;

  return `${scriptTag}
import { computed } from 'vue';

${propsBlock}

const pickerColor = computed(() =>
  /^#[0-9a-fA-F]{6}$/.test(props.value || '') ? props.value : '#1677ff',
);

${handlersBlock}
</script>

<template>
  <div class="color-picker-field" :class="{ 'is-disabled': disabled }">
    <label class="color-picker-field__swatch" :style="{ backgroundColor: value || '#ffffff' }">
      <input
        type="color"
        class="color-picker-field__native"
        :value="pickerColor"
        :disabled="disabled"
        @input="handleNativeInput"
      />
    </label>
    <input
      type="text"
      class="color-picker-field__input"
      :value="value"
      :placeholder="placeholder"
      :disabled="disabled"
      @change="handleTextInput"
    />
    <button
      v-if="allowClear && value && !disabled"
      type="button"
      class="color-picker-field__clear"
      aria-label="清空颜色"
      @click="updateColor('')"
    >
      ×
    </button>
    <div v-if="presets.length > 0" class="color-picker-field__presets">
      <button
        v-for="preset in presets"
        :key="preset"
        type="button"
        class="color-picker-field__dot"
        :style="{ backgroundColor: preset }"
        :disabled="disabled"
        :title="preset"
        @click="updateColor(preset)"
      />
    </div>
  </div>
</template>

<style scoped>
.color-picker-field {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 4px 8px;
  border: 1px solid #d9d9d9;
  border-radius: 6px;
  background: #ffffff;
}
.color-picker-field.is-disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.color-picker-field__swatch {
  position: relative;
  width: 22px;
  height: 22px;
  border-radius: 4px;
  border: 1px solid rgba(0, 0, 0, 0.15);
  overflow: hidden;
  cursor: pointer;
}
.color-picker-field__native {
  position: absolute;
  inset: 0;
  opacity: 0;
  width: 100%;
  height: 100%;
  cursor: pointer;
}
.color-picker-field__input {
  width: 84px;
  border: none;
  outline: none;
  font-size: 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  background: transparent;
}
.color-picker-field__clear {
  border: none;
  background: transparent;
  color: #999;
  cursor: pointer;
  padding: 0 2px;
  line-height: 1;
}
.color-picker-field__presets {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.color-picker-field__dot {
  width: 14px;
  height: 14px;
  border-radius: 3px;
  border: 1px solid rgba(0, 0, 0, 0.12);
  padding: 0;
  cursor: pointer;
}
</style>
`;
}
