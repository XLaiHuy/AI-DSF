import { expect, test, type Locator } from '@playwright/test'
import { resolve } from 'node:path'

const routes = [
  { path: '/', name: 'home', ready: '.desk-save' },
  { path: '/radar?tab=personal', name: 'radar-personal', ready: '[data-testid="benchmark-group-LOAN"]' },
  { path: '/radar?tab=alerts', name: 'radar-alerts', ready: '.radar-alert-row' },
  { path: '/forensic', name: 'forensic', ready: 'svg[data-brand="fincopilot-tht"][data-variant="crest"]' },
  { path: '/survey', name: 'survey', ready: '.desk-workspace-content h1' },
  { path: '/profile', name: 'profile', ready: '.profile-kpis' },
] as const

const screenshotDirectory = resolve('test-results/v6-fix-verify')

async function renderedColors(locator: Locator, pseudo?: string) {
  return locator.evaluateAll((elements, pseudo) => {
    type Pixel = [number, number, number, number]
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    function pixel(color: string): Pixel {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = color
      context.fillRect(0, 0, 1, 1)
      const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data
      return [red, green, blue, alpha / 255]
    }
    function blend(top: Pixel, bottom: Pixel): Pixel {
      const opacity = top[3]
      return [0, 1, 2].map(channel => top[channel] * opacity + bottom[channel] * (1 - opacity))
        .concat(1) as Pixel
    }
    function luminance(color: Pixel) {
      return [0.2126, 0.7152, 0.0722].reduce((sum, weight, channel) => {
        const sRgb = color[channel] / 255
        return sum + weight * (sRgb <= 0.04045 ? sRgb / 12.92 : ((sRgb + 0.055) / 1.055) ** 2.4)
      }, 0)
    }
    return elements.map(element => {
      const ancestors: Element[] = []
      for (let parent: Element | null = element; parent; parent = parent.parentElement) ancestors.unshift(parent)
      const surface = ancestors.reduce<Pixel>((previous, parent) =>
        blend(pixel(getComputedStyle(parent).backgroundColor), previous), [255, 255, 255, 1])
      const background = luminance(surface)
      const foreground = luminance(blend(pixel(getComputedStyle(element, pseudo).color), surface))
      return { text: element.textContent?.trim().slice(0, 60) || element.getAttribute('aria-label'),
        background, contrast: (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05) }
    })
  }, pseudo)
}

async function expectReadable(locator: Locator, pseudo?: string) {
  await expect(locator.first()).toBeVisible()
  for (const { text, contrast } of await renderedColors(locator, pseudo)) {
    expect(contrast, `Contrast for ${text}`).toBeGreaterThanOrEqual(4.5)
  }
}

for (const route of routes) {
  for (const width of [1280, 360]) {
    test(`${route.name} stays within the viewport and switches themes at ${width}px`, async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
      await page.setViewportSize({ width, height: 800 })
      await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
      if (route.name === 'radar-alerts') {
        await page.route('**/api/v1/radar/articles?category=FINANCIAL_FRAUD&limit=5', request => request.fulfill({ json: {
          items: [{ id: '11111111-1111-4111-8111-000000000003', title: 'Nhận biết cuộc gọi giả danh nhân viên ngân hàng',
            publishedAt: '2026-11-20T08:00:00.000Z', categories: ['FINANCIAL_FRAUD'], image: null, sources: [] }],
        } }))
      }
      await page.goto(route.path)
      await expect(page.locator(route.ready).first()).toBeVisible()
      const root = page.locator('html')
      const menu = page.getByRole('button', { name: 'Menu điều hướng', exact: true })
      const toggle = page.getByRole('button', { name: 'Giao diện sáng / tối', exact: true })

      for (const [index, theme] of ['light', 'dark', 'light'].entries()) {
        if (index > 0) {
          if (width === 360) await menu.click()
          await toggle.click()
          await expect(toggle).toHaveAttribute('aria-pressed', String(theme === 'dark'))
          if (theme === 'dark') {
            const [colors] = await renderedColors(toggle)
            expect(colors.background).toBeLessThan(0.6)
            const saves = await renderedColors(page.locator('.desk-save'))
            for (const save of saves) expect(save.background).toBeLessThan(0.6)
          }
          if (width === 360) await page.getByRole('button', { name: 'Đóng menu điều hướng' }).click()
        }
        await expect(root).toHaveAttribute('data-theme', theme)
        await expect(root).toHaveCSS('color-scheme', theme)
        await expect(root).not.toHaveAttribute('data-theme-switching')
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
        if (width === 1280) {
          await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true)
          await expect(page.locator('.desk-sidebar svg[data-brand="fincopilot-tht"][data-variant="compact"]')).toBeVisible()
        }
        if (route.name === 'home') {
          await expectReadable(page.locator('.desk-search input, .desk-quick-check input'), '::placeholder')
        }
        if (route.name === 'radar-personal') {
          const chart = page.locator('.radar-personal-feed .financial-chart-panel')
          await expectReadable(chart.locator('h3, section p, section strong, section span.tabular-nums, footer strong, footer p, footer a'))
        }
        if (route.name === 'radar-alerts') {
          await expectReadable(page.locator('.radar-alert-row').first().locator('h2 a, .radar-alert-category, .is-verified, .radar-alert-guidance, .radar-alert-detail'))
          await expectReadable(page.locator('.radar-v2-alerts').locator('h2, h3 a, .radar-context-kicker, .radar-verification'))
        }
        if (route.name === 'profile') {
          const activity = page.getByRole('complementary', { name: 'Hoạt động gần đây' }).locator(':scope > div')
          const cardBorder = await activity.evaluate(element => getComputedStyle(element).borderTopColor)
          await expect(page.getByRole('region', { name: 'Sổ vay & Mục tiêu' })).toHaveCSS('border-top-color', cardBorder)
        }
        if (width === 1280 && index < 2 && route.name !== 'survey') {
          await page.evaluate(() => document.fonts.ready.then(() => undefined))
          await page.screenshot({ path: resolve(screenshotDirectory, `${route.name}-${theme}.png`) })
          if (route.name === 'radar-personal' || route.name === 'radar-alerts') {
            const detail = page.locator(route.name === 'radar-personal' ? '.radar-personal-feed .financial-chart-panel' : '.radar-alert-row.is-lead')
            await detail.evaluate(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }))
            if (route.name === 'radar-alerts') await detail.locator('img').evaluate((image: HTMLImageElement) => image.decode())
            await page.screenshot({ path: resolve(screenshotDirectory, `${route.name}-detail-${theme}.png`) })
            await page.locator('.desk-feed').evaluate(element => { element.scrollTop = 0 })
          }
          if (route.name === 'profile') {
            const scroller = page.locator('.desk-workspace-content')
            await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
            await page.screenshot({ path: resolve(screenshotDirectory, `profile-lower-${theme}.png`) })
            await scroller.evaluate(element => { element.scrollTop = 0 })
          }
        }
      }
      if (route.name === 'home' && width === 1280) {
        await toggle.evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
        await expect(toggle).toHaveAttribute('aria-pressed', 'false')
        await expect(root).toHaveAttribute('data-theme', 'light')
        await expect(root).toHaveCSS('color-scheme', 'light')
        await expect(root).not.toHaveAttribute('data-theme-switching')
      }
      expect(errors).toEqual([])
    })
  }
}

test('profile starts collapsed and autofill opens the same draft for review', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/api/v1/profile/parse-natural', route => route.fulfill({ json: {
    source: 'DETERMINISTIC',
    values: { monthlyIncomeVnd: '18000000', monthlyExpenseVnd: '8000000', existingDebtPaymentVnd: '2000000', liquidSavingsVnd: null },
  } }))
  await page.goto('/profile')
  const finance = page.getByRole('tabpanel', { name: 'Tài chính của tôi' })
  await expect(page.getByRole('link', { name: 'Lập kế hoạch mới' })).toHaveAttribute('href', '/survey')
  const editor = page.locator('#profile-number-editor')
  const edit = page.getByRole('button', { name: 'Chỉnh sửa thông số' })
  await expect(edit).toHaveAttribute('aria-expanded', 'false')
  await expect(editor).toBeHidden()
  await edit.click()
  await expect(editor).toBeVisible()
  await edit.click()
  await expect(editor).toBeHidden()

  const autofill = finance.getByRole('form', { name: 'Cập nhật hồ sơ bằng một câu' })
  const activity = finance.getByRole('heading', { name: 'Hoạt động gần đây' })
  expect(await activity.evaluate((element, form) => Boolean(element.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING),
    await autofill.elementHandle())).toBe(true)
  await autofill.getByRole('textbox').fill('Lương 18 triệu, sinh hoạt 8 triệu, trả góp 2 triệu')
  await autofill.getByRole('button', { name: 'Tự điền vào hồ sơ' }).click()
  await expect(editor).toBeInViewport()
  await expect(editor.getByLabel('Thu nhập thực nhận mỗi tháng (VNĐ)')).toHaveValue('18 000 000')
  await expect(editor.getByRole('button', { name: 'Lưu hồ sơ tài chính' })).toBeVisible()
  await finance.getByRole('button', { name: 'Quản lý trí nhớ & cảnh báo' }).click()
  await expect(page.getByRole('tab', { name: 'Trí nhớ & Riêng tư' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('tab', { name: 'Tài chính của tôi' }).click()
  await expect(editor.getByLabel('Thu nhập thực nhận mỗi tháng (VNĐ)')).toHaveValue('18 000 000')
})
