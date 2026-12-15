import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { backup } from 'node:sqlite'
import sharp from 'sharp'
import { createApp } from './app.mjs'
import { createAuthentication, hashPassword } from './auth.mjs'
import { openStore } from './store.mjs'

const origin = 'https://ourmemory.example.com'
const users = { a: 'first', b: 'second' }
const passwords = { a: 'First test password', b: 'Second test password' }
const [firstHash, secondHash] = await Promise.all([hashPassword(passwords.a), hashPassword(passwords.b)])
const privateMemory = { title: '上海', body: '一起看海', date: '2024-02-29', visibility: 'private', tagIds: ['anniversary'], photoIds: [] }
const sharedMemo = { title: '约会', body: '', dueDate: '2026-12-10', visibility: 'shared', starred: false }

async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'ourmemory-api-'))
  let date = new Date('2026-12-10T10:00:00Z')
  const store = openStore(directory)
  const now = () => date
  const database = join(directory, 'accounts.sqlite')
  const authentication = createAuthentication({ users, hashes: { a: firstHash, b: secondHash }, origin, now, database })
  const apkPath = join(directory, 'OurMemory.apk')
  const app = createApp({ store, authentication, origin, now, apkPath })
  t.after(async () => {
    await app.close()
    store.close()
    await rm(directory, { recursive: true, force: true })
  })
  const login = (id, password = passwords[id], headers = { origin }) => app.inject({
    method: 'POST', url: '/api/auth/login', headers, payload: { username: users[id], password },
  })
  const cookie = async (id) => {
    const response = await login(id)
    assert.equal(response.statusCode, 200, response.body)
    return { cookie: response.headers['set-cookie'].split(';')[0] }
  }
  const A = await cookie('a')
  const B = await cookie('b')
  return {
    store, directory, database, apkPath,
    A, B, login, cookie,
    time: (value) => { date = new Date(value) },
    request: (method, url, payload, headers = A) => app.inject({ method, url, headers: { origin, ...headers }, payload }),
  }
}

test('requires a configured identity and accepts only same-origin browser writes', async (t) => {
  const { request, A, B } = await setup(t)
  assert.equal((await request('GET', '/api/settings', undefined, {})).statusCode, 401)
  assert.deepEqual((await request('GET', '/api/me')).json(), { id: 'a', canLogout: true })
  assert.deepEqual((await request('GET', '/api/me', undefined, B)).json(), { id: 'b', canLogout: true })
  const response = await request('POST', '/api/memos', { ...sharedMemo, version: 0 }, { ...A, origin: 'https://unrelated.example.com' })
  assert.equal(response.statusCode, 403)
})

test('shared updates are unread only for the partner until they open the record', async (t) => {
  const { request, A, B } = await setup(t)
  const read = async (method, path, body, user) => {
    const response = await request(method, path, body, user)
    assert.equal(response.statusCode, 200, response.body)
    return response.json()
  }
  for (const [collection, fields] of [
    ['memories', { ...privateMemory, visibility: 'shared' }],
    ['memos', sharedMemo],
  ]) {
    const base = '/api/' + collection
    const created = await read('POST', base, { ...fields, version: 0 }, A)
    const path = base + '/' + created.id
    assert.equal(created.unread, false)
    const listed = await read('GET', base, undefined, B)
    assert.equal((listed.items ?? listed).find(item => item.id === created.id).unread, true)
    assert.equal((await read('GET', path, undefined, B)).unread, true)
    assert.equal((await read('POST', path + '/open', undefined, B)).unread, false)
    assert.equal((await read('GET', path, undefined, B)).unread, false)

    const changed = await read('PUT', path, { ...fields, body: '对方更新', version: created.version }, B)
    assert.equal(changed.unread, false)
    assert.equal((await read('GET', path, undefined, A)).unread, true)
    await read('POST', path + '/open', undefined, A)
    const sharedAgain = await read('PUT', path, { ...fields, body: '再次更新', version: changed.version }, B)
    assert.equal((await read('GET', path, undefined, A)).unread, true)
    const hidden = await read('PUT', path, { ...fields, visibility: 'private', version: sharedAgain.version }, B)
    assert.equal(hidden.unread, false)
    assert.equal((await request('POST', path + '/open', undefined, A)).statusCode, 404)
  }
})

test('login protects credentials, revokes sessions, expires them and limits password attempts', async (t) => {
  const { login, request, time, A, B } = await setup(t)
  assert.equal((await login('a', passwords.a, {})).statusCode, 403)
  assert.equal((await login('a', passwords.a, { origin: 'https://another.example' })).statusCode, 403)
  const response = await login('a')
  assert.match(response.headers['set-cookie'], /; Path=\/; Secure; HttpOnly; SameSite=Strict$/)
  assert.equal((await request('POST', '/api/auth/logout', undefined, A)).statusCode, 200)
  assert.equal((await request('GET', '/api/me', undefined, A)).statusCode, 401)
  assert.equal((await request('GET', '/api/me', undefined, B)).statusCode, 200)
  time('2027-01-09T10:00:00Z')
  assert.equal((await request('GET', '/api/me', undefined, B)).statusCode, 401)
  for (let attempt = 0; attempt < 8; attempt++) {
    assert.equal((await login('a', 'incorrect')).statusCode, 401)
  }
  assert.equal((await login('a')).statusCode, 429)
  time('2027-01-09T10:01:00Z')
  assert.equal((await login('a')).statusCode, 200)
})

test('APK download is offered only when present and requires a session', async (t) => {
  const { request, apkPath } = await setup(t)
  assert.deepEqual((await request('GET', '/api/android')).json(), { available: false })
  assert.equal((await request('GET', '/api/android/download')).statusCode, 404)
  const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04])
  await writeFile(apkPath, bytes)
  assert.deepEqual((await request('GET', '/api/android')).json(), { available: true })
  assert.equal((await request('GET', '/api/android/download', undefined, {})).statusCode, 401)
  const response = await request('GET', '/api/android/download')
  assert.equal(response.headers['content-type'], 'application/vnd.android.package-archive')
  assert.deepEqual(response.rawPayload, bytes)
})

test('persistent session opens the same profile after restart and avatar editing requires a password', async (t) => {
  const { A, B, request, store, database } = await setup(t)
  const now = () => new Date('2026-12-11T10:00:00Z')
  const reopened = createApp({ store, origin, now, authentication: createAuthentication({
    users, hashes: { a: firstHash, b: secondHash }, origin, now, database,
  }) })
  try {
    assert.equal((await reopened.inject({ url: '/api/me', headers: A })).json().id, 'a')
  } finally {
    await reopened.close()
  }
  const image = await sharp({ create: { width: 16, height: 16, channels: 3, background: 'pink' } }).png().toBuffer()
  const update = (currentPassword) => request('PUT', '/api/auth/profile', {
    currentPassword, username: 'profile name', avatar: image.toString('base64'),
  })
  assert.equal((await update('wrong password')).statusCode, 403)
  const saved = await update(passwords.a)
  assert.equal(saved.statusCode, 200)
  assert.equal(saved.json().self.username, 'profile name')
  const avatar = saved.json().self.avatar
  assert.equal((await request('GET', avatar, undefined, {})).statusCode, 401)
  assert.equal((await request('GET', avatar, undefined, B)).headers['content-type'], 'image/webp')
  assert.equal((await request('GET', '/api/auth/profile', undefined, B)).json().partner.username, 'profile name')
})

test('account settings preserve identity, persist credentials, and revoke only the changed account', async (t) => {
  const { request, login, A, B, store, database } = await setup(t)
  const update = (payload) => request('PUT', '/api/auth/account', payload)
  assert.equal((await request('GET', '/api/auth/account', undefined, {})).statusCode, 401)
  assert.equal((await update({ username: 'new name', currentPassword: 'wrong password' })).statusCode, 403)
  assert.equal((await update({ username: users.b, currentPassword: passwords.a })).statusCode, 409)
  const secondSession = { cookie: (await login('a')).headers['set-cookie'].split(';')[0] }
  assert.deepEqual((await update({ username: 'new name', currentPassword: passwords.a })).json(), { username: 'new name' })
  assert.equal((await request('GET', '/api/me', undefined, secondSession)).json().id, 'a')
  assert.equal((await login('a')).statusCode, 401)
  const newPassword = 'Changed test password'
  assert.equal((await update({ newPassword, currentPassword: passwords.a })).statusCode, 200)
  assert.equal((await request('GET', '/api/me', undefined, A)).statusCode, 401)
  assert.equal((await request('GET', '/api/me', undefined, secondSession)).statusCode, 401)
  assert.equal((await request('GET', '/api/me', undefined, B)).json().id, 'b')

  const now = () => new Date()
  const authentication = createAuthentication({ users, hashes: { a: firstHash, b: secondHash }, origin, now, database })
  const reopened = createApp({ store, authentication, origin, now })
  try {
    const attempt = (password) => reopened.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin }, payload: { username: 'new name', password },
    })
    assert.equal((await attempt(passwords.a)).statusCode, 401)
    assert.deepEqual((await attempt(newPassword)).json(), { id: 'a' })
  } finally {
    await reopened.close()
  }
})

test('private memories and photos are isolated in detail, filters, calendar and anniversaries', async (t) => {
  const { request, A, B } = await setup(t)
  const source = await sharp({ create: { width: 8, height: 4, channels: 3, background: { r: 180, g: 80, b: 120 } } }).png().toBuffer()
  const upload = await request('POST', '/api/photos', source, { ...A, 'content-type': 'application/octet-stream' })
  assert.equal(upload.statusCode, 200, upload.body)
  const photo = upload.json()
  const created = await request('POST', '/api/memories', { ...privateMemory, photoIds: [photo.id], version: 0 })
  assert.equal(created.statusCode, 200, created.body)
  const item = created.json()
  const fetched = await request('GET', `/api/photos/${photo.id}/original`)
  assert.deepEqual(fetched.rawPayload, source)
  assert.equal((await request('GET', `/api/photos/${photo.id}/meta`)).json().width, 8)
  assert.equal((await request('GET', `/api/photos/${photo.id}/thumb`, undefined, B)).statusCode, 404)
  assert.equal((await request('GET', `/api/memories/${item.id}`, undefined, B)).statusCode, 404)
  assert.deepEqual((await request('GET', '/api/memories', undefined, B)).json().items, [])
  assert.deepEqual((await request('GET', '/api/calendar?month=2024-02', undefined, B)).json(), {})
  assert.deepEqual((await request('GET', '/api/anniversaries', undefined, B)).json(), [])
  assert.equal((await request('GET', '/api/memories?q=' + encodeURIComponent('看海'))).json().items[0].id, item.id)
  assert.equal((await request('GET', '/api/anniversaries')).json()[0].date, '2027-02-28')
  const shared = await request('PUT', `/api/memories/${item.id}`, { ...privateMemory, visibility: 'shared', photoIds: [photo.id], version: item.version })
  assert.equal(shared.statusCode, 200, shared.body)
  assert.equal((await request('GET', `/api/photos/${photo.id}/thumb`, undefined, B)).statusCode, 200)
  assert.equal((await request('PUT', `/api/memories/${item.id}`, { ...privateMemory, version: item.version }, B)).statusCode, 409)
})

test('memo draft stays private until published and date transitions are enforced', async (t) => {
  const { request, time, B, cookie } = await setup(t)
  const empty = await request('GET', '/api/drafts/memo')
  assert.equal(empty.statusCode, 200)
  assert.equal(empty.json(), null)
  const draft = await request('PUT', '/api/drafts/memo', { data: sharedMemo, version: 0 })
  assert.equal(draft.statusCode, 200, draft.body)
  assert.equal((await request('GET', '/api/drafts/memo', undefined, B)).json(), null)
  assert.deepEqual((await request('GET', '/api/memos', undefined, B)).json(), [])
  const created = await request('POST', '/api/memos', { ...sharedMemo, version: draft.json().version })
  assert.equal(created.statusCode, 200, created.body)
  assert.equal((await request('GET', '/api/drafts/memo')).json(), null)
  assert.equal((await request('GET', '/api/memos', undefined, B)).json().length, 1)
  time('2026-12-10T16:00:00Z')
  assert.deepEqual((await request('GET', '/api/memos')).json(), [])
  const [trashed] = (await request('GET', '/api/memos/trash')).json()
  assert.equal(trashed.deletedAt, '2026-12-10T16:00:00.000Z')
  const restoreUrl = `/api/memos/${trashed.id}/restore`
  assert.equal((await request('POST', restoreUrl, { dueDate: sharedMemo.dueDate, version: trashed.version })).statusCode, 400)
  assert.equal((await request('POST', restoreUrl, { dueDate: '2026-12-11', version: trashed.version })).statusCode, 200)
  time('2026-12-18T15:59:59Z')
  const freshA = await cookie('a')
  assert.equal((await request('GET', '/api/memos/trash', undefined, freshA)).json().length, 1)
  time('2026-12-18T16:00:00Z')
  assert.deepEqual((await request('GET', '/api/memos/trash', undefined, freshA)).json(), [])
})

test('stale draft versions cannot target a replacement draft', async (t) => {
  const { request } = await setup(t)
  const first = (await request('PUT', '/api/drafts/memo', { data: sharedMemo, version: 0 })).json()
  assert.equal((await request('DELETE', '/api/drafts/memo?version=' + first.version)).statusCode, 200)
  const replacement = { ...sharedMemo, title: '新的草稿' }
  const second = (await request('PUT', '/api/drafts/memo', { data: replacement, version: 0 })).json()
  assert.notEqual(first.version, second.version)
  assert.equal((await request('PUT', '/api/drafts/memo', { data: sharedMemo, version: first.version })).statusCode, 409)
  assert.equal((await request('GET', '/api/drafts/memo')).json().data.title, replacement.title)
})

test('restoring even an identical snapshot invalidates open editors', async (t) => {
  const { request, store, directory } = await setup(t)
  const item = (await request('POST', '/api/memos', { ...sharedMemo, version: 0 })).json()
  const path = join(directory, 'snapshot.sqlite')
  await backup(store.db, path)
  await store.withMaintenance(() => store.replaceDatabase(path))
  const route = '/api/memos/' + item.id
  assert.equal((await request('PUT', route, { ...sharedMemo, version: item.version })).statusCode, 409)
  const restored = (await request('GET', route)).json()
  assert.equal((await request('PUT', route, { ...sharedMemo, version: restored.version })).statusCode, 200)
})
