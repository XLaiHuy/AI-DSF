'use client'

import { useEffect, useRef } from 'react'
import { useThemeMotion } from '@/components/layout/ThemeMotionProvider'

export function ForensicAuroraCanvas({ paused }: { paused: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const elapsed = useRef(0)
  const { theme, reducedMotion } = useThemeMotion()

  useEffect(() => {
    const surface = canvas.current
    const ctx = surface?.getContext('2d', { alpha: true })
    if (!surface || !ctx) return
    const colors = theme === 'dark' ? ['#376fce', '#7660b5', '#418a9a'] : ['#7caeec', '#b6a0e7', '#81d4e0']
    let frame = 0
    let last = 0
    const live = !paused && !reducedMotion

    function draw() {
      if (!surface || !ctx) return
      const w = surface.width
      const h = surface.height
      const time = elapsed.current
      ctx.clearRect(0, 0, w, h)
      const glow = (x: number, y: number, rx: number, ry: number, color: string) => {
        ctx.save()
        ctx.translate(x * w, y * h)
        ctx.scale(rx * w, ry * h)
        const fill = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
        fill.addColorStop(0, color)
        fill.addColorStop(.42, color + 'bd')
        fill.addColorStop(1, color + '00')
        ctx.fillStyle = fill
        ctx.fillRect(-1, -1, 2, 2)
        ctx.restore()
      }
      glow(.13 + .1 * Math.sin(time * .23), 1.01, .86, .5, colors[0])
      glow(.86 + .08 * Math.cos(time * .18), .98, .74, .47, colors[1])
      glow(.54 + .12 * Math.sin(time * .16 + 1), 1.13, .63, .47, colors[2])
      ctx.globalAlpha = .32
      glow(.36 + .12 * Math.cos(time * .2), .9, .7, .11, colors[0])
      ctx.globalAlpha = 1
    }

    function resize() {
      if (!surface) return
      surface.width = Math.max(1, Math.round(surface.clientWidth * .58))
      surface.height = Math.max(1, Math.round(surface.clientHeight * .58))
      draw()
    }

    function tick(now: number) {
      if (now - last >= 40) {
        if (last) elapsed.current += Math.min((now - last) / 1000, .06)
        last = now
        draw()
      }
      frame = requestAnimationFrame(tick)
    }

    function sync() {
      cancelAnimationFrame(frame)
      last = 0
      if (live && !document.hidden) frame = requestAnimationFrame(tick)
    }

    const observer = new ResizeObserver(resize)
    observer.observe(surface)
    resize()
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', sync)
      cancelAnimationFrame(frame)
    }
  }, [paused, reducedMotion, theme])

  return <canvas className="forensic-aurora" aria-hidden="true" ref={canvas} />
}
