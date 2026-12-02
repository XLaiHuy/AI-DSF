'use client'

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { chartTooltip } from './FinancialChartFrame'

type Plot = {
  width: number; height: number; left: number; right: number; active: number | null
  x: (index: number) => number
}

export function InteractiveFinancialPlot({ label, count, height, centered = false, children, tooltip }: {
  label: string; count: number; height: number; centered?: boolean
  children: (plot: Plot) => ReactNode
  tooltip: (index: number) => ReactNode
}) {
  const root = useRef<HTMLDivElement>(null)
  const instructions = useId()
  const [width, setWidth] = useState(320)
  const [selection, setSelection] = useState<number | null>(null)
  const active = selection === null ? null : Math.min(selection, count - 1)

  useEffect(() => {
    const element = root.current
    if (!element) return
    const resize = new ResizeObserver(([entry]) => setWidth(Math.max(1, Math.round(entry.contentRect.width))))
    resize.observe(element)
    return () => resize.disconnect()
  }, [])

  const left = 40
  const right = Math.max(left + 1, width - 12)
  const step = (right - left) / Math.max(1, centered ? count : count - 1)
  const x = (index: number) => count === 1 ? (left + right) / 2 : left + step * (index + (centered ? 0.5 : 0))
  const clamp = (index: number) => Math.max(0, Math.min(count - 1, index))

  function selectPointer(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const localX = (event.clientX - rect.left) * width / rect.width
    setSelection(clamp(Math.round((localX - left) / step - (centered ? 0.5 : 0))))
  }

  function selectKey(event: KeyboardEvent<HTMLDivElement>) {
    let index: number
    switch (event.key) {
      case 'ArrowLeft': index = (active ?? count) - 1; break
      case 'ArrowRight': index = (active ?? -1) + 1; break
      case 'Home': index = 0; break
      case 'End': index = count - 1; break
      case 'Escape': setSelection(null); return
      default: return
    }
    event.preventDefault()
    setSelection(clamp(index))
  }

  return <div ref={root} className="financial-svg-plot" role="group" aria-label={label} aria-describedby={instructions}
    tabIndex={0} onKeyDown={selectKey} onBlur={() => setSelection(null)}
    onPointerDown={event => {
      if (event.pointerType !== 'mouse') event.currentTarget.setPointerCapture(event.pointerId)
      selectPointer(event)
    }}
    onPointerMove={selectPointer}
    onPointerLeave={event => { if (event.pointerType === 'mouse') setSelection(null) }}
    onPointerCancel={() => setSelection(null)}>
    <p id={instructions} className="sr-only">Dùng phím mũi tên trái và phải hoặc kéo trên biểu đồ để xem từng kỳ.</p>
    <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {children({ width, height, left, right, active, x })}
    </svg>
    <div aria-live="polite">
      {active !== null && <div className="financial-svg-tooltip"
        style={{ ...chartTooltip, left: Math.max(0, Math.min(width - Math.min(width, 174), x(active) + 8)) }}>
        {tooltip(active)}
      </div>}
    </div>
  </div>
}
