<script lang="ts" setup>
defineOptions({ name: 'AiIcon' });

withDefaults(
  defineProps<{
    name: string;
    size?: number | string;
    spin?: boolean;
  }>(),
  {
    size: 14,
    spin: false,
  },
);
</script>

<template>
  <span
    class="icon--ai"
    :class="[`icon--ai--${name}`, { 'ai-icon-spin': spin }]"
    :style="{
      fontSize: typeof size === 'number' ? `${size}px` : size,
    }"
    aria-hidden="true"
  ></span>
</template>
