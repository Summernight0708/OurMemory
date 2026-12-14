<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { api, json } from '../api'

const emit = defineEmits<{ 'password-changed': [] }>()
const account = ref<{ username: string }>()
const mode = ref<'username' | 'password'>()
const username = ref('')
const currentPassword = ref('')
const newPassword = ref('')
const confirmation = ref('')
const busy = ref(false)
const error = ref('')
const status = ref('')

async function load() {
  error.value = ''
  try { account.value = await api('/api/auth/account') }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '读取账号失败。' }
}

function open(value?: 'username' | 'password') {
  mode.value = value
  username.value = account.value?.username ?? ''
  currentPassword.value = ''
  newPassword.value = ''
  confirmation.value = ''
  error.value = ''
  status.value = ''
}

async function save() {
  error.value = ''
  const changingPassword = mode.value === 'password'
  if (changingPassword && newPassword.value !== confirmation.value) {
    error.value = '两次输入的新密码不一致。'
    return
  }
  busy.value = true
  try {
    account.value = await api('/api/auth/account', json('PUT', {
      currentPassword: currentPassword.value,
      ...(changingPassword ? { newPassword: newPassword.value } : { username: username.value }),
    }))
    open()
    if (changingPassword) emit('password-changed')
    else status.value = '用户名已更新。'
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '保存失败，请重试。'
  } finally { busy.value = false }
}

onMounted(load)
</script>

<template>
  <section class="empty account-settings" aria-labelledby="account-heading">
    <h2 id="account-heading">账号安全</h2>
    <p v-if="account">当前用户名 <strong>{{ account.username }}</strong></p>
    <div v-if="!mode" class="account-actions">
      <button v-if="account" class="account-link" type="button" @click="open('username')">修改用户名</button>
      <button v-if="account" class="account-link" type="button" @click="open('password')">修改密码</button>
      <slot />
    </div>
    <form v-if="mode" @submit.prevent="save">
      <label v-if="mode === 'username'">新用户名
        <input v-model.trim="username" autocomplete="username" required maxlength="100">
      </label>
      <label>当前密码
        <input v-model="currentPassword" type="password" autocomplete="current-password" required maxlength="256">
      </label>
      <template v-if="mode === 'password'">
        <label>新密码
          <input v-model="newPassword" type="password" autocomplete="new-password" required minlength="12" maxlength="256">
        </label>
        <label>确认新密码
          <input v-model="confirmation" type="password" autocomplete="new-password" required minlength="12" maxlength="256">
        </label>
        <p>密码更新后，你的设备需要重新登录。</p>
      </template>
      <div class="account-actions">
        <button class="button" type="submit" :disabled="busy">保存</button>
        <button class="account-link" type="button" :disabled="busy" @click="open()">取消</button>
      </div>
    </form>
    <p v-if="error" role="alert">{{ error }}</p>
    <button v-if="!account && error" class="account-link" type="button" @click="load">重试</button>
    <p v-if="status" role="status">{{ status }}</p>
  </section>
</template>

<style scoped>
.account-settings { margin-top: 24px; padding: 16px; }
h2 { margin: 0; font-size: 1.15rem; }
label { display: block; margin-block: 12px; }
input { display: block; width: min(100%, 360px); min-height: 44px; margin-top: 4px; padding: 8px; border: 1px solid #cbaeb8; border-radius: 6px; color: inherit; background: #fffaf7; }
.account-actions { display: flex; flex-wrap: wrap; gap: 4px 16px; align-items: center; }
.account-link { min-height: 44px; padding: 0; border: 0; background: transparent; color: var(--rose); }
.button { border: 0; }
</style>
