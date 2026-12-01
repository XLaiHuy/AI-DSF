import { expect, type Locator } from '@playwright/test'

export async function renderedColors(locator: Locator, pseudo?: string) {
  return locator.evaluateAll((elements, pseudo) => {
    type Pixel = [number, number, number, number]
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    function pixel(color: string): Pixel {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = 'transparent'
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
      if (getComputedStyle(backdrop).display === 'none') return [surface, surface]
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
      const style = getComputedStyle(element, pseudo)
      const backgrounds = pseudo ? surfaces.map(surface => blend(pixel(style.backgroundColor), surface)) : surfaces
      const ink = pixel(element.matches('text, tspan') ? style.fill : style.color)
      const gradientColors = style.backgroundClip === 'text' && ink[3] === 0
        ? style.backgroundImage.match(/rgba?\([^)]*\)|#[\da-f]{3,8}\b/gi)?.map(pixel) : undefined
      const inks = gradientColors?.length ? gradientColors : [ink]
      const opacity = ancestors.reduce((value, ancestor) => value * Number(getComputedStyle(ancestor).opacity), 1)
        * (pseudo ? Number(style.opacity) : 1)
      const contrast = Math.min(...backgrounds.flatMap(surface => inks.map(color => {
        const background = luminance(surface)
        const foreground = luminance(blend([color[0], color[1], color[2], color[3] * opacity], surface))
        return (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05)
      })))
      const directText = Array.from(element.childNodes).filter(node => node.nodeType === Node.TEXT_NODE)
        .map(node => node.textContent).join('').trim().slice(0, 60)
      return { text: element.getAttribute('aria-label') || element.getAttribute('placeholder') || directText,
        element: element.localName, className: element.getAttribute('class'), ink: style.color,
        background: luminance(backgrounds[1]), contrast }
    })
  }, pseudo)
}

export async function expectReadable(locator: Locator, pseudo?: string) {
  await expect(locator.first()).toBeVisible()
  for (const { text, contrast } of await renderedColors(locator, pseudo)) {
    expect(contrast, `Contrast for ${text}`).toBeGreaterThanOrEqual(4.5)
  }
}

const auditText = 'button, a, [role="button"], input:not([type="hidden"], [type="checkbox"], [type="radio"], [type="range"]), select, textarea, summary, label, h1, h2, h3, h4, p, dt, dd, th, td, span, strong, small, time, li, text, tspan, figcaption, blockquote, output, legend, caption'

export async function auditContrast(root: Locator, context: string) {
  const visible = root.locator(`:is(${auditText}):visible:not(.sr-only, .sr-only *, [aria-hidden="true"], [aria-hidden="true"] *), select:visible option`)
  const results = await renderedColors(visible)
  expect(results.length, context).toBeGreaterThan(5)
  expect.soft(results.filter(item => (item.text || /^(input|select|textarea)$/.test(item.element)) && item.contrast < 4.5), context).toEqual([])
  const placeholders = root.locator(':is(input, textarea)[placeholder]:visible')
  expect.soft((await renderedColors(placeholders, '::placeholder')).filter(item => item.contrast < 4.5), context + ' placeholders').toEqual([])
  const filePickers = root.locator('input[type="file"]:visible')
  expect.soft((await renderedColors(filePickers, '::file-selector-button')).filter(item => item.contrast < 4.5), context + ' file pickers').toEqual([])
}

export const expandWorkspaceCapture = `
  html:has(.desk-shell), body:has(.desk-shell), .desk-shell, .desk-workspace-content, .desk-route-content,
  .desk-route-content > .desk-main, .forensic-workspace-shell, .forensic-workspace, .forensic-transcript {
    height: auto !important; max-height: none !important; overflow: visible !important;
  }
  .desk-nav { visibility: hidden !important; }
  .survey-two-column > form { position: static !important; max-height: none !important; overflow: visible !important; }
`
