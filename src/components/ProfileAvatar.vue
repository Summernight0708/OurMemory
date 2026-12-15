<script setup lang="ts">
import { UserRound } from '@lucide/vue'
import type { Person } from '../types'

defineProps<{ person?: Person }>()
</script>

<template>
  <span class="profile-avatar" aria-hidden="true">
    <img v-if="person?.avatar" :src="person.avatar" alt="">
    <span v-else-if="person?.username">{{ Array.from(person.username)[0] }}</span>
    <UserRound v-else :size="19" />
  </span>
</template>

<style scoped>
.profile-avatar { display: inline-grid; place-items: center; width: var(--avatar-size, 40px); aspect-ratio: 1; flex: none; overflow: hidden; border: 1px solid #e4c8cf; border-radius: 50%; color: #8d3f57; background: #f7e8eb; font-weight: 650; }
img { display: block; width: 100%; height: 100%; object-fit: cover; }
</style>
