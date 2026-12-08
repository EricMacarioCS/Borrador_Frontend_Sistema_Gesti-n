import { describe, expect, it } from 'vitest'
import type { ScreeningItem } from '@/domain/models'
import { draftBusy, draftCount, loadDraft, loadDraftDays, saveDraft, saveDraftDays, type DraftEntry } from './screeningDraft'

const item = (date: string, startTime: string, roomId = 'r1'): ScreeningItem =>
  ({ movieId: 'm1', complexId: 'c1', roomId, date, startTime, projection: '2d', language: 'es' })
const entry = (items: ScreeningItem[], durationMinutes = 120): DraftEntry =>
  ({ id: 'e1', movieId: 'm1', movieTitle: 'Película', durationMinutes, items, editor: null })

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    data
  }
}

describe('borrador de funciones', () => {
  it('se guarda y se vuelve a leer; vacío, se borra', () => {
    const storage = memoryStorage()
    saveDraft('k', [entry([item('2026-12-08', '10:00')])], storage)
    expect(loadDraft('k', '2026-12-07', storage)).toHaveLength(1)
    saveDraft('k', [], storage)
    expect(storage.data.has('k')).toBe(false)
  })

  it('al leer quita los días que ya pasaron y las películas que se quedan sin funciones', () => {
    const storage = memoryStorage()
    saveDraft('k', [
      entry([item('2026-12-06', '10:00'), item('2026-12-08', '10:00')]),
      { ...entry([item('2026-12-05', '10:00')]), id: 'e2' }
    ], storage)
    const loaded = loadDraft('k', '2026-12-07', storage)
    expect(loaded.map(e => e.id)).toEqual(['e1'])
    expect(loaded[0]!.items.map(i => i.date)).toEqual(['2026-12-08'])
  })

  it('si lo guardado está dañado, empieza vacío', () => {
    const storage = memoryStorage()
    storage.setItem('k', '{no es json')
    expect(loadDraft('k', '2026-12-07', storage)).toEqual([])
    storage.setItem('k', JSON.stringify([{ id: 'x' }, entry([{ roomId: 'r1' } as ScreeningItem])]))
    expect(draftCount(loadDraft('k', '2026-12-07', storage))).toBe(0)
  })

  it('ocupa su sala con limpieza, también lo que pasa de medianoche desde el día anterior', () => {
    const entries = [entry([item('2026-12-08', '10:00'), item('2026-12-07', '23:00', 'r2')])]
    expect(draftBusy(entries, '2026-12-08', 20)).toEqual([
      { roomId: 'r1', start: 600, end: 740 },
      { roomId: 'r2', start: -60, end: 80 }
    ])
    expect(draftBusy(entries, '2026-12-09', 20)).toEqual([])
  })
})

describe('días del borrador', () => {
  it('se recuerdan y se olvidan los que ya pasaron', () => {
    const storage = memoryStorage()
    saveDraftDays('k', { date: '2026-12-06', days: ['2026-12-06', '2026-12-08', '2026-12-09'] }, storage)
    expect(loadDraftDays('k', '2026-12-07', storage)).toEqual({ date: '2026-12-08', days: ['2026-12-08', '2026-12-09'] })
    expect(loadDraftDays('k', '2026-12-10', storage)).toBeNull()
    saveDraftDays('k', null, storage)
    expect(loadDraftDays('k', '2026-12-07', storage)).toBeNull()
  })
})
