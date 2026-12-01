export const radarInterestsKey = 'fincopilot.radar.interests'
export const radarInterestsEvent = 'fincopilot:radar-interests'

type RadarInterests = {
  ownerId?: string; enabled?: boolean; topics?: string[]; includeProfileGoal?: boolean;
  includeSurveyTopics?: boolean; includeForensicHistory?: boolean; includeLoans?: boolean; includeMemory?: boolean
}

export function subscribeToRadarInterests(notify: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === radarInterestsKey || event.key === null) notify()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(radarInterestsEvent, notify)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(radarInterestsEvent, notify)
  }
}

export const emptyRadarInterests = () => ''

export function radarInterestsSnapshot() {
  try {
    return localStorage.getItem(radarInterestsKey) ?? ''
  } catch {
    return ''
  }
}

export function readRadarInterests(snapshot: string, ownerId?: string): RadarInterests {
  try {
    const saved = JSON.parse(snapshot) as RadarInterests | null
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {}
    if (saved.ownerId === ownerId) return saved
    return { enabled: saved.enabled, topics: saved.topics }
  } catch {
    return {}
  }
}

export function saveRadarInterests(ownerId: string | undefined, changes: RadarInterests) {
  try {
    const saved = readRadarInterests(radarInterestsSnapshot(), ownerId)
    localStorage.setItem(radarInterestsKey, JSON.stringify({ ...saved, ...changes, ownerId }))
    window.dispatchEvent(new Event(radarInterestsEvent))
  } catch { /* A blocked storage write leaves all current consent unchanged. */ }
}

export function spotlightConsentQuery(snapshot: string, ownerId?: string) {
  const saved = readRadarInterests(snapshot, ownerId)
  if (!ownerId || saved.enabled !== true || saved.ownerId !== ownerId) return ''
  const query = new URLSearchParams({ personalize: '1', viewer: ownerId })
  for (const key of ['includeProfileGoal', 'includeLoans', 'includeMemory'] as const) {
    if (saved[key] === true) query.set(key, '1')
  }
  return '?' + query.toString()
}
