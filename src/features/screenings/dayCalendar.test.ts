import { describe, expect, it } from 'vitest'
import { blocksFor, clock, freeGaps, moveProblem, snap, visibleRange } from './dayCalendar'
import type { Screening } from '@/domain/models'

const label = { code: 'x', name: 'x' }
const screening = (id: string, startTime: string, endTime: string, extra: Partial<Screening> = {}): Screening => ({
  id, version: 1, movieId: 'm1', movieTitle: 'Película', complexId: 'c1', roomId: 'r1', roomNumber: 1,
  roomType: label, projection: label, language: label, date: '2026-12-03', startTime, endTime,
  endsNextDay: false, isPresale: false, active: true, hasTicketsSold: false, ...extra
})

describe('calendario del día', () => {
  it('ordena los bloques de la sala y suma la limpieza', () => {
    const blocks = blocksFor('r1', [
      screening('b', '15:00', '17:00'),
      screening('a', '11:00', '13:00'),
      screening('otra-sala', '11:00', '13:00', { roomId: 'r2' }),
      screening('otro-dia', '11:00', '13:00', { date: '2026-12-04' })
    ], '2026-12-03', 20)
    expect(blocks.map(b => b.screening.id)).toEqual(['a', 'b'])
    expect(blocks[0]).toMatchObject({ start: 660, end: 780, cleanEnd: 800 })
  })

  it('una función que pasa de la medianoche sigue contando en el mismo día', () => {
    const [late] = blocksFor('r1', [screening('n', '23:30', '01:45', { endsNextDay: true })], '2026-12-03', 20)
    expect(late).toMatchObject({ start: 1410, end: 1545, cleanEnd: 1565 })
    expect(visibleRange([late!])).toEqual({ start: 600, end: 1620 })
    expect(clock(1545)).toBe('01:45 (+1)')
  })

  it('la función del día anterior que pasa de la medianoche ocupa la sala de madrugada', () => {
    const blocks = blocksFor('r1', [
      screening('anoche', '23:30', '01:45', { date: '2026-12-02', endsNextDay: true }),
      screening('temprano', '21:00', '23:00', { date: '2026-12-02' }),
      screening('hoy', '11:00', '13:00')
    ], '2026-12-03', 20)
    expect(blocks.map(b => b.screening.id)).toEqual(['anoche', 'hoy'])
    expect(blocks[0]).toMatchObject({ start: -30, end: 105, cleanEnd: 125, carried: true })
    // Sin funciones de madrugada, el rango no se estira hasta la medianoche.
    expect(visibleRange(blocks)).toEqual({ start: 600, end: 1560 })
    const withEarly = [...blocks, ...blocksFor('r1', [screening('madrugada', '01:00', '03:00')], '2026-12-03', 20)]
    expect(visibleRange(withEarly).start).toBe(0)
  })

  it('el rango se amplía si hay funciones antes de las 10:00', () => {
    const blocks = blocksFor('r1', [screening('t', '09:15', '11:00')], '2026-12-03', 20)
    expect(visibleRange(blocks)).toEqual({ start: 540, end: 1560 })
  })

  it('los huecos libres respetan la limpieza e ignoran las inactivas', () => {
    const blocks = blocksFor('r1', [
      screening('a', '11:00', '13:00'),
      screening('inactiva', '14:00', '16:00', { active: false }),
      screening('b', '18:00', '20:00')
    ], '2026-12-03', 20)
    expect(freeGaps(blocks, { start: 600, end: 1560 })).toEqual([
      { start: 600, end: 660 }, { start: 800, end: 1080 }, { start: 1220, end: 1560 }
    ])
  })
})

describe('mover una función arrastrándola', () => {
  const base = { length: 150, movingId: 'a', earliest: -1, projects: true, roomNumber: 3, projectionName: '3D' }
  const occupied = [{ id: 'b', start: 18 * 60, cleanEnd: 20 * 60 + 20, title: 'Otra' }, { id: 'a', start: 12 * 60, cleanEnd: 14 * 60 + 30, title: 'Ella misma' }]

  it('redondea a 5 minutos', () => {
    expect(snap(12 * 60 + 2)).toBe(12 * 60)
    expect(snap(12 * 60 + 3)).toBe(12 * 60 + 5)
  })

  it('cabe en un hueco y no choca consigo misma', () => {
    expect(moveProblem({ ...base, start: 12 * 60 + 30, occupied })).toBeNull()
    expect(moveProblem({ ...base, start: 15 * 60 + 30, occupied })).toBeNull()
  })

  it('no puede pisar otra función ni su limpieza', () => {
    expect(moveProblem({ ...base, start: 16 * 60, occupied })).toMatch(/Choca con Otra/)
    expect(moveProblem({ ...base, start: 20 * 60 + 10, occupied })).toMatch(/Choca con Otra/)
    expect(moveProblem({ ...base, start: 20 * 60 + 20, occupied })).toBeNull()
  })

  it('respeta el formato de la sala, el día y la hora actual', () => {
    expect(moveProblem({ ...base, start: 13 * 60, occupied, projects: false })).toMatch(/no proyecta en 3D/)
    expect(moveProblem({ ...base, start: 1440, occupied: [] })).toMatch(/mismo día/)
    expect(moveProblem({ ...base, start: 13 * 60, occupied: [], earliest: 13 * 60 })).toMatch(/ya pasó/)
  })
})
