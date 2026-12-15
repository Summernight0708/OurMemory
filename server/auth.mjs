import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import { fail } from './validation.mjs'

const derive = promisify(scrypt)
const sessionLifetime = 30 * 24 * 60 * 60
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
    db.exec(`CREATE TABLE IF NOT EXISTS sessions (key TEXT PRIMARY KEY, id TEXT NOT NULL REFERENCES accounts(id), expires INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
      CREATE INDEX IF NOT EXISTS sessions_account ON sessions(id);
      CREATE TABLE IF NOT EXISTS avatars (id TEXT PRIMARY KEY REFERENCES accounts(id), image BLOB NOT NULL, version INTEGER NOT NULL);`)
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

  const sessionByKey = db.prepare('SELECT id, expires FROM sessions WHERE key = ?')
  const deleteSession = db.prepare('DELETE FROM sessions WHERE key = ?')
  const deleteAccountSessions = db.prepare('DELETE FROM sessions WHERE id = ?')
  const avatarFor = db.prepare('SELECT version FROM avatars WHERE id = ?')
  const avatarImage = db.prepare('SELECT image FROM avatars WHERE id = ?')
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
    const session = key && sessionByKey.get(key)
    if (!session) return undefined
    if (session.expires <= now().getTime()) {
      deleteSession.run(key)
      return undefined
    }
    return session.id
  }

  function profile(id) {
    const person = (key) => {
      const avatar = avatarFor.get(key)
      return { username: findById.get(key).username, avatar: avatar ? '/api/auth/avatar/' + key + '?v=' + avatar.version : null }
    }
    return { self: person(id), partner: person(id === 'a' ? 'b' : 'a') }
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
        db.prepare('DELETE FROM sessions WHERE expires <= ?').run(time)
        const oldKey = sessionKey(request)
        if (oldKey) deleteSession.run(oldKey)
        db.prepare('DELETE FROM sessions WHERE key IN (SELECT key FROM sessions WHERE id = ? ORDER BY expires DESC, rowid DESC LIMIT -1 OFFSET 63)').run(account.id)
        const token = randomBytes(32).toString('base64url')
        db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(digest(token), account.id, time + sessionLifetime * 1000)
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
          deleteAccountSessions.run(id)
          reply.header('Set-Cookie', cookieName + '=; Max-Age=0; ' + cookieAttributes)
        }
        return { username: nextName }
      })
    })

    app.get('/api/auth/profile', async (request, reply) => {
      reply.header('Cache-Control', 'no-store')
      const id = identify(request)
      if (!id) fail(401, '请先登录。')
      return profile(id)
    })

    app.get('/api/auth/avatar/:id', async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store')
      if (!identify(request)) fail(401, '请先登录。')
      const avatar = avatarImage.get(request.params.id)
      if (!avatar) fail(404, '找不到头像。')
      return reply.type('image/webp').send(Buffer.from(avatar.image))
    })

    async function verifyCurrent(request, reply, action) {
      const id = identify(request)
      if (!id) fail(401, '请先登录。')
      const password = request.body?.currentPassword
      if (typeof password !== 'string' || !password || password.length > 256) fail(400, '请输入当前密码。')
      const account = findById.get(id)
      return limitAttempts(reply, async () => {
        if (!await checkPassword(password, account)) {
          failures.push(now().getTime())
          fail(403, '当前密码不正确。')
        }
        if (identify(request) !== id) fail(401, '请先登录。')
        return action(account)
      })
    }

    app.post('/api/auth/profile/verify', options, (request, reply) =>
      verifyCurrent(request, reply, () => ({ ok: true })))

    app.put('/api/auth/profile', { ...options, bodyLimit: 3 * 1024 ** 2 }, (request, reply) =>
      verifyCurrent(request, reply, async (current) => {
        const { username, newPassword, currentPassword, avatar } = request.body
        if (!validUsername(username)) fail(400, '请输入有效的用户名。')
        if (newPassword !== undefined && (typeof newPassword !== 'string' || newPassword.length < 12 ||
          newPassword.length > 256 || newPassword === currentPassword)) {
          fail(400, '新密码需要 12 到 256 个字符，且须与当前密码不同。')
        }
        let image
        if (avatar !== undefined) {
          if (typeof avatar !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(avatar)) fail(400, '请选择有效的头像图片。')
          const source = Buffer.from(avatar, 'base64')
          if (source.length > 2 * 1024 ** 2) fail(413, '头像不能超过 2 MiB。')
          try {
            const decoder = sharp(source, { limitInputPixels: 25_000_000 })
            const { format } = await decoder.metadata()
            if (!['jpeg', 'png', 'webp'].includes(format)) fail(415, '头像支持 JPEG、PNG 和 WebP。')
            image = await decoder.rotate().resize(256, 256, { fit: 'cover' }).webp().toBuffer()
          } catch (error) {
            if (error.statusCode) throw error
            fail(422, '头像无法读取。')
          }
        }
        const nextName = username.trim()
        const nextHash = newPassword === undefined ? current.password_hash : await hashPassword(newPassword)
        if (identify(request) !== current.id) fail(401, '请先登录。')
        db.exec('BEGIN IMMEDIATE')
        try {
          const existing = findByName.get(nextName)
          if (existing && existing.id !== current.id) fail(409, '该用户名已被使用。')
          if (!updateAccount.run(nextName, nextHash, current.id, current.username, current.password_hash).changes) {
            fail(409, '账号已更新，请刷新页面后重试。')
          }
          if (image) db.prepare(`INSERT INTO avatars VALUES (?, ?, 1)
            ON CONFLICT(id) DO UPDATE SET image = excluded.image, version = avatars.version + 1`).run(current.id, image)
          if (newPassword !== undefined) deleteAccountSessions.run(current.id)
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
        if (newPassword !== undefined) reply.header('Set-Cookie', cookieName + '=; Max-Age=0; ' + cookieAttributes)
        return profile(current.id)
      }))

    app.post('/api/auth/logout', options, async (request, reply) => {
      const key = sessionKey(request)
      if (key) deleteSession.run(key)
      reply.header('Set-Cookie', cookieName + '=; Max-Age=0; ' + cookieAttributes)
      return { ok: true }
    })
  }

  return { identify, register }
}
