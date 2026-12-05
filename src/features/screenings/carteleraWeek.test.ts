import { describe, expect, it } from 'vitest'
import { dayLetter, fillTimes, weekDates, weekStart } from './carteleraWeek'

describe('semana de cartelera', () => {
  it('empieza en jueves y termina en miércoles', () => {
    // 1 de diciembre de 2026 es martes: su semana empezó el jueves 26 de noviembre.
    expect(weekStart('2026-12-01')).toBe('2026-11-26')
    expect(weekStart('2026-11-26')).toBe('2026-11-26')
    expect(weekStart('2026-12-02')).toBe('2026-11-26')
    expect(weekStart('2026-12-03')).toBe('2026-12-03')
    const days = weekDates('2026-12-03')
    expect(days).toHaveLength(7)
    expect(days.map(dayLetter).join('')).toBe('JVSDLMM')
    expect(days.at(-1)).toBe('2026-12-09')
  })
})

describe('horarios automáticos', () => {
  it('encadena funciones con limpieza y redondea a cinco minutos', () => {
    // 95 + 20 = 115 minutos entre inicios.
    expect(fillTimes('11:00', '22:30', 95, 20)).toEqual(['11:00', '12:55', '14:50', '16:45', '18:40', '20:35', '22:30'])
    // 122 + 20 = 142 → 13:22 se redondea a 13:25.
    expect(fillTimes('11:00', '16:00', 122, 20)).toEqual(['11:00', '13:25', '15:50'])
  })

  it('no pasa de la última hora ni de la medianoche', () => {
    expect(fillTimes('22:00', '21:00', 90, 20)).toEqual([])
    expect(fillTimes('22:00', '23:59', 90, 20)).toEqual(['22:00', '23:50'])
  })
})
