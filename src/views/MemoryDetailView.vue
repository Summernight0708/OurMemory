<script setup lang="ts">
import { ArrowLeft, Pencil } from '@lucide/vue'
import PhotoSwipe from 'photoswipe'
import 'photoswipe/style.css'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { api } from '../api'
import type { Memory, Tag } from '../types'
import MemoryMasonry from '../components/MemoryMasonry.vue'
import MemoryVideo from '../components/MemoryVideo.vue'
import TagLabel from '../components/TagLabel.vue'
import { updateRememberedReadStatus } from '../memories/listReturn'
import { dateLabel, photoPreviewRatio, photoUrl, returnPath } from '../memories/presentation'
import '../memories/memory.css'
import '../memories/journal.css'

const route = useRoute()
const memory = ref<Memory>()
const tags = ref<Tag[]>([])
const error = ref('')
const back = computed(() => returnPath(route.query.from))
let gallery: PhotoSwipe | undefined
let dismissGallery: (() => void) | undefined
let request: AbortController | undefined

async function load() {
  request?.abort()
  const active = new AbortController()
  request = active
  memory.value = undefined
  error.value = ''
  try {
    const id = encodeURIComponent(String(route.params.id))
    const [record, availableTags] = await Promise.all([
      api<Memory>(`/api/memories/${id}/open`, { method: 'POST', signal: active.signal }),
      api<Tag[]>('/api/tags', { signal: active.signal }),
    ])
    if (active.signal.aborted) return
    updateRememberedReadStatus(record)
    memory.value = record
    tags.value = availableTags.filter(tag => record.tagIds.includes(tag.id))
  } catch (err) {
    if (!active.signal.aborted) error.value = (err as Error).message
  }
}

function openPhoto(event: MouseEvent, index: number) {
  if (!memory.value || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  if (gallery) return
  const origin = event.currentTarget as HTMLElement
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
  const lightbox = new PhotoSwipe({
    dataSource: memory.value.photos.filter(photo => photo.kind !== 'video').map((photo, photoIndex) => ({
      src: photoUrl(photo.id, 'view'), width: photo.width, height: photo.height,
      alt: `${memory.value?.title ?? '回忆'}的第 ${photoIndex + 1} 张照片`,
    })),
    index, bgClickAction: 'close', bgOpacity: .92, returnFocus: true,
    showHideAnimationType: reducedMotion ? 'none' : 'fade',
    showAnimationDuration: reducedMotion ? 0 : 180,
    hideAnimationDuration: reducedMotion ? 0 : 150,
    zoomAnimationDuration: reducedMotion ? 0 : 240,
    closeTitle: '关闭照片', zoomTitle: '缩放照片', arrowPrevTitle: '上一张', arrowNextTitle: '下一张',
  })
  gallery = lightbox
  let opened = false
  let dismissAfterOpening = false
  dismissGallery = () => {
    if (opened) lightbox.close()
    else dismissAfterOpening = true
  }
  const onOpeningKey = (keyboardEvent: KeyboardEvent) => {
    if (opened || keyboardEvent.key !== 'Escape') return
    keyboardEvent.preventDefault()
    keyboardEvent.stopPropagation()
    dismissGallery?.()
  }
  window.addEventListener('keydown', onOpeningKey, true)
  lightbox.on('openingAnimationEnd', () => {
    opened = true
    window.removeEventListener('keydown', onOpeningKey, true)
    if (dismissAfterOpening) queueMicrotask(() => lightbox.close())
  })
  lightbox.on('destroy', () => {
    window.removeEventListener('keydown', onOpeningKey, true)
    gallery = undefined
    dismissGallery = undefined
    if (origin.isConnected) origin.focus({ preventScroll: true })
  })
  lightbox.init()
}

watch(() => route.params.id, () => { void load() }, { immediate: true })
onBeforeUnmount(() => { request?.abort(); dismissGallery?.() })
</script>

<template>
  <main class="page">
    <RouterLink class="memory-action back" :to="back"><ArrowLeft :size="17" />返回</RouterLink>
    <header v-if="memory" class="memory-header">
      <h1>{{ memory.title }}</h1>
      <RouterLink class="memory-action" :to="{ path: `/memories/${memory.id}/edit`, query: { from: back } }">
        <Pencil :size="16" />编辑
      </RouterLink>
    </header>
    <template v-if="memory">
      <time class="memory-muted" :datetime="memory.date">{{ dateLabel(memory.date) }}</time>
      <div v-if="tags.length" class="memory-labels">
        <TagLabel v-for="tag in tags" :key="tag.id" :tag="tag" />
      </div>
      <p v-if="memory.body" class="memory-body">{{ memory.body }}</p>
      <section v-if="memory.photos.length" aria-label="回忆照片" class="memory-photos">
        <MemoryMasonry v-slot="{ item, index }" :items="memory.photos" photos>
          <MemoryVideo v-if="item.kind === 'video'" :video="item" />
          <a v-else class="memory-photo" :href="photoUrl(item.id, 'original')" :aria-label="`放大第 ${index + 1} 张照片`"
            @click="openPhoto($event, memory.photos.slice(0, index).filter(photo => photo.kind !== 'video').length)">
            <img :src="photoUrl(item.id, 'view')" :width="item.width" :height="item.height"
              :style="{ aspectRatio: photoPreviewRatio(item) }" alt="" loading="lazy" decoding="async">
          </a>
        </MemoryMasonry>
      </section>
    </template>
    <p v-else-if="error" class="memory-error" role="alert">{{ error }}
      <button type="button" class="memory-action" @click="load">重试</button>
    </p>
    <p v-else role="status" class="memory-muted">正在打开回忆…</p>
  </main>
</template>

<style scoped>
.back { margin: -6px 0 10px -9px; }
.memory-header { margin-bottom: 4px; }
.memory-header h1, .memory-body { font-family: var(--journal-font); }
.memory-labels { margin-top: 12px; }
.memory-body { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.85; margin: 20px 0; }
.memory-photos { margin-top: 22px; }
.memory-photo { display: block; border-radius: 7px; overflow: hidden; }
.memory-photo img { display: block; width: 100%; height: auto; object-fit: cover; object-position: center; background: #f3e4e3; }
</style>

