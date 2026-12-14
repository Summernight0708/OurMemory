<script setup lang="ts">
import { Flower2, Heart, Ribbon } from '@lucide/vue'
import { computed } from 'vue'
import type { Memory, Tag } from '../types'
import { dateLabel, photoPreviewRatio, photoUrl } from '../memories/presentation'
import TagLabel from './TagLabel.vue'
import '../memories/journal.css'

const props = defineProps<{ memory: Memory; tags: Tag[]; from: string }>()
const firstPhoto = computed(() => props.memory.photos[0])
const decoration = computed(() => {
  const value = [...props.memory.id].reduce((sum, char) => sum + char.charCodeAt(0), 0)
  return [
    { icon: Heart, background: '#f8e8ee' }, { icon: Ribbon, background: '#fffaf1' },
    { icon: Flower2, background: '#f8eddf' },
  ][value % 3]!
})
</script>

<template>
  <RouterLink class="memory-card" :style="firstPhoto ? undefined : { backgroundColor: decoration.background }"
    :to="{ path: `/memories/${memory.id}`, query: { from } }">
    <img v-if="firstPhoto" :src="photoUrl(firstPhoto.id)" alt="" :style="{ aspectRatio: photoPreviewRatio(firstPhoto) }" :width="firstPhoto.width"
      :height="firstPhoto.height" loading="lazy" decoding="async">
    <div class="card-text">
      <component :is="decoration.icon" v-if="!firstPhoto" class="card-decoration" :size="21" aria-hidden="true" />
      <h2>{{ memory.title }}</h2>
      <time :datetime="memory.date">{{ dateLabel(memory.date) }}</time>
      <p v-if="!firstPhoto && memory.body" class="card-excerpt">{{ memory.body }}</p>
      <div v-if="tags.length" class="memory-labels">
        <TagLabel v-for="tag in tags" :key="tag.id" :tag="tag" />
      </div>
    </div>
  </RouterLink>
</template>

<style scoped>
.memory-card { display: block; background: var(--paper); border: 1px solid #e7d4d7; border-radius: 9px; overflow: hidden; text-decoration: none; transition: transform 180ms ease, box-shadow 180ms ease; }
.memory-card img { display: block; width: 100%; height: auto; object-fit: cover; object-position: center; background: #f3e4e3; }
.card-text { position: relative; padding: 14px 16px; overflow-wrap: anywhere; }
.card-decoration { position: absolute; inset: 14px 13px auto auto; color: #aa5d77; opacity: .75; }
.card-decoration + h2 { padding-right: 28px; }
.card-text h2 { margin: 0 0 3px; font-size: 1.12rem; }
.card-text :is(h2, .card-excerpt) { font-family: var(--journal-font); }
.card-text time { color: #79525f; font-size: .85rem; }
.card-excerpt { white-space: pre-line; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; margin: 9px 0 0; }
.memory-labels { margin-top: 9px; }
@media (hover: hover) {
  .memory-card:hover { transform: translateY(-3px) scale(1.01); box-shadow: 0 4px 10px #492e3720; }
}
.memory-card:active { transform: scale(.98); }
</style>

