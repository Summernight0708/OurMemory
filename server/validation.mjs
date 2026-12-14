import { today, validDate } from './dates.mjs'

export function fail(statusCode, message) {
  throw Object.assign(new Error(message), { statusCode })
}

export function text(value, max, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    fail(400, '文本内容无效或超出长度限制。')
  }
  return value
}

export function date(value, optional = false) {
  if (optional && value === null) return null
  if (!validDate(value)) fail(400, '请选择有效日期。')
  return value
}

function visibility(value) {
  if (value !== 'shared' && value !== 'private') fail(400, '请选择可见范围。')
  return value
}

function ids(values, max) {
  if (!Array.isArray(values) || values.length > max || values.some((value) => typeof value !== 'string' || value.length > 64)) {
    fail(400, '标签或照片选择无效。')
  }
  return [...new Set(values)]
}

export function memoryInput(value, draft = false) {
  return {
    title: text(value?.title, 160, !draft).trim(),
    body: text(value?.body, 50_000),
    date: value?.date || !draft ? date(value?.date) : today(),
    visibility: visibility(value?.visibility),
    tagIds: ids(value?.tagIds, 3),
    photoIds: ids(value?.photoIds, 30),
  }
}

export function memoInput(value, draft = false) {
  if (typeof value?.starred !== 'boolean') fail(400, '星标状态无效。')
  return {
    title: text(value.title, 160, !draft).trim(),
    body: text(value.body, 50_000),
    dueDate: date(value.dueDate, true),
    visibility: visibility(value.visibility),
    starred: value.starred,
  }
}

export function checkVersion(actual, supplied) {
  if (typeof supplied !== 'number' && typeof supplied !== 'string') fail(409, '记录已更新，请重新加载后再保存。')
  if (String(actual) !== String(supplied)) fail(409, '记录已更新，请重新加载后再保存。')
}
