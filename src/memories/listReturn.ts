import type { Memory } from '../types'

export interface MemoryPage { items: Memory[]; nextCursor: string | null }

let saved: { key: string; page: MemoryPage; scrollY: number; outdated: boolean } | undefined

export function rememberList(key: string, page: MemoryPage, scrollY: number) {
  saved = { key, page, scrollY, outdated: false }
}

export function takeList(key: string) {
  const previous = saved
  saved = undefined
  return previous?.key === key ? previous : undefined
}

export function invalidateRememberedList() {
  if (saved) saved.outdated = true
}
