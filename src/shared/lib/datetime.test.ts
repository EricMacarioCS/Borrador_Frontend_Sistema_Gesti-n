import { describe, expect, it } from 'vitest'
import { timeAgo } from './datetime'

describe('timeAgo', () => {
  const now = new Date('2026-12-05T18:00:00Z')
  const before = (minutes: number) => new Date(now.getTime() - minutes * 60_000)

  it('dice hace cuánto pasó, en palabras', () => {
    expect(timeAgo(before(0), now)).toBe('hace un momento')
    expect(timeAgo(before(5), now)).toBe('hace 5 min')
    expect(timeAgo(before(180), now)).toBe('hace 3 h')
    expect(timeAgo(before(30 * 60), now)).toBe('ayer')
    expect(timeAgo(before(5 * 24 * 60), now)).toMatch(/30 de nov/)
  })
})
