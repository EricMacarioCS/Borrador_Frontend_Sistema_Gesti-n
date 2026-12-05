import { describe, expect, it } from 'vitest'
import type { Screening } from '@/domain/models'
import { roomAvailability } from './availability'

const label = { code: 'x', name: 'x' }
const screening = (changes: Partial<Screening>): Screening => ({
  id: '1', version: 1, movieId: '1', movieTitle: 'Existente', complexId: '1', roomId: '10', roomNumber: 1,
  roomType: label, projection: label, language: label, date: '2026-12-01', startTime: '18:00', endTime: '20:00',
  endsNextDay: false, isPresale: false, active: true, hasTicketsSold: false, ...changes
})

describe('roomAvailability', () => {
  it('marca ocupado un horario que se traslapa, contando la limpieza', () => {
    const result = roomAvailability('10', [screening({})], ['2026-12-01'], ['16:00', '20:10', '20:20'], 100, 20)
    // 16:00 + 100 + 20 = 18:00: justo cabe. 20:10 cae en la limpieza de la existente. 20:20 ya está libre.
    expect(result.clashes.map(c => c.time)).toEqual(['20:10'])
    expect(result).toMatchObject({ free: 2, total: 3 })
  })

  it('ignora otras salas y funciones inactivas', () => {
    const booked = [screening({ roomId: '11' }), screening({ active: false })]
    expect(roomAvailability('10', booked, ['2026-12-01'], ['18:30'], 100, 20).clashes).toEqual([])
  })

  it('detecta una función de la noche anterior que termina pasada la medianoche', () => {
    const late = screening({ date: '2026-11-30', startTime: '23:00', endTime: '01:00', endsNextDay: true })
    const result = roomAvailability('10', [late], ['2026-12-01'], ['01:10', '01:30'], 90, 20)
    expect(result.clashes.map(c => c.time)).toEqual(['01:10'])
  })
})
