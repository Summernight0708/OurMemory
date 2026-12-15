<script setup lang="ts">
import { Settings } from '@lucide/vue'
import { computed, onMounted, ref } from 'vue'
import { api } from '../api'
import { relationshipDays } from '../dates'
import type { SiteSettings } from '../types'
import '@fontsource/allura/400.css'
import '../memories/journal.css'

const settings = ref<SiteSettings>()
const error = ref('')
const together = computed(() => relationshipDays(settings.value?.startDate))

async function load() {
  error.value = ''
  try { settings.value = await api<SiteSettings>('/api/settings') }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '无法读取封面。' }
}
onMounted(load)
</script>

<template>
  <main class="cover" id="content">
    <RouterLink class="cover-settings" to="/settings" aria-label="设置"><Settings :size="20" aria-hidden="true" /></RouterLink>
    <div v-if="settings?.coverId" class="cover-photo">
      <img :src="`/api/photos/${settings.coverId}/view`" alt="我们的封面照片">
    </div>
    <h1 class="cover-wordmark">OurMemory</h1>
    <p v-if="together !== null" class="together">我们已经在一起 <strong>{{ together }}</strong> 天</p>
    <p v-if="settings?.message" class="cover-message">{{ settings.message }}</p>
    <p v-if="error" role="alert"><span class="cover-feedback">{{ error }}</span> <button type="button" @click="load">重试</button></p>
    <RouterLink class="button" to="/calendar">进入我们的世界</RouterLink>
  </main>
</template>

<style scoped>
.cover-photo img { display: block; width: 100%; max-height: 19svh; object-fit: contain; }
.cover-wordmark {
  font-family: "Allura", cursive;
  font-size: clamp(3.5rem, 12vw, 6.5rem);
  font-weight: 400;
  line-height: 1;
  text-align: center;
}
.cover:has(.together) .cover-wordmark { margin-bottom: 8px; }
.together { margin: 0 0 24px; font-family: var(--journal-font); font-size: clamp(1.25rem, 6vw, 2.6rem); text-align: center; }
.together strong { color: var(--rose, #8d3f57); }
.cover-message, .cover-feedback { font-family: "Allura", var(--journal-font); }
.cover-message {
  margin: -10px 0 24px;
  max-width: 40ch;
  font-size: clamp(1.15rem, 4vw, 1.5rem);
  overflow-wrap: anywhere;
  white-space: pre-line;
  text-align: center;
}
</style>
