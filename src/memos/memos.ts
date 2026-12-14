import type { Memo, MemoInput } from '../types'
import { daysBetween } from '../dates'
import { ApiError } from '../api'

export function memoInput(memo?: MemoInput): MemoInput {
  return {
    title: memo?.title ?? '',
    body: memo?.body ?? '',
    dueDate: memo?.dueDate ?? null,
    visibility: memo?.visibility ?? 'shared',
    starred: memo?.starred ?? false,
  }
}

export function compareMemos(a: Memo, b: Memo) {
  return Number(b.starred) - Number(a.starred)
    || (a.dueDate ?? '9999-99-99').localeCompare(b.dueDate ?? '9999-99-99')
    || b.createdAt.localeCompare(a.createdAt)
    || b.id.localeCompare(a.id)
}

export function dueTone(date: string | null, currentDate: string) {
  if (!date) return 'undated'
  const days = daysBetween(currentDate, date)
  if (days <= 0) return 'today'
  if (days <= 2) return 'soon'
  if (days <= 7) return 'week'
  return 'later'
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请重试。'
}

export function hasConflict(error: unknown) {
  return error instanceof ApiError && error.status === 409
}
