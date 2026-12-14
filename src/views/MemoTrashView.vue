<script setup lang="ts">
import { ChevronLeft, RotateCcw, Trash2 } from '@lucide/vue'
import { computed, onMounted, ref } from 'vue'
import { api, ApiError, json } from '../api'
import { today } from '../dates'
import type { Memo } from '../types'
import MemoDialog from '../memos/MemoDialog.vue'
import { errorMessage, hasConflict } from '../memos/memos'

const memos = ref<Memo[]>([])
const loading = ref(true)
const loadError = ref('')
const notification = ref('')
const selection = ref<{ memo: Memo; action: 'restore' | 'delete' } | null>(null)
const returnFocus = ref<HTMLElement | null>(null)
const heading = ref<HTMLElement | null>(null)
const replacementDate = ref('')
const actionError = ref('')
const submitting = ref(false)
const minDate = ref(today())
const expired = computed(() => Boolean(selection.value?.memo.dueDate && selection.value.memo.dueDate < minDate.value))
const restoring = computed(() => selection.value?.action === 'restore')

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    memos.value = await api<Memo[]>('/api/memos/trash')
  } catch (error) {
    loadError.value = errorMessage(error)
  } finally {
    loading.value = false
  }
}

function select(memo: Memo, action: 'restore' | 'delete', event: MouseEvent) {
  returnFocus.value = event.currentTarget as HTMLElement
  minDate.value = today()
  replacementDate.value = ''
  actionError.value = ''
  notification.value = ''
  selection.value = { memo, action }
}

async function submit() {
  if (!selection.value || submitting.value) return
  const { memo, action } = selection.value
  const path = `/api/memos/${encodeURIComponent(memo.id)}`
  const wasExpired = expired.value
  minDate.value = today()
  if (action === 'restore' && !wasExpired && expired.value) return
  if (replacementDate.value && replacementDate.value < minDate.value) {
    actionError.value = '请选择今天或之后的日期。'
    return
  }
  submitting.value = true
  actionError.value = ''
  try {
    if (action === 'restore') {
      await api(`${path}/restore`, json('POST', {
        dueDate: expired.value ? replacementDate.value || null : memo.dueDate,
        version: memo.version,
      }))
    } else {
      await api(`${path}/permanent?version=${memo.version}`, { method: 'DELETE' })
    }
    returnFocus.value = heading.value
    memos.value = memos.value.filter(item => item.id !== memo.id)
    selection.value = null
    notification.value = action === 'restore' ? '备忘录已恢复。' : '备忘录已永久删除。'
  } catch (error) {
    if (hasConflict(error) || (error instanceof ApiError && error.status === 404)) {
      returnFocus.value = heading.value
      selection.value = null
      notification.value = errorMessage(error)
      await load()
    } else {
      minDate.value = today()
      actionError.value = errorMessage(error)
    }
  } finally {
    submitting.value = false
  }
}

onMounted(load)
</script>

<template>
  <main class="page memo-page" aria-labelledby="memo-trash-heading">
    <RouterLink to="/memos" class="memo-back"><ChevronLeft :size="18" aria-hidden="true" />备忘录</RouterLink>
    <div class="memo-heading">
      <h1 id="memo-trash-heading" ref="heading" tabindex="-1">回收站</h1>
    </div>
    <p v-if="notification" class="memo-status" role="status">{{ notification }}</p>
    <div v-if="loadError" class="empty" role="alert">
      <p class="memo-error">{{ loadError }}</p>
      <button type="button" class="memo-button" @click="load">重试</button>
    </div>
    <p v-else-if="loading" class="empty" role="status">正在加载回收站…</p>
    <p v-else-if="!memos.length" class="empty">回收站是空的。</p>
    <ul v-else class="memo-list">
      <li v-for="memo in memos" :key="memo.id" class="memo-row memo-trash-entry">
        <div>
          <h2>{{ memo.title }}</h2>
          <p v-if="memo.dueDate" class="memo-trash-date">截止日期 <time :datetime="memo.dueDate">{{ memo.dueDate }}</time></p>
        </div>
        <div class="memo-actions">
          <button type="button" class="memo-button" :aria-label="`恢复${memo.title}`" @click="select(memo, 'restore', $event)">
            <RotateCcw :size="16" aria-hidden="true" />恢复
          </button>
          <button type="button" class="memo-button memo-danger" :aria-label="`永久删除${memo.title}`" @click="select(memo, 'delete', $event)">
            <Trash2 :size="16" aria-hidden="true" />永久删除
          </button>
        </div>
      </li>
    </ul>
    <MemoDialog :open="Boolean(selection)" :title="restoring ? '恢复备忘录？' : '永久删除备忘录？'"
      :description="restoring ? (expired ? '原截止日期已过。可以选择今天或之后的日期，留空则清除截止日期。' : '这条备忘录会回到备忘录列表。') : '永久删除后无法恢复这条备忘录。'"
      :confirm-label="restoring ? '确认恢复' : '永久删除'" :danger="!restoring" :busy="submitting" :return-focus="returnFocus"
      :disabled="Boolean(replacementDate && replacementDate < minDate)" @close="selection = null" @confirm="submit">
      <label v-if="restoring && expired" class="memo-field">
        新截止日期
        <input v-model="replacementDate" type="date" :min="minDate" :disabled="submitting" />
      </label>
      <p v-if="actionError" class="memo-error" role="alert">{{ actionError }}</p>
    </MemoDialog>
  </main>
</template>

