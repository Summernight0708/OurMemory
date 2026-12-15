<script setup lang="ts">
import { Play, X } from '@lucide/vue'
import { DialogClose, DialogContent, DialogOverlay, DialogPortal, DialogRoot, DialogTitle, DialogTrigger } from 'reka-ui'
import { photoPreviewRatio, photoUrl } from '../memories/presentation'
import type { Photo } from '../types'

defineProps<{ video: Photo }>()
</script>

<template>
  <DialogRoot>
    <DialogTrigger class="memory-video-trigger" aria-label="播放视频">
      <img :src="photoUrl(video.id)" :width="video.width" :height="video.height"
        :style="{ aspectRatio: photoPreviewRatio(video) }" alt="" loading="lazy" decoding="async">
      <span class="play-badge" aria-hidden="true"><Play :size="23" fill="currentColor" /></span>
    </DialogTrigger>
    <DialogPortal>
      <DialogOverlay class="video-overlay" />
      <DialogContent class="video-dialog" :aria-describedby="undefined">
        <div class="video-heading">
          <DialogTitle>回忆视频</DialogTitle>
          <DialogClose class="video-close" aria-label="关闭视频"><X :size="22" aria-hidden="true" /></DialogClose>
        </div>
        <video :src="`/api/photos/${encodeURIComponent(video.id)}/stream`" controls playsinline autoplay />
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.memory-video-trigger { position: relative; display: block; width: 100%; padding: 0; border: 0; border-radius: 7px; overflow: hidden; background: #f3e4e3; }
.memory-video-trigger img { display: block; width: 100%; height: auto; object-fit: cover; }
.play-badge { position: absolute; top: 50%; left: 50%; translate: -50% -50%; display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; background: #492e37bb; color: white; }
.video-overlay { position: fixed; inset: 0; z-index: 30; background: #271820a8; }
.video-dialog { position: fixed; inset: 50% auto auto 50%; translate: -50% -50%; z-index: 31; width: min(840px, calc(100vw - 24px)); max-height: 90dvh; padding: 12px; border-radius: 9px; background: #fffaf7; overflow: auto; }
.video-heading { display: flex; align-items: center; justify-content: space-between; }
.video-heading h2 { margin: 0; font-size: 1rem; }
.video-close { display: grid; place-items: center; width: 44px; height: 44px; padding: 0; border: 0; background: transparent; }
video { display: block; width: 100%; max-height: 74dvh; background: #2b2025; }
</style>
