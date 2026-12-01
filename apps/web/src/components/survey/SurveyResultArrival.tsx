'use client'

import { useEffect, useRef } from 'react'

/** A small post-submit landmark, leaving financial figures in the result itself. */
export function SurveyResultArrival({ count, targetId, formId, version }: {
  count: number; targetId: string; formId: string; version: number
}) {
  const status = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (!version) return
    const node = status.current
    node?.focus({ preventScroll: true })
    node?.scrollIntoView({ block: 'center', behavior: 'auto' })
  }, [version])

  return <div className="border-s-2 border-primary bg-accent/40 px-3 py-2.5 text-sm">
    <p ref={status} role="status" tabIndex={-1} className="font-semibold outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
      {count > 0 ? `Đã tính xong · ${count} phương án` : 'Đã tính xong · chưa có phương án phù hợp'}
    </p>
    <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1">
      <a href={'#' + targetId} className="text-primary underline underline-offset-2">{count > 0 ? 'Xem kết quả chi tiết' : 'Xem lý do'}</a>
      <a href={'#' + formId} className="text-muted-foreground underline underline-offset-2">Sửa thông tin</a>
    </div>
  </div>
}
