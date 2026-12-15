import { randomUUID } from 'node:crypto'
import { addDays, nextAnniversary, today } from './dates.mjs'
import { checkVersion as compareVersion, date, fail, memoInput, memoryInput, text } from './validation.mjs'

const visible = "(visibility = 'shared' OR owner = ?)"
const photoFields = 'id, width, height, mime'
const pageSize = 24

export function registerRecords(route, store, now) {
  const day = () => today(now())
  const timestamp = () => now().toISOString()
  const one = (sql, ...args) => store.db.prepare(sql).get(...args)
  const all = (sql, ...args) => store.db.prepare(sql).all(...args)
  const run = (sql, ...args) => store.db.prepare(sql).run(...args)
  const checkVersion = (actual, supplied) => compareVersion(store.revision(actual), supplied)

  function record(table, user, id) {
    const row = one(`SELECT * FROM ${table} WHERE id = ? AND ${visible}`, id, user)
    if (!row) fail(404, '没有找到这条记录。')
    return row
  }

  function unread(table, row, user) {
    return row.visibility === 'shared' &&
      Boolean(one(`SELECT 1 FROM ${table}_unread WHERE record_id = ? AND viewer = ?`, row.id, user))
  }

  function notifyPartner(table, row, user) {
    if (row.visibility === 'shared') {
      run(`INSERT OR IGNORE INTO ${table}_unread (record_id, viewer) VALUES (?, ?)`, row.id, user === 'a' ? 'b' : 'a')
    } else {
      run(`DELETE FROM ${table}_unread WHERE record_id = ?`, row.id)
    }
  }

  function openRecord(table, get, serialize) {
    route('POST', `/api/${table}/:id/open`, ({ params }, user) => store.transaction(() => {
      const row = get(user, params.id)
      run(`DELETE FROM ${table}_unread WHERE record_id = ? AND viewer = ?`, row.id, user)
      return serialize(row, user)
    }))
  }

  function memory(row, user) {
    const tagIds = all('SELECT tag_id FROM memory_tags JOIN tags ON tags.id = tag_id WHERE memory_id = ? ORDER BY fixed DESC, memory_tags.rowid', row.id)
      .map(({ tag_id }) => tag_id)
    const photos = all(`SELECT ${photoFields} FROM photos JOIN memory_photos ON photo_id = photos.id WHERE memory_id = ? ORDER BY position`, row.id)
      .map(({ mime, ...photo }) => mime === 'video/mp4' ? { ...photo, kind: 'video' } : photo)
    return {
      ...JSON.parse(row.payload), id: row.id, date: row.occurred, visibility: row.visibility,
      tagIds, photos, createdAt: row.created_at, version: store.revision(row.version), unread: unread('memories', row, user),
    }
  }

  function memo(row, user) {
    return {
      ...JSON.parse(row.payload), id: row.id, dueDate: row.due, starred: !!row.starred,
      visibility: row.visibility, createdAt: row.created_at, deletedAt: row.deleted_at, version: store.revision(row.version),
      unread: !row.deleted_at && unread('memos', row, user),
    }
  }

  function ownedDraft(user, kind) {
    return one('SELECT payload, version FROM drafts WHERE owner = ? AND kind = ?', user, kind)
  }

  function nextDraftVersion(user, kind, previous = 0) {
    const version = Math.max(previous, one('SELECT version FROM draft_revisions WHERE owner = ? AND kind = ?', user, kind)?.version ?? 0) + 1
    run(`INSERT INTO draft_revisions VALUES (?, ?, ?) ON CONFLICT(owner, kind)
      DO UPDATE SET version = excluded.version`, user, kind, version)
    return version
  }

  function clearDraft(user, kind, version) {
    checkVersion(ownedDraft(user, kind)?.version ?? 0, version)
    run('DELETE FROM drafts WHERE owner = ? AND kind = ?', user, kind)
  }

  function allowedPhoto(id, user, memoryId = '') {
    if (!one(`SELECT p.id FROM photos p LEFT JOIN memory_photos mp ON mp.photo_id = p.id
      WHERE p.id = ? AND (mp.memory_id = ? OR (mp.photo_id IS NULL AND p.owner = ? AND
        NOT EXISTS (SELECT 1 FROM settings WHERE cover_id = p.id)))`, id, memoryId, user)) {
      fail(400, '有照片无法关联，请重新选择。')
    }
  }

  function checkTags(tagIds) {
    for (const tag of tagIds) if (!one('SELECT id FROM tags WHERE id = ?', tag)) fail(400, '标签已变更，请重新选择。')
  }

  for (const [kind, parse] of [['memory', memoryInput], ['memo', memoInput]]) {
    route('GET', '/api/drafts/' + kind, (_request, user) => {
      const draft = ownedDraft(user, kind)
      return draft ? { data: JSON.parse(draft.payload), version: store.revision(draft.version) } : null
    })
    route('PUT', '/api/drafts/' + kind, ({ body }, user) => store.transaction(() => {
      const input = parse(body?.data, true)
      if (kind === 'memory') input.photoIds.forEach((id) => allowedPhoto(id, user))
      const version = ownedDraft(user, kind)?.version ?? 0
      checkVersion(version, body.version)
      const nextVersion = nextDraftVersion(user, kind, version)
      run(`INSERT INTO drafts VALUES (?, ?, ?, ?) ON CONFLICT(owner, kind)
        DO UPDATE SET payload = excluded.payload, version = excluded.version`, user, kind, JSON.stringify(input), nextVersion)
      return { data: input, version: store.revision(nextVersion) }
    }))
    route('DELETE', '/api/drafts/' + kind, ({ query }, user) => {
      clearDraft(user, kind, query.version)
      return { ok: true }
    })
  }

  route('GET', '/api/memories', ({ query }, user) => {
    const term = typeof query.q === 'string' ? query.q.trim().toLocaleLowerCase('zh-CN') : ''
    const selected = typeof query.tags === 'string' ? query.tags.split(',').filter(Boolean) : []
    const when = typeof query.date === 'string' && query.date ? date(query.date) : null
    let cursor = null
    if (query.cursor) {
      if (typeof query.cursor !== 'string' || query.cursor.length > 150) fail(400, '列表游标无效。')
      try { cursor = JSON.parse(Buffer.from(query.cursor, 'base64url').toString()) } catch { fail(400, '列表游标无效。') }
      if (!Array.isArray(cursor) || cursor.length !== 2 || cursor.some((value) => typeof value !== 'string')) fail(400, '列表游标无效。')
    }
    const rows = all(`SELECT * FROM memories WHERE ${visible}
      AND (? IS NULL OR occurred = ?) AND (? IS NULL OR (created_at, id) < (?, ?))
      ORDER BY created_at DESC, id DESC`, user, when, when, cursor?.[0] ?? null, cursor?.[0] ?? null, cursor?.[1] ?? null)
    const items = []
    for (const row of rows) {
      const payload = JSON.parse(row.payload)
      if (term && ![payload.title, payload.body].some((value) => value.toLocaleLowerCase('zh-CN').includes(term))) continue
      const item = memory(row, user)
      if (selected.length && !item.tagIds.some((tag) => selected.includes(tag))) continue
      items.push(item)
      if (items.length > pageSize) break
    }
    const hasMore = items.length > pageSize
    if (hasMore) items.pop()
    const last = items.at(-1)
    return { items, nextCursor: hasMore ? Buffer.from(JSON.stringify([last.createdAt, last.id])).toString('base64url') : null }
  })

  const visibleMemory = (user, id) => record('memories', user, id)
  route('GET', '/api/memories/:id', ({ params }, user) => memory(visibleMemory(user, params.id), user))
  openRecord('memories', visibleMemory, memory)
  function saveMemory(request, user) {
    return store.transaction(() => {
      const input = memoryInput(request.body)
      checkTags(input.tagIds)
      const row = request.params.id ? record('memories', user, request.params.id) : null
      const id = row?.id ?? randomUUID()
      input.photoIds.forEach((photoId) => allowedPhoto(photoId, user, id))
      const payload = JSON.stringify({ title: input.title, body: input.body })
      const nowString = timestamp()
      if (row) {
        checkVersion(row.version, request.body.version)
        run('UPDATE memories SET payload = ?, occurred = ?, visibility = ?, owner = ?, updated_at = ?, version = version + 1 WHERE id = ?',
          payload, input.date, input.visibility, row.visibility === 'shared' && input.visibility === 'private' ? user : row.owner, nowString, id)
      } else {
        clearDraft(user, 'memory', request.body.version)
        run('INSERT INTO memories VALUES (?, ?, ?, ?, ?, ?, ?, 1)', id, user, payload, input.date, input.visibility, nowString, nowString)
      }
      const removed = all('SELECT photo_id FROM memory_photos WHERE memory_id = ?', id)
        .filter(({ photo_id }) => !input.photoIds.includes(photo_id))
      run('DELETE FROM memory_tags WHERE memory_id = ?', id)
      run('DELETE FROM memory_photos WHERE memory_id = ?', id)
      input.tagIds.forEach((tagId) => run('INSERT INTO memory_tags VALUES (?, ?)', id, tagId))
      input.photoIds.forEach((photoId, index) => run('INSERT INTO memory_photos VALUES (?, ?, ?)', id, photoId, index))
      removed.forEach(({ photo_id }) => run('DELETE FROM photos WHERE id = ?', photo_id))
      const saved = visibleMemory(user, id)
      notifyPartner('memories', saved, user)
      return memory(saved, user)
    })
  }
  route('POST', '/api/memories', saveMemory)
  route('PUT', '/api/memories/:id', saveMemory)

  route('GET', '/api/calendar', ({ query }, user) => {
    const start = date(typeof query.month === 'string' ? query.month + '-01' : undefined).slice(0, 7)
    const results = all(`SELECT DISTINCT occurred, tag_id, fixed FROM memories
      JOIN memory_tags ON memories.id = memory_id JOIN tags ON tags.id = tag_id
      WHERE ${visible} AND occurred LIKE ? ORDER BY occurred, fixed DESC, tag_id`, user, start + '-%')
    const days = {}
    for (const { occurred, tag_id } of results) {
      const tags = days[occurred] ??= []
      if (tags.length < 3) tags.push(tag_id)
    }
    return days
  })

  route('GET', '/api/anniversaries', (_request, user) => {
    const rows = all(`SELECT memories.* FROM memories JOIN memory_tags ON memories.id = memory_id
      WHERE ${visible} AND tag_id = 'anniversary'`, user)
    const current = day()
    return rows.map((row) => ({ memory: memory(row, user), ...nextAnniversary(row.occurred, current) }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.memory.title.localeCompare(b.memory.title, 'zh-CN'))
  })

  const publicTag = ({ id, name, fixed }) => ({ id, name, fixed: !!fixed })
  route('GET', '/api/tags', (_request, user) => all(`SELECT tags.*, COUNT(memories.id) AS usage FROM tags
    LEFT JOIN memory_tags ON tags.id = tag_id LEFT JOIN memories ON memories.id = memory_id
    AND ${visible} GROUP BY tags.id ORDER BY fixed DESC, CASE WHEN fixed = 1 THEN tags.rowid ELSE 0 END, usage DESC, name`, user).map(publicTag))
  route('POST', '/api/tags', ({ body }) => {
    const name = text(body?.name, 40, true).trim()
    if (one('SELECT id FROM tags WHERE name = ?', name)) fail(409, '这个标签已经存在。')
    const id = randomUUID()
    run('INSERT INTO tags VALUES (?, ?, 0)', id, name)
    return { id, name, fixed: false }
  })
  function customTag(id) {
    const tag = one('SELECT * FROM tags WHERE id = ? AND fixed = 0', id)
    if (!tag) fail(404, '没有找到这个自定义标签。')
    return tag
  }
  function rewriteDraftTags(oldId, newId) {
    for (const draft of all("SELECT owner, payload, version FROM drafts WHERE kind = 'memory'")) {
      const payload = JSON.parse(draft.payload)
      if (!payload.tagIds.includes(oldId)) continue
      payload.tagIds = [...new Set(payload.tagIds.flatMap((id) => id === oldId ? (newId ? [newId] : []) : [id]))]
      const revision = nextDraftVersion(draft.owner, 'memory', draft.version)
      run("UPDATE drafts SET payload = ?, version = ? WHERE owner = ? AND kind = 'memory'", JSON.stringify(payload), revision, draft.owner)
    }
  }
  route('PATCH', '/api/tags/:id', ({ params, body }) => store.transaction(() => {
    const prior = customTag(params.id)
    const name = text(body?.name, 40, true).trim()
    const target = one('SELECT * FROM tags WHERE name = ? AND id <> ?', name, prior.id)
    if (target) {
      if (body.merge !== true) fail(409, '同名标签已存在，请确认合并。')
      run('UPDATE memories SET version = version + 1 WHERE id IN (SELECT memory_id FROM memory_tags WHERE tag_id = ?)', prior.id)
      run('INSERT OR IGNORE INTO memory_tags SELECT memory_id, ? FROM memory_tags WHERE tag_id = ?', target.id, prior.id)
      rewriteDraftTags(prior.id, target.id)
      run('DELETE FROM tags WHERE id = ?', prior.id)
      return publicTag(target)
    }
    run('UPDATE tags SET name = ? WHERE id = ?', name, prior.id)
    return { id: prior.id, name, fixed: false }
  }))
  route('DELETE', '/api/tags/:id', ({ params }) => store.transaction(() => {
    const tag = customTag(params.id)
    run('UPDATE memories SET version = version + 1 WHERE id IN (SELECT memory_id FROM memory_tags WHERE tag_id = ?)', tag.id)
    rewriteDraftTags(tag.id, null)
    run('DELETE FROM tags WHERE id = ?', tag.id)
    return { ok: true }
  }))

  function sweepMemos() {
    const current = day()
    run(`UPDATE memos SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', due || 'T16:00:00Z'),
      version = version + 1 WHERE deleted_at IS NULL AND due < ?`, current)
    for (const row of all('SELECT id, deleted_at FROM memos WHERE deleted_at IS NOT NULL')) {
      const entered = today(new Date(row.deleted_at))
      const midnight = Date.parse(row.deleted_at) === Date.parse(addDays(entered, -1) + 'T16:00:00Z')
      if (addDays(entered, midnight ? 7 : 8) <= current) run('DELETE FROM memos WHERE id = ?', row.id)
    }
  }

  function checkMemoRetention(due) {
    if (due && addDays(due, 8) <= day()) {
      fail(400, '该截止日期已超出回收站保留期，请选择较新的日期或清除截止日期。')
    }
  }

  route('GET', '/api/memos', (_request, user) => all(`SELECT * FROM memos WHERE ${visible} AND deleted_at IS NULL
    ORDER BY starred DESC, due IS NULL, due, created_at DESC, id DESC`, user).map(row => memo(row, user)))
  route('GET', '/api/memos/trash', (_request, user) => all(`SELECT * FROM memos WHERE ${visible} AND deleted_at IS NOT NULL
    ORDER BY deleted_at DESC, id DESC`, user).map(row => memo(row, user)))
  function activeMemo(user, id) {
    const row = record('memos', user, id)
    if (row.deleted_at) fail(404, '这条备忘录在回收站。')
    return row
  }
  route('GET', '/api/memos/:id', ({ params }, user) => memo(activeMemo(user, params.id), user))
  openRecord('memos', activeMemo, memo)
  route('POST', '/api/memos', ({ body }, user) => store.transaction(() => {
    const input = memoInput(body)
    checkMemoRetention(input.dueDate)
    clearDraft(user, 'memo', body.version)
    const id = randomUUID()
    const time = timestamp()
    run('INSERT INTO memos VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 1)', id, user,
      JSON.stringify({ title: input.title, body: input.body }), input.dueDate, input.visibility, Number(input.starred), time, time)
    sweepMemos()
    const saved = record('memos', user, id)
    notifyPartner('memos', saved, user)
    return memo(saved, user)
  }))
  route('PUT', '/api/memos/:id', ({ params, body }, user) => store.transaction(() => {
    const row = activeMemo(user, params.id)
    const input = memoInput(body)
    checkMemoRetention(input.dueDate)
    checkVersion(row.version, body.version)
    const owner = row.visibility === 'shared' && input.visibility === 'private' ? user : row.owner
    run('UPDATE memos SET payload = ?, due = ?, visibility = ?, owner = ?, starred = ?, updated_at = ?, version = version + 1 WHERE id = ?',
      JSON.stringify({ title: input.title, body: input.body }), input.dueDate, input.visibility, owner, Number(input.starred), timestamp(), row.id)
    sweepMemos()
    const saved = record('memos', user, row.id)
    notifyPartner('memos', saved, user)
    return memo(saved, user)
  }))
  route('DELETE', '/api/memos/:id', ({ params, query }, user) => {
    const row = record('memos', user, params.id)
    if (row.deleted_at) fail(404, '这条备忘录已在回收站。')
    checkVersion(row.version, query.version)
    run('UPDATE memos SET deleted_at = ?, version = version + 1 WHERE id = ?', timestamp(), row.id)
    return { ok: true }
  })
  route('POST', '/api/memos/:id/restore', ({ params, body }, user) => {
    const row = record('memos', user, params.id)
    if (!row.deleted_at) fail(409, '这条备忘录已恢复。')
    checkVersion(row.version, body?.version)
    const due = date(body?.dueDate, true)
    if (due && due < day()) fail(400, '请选择今天、未来日期，或清除截止日期。')
    run('UPDATE memos SET due = ?, deleted_at = NULL, updated_at = ?, version = version + 1 WHERE id = ?', due, timestamp(), row.id)
    return memo(record('memos', user, row.id), user)
  })
  route('DELETE', '/api/memos/:id/permanent', ({ params, query }, user) => {
    const row = record('memos', user, params.id)
    if (!row.deleted_at) fail(409, '请先将备忘录移入回收站。')
    checkVersion(row.version, query.version)
    run('DELETE FROM memos WHERE id = ?', row.id)
    return { ok: true }
  })

  return function sweep() {
    sweepMemos()
    run(`DELETE FROM photos WHERE created_at < ? AND id NOT IN (SELECT photo_id FROM memory_photos)
      AND NOT EXISTS (SELECT 1 FROM settings WHERE cover_id = photos.id)
      AND NOT EXISTS (SELECT 1 FROM drafts, json_each(payload, '$.photoIds') WHERE kind = 'memory' AND value = photos.id)`,
    new Date(now().getTime() - 86_400_000).toISOString())
  }
}

