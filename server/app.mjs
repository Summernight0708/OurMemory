import Fastify from 'fastify'
import staticFiles from '@fastify/static'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { today } from './dates.mjs'
import { registerMedia, uploadLimit } from './media.mjs'
import { registerRecords } from './records.mjs'
import { fail } from './validation.mjs'
import { videoLimit, videoType } from './video.mjs'

export function createApp({ store, authentication, origin, now = () => new Date(), dist, logger = false, apkPath }) {
  const app = Fastify({ logger, bodyLimit: 512 * 1024 })
  app.decorateRequest('ourMemoryUser', null)

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: uploadLimit }, (_req, buffer, done) => done(null, buffer))
  app.addContentTypeParser(videoType, { parseAs: 'buffer', bodyLimit: videoLimit }, (_req, buffer, done) => done(null, buffer))
  app.addHook('onRequest', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Referrer-Policy', 'no-referrer')
    reply.header('Content-Security-Policy', "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-src http://127.0.0.1:4174; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
  })
  app.setErrorHandler((error, request, reply) => {
    const code = Number(error.statusCode)
    if (code === 413) return reply.code(413).send({ message: '内容超过上传大小限制。' })
    if (code >= 400 && code < 500 || code === 503) return reply.code(code).send({ message: error.message })
    request.log.error(error)
    return reply.code(500).send({ message: '操作失败，请稍后再试。' })
  })

  let sweep = () => {}
  let lastSweep = -Infinity
  let lastSweepDay = ''
  let lastSweepGeneration = 0
  function route(method, url, handler, options = {}) {
    app.route({
      method, url, ...options,
      onRequest: async (request, reply) => {
        reply.header('Cache-Control', 'private, no-store')
        request.ourMemoryUser = authentication.identify(request)
        if (!request.ourMemoryUser) fail(401, '请先登录。')
        if (!['GET', 'HEAD'].includes(request.method) && request.headers.origin !== origin) {
          fail(403, '请求来源与本站地址不一致。')
        }
      },
      handler(request, reply) {
        return store.withMaintenance(() => {
          if (options.preHandler && authentication.identify(request) !== request.ourMemoryUser) fail(401, '请先登录。')
          const currentTime = now()
          const currentDay = today(currentTime)
          const generation = store.revision(1)
          if (generation !== lastSweepGeneration || currentDay !== lastSweepDay ||
              currentTime.getTime() - lastSweep >= 30_000 || lastSweep > currentTime.getTime()) {
            sweep()
            lastSweep = currentTime.getTime()
            lastSweepDay = currentDay
            lastSweepGeneration = generation
          }
          const result = handler(request, request.ourMemoryUser, reply)
          // Send payload inside the queue. Do not wait on a thenable Fastify reply.
          if (result === reply) return undefined
          if (result instanceof Promise) return result.then((payload) => { if (!reply.sent) reply.send(payload) })
          if (!reply.sent) reply.send(result)
          return undefined
        })
      },
    })
  }

  sweep = registerRecords(route, store, now)
  registerMedia(route, store, now)
  route('GET', '/api/me', (_request, user) => ({ id: user, canLogout: Boolean(authentication.register) }))
  const apkAvailable = () => Boolean(apkPath && existsSync(apkPath))
  route('GET', '/api/android', () => ({ available: apkAvailable() }))
  route('GET', '/api/android/download', async (_request, _user, reply) => {
    if (!apkAvailable()) fail(404, '安卓安装包暂未发布。')
    const apk = await readFile(apkPath)
    reply.type('application/vnd.android.package-archive')
      .header('Content-Disposition', 'attachment; filename="OurMemory.apk"')
    return apk
  })
  authentication.register?.(app)
  app.get('/health', () => ({ ok: true }))
  const interval = setInterval(() => {
    void store.withMaintenance(sweep).catch((error) => app.log.error(error))
  }, 30_000)
  interval.unref()
  app.addHook('onClose', (_instance, done) => { clearInterval(interval); done() })

  if (dist && existsSync(resolve(dist, 'index.html'))) {
    app.register(staticFiles, { root: resolve(dist), wildcard: false, index: false })
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api/') && request.headers.accept?.includes('text/html')) {
        return reply.header('Cache-Control', 'no-cache').sendFile('index.html')
      }
      return reply.code(404).send({ message: '页面不存在。' })
    })
  }
  return app
}
