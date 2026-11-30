import { describe, expect, it } from 'vitest'
import { agentMemoryCases } from './agent-memory-eval'

describe('Offline agent and memory audit cases', () => {
  it.each(agentMemoryCases)('$id · $label', async ({ expected, check }) => {
    expect(await check()).toEqual(expected)
  })
})
