/**
 * Estadísticas del simulador. Las ventas las registra el sitio web, que no existe aquí: se calculan ventas de
 * ejemplo, fijas para cada función (mismo resultado en cada consulta), con más público en la noche y el fin de semana.
 * Los días sin funciones guardadas usan una programación de ejemplo con las películas del catálogo.
 */
import { addDays, dateInZone } from '@/shared/lib/datetime'
import { LANGUAGES, PROJECTIONS, ROOM_TYPES, SERVICE_FEE_CENTS, TIME_ZONE } from '../fixtures'
import { hash } from '../seed'
import type { MockState, RoomRec } from '../store'
import { fail, inScope, invalid, ok, route, type Context } from './core'
import { capacityOf, templateOf } from './views'

const MAX_RANGE_DAYS = 366
const ISO = /^\d{4}-\d{2}-\d{2}$/

interface Show { id: string; movieId: string; room: RoomRec; date: string; startTime: string; projection: string; language: string }

interface Figures {
  sales: number; tickets: number; concessionUnits: number
  revenue: number; ticketRevenue: number; concessions: number; serviceFees: number; discount: number; extraCharges: number
}
interface Occupancy { screenings: number; seats: number; sold: number; revenue: number; empty: number }
interface Share { sales: number; revenue: number }

/** Reparto de ejemplo, parecido al de la base real: casi todo en línea y con tarjeta. */
const CHANNELS = [['Online', 72], ['Taquilla', 20], ['Kiosco', 8]] as const
const PAYMENTS = [['Tarjeta', 60], ['Efectivo', 12], ['PayPal', 8], ['ClickToPay', 7], ['Puntos', 7], ['Aplazo', 6]] as const
/** Ventas por hora del día (0–23) y por día de la semana (lunes a domingo). */
const HOURS = [1, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 6, 6, 7, 8, 9, 10, 9, 7, 5, 3, 2] as const
const WEEKDAYS = [10, 10, 11, 13, 18, 20, 18] as const
/** Boletos por anticipación: mismo día, 1–2 días, 3–6 días, 7 o más. */
const ADVANCE = [34, 31, 22, 13] as const

/** Reparte `total` según los pesos; los enteros siempre suman `total`. */
function split(total: number, weights: readonly number[]) {
  const sum = weights.reduce((a, b) => a + b, 0)
  const parts = weights.map(w => Math.floor((total * w) / sum))
  parts[0]! += total - parts.reduce((a, b) => a + b, 0)
  return parts
}

const emptyFigures = (): Figures => ({ sales: 0, tickets: 0, concessionUnits: 0, revenue: 0, ticketRevenue: 0, concessions: 0, serviceFees: 0, discount: 0, extraCharges: 0 })
const emptyOccupancy = (): Occupancy => ({ screenings: 0, seats: 0, sold: 0, revenue: 0, empty: 0 })
const money = (amount: number) => ({ amount, currency: 'MXN' as const })

const figuresJson = (f: Figures) => ({
  sales: f.sales, tickets: f.tickets, concessionUnits: f.concessionUnits, revenue: money(f.revenue), ticketRevenue: money(f.ticketRevenue),
  concessions: money(f.concessions), serviceFees: money(f.serviceFees),
  other: money(f.revenue - f.ticketRevenue - f.extraCharges - f.concessions - f.serviceFees + f.discount), discount: money(f.discount),
  extraCharges: money(f.extraCharges), refunds: money(0)
})
const occupancyJson = (o: Occupancy) => ({ screenings: o.screenings, seats: o.seats, sold: o.sold, revenue: money(o.revenue), empty: o.empty })

function addFigures(target: Figures, source: Figures) {
  for (const key of Object.keys(target) as (keyof Figures)[]) target[key] += source[key]
}
function addOccupancy(map: Map<string, Occupancy>, key: string, value: Occupancy) {
  const current = map.get(key) ?? emptyOccupancy()
  current.screenings += value.screenings; current.seats += value.seats; current.sold += value.sold; current.revenue += value.revenue
  current.empty += value.empty
  map.set(key, current)
}
function addShares(map: Map<string, Share>, names: readonly (readonly [string, number])[], sales: number, revenue: number) {
  const counts = split(sales, names.map(([, w]) => w))
  names.forEach(([name], i) => {
    const current = map.get(name) ?? { sales: 0, revenue: 0 }
    current.sales += counts[i]!
    current.revenue += sales ? Math.round((revenue * counts[i]!) / sales) : 0
    map.set(name, current)
  })
}

/** Funciones del día: las guardadas o, si no hay, cuatro de ejemplo por sala. */
function showsOn(state: MockState, date: string, rooms: RoomRec[], stored: Map<string, Show[]>): Show[] {
  const saved = stored.get(date)
  if (saved) return saved.filter(show => rooms.includes(show.room))
  const films = state.movies.filter(movie => !movie.isSpecialEvent)
  if (!films.length) return []
  return rooms.flatMap(room => {
    const pick = hash(`${room.id}|${date}`)
    const movie = films[pick % films.length]!
    return [0, 1, 2, 3].map(show => {
      const minutes = 11 * 60 + (pick % 4) * 15 + show * 190
      return {
        id: `x-${room.id}-${date}-${show}`, movieId: movie.id, room, date,
        startTime: `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
        projection: room.projections.includes('3d') && show % 2 === 1 ? '3d' : '2d',
        language: show === 3 ? 'sub' : 'es'
      }
    })
  })
}

function weekday(date: string) {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay()
  return day === 0 ? 7 : day
}

/** Ventas de ejemplo de una función: siempre las mismas para el mismo id. */
function simulate(state: MockState, show: Show, capacity: number) {
  const hour = Number(show.startTime.slice(0, 2))
  const noise = 0.7 + (hash(show.id) % 60) / 100
  const rate = (hour >= 19 ? 0.42 : hour >= 16 ? 0.26 : 0.11) * (weekday(show.date) >= 5 ? 1.55 : 1) * noise
  const sold = Math.min(capacity, Math.round(capacity * rate))

  const types = state.ticketTypes.filter(type => type.fixedPriceCents === null)
  const weights = types.map((_, i) => (i === 0 ? 6 : Math.max(1, 3 - i)))
  const totalWeight = weights.reduce((a, b) => a + b, 0)
  const prices = state.priceSheets[show.room.complexId]?.prices ?? []
  let assigned = 0
  const byType = types.map((type, i) => {
    const count = i === types.length - 1 ? sold - assigned : Math.floor(sold * weights[i]! / totalWeight)
    assigned += count
    const price = prices.find(p => p.roomType === show.room.type && p.projection === show.projection && p.ticketTypeId === type.id)?.priceCents ?? 8000
    return { type, count, amount: count * price }
  })

  const sales = Math.ceil(sold / 2.4)
  const online = Math.round(sold * 0.7)
  const catalog = (state.catalogs[show.room.complexId] ?? []).filter(entry => entry.available && entry.priceCents > 0)
  const products: { productId: string; units: number; amount: number }[] = []
  const buyers = catalog.length ? Math.round(sales * 0.55) : 0
  for (let i = 0; i < buyers; i++) {
    const seed = hash(`${show.id}|${i}`)
    const entry = catalog[seed % catalog.length]!
    const units = 1 + (seed % 3 === 0 ? 1 : 0)
    products.push({ productId: entry.productId, units, amount: units * entry.priceCents })
  }

  const ticketRevenue = byType.reduce((sum, t) => sum + t.amount, 0)
  const concessions = products.reduce((sum, p) => sum + p.amount, 0)
  const serviceFees = online * SERVICE_FEE_CENTS
  // Como la página web: boletos a precio de lista y lo que descontaron las promociones aparte (unas pocas ventas).
  const discount = hash(`${show.id}|desc`) % 4 === 0 ? Math.round(ticketRevenue * 0.06) : 0
  // Lentes 3D: cargo por boleto en funciones 3D, como `detalle_venta_boleto.cargo_extra`.
  const extraCharges = show.projection === '3d' ? sold * (state.priceSheets[show.room.complexId]?.glassesFeeCents ?? 0) : 0
  const figures: Figures = {
    sales, tickets: sold, concessionUnits: products.reduce((sum, p) => sum + p.units, 0),
    revenue: ticketRevenue + extraCharges + concessions + serviceFees - discount, ticketRevenue, concessions, serviceFees, discount, extraCharges
  }
  return { figures, byType, products }
}

// De momento usa el permiso del panel, igual que el servidor real.
route('GET', '/stats', 'dashboard.view', ctx => {
  const from = ctx.request.query.get('from') ?? fail(400, 'MALFORMED_REQUEST', 'Falta from.')
  const to = ctx.request.query.get('to') ?? fail(400, 'MALFORMED_REQUEST', 'Falta to.')
  if (!ISO.test(from)) invalid('Desde: fecha inválida.', 'from')
  if (!ISO.test(to)) invalid('Hasta: fecha inválida.', 'to')
  if (to < from) invalid('La fecha final es anterior a la inicial.', 'to')
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  if (days > MAX_RANGE_DAYS) invalid(`El rango puede ser de hasta ${MAX_RANGE_DAYS} días.`, 'to')

  const complexId = ctx.request.query.get('complexId')
  if (complexId && !inScope(ctx, complexId)) fail(403, 'FORBIDDEN', 'No administras ese complejo.')
  const rooms = ctx.state.rooms.filter(room => (complexId ? room.complexId === complexId : inScope(ctx, room.complexId)))

  const stored = new Map<string, Show[]>()
  for (const s of ctx.state.screenings) {
    if (!s.active || s.cancelled) continue
    const room = ctx.state.rooms.find(r => r.id === s.roomId)
    if (!room) continue
    const list = stored.get(s.date) ?? []
    list.push({ id: s.id, movieId: s.movieId, room, date: s.date, startTime: s.startTime, projection: s.projection, language: s.language })
    stored.set(s.date, list)
  }
  const capacity = new Map(rooms.map(room => [room.id, capacityOf(templateOf(ctx.state, room))]))
  const today = dateInZone(new Date(ctx.now), TIME_ZONE)
  const previousFrom = addDays(from, -days)
  const previousTo = addDays(from, -1)

  const run = (start: string, end: string, detail: boolean) => {
    const daily: { date: string; figures: Figures }[] = []
    const types = new Map<string, { name: string; tickets: number; revenue: number }>()
    const products = new Map<string, { units: number; revenue: number }>()
    const movies = new Map<string, Occupancy>(), formats = new Map<string, Occupancy>(), slots = new Map<string, Occupancy>()
    const roomTypes = new Map<string, Occupancy>(), languages = new Map<string, Occupancy>()
    const channels = new Map<string, Share>(), payments = new Map<string, Share>()
    const advance = [0, 0, 0, 0]
    const complexes = new Map<string, Figures>(), complexOccupancy = new Map<string, Occupancy>()
    // Solo hay ventas hasta hoy; las funciones futuras aún no venden en el ejemplo.
    for (let date = start; date <= end; date = addDays(date, 1)) {
      const day = emptyFigures()
      if (date <= today) {
        for (const show of showsOn(ctx.state, date, rooms, stored)) {
          const seats = capacity.get(show.room.id) ?? 0
          const result = simulate(ctx.state, show, seats)
          addFigures(day, result.figures)
          if (!detail) continue
          for (const t of result.byType) {
            const current = types.get(t.type.id) ?? { name: t.type.name, tickets: 0, revenue: 0 }
            current.tickets += t.count; current.revenue += t.amount
            types.set(t.type.id, current)
          }
          for (const p of result.products) {
            const current = products.get(p.productId) ?? { units: 0, revenue: 0 }
            current.units += p.units; current.revenue += p.amount
            products.set(p.productId, current)
          }
          const occupancy = { screenings: 1, seats, sold: result.figures.tickets, revenue: result.figures.ticketRevenue, empty: result.figures.tickets ? 0 : 1 }
          addShares(channels, CHANNELS, result.figures.sales, result.figures.revenue)
          addShares(payments, PAYMENTS, result.figures.sales, result.figures.revenue)
          split(result.figures.tickets, ADVANCE).forEach((n, i) => { advance[i]! += n })
          const complexFigures = complexes.get(show.room.complexId) ?? emptyFigures()
          addFigures(complexFigures, result.figures)
          complexes.set(show.room.complexId, complexFigures)
          addOccupancy(complexOccupancy, show.room.complexId, occupancy)
          addOccupancy(movies, show.movieId, occupancy)
          addOccupancy(formats, show.projection, occupancy)
          addOccupancy(roomTypes, show.room.type, occupancy)
          addOccupancy(languages, show.language, occupancy)
          addOccupancy(slots, `${weekday(date)}|${Number(show.startTime.slice(0, 2))}`, occupancy)
        }
      }
      daily.push({ date, figures: day })
    }
    const total = emptyFigures()
    daily.forEach(d => addFigures(total, d.figures))
    return { daily, total, types, products, movies, formats, roomTypes, languages, slots, channels, payments, advance, complexes, complexOccupancy }
  }

  const current = run(from, to, true)
  const previous = run(previousFrom, previousTo, false)
  const through = to < today ? to : today
  const bySold = <T extends { figures: { sold: number; screenings: number } }>(a: T, b: T) =>
    b.figures.sold - a.figures.sold || b.figures.screenings - a.figures.screenings
  const screenings = emptyOccupancy()
  current.movies.forEach(m => {
    screenings.screenings += m.screenings; screenings.seats += m.seats; screenings.sold += m.sold; screenings.revenue += m.revenue; screenings.empty += m.empty
  })
  // Compradores: los de taquilla no dejan correo; algunos compran más de una vez y algunos son socios del Club.
  const total = current.total
  const identified = Math.round(total.sales * 0.8)
  const buyers = Math.round(identified * 0.86)
  const averageSale = total.sales ? total.revenue / total.sales : 0
  const memberSales = Math.round(total.sales * 0.12)
  const refundSales = Math.round(total.sales * 0.004)
  const shares = (map: Map<string, Share>) => [...map].map(([name, x]) => ({ name, sales: x.sales, revenue: money(x.revenue) }))
    .filter(x => x.sales > 0).sort((a, b) => b.revenue.amount - a.revenue.amount)
  const compare = !complexId && new Set(rooms.map(r => r.complexId)).size > 1

  return ok({
    period: { from, to, previousFrom, previousTo, screeningsThrough: through >= from ? through : null },
    sales: figuresJson(current.total),
    previous: figuresJson(previous.total),
    daily: current.daily.map(d => ({ date: d.date, figures: figuresJson(d.figures) })),
    ticketTypes: [...current.types].map(([id, t]) => ({ ticketTypeId: id, name: t.name, tickets: t.tickets, revenue: money(t.revenue) }))
      .sort((a, b) => b.tickets - a.tickets),
    products: [...current.products].map(([id, p]) => {
      const product = ctx.state.products.find(item => item.id === id)
      return {
        productId: id, name: product?.name ?? 'Producto retirado',
        category: ctx.state.categories.find(c => c.id === product?.categoryId)?.name ?? '',
        isCombo: product?.structure === 'combo', units: p.units, revenue: money(p.revenue)
      }
    }).sort((a, b) => b.units - a.units || b.revenue.amount - a.revenue.amount),
    screenings: occupancyJson(screenings),
    movies: [...current.movies].map(([id, o]) => ({
      movieId: id, title: ctx.state.movies.find(m => m.id === id)?.title ?? 'Película retirada', figures: occupancyJson(o)
    })).sort(bySold),
    slots: [...current.slots].map(([key, o]) => {
      const [weekdayText, hourText] = key.split('|')
      return { weekday: Number(weekdayText), hour: Number(hourText), figures: occupancyJson(o) }
    }).sort((a, b) => a.weekday - b.weekday || a.hour - b.hour),
    formats: [...current.formats].map(([code, o]) => ({
      formatId: code, name: PROJECTIONS.find(p => p.code === code)?.name ?? code, figures: occupancyJson(o)
    })).sort(bySold),
    roomTypes: [...current.roomTypes].map(([code, o]) => ({
      formatId: code, name: ROOM_TYPES.find(t => t.code === code)?.name ?? code, figures: occupancyJson(o)
    })).sort(bySold),
    languages: [...current.languages].map(([code, o]) => ({
      formatId: code, name: LANGUAGES.find(l => l.code === code)?.name ?? code, figures: occupancyJson(o)
    })).sort(bySold),
    // Cuándo se compra: poco en la mañana, más a mediodía y sobre todo en la tarde y noche; más el fin de semana.
    timing: { hours: split(total.sales, HOURS), weekdays: split(total.sales, WEEKDAYS) },
    carts: (() => {
      const converted = Math.round(total.sales * 0.7)
      const abandoned = Math.round(converted * 3.6)
      const open = total.sales ? 2 : 0
      return { created: converted + abandoned + open, converted, abandoned, open }
    })(),
    salesWithConcessions: Math.min(total.sales, Math.round(total.sales * 0.48)),
    channels: shares(current.channels),
    payments: shares(current.payments),
    customers: {
      buyers, buyersRevenue: money(Math.round(identified * averageSale)), returningBuyers: Math.round(buyers * 0.09),
      memberSales, memberRevenue: money(Math.round(memberSales * averageSale * 1.08))
    },
    advance: { sameDay: current.advance[0]!, upToTwoDays: current.advance[1]!, upToSixDays: current.advance[2]!, weekOrMore: current.advance[3]! },
    refunds: { sales: refundSales, amount: money(Math.round(refundSales * averageSale)) },
    // Descuentos de ejemplo: las promociones con beneficio restan una parte pequeña de algunas ventas.
    discounts: (() => {
      const applied = ctx.state.promotions.filter(p => p.active && p.rules.benefit !== null)
      const salesWithDiscount = total.discount ? Math.round(total.sales * 0.08) : 0
      const weights = applied.map((_, i) => applied.length - i)
      const sales = split(salesWithDiscount, weights)
      // El descuento por promoción suma exactamente lo que descontaron las ventas.
      const amounts = split(total.discount, weights)
      const promotions = applied.map((p, i) => ({ promotionId: p.id, name: p.name, sales: sales[i]!, discount: money(amounts[i]!) }))
        .filter(p => p.sales > 0 || p.discount.amount > 0).sort((a, b) => b.discount.amount - a.discount.amount)
      const folios = ctx.state.folios.filter(f => !f.code.startsWith('WEB-'))
      return {
        total: money(total.discount), salesWithDiscount, promotions,
        foliosIssued: folios.length, foliosUsed: folios.filter(f => f.uses > 0).length, folioRedemptions: folios.reduce((sum, f) => sum + f.uses, 0)
      }
    })(),
    complexes: compare
      ? [...new Set(rooms.map(r => r.complexId))].map(id => {
          const f = current.complexes.get(id) ?? emptyFigures()
          return {
            complexId: id, name: ctx.state.complexes.find(c => c.id === id)?.name ?? id, sales: f.sales, tickets: f.tickets, revenue: money(f.revenue),
            occupancy: occupancyJson(current.complexOccupancy.get(id) ?? emptyOccupancy())
          }
        }).sort((a, b) => b.revenue.amount - a.revenue.amount || a.name.localeCompare(b.name, 'es'))
      : []
  })
})

/**
 * Club Cinépolis de ejemplo: socios repartidos en los niveles guardados, con edades, géneros y puntos fijos para el
 * mismo periodo. Las compras de socios salen de un porcentaje fijo de ventas de ejemplo.
 */
route('GET', '/club/stats', 'promotions.manage', (ctx: Context) => {
  if (ctx.user.complexId !== null) fail(403, 'FORBIDDEN', 'Las estadísticas del Club son de toda la cadena: solo las ve el administrador.')
  const from = ctx.request.query.get('from') ?? fail(400, 'MALFORMED_REQUEST', 'Falta from.')
  const to = ctx.request.query.get('to') ?? fail(400, 'MALFORMED_REQUEST', 'Falta to.')
  if (!ISO.test(from)) invalid('Desde: fecha inválida.', 'from')
  if (!ISO.test(to)) invalid('Hasta: fecha inválida.', 'to')
  if (to < from) invalid('La fecha final es anterior a la inicial.', 'to')
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  if (days > MAX_RANGE_DAYS) invalid(`El rango puede ser de hasta ${MAX_RANGE_DAYS} días.`, 'to')

  const levels = [...ctx.state.clubLevels].sort((a, b) => a.minVisits - b.minVisits)
  const members = 1840
  const counts = split(members, levels.map((_, i) => [70, 22, 8][i] ?? 4))
  const sales = Math.round(days * 46)
  const memberSales = Math.round(sales * 0.18)
  const average = 21_500
  const earned = Math.round(memberSales * 14.5)
  return ok({
    from, to, members,
    newMembers: Math.min(members, Math.round(days * 3.2)),
    activeMembers: Math.min(members, Math.round(memberSales * 0.74)),
    averageVisits: 4.6,
    levels: levels.map((l, i) => ({
      levelId: l.id, name: l.name, minVisits: l.minVisits, maxVisits: l.maxVisits, members: counts[i]!,
      nearNext: i < levels.length - 1 ? Math.round(counts[i]! * 0.07) : 0
    })),
    points: { balance: members * 236, earned, redeemed: Math.round(earned * 0.38), expiring: 18_450, expiringMembers: 61 },
    sales: {
      memberSales, memberRevenue: money(Math.round(memberSales * average * 1.12)), memberTickets: Math.round(memberSales * 2.6),
      otherSales: sales - memberSales, otherRevenue: money((sales - memberSales) * average), otherTickets: Math.round((sales - memberSales) * 2.3)
    },
    ages: [['Menores de 18', 3], ['18 a 24', 24], ['25 a 34', 33], ['35 a 44', 21], ['45 a 54', 12], ['55 o más', 7]]
      .map(([name, w]) => ({ name: name as string, count: Math.round(members * (w as number) / 100) })),
    genders: [{ name: 'Mujer', count: 951 }, { name: 'Hombre', count: 812 }, { name: 'Prefiero no responder', count: 77 }]
  })
})
