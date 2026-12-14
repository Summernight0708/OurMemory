<script setup lang="ts">
import { ChevronLeft, ChevronRight, Heart, Plus } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { api } from '../api'
import type { Memory } from '../types'
import { dateLabel, photoUrl } from '../memories/presentation'
import '../memories/memory.css'
import '../memories/journal.css'

interface Anniversary { memory: Memory; date: string; number: number; days: number }

const cards = ref<Anniversary[]>([])
const index = ref(0)
const current = computed(() => cards.value[index.value])
const loading = ref(true)
const error = ref('')
const direction = ref(1)
const offset = ref(0)
const dragging = ref(false)
let request: AbortController | undefined
let pointer: { id: number; x: number; y: number } | undefined
let suppressClick = false

async function load() {
  request?.abort()
  const active = new AbortController()
  request = active
  loading.value = true
  error.value = ''
  try {
    const result = await api<Anniversary[]>('/api/anniversaries', { signal: active.signal })
    if (active.signal.aborted) return
    index.value = 0
    cards.value = result
  } catch (err) {
    if (!active.signal.aborted) error.value = (err as Error).message
  } finally {
    if (!active.signal.aborted) loading.value = false
  }
}

function move(step: number) {
  if (cards.value.length < 2) return
  direction.value = step
  index.value = (index.value + step + cards.value.length) % cards.value.length
}

function onKey(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if ((event.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable], nav, [role="dialog"]')) return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    move(event.key === 'ArrowLeft' ? -1 : 1)
  }
}

function startSwipe(event: PointerEvent) {
  suppressClick = false
  if (event.pointerType === 'mouse' || !event.isPrimary || cards.value.length < 2) return
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY }
  const target = event.currentTarget as HTMLElement
  target.setPointerCapture(event.pointerId)
}

function trackSwipe(event: PointerEvent) {
  if (!pointer || pointer.id !== event.pointerId) return
  const x = event.clientX - pointer.x
  const y = event.clientY - pointer.y
  if (!dragging.value && Math.abs(x) > 8 && Math.abs(x) > Math.abs(y)) dragging.value = true
  if (dragging.value) offset.value = x
}

function endSwipe(event: PointerEvent) {
  if (!pointer || pointer.id !== event.pointerId) return
  const distance = offset.value
  suppressClick = dragging.value
  pointer = undefined
  dragging.value = false
  offset.value = 0
  if (event.type === 'pointerup' && Math.abs(distance) >= 42) move(distance < 0 ? 1 : -1)
}

function preventSwipeClick(event: MouseEvent) {
  if (suppressClick && event.detail > 0) event.preventDefault()
  suppressClick = false
}

onMounted(() => { window.addEventListener('keydown', onKey); void load() })
onBeforeUnmount(() => { window.removeEventListener('keydown', onKey); request?.abort() })
</script>

<template>
  <main class="page">
    <header class="memory-header"><h1>纪念日</h1></header>
    <p v-if="loading" role="status" class="memory-center memory-muted">正在翻找纪念日…</p>
    <p v-else-if="error" role="alert" class="memory-center memory-error">{{ error }}
      <button type="button" class="memory-action" @click="load">重试</button>
    </p>
    <div v-else-if="current" class="anniversary-carousel" aria-label="纪念日卡牌">
      <button type="button" class="anniversary-arrow memory-action" aria-label="上一张"
        :disabled="cards.length < 2" @click="move(-1)"><ChevronLeft :size="27" /></button>
      <div class="anniversary-viewport" :style="{ '--direction': direction }">
        <Transition name="anniversary">
          <RouterLink :key="current.memory.id" class="anniversary-card"
            :to="{ path: `/memories/${current.memory.id}`, query: { from: '/anniversaries' } }"
            @pointerdown="startSwipe" @pointermove="trackSwipe" @pointerup="endSwipe"
            @pointercancel="endSwipe" @click="preventSwipeClick">
            <div class="anniversary-inner" :class="{ dragging }" :style="{ translate: `${offset}px 0` }">
              <div v-if="current.memory.photos[0]" class="anniversary-picture">
                <img :src="photoUrl(current.memory.photos[0].id, 'view')" alt=""
                  :width="current.memory.photos[0].width" :height="current.memory.photos[0].height" draggable="false">
              </div>
              <div class="anniversary-caption" :class="{ 'anniversary-caption--text': !current.memory.photos.length }">
                <Heart v-if="!current.memory.photos.length" :size="23" :stroke-width="1.45" aria-hidden="true" />
                <strong>{{ current.days === 0 ? `今天就是我们的第 ${current.number} 个 ${current.memory.title} 纪念日 ♡`
                  : `这是第 ${current.number} 个 ${current.memory.title} 纪念日` }}</strong>
                <span v-if="current.days !== 0">下一个还有 {{ current.days }} 天到来</span>
                <time :datetime="current.date">{{ dateLabel(current.date) }}</time>
              </div>
            </div>
          </RouterLink>
        </Transition>
      </div>
      <button type="button" class="anniversary-arrow memory-action" aria-label="下一张"
        :disabled="cards.length < 2" @click="move(1)"><ChevronRight :size="27" /></button>
      <p class="anniversary-count memory-muted" aria-live="polite">
        {{ index + 1 }} / {{ cards.length }}
      </p>
    </div>
    <div v-else class="anniversary-empty">
      <Heart :size="48" :stroke-width="1.2" aria-hidden="true" />
      <RouterLink class="memory-action" :to="{ path: '/memories/new', query: { anniversary: '1', from: '/anniversaries' } }">
        <Plus :size="17" />添加第一个纪念日
      </RouterLink>
    </div>
  </main>
</template>

<style scoped>
.anniversary-carousel { display: grid; grid-template-columns: 44px minmax(0, 360px) 44px; align-items: center; justify-content: center; gap: 8px; }
.anniversary-viewport { position: relative; min-width: 0; }
.anniversary-arrow:disabled { visibility: hidden; }
.anniversary-arrow:hover { color: #62293a; transform: scale(1.06); }
.anniversary-arrow:active { transform: scale(.96); }
.anniversary-card { display: block; border-radius: 10px; text-decoration: none; touch-action: pan-y; }
.anniversary-inner {
  position: relative;
  background: linear-gradient(145deg, #fff8edc9, #f9e6edb8), url('../assets/cream-paper.png') repeat;
  border: 1px solid #c9a3ac;
  border-radius: 7px;
  padding: 14px;
  transition: transform 180ms ease, box-shadow 180ms ease, translate 180ms ease;
  user-select: none;
}
.anniversary-inner::before {
  content: "";
  position: absolute;
  inset: 5px;
  border: 1px dashed #b88391;
  border-radius: 4px;
  pointer-events: none;
}
.anniversary-inner.dragging { transition: none; }
.anniversary-card:active .anniversary-inner { transform: scale(.98); }
.anniversary-picture { width: 100%; aspect-ratio: 1; overflow: hidden; border-radius: 6px; background: #f6e4e9; }
.anniversary-picture img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: center; }
.anniversary-caption { display: grid; place-content: center; justify-items: center; min-height: 112px; gap: 4px; padding: 8px 4px; text-align: center; font-family: var(--journal-font); }
.anniversary-picture + .anniversary-caption { margin-top: 10px; border-top: 1px dashed #b88391; }
.anniversary-caption--text { min-height: clamp(190px, 45vw, 232px); }
.anniversary-caption--text svg { color: #a9536d; margin-bottom: 8px; }
.anniversary-caption strong { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; font-size: clamp(1.08rem, 2.2vw, 1.3rem); }
.anniversary-caption time { color: #79525f; font-size: .9rem; }
.anniversary-count { grid-column: 2; text-align: center; margin: 0; font-size: .85rem; }
.anniversary-empty { width: min(100%, 360px); margin: auto; padding: 45px 16px; border: 1px solid #e7d4d7; border-radius: 10px; text-align: center; background: #f9e9efbd; }
.anniversary-empty svg { color: #ad5471; }
.anniversary-enter-active, .anniversary-leave-active { transition: opacity 220ms ease, transform 220ms ease; }
.anniversary-leave-active { position: absolute; inset: 0; pointer-events: none; }
.anniversary-enter-from { opacity: 0; transform: translateX(calc(18px * var(--direction))); }
.anniversary-leave-to { opacity: 0; transform: translateX(calc(-18px * var(--direction))); }
@media (hover: hover) {
  .anniversary-card:hover .anniversary-inner { transform: translateY(-3px) scale(1.015); box-shadow: 0 4px 10px #492e3720; }
  .anniversary-card:active .anniversary-inner { transform: scale(.98); }
}
@media (max-width: 400px) {
  .anniversary-carousel { gap: 2px; }
  .anniversary-inner { padding: 11px; }
}
@media (prefers-reduced-motion: reduce) {
  .anniversary-inner { translate: none !important; }
}
</style>

