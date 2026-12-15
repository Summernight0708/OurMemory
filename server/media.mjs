import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { checkVersion, date, fail, text } from './validation.mjs'
import { processVideo, videoLimit, videoRange } from './video.mjs'

export const uploadLimit = 25 * 1024 ** 2
const pixelLimit = 64_000_000
const heicBrands = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis'])

function isHeic(buffer) {
  if (buffer.length < 16 || buffer.toString('ascii', 4, 8) !== 'ftyp') return false
  const length = Math.min(buffer.readUInt32BE(0), buffer.length, 256)
  for (let pos = 8; pos + 4 <= length; pos += 4) {
    if (pos !== 12 && heicBrands.has(buffer.toString('ascii', pos, pos + 4))) return true
  }
  return false
}

async function convertHeic(buffer, use) {
  const directory = await mkdtemp(join(tmpdir(), 'ourmemory-image-'))
  try {
    const path = join(directory, 'image.heic')
    await writeFile(path, buffer)
    await promisify(execFile)(process.env.HEIF_CONVERT || 'heif-convert', [path, join(directory, 'decoded.png')], {
      timeout: 25_000, windowsHide: true, maxBuffer: 100_000,
    })
    const files = (await readdir(directory)).filter((file) => /^decoded(?:-\d+)?\.png$/.test(file)).sort()
    if (!files.length) throw new Error('No decoded image')
    return await use(sharp(join(directory, files[0]), { limitInputPixels: pixelLimit }))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function processPhoto(buffer) {
  const heic = isHeic(buffer)
  const build = async (pipeline) => {
    const metadata = await pipeline.metadata()
    const types = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
    const mime = heic ? 'image/heic' : types[metadata.format]
    if (!mime) fail(415, '请选择 JPEG、PNG、WebP 或 HEIC 照片。')
    const dimensions = metadata.autoOrient ?? metadata
    const thumb = await pipeline.clone().rotate().resize({ width: 720, height: 720, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer()
    const preview = heic || (metadata.orientation && metadata.orientation !== 1)
      ? await pipeline.clone().rotate().webp({ quality: 91 }).toBuffer()
      : null
    return { mime, thumb, preview, width: dimensions.width, height: dimensions.height }
  }
  try {
    return heic ? await convertHeic(buffer, build) : await build(sharp(buffer, { limitInputPixels: pixelLimit, failOn: 'error' }))
  } catch (error) {
    if (error.statusCode) throw error
    if (heic && error.code === 'ENOENT') fail(503, '当前环境缺少 HEIC 解码器，请使用项目容器。')
    fail(422, '照片无法解码，或像素尺寸超出支持范围。')
  }
}

export function registerMedia(route, store, now) {
  const one = (sql, ...args) => store.db.prepare(sql).get(...args)
  const run = (sql, ...args) => store.db.prepare(sql).run(...args)

  route('POST', '/api/photos', async ({ body }, user) => {
    if (!Buffer.isBuffer(body) || body.length === 0) fail(400, '没有收到照片。')
    const photo = await processPhoto(body)
    const id = randomUUID()
    run('INSERT INTO photos VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, body, photo.thumb, photo.preview, photo.mime, photo.width, photo.height, user, now().toISOString())
    return { id, width: photo.width, height: photo.height }
  }, { bodyLimit: uploadLimit })
  route('POST', '/api/videos', ({ body: video }, user) => {
    const id = randomUUID()
    run('INSERT INTO photos VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, video.bytes, video.thumb, null, 'video/mp4', video.width, video.height, user, now().toISOString())
    return { id, width: video.width, height: video.height, kind: 'video' }
  }, {
    bodyLimit: videoLimit,
    preHandler: async (request) => { request.body = await processVideo(request.body) },
  })
  route('GET', '/api/photos/:id/:variant', ({ params, headers, method }, user, reply) => {
    const access = `FROM photos LEFT JOIN memory_photos ON photos.id = photo_id LEFT JOIN memories ON memories.id = memory_id
      WHERE photos.id = ? AND (EXISTS (SELECT 1 FROM settings WHERE cover_id = photos.id)
        OR (memory_id IS NULL AND photos.owner = ?) OR memories.visibility = 'shared' OR memories.owner = ?)`
    if (params.variant === 'meta') {
      const photo = one(`SELECT photos.id, width, height, mime ${access}`, params.id, user, user)
      if (!photo) fail(404, '找不到照片。')
      const { mime, ...metadata } = photo
      return mime === 'video/mp4' ? { ...metadata, kind: 'video' } : metadata
    }
    if (params.variant === 'stream') {
      const video = one(`SELECT length(original) AS size ${access} AND mime = 'video/mp4'`, params.id, user, user)
      if (!video) fail(404, '找不到视频。')
      const range = videoRange(headers.range, video.size)
      reply.header('Accept-Ranges', 'bytes').type('video/mp4')
      if (range === false) return reply.code(416).header('Content-Range', 'bytes */' + video.size).send()
      const start = range?.start ?? 0
      const length = range ? range.end - start + 1 : video.size
      if (range) reply.code(206).header('Content-Range', `bytes ${start}-${range.end}/${video.size}`)
      reply.header('Content-Length', length)
      if (method === 'HEAD') return reply.send()
      const data = one('SELECT substr(original, ?, ?) AS bytes FROM photos WHERE id = ?', start + 1, length, params.id)
      return reply.send(Buffer.from(data.bytes))
    }
    const variants = { original: ['original', 'mime'], thumb: ['thumb', "'image/webp'"], view: ["CASE WHEN mime = 'video/mp4' THEN thumb ELSE COALESCE(preview, original) END", "CASE WHEN preview IS NULL AND mime != 'video/mp4' THEN mime ELSE 'image/webp' END"] }
    if (!Object.hasOwn(variants, params.variant)) fail(404, '找不到照片。')
    const [content, type] = variants[params.variant]
    const result = one(`SELECT ${content} AS bytes, ${type} AS content_type ${access}`, params.id, user, user)
    if (!result) fail(404, '找不到照片。')
    return reply.type(result.content_type).send(Buffer.from(result.bytes))
  })

  function readSettings() {
    const row = one('SELECT start_date, message, cover_id, version FROM settings WHERE id = 1')
    return { startDate: row.start_date, message: row.message, coverId: row.cover_id, version: store.revision(row.version) }
  }
  route('GET', '/api/settings', readSettings)
  route('PUT', '/api/settings', ({ body }, user) => {
    const current = readSettings()
    checkVersion(current.version, body?.version)
    const startDate = date(body.startDate, true)
    const message = text(body.message, 280).trim()
    const coverId = body.coverId === null ? null : text(body.coverId, 64, true)
    if (coverId && coverId !== current.coverId && !one(`SELECT id FROM photos WHERE id = ? AND owner = ? AND mime LIKE 'image/%'
      AND NOT EXISTS (SELECT 1 FROM memory_photos WHERE photo_id = ?) AND NOT EXISTS
      (SELECT 1 FROM drafts, json_each(payload, '$.photoIds') WHERE kind = 'memory' AND value = photos.id)`, coverId, user, coverId)) {
      fail(400, '请选择专门上传的封面照片。')
    }
    return store.transaction(() => {
      run('UPDATE settings SET start_date = ?, message = ?, cover_id = ?, version = version + 1 WHERE id = 1', startDate, message, coverId)
      if (current.coverId && current.coverId !== coverId) run('DELETE FROM photos WHERE id = ?', current.coverId)
      return readSettings()
    })
  })
}

