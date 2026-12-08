import { describe, expect, it } from 'vitest'
import type { SalesFigures } from '@/domain/models'
import { bucketDays, change, formatPercent, heatStep, heatmap, productMix, rangeEnding, weekStart } from './statsMath'

const figures = (revenueCents: number): SalesFigures => ({
  sales: 1, tickets: 2, concessionUnits: 0, revenueCents, ticketRevenueCents: revenueCents, concessionsCents: 0, serviceFeesCents: 0, otherCents: 0
})
const occ = (sold: number, seats: number) => ({ screenings: 1, seats, sold, revenueCents: 0 })

describe('estadísticas', () => {
  it('los rangos rápidos terminan hoy e incluyen el día de hoy', () => {
    expect(rangeEnding('2026-12-07', 7)).toEqual({ from: '2026-12-01', to: '2026-12-07' })
    expect(rangeEnding('2026-12-07', 1)).toEqual({ from: '2026-12-07', to: '2026-12-07' })
  })

  it('sin periodo anterior no hay porcentaje de cambio', () => {
    expect(change(150, 100)).toBeCloseTo(0.5)
    expect(change(10, 0)).toBeNull()
  })

  it('más de 62 días se agrupa por semana de lunes a domingo', () => {
    expect(weekStart('2026-12-07')).toBe('2026-12-07')
    expect(weekStart('2026-12-13')).toBe('2026-12-07')
    const short = bucketDays([{ date: '2026-12-01', figures: figures(100) }])
    expect(short.unit).toBe('day')
    const daily = Array.from({ length: 70 }, (_, i) => ({ date: new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10), figures: figures(100) }))
    const long = bucketDays(daily)
    expect(long.unit).toBe('week')
    expect(long.buckets.reduce((sum, b) => sum + b.figures.revenueCents, 0)).toBe(7000)
    expect(long.buckets[0]).toMatchObject({ key: '2026-09-28', from: '2026-10-01', to: '2026-10-04' })
  })

  it('la cuadrícula llena las horas intermedias y escala contra el máximo', () => {
    const grid = heatmap([{ weekday: 1, hour: 12, figures: occ(10, 100) }, { weekday: 5, hour: 15, figures: occ(50, 100) }])
    expect(grid.hours).toEqual([12, 13, 14, 15])
    expect(grid.max).toBeCloseTo(0.5)
    expect(heatStep(0, grid.max)).toBe(0)
    expect(heatStep(0.5, grid.max)).toBe(6)
    expect(heatStep(0.01, grid.max)).toBe(1)
    const late = heatmap([{ weekday: 6, hour: 22, figures: occ(1, 10) }, { weekday: 6, hour: 0, figures: occ(1, 10) }])
    expect(late.hours).toEqual([22, 23, 0])
  })

  it('separa combos de productos sueltos', () => {
    const mix = productMix([
      { id: '1', name: 'Combo', category: '', isCombo: true, units: 3, revenueCents: 30000 },
      { id: '2', name: 'Agua', category: '', isCombo: false, units: 5, revenueCents: 10000 }
    ])
    expect(mix).toEqual({ combos: { units: 3, cents: 30000 }, singles: { units: 5, cents: 10000 } })
  })

  it('los porcentajes chicos no se redondean a cero', () => {
    expect(formatPercent(0.004)).toBe('0.4 %')
    expect(formatPercent(0.1234)).toBe('12.3 %')
    expect(formatPercent(null)).toBe('—')
  })
})
