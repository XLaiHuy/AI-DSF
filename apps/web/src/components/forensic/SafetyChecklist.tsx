'use client'

import { ShieldCheck } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'

const wideLayout = '(min-width: 1051px)'

function subscribeLayout(onChange: () => void) {
  const layout = matchMedia(wideLayout)
  layout.addEventListener('change', onChange)
  return () => layout.removeEventListener('change', onChange)
}

const isWideLayout = () => matchMedia(wideLayout).matches
const serverLayout = () => false

export function SafetyChecklist({ steps }: { steps: string[] }) {
  const [checked, setChecked] = useState<number[]>([])
  const wide = useSyncExternalStore(subscribeLayout, isWideLayout, serverLayout)
  return <aside className="forensic-safety-rail" aria-labelledby="forensic-safety-title">
    <details key={String(wide)} open={wide || undefined}>
    <summary tabIndex={wide ? -1 : undefined}><span id="forensic-safety-title"><ShieldCheck size={18} aria-hidden="true" /> Hành động an toàn</span></summary>
    <ul>
      {steps.map((step, index) => <li key={index}>
        <label>
          <input type="checkbox" checked={checked.includes(index)}
            onChange={event => setChecked(current => event.target.checked ? [...current, index] : current.filter(value => value !== index))} />
          <span>{step}</span>
        </label>
      </li>)}
    </ul>
    <div className="forensic-safety-progress">
      <span className="tabular-nums" aria-live="polite">{checked.length}/{steps.length} bước</span>
      <button className="text-primary hover:underline" type="button" disabled={!checked.length} onClick={() => setChecked([])}>Đặt lại</button>
    </div>
    <p>Đây là các bước tham khảo để giảm rủi ro. Kết luận pháp lý thuộc cơ quan có thẩm quyền.</p>
    </details>
  </aside>
}
