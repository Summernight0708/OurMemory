<script setup lang="ts">
import { CalendarDays, LockKeyhole, Plus, Star, Trash2, Users } from '@lucide/vue'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { api, json } from '../api'
import { today } from '../dates'
import type { Memo } from '../types'
import { compareMemos, dueTone, errorMessage, hasConflict, memoInput } from '../memos/memos'
import '../memos/memos.css'

const memos = ref<Memo[]>([])
const pending = ref(new Set<string>())
const currentDate = ref(today())
const loading = ref(true)
const loadError = ref('')
const actionError = ref('')
const sorted = computed(() => [...memos.value].sort(compareMemos))
let dateTimer: number

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    memos.value = await api<Memo[]>('/api/memos')
    currentDate.value = today()
  } catch (error) {
    loadError.value = errorMessage(error)
  } finally {
    loading.value = false
  }
}

async function toggleStar(memo: Memo) {
  if (pending.value.has(memo.id)) return
  pending.value.add(memo.id)
  actionError.value = ''
  try {
    const saved = await api<Memo>(`/api/memos/${encodeURIComponent(memo.id)}`, json('PUT', {
      ...memoInput(memo), starred: !memo.starred, version: memo.version,
    }))
    memos.value = memos.value.map(item => item.id === saved.id ? saved : item)
  } catch (error) {
    if (hasConflict(error)) await load()
    actionError.value = errorMessage(error)
  } finally {
    pending.value.delete(memo.id)
  }
}

function refreshDay() {
  if (today() !== currentDate.value && !loading.value && !pending.value.size) void load()
}

onMounted(() => {
  void load()
  dateTimer = window.setInterval(refreshDay, 30_000)
  window.addEventListener('focus', refreshDay)
})
onUnmounted(() => {
  window.clearInterval(dateTimer)
  window.removeEventListener('focus', refreshDay)
})
</script>

<template>
  <main class="page memo-page" aria-labelledby="memos-heading">
    <div class="memo-heading">
      <h1 id="memos-heading">备忘录</h1>
      <RouterLink class="memo-button memo-button-primary" to="/memos/new">
        <Plus :size="18" aria-hidden="true" />新增备忘录
      </RouterLink>
    </div>
    <p v-if="actionError" class="memo-error" role="alert">{{ actionError }}</p>
    <div v-if="loadError" class="empty" role="alert">
      <p class="memo-error">{{ loadError }}</p>
      <button class="memo-button" type="button" @click="load">重试</button>
    </div>
    <p v-else-if="loading" class="empty" role="status">正在加载备忘录…</p>
    <p v-else-if="!sorted.length" class="empty">还没有备忘录。</p>
    <ul v-else class="memo-list">
      <li v-for="memo in sorted" :key="memo.id" class="memo-row" :data-tone="dueTone(memo.dueDate, currentDate)">
        <button class="memo-icon-button memo-star" type="button" :aria-label="`${memo.title}的星标`"
          :aria-pressed="memo.starred" :disabled="pending.has(memo.id)" @click="toggleStar(memo)">
          <Star :size="20" aria-hidden="true" />
        </button>
        <RouterLink class="memo-row-link" :to="`/memos/${encodeURIComponent(memo.id)}`">
          <span v-if="memo.unread" class="unread-dot" role="img" aria-label="对方有更新"></span>
          <span class="memo-row-title">{{ memo.title }}</span>
          <time v-if="memo.dueDate" class="memo-row-date" :datetime="memo.dueDate">{{ memo.dueDate }}</time>
          <component :is="memo.visibility === 'private' ? LockKeyhole : Users" :size="16"
            role="img" :aria-label="memo.visibility === 'private' ? '仅自己可见' : '双方可见'" />
        </RouterLink>
      </li>
    </ul>
    <footer class="memo-page-footer">
      <RouterLink class="memo-back" to="/memos/trash"><Trash2 :size="16" aria-hidden="true" />回收站</RouterLink>
    </footer>
  </main>
</template>

