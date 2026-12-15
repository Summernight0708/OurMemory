<script setup lang="ts">
import { Heart } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { useRoute } from 'vue-router'
import { api, ApiError, sessionExpired } from './api'
import { navigation } from './navigation'
import LoginView from './views/LoginView.vue'
import ProfileAvatar from './components/ProfileAvatar.vue'
import ProfileConnection from './components/ProfileConnection.vue'
import { relationshipDays, today } from './dates'
import type { Profile, SiteSettings } from './types'

const route = useRoute()
const session = ref<'loading' | 'guest' | 'ready' | 'error'>('loading')
const canLogout = ref(false)
const profile = ref<Profile>()
const startDate = ref<string | null>(null)
const cardOpen = ref(false)
const relationshipDay = ref(today())
const together = computed(() => relationshipDays(startDate.value, relationshipDay.value))
const viewport = window.visualViewport
let wallpaperWidth = 0
let wallpaperHeight = 0

function resizeWallpaper() {
  const { clientWidth: width, clientHeight: height, style } = document.documentElement
  // Android WebView can shrink the whole layout when the keyboard opens.
  if (width !== wallpaperWidth || height > wallpaperHeight) {
    wallpaperWidth = width
    wallpaperHeight = height
    style.setProperty('--wallpaper-height', `${height}px`)
  }
  // Some browsers pan the visible area to bring the focused field into view.
  const offset = viewport && Math.abs(viewport.scale - 1) < 0.01 ? viewport.offsetTop : 0
  style.setProperty('--wallpaper-top', `${offset}px`)
}

async function loadProfile() {
  relationshipDay.value = today()
  const [account, settings] = await Promise.allSettled([
    api<Profile>('/api/auth/profile'), api<SiteSettings>('/api/settings'),
  ])
  if (session.value !== 'ready') return
  if (account.status === 'fulfilled') profile.value = account.value
  if (settings.status === 'fulfilled') startDate.value = settings.value.startDate
}

async function checkSession() {
  session.value = 'loading'
  try {
    const identity = await api<{ canLogout: boolean }>('/api/me')
    canLogout.value = identity.canLogout
    session.value = 'ready'
    if (canLogout.value) void loadProfile()
  } catch (cause) {
    session.value = cause instanceof ApiError && cause.status === 401 ? 'guest' : 'error'
  }
}

function requireLogin() {
  session.value = 'guest'
  profile.value = undefined
  startDate.value = null
  cardOpen.value = false
  window.scrollTo(0, 0)
}
watch(() => route.path, () => { cardOpen.value = false })

onMounted(() => {
  window.addEventListener(sessionExpired, requireLogin)
  resizeWallpaper()
  window.addEventListener('resize', resizeWallpaper)
  viewport?.addEventListener('resize', resizeWallpaper)
  viewport?.addEventListener('scroll', resizeWallpaper)
  void checkSession()
})
onBeforeUnmount(() => {
  window.removeEventListener(sessionExpired, requireLogin)
  window.removeEventListener('resize', resizeWallpaper)
  viewport?.removeEventListener('resize', resizeWallpaper)
  viewport?.removeEventListener('scroll', resizeWallpaper)
})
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
      <PopoverRoot v-if="canLogout" v-model:open="cardOpen">
        <PopoverTrigger class="profile-trigger" aria-label="打开个人名片" @click="loadProfile">
          <ProfileAvatar :person="profile?.self" />
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent class="profile-popover profile-card-surface" align="end" :side-offset="9" :collision-padding="12">
            <div v-if="profile" class="profile-pair">
              <strong>{{ profile.self.username }}</strong>
              <ProfileConnection />
              <strong>{{ profile.partner.username }}</strong>
            </div>
            <p v-if="together !== null">我们已经相恋 <strong>{{ together }}</strong> 天</p>
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>
    </header>
    <RouterView v-slot="{ Component, route: activeRoute }">
      <Transition name="page" mode="out-in">
        <component :is="Component" :key="activeRoute.path" id="content"
          v-bind="activeRoute.path === '/settings' ? { canLogout, onLogout: requireLogin, onProfileChanged: loadProfile } : {}" />
      </Transition>
    </RouterView>
  </template>
</template>

<style scoped>
.profile-trigger { display: inline-grid; place-items: center; width: 44px; min-height: 44px; flex: none; border: 0; border-radius: 50%; padding: 0; background: transparent; }
.site-header:has(.profile-trigger) nav { margin-inline-start: auto; }
.profile-pair { display: grid; grid-template-columns: minmax(0, auto) minmax(38px, 1fr) minmax(0, auto); align-items: center; gap: 8px; }
.profile-pair strong { overflow-wrap: anywhere; }
</style>
