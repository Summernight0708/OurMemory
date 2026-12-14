import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
import { createApp } from './app.mjs'
import { createBackupApp } from './backup.mjs'
import { openStore } from './store.mjs'

export async function startDev({ port = 5173, dataDir = 'data/dev', backupPort, authentication, apkPath } = {}) {
  const directory = resolve(dataDir)
  const store = openStore(directory)
  const settingsOrigin = 'http://127.0.0.1:' + port
  const app = createApp({
    store,
    origin: settingsOrigin,
    authentication: authentication ?? { identify: () => 'a' },
    apkPath,
  })
  let vite
  let admin
  const adminOrigin = backupPort ? 'http://127.0.0.1:' + backupPort : ''
  async function close() {
    try { await vite?.close() }
    finally {
      await Promise.all([app.close(), admin?.close()])
      store.close()
    }
  }
  try {
    const target = await app.listen({ host: '127.0.0.1', port: 0 })
    if (adminOrigin) {
      admin = createBackupApp({ dataDir: directory, store, adminOrigin, settingsOrigin })
      await admin.listen({ host: '127.0.0.1', port: backupPort })
    }
    vite = await createServer({
      define: { 'import.meta.env.VITE_DEV_BACKUP_URL': JSON.stringify(adminOrigin) },
      server: {
        host: '127.0.0.1',
        port,
        strictPort: true,
        proxy: {
          '/api': { target },
        },
      },
    })
    await vite.listen()
    return { vite, close, adminOrigin }
  } catch (error) {
    await close()
    throw error
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const { vite, close, adminOrigin } = await startDev({
    port: Number(process.env.DEV_PORT || 5173),
    dataDir: process.env.DEV_DATA_DIR,
    backupPort: Number(process.env.DEV_BACKUP_PORT || 4174),
  })
  vite.printUrls()
  if (adminOrigin) console.log('  本机备份 ' + adminOrigin)
  process.once('SIGTERM', () => { void close() })
  process.once('SIGINT', () => { void close() })
}
