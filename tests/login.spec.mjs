import { expect, test } from '@playwright/test'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAuthentication, hashPassword } from '../server/auth.mjs'
import { today } from '../server/dates.mjs'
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
    const partner = await fetch(origin + '/api/auth/login', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'second', password: 'Other test password' }),
    })
    expect(partner.ok).toBeTruthy()
    const partnerHeaders = {
      Origin: origin, 'Content-Type': 'application/json', Cookie: partner.headers.get('set-cookie').split(';')[0],
    }
    for (const [kind, fields] of [
      ['memories', { date: today(), tagIds: [], photoIds: [] }],
      ['memos', { dueDate: null, starred: false }],
    ]) {
      const title = kind === 'memories' ? '对方的回忆' : '对方的备忘录'
      const created = await fetch(origin + '/api/' + kind, {
        method: 'POST', headers: partnerHeaders,
        body: JSON.stringify({ ...fields, title, body: '', version: 0, visibility: 'shared' }),
      })
      expect(created.ok).toBeTruthy()
      await page.goto(origin + '/' + kind)
      const entry = page.getByRole('link', { name: new RegExp(title) })
      await expect(entry.getByRole('img', { name: '对方有更新' })).toBeVisible()
      await entry.click()
      if (kind === 'memories') {
        await expect(page.getByRole('heading', { name: title })).toBeVisible()
        await page.getByRole('link', { name: '返回', exact: true }).click()
      } else {
        await expect(page.getByLabel('标题', { exact: true })).toHaveValue(title)
        await page.locator('main').getByRole('link', { name: '备忘录', exact: true }).click()
      }
      await expect(entry).toBeVisible()
      await expect(entry.getByRole('img', { name: '对方有更新' })).toHaveCount(0)
    }
    await page.goto(origin + '/settings')
    const card = page.getByRole('region', { name: '个人名片' })
    await expect(card.getByLabel('恋爱开始日期')).toHaveCount(0)
    await expect(card.getByText('尚未设置恋爱开始日期')).toBeVisible()
    await card.getByRole('button', { name: '编辑个人名片' }).click()
    await card.getByLabel('恋爱开始日期').fill(today())
    await page.getByRole('button', { name: '保存日期' }).click()
    await expect(page.getByText('已保存日期。')).toBeVisible()
    await card.getByRole('button', { name: '取消' }).click()
    await expect(card.getByLabel('恋爱开始日期')).toHaveCount(0)
    await expect(card.getByText('我们已经相恋 1 天')).toBeVisible()
    await page.getByRole('button', { name: '打开个人名片' }).click()
    await expect(page.getByRole('dialog').getByText('second', { exact: true })).toBeVisible()
    await expect(page.getByRole('dialog').getByText('我们已经相恋 1 天')).toBeVisible()
    await expect(page.locator('.profile-popover')).toHaveCSS('background-image', /linear-gradient/)
    await expect(page.locator('.account-settings')).toHaveCSS('background-image', /linear-gradient/)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '编辑个人名片' }).click()
    await expect(card.getByText('+选择新头像')).toBeVisible()
    await expect(card.getByLabel('选择新头像')).toHaveCSS('opacity', '0')
    await page.getByLabel('用户名', { exact: true }).fill('renamed')
    await page.getByRole('button', { name: '保存名片', exact: true }).click()
    await expect(page.getByText('请输入当前密码。', { exact: true })).toBeVisible()
    await page.getByLabel('当前密码').fill('incorrect')
    await page.getByRole('button', { name: '保存名片', exact: true }).click()
    await expect(page.getByText('当前密码不正确。', { exact: true })).toBeVisible()
    await page.getByLabel('当前密码').fill(password)
    await page.getByRole('button', { name: '保存名片', exact: true }).click()
    await expect(page.getByText('名片已更新。')).toBeVisible()
    await page.reload()
    await expect(page.getByText('renamed', { exact: true })).toBeVisible()
    await expect(card.getByText('我们已经相恋 1 天')).toBeVisible()
    await page.getByRole('button', { name: '编辑个人名片' }).click()
    await page.getByLabel('当前密码').fill(password)
    await page.getByLabel('新密码（选填）', { exact: true }).fill('New browser test password')
    await page.getByLabel('确认新密码').fill('New browser test password')
    await page.getByRole('button', { name: '保存名片', exact: true }).click()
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
