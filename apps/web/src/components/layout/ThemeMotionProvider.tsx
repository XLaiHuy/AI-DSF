'use client'

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { darkPreference, motionKey, motionPreference, syncThemeColor, themeKey } from '@/lib/theme-preferences'

type Theme = 'light' | 'dark'
type Preferences = { theme?: Theme; motion: boolean; darkSystem: boolean; reduceSystem: boolean }
const defaults: Preferences = { motion: true, darkSystem: false, reduceSystem: false }

const ThemeMotionContext = createContext({
  theme: 'light' as Theme, motionEnabled: true, reducedMotion: false,
  toggleTheme: () => {}, toggleMotion: () => {},
})

function read(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}

function persist(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* Apply the choice for this visit. */ }
}

export function ThemeMotionProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState(defaults)
  const switchingFrame = useRef<number | null>(null)
  const theme = preferences.theme ?? (preferences.darkSystem ? 'dark' : 'light')
  const reducedMotion = !preferences.motion || preferences.reduceSystem

  useEffect(() => {
    const systemTheme = matchMedia(darkPreference)
    const systemMotion = matchMedia(motionPreference)
    const updateSystem = () => setPreferences(current => ({
      ...current, darkSystem: systemTheme.matches, reduceSystem: systemMotion.matches,
    }))
    const restore = () => {
      const theme = read(themeKey)
      setPreferences({
        theme: theme === 'light' || theme === 'dark' ? theme : undefined,
        motion: read(motionKey) !== 'off', darkSystem: systemTheme.matches, reduceSystem: systemMotion.matches,
      })
    }
    restore()
    systemTheme.addEventListener('change', updateSystem)
    systemMotion.addEventListener('change', updateSystem)
    window.addEventListener('storage', restore)
    return () => {
      if (switchingFrame.current !== null) cancelAnimationFrame(switchingFrame.current)
      delete document.documentElement.dataset.themeSwitching
      systemTheme.removeEventListener('change', updateSystem)
      systemMotion.removeEventListener('change', updateSystem)
      window.removeEventListener('storage', restore)
    }
  }, [])

  useEffect(() => {
    document.body.classList.toggle('no-motion', reducedMotion)
  }, [reducedMotion])
  useEffect(() => {
    // The head script owns the initial paint. The first client render uses server defaults.
    if (preferences === defaults) return
    document.documentElement.dataset.theme = theme
    document.documentElement.style.colorScheme = theme
    document.documentElement.dataset.motion = reducedMotion ? 'off' : 'on'
    syncThemeColor(theme)
  }, [preferences, theme, reducedMotion])

  function toggleTheme() {
    const root = document.documentElement
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark'
    persist(themeKey, next)
    if (switchingFrame.current !== null) cancelAnimationFrame(switchingFrame.current)
    root.dataset.themeSwitching = 'true'
    root.dataset.theme = next
    root.style.colorScheme = next
    syncThemeColor(next)
    void root.offsetHeight
    switchingFrame.current = requestAnimationFrame(() => {
      switchingFrame.current = null
      delete root.dataset.themeSwitching
    })
    setPreferences(current => ({ ...current, theme: next }))
  }

  function toggleMotion() {
    const next = !preferences.motion
    persist(motionKey, next ? 'on' : 'off')
    setPreferences(current => ({ ...current, motion: next }))
  }

  return <ThemeMotionContext value={{ theme, motionEnabled: preferences.motion, reducedMotion, toggleTheme, toggleMotion }}>
    {children}
  </ThemeMotionContext>
}

export const useThemeMotion = () => useContext(ThemeMotionContext)
