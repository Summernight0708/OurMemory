import { Flower2, Heart, Map as MapIcon, Notebook, Sparkles, Tag as TagIcon } from '@lucide/vue'
import type { Tag } from '../types'

const fixedDesigns = new Map([
  ['纪念日', { icon: Heart, color: '#b24e70' }],
  ['旅游', { icon: MapIcon, color: '#3d7974' }],
  ['日常', { icon: Notebook, color: '#845637' }],
  ['节日', { icon: Sparkles, color: '#8b549a' }],
  ['约会', { icon: Flower2, color: '#af553a' }],
])

export function tagDesign(tag: Tag) {
  return (tag.fixed && fixedDesigns.get(tag.name)) || { icon: TagIcon, color: '#6b6486' }
}

export function photoUrl(id: string, size: 'thumb' | 'view' | 'original' = 'thumb') {
  return `/api/photos/${encodeURIComponent(id)}/${size}`
}

export function photoPreviewRatio({ width, height }: { width: number; height: number }) {
  return Math.min(2, Math.max(2 / 3, width / height))
}

export function dateLabel(date: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric',
  }).format(new Date(`${date}T00:00:00Z`))
}

export function returnPath(from: unknown): string {
  return typeof from === 'string' && /^\/(memories(?:\?|$)|anniversaries(?:\?|$)|calendar(?:\?|$))/.test(from)
    ? from
    : '/memories'
}

