<script setup lang="ts" generic="T extends { id: string }">
import { onBeforeUnmount, reactive } from 'vue'

defineProps<{ items: T[]; photos?: boolean }>()
defineSlots<{ default(props: { item: T; index: number }): unknown }>()
const heights = reactive(new Map<string, number>())
const elements = new Map<string, Element>()
const ids = new WeakMap<Element, string>()
const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(entries => {
  for (const { target } of entries) {
    const id = ids.get(target)
    if (id && elements.get(id) === target) heights.set(id, Math.ceil(target.getBoundingClientRect().height) + 16)
  }
})

function observe(id: string, element: unknown) {
  const previous = elements.get(id)
  if (element === previous) return
  if (previous) observer?.unobserve(previous)
  if (element instanceof HTMLElement) {
    elements.set(id, element)
    ids.set(element, id)
    observer?.observe(element)
  } else {
    elements.delete(id)
    heights.delete(id)
  }
}

onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div class="masonry" :class="{ photos, measured: heights.size === items.length && items.length }">
    <div v-for="(item, index) in items" :key="item.id" class="masonry-cell"
      :style="{ '--masonry-span': heights.get(item.id) }">
      <div :ref="element => observe(item.id, element)">
        <slot :item="item" :index="index" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.masonry { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; align-items: start; }
.masonry.measured { row-gap: 0; grid-auto-rows: 1px; grid-auto-flow: row dense; }
.measured > .masonry-cell { grid-row-end: span var(--masonry-span); }
@media (max-width: 870px) { .masonry { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 560px) { .masonry:not(.photos) { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 340px) { .masonry.photos { grid-template-columns: minmax(0, 1fr); } }
</style>

