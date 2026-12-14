<script setup lang="ts">
import { Upload } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { api, json } from '../api'
import AccountSettings from '../components/AccountSettings.vue'
import { today } from '../dates'
import type { Photo, SiteSettings } from '../types'

defineProps<{ canLogout?: boolean }>()
const emit = defineEmits<{ logout: [] }>()
const apkAvailable = ref(false)
const logoutBusy = ref(false)
const logoutError = ref('')

async function logout() {
  logoutBusy.value = true
  logoutError.value = ''
  try {
    await api('/api/auth/logout', { method: 'POST' })
    emit('logout')
  } catch {
    logoutError.value = '退出失败，请重试。'
  } finally {
    logoutBusy.value = false
  }
}

const settings = ref<SiteSettings>()
const file = ref<HTMLInputElement>()
const error = ref('')
const status = ref('')
const busy = ref(false)
const editingDateWithKeys = ref(false)
const backupOrigin = import.meta.env.DEV ? import.meta.env.VITE_DEV_BACKUP_URL : 'http://127.0.0.1:4174'
const backupFrame = ref<HTMLIFrameElement>()
const backupDialog = ref<HTMLDialogElement>()
const backupPrompt = ref<{ kind: 'restore' | 'notice'; message: string }>()
const backupRequested = ref(import.meta.env.DEV && Boolean(backupOrigin))
const backupReady = ref(false)
const backupUnavailable = ref(false)
const backupContentHeight = ref(54)
const backupHeight = computed(() => Math.max(backupContentHeight.value, 54))
let backupTimer: ReturnType<typeof setTimeout> | undefined

function waitForBackupPanel() {
  clearTimeout(backupTimer)
  backupRequested.value = true
  backupUnavailable.value = false
  backupTimer = setTimeout(() => { if (!backupReady.value) backupUnavailable.value = true }, 5000)
}

function handleBackupMessage(event: MessageEvent) {
  if (event.origin !== backupOrigin || event.source !== backupFrame.value?.contentWindow) return
  const message = event.data
  if (message?.type === 'ourmemory-backup-size' && Number.isFinite(message.height)) {
    backupContentHeight.value = Math.max(0, Math.min(800, Math.ceil(message.height)))
    backupReady.value = true
    backupUnavailable.value = false
    clearTimeout(backupTimer)
  } else if (message?.type === 'ourmemory-backup-restored') {
    void load()
  } else if (message?.type === 'ourmemory-backup-prompt' && typeof message.message === 'string' &&
    (message.kind === 'restore' || message.kind === 'notice')) {
    void showBackupPrompt({ kind: message.kind, message: message.message })
  }
}

async function showBackupPrompt(prompt: { kind: 'restore' | 'notice'; message: string }) {
  backupPrompt.value = prompt
  await nextTick()
  if (!backupDialog.value || backupDialog.value.open) return
  backupDialog.value.returnValue = 'cancel'
  backupDialog.value.showModal()
}

function answerBackupPrompt() {
  const confirmed = backupPrompt.value?.kind === 'restore' && backupDialog.value?.returnValue === 'restore'
  backupFrame.value?.contentWindow?.postMessage({ type: 'ourmemory-backup-answer', confirmed }, backupOrigin)
  backupPrompt.value = undefined
}
const coverUrl = computed(() => settings.value?.coverId ? `/api/photos/${settings.value.coverId}/thumb` : '')

async function load() {
  busy.value = true
  error.value = ''
  try { settings.value = await api<SiteSettings>('/api/settings') }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '读取设置失败。' }
  finally { busy.value = false }
}

async function pickCover(event: Event) {
  const selected = (event.target as HTMLInputElement).files?.[0]
  if (!selected || !settings.value) return
  status.value = ''
  if (selected.size > 25 * 1024 ** 2) { error.value = '单张照片不能超过 25 MiB。'; return }
  busy.value = true
  error.value = ''
  try {
    const photo = await api<Photo>('/api/photos', {
      method: 'POST', body: selected, headers: { 'Content-Type': 'application/octet-stream' },
    })
    settings.value.coverId = photo.id
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '照片上传失败。'
  } finally {
    busy.value = false
    if (file.value) file.value.value = ''
  }
}

async function save() {
  if (!settings.value) return
  busy.value = true
  error.value = ''
  status.value = ''
  try {
    settings.value = await api<SiteSettings>('/api/settings', json('PUT', { ...settings.value, startDate: settings.value.startDate || null }))
    status.value = '已保存设置。'
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '保存设置失败。'
  } finally { busy.value = false }
}
onMounted(() => {
  window.addEventListener('message', handleBackupMessage)
  if (backupRequested.value) waitForBackupPanel()
  void load()
  if (!navigator.userAgent.includes(' OurMemoryAndroid/')) {
    void api<{ available: boolean }>('/api/android')
      .then(result => { apkAvailable.value = result.available })
      .catch(() => {})
  }
})
onBeforeUnmount(() => {
  clearTimeout(backupTimer)
  window.removeEventListener('message', handleBackupMessage)
})
</script>

<template>
  <main class="page settings-page" id="content">
    <header class="settings-header">
      <h1>设置</h1>
      <button v-if="backupOrigin && !backupRequested" class="secondary-action" type="button" @click="waitForBackupPanel">显示本机导入与导出</button>
      <iframe v-if="backupRequested" v-show="!backupUnavailable" ref="backupFrame" class="backup-frame"
        :src="backupOrigin + '/settings-panel'" :style="{ height: backupHeight + 'px' }" title="本机导入与导出"
        allow="local-network-access; loopback-network" />
    </header>
    <p v-if="!backupOrigin || backupUnavailable" role="status">请在服务器笔记本上操作，并确认浏览器允许访问本机备份服务。</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <button v-if="!settings && error" type="button" @click="load">重试</button>
    <p v-else-if="!settings" role="status">正在读取设置…</p>
    <form v-if="settings" class="settings-form" @submit.prevent="save">
      <fieldset :disabled="busy">
        <legend>封面</legend>
        <img v-if="coverUrl" class="settings-photo" :src="coverUrl" alt="当前封面照片">
        <input type="file" ref="file" accept="image/jpeg,image/png,image/webp,image/heic,.heic,.heif" hidden @change="pickCover">
        <div class="settings-actions">
          <button type="button" class="secondary-action" @click="file?.click()"><Upload :size="16" />{{ coverUrl ? '更换封面' : '上传封面' }}</button>
          <button v-if="coverUrl" type="button" class="secondary-action" @click="settings.coverId = null">移除封面</button>
        </div>
        <label for="relationship-start">恋爱开始日期</label>
        <input id="relationship-start" v-model="settings.startDate" type="date" :max="today()"
          :class="{ 'date-unset': !settings.startDate && !editingDateWithKeys }"
          @keydown="event => { if (/^(\d|ArrowUp|ArrowDown)$/.test(event.key)) editingDateWithKeys = true }"
          @blur="editingDateWithKeys = false">
        <label for="cover-message">首页文案</label>
        <textarea id="cover-message" v-model="settings.message" rows="3" maxlength="280"></textarea>
        <div class="settings-actions">
          <button type="submit" class="button">{{ busy ? '处理中…' : '保存设置' }}</button>
          <span role="status">{{ status }}</span>
        </div>
      </fieldset>
    </form>
    <a v-if="apkAvailable" class="secondary-action android-download" href="/api/android/download" download="OurMemory.apk">
      下载安卓 App
    </a>
    <AccountSettings v-if="canLogout" @password-changed="emit('logout')">
      <button class="secondary-action" type="button" :disabled="logoutBusy" @click="logout">退出登录</button>
      <span v-if="logoutError" role="alert">{{ logoutError }}</span>
    </AccountSettings>
    <dialog ref="backupDialog" class="backup-dialog" aria-labelledby="backup-title"
      aria-describedby="backup-message" @close="answerBackupPrompt">
      <h2 id="backup-title">{{ backupPrompt?.kind === 'restore' ? '确认恢复备份' : '无法导入备份' }}</h2>
      <p id="backup-message">{{ backupPrompt?.message }}</p>
      <p v-if="backupPrompt?.kind === 'restore'"><strong>恢复会覆盖当前所有数据。此操作无法撤销。</strong></p>
      <form method="dialog" class="backup-dialog-actions">
        <button class="secondary-action" value="cancel" autofocus>{{ backupPrompt?.kind === 'restore' ? '取消' : '知道了' }}</button>
        <button v-if="backupPrompt?.kind === 'restore'" class="button" value="restore">确认覆盖</button>
      </form>
    </dialog>
  </main>
</template>

<style scoped>
.settings-page { max-width: 760px; }
.settings-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 24px; }
.settings-header h1 { display: flex; align-items: center; min-height: 54px; margin: 0; line-height: 1.2; white-space: nowrap; }
.settings-header > button { align-self: center; }
fieldset { border: 1px solid #e7d4d7; border-radius: 8px; margin: 0; padding: 16px; background: var(--paper); }
legend { padding: 0 6px; font-weight: 700; }
label { display: block; margin: 16px 0 5px; }
input[type="date"], textarea {
  max-width: 100%; font: inherit; color: inherit; border: 1px solid #cbaeb8;
  border-radius: 6px; padding: 8px; background: #fffaf7;
}
.date-unset::-webkit-datetime-edit { opacity: 0; }
textarea { width: 100%; resize: vertical; }
.settings-photo { display: block; max-width: min(100%, 320px); max-height: 240px; border-radius: 6px; }
.settings-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 12px; }
.secondary-action { display: inline-flex; gap: 6px; align-items: center; min-height: 44px; border: 0; background: transparent; color: #8d3f57; }
.android-download { margin-top: 16px; text-decoration: underline; text-underline-offset: 4px; }
.button { border: 0; }
.backup-frame { display: block; flex: 0 1 200px; min-width: 0; border: 0; background: transparent; }
.backup-dialog { width: min(430px, calc(100% - 32px)); padding: 22px; color: inherit; background: #fffaf7; border: 1px solid #d7b9c2; border-radius: 8px; }
.backup-dialog::backdrop { background: #492e3759; }
.backup-dialog h2 { margin: 0; font-size: 1.15rem; }
.backup-dialog p { overflow-wrap: anywhere; }
.backup-dialog-actions { display: flex; justify-content: flex-end; gap: 10px; }
</style>
