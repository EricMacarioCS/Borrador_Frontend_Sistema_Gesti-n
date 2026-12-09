import { describe, expect, it } from 'vitest'
import type { SalesFigures } from '@/domain/models'
import {
  advanceRows, averageTicketPrice, bucketDays, cartConversion, peakHour, categoryMix, change, formatPercent, heatStep, heatmap, memberSplit, peakSlots, productMix, rangeEnding,
  spendPerBuyer, ticketsPerSale, weekStart
} from './statsMath'

const figures = (revenueCents: number): SalesFigures => ({
  sales: 1, tickets: 2, concessionUnits: 0, revenueCents, ticketRevenueCents: revenueCents, concessionsCents: 0, serviceFeesCents: 0, otherCents: 0, discountCents: 0, extraChargesCents: 0, refundsCents: 0
})
const occ = (sold: number, seats: number) => ({ screenings: 1, seats, sold, revenueCents: 0, empty: sold ? 0 : 1 })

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

  it('precio del boleto, boletos por compra y gasto por persona; sin base no se inventa', () => {
    const f = { ...figures(30_000), sales: 2, tickets: 5, ticketRevenueCents: 25_000 }
    expect(averageTicketPrice(f)).toBe(5_000)
    expect(ticketsPerSale(f)).toBe(2.5)
    expect(averageTicketPrice({ ...f, tickets: 0 })).toBe(0)
    const customers = { buyers: 3, buyersRevenueCents: 10_000, returningBuyers: 1, memberSales: 1, memberRevenueCents: 12_000 }
    expect(spendPerBuyer(customers)).toBe(3_333)
    expect(spendPerBuyer({ ...customers, buyers: 0 })).toBe(0)
  })

  it('socios contra el resto: el resto es lo que no hicieron los socios', () => {
    const split = memberSplit({ memberSales: 1, memberRevenueCents: 12_000, memberTickets: 3, otherSales: 3, otherRevenueCents: 18_000, otherTickets: 6 })
    expect(split.members).toEqual({ sales: 1, cents: 12_000, average: 12_000, ticketsPerSale: 3 })
    expect(split.others).toEqual({ sales: 3, cents: 18_000, average: 6_000, ticketsPerSale: 2 })
    expect(memberSplit({ memberSales: 0, memberRevenueCents: 0, memberTickets: 0, otherSales: 0, otherRevenueCents: 0, otherTickets: 0 }).members.average).toBe(0)
  })

  it('horas de compra: la hora pico y la conversión de carritos', () => {
    const hours = Array.from({ length: 24 }, (_, h) => (h === 19 ? 9 : h === 2 ? 1 : h === 13 ? 4 : 0))
    expect(peakHour(hours)).toBe(19)
    expect(peakHour(Array<number>(24).fill(0))).toBeNull()
    expect(cartConversion({ created: 10, converted: 2, abandoned: 6, open: 2 })).toBe(0.25)
    expect(cartConversion({ created: 1, converted: 0, abandoned: 0, open: 1 })).toBeNull()
  })

  it('anticipación en orden de lectura y dulcería agrupada por categoría', () => {
    expect(advanceRows({ sameDay: 1, upToTwoDays: 2, upToSixDays: 3, weekOrMore: 4 }).map(r => r.tickets)).toEqual([1, 2, 3, 4])
    const product = (category: string, units: number, revenueCents: number) => ({ id: category + units, name: 'x', category, isCombo: false, units, revenueCents })
    expect(categoryMix([product('Dulces', 2, 100), product('Bebidas', 1, 500), product('Dulces', 3, 300), product('', 1, 50)])).toEqual([
      { name: 'Bebidas', units: 1, cents: 500 }, { name: 'Dulces', units: 5, cents: 400 }, { name: 'Sin categoría', units: 1, cents: 50 }
    ])
  })

  it('los horarios más llenos piden al menos dos funciones, salvo que no alcance', () => {
    const slot = (hour: number, sold: number, screenings: number) => ({ weekday: 6, hour, figures: { ...occ(sold, 100), screenings } })
    const slots = [slot(12, 100, 1), slot(18, 60, 3), slot(20, 80, 2), slot(22, 40, 2)]
    expect(peakSlots(slots).map(s => s.hour)).toEqual([20, 18, 22])
    expect(peakSlots([slot(12, 100, 1)]).map(s => s.hour)).toEqual([12])
  })
})
