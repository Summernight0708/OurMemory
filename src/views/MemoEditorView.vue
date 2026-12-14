<script setup lang="ts">
import { ChevronLeft, Star, Trash2 } from '@lucide/vue'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { api, json } from '../api'
import { today } from '../dates'
import type { Draft, Memo, MemoInput } from '../types'
import MemoDialog from '../memos/MemoDialog.vue'
import { errorMessage, hasConflict, memoInput } from '../memos/memos'

const route = useRoute()
const router = useRouter()
const initialId = typeof route.params.id === 'string' ? route.params.id : ''
const id = ref(initialId)
const isNew = computed(() => !id.value)
const path = computed(() => isNew.value ? '/api/drafts/memo' : `/api/memos/${encodeURIComponent(id.value)}`)
const form = ref(memoInput())
const saved = ref(memoInput())
const version = ref(0)
const loading = ref(true)
const loadError = ref('')
const saveError = ref('')
const conflict = ref(false)
const busy = ref(false)
const dialog = ref(false)
const dialogError = ref('')
const titleInput = ref<HTMLInputElement | null>(null)
const deleteButton = ref<HTMLButtonElement | null>(null)
const minDate = ref(today())
const dirty = computed(() => JSON.stringify(form.value) !== JSON.stringify(saved.value))
const overdue = computed(() => Boolean(form.value.dueDate && form.value.dueDate < minDate.value))
const saving = ref(false)
const status = computed(() => {
  if (saving.value) return '正在保存…'
  if (dirty.value) return isNew.value ? '草稿待保存' : '更改待保存'
  return isNew.value ? (version.value ? '草稿已保存，仅自己可见' : '') : '已保存'
})
let timer: number | undefined
let inFlight: Promise<'saved' | 'archived' | 'failed'> | undefined

async function fetchRecord() {
  if (isNew.value) return (await api<Draft<MemoInput> | null>(path.value)) ?? { data: memoInput(), version: 0 }
  const memo = await api<Memo>(path.value)
  return { data: memoInput(memo), version: memo.version }
}

async function load() {
  loading.value = true
  loadError.value = ''
  saveError.value = ''
  conflict.value = false
  minDate.value = today()
  try {
    const record = await fetchRecord()
    saved.value = memoInput(record.data)
    form.value = memoInput(record.data)
    version.value = record.version
  } catch (error) {
    loadError.value = errorMessage(error)
  } finally {
    loading.value = false
  }
  if (isNew.value && !loadError.value) {
    await nextTick()
    titleInput.value?.focus()
  }
}

function cancelTimer() {
  window.clearTimeout(timer)
  timer = undefined
}

function schedule() {
  cancelTimer()
  if (!loading.value && !loadError.value && dirty.value && !busy.value && !dialog.value && !conflict.value && !saveError.value) {
    timer = window.setTimeout(() => void save(), 550)
  }
}

function setError(error: unknown) {
  conflict.value = hasConflict(error)
  saveError.value = conflict.value ? '另一处已更新这条记录。当前输入已保留。' : errorMessage(error)
}

async function write(snapshot: MemoInput): Promise<'saved' | 'archived' | 'failed'> {
  saving.value = true
  try {
    let archived = false
    if (isNew.value) {
      const result = await api<Draft<MemoInput>>(path.value, json('PUT', { data: snapshot, version: version.value }))
      version.value = result.version
    } else {
      const result = await api<Memo>(path.value, json('PUT', { ...snapshot, version: version.value }))
      version.value = result.version
      archived = Boolean(result.deletedAt)
    }
    saved.value = snapshot
    return archived ? 'archived' : 'saved'
  } catch (error) {
    setError(error)
    return 'failed'
  } finally {
    saving.value = false
  }
}

async function save(): Promise<boolean> {
  cancelTimer()
  while (inFlight) await inFlight
  if (!dirty.value) return true
  if (busy.value || dialog.value || conflict.value || saveError.value) return false
  minDate.value = today()
  if (!isNew.value && !form.value.title.trim()) return false
  inFlight = write(memoInput(form.value))
  const result = await inFlight
  inFlight = undefined
  if (result === 'archived') {
    if (dirty.value) saveError.value = '备忘录已到期。当前输入已保留，你可以前往回收站查看这条备忘录。'
    else if (!busy.value && !dialog.value) await router.push('/memos/trash')
  }
  if (result === 'saved') schedule()
  return result !== 'failed'
}

async function retry() {
  saveError.value = ''
  await save()
}

async function resolveConflict(keepLocal: boolean) {
  busy.value = true
  try {
    const record = await fetchRecord()
    const previous = saved.value
    const local = form.value
    const latest = memoInput(record.data)
    function changedField<K extends keyof MemoInput>(field: K): MemoInput[K] {
      return keepLocal && local[field] !== previous[field] ? local[field] : latest[field]
    }
    form.value = {
      title: changedField('title'), body: changedField('body'), dueDate: changedField('dueDate'),
      visibility: changedField('visibility'), starred: changedField('starred'),
    }
    saved.value = latest
    version.value = record.version
    conflict.value = false
    saveError.value = ''
  } catch (error) {
    saveError.value = errorMessage(error)
  } finally {
    busy.value = false
  }
  if (!conflict.value) await save()
}

async function create() {
  minDate.value = today()
  if (!isNew.value || busy.value || conflict.value || !form.value.title.trim()) return
  busy.value = true
  cancelTimer()
  try {
    if (inFlight && await inFlight === 'failed' && conflict.value) return
    const snapshot = memoInput(form.value)
    const memo = await api<Memo>('/api/memos', json('POST', { ...snapshot, version: version.value }))
    saved.value = snapshot
    saveError.value = ''
    await router.push(memo.deletedAt ? '/memos/trash' : '/memos')
  } catch (error) {
    setError(error)
  } finally {
    busy.value = false
  }
}

function showDelete() {
  cancelTimer()
  dialogError.value = ''
  dialog.value = true
}

function closeDelete() {
  dialog.value = false
  schedule()
}

async function remove() {
  if (busy.value) return
  busy.value = true
  dialogError.value = ''
  try {
    if (inFlight) await inFlight
    if (!isNew.value || version.value) await api(`${path.value}?version=${version.value}`, { method: 'DELETE' })
    const cleared = memoInput()
    saved.value = isNew.value ? cleared : memoInput(form.value)
    if (isNew.value) {
      form.value = memoInput()
      version.value = 0
    }
    saveError.value = ''
    conflict.value = false
    dialog.value = false
    if (!isNew.value) await router.push('/memos')
  } catch (error) {
    setError(error)
    dialogError.value = saveError.value
  } finally {
    busy.value = false
  }
}

async function allowLeave() {
  while (inFlight) await inFlight
  if (!dirty.value) return !busy.value || !dialog.value
  if (busy.value) return false
  await save()
  if (!dirty.value) return true
  return window.confirm('当前更改尚未保存。确定放弃更改并离开吗？')
}

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault()
  event.returnValue = ''
}

watch(form, schedule, { deep: true })
watch(() => route.params.id, (next, previous) => {
  if (route.path.startsWith('/memos/') && typeof next === 'string' && next !== previous) {
    id.value = next
    void load()
  }
})
watch(() => dirty.value || busy.value || saving.value, pending => {
  if (pending) window.addEventListener('beforeunload', warnBeforeUnload)
  else window.removeEventListener('beforeunload', warnBeforeUnload)
})
onBeforeRouteLeave(allowLeave)
onBeforeRouteUpdate(allowLeave)
onMounted(load)
onUnmounted(() => {
  cancelTimer()
  window.removeEventListener('beforeunload', warnBeforeUnload)
})
</script>

<template>
  <main class="page memo-page" aria-labelledby="memo-editor-heading">
    <RouterLink to="/memos" class="memo-back"><ChevronLeft :size="18" aria-hidden="true" />备忘录</RouterLink>
    <div class="memo-heading">
      <h1 id="memo-editor-heading">{{ isNew ? '新增备忘录' : '编辑备忘录' }}</h1>
      <button ref="deleteButton" class="memo-icon-button memo-danger" type="button"
        :aria-label="isNew ? '清空草稿' : '移入回收站'" :title="isNew ? '清空草稿' : '移入回收站'"
        :disabled="loading || Boolean(loadError) || busy || conflict || (isNew && !dirty && !version)" @click="showDelete">
        <Trash2 :size="21" aria-hidden="true" />
      </button>
    </div>
    <div v-if="loadError" class="empty" role="alert">
      <p class="memo-error">{{ loadError }}</p>
      <button class="memo-button" type="button" @click="load">重试</button>
    </div>
    <p v-else-if="loading" class="empty" role="status">正在加载{{ isNew ? '草稿' : '备忘录' }}…</p>
    <form v-else class="memo-paper" @submit.prevent="create">
      <fieldset class="memo-fields" :disabled="busy">
        <label class="memo-field">
          标题
          <input ref="titleInput" v-model="form.title" type="text" maxlength="160" required />
        </label>
        <label class="memo-field">
          正文（选填）
          <textarea v-model="form.body" rows="7" maxlength="50000" />
        </label>
        <div class="memo-fields-inline">
          <label class="memo-field">
            截止日期（选填）
            <input :value="form.dueDate ?? ''" type="date"
              @input="event => { minDate = today(); form.dueDate = (event.target as HTMLInputElement).value || null }" />
          </label>
          <label class="memo-field">
            可见范围
            <select v-model="form.visibility">
              <option value="shared">双方可见</option>
              <option value="private">仅自己可见</option>
            </select>
          </label>
          <button type="button" class="memo-icon-button memo-star" aria-label="星标" title="星标"
            :aria-pressed="form.starred" @click="form.starred = !form.starred">
            <Star :size="21" aria-hidden="true" />
          </button>
        </div>
      </fieldset>
      <p v-if="!isNew && dirty && !form.title.trim()" class="memo-error" role="status">填写标题后即可保存。</p>
      <p v-if="overdue" class="memo-status" role="status">{{ isNew ? '创建后' : '保存后' }}会按此日期处理到期，备忘录将移入回收站。</p>
      <div v-if="saveError" class="memo-error" role="alert">
        <p>{{ saveError }}</p>
        <div v-if="conflict" class="memo-actions">
          <button type="button" class="memo-button" :disabled="busy" @click="resolveConflict(true)">将我的更改应用到最新版</button>
          <button type="button" class="memo-button" :disabled="busy" @click="resolveConflict(false)">放弃我的更改并载入最新版</button>
        </div>
        <button v-else-if="dirty" type="button" class="memo-button" :disabled="busy || saving" @click="retry">重试保存</button>
      </div>
      <div class="memo-editor-footer">
        <p class="memo-status" role="status">{{ status }}</p>
        <button v-if="isNew" type="submit" class="memo-button memo-button-primary"
          :disabled="busy || conflict || !form.title.trim()">创建</button>
      </div>
    </form>
    <MemoDialog :open="dialog" :title="isNew ? '清空草稿？' : '移入回收站？'"
      :description="isNew ? '清空后无法找回这份草稿。' : '备忘录移入回收站后，仍可在保留期内恢复。'"
      :confirm-label="isNew ? '清空草稿' : '移入回收站'" :busy="busy" :return-focus="deleteButton" danger
      @close="closeDelete" @confirm="remove">
      <p v-if="dialogError" class="memo-error" role="alert">{{ dialogError }}</p>
    </MemoDialog>
  </main>
</template>

