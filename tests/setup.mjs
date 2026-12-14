import { mkdtemp, rm } from 'node:fs/promises'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDev } from '../server/dev.mjs'

export default async function setup(config) {
  const dataDir = await mkdtemp(join(tmpdir(), 'ourmemory-browser-'))
  const port = Number(new URL(config.projects[0].use.baseURL).port)
  try {
    const probe = createServer().listen(0, '127.0.0.1')
    await once(probe, 'listening')
    const backupPort = probe.address().port
    await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
    const { close } = await startDev({ port, dataDir, backupPort })
    return async () => {
      try { await close() }
      finally { await rm(dataDir, { recursive: true, force: true }) }
    }
  } catch (error) {
    await rm(dataDir, { recursive: true, force: true })
    throw error
  }
}
