<script setup lang="ts">
import { ArrowLeft, GripVertical, Play, Plus, Trash2, UserRound, UsersRound, X } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { api, ApiError, json } from '../api'
import { today } from '../dates'
import type { Draft, Memory, MemoryInput, Photo, Tag } from '../types'
import MemoryConfirm from '../components/MemoryConfirm.vue'
import TagPicker from '../components/TagPicker.vue'
import { invalidateRememberedList } from '../memories/listReturn'
import { photoUrl, returnPath } from '../memories/presentation'
import '../memories/memory.css'
import '../memories/journal.css'

const route = useRoute()
const router = useRouter()
const id = typeof route.params.id === 'string' ? route.params.id : undefined
const editing = !!id
const path = id ? `/api/memories/${encodeURIComponent(id)}` : '/api/memories'
const draftPath = '/api/drafts/memory'
const back = computed(() => editing
  ? { path: `/memories/${id}`, query: { from: returnPath(route.query.from) } }
  : returnPath(route.query.from))
const options = ref<Tag[]>([])
const version = ref(0)
const ready = ref(false)
const mutatingTags = ref(false)
const submitting = ref(false)
const uploading = ref(false)
const confirmClear = ref(false)
const confirmReload = ref(false)
const conflict = ref(false)
const error = ref('')
const uploadError = ref('')
const photoMetadata = ref<Record<string, Photo>>({})
const dragFrom = ref<string>()
const dragOver = ref<string>()
const touchActions = ref<string>()
const reorderStatus = ref('')
let timer: ReturnType<typeof setTimeout> | undefined
let pendingRequest: Promise<boolean> | undefined
let baseline = ''
let leavingAfterPublish = false

function defaults(): MemoryInput {
  const date = typeof route.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(route.query.date)
    ? route.query.date : today()
  const anniversary = options.value.find(tag => tag.fixed && tag.name === '纪念日')
  return { title: '', body: '', date, photoIds: [], tagIds: route.query.anniversary && anniversary ? [anniversary.id] : [], visibility: 'shared' }
}
const form = ref<MemoryInput>(defaults())
const orderedPhotos = computed(() => form.value.photoIds.map(id => photoMetadata.value[id] ?? { id }))
const isPrivate = computed(() => form.value.visibility === 'private')
const draftContent = computed(() => version.value > 0 || !!form.value.title || !!form.value.body
  || !!form.value.tagIds.length || !!form.value.photoIds.length)

function snapshot() {
  return JSON.stringify({ ...form.value, title: form.value.title.trim() })
}

function openDatePicker(event: MouseEvent) {
  const input = event.currentTarget as HTMLInputElement
  if (typeof input.showPicker !== 'function') return
  try {
    input.showPicker()
    event.preventDefault()
  } catch {
    // The native input remains available when the picker cannot open programmatically.
  }
}

function toInput(record: Memory): MemoryInput {
  return {
    title: record.title, body: record.body, date: record.date, visibility: record.visibility,
    tagIds: record.tagIds, photoIds: record.photos.map(photo => photo.id),
  }
}

function report(err: unknown) {
  error.value = (err as Error).message
  conflict.value = err instanceof ApiError && err.status === 409
}

async function load() {
  clearTimeout(timer)
  ready.value = false
  error.value = ''
  conflict.value = false
  try {
    options.value = await api<Tag[]>('/api/tags')
    if (editing) {
      const record = await api<Memory>(path)
      version.value = record.version
      photoMetadata.value = Object.fromEntries(record.photos.map(photo => [photo.id, photo]))
      form.value = toInput(record)
    } else {
      const draft = await api<Draft<MemoryInput> | null>(draftPath)
      version.value = draft?.version ?? 0
      form.value = draft?.data ?? defaults()
      if (draft) {
        const photos = await Promise.allSettled(draft.data.photoIds.map(photoId =>
          api<Photo>(`/api/photos/${encodeURIComponent(photoId)}/meta`)))
        photoMetadata.value = Object.fromEntries(photos.flatMap(result =>
          result.status === 'fulfilled' ? [[result.value.id, result.value]] : []))
      } else photoMetadata.value = {}
    }
    baseline = snapshot()
    if (!editing && route.query.date) form.value.date = defaults().date
    if (!editing && route.query.anniversary) {
      const [anniversary] = defaults().tagIds
      if (anniversary && !form.value.tagIds.includes(anniversary)) {
        form.value.tagIds = [anniversary, ...form.value.tagIds].slice(0, 3)
      }
    }
    ready.value = true
  } catch (err) { report(err) }
}

function schedule() {
  clearTimeout(timer)
  if (ready.value && !submitting.value && !mutatingTags.value && !conflict.value && snapshot() !== baseline) {
    timer = setTimeout(() => { void save() }, 550)
  }
}

async function save(): Promise<boolean> {
  clearTimeout(timer)
  while (pendingRequest) {
    if (!(await pendingRequest)) return false
  }
  if (!ready.value || submitting.value || mutatingTags.value || conflict.value) return false
  const serialized = snapshot()
  if (serialized === baseline) return true
  if (editing && (!form.value.title.trim() || !form.value.date)) {
    error.value = '请填写标题和发生日期。'
    return false
  }
  error.value = ''
  const data = JSON.parse(serialized) as MemoryInput
  const work = (async () => {
    try {
      const saved = editing
        ? await api<Memory>(path, json('PUT', { ...data, version: version.value }))
        : await api<Draft<MemoryInput>>(draftPath, json('PUT', { data, version: version.value }))
      version.value = saved.version
      baseline = serialized
      if (editing) invalidateRememberedList()
      return true
    } catch (err) {
      report(err)
      return false
    }
  })()
  pendingRequest = work
  const result = await work
  if (pendingRequest === work) {
    pendingRequest = undefined
  }
  return result
}

async function flush() {
  while (snapshot() !== baseline || pendingRequest) {
    if (!(await save())) return false
  }
  return true
}

async function publish() {
  if (editing || submitting.value || uploading.value || mutatingTags.value || conflict.value) return
  if (!form.value.title.trim() || !form.value.date) {
    error.value = '请填写标题和发生日期。'
    return
  }
  clearTimeout(timer)
  submitting.value = true
  try {
    if (pendingRequest && !(await pendingRequest)) return
    error.value = ''
    const created = await api<Memory>(path, json('POST', { ...form.value, version: version.value }))
    invalidateRememberedList()
    leavingAfterPublish = true
    await router.replace({ path: `/memories/${created.id}`, query: { from: returnPath(route.query.from) } })
  } catch (err) { report(err) }
  finally { submitting.value = false }
}

async function clearDraft() {
  if (editing || submitting.value || uploading.value || mutatingTags.value) return
  clearTimeout(timer)
  submitting.value = true
  try {
    if (pendingRequest && !(await pendingRequest)) return
    if (version.value) await api(draftPath + '?version=' + version.value, { method: 'DELETE' })
    version.value = 0
    form.value = defaults()
    photoMetadata.value = {}
    baseline = snapshot()
    conflict.value = false
    error.value = ''
    uploadError.value = ''
  } catch (err) { report(err) }
  finally { submitting.value = false }
}

async function upload(event: Event) {
  const input = event.target as HTMLInputElement
  if (!input.files?.length) return
  const files = Array.from(input.files)
  uploading.value = true
  const failures: string[] = []
  uploadError.value = ''
  try {
    for (const file of files) {
      if (form.value.photoIds.length >= 30) {
        failures.push('每条回忆最多添加 30 个照片或视频。')
        break
      }
      try {
        const video = file.type.startsWith('video/') || /\.(mp4|mov)$/i.test(file.name)
        if (video && file.size > 100 * 1024 ** 2) throw new Error('单个视频不能超过 100 MiB。')
        if (!video && file.size > 25 * 1024 ** 2) throw new Error('单张照片不能超过 25 MiB。')
        const bytes = await file.arrayBuffer().catch(() => null)
        if (!bytes?.byteLength) throw new Error('无法读取此文件，请先将它保存到设备，再重新选择。')
        const image = await api<Photo>(video ? '/api/videos' : '/api/photos', {
          method: 'POST', headers: { 'Content-Type': video ? 'application/x-ourmemory-video' : 'application/octet-stream' }, body: bytes,
        })
        photoMetadata.value[image.id] = image
        form.value.photoIds.push(image.id)
      } catch (err) {
        const message = err instanceof TypeError ? '上传连接中断或文件无法读取，请重新选择后再试。' : (err as Error).message
        failures.push(`${file.name}：${message}`)
      }
    }
  } finally {
    input.value = ''
    uploading.value = false
    uploadError.value = failures.join(' ')
  }
}

function movePhoto(from: string, to: string) {
  const ids = form.value.photoIds
  const start = ids.indexOf(from)
  const end = ids.indexOf(to)
  if (start < 0 || end < 0 || start === end) return
  ids.splice(end, 0, ...ids.splice(start, 1))
}

async function reorderWithKeyboard(event: KeyboardEvent, from: string, index: number) {
  const offsets: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }
  const offset = offsets[event.key]
  if (offset === undefined || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  event.preventDefault()
  const destination = index + offset
  const to = form.value.photoIds[destination]
  if (!to) return
  const handle = event.currentTarget as HTMLButtonElement
  movePhoto(from, to)
  reorderStatus.value = destination === 0 ? '已移到第一张并设为封面' : '已移到第 ' + (destination + 1) + ' 张'
  await nextTick()
  handle.focus({ preventScroll: true })
}

function startDrag(event: DragEvent, id: string) {
  dragFrom.value = id
  event.dataTransfer?.setData('text/plain', id)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

function endDrag() {
  dragFrom.value = undefined
  dragOver.value = undefined
}

function hoverPhoto(event: DragEvent, id: string) {
  if (!dragFrom.value) return
  event.preventDefault()
  dragOver.value = id
}

function dropPhoto(id: string) {
  if (dragFrom.value) movePhoto(dragFrom.value, id)
  endDrag()
}

function touchPhotoStart(event: PointerEvent, id: string) {
  if (event.pointerType === 'mouse' || !event.isPrimary) return
  dragFrom.value = id
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
}

function touchPhotoMove(event: PointerEvent) {
  if (event.pointerType === 'mouse' || !event.isPrimary || !dragFrom.value) return
  dragOver.value = document.elementFromPoint(event.clientX, event.clientY)
    ?.closest<HTMLElement>('[data-editor-photo]')?.dataset.editorPhoto
}

function touchPhotoEnd(event: PointerEvent) {
  if (event.pointerType === 'mouse' || !event.isPrimary) return
  if (event.type === 'pointerup' && dragOver.value) dropPhoto(dragOver.value)
  else endDrag()
}

function revealPhotoActions(event: PointerEvent, id: string) {
  if (event.pointerType === 'mouse' || !event.isPrimary || (event.target as Element).closest('button')) return
  touchActions.value = touchActions.value === id ? undefined : id
}

async function reloadTags() {
  try { options.value = await api<Tag[]>('/api/tags') }
  catch (err) { report(err) }
}

async function beforeTagChange() {
  if (submitting.value || mutatingTags.value || !(await flush())) return false
  mutatingTags.value = true
  return true
}

function synchronizeTagChange(oldId: string, newId?: string) {
  if (newId === oldId || !baseline) return
  invalidateRememberedList()
  const data = JSON.parse(baseline) as MemoryInput
  if (!data.tagIds.includes(oldId)) return
  data.tagIds = [...new Set(data.tagIds.flatMap(tag => tag === oldId ? (newId ? [newId] : []) : [tag]))]
  baseline = JSON.stringify(data)
  if (version.value > 0) version.value++
}

function finishTagChange() {
  mutatingTags.value = false
  schedule()
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (ready.value && (snapshot() !== baseline || pendingRequest || uploading.value)) {
    event.preventDefault()
    event.returnValue = ''
  }
}

watch(form, schedule, { deep: true })
onMounted(() => { window.addEventListener('beforeunload', beforeUnload); void load() })
onBeforeRouteLeave(async () => {
  if (leavingAfterPublish || !ready.value) return true
  if (uploading.value || submitting.value || mutatingTags.value) return false
  return flush()
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', beforeUnload)
  clearTimeout(timer)
})
</script>

<template>
  <main class="page memory-editor">
    <RouterLink class="memory-action editor-back" :to="back"><ArrowLeft :size="17" />返回</RouterLink>
    <h1 v-if="!ready" class="editor-mode">{{ editing ? '编辑回忆' : '新增回忆' }}</h1>
    <p v-if="!ready && !error" class="memory-muted" role="status">正在打开回忆…</p>
    <p v-if="error" class="memory-error" role="alert">{{ error }}
      <button v-if="!ready" type="button" class="memory-action" @click="load">重试</button>
      <button v-else-if="conflict" type="button" class="memory-action" @click="confirmReload = true">重新加载</button>
      <button v-else-if="editing || !submitting" type="button" class="memory-action" @click="save">重试保存</button>
    </p>
    <form v-if="ready" @submit.prevent="publish">
      <fieldset :disabled="submitting" class="editor-fields">
        <div class="editor-heading">
          <h1 class="editor-mode">{{ editing ? '编辑回忆' : '新增回忆' }}</h1>
          <button type="button" class="memory-action editor-visibility" aria-label="仅自己可见"
            :aria-pressed="isPrivate" :title="isPrivate ? '仅自己可见，点击切换为双方可见' : '双方可见，点击切换为仅自己可见'"
            @click="form.visibility = isPrivate ? 'shared' : 'private'">
            <UserRound v-if="isPrivate" :size="20" aria-hidden="true" />
            <UsersRound v-else :size="20" aria-hidden="true" />
          </button>
          <button v-if="!editing" type="button" class="memory-action editor-clear danger" aria-label="清空草稿"
            :disabled="!draftContent || uploading || mutatingTags" @click="confirmClear = true">
            <Trash2 :size="20" />
          </button>
        </div>
        <input v-model="form.title" class="editor-title" aria-label="标题" placeholder="标题" required maxlength="160">
        <input v-model="form.date" class="editor-date" aria-label="发生日期" type="date" required
          min="0001-01-01" max="9999-12-31" @click="openDatePicker">
        <section aria-label="标签">
          <p class="field-title">标签 <span class="memory-muted">{{ form.tagIds.length }} / 3</span></p>
          <TagPicker v-model="form.tagIds" :tags="options" :limit="3" :before-change="beforeTagChange"
            @reload="reloadTags" @changed="synchronizeTagChange" @finished="finishTagChange" />
        </section>
        <textarea v-model="form.body" class="editor-body" aria-label="正文" placeholder="正文" rows="5" maxlength="50000"></textarea>
        <section aria-label="照片和视频">
          <p class="field-title">照片和视频</p>
          <p v-if="orderedPhotos.length > 1" id="editor-reorder-help" class="editor-visually-hidden">使用方向键调整照片顺序。</p>
          <p class="editor-visually-hidden" role="status">{{ reorderStatus }}</p>
          <div class="editor-photos">
            <div v-for="(photo, index) in orderedPhotos" :key="photo.id" class="editor-photo"
              :data-editor-photo="photo.id"
              :class="{ 'drag-over': dragOver === photo.id && dragFrom !== photo.id, 'touch-actions-visible': touchActions === photo.id }"
              @pointerup="revealPhotoActions($event, photo.id)" @dragover="hoverPhoto($event, photo.id)" @drop.prevent="dropPhoto(photo.id)">
              <img :src="photoUrl(photo.id)" alt="" :width="'width' in photo ? photo.width : undefined"
                :height="'height' in photo ? photo.height : undefined" loading="lazy" draggable="false">
              <Play v-if="'kind' in photo && photo.kind === 'video'" class="editor-video-mark" :size="20" fill="currentColor" aria-hidden="true" />
              <div class="photo-actions">
                <button v-if="orderedPhotos.length > 1" type="button" class="photo-action drag-handle" draggable="true"
                  :aria-label="`移动第 ${index + 1} 张照片`" aria-describedby="editor-reorder-help"
                  @dragstart="startDrag($event, photo.id)" @dragend="endDrag"
                  @keydown="reorderWithKeyboard($event, photo.id, index)" @pointerdown="touchPhotoStart($event, photo.id)"
                  @pointermove="touchPhotoMove" @pointerup="touchPhotoEnd" @pointercancel="touchPhotoEnd"
                  @lostpointercapture="touchPhotoEnd"><GripVertical :size="18" /></button>
                <button type="button" class="photo-action danger" :aria-label="`移除第 ${index + 1} 张照片`"
                  @click="form.photoIds = form.photoIds.filter(key => key !== photo.id)"><X :size="16" /></button>
              </div>
              <span v-if="index === 0" class="cover-ribbon">封面</span>
            </div>
            <label v-if="form.photoIds.length < 30" class="add-media" :class="{ 'is-uploading': uploading }">
              <Plus :size="28" aria-hidden="true" />
              <input type="file" aria-label="添加照片或视频"
                accept="image/*,video/mp4,video/quicktime,.heic,.heif,.mp4,.mov" multiple
                :disabled="uploading" @change="upload">
            </label>
          </div>
          <p v-if="uploading" role="status" class="memory-muted">正在上传或处理…</p>
          <p v-if="uploadError" role="alert" class="memory-error">{{ uploadError }}</p>
        </section>
      </fieldset>
      <footer class="editor-footer">
        <button v-if="!editing" type="submit" class="button memory-submit" :disabled="submitting || uploading || mutatingTags || conflict">
          {{ submitting ? '正在提交…' : '创建回忆' }}
        </button>
        <RouterLink v-else class="button" :to="back">完成</RouterLink>
      </footer>
    </form>
    <MemoryConfirm v-model:open="confirmClear" title="清空草稿" description="当前草稿里的标题、正文、标签和照片将被移除。"
      action="清空草稿" @confirm="clearDraft" />
    <MemoryConfirm v-model:open="confirmReload" title="重新加载回忆" description="重新加载会放弃这次尚未保存的修改。"
      action="重新加载" @confirm="load" />
  </main>
</template>

<style scoped>
.page.memory-editor { max-width: 720px; }
.editor-back { margin: -6px 0 10px -9px; }
.editor-visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  margin: -1px;
}
.editor-fields { display: grid; gap: 17px; min-width: 0; margin: 0; padding: 0; border: 0; }
.editor-heading { display: flex; align-items: center; gap: 4px; margin-bottom: -10px; }
.editor-mode { margin: 0; font-size: 1.15rem; }
.editor-heading button { flex: none; }
.editor-clear { margin-left: auto; }
.editor-title,
.editor-date,
.editor-body {
  min-width: 0;
  min-height: 44px;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: inherit;
  font: inherit;
}
.editor-title {
  box-shadow: inset 0 -1px #b88e9b;
  font-family: var(--journal-font);
  font-size: clamp(1.55rem, 4vw, 2.25rem);
  font-weight: 700;
  line-height: 1.35;
}
.editor-title::placeholder, .editor-body::placeholder { color: #79525f; opacity: 1; }
.editor-date {
  justify-self: start;
  width: min(100%, 11rem);
  margin-top: -11px;
  color: #79525f;
  cursor: pointer;
}
.editor-date::-webkit-calendar-picker-indicator { cursor: pointer; }
.editor-body {
  --line-height: 1.85rem;
  min-height: calc(5 * var(--line-height));
  line-height: var(--line-height);
  font-family: var(--journal-font);
  background: repeating-linear-gradient(to bottom, transparent 0 calc(var(--line-height) - 1px), #b88e9b calc(var(--line-height) - 1px) var(--line-height)) local;
  field-sizing: content;
  resize: vertical;
}
.editor-fields :is(input, textarea):focus-visible {
  outline: 2px solid #9e4661;
  outline-offset: 3px;
}
.field-title { margin: 0 0 6px; }
.field-title span { padding-left: 4px; font-size: .85rem; }
.danger { color: #a13850; }
.editor-photos { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 146px), 1fr)); gap: 10px; margin: 0 0 6px; }
.editor-photo { position: relative; min-width: 0; aspect-ratio: 4 / 3; min-height: 112px; border-radius: 8px; overflow: hidden; }
.editor-photo.drag-over { outline: 2px solid #9e4661; outline-offset: 2px; }
.editor-photo img { position: absolute; inset: 0; display: block; width: 100%; height: 100%; object-fit: cover; }
.editor-video-mark { position: absolute; bottom: 8px; left: 8px; color: white; filter: drop-shadow(0 1px 3px #492e37); pointer-events: none; }
.photo-actions {
  position: absolute; top: 5px; right: 5px; display: grid; gap: 4px;
  opacity: 0; pointer-events: none; transition: opacity 130ms ease;
}
.photo-action {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  color: #492e37;
  background: #fffaf78c;
  backdrop-filter: blur(3px);
  touch-action: manipulation;
}
.photo-action.danger { color: #a13850; }
.photo-action:hover { background: #fffaf7ad; }
.photo-action:focus-visible { outline: 2px solid #9e4661; outline-offset: -2px; }
.photo-action svg { pointer-events: none; }
.drag-handle { cursor: grab; touch-action: none; }
.drag-handle:active { cursor: grabbing; }
.cover-ribbon {
  position: absolute;
  right: 0;
  bottom: 0;
  padding: 2px 8px 2px 13px;
  clip-path: polygon(0 0, 100% 0, 100% 100%, 0 100%, 5px 50%);
  background: #883e56;
  color: #fffaf7;
  font-size: .75rem;
  line-height: 1.5;
  pointer-events: none;
}
@media (hover: hover) and (pointer: fine) {
  .editor-photo:hover .photo-actions { opacity: 1; pointer-events: auto; }
}
.editor-photo:has(:focus-visible) .photo-actions,
.editor-photo.touch-actions-visible .photo-actions { opacity: 1; pointer-events: auto; }
.add-media {
  position: relative; display: grid; place-items: center; box-sizing: border-box;
  min-height: 112px; aspect-ratio: 4 / 3; border: 1px dashed #cbaeb8; border-radius: 8px;
  color: var(--rose); background: #fffaf78c;
}
.add-media:focus-within { outline: 2px solid #9e4661; outline-offset: 2px; }
.add-media input { position: absolute; width: 100%; height: 100%; opacity: 0; inset: 0; cursor: pointer; }
.add-media.is-uploading { opacity: .55; }
.editor-footer { display: flex; justify-content: flex-end; margin-top: 18px; }
.memory-submit:disabled { opacity: .65; }
</style>

