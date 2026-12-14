<script setup lang="ts">
import { ref } from 'vue'
import { api, ApiError, json } from '../api'

const emit = defineEmits<{ login: [] }>()
const username = ref('')
const password = ref('')
const busy = ref(false)
const error = ref('')

async function login() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await api('/api/auth/login', json('POST', { username: username.value, password: password.value }))
    password.value = ''
    emit('login')
  } catch (cause) {
    error.value = cause instanceof ApiError ? cause.message : '连接失败，请稍后重试。'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="page login-page" id="content">
    <form class="empty login-form" @submit.prevent="login">
      <h1 class="wordmark">OurMemory</h1>
      <label for="login-username">账号</label>
      <input id="login-username" v-model.trim="username" autocomplete="username"
        autocapitalize="none" spellcheck="false" maxlength="100" required>
      <label for="login-password">密码</label>
      <input id="login-password" v-model="password" type="password"
        autocomplete="current-password" maxlength="256" required>
      <p v-if="error" role="alert">{{ error }}</p>
      <button class="button" type="submit" :disabled="busy">{{ busy ? '正在登录…' : '登录' }}</button>
    </form>
  </main>
</template>

<style scoped>
.login-page { display: grid; place-items: center; min-height: 85svh; padding: 24px 16px; }
.login-form { display: grid; width: min(100%, 360px); gap: 8px; padding: 28px; background: #fffaf7ed; }
h1 { margin: 0 0 16px; font-size: 2rem; }
label { margin-top: 4px; }
input { width: 100%; min-height: 44px; border: 1px solid #cbaeb8; border-radius: 6px; padding: 8px 10px; font: inherit; color: inherit; background: #fffaf7; }
p { margin: 4px 0 0; }
button { justify-content: center; margin-top: 12px; border: 0; }
</style>
