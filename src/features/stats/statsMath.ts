/**
 * Cálculos de la pantalla de estadísticas. El servidor manda totales; aquí solo se derivan proporciones,
 * comparaciones y agrupaciones para dibujar.
 */
import type { ClubStats, Occupancy, SalesFigures, Stats } from '@/domain/models'
import { addDays } from '@/shared/lib/datetime'

/** Rangos rápidos: terminan hoy. */
export const RANGES = [
  { days: 1, label: 'Hoy' },
  { days: 7, label: '7 días' },
  { days: 30, label: '30 días' },
  { days: 90, label: '90 días' }
] as const

export const rangeEnding = (today: string, days: number) => ({ from: addDays(today, -(days - 1)), to: today })

export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
}

/** Proporción 0–1; `null` si no hay base (no se inventa un 0 %). */
export const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : null)

export const occupancy = (o: Occupancy) => ratio(o.sold, o.seats)

/** Cambio contra el periodo anterior. `null` si antes no hubo nada con qué comparar. */
export function change(current: number, previous: number): number | null {
  if (previous === 0) return null
  return (current - previous) / previous
}

/** Venta promedio y dulcería por boleto, en centavos enteros. */
export const averageSale = (f: SalesFigures) => (f.sales ? Math.round(f.revenueCents / f.sales) : 0)
export const concessionsPerTicket = (f: SalesFigures) => (f.tickets ? Math.round(f.concessionsCents / f.tickets) : 0)

/** Precio promedio de un boleto (sin cargos ni dulcería) y boletos por compra. */
export const averageTicketPrice = (f: SalesFigures) => (f.tickets ? Math.round(f.ticketRevenueCents / f.tickets) : 0)
export const ticketsPerSale = (f: SalesFigures) => (f.sales ? f.tickets / f.sales : 0)

/** Gasto promedio por persona: lo que gastaron los compradores identificados entre cuántos son. */
export const spendPerBuyer = (c: Stats['customers']) => (c.buyers ? Math.round(c.buyersRevenueCents / c.buyers) : 0)

/** Socios del Club contra el resto: cuántas ventas, cuánto gasta cada uno por compra y cuántos boletos lleva. */
export function memberSplit(s: ClubStats['sales']) {
  const side = (sales: number, cents: number, tickets: number) => ({
    sales, cents, average: sales ? Math.round(cents / sales) : 0, ticketsPerSale: sales ? tickets / sales : 0
  })
  return { members: side(s.memberSales, s.memberRevenueCents, s.memberTickets), others: side(s.otherSales, s.otherRevenueCents, s.otherTickets) }
}

/** La hora con más ventas (la primera si empatan); `null` si no hubo ventas. */
export function peakHour(hours: number[]) {
  const max = Math.max(0, ...hours)
  return max > 0 ? hours.indexOf(max) : null
}

/** Conversión de los carritos de la página: los que siguen abiertos aún no se deciden y no cuentan. */
export const cartConversion = (c: Stats['carts']) => ratio(c.converted, c.converted + c.abandoned)

/** Boletos por anticipación de compra, en el orden en que se leen. */
export function advanceRows(a: Stats['advance']) {
  return [
    { key: 'same', label: 'El mismo día', tickets: a.sameDay },
    { key: 'two', label: '1 a 2 días antes', tickets: a.upToTwoDays },
    { key: 'six', label: '3 a 6 días antes', tickets: a.upToSixDays },
    { key: 'week', label: 'Una semana o más', tickets: a.weekOrMore }
  ] as const
}

/** Dulcería por categoría, de mayor a menor ingreso. */
export function categoryMix(products: Stats['products']) {
  const groups = new Map<string, { units: number; cents: number }>()
  for (const p of products) {
    const key = p.category || 'Sin categoría'
    const current = groups.get(key) ?? { units: 0, cents: 0 }
    current.units += p.units
    current.cents += p.revenueCents
    groups.set(key, current)
  }
  return [...groups].map(([name, g]) => ({ name, ...g })).sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name, 'es'))
}

/** Los horarios (día y hora) más llenos, con al menos `minScreenings` funciones para que no gane uno con una sola función llena. */
export function peakSlots(slots: Stats['slots'], count = 3, minScreenings = 2) {
  const eligible = slots.filter(s => s.figures.screenings >= minScreenings && s.figures.seats > 0)
  const pool = eligible.length >= count ? eligible : slots.filter(s => s.figures.seats > 0)
  return [...pool].sort((a, b) => (occupancy(b.figures) ?? 0) - (occupancy(a.figures) ?? 0) || b.figures.sold - a.figures.sold).slice(0, count)
}

/**
 * Las partes del ingreso antes de descuentos y reembolsos, en el orden de la gráfica. «Cargos y otros» junta el cargo en
 * línea, los lentes 3D y lo demás. Las partes suman el ingreso más `discountCents` y `refundsCents` (ver `grossCents`).
 */
export function revenueParts(f: SalesFigures) {
  return [
    { key: 'tickets', label: 'Boletos', cents: f.ticketRevenueCents },
    { key: 'concessions', label: 'Dulcería', cents: f.concessionsCents },
    { key: 'fees', label: 'Cargos y otros', cents: f.serviceFeesCents + f.extraChargesCents + f.otherCents }
  ] as const
}

/** Lo vendido antes de restar promociones y reembolsos: lo que suman las partes. */
export const grossCents = (f: SalesFigures) => f.revenueCents + f.discountCents + f.refundsCents

export interface DayBucket {
  key: string
  /** Primer y último día del grupo. */
  from: string
  to: string
  figures: SalesFigures
}

const sumFigures = (list: SalesFigures[]): SalesFigures => list.reduce<SalesFigures>((total, f) => ({
  sales: total.sales + f.sales, tickets: total.tickets + f.tickets, concessionUnits: total.concessionUnits + f.concessionUnits,
  revenueCents: total.revenueCents + f.revenueCents, ticketRevenueCents: total.ticketRevenueCents + f.ticketRevenueCents,
  concessionsCents: total.concessionsCents + f.concessionsCents, serviceFeesCents: total.serviceFeesCents + f.serviceFeesCents,
  otherCents: total.otherCents + f.otherCents, discountCents: total.discountCents + f.discountCents,
  extraChargesCents: total.extraChargesCents + f.extraChargesCents, refundsCents: total.refundsCents + f.refundsCents
}), { sales: 0, tickets: 0, concessionUnits: 0, revenueCents: 0, ticketRevenueCents: 0, concessionsCents: 0, serviceFeesCents: 0, otherCents: 0, discountCents: 0, extraChargesCents: 0, refundsCents: 0 })

/** Lunes de la semana de la fecha. */
export function weekStart(isoDate: string) {
  const day = new Date(`${isoDate}T12:00:00Z`).getUTCDay()
  return addDays(isoDate, -((day + 6) % 7))
}

/** Hasta 62 días se dibuja un día por barra; más, una semana (de lunes a domingo) por barra. */
export function bucketDays(daily: Stats['daily']): { unit: 'day' | 'week'; buckets: DayBucket[] } {
  if (daily.length <= 62) return { unit: 'day', buckets: daily.map(d => ({ key: d.date, from: d.date, to: d.date, figures: d.figures })) }
  const groups = new Map<string, Stats['daily']>()
  for (const day of daily) {
    const key = weekStart(day.date)
    groups.set(key, [...(groups.get(key) ?? []), day])
  }
  return {
    unit: 'week',
    buckets: [...groups].map(([key, days]) => ({ key, from: days[0]!.date, to: days.at(-1)!.date, figures: sumFigures(days.map(d => d.figures)) }))
  }
}

export const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'] as const

/** El día del cine empieza a las 6: las funciones de madrugada (0–5 h) van al final, no al principio. */
const DAY_STARTS = 6
const dayOrder = (hour: number) => (hour - DAY_STARTS + 24) % 24

/**
 * Cuadrícula día × hora. Las horas van de la primera a la última con funciones, sin huecos, en orden del día del cine.
 * La función de las 0:30 del sábado sigue contando como sábado: es la fecha guardada en la función.
 */
export function heatmap(slots: Stats['slots']) {
  if (!slots.length) return { hours: [] as number[], cells: new Map<string, Occupancy>(), max: 0 }
  const order = slots.map(s => dayOrder(s.hour))
  const first = Math.min(...order), last = Math.max(...order)
  const cells = new Map(slots.map(s => [`${s.weekday}|${s.hour}`, s.figures]))
  const max = Math.max(...slots.map(s => occupancy(s.figures) ?? 0))
  return { hours: Array.from({ length: last - first + 1 }, (_, i) => (first + i + DAY_STARTS) % 24), cells, max }
}

/** Paso de la escala secuencial (0–6) relativo al máximo de la cuadrícula. */
export function heatStep(value: number, max: number, steps = 7) {
  if (max <= 0 || value <= 0) return 0
  return Math.min(steps - 1, Math.max(1, Math.ceil((value / max) * (steps - 1))))
}

/** Combos contra productos sueltos, en unidades e ingresos. */
export function productMix(products: Stats['products']) {
  const combos = products.filter(p => p.isCombo)
  const singles = products.filter(p => !p.isCombo)
  const total = (list: Stats['products']) => ({
    units: list.reduce((sum, p) => sum + p.units, 0),
    cents: list.reduce((sum, p) => sum + p.revenueCents, 0)
  })
  return { combos: total(combos), singles: total(singles) }
}

/** 12.3 %; con menos de 1 %, un decimal más para que 0.4 % no se vea como 0 %. */
export function formatPercent(value: number | null) {
  if (value === null) return '—'
  const percent = value * 100
  const digits = percent !== 0 && Math.abs(percent) < 1 ? 2 : 1
  return `${percent.toLocaleString('es-MX', { maximumFractionDigits: digits, minimumFractionDigits: 0 })} %`
}

export const formatCount = (n: number) => n.toLocaleString('es-MX')
