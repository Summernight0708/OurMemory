<script setup lang="ts">
import { CalendarDays, Plus, Search } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { api } from '../api'
import type { Memory, Tag } from '../types'
import MemoryCard from '../components/MemoryCard.vue'
import MemoryMasonry from '../components/MemoryMasonry.vue'
import TagPicker from '../components/TagPicker.vue'
import { rememberList, takeList, type MemoryPage } from '../memories/listReturn'
import '../memories/memory.css'

const route = useRoute()
const router = useRouter()
const rawParam = (key: string) => typeof route.query[key] === 'string' ? route.query[key] : undefined
const search = ref(rawParam('q') ?? '')
const date = computed({
  get: () => rawParam('date') ?? '',
  set: value => { void router.replace({ query: { ...route.query, date: value || undefined } }) },
})
const selected = computed({
  get: () => rawParam('tags')?.split(',').filter(Boolean) ?? [],
  set: value => { void router.replace({ query: { ...route.query, tags: value.join(',') || undefined } }) },
})
const filters = computed(() => {
  const params = new URLSearchParams()
  for (const key of ['q', 'date', 'tags']) {
    const value = rawParam(key)
    if (value) params.set(key, value)
  }
  return params.toString()
})
const memories = ref<Memory[]>([])
const tags = ref<Tag[]>([])
const tagError = ref('')
const error = ref('')
const loading = ref(false)
const cursor = ref<string | null>(null)
const marker = ref<HTMLElement | null>(null)
const creationPath = computed(() => ({
  path: '/memories/new', query: { date: date.value || undefined, from: route.fullPath },
}))
let request: AbortController | undefined
let observer: IntersectionObserver | undefined
let debounce: ReturnType<typeof setTimeout> | undefined
let restoreScroll: number | undefined

function searchSoon() {
  clearTimeout(debounce)
  debounce = setTimeout(() => {
    const q = search.value.trim()
    if (q !== (rawParam('q') ?? '')) void router.replace({ query: { ...route.query, q: q || undefined } })
  }, 275)
}

function reset() {
  clearTimeout(debounce)
  search.value = ''
  void router.replace({ path: '/memories' })
}

async function loadTags() {
  tagError.value = ''
  try { tags.value = await api<Tag[]>('/api/tags') }
  catch (err) { tagError.value = (err as Error).message }
}

async function load(append = false) {
  if (append && (loading.value || !cursor.value)) return
  request?.abort()
  const active = new AbortController()
  request = active
  loading.value = true
  error.value = ''
  const params = new URLSearchParams(filters.value)
  if (append && cursor.value) params.set('cursor', cursor.value)
  if (!append) {
    memories.value = []
    cursor.value = null
  }
  try {
    const page = await api<MemoryPage>(`/api/memories?${params}`, { signal: active.signal })
    if (active.signal.aborted) return
    memories.value = append ? [...memories.value, ...page.items] : page.items
    cursor.value = page.nextCursor
  } catch (err) {
    if (!active.signal.aborted) error.value = (err as Error).message
  } finally {
    if (request === active) {
      loading.value = false
      await nextTick()
      if (restoreScroll !== undefined && !error.value) {
        const wanted = restoreScroll
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (active.signal.aborted || restoreScroll !== wanted) return
          window.scrollTo(0, wanted)
          if (window.scrollY + 1 >= wanted || !cursor.value) restoreScroll = undefined
          else void load(true)
        }))
        return
      }
      if (!error.value && cursor.value && marker.value
        && marker.value.getBoundingClientRect().top < window.innerHeight + 200 && !active.signal.aborted) {
        void load(true)
      }
    }
  }
}

watch(() => rawParam('q'), q => { if ((q ?? '') !== search.value.trim()) search.value = q ?? '' })
watch(filters, () => {
  restoreScroll = undefined
  void load()
})

onMounted(async () => {
  void loadTags()
  const saved = takeList(filters.value)
  if (saved && !saved.outdated) {
    memories.value = saved.page.items
    cursor.value = saved.page.nextCursor
    await nextTick()
    requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, saved.scrollY)))
  } else {
    restoreScroll = saved?.scrollY
    void load()
  }
  if (typeof IntersectionObserver !== 'undefined' && marker.value) {
    observer = new IntersectionObserver(entries => {
      if (restoreScroll === undefined && !error.value && entries.some(entry => entry.isIntersecting)) void load(true)
    }, { rootMargin: '200px' })
    observer.observe(marker.value)
  }
})

onBeforeRouteLeave(to => {
  if (/^\/memories\/[^/]+$/.test(to.path) && to.path !== '/memories/new') {
    rememberList(filters.value, { items: memories.value, nextCursor: cursor.value }, window.scrollY)
  }
})
onBeforeUnmount(() => {
  clearTimeout(debounce)
  request?.abort()
  observer?.disconnect()
})

function memoryTags(memory: Memory) {
  return tags.value.filter(tag => memory.tagIds.includes(tag.id))
}

function updateChangedTags(oldId: string, newId?: string) {
  if (oldId === newId) return
  for (const memory of memories.value) {
    memory.tagIds = [...new Set(memory.tagIds.flatMap(tag => tag === oldId ? (newId ? [newId] : []) : [tag]))]
  }
}
</script>

<template>
  <main class="page">
    <header class="memory-header">
      <h1>回忆</h1>
      <RouterLink class="memory-action" :to="creationPath"><Plus :size="17" />新增回忆</RouterLink>
    </header>
    <section class="memory-filters" aria-label="筛选回忆">
      <div class="filter-fields">
        <label class="search-field"><Search :size="18" aria-hidden="true" />
          <input v-model="search" placeholder="搜索回忆" aria-label="搜索关键词" type="search" class="memory-input" @input="searchSoon">
        </label>
        <label class="date-field"><CalendarDays :size="17" aria-hidden="true" />
          <span v-if="!date" aria-hidden="true">全部日期</span>
          <input v-model="date" :class="{ 'date-empty': !date }" aria-label="按发生日期筛选，留空显示全部日期"
            type="date" class="memory-input">
        </label>
        <button type="button" class="memory-action" :disabled="!filters && !search" @click="reset">重置筛选</button>
      </div>
      <TagPicker v-model="selected" :tags="tags" scroll @reload="loadTags" @changed="updateChangedTags" />
      <p v-if="tagError" class="memory-error" role="alert">{{ tagError }}
        <button type="button" class="memory-action" @click="loadTags">重试标签</button>
      </p>
    </section>
    <MemoryMasonry v-if="memories.length" v-slot="{ item }" :items="memories">
      <MemoryCard :memory="item" :tags="memoryTags(item)" :from="route.fullPath" />
    </MemoryMasonry>
    <div v-if="!loading && !error && !memories.length" class="empty memory-empty">
      <p>{{ date && !selected.length && !search.trim() ? '这一天还没有留下回忆 ♡' : filters ? '没有找到符合条件的回忆。' : '还没有留下回忆 ♡' }}</p>
      <RouterLink v-if="date || !filters" class="memory-action" :to="creationPath"><Plus :size="17" />新增回忆</RouterLink>
    </div>
    <div ref="marker" class="memory-center memory-muted" aria-live="polite">
      <p v-if="loading">正在翻页…</p>
      <p v-else-if="error" class="memory-error" role="alert">{{ error }}
        <button type="button" class="memory-action" @click="load(!!memories.length)">重试</button>
      </p>
      <button v-else-if="cursor" type="button" class="memory-action" @click="load(true)">加载更多</button>
      <p v-else-if="memories.length">已经翻到最后一页 ♡</p>
    </div>
  </main>
</template>

<style scoped>
.memory-filters { margin-bottom: 24px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
.filter-fields { display: flex; align-items: center; flex-wrap: wrap; gap: 9px; }
.search-field, .date-field { position: relative; }
.search-field { flex: 1 1 190px; min-width: 0; }
.search-field .memory-input, .date-field .memory-input { padding-left: 32px; }
.search-field svg, .date-field svg { position: absolute; top: 13px; left: 10px; pointer-events: none; color: #79525f; }
.date-field { min-width: 144px; }
.date-field span { position: absolute; top: 10px; left: 32px; pointer-events: none; }
.date-field .date-empty { color: transparent; }
.date-field .date-empty:focus { color: #492e37; }
.date-field:focus-within span { display: none; }
</style>

