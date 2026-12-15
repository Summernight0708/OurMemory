import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import yazl from 'yazl'
import { openStore } from './store.mjs'
import { createBackupApp } from './backup.mjs'

const adminOrigin = 'http://127.0.0.1:4174'
const headers = { host: new URL(adminOrigin).host, origin: adminOrigin }

async function setup(t, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'our-memory-backup-test-'))
  const store = openStore(dataDir)
  const app = createBackupApp({ dataDir, store, adminOrigin, ...options })
  t.after(async () => {
    await app.close()
    store.close()
    await rm(dataDir, { force: true, recursive: true })
  })
  return { app, store, dataDir }
}

test('the embedded panel allows only the configured settings origin and keeps backup writes local', async (t) => {
  const settingsOrigin = 'https://ourmemory.example.test'
  const { app } = await setup(t, { settingsOrigin })
  const panel = await app.inject({ method: 'GET', url: '/settings-panel', headers })
  assert.equal(panel.statusCode, 200)
  assert.ok(panel.headers['content-security-policy'].includes('frame-ancestors ' + settingsOrigin + ';'))
  assert.equal(panel.headers['x-frame-options'], undefined)
  const standalone = await app.inject({ method: 'GET', url: '/', headers })
  assert.equal(standalone.headers['x-frame-options'], 'DENY')
  const directWrite = await app.inject({ method: 'POST', url: '/backup/download', headers: { ...headers, origin: settingsOrigin } })
  assert.equal(directWrite.statusCode, 403)
})

test('only the exact local Host and Origin can download a backup', async (t) => {
  const { app } = await setup(t)
  for (const request of [{ headers: { host: 'localhost:4174', origin: adminOrigin } }, { headers: { host: headers.host } },
    { headers: { host: headers.host, origin: 'https://example.test' } }, { headers, remoteAddress: '192.0.2.42' }]) {
    const response = await app.inject({ method: 'POST', url: '/backup/download', ...request })
    assert.equal(response.statusCode, 403)
  }
})

test('a verified backup restores full state only after one-time confirmation', async (t) => {
  const { app, store } = await setup(t)
  const photoId = '750b4191-3cc1-4463-a077-1c1e18c51fed'
  store.db.prepare('INSERT INTO photos VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)').run(
    photoId, Buffer.from('original'), Buffer.from('thumbnail'), 'image/jpeg', 20, 10, 'a', '2026-12-10T00:00:00Z',
  )
  store.db.exec(`INSERT INTO memories VALUES ('backup-memory', 'a', '{"title":"回忆","body":""}',
    '2026-12-10', 'shared', '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z', 1);
    INSERT INTO memories_unread VALUES ('backup-memory', 'b');`)
  const download = await app.inject({ method: 'POST', url: '/backup/download', headers })
  assert.equal(download.statusCode, 200, download.body)
  assert.equal(download.headers['content-type'], 'application/zip')
  assert.equal(download.rawPayload.length, Number(download.headers['content-length']))
  assert.match(download.headers['content-disposition'], /OurMemory_Backup_\d{4}-\d{2}-\d{2}\.zip/)
  store.db.prepare('DELETE FROM photos').run()
  store.db.prepare('DELETE FROM memories_unread').run()
  const inspection = await app.inject({
    method: 'POST', url: '/backup/inspect', headers: { ...headers, 'content-type': 'application/zip' },
    payload: download.rawPayload,
  })
  assert.equal(inspection.statusCode, 200, inspection.body)
  const { token, photos } = inspection.json()
  assert.equal(photos, 1)
  assert.equal(store.db.prepare('SELECT count(*) AS count FROM photos').get().count, 0)
  const confirm = (body) => app.inject({ method: 'POST', url: '/backup/restore', headers, payload: body })
  assert.equal((await confirm({ token })).statusCode, 400)
  assert.equal((await confirm({ token, confirm: true })).statusCode, 200)
  assert.equal(Buffer.from(store.db.prepare('SELECT original FROM photos WHERE id = ?').get(photoId).original).toString(), 'original')
  assert.equal(store.db.prepare('SELECT viewer FROM memories_unread WHERE record_id = ?').get('backup-memory').viewer, 'b')
  assert.equal((await confirm({ token, confirm: true })).statusCode, 409)
})

test('a corrupt ZIP cannot change the active database', async (t) => {
  const { app, store } = await setup(t)
  store.db.prepare("UPDATE settings SET message = 'keep me'").run()
  const inspection = await app.inject({
    method: 'POST', url: '/backup/inspect', headers: { ...headers, 'content-type': 'application/zip' },
    payload: Buffer.from('bad backup'),
  })
  assert.equal(inspection.statusCode, 400)
  assert.equal(store.db.prepare('SELECT message FROM settings').get().message, 'keep me')
})

test('a previous backup can be restored without creating unread dots for old records', async (t) => {
  const { app, store, dataDir } = await setup(t)
  const path = join(dataDir, 'legacy.sqlite')
  await backup(store.db, path)
  const legacy = new DatabaseSync(path)
  legacy.exec(`DROP TABLE memories_unread; DROP TABLE memos_unread; PRAGMA user_version = 1;
    INSERT INTO memories VALUES ('old-memory', 'a', '{"title":"旧回忆","body":""}',
      '2026-12-10', 'shared', '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z', 1);`)
  legacy.close()
  const files = {
    'our-memory.sqlite': await readFile(path),
    'README.txt': Buffer.from('OurMemory 完整备份'),
  }
  const zip = new yazl.ZipFile()
  for (const [name, bytes] of Object.entries(files)) zip.addBuffer(bytes, name)
  zip.addBuffer(Buffer.from(JSON.stringify({
    format: 'OurMemory', version: 1, schemaVersion: 1, date: '2026-12-10',
    memories: 1, photos: 0, memos: 0, drafts: 0,
    files: Object.entries(files).map(([name, bytes]) => ({
      name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
    })),
  })), 'manifest.json')
  zip.end()
  const chunks = []
  for await (const chunk of zip.outputStream) chunks.push(chunk)
  const check = await app.inject({
    method: 'POST', url: '/backup/inspect', headers: { ...headers, 'content-type': 'application/zip' },
    payload: Buffer.concat(chunks),
  })
  assert.equal(check.statusCode, 200, check.body)
  const restored = await app.inject({
    method: 'POST', url: '/backup/restore', headers, payload: { token: check.json().token, confirm: true },
  })
  assert.equal(restored.statusCode, 200, restored.body)
  assert.equal(store.db.prepare('SELECT id FROM memories').get().id, 'old-memory')
  assert.equal(store.db.prepare('SELECT count(*) AS count FROM memories_unread').get().count, 0)
})

test('an install failure rolls back to the database active at confirmation', async (t) => {
  const { app, store, dataDir } = await setup(t)
  const download = await app.inject({ method: 'POST', url: '/backup/download', headers })
  const checked = await app.inject({
    method: 'POST', url: '/backup/inspect', headers: { ...headers, 'content-type': 'application/zip' },
    payload: download.rawPayload,
  })
  assert.equal(checked.statusCode, 200, checked.body)
  store.db.prepare("UPDATE settings SET message = 'keep current'").run()
  const directory = (await readdir(dataDir)).find((name) => name.startsWith('.backup-restore-'))
  assert.ok(directory)
  const staged = new DatabaseSync(join(dataDir, directory, 'our-memory.sqlite'))
  staged.exec('PRAGMA user_version = 99')
  staged.close()
  const result = await app.inject({
    method: 'POST', url: '/backup/restore', headers, payload: { token: checked.json().token, confirm: true },
  })
  assert.equal(result.statusCode, 500)
  assert.equal(store.db.prepare('SELECT message FROM settings').get().message, 'keep current')
})
