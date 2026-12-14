import { defineConfig, devices } from '@playwright/test'
import { once } from 'node:events'
import { createServer } from 'node:net'

if (!process.env.OURMEMORY_TEST_PORT) {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  process.env.OURMEMORY_TEST_PORT = String(probe.address().port)
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
}
const baseURL = 'http://127.0.0.1:' + process.env.OURMEMORY_TEST_PORT

export default defineConfig({
  testDir: 'tests',
  workers: 1,
  globalSetup: './tests/setup.mjs',
  use: { baseURL, channel: process.env.BROWSER_CHANNEL || 'msedge', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Edge'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
})
