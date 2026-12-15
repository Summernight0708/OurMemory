<script setup lang="ts">
import { Pencil } from '@lucide/vue'
import { computed, onMounted, ref } from 'vue'
import { api, json } from '../api'
import { relationshipDays, today } from '../dates'
import type { Profile, SiteSettings } from '../types'
import ProfileAvatar from './ProfileAvatar.vue'
import ProfileConnection from './ProfileConnection.vue'

const props = defineProps<{ enabled?: boolean; startDate?: string | null }>()
const emit = defineEmits<{ 'password-changed': []; updated: []; 'date-saved': [SiteSettings] }>()
const profile = ref<Profile>()
const expanded = ref(false)
const editing = ref(false)
const username = ref('')
const currentPassword = ref('')
const newPassword = ref('')
const confirmation = ref('')
const avatarFile = ref<File>()
const busy = ref(false)
const error = ref('')
const status = ref('')
const dateDraft = ref('')
const dateStatus = ref('')
const dateError = ref('')
const savingDate = ref(false)
const editingDateWithKeys = ref(false)
const together = computed(() => relationshipDays(props.startDate))

async function load() {
  error.value = ''
  try { profile.value = await api('/api/auth/profile') }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '读取名片失败。' }
}

function reset(open = false) {
  editing.value = open
  username.value = profile.value?.self.username ?? ''
  currentPassword.value = ''
  newPassword.value = ''
  confirmation.value = ''
  avatarFile.value = undefined
  error.value = ''
  status.value = ''
  dateDraft.value = props.startDate ?? ''
  dateStatus.value = ''
  dateError.value = ''
  editingDateWithKeys.value = false
}

async function saveDate() {
  if (savingDate.value || busy.value) return
  const startDate = dateDraft.value || null
  dateStatus.value = ''
  dateError.value = ''
  if (startDate && startDate > today()) {
    dateError.value = '恋爱开始日期不能晚于今天。'
    return
  }
  savingDate.value = true
  try {
    const current = await api<SiteSettings>('/api/settings')
    const saved = await api<SiteSettings>('/api/settings', json('PUT', { ...current, startDate }))
    dateDraft.value = saved.startDate ?? ''
    emit('date-saved', saved)
    dateStatus.value = '已保存日期。'
  } catch (cause) {
    dateError.value = cause instanceof Error ? cause.message : '保存日期失败。'
  } finally { savingDate.value = false }
}

function pickAvatar(event: Event) {
  const input = event.target as HTMLInputElement
  const selected = input.files?.[0]
  if (!selected) return
  if (selected.size > 2 * 1024 ** 2) {
    error.value = '头像不能超过 2 MiB。'
    input.value = ''
    avatarFile.value = undefined
    return
  }
  avatarFile.value = selected
  error.value = ''
}

function encodeAvatar(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('无法读取头像。'))
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1] ?? '')
    reader.readAsDataURL(file)
  })
}

async function submit() {
  if (busy.value || savingDate.value) return
  error.value = ''
  if (!currentPassword.value) {
    error.value = '请输入当前密码。'
    return
  }
  if (newPassword.value !== confirmation.value) {
    error.value = '两次输入的新密码不一致。'
    return
  }
  busy.value = true
  try {
    const changingPassword = Boolean(newPassword.value)
    profile.value = await api('/api/auth/profile', json('PUT', {
      username: username.value,
      currentPassword: currentPassword.value,
      newPassword: changingPassword ? newPassword.value : undefined,
      avatar: avatarFile.value ? await encodeAvatar(avatarFile.value) : undefined,
    }))
    reset()
    if (changingPassword) emit('password-changed')
    else {
      emit('updated')
      status.value = '名片已更新。'
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '保存失败，请重试。'
  } finally { busy.value = false }
}

onMounted(() => { if (props.enabled) void load() })
</script>

<template>
  <section class="profile-card-surface account-settings" aria-label="个人名片">
    <button v-if="profile && !editing" type="button" class="edit-button" aria-label="编辑个人名片" title="编辑个人名片" @click="reset(true)">
      <Pencil :size="18" aria-hidden="true" />
    </button>
    <div v-if="profile" class="profile-row">
      <button type="button" class="card-person" aria-controls="partner-card" :aria-expanded="expanded" @click="expanded = !expanded">
        <ProfileAvatar :person="profile.self" />
        <strong>{{ profile.self.username }}</strong>
      </button>
      <Transition name="partner">
        <div v-if="expanded" id="partner-card" class="partner-card">
          <ProfileConnection />
          <div class="card-person">
            <ProfileAvatar :person="profile.partner" />
            <strong>{{ profile.partner.username }}</strong>
          </div>
        </div>
      </Transition>
    </div>
    <p v-if="startDate !== undefined && !editing" class="relationship-summary">
      {{ together === null ? '尚未设置恋爱开始日期' : `我们已经相恋 ${together} 天` }}
    </p>
    <div v-if="!editing && enabled" class="account-actions"><slot /></div>
    <form v-if="editing && startDate !== undefined" @submit.prevent="saveDate">
      <fieldset class="account-fields" :disabled="busy || savingDate">
        <div class="date-fields">
          <label for="relationship-start">恋爱开始日期</label>
          <div class="account-actions">
            <input id="relationship-start" v-model="dateDraft" type="date" :max="today()"
              :class="{ 'date-unset': !dateDraft && !editingDateWithKeys }"
              @keydown="event => { if (/^(\d|ArrowUp|ArrowDown)$/.test(event.key)) editingDateWithKeys = true }"
              @blur="editingDateWithKeys = false">
            <button type="submit" class="account-link">保存日期</button>
          </div>
          <p v-if="dateStatus" role="status">{{ dateStatus }}</p>
          <p v-if="dateError" role="alert">{{ dateError }}</p>
        </div>
      </fieldset>
    </form>
    <form v-if="editing" @submit.prevent="submit">
      <fieldset class="account-fields" :disabled="busy || savingDate">
        <label>用户名
          <input v-model.trim="username" autocomplete="username" required maxlength="100">
        </label>
        <label class="avatar-field">更换头像
          <span class="avatar-picker">
            <span aria-hidden="true">{{ avatarFile?.name || '+选择新头像' }}</span>
            <input type="file" aria-label="选择新头像" accept="image/jpeg,image/png,image/webp" @change="pickAvatar">
          </span>
        </label>
        <label>当前密码
          <input v-model="currentPassword" type="password" autocomplete="current-password" aria-required="true" maxlength="256">
        </label>
        <label>新密码（选填）
          <input v-model="newPassword" type="password" autocomplete="new-password" minlength="12" maxlength="256">
        </label>
        <label v-if="newPassword">确认新密码
          <input v-model="confirmation" type="password" autocomplete="new-password" required minlength="12" maxlength="256">
        </label>
        <div class="account-actions">
          <button class="button" type="submit">保存名片</button>
          <button class="account-link" type="button" @click="reset()">取消</button>
        </div>
      </fieldset>
    </form>
    <p v-if="error" role="alert">{{ error }}</p>
    <button v-if="enabled && !profile && error" class="account-link" type="button" @click="load">重试</button>
    <p v-if="status" role="status">{{ status }}</p>
  </section>
</template>

<style scoped>
.account-settings { position: relative; margin-top: 24px; padding: 16px; }
.profile-row, .partner-card, .account-actions { display: flex; align-items: center; gap: 8px; }
.edit-button { position: absolute; inset: 6px 6px auto auto; width: 44px; min-height: 44px; border: 0; background: transparent; color: var(--rose); padding: 0; }
.profile-row { margin-bottom: 10px; padding-inline-end: 36px; gap: 12px; }
.card-person { display: grid; place-items: center; gap: 6px; min-width: 0; max-width: 120px; text-align: center; overflow-wrap: anywhere; }
button.card-person { background: transparent; color: inherit; border: 0; padding: 0; }
.partner-card { min-width: 0; flex: 1; }
.partner-enter-active, .partner-leave-active { transition: opacity .18s, transform .18s; transform-origin: left center; }
.partner-enter-from, .partner-leave-to { opacity: 0; transform: scaleX(.85) translateX(-6px); }
.account-fields { margin: 0; padding: 0; border: 0; min-width: 0; }
label { display: block; margin-block: 12px; }
input { display: block; width: min(100%, 360px); min-height: 44px; margin-top: 4px; padding: 8px; border: 1px solid #cbaeb8; border-radius: 6px; color: inherit; background: #fffaf7; }
.avatar-picker {
  position: relative; display: grid; place-items: center; width: min(100%, 360px); min-height: 44px;
  box-sizing: border-box; margin-top: 4px; padding: 8px; text-align: center; overflow-wrap: anywhere;
  border: 1px solid #cbaeb8; border-radius: 6px; background: #fffaf7; color: var(--rose);
}
.avatar-picker input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.avatar-picker:focus-within { outline: 2px solid var(--rose); outline-offset: 2px; }
.date-fields label { margin-bottom: 4px; }
.date-fields input { width: auto; max-width: 100%; margin-top: 0; }
.date-unset::-webkit-datetime-edit { opacity: 0; }
.relationship-summary { margin: 12px 0; }
.account-actions { flex-wrap: wrap; }
.account-link { min-height: 44px; padding: 0; border: 0; background: transparent; color: var(--rose); }
.button { border: 0; }
</style>
