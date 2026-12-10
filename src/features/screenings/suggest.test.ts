import { describe, expect, it } from 'vitest'
import { clashes, freeRoom, suggest, type SuggestRoom } from './suggest'

const rooms: SuggestRoom[] = [
  { id: 'r1', number: 1, type: 'traditional', projections: ['2d'] },
  { id: 'r2', number: 2, type: 'traditional', projections: ['2d', '3d'] },
  { id: 'r3', number: 3, type: 'macro-xe', projections: ['2d', '3d'] }
]
const base = { rooms, busy: [], durationMinutes: 100, cleaningMinutes: 20, first: 600, last: 1410 }
const noOverlap = (placements: { roomId: string; start: number }[]) =>
  placements.every((a, i) => placements.every((b, j) => i === j || a.roomId !== b.roomId || a.start + 120 <= b.start || b.start + 120 <= a.start))

describe('bloque sugerido', () => {
  it('reparte las funciones a lo largo del día, en salas compatibles y sin encimarse', () => {
    const { placements, unplaced } = suggest({ ...base, versions: [{ id: 'v', roomType: 'traditional', projection: '2d', count: 3 }] })
    expect(unplaced).toEqual({})
    expect(placements).toHaveLength(3)
    expect(placements.every(p => ['r1', 'r2'].includes(p.roomId))).toBe(true)
    expect(placements.every(p => p.start % 5 === 0 && p.start >= 600 && p.start <= 1410)).toBe(true)
    // Separadas: no todas en la mañana.
    expect(placements.at(-1)!.start - placements[0]!.start).toBeGreaterThan(300)
    expect(noOverlap(placements)).toBe(true)
  })

  it('respeta lo ya programado y la limpieza', () => {
    const busy = [{ roomId: 'r3', start: 600, end: 1440 }]
    const { placements, unplaced } = suggest({ ...base, busy, versions: [{ id: 'xe', roomType: 'macro-xe', projection: '3d', count: 1 }] })
    expect(placements).toEqual([])
    expect(unplaced).toEqual({ xe: 1 })
  })

  it('si no caben separadas, van una tras otra y lo que sobra se reporta', () => {
    // 600 a 1410 con 120 por función: 7 por sala y 14 en las dos salas tradicionales.
    const { placements, unplaced } = suggest({ ...base, versions: [{ id: 'v', roomType: 'traditional', projection: '2d', count: 16 }] })
    expect(placements).toHaveLength(14)
    expect(unplaced).toEqual({ v: 2 })
    expect(noOverlap(placements)).toBe(true)
  })

  it('si repartidas a lo largo del día no caben todas, las acomoda juntas antes de rendirse', () => {
    // Una sala ocupada de 14:00 a 16:40. Caben 6: dos en la mañana (10:00 y 12:00) y cuatro en la tarde.
    // Separadas a lo largo del día, la primera quedaba a las 10:10 y la segunda ya no cabía antes de las 14:00.
    const one = [rooms[0]!]
    const busy = [{ roomId: 'r1', start: 840, end: 1000 }]
    const { placements, unplaced } = suggest({ ...base, rooms: one, busy, versions: [{ id: 'v', roomType: 'traditional', projection: '2d', count: 6 }] })
    expect(unplaced).toEqual({})
    expect(placements).toHaveLength(6)
    expect(clashes(placements.map((p, i) => ({ id: String(i), ...p })), busy, 100, 20).size).toBe(0)
  })

  it('varias versiones comparten salas sin encimarse; primero la que tiene menos salas', () => {
    const { placements, unplaced } = suggest({
      ...base,
      versions: [
        { id: 'es', roomType: 'traditional', projection: '2d', count: 4 },
        { id: '3d', roomType: 'traditional', projection: '3d', count: 2 }
      ]
    })
    expect(unplaced).toEqual({})
    expect(placements.filter(p => p.versionId === '3d').every(p => p.roomId === 'r2')).toBe(true)
    expect(noOverlap(placements)).toBe(true)
  })

  it('una versión sin salas compatibles no se acomoda', () => {
    const { unplaced } = suggest({ ...base, versions: [{ id: 'imax', roomType: 'imax', projection: '2d', count: 2 }] })
    expect(unplaced).toEqual({ imax: 2 })
  })
})

describe('choques al editar a mano', () => {
  it('marca la que choca con lo programado o con otra del plan', () => {
    const bad = clashes([
      { id: 'a', roomId: 'r1', start: 600 },
      { id: 'b', roomId: 'r1', start: 660 },
      { id: 'c', roomId: 'r2', start: 900 },
      { id: 'd', roomId: 'r1', start: 720 }
    ], [{ roomId: 'r2', start: 880, end: 1000 }], 100, 20)
    expect([...bad].sort()).toEqual(['b', 'c'])
  })
})

describe('sala libre al cambiar la hora', () => {
  it('se queda en su sala si cabe; si choca, pasa a otra compatible; si no hay, null', () => {
    const matching = rooms.slice(0, 2)
    const others = [{ roomId: 'r1', start: 600 }]
    expect(freeRoom(matching, 'r1', 900, others, [], 100, 20)).toBe('r1')
    expect(freeRoom(matching, 'r1', 650, others, [], 100, 20)).toBe('r2')
    expect(freeRoom(matching, 'r1', 650, others, [{ roomId: 'r2', start: 600, end: 800 }], 100, 20)).toBeNull()
  })

  it('una función inactiva no ocupa la sala, pero su hora de inicio no se repite en esa sala', () => {
    // Retirada a las 10:00 en la sala 1: { start === end } aparta solo ese instante (uq_funcion_logica).
    const taken = [{ roomId: 'r1', start: 600, end: 600 }]
    const matching = rooms.slice(0, 2)
    expect(freeRoom(matching, 'r1', 600, [], taken, 100, 20)).toBe('r2')
    expect(freeRoom(matching, 'r1', 605, [], taken, 100, 20)).toBe('r1')
    expect(clashes([{ id: 'a', roomId: 'r1', start: 600 }], taken, 100, 20)).toEqual(new Set(['a']))
    expect(clashes([{ id: 'a', roomId: 'r1', start: 540 }], taken, 100, 20).size).toBe(0)
  })
})
