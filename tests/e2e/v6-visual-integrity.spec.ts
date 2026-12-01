import { expect, test, type Locator } from '@playwright/test'
import type { ManualCompareRequest, ManualCompareResponse } from '@fincopilot/shared-types'
import { resolve } from 'node:path'
import { amortizeLoan, effectiveLoanApr } from '../../packages/financial-math/src'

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
    function backdropBounds(shell: Element, surface: Pixel): [Pixel, Pixel] {
      const backdrop = shell.querySelector('.desk-backdrop')!
      const grid = backdrop.querySelector('.desk-backdrop-grid')!
      const opacity = Number(getComputedStyle(backdrop).opacity)
      const dot = pixel(getComputedStyle(shell).color)
      dot[3] *= 0.12 * Number(getComputedStyle(grid).opacity)
      const layers = [dot, ...Array.from(backdrop.querySelectorAll('.desk-orb'), orb =>
        pixel(getComputedStyle(orb).backgroundColor))]
      // Bound each layer from invisible to full strength so contrast holds as the orbs move.
      function tint(bound: typeof Math.min): Pixel {
        const tinted = layers.reduce<Pixel>((base, layer) => {
          const next = blend(layer, base)
          return [bound(base[0], next[0]), bound(base[1], next[1]), bound(base[2], next[2]), 1]
        }, surface)
        return blend([tinted[0], tinted[1], tinted[2], opacity], surface)
      }
      return [tint(Math.min), tint(Math.max)]
    }
    return elements.map(element => {
      const ancestors: Element[] = []
      for (let parent: Element | null = element; parent; parent = parent.parentElement) ancestors.unshift(parent)
      const surfaces = ancestors.reduce<[Pixel, Pixel]>(([low, high], parent) => {
        const color = pixel(getComputedStyle(parent).backgroundColor)
        const lower = blend(color, low)
        return parent.matches('.desk-shell') ? backdropBounds(parent, lower) : [lower, blend(color, high)]
      }, [[255, 255, 255, 1], [255, 255, 255, 1]])
      const ink = pixel(getComputedStyle(element, pseudo).color)
      const contrast = Math.min(...surfaces.map(surface => {
        const background = luminance(surface)
        const foreground = luminance(blend(ink, surface))
        return (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05)
      }))
      return { text: element.textContent?.trim().slice(0, 60) || element.getAttribute('aria-label'),
        background: luminance(surfaces[1]), contrast }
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
          page: { hasMore: false, nextCursor: null },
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
          const backdrop = page.locator('.desk-shell > .desk-backdrop')
          await expect(backdrop).toBeVisible()
          await expect(backdrop).toHaveAttribute('aria-hidden', 'true')
          await expect(backdrop.locator('.desk-backdrop-grid')).toBeVisible()
          const orbs = backdrop.locator('.desk-orb')
          await expect(orbs).toHaveCount(3)
          for (const orb of await orbs.all()) {
            await expect(orb).toBeVisible()
            await expect(orb).toHaveCSS('animation-name', 'none')
          }
          await expect(page.locator('.desk-sidebar svg[data-brand="fincopilot-tht"][data-variant="compact"]')).toBeVisible()
          await expectReadable(page.locator('.desk-crumb-name, .desk-online, .desk-sidebar :is(.desk-brand, .desk-profile-copy, .desk-new-chat, .desk-nav-label, .desk-nav-item, .desk-history-note)'))
        }
        if (width === 360) {
          await expectReadable(page.locator('.desk-bottom-nav a'))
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
          await expectReadable(page.locator('.profile-kpis :is(dt, dd, button)'))
        }
        if (route.name === 'forensic') {
          await expectReadable(page.locator('.forensic-welcome-title :is(h1, p), .forensic-welcome-examples summary, .forensic-welcome-footer > *'))
        }
        if (route.name === 'survey') {
          await expectReadable(page.locator('.desk-workspace-content h1'))
        }
        if (width === 1280 && index < 2) {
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

test('the ambient orbs move only when motion is enabled and are hidden in print', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  const orbs = await page.locator('.desk-backdrop .desk-orb').all()
  for (const [index, name] of ['desk-orb-a', 'desk-orb-b', 'desk-orb-c'].entries()) {
    const orb = orbs[index]
    await expect(orb).toHaveCSS('animation-name', name)
    const [start, middle] = await orb.evaluate(element => {
      const [animation] = element.getAnimations()
      animation.pause()
      animation.currentTime = 0
      const start = getComputedStyle(element).transform
      animation.currentTime = 9000
      return [start, getComputedStyle(element).transform]
    })
    expect(middle).not.toBe(start)
  }
  const root = page.locator('html')
  await root.evaluate(element => element.setAttribute('data-motion', 'off'))
  for (const orb of orbs) await expect(orb).toHaveCSS('animation-name', 'none')
  await root.evaluate(element => element.removeAttribute('data-motion'))
  await expect(orbs[0]).toHaveCSS('animation-name', 'desk-orb-a')
  await page.locator('body').evaluate(element => element.classList.add('no-motion'))
  for (const orb of orbs) await expect(orb).toHaveCSS('animation-name', 'none')
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.desk-backdrop')).toBeHidden()
})

test('manual comparison displays the returned Actual/365 yield without compounding it again', async ({ page }) => {
  await page.route('**/api/v1/calculator/manual-compare', async route => {
    const { offers }: ManualCompareRequest = route.request().postDataJSON()
    const result: ManualCompareResponse = {
      sessionId: '11111111-1111-4111-8111-000000000365',
      offers: offers.map(({ label, principalVnd, annualRatePct, termMonths, interestBasis = 'MONTHLY_12', disbursementDate }) => {
        const calcMethod = 'REDUCING_BALANCE'
        const loan = amortizeLoan(principalVnd, annualRatePct, termMonths, calcMethod, { interestBasis, disbursementDate })
        return {
          ...loan, label, calcMethod, interestBasis, principalNetVnd: principalVnd, upfrontFeeVnd: '0', monthlyFeeVnd: '0',
          effectiveAprPct: effectiveLoanApr(principalVnd, loan.schedule),
        }
      }),
    }
    await route.fulfill({ json: result })
  })
  await page.goto('/survey?mode=manual')
  await page.getByLabel('Gói A · Cơ sở tính lãi', { exact: true }).selectOption({ label: 'Theo ngày thực tế / 365' })
  const response = page.waitForResponse(response => response.url().endsWith('/calculator/manual-compare'))
  await page.getByRole('button', { name: 'Tính và xem phương án' }).click()
  const { offers }: ManualCompareResponse = await (await response).json()
  expect(offers[0].interestBasis).toBe('ACTUAL_365')
  const rate = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(offers[0].effectiveAprPct as `${number}`)
  const chart = page.locator('.financial-chart-panel').filter({ has: page.getByRole('heading', { name: 'Lãi suất nhập và chi phí thực tế (EAR)' }) })
  await expect(chart.getByText(`Lãi quy đổi Actual/365 ${rate}%`, { exact: true })).toBeVisible()
  await expect(chart.getByText(/APR .* · EAR hiệu dụng/)).toHaveCount(1)
})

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
  await expect(editor.getByLabel('Thu nhập hằng tháng (thực nhận) (VNĐ)', { exact: true })).toHaveValue('18 000 000')
  await expect(editor.getByRole('button', { name: 'Lưu hồ sơ tài chính' })).toBeVisible()
  await finance.getByRole('button', { name: 'Quản lý trí nhớ & cảnh báo' }).click()
  await expect(page.getByRole('tab', { name: 'Trí nhớ & Riêng tư' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('tab', { name: 'Tài chính của tôi' }).click()
  await expect(editor.getByLabel('Thu nhập hằng tháng (thực nhận) (VNĐ)', { exact: true })).toHaveValue('18 000 000')
})
