<script setup lang="ts">
import { Plus, X } from '@lucide/vue'
import { nextTick, onBeforeUnmount, ref } from 'vue'
import { api, json } from '../api'
import type { Tag } from '../types'
import MemoryConfirm from './MemoryConfirm.vue'
import TagLabel from './TagLabel.vue'

const props = defineProps<{ tags: Tag[]; limit?: number; scroll?: boolean; beforeChange?: () => Promise<boolean> }>()
const selected = defineModel<string[]>({ required: true })
const emit = defineEmits<{ reload: []; changed: [oldId: string, newId?: string]; finished: [] }>()
const editing = ref('')
const name = ref('')
const adding = ref(false)
const error = ref('')
const busy = ref(false)
const open = ref(false)
const pending = ref<{ tag: Tag; value: string; merge?: Tag }>()
let press: ReturnType<typeof setTimeout> | undefined
let pressStart: { x: number; y: number } | undefined
let suppressClick = false

function toggle(id: string) {
  if (suppressClick || open.value) return
  if (selected.value.includes(id)) selected.value = selected.value.filter(item => item !== id)
  else if (props.limit && selected.value.length >= props.limit) error.value = `最多可选 ${props.limit} 个标签。`
  else {
    selected.value = [...selected.value, id]
    error.value = ''
  }
}

function stopPress() {
  clearTimeout(press)
  pressStart = undefined
}

function remove(tag: Tag) {
  if (tag.fixed || busy.value) return
  pending.value = { tag, value: '' }
  open.value = true
}

function startPress(event: PointerEvent, tag: Tag) {
  suppressClick = false
  stopPress()
  if (tag.fixed || event.button !== 0) return
  pressStart = { x: event.clientX, y: event.clientY }
  press = setTimeout(() => {
    suppressClick = true
    remove(tag)
  }, 550)
}

function movePointer(event: PointerEvent) {
  if (pressStart && Math.hypot(event.clientX - pressStart.x, event.clientY - pressStart.y) > 9) stopPress()
}

async function focusInput() {
  await nextTick()
  const input = document.getElementById('memory-tag-name') as HTMLInputElement | null
  input?.focus()
  input?.select()
}

function rename(tag: Tag) {
  if (tag.fixed || open.value || busy.value) return
  adding.value = false
  editing.value = tag.id
  name.value = tag.name
  void focusInput()
}

function finishRename(tag: Tag) {
  if (editing.value !== tag.id) return
  editing.value = ''
  const value = name.value.trim()
  if (value === tag.name) return
  const merge = props.tags.find(candidate => candidate.id !== tag.id && candidate.name === value)
  pending.value = { tag, value, merge }
  open.value = true
}

async function applyChange() {
  const change = pending.value
  if (!change || busy.value) return
  const { tag, value, merge } = change
  busy.value = true
  error.value = ''
  let started = false
  try {
    if (props.beforeChange && !(await props.beforeChange())) return
    started = true
    const path = `/api/tags/${encodeURIComponent(tag.id)}`
    if (!value) {
      await api(path, { method: 'DELETE' })
      selected.value = selected.value.filter(id => id !== tag.id)
      emit('changed', tag.id)
    } else {
      const saved = await api<Tag>(path, json('PATCH', { name: value, merge: !!merge }))
      if (saved.id !== tag.id) {
        selected.value = [...new Set(selected.value.map(id => id === tag.id ? saved.id : id))]
      }
      emit('changed', tag.id, saved.id)
    }
    emit('reload')
  } catch (err) {
    error.value = (err as Error).message
    emit('reload')
  } finally {
    if (started) emit('finished')
    busy.value = false
    pending.value = undefined
  }
}

function startAdd() {
  adding.value = true
  editing.value = ''
  name.value = ''
  void focusInput()
}

async function add() {
  if (busy.value || !name.value.trim()) return
  busy.value = true
  error.value = ''
  try {
    const tag = await api<Tag>('/api/tags', json('POST', { name: name.value.trim() }))
    adding.value = false
    suppressClick = false
    if (!selected.value.includes(tag.id)) toggle(tag.id)
    emit('reload')
  } catch (err) {
    error.value = (err as Error).message
  } finally {
    busy.value = false
  }
}

onBeforeUnmount(stopPress)
</script>

<template>
  <div class="tag-picker-wrap">
    <div class="tag-picker" :class="{ 'tag-picker-scroll': scroll }">
      <template v-for="tag in tags" :key="tag.id">
        <input v-if="editing === tag.id" id="memory-tag-name" v-model="name"
          class="tag-name" aria-label="标签名称" maxlength="40"
          @keydown.enter.prevent="finishRename(tag)" @keydown.esc.stop="editing = ''"
          @blur="finishRename(tag)">
        <button v-else type="button" class="tag-choice" :aria-pressed="selected.includes(tag.id)"
          :aria-keyshortcuts="tag.fixed ? undefined : 'F2 Delete'"
          :title="tag.fixed ? tag.name : '双击或按 F2 重命名，长按或按 Delete 删除'"
          @pointerdown="startPress($event, tag)" @pointermove="movePointer"
          @pointerup="stopPress" @pointercancel="stopPress" @pointerleave="stopPress"
          @keydown="suppressClick = false" @keydown.f2.prevent="rename(tag)"
          @keydown.delete.prevent="remove(tag)"
          @contextmenu="!tag.fixed && $event.preventDefault()"
          @click="toggle(tag.id)" @dblclick="rename(tag)">
          <TagLabel :tag="tag" />
        </button>
      </template>
      <div v-if="adding" class="tag-creator">
        <input id="memory-tag-name" v-model="name" class="tag-name" aria-label="新标签名称" maxlength="40"
          @keydown.enter.prevent="add" @keydown.esc.stop="adding = false">
        <button type="button" class="memory-action" :disabled="busy || !name.trim()" @click="add">添加</button>
        <button type="button" class="memory-action" aria-label="取消添加标签" @click="adding = false"><X :size="17" /></button>
      </div>
      <button v-else type="button" class="memory-action" :disabled="busy" @click="startAdd"><Plus :size="16" />标签</button>
    </div>
    <p v-if="error" class="memory-error" role="alert">{{ error }}</p>
    <MemoryConfirm v-model:open="open"
      :title="pending?.merge ? '合并标签' : pending?.value ? '重命名标签' : '删除标签'"
      :description="pending?.merge
        ? `将「${pending.tag.name}」合并到「${pending.merge.name}」？关联的回忆会使用合并后的标签。`
        : pending?.value
          ? `将「${pending.tag.name}」重命名为「${pending.value}」？`
          : `删除「${pending?.tag.name ?? ''}」？它会从关联的回忆上移除。`"
      :action="pending?.merge ? '合并' : pending?.value ? '确认重命名' : '删除'"
      @confirm="applyChange" />
  </div>
</template>

<style scoped>
.tag-picker-wrap { min-width: 0; }
.tag-picker { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
.tag-choice, .tag-name { min-height: 40px; border: 1px solid #e5ced5; border-radius: 7px; padding: 5px 9px; background: #fffaf7; }
.tag-choice { white-space: nowrap; user-select: none; -webkit-touch-callout: none; touch-action: manipulation; }
.tag-choice[aria-pressed='true'] { border-color: #a7546d; background: #f5dfe6; }
.tag-name { color: inherit; font: inherit; width: 8rem; }
.tag-creator { display: flex; align-items: center; gap: 4px; }
@media (max-width: 640px) {
  .tag-picker-scroll { flex-wrap: nowrap; overflow-x: auto; padding: 5px; margin-inline: -5px; }
}
</style>

