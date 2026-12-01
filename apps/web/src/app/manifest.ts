import type { MetadataRoute } from 'next'
import { lightThemeColor } from '@/lib/theme-preferences'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'FinCopilot AI — Trợ lý Giám định & Tài chính',
    short_name: 'FinCopilot',
    description: 'Trợ lý tài chính, bảng tin thị trường và giám định rủi ro.',
    start_url: '/forensic',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait-primary',
    lang: 'vi',
    background_color: lightThemeColor,
    theme_color: lightThemeColor,
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
    ],
  }
}
