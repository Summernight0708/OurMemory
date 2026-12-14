import { resolve } from 'node:path'
import { createApp } from './app.mjs'
import { createBackupApp } from './backup.mjs'
import { createAuthentication } from './auth.mjs'
import { openStore } from './store.mjs'

const { OURMEMORY_VPN_IP, OURMEMORY_USER_A, OURMEMORY_USER_B, OURMEMORY_PASSWORD_HASH_A, OURMEMORY_PASSWORD_HASH_B } = process.env
if (!OURMEMORY_VPN_IP || !/^\d{1,3}(\.\d{1,3}){3}$/.test(OURMEMORY_VPN_IP)) {
  throw new Error('OURMEMORY_VPN_IP must be the laptop virtual IPv4 address.')
}
const origin = new URL('https://' + OURMEMORY_VPN_IP).origin
if (origin !== 'https://' + OURMEMORY_VPN_IP) throw new Error('Use a canonical virtual IPv4 address.')
const now = () => new Date()
const dataDir = resolve(process.env.DATA_DIR || 'data')
const store = openStore(dataDir)
const authentication = createAuthentication({
  users: { a: OURMEMORY_USER_A, b: OURMEMORY_USER_B },
  hashes: { a: OURMEMORY_PASSWORD_HASH_A, b: OURMEMORY_PASSWORD_HASH_B },
  origin, now, database: resolve(dataDir, 'accounts.sqlite'),
})
const app = createApp({
  store, origin, authentication, now, dist: 'dist', logger: true, apkPath: process.env.ANDROID_APK_PATH,
})
const adminHost = process.env.ADMIN_BIND_HOST || '127.0.0.1'
const admin = createBackupApp({
  dataDir, store, adminOrigin: 'http://127.0.0.1:4174', settingsOrigin: origin,
  behindLoopbackPortMapping: adminHost !== '127.0.0.1',
})

async function stop() {
  await Promise.all([app.close(), admin.close()])
  store.close()
}
process.once('SIGTERM', () => { void stop() })
process.once('SIGINT', () => { void stop() })

const host = process.env.BIND_HOST || '127.0.0.1'
await app.listen({ host, port: 4173 })
await admin.listen({ host: adminHost, port: 4174 })

