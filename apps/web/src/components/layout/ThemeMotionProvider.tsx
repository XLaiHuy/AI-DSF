'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { darkPreference, motionKey, motionPreference, themeKey } from '@/lib/theme-preferences'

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
    document.documentElement.dataset.motion = reducedMotion ? 'off' : 'on'
  }, [preferences, theme, reducedMotion])

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark'
    persist(themeKey, next)
    document.documentElement.dataset.themeSwitching = 'true'
    document.documentElement.dataset.theme = next
    void document.documentElement.offsetHeight
    requestAnimationFrame(() => { delete document.documentElement.dataset.themeSwitching })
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
