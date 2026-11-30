'use client'

import { useId } from 'react'

export function FinCopilotMascot() {
  const tint = useId()
  return <svg className="fincopilot-mascot" width="76" height="82" viewBox="0 0 76 82"
    role="img" aria-label="Khiên-Bot FinCopilot" fill="none">
    <defs>
      <linearGradient id={tint} x1="13" y1="10" x2="66" y2="71" gradientUnits="userSpaceOnUse">
        <stop stopColor="#E1EDFF" />
        <stop offset="1" stopColor="#EEE5FF" />
      </linearGradient>
    </defs>
    <path d="M38 4 66 15v21c0 17-10 30-28 40C20 66 10 53 10 36V15L38 4Z"
      fill={`url(#${tint})`} stroke="#343C83" strokeWidth="2" strokeLinejoin="round" />
    <path d="m38 11 21 8v17c0 13-7 24-21 33-14-9-21-20-21-33V19l21-8Z"
      stroke="#A6AFDA" strokeWidth="1.25" strokeLinejoin="round" />
    <path d="M38 26v-5m-2 0h4M21 36h-3m40 0h-3" stroke="#343C83" strokeWidth="2" strokeLinecap="round" />
    <rect x="22" y="26" width="32" height="23" rx="7" fill="#FFF" stroke="#343C83" strokeWidth="2" />
    <path d="M30 35v2m16-2v2m-12 3.5a6 6 0 0 0 8 0" stroke="#343C83" strokeWidth="2.4" strokeLinecap="round" />
    <path className="fincopilot-mascot-scan" d="M31 55a11 11 0 0 0 14 0m-18 5a18 18 0 0 0 22 0"
      stroke="#655BD1" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
}
