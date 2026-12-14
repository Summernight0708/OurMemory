<script setup lang="ts">
import { Heart } from '@lucide/vue'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { api, ApiError, sessionExpired } from './api'
import { navigation } from './navigation'
import LoginView from './views/LoginView.vue'

const route = useRoute()
const session = ref<'loading' | 'guest' | 'ready' | 'error'>('loading')
const canLogout = ref(false)

async function checkSession() {
  session.value = 'loading'
  try {
    const identity = await api<{ canLogout: boolean }>('/api/me')
    canLogout.value = identity.canLogout
    session.value = 'ready'
  } catch (cause) {
    session.value = cause instanceof ApiError && cause.status === 401 ? 'guest' : 'error'
  }
}

function requireLogin() {
  session.value = 'guest'
  window.scrollTo(0, 0)
}

onMounted(() => {
  window.addEventListener(sessionExpired, requireLogin)
  void checkSession()
})
onBeforeUnmount(() => window.removeEventListener(sessionExpired, requireLogin))
</script>

<template>
  <LoginView v-if="session === 'guest'" @login="checkSession" />
  <main v-else-if="session !== 'ready'" class="page" id="content">
    <p v-if="session === 'loading'" role="status">正在连接 OurMemory…</p>
    <template v-else>
      <p role="alert">暂时无法连接 OurMemory。</p>
      <button type="button" @click="checkSession">重试</button>
    </template>
  </main>
  <template v-else>
    <a class="skip-link" href="#content">跳转到内容</a>
    <header v-if="route.path !== '/'" class="site-header">
      <RouterLink to="/" class="wordmark">OurMemory<Heart :size="16" aria-hidden="true" /></RouterLink>
      <nav aria-label="主导航">
        <RouterLink v-for="item in navigation" :key="item.path" :to="item.path"
          :class="{ 'section-active': route.path.startsWith(item.path + '/') }">
          <component :is="item.icon" :size="17" aria-hidden="true" />{{ item.label }}
        </RouterLink>
      </nav>
    </header>
    <RouterView v-slot="{ Component, route: activeRoute }">
      <Transition name="page" mode="out-in">
        <component :is="Component" :key="activeRoute.path" id="content"
          v-bind="activeRoute.path === '/settings' ? { canLogout, onLogout: requireLogin } : {}" />
      </Transition>
    </RouterView>
  </template>
</template>
