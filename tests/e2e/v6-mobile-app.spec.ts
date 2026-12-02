import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'

const pages = [
  { path: '/forensic', name: 'forensic', tab: 'Trợ lý', ready: '.forensic-welcome-title h1' },
  { path: '/', name: 'home', tab: 'Bảng tin', ready: '.desk-save' },
  { path: '/survey', name: 'survey', tab: 'Khảo sát', ready: '.survey-v6 h1' },
  { path: '/profile', name: 'profile', tab: 'Hồ sơ', ready: '.profile-kpis' },
] as const
const navLabel = 'Điều hướng nhanh di động'
const menuLabel = 'Menu điều hướng'
const captures = resolve('test-results/v6-mobile-verify')
const errors = new WeakMap<object, string[]>()

test.beforeEach(async ({ page }) => {
  const seen: string[] = []
  errors.set(page, seen)
  page.on('pageerror', error => seen.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') seen.push(message.text())
  })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
})

test.afterEach(({ page }) => {
  expect(errors.get(page)).toEqual([])
})

for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 800 }]) {
  test(`the four mobile tabs navigate and expose one current page at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/')
    const nav = page.getByRole('navigation', { name: navLabel })
    await expect(nav).toBeVisible()
    await expect(nav.getByRole('link')).toHaveText(pages.map(route => route.tab))
    for (const { path, ready, tab } of pages) {
      const link = nav.getByRole('link', { name: tab, exact: true })
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(48)
      await expect(link).toHaveCSS('touch-action', 'manipulation')
      await link.click()
      await expect(page).toHaveURL(url => url.pathname === path)
      await expect(page.locator(ready).first()).toBeVisible()
      await expect(nav.locator('[aria-current="page"]')).toHaveText(tab)
    }
    await page.goto('/radar?tab=personal')
    await expect(nav.locator('[aria-current="page"]')).toHaveText('Bảng tin')
    await page.goto('/radar/11111111-1111-4111-8111-111111111111')
    await expect(nav.locator('[aria-current="page"]')).toHaveText('Bảng tin')
  })
}

for (const width of [320, 360, 390, 1280]) {
  test(`core pages stay within the horizontal viewport at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 })
    for (const { path, ready } of pages) {
      await page.goto(path)
      await expect(page.locator(ready).first()).toBeVisible()
      await expect.poll(() => page.evaluate(() => {
        const root = document.documentElement
        return root.scrollWidth <= root.clientWidth
      }), path).toBe(true)
      const nav = page.locator('.desk-bottom-nav')
      if (width === 1280) await expect(nav).toHaveCount(0)
      else await expect(nav).toBeVisible()
    }
  })
}

test('the Forensic composer stays clear of navigation and opens the camera input', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/forensic')
  const shell = page.locator('.desk-shell')
  const nav = page.locator('.desk-bottom-nav')
  const composer = page.locator('.forensic-composer')
  const textarea = composer.locator('textarea')
  const send = composer.locator('button[type="submit"]')
  const camera = composer.getByRole('button', { name: 'Chụp ảnh', exact: true })
  const cameraInput = composer.locator('input[type="file"][capture="environment"]')
  await expect(nav).toBeVisible()
  await expect(textarea).toBeEnabled()
  expect(await textarea.evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(16)
  const sendBox = (await send.boundingBox())!
  const composerBox = (await composer.boundingBox())!
  expect(sendBox.height).toBeGreaterThanOrEqual(44)
  expect(sendBox.x + sendBox.width).toBeLessThanOrEqual(composerBox.x + composerBox.width)
  expect(sendBox.y + sendBox.height).toBeLessThanOrEqual((await nav.boundingBox())!.y)
  await expect(composer.locator('.forensic-composer-shortcuts')).toHaveCSS('overflow-x', 'auto')
  await expect(composer.locator('.forensic-composer-shortcuts')).toHaveCSS('mask-image', /linear-gradient/)
  expect((await page.getByRole('button', { name: menuLabel }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await expect(cameraInput).toHaveAttribute('accept', 'image/*')
  const chooseFile = page.waitForEvent('filechooser')
  await camera.click()
  const chooser = await chooseFile
  expect(await chooser.element().getAttribute('capture')).toBe('environment')
  await chooser.setFiles(resolve('apps/web/public/icons/icon-192.png'))
  await expect(composer.getByRole('button', { name: 'Bỏ tệp icon-192.png' })).toBeVisible()
  await expect(cameraInput).toHaveValue('')
  await composer.getByRole('button', { name: 'Bỏ tệp icon-192.png' }).click()

  await textarea.focus()
  const resizeVisualViewport = (height?: number) => page.evaluate(height => {
    const viewport = window.visualViewport!
    if (height === undefined) Reflect.deleteProperty(viewport, 'height')
    else Object.defineProperty(viewport, 'height', { configurable: true, value: height })
    viewport.dispatchEvent(new Event('resize'))
  }, height)
  await resizeVisualViewport(510)
  await expect(shell).toHaveAttribute('data-keyboard-open', 'true')
  await expect(nav).toBeHidden()
  await expect(shell).toHaveCSS('--desk-bottom-nav-height', '0px')
  await expect(shell).toHaveCSS('height', '510px')
  const keyboardSendBox = (await send.boundingBox())!
  expect(keyboardSendBox.y + keyboardSendBox.height).toBeLessThanOrEqual(510)
  await resizeVisualViewport()
  await expect(shell).not.toHaveAttribute('data-keyboard-open')
  await expect(nav).toBeVisible()
  await page.emulateMedia({ media: 'print' })
  await expect(nav).toBeHidden()
  await expect(shell).toHaveCSS('--desk-bottom-nav-height', '0px')
  await page.emulateMedia({ media: 'screen' })
  await resizeVisualViewport(510)
  await expect(shell).toHaveAttribute('data-keyboard-open', 'true')
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(shell).not.toHaveAttribute('data-keyboard-open')
  await expect(nav).toHaveCount(0)
  await expect(camera).toBeHidden()
})

test('the web manifest and branded launcher icons are served', async ({ page, request }) => {
  const response = await request.get('/manifest.webmanifest')
  expect(response.status()).toBe(200)
  const manifest = await response.json()
  expect(manifest).toMatchObject({
    display: 'standalone', start_url: '/forensic', scope: '/', orientation: 'portrait-primary', lang: 'vi',
    background_color: '#FAF9F6', theme_color: '#FAF9F6',
  })
  expect(manifest.icons).toEqual([
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
  ])
  for (const { src, type, sizes } of [...manifest.icons, { src: '/icons/apple-touch-icon.png', type: 'image/png', sizes: '180x180' }]) {
    const icon = await request.get(src)
    expect(icon.status(), src).toBe(200)
    expect(icon.headers()['content-type']).toContain(type)
    if (type === 'image/png') {
      const png = await icon.body()
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, src).toBe(sizes)
    }
  }
  await page.goto('/forensic')
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest')
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/icons/apple-touch-icon.png')
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover')
})

test('browser theme color follows the live override and persists before hydration', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/forensic')
  const root = page.locator('html')
  const themeColor = page.locator('meta[name="theme-color"]')
  await expect(themeColor).toHaveCount(1)
  await expect(themeColor).toHaveAttribute('data-fincopilot-theme-color', 'true')
  await expect(themeColor).toHaveAttribute('content', '#FAF9F6')
  const topbar = page.locator('.desk-topbar')
  await topbar.getByRole('button', { name: 'Chuyển sang giao diện tối' }).click()
  await expect(themeColor).toHaveAttribute('content', '#111214')
  await topbar.getByRole('button', { name: 'Chuyển sang giao diện sáng' }).click()
  await expect(themeColor).toHaveAttribute('content', '#FAF9F6')
  await topbar.getByRole('button', { name: 'Chuyển sang giao diện tối' }).click()
  await expect(root).toHaveAttribute('data-theme', 'dark')
  await page.route('**/_next/static/**/*.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }))
  await page.reload()
  await expect(root).toHaveAttribute('data-theme', 'dark')
  await expect(themeColor).toHaveAttribute('content', '#111214')
})

for (const theme of ['light', 'dark'] as const) {
  test(`captures all core mobile pages and the drawer in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ colorScheme: theme })
    for (const { path, name, ready } of pages) {
      await page.goto(path)
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await expect(page.locator(ready).first()).toBeVisible()
      await expect(page.getByRole('navigation', { name: navLabel })).toBeVisible()
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      await page.screenshot({ path: resolve(captures, `${name}-${theme}.png`) })
    }
    await page.goto('/')
    await page.getByRole('button', { name: menuLabel }).click()
    await expect(page.getByRole('dialog', { name: menuLabel })).toBeVisible()
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    await page.screenshot({ path: resolve(captures, `drawer-${theme}.png`) })
  })
}
