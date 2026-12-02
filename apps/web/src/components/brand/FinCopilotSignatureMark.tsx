import { useId } from 'react'

const pulse = 'M15 25h9m-4.5 0v17 M27 19v19m0-8h10m0-11v19 M40 25h9m-4.5 0v17 M32 39v6'

export function FinCopilotSignatureMark({ variant, thinking = false, className }: {
  variant: 'crest' | 'compact'
  thinking?: boolean
  className?: string
}) {
  const gradientId = useId()
  const crest = variant === 'crest'

  return (
    <svg aria-hidden="true" data-brand="fincopilot-tht" data-variant={variant} data-thinking={thinking || undefined}
      className={className} viewBox={crest ? '0 0 64 64' : '0 0 32 32'} fill="none" strokeLinecap="round" strokeLinejoin="round">
      {crest && <defs>
        <linearGradient id={gradientId} x1="0" x2="1" y1="0" y2="0">
          <stop stopColor="#4F6EF2" />
          <stop className="signature-pulse-shimmer" offset=".5" stopColor="#7C5CE6" />
          <stop offset="1" stopColor="#B47AEF" />
        </linearGradient>
      </defs>}
      <g transform={crest ? undefined : 'scale(.5)'}>
        <path d="M17 7h30l10 10v27L45 57H19L7 44V17Z" stroke="currentColor" strokeWidth={crest ? '1.75' : '3.25'} />
        {crest && <path className="signature-compass" d="M32 3v9m0 40v9 M3 32h9m40 0h9" strokeWidth="1.35" />}
        <path d={pulse} stroke="currentColor" strokeWidth={crest ? '2.1' : '3.25'} />
        {crest && <path className="signature-pulse-ai" d={pulse} stroke={`url(#${gradientId})`} strokeWidth="2.1" />}
      </g>
    </svg>
  )
}
