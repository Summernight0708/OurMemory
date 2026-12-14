<script setup lang="ts">
import { ChevronLeft, ChevronRight, Plus } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api'
import { today } from '../dates'
import type { Tag } from '../types'
import { tagDesign } from '../memories/presentation'
import '../memories/memory.css'

const route = useRoute()
const router = useRouter()
const current = today()
const month = computed(() => typeof route.query.month === 'string' && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(route.query.month)
  ? route.query.month : current.slice(0, 7))
const displayedMonth = computed(() => new Date(`${month.value}-01T00:00:00Z`))
const monthLabel = computed(() => new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'UTC', year: 'numeric', month: 'long',
}).format(displayedMonth.value))
const markers = ref<Record<string, string[]>>({})
const tags = ref<Tag[]>([])
const error = ref('')
const monthTransition = ref('month-next')
let request: AbortController | undefined

const days = computed(() => {
  const date = displayedMonth.value
  const offset = (date.getUTCDay() + 6) % 7
  const count = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  return Array.from({ length: 42 }, (_, index) => {
    const day = index - offset + 1
    if (day < 1 || day > count) return null
    const iso = `${month.value}-${String(day).padStart(2, '0')}`
    const ids = new Set(markers.value[iso] ?? [])
    return {
      day, date: iso,
      tags: tags.value.filter(tag => ids.has(tag.id)).sort((a, b) => Number(b.fixed) - Number(a.fixed)).slice(0, 3),
    }
  })
})

async function load() {
  request?.abort()
  const active = new AbortController()
  request = active
  markers.value = {}
  error.value = ''
  try {
    const [monthMarkers, availableTags] = await Promise.all([
      api<Record<string, string[]>>(`/api/calendar?month=${month.value}`, { signal: active.signal }),
      api<Tag[]>('/api/tags', { signal: active.signal }),
    ])
    if (active.signal.aborted) return
    tags.value = availableTags
    markers.value = monthMarkers
  } catch (err) {
    if (!active.signal.aborted) error.value = (err as Error).message
  }
}

function moveMonth(direction: number) {
  const date = displayedMonth.value
  const next = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + direction, 1)).toISOString().slice(0, 7)
  void router.replace({ query: { month: next } })
}

function hideOutgoingMonth(element: Element) {
  element.setAttribute('inert', '')
  element.setAttribute('aria-hidden', 'true')
}

watch(month, (nextMonth, previousMonth) => {
  monthTransition.value = previousMonth && nextMonth < previousMonth ? 'month-previous' : 'month-next'
  void load()
}, { immediate: true })
onBeforeUnmount(() => request?.abort())
</script>

<template>
  <main class="page">
    <header class="memory-header">
      <h1>日历</h1>
      <RouterLink class="memory-action" :to="{ path: '/memories/new', query: { from: route.fullPath } }">
        <Plus :size="17" />新增回忆
      </RouterLink>
    </header>
    <section class="calendar" aria-label="月历">
      <div class="month">
        <button type="button" aria-label="上个月" @click="moveMonth(-1)"><ChevronLeft :size="22" /></button>
        <h2 aria-live="polite">{{ monthLabel }}</h2>
        <button type="button" aria-label="下个月" @click="moveMonth(1)"><ChevronRight :size="22" /></button>
      </div>
      <div class="month-grid month-weekdays">
        <div v-for="weekday in ['一', '二', '三', '四', '五', '六', '日']" :key="weekday" class="weekday">{{ weekday }}</div>
      </div>
      <div class="month-viewport">
        <Transition :name="monthTransition" @before-leave="hideOutgoingMonth">
          <div :key="month" class="month-grid month-dates">
            <template v-for="(cell, index) in days" :key="index">
              <RouterLink v-if="cell" class="day" :class="{ today: cell.date === current }"
                :to="{ path: '/memories', query: { date: cell.date } }"
                :aria-label="[cell.date, ...cell.tags.map(tag => tag.name)].join('，')"
                :aria-current="cell.date === current ? 'date' : undefined">
                {{ cell.day }}
                <div class="day-marks" aria-hidden="true">
                  <span v-for="tag in cell.tags" :key="tag.id" :title="tag.name"
                    :style="{ '--mark-color': tagDesign(tag).color }">
                    <component :is="tagDesign(tag).icon" :size="17" />
                  </span>
                </div>
              </RouterLink>
              <div v-else class="day blank" aria-hidden="true" />
            </template>
          </div>
        </Transition>
      </div>
      <p v-if="error" class="memory-error" role="alert">{{ error }}
        <button type="button" class="memory-action" @click="load">重试</button>
      </p>
    </section>
  </main>
</template>

<style scoped>
.month-weekdays { margin-bottom: 4px; }
.month-viewport { display: grid; grid-template-columns: minmax(0, 1fr); overflow: clip; }
.month-dates { grid-area: 1 / 1; grid-template-rows: repeat(6, clamp(58px, 8vw, 86px)); }
.month-dates .day:focus-visible { outline-offset: -2px; }
.month-dates[inert]:has(~ .month-dates[inert]) { visibility: hidden; }
.month-next-enter-active, .month-next-leave-active,
.month-previous-enter-active, .month-previous-leave-active { transition: translate 500ms ease-out; }
.month-next-enter-from, .month-previous-leave-to { translate: 100% 0; }
.month-previous-enter-from, .month-next-leave-to { translate: -100% 0; }
.day-marks { display: flex; align-items: center; gap: 5px; margin-top: 5px; }
.day-marks span { display: inline-flex; color: var(--mark-color); }
@media (max-width: 640px) {
  .month-dates { grid-template-rows: repeat(6, clamp(44px, 8vw, 86px)); }
  .day-marks { gap: 2px; }
  .day-marks span { flex: 0 1 9px; min-width: 0; height: 3px; border-radius: 2px; background: var(--mark-color); }
  .day-marks svg { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .month-next-enter-active, .month-next-leave-active,
  .month-previous-enter-active, .month-previous-leave-active { transition: none; translate: none; }
  .month-dates[inert] { visibility: hidden; }
}
</style>

