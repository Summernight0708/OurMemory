import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, readFileSync } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setImmediate as yieldToEventLoop } from 'node:timers/promises'
import { crc32 } from 'node:zlib'
import Fastify from 'fastify'
import yauzl from 'yauzl'
import yazl from 'yazl'
import { today, validDate } from './dates.mjs'
import { fail, memoInput, memoryInput } from './validation.mjs'
import { schemaVersion, unreadTables } from './store.mjs'

const databaseFile = 'our-memory.sqlite'
const manifestFile = 'manifest.json'
const readmeFile = 'README.txt'
const format = 'OurMemory'
const formatVersion = 1
const maxPhotoBytes = 64 * 1024 ** 2
const maxVideoBytes = 100 * 1024 ** 2
const maxManifestBytes = 8 * 1024 ** 2
const maxDatabaseBytes = 12 * 1024 ** 3
const maxArchiveBytes = 24 * 1024 ** 3
const maxFiles = 50_000
const pendingLifetime = 10 * 60_000
const photoFile = /^photos\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/(?:original|thumb|preview)$/
const readme = Buffer.from([
  'OurMemory 完整备份',
  '备份包含双方的共享与私人数据，请妥善保存。',
  '在运行 OurMemory 的笔记本上打开本机备份与恢复页面，选择此 ZIP 文件。',
  '核对备份日期和内容数量后，再确认覆盖现有数据。',
  '数据库包含应用数据与照片，photos 目录另存了原图和派生图。',
  '',
].join('\n'))

function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

async function hashFile(path) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(path)) digest.update(chunk)
  return digest.digest('hex')
}

function schemaSignature(db, excludedTables = []) {
  return JSON.stringify(db.prepare(
    "SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name",
  ).all().filter(entry => !excludedTables.includes(entry.tbl_name)))
}

function databaseSummary(db) {
  const count = (table) => db.prepare('SELECT count(*) AS count FROM ' + table).get().count
  return { memories: count('memories'), photos: count('photos'), memos: count('memos'), drafts: count('drafts') }
}

function* photos(db) {
  const invalid = db.prepare(
    'SELECT 1 FROM photos WHERE id IS NULL OR typeof(original) != \'blob\' OR typeof(thumb) != \'blob\' ' +
    'OR (preview IS NOT NULL AND typeof(preview) != \'blob\') ' +
    "OR length(original) NOT BETWEEN 1 AND CASE WHEN mime = 'video/mp4' THEN ? ELSE ? END OR length(thumb) NOT BETWEEN 1 AND ? " +
    'OR (preview IS NOT NULL AND length(preview) NOT BETWEEN 1 AND ?) LIMIT 1',
  ).get(maxVideoBytes, maxPhotoBytes, maxPhotoBytes, maxPhotoBytes)
  if (invalid) throw new Error('Invalid photo data')
  for (const row of db.prepare('SELECT id, original, thumb, preview FROM photos ORDER BY id').iterate()) {
    for (const variant of ['original', 'thumb', 'preview']) {
      if (row[variant] === null) continue
      const name = 'photos/' + row.id + '/' + variant
      if (!photoFile.test(name)) throw new Error('Invalid photo identifier')
      yield [name, row[variant]]
    }
  }
}

async function packDatabase(dbPath, directory) {
  const fileBytes = (await stat(dbPath)).size
  if (fileBytes > maxDatabaseBytes) throw new Error('Database exceeds backup limit')
  const files = [{ name: databaseFile, size: fileBytes, sha256: await hashFile(dbPath) }]
  files.push({ name: readmeFile, size: readme.length, sha256: hash(readme) })
  let total = fileBytes + readme.length
  const path = join(directory, 'backup.zip')
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    for (const [name, bytes] of photos(db)) {
      if (files.length >= maxFiles - 1 || total + bytes.length > maxArchiveBytes - maxManifestBytes) {
        throw new Error('Archive exceeds backup limit')
      }
      files.push({ name, size: bytes.length, sha256: hash(bytes) })
      total += bytes.length
      await yieldToEventLoop()
    }
    const manifest = Buffer.from(JSON.stringify({
      format, version: formatVersion, schemaVersion, date: today(), ...databaseSummary(db), files,
    }, null, 2))
    if (manifest.length > maxManifestBytes) throw new Error('Manifest exceeds backup limit')
    const archive = new yazl.ZipFile()
    archive.on('error', (error) => archive.outputStream.destroy(error))
    const writing = pipeline(archive.outputStream, archiveByteLimit(), createWriteStream(path, { mode: 0o600 }))
    archive.addFile(dbPath, databaseFile)
    archive.addBuffer(readme, readmeFile)
    const selectPhoto = Object.fromEntries(['original', 'thumb', 'preview'].map((variant) =>
      [variant, db.prepare('SELECT ' + variant + ' AS bytes FROM photos WHERE id = ?')]))
    for (const { name, size } of files.slice(2)) {
      const [, id, variant] = name.split('/')
      archive.addReadStreamLazy(name, { size, compress: false }, (callback) => {
        try {
          const { bytes } = selectPhoto[variant].get(id)
          callback(null, Readable.from([bytes]))
        } catch (error) {
          callback(error)
        }
      })
    }
    archive.addBuffer(manifest, manifestFile)
    archive.end()
    await writing
  } finally {
    db.close()
  }
  return { path, size: (await stat(path)).size }
}

function archiveByteLimit() {
  let size = 0
  return new Transform({
    transform(chunk, encoding, callback) {
      size += chunk.length
      if (size > maxArchiveBytes) callback(new Error('Archive exceeds size limit'))
      else callback(null, chunk)
    },
  })
}

function validateEntry(entry, found) {
  const name = entry.fileName
  const fullFile = name === databaseFile || name === readmeFile || name === manifestFile
  const fileType = entry.externalFileAttributes >>> 28
  if ((!fullFile && !photoFile.test(name)) || found.has(name) || ![0, 8].includes(fileType) ||
      entry.isEncrypted() || ![0, 8].includes(entry.compressionMethod)) throw new Error('Invalid ZIP entry')
  const limit = name === databaseFile ? maxDatabaseBytes : name === manifestFile ? maxManifestBytes :
    name === readmeFile ? 64 * 1024 : name.endsWith('/original') ? maxVideoBytes : maxPhotoBytes
  if (entry.uncompressedSize < 1 || entry.uncompressedSize > limit) throw new Error('Invalid ZIP entry size')
}

async function inspectArchive(zipPath, dbPath) {
  const zip = await yauzl.openPromise(zipPath, { strictFileNames: true, validateEntrySizes: true })
  const found = new Map()
  let manifest
  let total = 0
  try {
    if (zip.entryCount < 3 || zip.entryCount > maxFiles) throw new Error('Invalid ZIP entry count')
    for await (const entry of zip.eachEntry()) {
      validateEntry(entry, found)
      const name = entry.fileName
      total += entry.uncompressedSize
      if (total > maxArchiveBytes) throw new Error('Archive expands beyond ZIP size limit')
      const stream = await zip.openReadStreamPromise(entry)
      const digest = createHash('sha256')
      let checksum = 0
      const countChunk = (chunk) => {
        digest.update(chunk)
        checksum = crc32(chunk, checksum)
      }
      if (name === databaseFile) {
        await pipeline(stream, async function* (source) {
          for await (const chunk of source) {
            countChunk(chunk)
            yield chunk
          }
        }, createWriteStream(dbPath, { flags: 'wx', mode: 0o600 }))
      } else {
        const chunks = []
        for await (const chunk of stream) {
          countChunk(chunk)
          if (name === manifestFile) chunks.push(chunk)
        }
        if (name === manifestFile) manifest = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      }
      if (checksum !== entry.crc32) throw new Error('ZIP checksum mismatch')
      found.set(name, { size: entry.uncompressedSize, sha256: digest.digest('hex') })
    }
  } finally {
    zip.close()
  }

  if (!manifest || manifest.format !== format || manifest.version !== formatVersion ||
      ![1, schemaVersion].includes(manifest.schemaVersion) || !validDate(manifest.date) ||
      !Array.isArray(manifest.files) || !found.has(databaseFile) || !found.has(readmeFile)) {
    throw new Error('Invalid backup manifest')
  }
  const listed = new Set([manifestFile])
  for (const file of manifest.files) {
    const entry = found.get(file?.name)
    if (!entry || listed.has(file.name) || entry.size !== file.size || entry.sha256 !== file.sha256) {
      throw new Error('Backup file integrity check failed')
    }
    listed.add(file.name)
  }
  if (listed.size !== found.size) throw new Error('Undeclared backup entries')
  return { manifest, found }
}

function inspectDatabase(dbPath, expectedSchemas, manifest, found) {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    db.exec('PRAGMA trusted_schema = OFF')
    if (db.prepare('PRAGMA user_version').get().user_version !== manifest.schemaVersion ||
        schemaSignature(db) !== expectedSchemas[manifest.schemaVersion] ||
        db.prepare('PRAGMA integrity_check(1)').get().integrity_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Invalid SQLite database')

    for (const table of ['memories', 'memos']) {
      if (db.prepare("SELECT 1 FROM " + table + " WHERE json_valid(payload) = 0 OR " +
        "json_type(payload, '$.title') IS NOT 'text' OR json_type(payload, '$.body') IS NOT 'text' OR " +
        "visibility NOT IN ('shared', 'private') LIMIT 1").get()) {
        throw new Error('Invalid record payload')
      }
    }
    for (const { kind, payload } of db.prepare('SELECT kind, payload FROM drafts').iterate()) {
      if (kind === 'memory') memoryInput(JSON.parse(payload), true)
      else if (kind === 'memo') memoInput(JSON.parse(payload), true)
      else throw new Error('Unknown draft type')
    }
    const settings = db.prepare('SELECT id, cover_id FROM settings').all()
    if (settings.length !== 1 || settings[0].id !== 1 ||
        (settings[0].cover_id !== null && !db.prepare('SELECT 1 FROM photos WHERE id = ?').get(settings[0].cover_id))) {
      throw new Error('Invalid settings')
    }
    const summary = databaseSummary(db)
    if (Object.entries(summary).some(([key, count]) => manifest[key] !== count)) {
      throw new Error('Backup record counts do not match')
    }
    let photoEntries = 0
    for (const [name, bytes] of photos(db)) {
      const file = found.get(name)
      if (!file || file.size !== bytes.length || file.sha256 !== hash(bytes)) {
        throw new Error('Backup photo does not match the database')
      }
      photoEntries++
    }
    if (found.size !== photoEntries + 3) throw new Error('Unknown backup photo')
    return { date: manifest.date, ...summary }
  } finally {
    db.close()
  }
}

export function createBackupApp({ dataDir, store, adminOrigin, settingsOrigin, behindLoopbackPortMapping = false }) {
  const origin = new URL(adminOrigin)
  const parentOrigin = settingsOrigin ? new URL(settingsOrigin).origin : ''
  const app = Fastify({ requestTimeout: pendingLifetime })
  const expectedSchemas = {
    1: schemaSignature(store.db, unreadTables),
    [schemaVersion]: schemaSignature(store.db),
  }
  const page = readFileSync(new URL('./backup.html', import.meta.url), 'utf8')
  let active = false
  let downloadActive = false
  let pending

  function clean(directory) {
    return rm(directory, { recursive: true, force: true }).catch((error) => app.log.error(error))
  }

  async function clearPending() {
    if (!pending) return
    const { directory, expiry } = pending
    pending = undefined
    clearTimeout(expiry)
    await clean(directory)
  }

  async function exclusive(callback) {
    if (active) fail(409, '已有备份操作正在进行，请稍后再试。')
    active = true
    try {
      return await callback()
    } finally {
      active = false
    }
  }

  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer').header('X-Frame-Options', 'DENY')
    if ((!behindLoopbackPortMapping && request.raw.socket.remoteAddress !== '127.0.0.1') ||
        request.raw.headers.host !== origin.host ||
        (request.method === 'POST' && request.headers.origin !== origin.origin)) {
      fail(403, '请在服务器笔记本上打开本机备份页面。')
    }
  })
  app.addHook('onClose', clearPending)
  app.addContentTypeParser('application/zip', (request, payload, done) => done(null, payload))
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 1024 },
    (request, payload, done) => done(null, payload))

  function renderPage(reply, embedded = false) {
    const nonce = randomUUID()
    reply.header('Referrer-Policy', 'same-origin')
    if (embedded) reply.removeHeader('X-Frame-Options')
    reply.header('Content-Security-Policy',
      "default-src 'none'; script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce +
      "'; connect-src 'self'; form-action 'self'; frame-ancestors " + (embedded ? parentOrigin : "'none'") + "; base-uri 'none'")
    return reply.type('text/html; charset=utf-8').send(page.replaceAll('__NONCE__', nonce)
      .replace('__EMBED_CLASS__', embedded ? 'embedded' : '')
      .replace('__SETTINGS_ORIGIN__', JSON.stringify(embedded ? parentOrigin : '')))
  }
  app.get('/', (_request, reply) => renderPage(reply))
  if (parentOrigin) app.get('/settings-panel', (_request, reply) => renderPage(reply, true))

  app.post('/backup/download', (request, reply) => exclusive(async () => {
    if (downloadActive) fail(409, '已有备份正在下载。')
    const directory = await mkdtemp(join(dataDir, '.backup-export-'))
    try {
      const database = join(directory, databaseFile)
      await store.withMaintenance(() => backup(store.db, database))
      const zip = await packDatabase(database, directory)
      const stream = createReadStream(zip.path)
      downloadActive = true
      stream.once('close', () => {
        downloadActive = false
        void clean(directory)
      })
      reply.raw.once('close', () => stream.destroy())
      reply.type('application/zip').header('Content-Length', zip.size)
        .header('Content-Disposition', 'attachment; filename="OurMemory_Backup_' + today() + '.zip"')
      return stream
    } catch (error) {
      await clean(directory)
      request.log.error(error)
      fail(500, '生成备份失败，请检查本机磁盘空间后重试。')
    }
  }))

  app.post('/backup/inspect', (request) => exclusive(async () => {
    if (!request.body?.pipe) fail(400, '请选择 ZIP 备份文件。')
    if (Number(request.headers['content-length']) > maxArchiveBytes) fail(413, '备份文件超过大小限制。')
    const directory = await mkdtemp(join(dataDir, '.backup-restore-'))
    try {
      const zip = join(directory, 'upload.zip')
      const database = join(directory, databaseFile)
      await pipeline(request.body, archiveByteLimit(), createWriteStream(zip, { mode: 0o600 }))
      const { manifest, found } = await inspectArchive(zip, database)
      const summary = inspectDatabase(database, expectedSchemas, manifest, found)
      await rm(zip)
      await clearPending()
      const token = randomUUID()
      const expiry = setTimeout(() => void clearPending(), pendingLifetime)
      expiry.unref()
      pending = { token, directory, database, expiry }
      return { ...summary, token }
    } catch (error) {
      request.log.info(error)
      await clean(directory)
      fail(400, '备份无法通过检查，请选择 OurMemory 生成的完整 ZIP 备份。')
    }
  }))

  app.post('/backup/restore', (request) => exclusive(async () => {
    if (request.body?.confirm !== true) fail(400, '请确认用备份覆盖当前数据。')
    if (!pending || request.body?.token !== pending.token) fail(409, '本次检查已失效，请重新选择并检查备份。')
    const { directory, database, expiry } = pending
    pending = undefined
    clearTimeout(expiry)
    try {
      await store.withMaintenance(() => store.replaceDatabase(database))
      return { restored: true }
    } catch (error) {
      request.log.error(error)
      fail(500, '恢复失败，请检查本机存储后重试。')
    } finally {
      await clean(directory)
    }
  }))

  return app
}
