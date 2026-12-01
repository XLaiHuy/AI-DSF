import { randomUUID } from 'node:crypto'

export function liveApiCookie(baseURL: string | undefined) {
  if (!baseURL) throw new Error('The live API fixtures need the Playwright base URL.')
  return { name: 'fincopilot_e2e_mode', value: 'phase-two.' + randomUUID().replaceAll('-', ''), url: baseURL }
}
