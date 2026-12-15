import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { nextAnniversary, today } from '../server/dates.mjs'
import sharp from 'sharp'

test('cover, calendar, empty filtered day, and shared settings', async ({ page, isMobile }) => {
  if (isMobile) {
    await page.emulateMedia({ colorScheme: 'dark' })
    const client = await page.context().newCDPSession(page)
    await client.send('Emulation.setAutoDarkModeOverride', { enabled: true })
  }
  await page.goto('/')
  if (isMobile) {
    await expect(page.locator('html')).toHaveCSS('color-scheme', /^(?:only light|light only)$/)
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    const wallpaper = await page.locator('#app').evaluate(element => {
      const style = getComputedStyle(element, '::before')
      return { inset: style.inset, size: style.backgroundSize }
    })
    expect(wallpaper).toEqual({ inset: '0px', size: 'cover' })
  }
  await page.getByRole('link', { name: '进入我们的世界' }).click()
  await expect(page.getByRole('heading', { name: '日历' })).toBeVisible()
  await page.getByRole('link', { name: today(), exact: true }).click()
  await expect(page.getByText('这一天还没有留下回忆 ♡')).toBeVisible()
  await expect(page).toHaveURL(new RegExp('date=' + today()))
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  const settings = await (await page.request.get('/api/settings')).json()
  expect((await page.request.put('/api/settings', {
    data: { ...settings, startDate: today() },
    headers: { Origin: new URL(page.url()).origin },
  })).ok()).toBeTruthy()
  await page.getByRole('navigation').getByRole('link', { name: '设置' }).click()
  await page.getByLabel('首页文案').fill('常常想念')
  await page.getByRole('button', { name: '保存设置' }).click()
  await expect(page.getByText('已保存设置。')).toBeVisible()
  await page.getByRole('link', { name: 'OurMemory' }).click()
  await expect(page.getByRole('heading', { name: 'OurMemory' })).toBeVisible()
  await expect(page.getByText('我们已经在一起 1 天')).toBeVisible()
  await expect(page.getByText('我们已经在一起 1 天')).toHaveCSS('font-family', /LXGW WenKai/)
  await expect(page.getByText('常常想念')).toBeVisible()
  await expect(page.getByText('常常想念')).toHaveCSS('font-family', /Allura.*LXGW WenKai/)
  await expect(page.getByRole('link', { name: '进入我们的世界' })).not.toHaveCSS('font-family', /Allura|LXGW WenKai/)
})

test('the mobile wallpaper stays in place when the keyboard reduces the viewport', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Mobile viewport behavior')
  await page.goto('/memories/new')
  const title = page.getByRole('textbox', { name: '标题' })
  await expect(title).toBeVisible()
  const wallpaper = () => page.locator('#app').evaluate(element => {
    const { height, top, backgroundPosition, backgroundSize } = getComputedStyle(element, '::before')
    return { height, top, backgroundPosition, backgroundSize }
  })
  const initial = await wallpaper()
  const size = page.viewportSize()
  await title.focus()
  await page.setViewportSize({ width: size.width, height: size.height - 280 })
  await expect.poll(wallpaper).toEqual(initial)
  await page.setViewportSize(size)
  await expect.poll(wallpaper).toEqual(initial)
  await title.blur()
  await page.setViewportSize({ width: size.height, height: size.width })
  await expect.poll(async () => (await wallpaper()).height).toBe(size.width + 'px')
})

test('local settings can export a ZIP and restore it after automatic inspection', async ({ page }) => {
  await page.goto('/settings')
  const settingsUrl = new URL('/api/settings', page.url()).href
  const readSettings = async () => (await page.request.get(settingsUrl)).json()
  const saved = await readSettings()
  const settingsPage = page.url()
  const panel = page.frameLocator('iframe[title="本机导入与导出"]')
  const exportButton = panel.getByRole('button', { name: '导出备份' })
  const importButton = panel.getByRole('button', { name: '导入备份' })
  await expect(exportButton).toBeVisible()
  await expect(importButton).toBeVisible()
  const heading = await page.getByRole('heading', { name: '设置', exact: true }).boundingBox()
  const exportBox = await exportButton.boundingBox()
  const importBox = await importButton.boundingBox()
  expect(exportBox.y).toBeCloseTo(importBox.y)
  expect(exportBox.y + exportBox.height / 2).toBeCloseTo(heading.y + heading.height / 2)
  expect(exportBox.x).toBeGreaterThan(heading.x + heading.width)
  const style = node => {
    const { backgroundColor, borderColor, color } = getComputedStyle(node)
    return { backgroundColor, borderColor, color }
  }
  expect(await exportButton.evaluate(style)).toEqual(await importButton.evaluate(style))
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    exportButton.click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^OurMemory_Backup_.*\.zip$/)
  const payload = await readFile(await download.path())

  const updated = await page.request.put(settingsUrl, {
    headers: { origin: new URL(settingsUrl).origin },
    data: { ...saved, message: '将在测试备份恢复时被覆盖' },
  })
  expect(updated.ok()).toBe(true)
  const chooseBackup = async (name, buffer) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), importButton.click()])
    await chooser.setFiles({ name, mimeType: 'application/zip', buffer })
  }
  await chooseBackup('损坏的备份.zip', Buffer.from('Not an archive'))
  const notice = page.getByRole('dialog', { name: '无法导入备份' })
  await expect(notice).toContainText('备份无法通过检查')
  await notice.getByRole('button', { name: '知道了' }).click()
  expect((await readSettings()).message).toBe('将在测试备份恢复时被覆盖')

  await chooseBackup(download.suggestedFilename(), payload)
  const confirmation = page.getByRole('dialog', { name: '确认恢复备份' })
  await expect(confirmation).toBeVisible()
  await expect(confirmation).toContainText('恢复会覆盖当前所有数据')
  expect((await readSettings()).message).toBe('将在测试备份恢复时被覆盖')
  await confirmation.getByRole('button', { name: '确认覆盖' }).click()
  await expect(panel.getByRole('status')).toContainText('恢复完成')
  await expect(page).toHaveURL(settingsPage)
  await expect(page.getByLabel('首页文案')).toHaveValue(saved.message)
  expect((await readSettings()).message).toBe(saved.message)
})

test('new memo autosaves its draft then publishes explicitly', async ({ page }, info) => {
  const title = `晚饭 ${info.project.name}`
  await page.goto('/memos/new')
  await page.getByLabel('标题', { exact: true }).fill(title)
  const editorTools = page.locator('.memo-editor-heading')
  const calendar = editorTools.getByRole('button', { name: /^截止日期/ })
  await calendar.click()
  const dueDate = page.getByLabel('截止日期（选填）')
  await expect(dueDate).toBeVisible()
  const inputBounds = await dueDate.boundingBox()
  const calendarBounds = await calendar.boundingBox()
  expect(inputBounds.x + inputBounds.width).toBeLessThan(calendarBounds.x)
  await dueDate.fill('2099-12-20')
  await page.getByLabel('标题', { exact: true }).focus()
  await expect(dueDate).toHaveCount(0)
  await expect(calendar).toHaveCSS('color', 'rgb(161, 50, 84)')
  await expect(calendar).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  const visibility = editorTools.getByRole('button', { name: '仅自己可见' })
  await visibility.click()
  await expect(visibility).toHaveCSS('color', 'rgb(141, 63, 87)')
  await expect(visibility).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await editorTools.getByRole('button', { name: '收藏' }).click()
  await expect.poll(async () => {
    const draft = await (await page.request.get('/api/drafts/memo')).json()
    return draft?.data
  }).toMatchObject({ title, dueDate: '2099-12-20', visibility: 'private', starred: true })
  await page.getByRole('navigation').getByRole('link', { name: '备忘录' }).click()
  await expect(page.getByText(title, { exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: '新增备忘录' }).click()
  await expect(page.getByLabel('标题', { exact: true })).toHaveValue(title)
  await expect(editorTools.getByRole('button', { name: '截止日期 2099-12-20' })).toBeVisible()
  await expect(editorTools.getByRole('button', { name: '仅自己可见' })).toHaveAttribute('aria-pressed', 'true')
  await expect(editorTools.getByRole('button', { name: '收藏' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '创建', exact: true }).click()
  await page.getByRole('navigation').getByRole('link', { name: '备忘录' }).click()
  await expect(page.getByText(title, { exact: true })).toBeVisible()
})

test('switching between six- and five-week months keeps the calendar height stable', async ({ page }) => {
  await page.goto('/calendar?month=2026-08')
  const calendar = page.getByRole('region', { name: '月历' })
  await expect(calendar.getByRole('link', { name: '2026-08-31' })).toBeVisible()
  const before = await calendar.boundingBox()
  await calendar.getByRole('button', { name: '下个月' }).click()
  await expect(calendar.getByRole('heading', { name: '2026年9月' })).toBeVisible()
  await expect(calendar.getByRole('link', { name: '2026-09-30' })).toBeVisible()
  expect((await calendar.boundingBox()).height).toBe(before.height)
  await calendar.getByRole('button', { name: '上个月' }).click()
  await expect(calendar.getByRole('link', { name: '2026-08-31' })).toBeVisible()
  expect((await calendar.boundingBox()).height).toBe(before.height)
})

test('an anniversary without photos is a centered text ticket', async ({ page }) => {
  await page.route('**/api/anniversaries', route => route.fulfill({
    json: [{ memory: { id: 'text-only', title: '相遇', photos: [] }, date: '2027-12-10', number: 1, days: 365 }],
  }))
  await page.goto('/anniversaries')
  const card = page.getByRole('link', { name: /这是第 1 个 相遇/ })
  await expect(card).toBeVisible()
  await expect(card.locator('img')).toHaveCount(0)
  await expect(card.locator('.anniversary-caption--text')).toBeVisible()
  await expect(card.locator('.anniversary-inner')).toHaveCSS('background-image', /cream-paper/)
})

test('a memory can be created with a photo and opened full screen', async ({ page }, info) => {
  const name = '一起散步 ' + info.project.name
  await page.goto('/memories/new?date=2024-02-29&anniversary=1')
  await page.getByLabel('标题', { exact: true }).fill(name)
  await expect(page.getByLabel('发生日期')).toHaveValue('2024-02-29')
  const visibility = page.getByRole('button', { name: '仅自己可见', exact: true })
  await expect(visibility).toHaveAttribute('aria-pressed', 'false')
  await visibility.click()
  await expect(visibility).toHaveAttribute('aria-pressed', 'true')
  const image = (width, height) => sharp({ create: { width, height, channels: 3, background: '#efd4dd' } }).jpeg().toBuffer()
  const mediaInput = page.getByLabel('添加照片或视频', { exact: true })
  await expect(mediaInput).toHaveAttribute('accept', /image\/.*video\/mp4/)
  await mediaInput.setInputFiles([
    { name: 'tall.jpg', mimeType: 'image/jpeg', buffer: await image(80, 480) },
    { name: 'wide.jpg', mimeType: 'image/jpeg', buffer: await image(480, 80) },
    { name: 'regular.jpg', mimeType: 'image/jpeg', buffer: await image(80, 60) },
  ])
  const photos = page.locator('[data-editor-photo]')
  await expect(photos).toHaveCount(3)
  await expect(page.locator('.editor-photos > :last-child').getByLabel('添加照片或视频')).toBeVisible()
  await expect(photos.first().locator('.photo-actions')).toHaveCSS('opacity', '0')
  if (info.project.name === 'mobile') {
    await photos.first().tap()
    await expect(photos.first().locator('.photo-actions')).toHaveCSS('opacity', '1')
  } else {
    await photos.first().hover()
    await expect(photos.first().locator('.photo-actions')).toHaveCSS('opacity', '1')
  }
  const second = await photos.nth(1).getAttribute('data-editor-photo')
  await expect(photos.first().getByText('封面', { exact: true })).toBeVisible()
  const grip = page.getByRole('button', { name: '移动第 2 张照片' })
  await grip.focus()
  await page.keyboard.press('ArrowUp')
  await expect(photos.first()).toHaveAttribute('data-editor-photo', second)
  await expect(photos.first().getByText('封面', { exact: true })).toBeVisible()
  await expect(photos.nth(1).getByText('封面', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '创建回忆' }).click()
  await expect(page.getByRole('heading', { name })).toBeVisible()
  const checkPreview = async (locator, expected) => {
    await expect(locator).toHaveCSS('object-fit', 'cover')
    await expect(locator).toHaveCSS('object-position', '50% 50%')
    const box = await locator.boundingBox()
    expect(box.width / box.height).toBeCloseTo(expected, 2)
  }
  const wide = page.getByRole('link', { name: '放大第 1 张照片' })
  await checkPreview(wide.locator('img'), 2)
  await checkPreview(page.getByRole('link', { name: '放大第 2 张照片' }).locator('img'), 2 / 3)
  await checkPreview(page.getByRole('link', { name: '放大第 3 张照片' }).locator('img'), 4 / 3)
  const original = await page.request.get(await wide.getAttribute('href'))
  expect(original.ok()).toBe(true)
  const { width, height } = await sharp(await original.body()).metadata()
  expect({ width, height }).toEqual({ width: 480, height: 80 })
  await wide.click()
  await expect(page.locator('.pswp--open')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.pswp--open')).toHaveCount(0)
  await page.goto('/memories?date=2024-02-29')
  await checkPreview(page.locator('.memory-card').filter({ hasText: name }).locator('img'), 2)
  await page.getByRole('navigation').getByRole('link', { name: '纪念日' }).click()
  const { date } = nextAnniversary('2024-02-29', today())
  await expect(page.locator(`time[datetime="${date}"]`)).toBeVisible()
})

test('memory video shows a poster until the play control is used', async ({ page }, info) => {
  const video = { id: 'video-preview-fixture', kind: 'video', width: 320, height: 180 }
  const memory = { id: 'video-memory', title: '视频预览', body: '', date: '2024-02-29',
    createdAt: '2024-02-29T00:00:00Z', version: 1, visibility: 'shared', tagIds: [], photos: [video] }
  await page.route(url => url.pathname === '/api/memories', route => route.fulfill({
    json: { items: [memory], nextCursor: null },
  }))
  await page.route('**/api/memories/video-memory/open', route => route.fulfill({ json: memory }))
  await page.route('**/api/photos/video-preview-fixture/stream', route => route.fulfill({ status: 404 }))
  await page.goto('/memories')
  if (info.project.name === 'mobile') {
    await expect(page.locator('.masonry')).toHaveCSS('grid-template-columns', /^\S+ \S+$/)
  }
  const play = page.getByRole('button', { name: '播放视频' })
  await expect(play.locator('img')).toHaveAttribute('src', '/api/photos/video-preview-fixture/thumb')
  await expect(page.locator('video')).toHaveCount(0)
  await play.click()
  await expect(page.locator('video')).toHaveAttribute('src', '/api/photos/video-preview-fixture/stream')
  await page.getByRole('button', { name: '关闭视频' }).click()
  await expect(page.locator('video')).toHaveCount(0)
  await page.getByRole('link', { name: /视频预览/ }).click()
  await expect(play).toBeVisible()
  await expect(page.locator('video')).toHaveCount(0)
})
