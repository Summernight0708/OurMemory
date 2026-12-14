export type Visibility = 'shared' | 'private'
export interface Tag { id: string; name: string; fixed: boolean }
export interface Photo { id: string; width: number; height: number }
export interface MemoryInput {
  title: string
  body: string
  date: string
  visibility: Visibility
  tagIds: string[]
  photoIds: string[]
}
export interface Memory extends Omit<MemoryInput, 'photoIds'> {
  id: string
  createdAt: string
  version: number
  photos: Photo[]
}
export interface MemoInput {
  title: string
  body: string
  dueDate: string | null
  visibility: Visibility
  starred: boolean
}
export interface Memo extends MemoInput {
  id: string
  createdAt: string
  deletedAt: string | null
  version: number
}
export interface Draft<T> { data: T; version: number }
export interface SiteSettings { startDate: string | null; message: string; coverId: string | null; version: number }
