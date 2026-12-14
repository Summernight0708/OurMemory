<script setup lang="ts">
import { computed } from 'vue'
import type { Tag } from '../types'
import { tagDesign } from '../memories/presentation'

const props = defineProps<{ tag: Tag }>()
const design = computed(() => tagDesign(props.tag))
</script>

<template>
  <span class="memory-tag-label" :style="{ '--tag-color': design.color }">
    <component :is="design.icon" :size="15" aria-hidden="true" />
    <span>{{ tag.name }}</span>
  </span>
</template>

