import { useEffect, useRef } from 'react'
import { useThemeMotion } from '@/components/layout/ThemeMotionProvider'

export function useSurveyResultScroll<T>(result: T | undefined) {
  const { reducedMotion } = useThemeMotion()
  const resultsRef = useRef<HTMLDivElement>(null)
  const submittedResult = useRef<T>(null)

  useEffect(() => {
    const submitted = submittedResult.current
    if (!submitted) return
    submittedResult.current = null
    if (result === submitted && window.matchMedia('(max-width: 1020px)').matches) {
      resultsRef.current?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' })
    }
  }, [result, reducedMotion])

  return { resultsRef, submittedResult }
}
