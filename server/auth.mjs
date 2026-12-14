import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import { fail } from './validation.mjs'

const derive = promisify(scrypt)
const sessionLifetime = 7 * 24 * 60 * 60
const cookieName = '__Host-ourmemory'
const cookieAttributes = 'Path=/; Secure; HttpOnly; SameSite=Strict'
const hashPattern = /^([a-f0-9]{32}):([a-f0-9]{128})$/
const tokenPattern = new RegExp('(?:^|;\\s*)' + cookieName + '=([A-Za-z0-9_-]{43})(?:;|$)')
const digest = (token) => createHash('sha256').update(token).digest('hex')

export async function hashPassword(password) {
  const salt = randomBytes(16)
  const hash = await derive(password, salt, 64)
  return salt.toString('hex') + ':' + hash.toString('hex')
}

export function createAuthentication({ users, hashes, origin, now, database = ':memory:' }) {
  const db = new DatabaseSync(database)
  try {
    db.exec("CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY CHECK(id IN ('a','b')), username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL)")
    if (!db.prepare('SELECT id FROM accounts LIMIT 1').get()) {
      if (!['a', 'b'].every(id => validUsername(users[id]) && users[id] === users[id].trim() &&
          hashPattern.test(hashes[id] || '')) || users.a === users.b) {
        throw new Error('Configure two distinct OurMemory accounts and valid password hashes.')
      }
      db.prepare('INSERT INTO accounts VALUES (?, ?, ?), (?, ?, ?)').run('a', users.a, hashes.a, 'b', users.b, hashes.b)
    }
  } catch (error) {
    db.close()
    throw error
  }
  const findByName = db.prepare('SELECT * FROM accounts WHERE username = ?')
  const findById = db.prepare('SELECT * FROM accounts WHERE id = ?')
  const updateAccount = db.prepare('UPDATE accounts SET username = ?, password_hash = ? WHERE id = ? AND username = ? AND password_hash = ?')

  const sessions = new Map()
  let failures = []
  let pending = 0

  function validUsername(value) {
    return typeof value === 'string' && value.length <= 100 && Boolean(value.trim()) && !/[\p{Cc}\p{Cf}]/u.test(value)
  }

  async function checkPassword(password, account) {
    const [, salt, hash] = hashPattern.exec((account ?? findById.get('a')).password_hash)
    const actual = await derive(password, Buffer.from(salt, 'hex'), 64)
    return timingSafeEqual(actual, Buffer.from(hash, 'hex')) && Boolean(account)
  }

  async function limitAttempts(reply, action) {
    failures = failures.filter(attempt => attempt > now().getTime() - 60_000)
    if (failures.length + pending >= 8 || pending >= 2) {
      reply.header('Retry-After', '60')
      fail(429, '尝试次数过多，请稍后再试。')
    }
    pending++
    try { return await action() } finally { pending-- }
  }

  function sessionKey(request) {
    const token = tokenPattern.exec(request.headers.cookie || '')?.[1]
    return token && digest(token)
  }

  function identify(request) {
    const key = sessionKey(request)
    const session = sessions.get(key)
    if (!session) return undefined
    if (session.expires <= now().getTime()) {
      sessions.delete(key)
      return undefined
    }
    return session.id
  }

  function register(app) {
    app.addHook('onClose', async () => db.close())
    const options = {
      bodyLimit: 8192,
      onRequest: async (request, reply) => {
        reply.header('Cache-Control', 'no-store')
        if (request.headers.origin !== origin) fail(403, '请求来源与本站地址不一致。')
      },
    }
    app.post('/api/auth/login', options, async (request, reply) => {
      const { username, password } = request.body ?? {}
      if (typeof username !== 'string' || username.length > 100 ||
          typeof password !== 'string' || !password || password.length > 256) {
        fail(400, '请输入有效的账号和密码。')
      }
      const account = findByName.get(username.trim())
      return limitAttempts(reply, async () => {
        const verified = await checkPassword(password, account)
        const current = findByName.get(username.trim())
        if (!verified || current?.id !== account.id || current.password_hash !== account.password_hash) {
          failures.push(now().getTime())
          fail(401, '账号或密码不正确。')
        }
        const time = now().getTime()
        for (const [key, session] of sessions) {
          if (session.expires <= time) sessions.delete(key)
        }
        sessions.delete(sessionKey(request))
        if (sessions.size >= 128) sessions.delete(sessions.keys().next().value)
        const token = randomBytes(32).toString('base64url')
        sessions.set(digest(token), { id: account.id, expires: time + sessionLifetime * 1000 })
        reply.header('Set-Cookie', cookieName + '=' + token + '; Max-Age=' + sessionLifetime + '; ' + cookieAttributes)
        return { id: account.id }
      })
    })

    app.get('/api/auth/account', async (request, reply) => {
      reply.header('Cache-Control', 'no-store')
      const id = identify(request)
      if (!id) fail(401, '请先登录。')
      return { username: findById.get(id).username }
    })

    app.put('/api/auth/account', options, async (request, reply) => {
      const id = identify(request)
      if (!id) fail(401, '请先登录。')
      const { currentPassword, username, newPassword } = request.body ?? {}
      const changePassword = newPassword !== undefined
      if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 256 ||
          (changePassword ? username !== undefined || typeof newPassword !== 'string' ||
            newPassword.length < 12 || newPassword.length > 256 || newPassword === currentPassword : !validUsername(username))) {
        fail(400, '请检查输入。新密码需要 12 到 256 个字符，且须与当前密码不同。')
      }
      const account = findById.get(id)
      return limitAttempts(reply, async () => {
        if (!await checkPassword(currentPassword, account)) {
          failures.push(now().getTime())
          fail(403, '当前密码不正确。')
        }
        const nextName = changePassword ? account.username : username.trim()
        const nextHash = changePassword ? await hashPassword(newPassword) : account.password_hash
        if (identify(request) !== id) fail(401, '请先登录。')
        const existing = findByName.get(nextName)
        if (existing && existing.id !== id) fail(409, '该用户名已被使用。')
        if (!updateAccount.run(nextName, nextHash, id, account.username, account.password_hash).changes) {
          fail(409, '账号已更新，请刷新页面后重试。')
        }
        if (changePassword) {
          for (const [key, session] of sessions) {
            if (session.id === id) sessions.delete(key)
          }
          reply.header('Set-Cookie', cookieName + '=; Max-Age=0; ' + cookieAttributes)
        }
        return { username: nextName }
      })
    })

    app.post('/api/auth/logout', options, async (request, reply) => {
      sessions.delete(sessionKey(request))
      reply.header('Set-Cookie', cookieName + '=; Max-Age=0; ' + cookieAttributes)
      return { ok: true }
    })
  }

  return { identify, register }
}
