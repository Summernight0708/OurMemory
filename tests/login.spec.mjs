import { expect, test } from '@playwright/test'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAuthentication, hashPassword } from '../server/auth.mjs'
import { startDev } from '../server/dev.mjs'

test('login returns to the requested page and logout protects it again', async ({ page }) => {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address()
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  const origin = 'http://127.0.0.1:' + port
  const dataDir = await mkdtemp(join(tmpdir(), 'ourmemory-browser-login-'))
  let server
  try {
    const password = 'Browser test password'
    const authentication = createAuthentication({
      users: { a: 'first', b: 'second' },
      hashes: { a: await hashPassword(password), b: await hashPassword('Other test password') },
      origin, now: () => new Date(),
    })
    const apkPath = join(dataDir, 'test.apk')
    const contents = Buffer.from([0x50, 0x4b, 0x03, 0x04])
    await writeFile(apkPath, contents)
    server = await startDev({ port, dataDir, authentication, apkPath })
    await page.goto(origin + '/settings')
    await page.getByLabel('账号').fill('first')
    await page.getByLabel('密码').fill('wrong')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await expect(page.getByRole('alert')).toHaveText('账号或密码不正确。')
    await page.getByLabel('密码').fill(password)
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await expect(page.getByRole('heading', { name: '设置', exact: true })).toBeVisible()
    await expect(page).toHaveURL(origin + '/settings')
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: '下载安卓 App' }).click(),
    ])
    expect(download.suggestedFilename()).toBe('OurMemory.apk')
    expect(await readFile(await download.path())).toEqual(contents)
    await page.getByRole('button', { name: '修改用户名' }).click()
    await page.getByLabel('新用户名').fill('renamed')
    await page.getByLabel('当前密码').fill(password)
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await expect(page.getByText('用户名已更新。')).toBeVisible()
    await page.reload()
    await expect(page.getByText('renamed', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '修改密码' }).click()
    await page.getByLabel('当前密码').fill(password)
    await page.getByLabel('新密码', { exact: true }).fill('New browser test password')
    await page.getByLabel('确认新密码').fill('New browser test password')
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await expect(page.getByLabel('账号', { exact: true })).toBeVisible()
    await page.getByLabel('账号', { exact: true }).fill('renamed')
    await page.getByLabel('密码', { exact: true }).fill('New browser test password')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page.getByLabel('账号')).toBeVisible()
    await expect(page.getByRole('heading', { name: '设置', exact: true })).toHaveCount(0)
    expect((await page.request.get(origin + '/api/settings')).status()).toBe(401)
  } finally {
    await server?.close()
    await rm(dataDir, { recursive: true, force: true })
  }
})
