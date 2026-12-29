<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import { AigenBehaviorBadge } from '@aigen-designer/base-ui';

defineOptions({
  name: 'EventBadge',
});

defineProps<{
  schema: ComponentSchema;
}>();
</script>

<template>
  <AigenBehaviorBadge :schema="schema" variant="overlay" />
</template>
