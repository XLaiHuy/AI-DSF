import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import { AppShell } from '@/components/layout/AppShell'
import { QueryProvider } from '@/components/layout/QueryProvider'
import { ThemeMotionProvider } from '@/components/layout/ThemeMotionProvider'
import { darkPreference, darkThemeColor, lightThemeColor, themeBootScript } from '@/lib/theme-preferences'
import '@fontsource/be-vietnam-pro/400.css'
import '@fontsource/be-vietnam-pro/500.css'
import '@fontsource/be-vietnam-pro/600.css'
import '@fontsource/be-vietnam-pro/700.css'
import '@fontsource/jetbrains-mono/500.css'
import '@fontsource/jetbrains-mono/600.css'
import '@fontsource-variable/newsreader'
import './globals.css'
import './radar/desk.css'

export const metadata: Metadata = {
  title: { default: 'FinCopilot AI', template: '%s · FinCopilot AI' },
  description: 'Trợ lý tài chính, bảng tin thị trường và giám định rủi ro.',
  appleWebApp: { capable: true, title: 'FinCopilot', statusBarStyle: 'default' },
  formatDetection: { telephone: false },
  icons: { apple: '/icons/apple-touch-icon.png' },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: lightThemeColor },
    { media: darkPreference, color: darkThemeColor },
  ],
}

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="vi" suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="light dark" />
        <meta name="theme-color" content={lightThemeColor} data-fincopilot-theme-color="true" suppressHydrationWarning />
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body className="font-sans antialiased">
        <ThemeMotionProvider>
          <QueryProvider>
            <AppShell>{children}</AppShell>
          </QueryProvider>
        </ThemeMotionProvider>
      </body>
    </html>
  )
}
