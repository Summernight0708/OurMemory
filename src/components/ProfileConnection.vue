<script setup lang="ts">
import { Heart } from '@lucide/vue'
</script>

<template><span class="profile-connection" aria-hidden="true"><Heart :size="14" /></span></template>

<style scoped>
.profile-connection { display: flex; align-items: center; gap: 3px; min-width: 38px; flex: 1; color: #a8475d; }
.profile-connection::before, .profile-connection::after { content: ''; flex: 1; height: 1px; background: currentColor; }
svg { flex: none; }
</style>
