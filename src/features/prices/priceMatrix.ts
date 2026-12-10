/**
 * Matriz de precios de un complejo. En la base de datos cada precio es explícito (`precio_boleto`):
 * complejo + tipo de sala + proyección + tipo de boleto. La calculadora solo ayuda a llenarla.
 */
import type { Labeled, Room, TicketPrice, TicketType } from '@/domain/models'

export interface MatrixRow {
  roomType: Labeled
  projection: Labeled
  /** Centavos por tipo de boleto; `null` si está vacío o no es válido. */
  prices: Record<string, number | null>
  /** Cargo por servicio en línea por boleto, igual para todos los tipos de la fila. */
  onlineFeeCents: number | null
  /** La combinación existe en las salas del complejo. Si no, es un precio viejo sin salas. */
  inUse: boolean
}

export function buildMatrix(rooms: Room[], prices: TicketPrice[], ticketTypes: TicketType[], roomTypes: Labeled[], projections: Labeled[]): MatrixRow[] {
  const combos = new Map<string, { roomType: string; projection: string; inUse: boolean }>()
  for (const room of rooms) for (const p of room.projections) combos.set(`${room.type.code}|${p.code}`, { roomType: room.type.code, projection: p.code, inUse: true })
  for (const price of prices) {
    const key = `${price.roomType}|${price.projection}`
    if (!combos.has(key)) combos.set(key, { roomType: price.roomType, projection: price.projection, inUse: false })
  }
  const order = (code: string, list: Labeled[]) => { const i = list.findIndex(item => item.code === code); return i < 0 ? 99 : i }
  return [...combos.values()]
    .sort((a, b) => order(a.roomType, roomTypes) - order(b.roomType, roomTypes) || order(a.projection, projections) - order(b.projection, projections))
    .map(combo => {
      const own = prices.filter(p => p.roomType === combo.roomType && p.projection === combo.projection)
      return {
        roomType: roomTypes.find(t => t.code === combo.roomType) ?? { code: combo.roomType, name: combo.roomType },
        projection: projections.find(p => p.code === combo.projection) ?? { code: combo.projection, name: combo.projection },
        prices: Object.fromEntries(ticketTypes.map(type => [type.id, own.find(p => p.ticketTypeId === type.id)?.priceCents ?? null])),
        onlineFeeCents: rowFee(own),
        inUse: combo.inUse
      }
    })
}

/**
 * Cargo en línea de una fila. En la base va en cada precio y puede no coincidir (un tipo de boleto agregado después
 * quedó en 0): se toma el cargo que más se repite entre los que no son 0, y 0 solo si todos son 0.
 */
export function rowFee(prices: { onlineFeeCents: number | null }[]): number | null {
  const fees = prices.map(p => p.onlineFeeCents).filter((fee): fee is number => fee !== null)
  if (!fees.length) return null
  const counts = new Map<number, number>()
  for (const fee of fees) if (fee > 0) counts.set(fee, (counts.get(fee) ?? 0) + 1)
  if (!counts.size) return 0
  return [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]![0]
}

export function toPrices(rows: MatrixRow[]): TicketPrice[] {
  return rows.flatMap(row => Object.entries(row.prices)
    .filter((entry): entry is [string, number] => entry[1] !== null)
    .map(([ticketTypeId, priceCents]) => ({ roomType: row.roomType.code, projection: row.projection.code, ticketTypeId, priceCents, onlineFeeCents: row.onlineFeeCents ?? 0 })))
}

export interface Calculator {
  baseCents: number
  roomSurcharges: Record<string, number>
  projectionSurcharges: Record<string, number>
  /** Porcentaje del precio completo que paga cada tipo de boleto. */
  percents: Record<string, number>
  onlineFeeCents: number
}

/** Precio completo = base + recargo de sala + recargo de proyección; cada tipo paga su porcentaje, redondeado al peso. */
export function calculate(row: MatrixRow, calc: Calculator): MatrixRow {
  const full = calc.baseCents + (calc.roomSurcharges[row.roomType.code] ?? 0) + (calc.projectionSurcharges[row.projection.code] ?? 0)
  return {
    ...row,
    onlineFeeCents: calc.onlineFeeCents,
    prices: Object.fromEntries(Object.keys(row.prices).map(id => [id, Math.round(full * (calc.percents[id] ?? 100) / 100 / 100) * 100]))
  }
}

/** Un cambio entre la tarifa guardada y la que se va a guardar. */
export interface PriceChange {
  key: string
  /** Por ejemplo «IMAX · 3D». */
  row: string
  /** Tipo de boleto, o «Cargo en línea». */
  column: string
  beforeCents: number | null
  afterCents: number | null
  kind: 'up' | 'down' | 'new' | 'removed'
  /** Variación en porcentaje; `null` si antes no había precio o se quita. */
  percent: number | null
}

/** Variación a partir de la cual se pide revisar el cambio con más cuidado. */
export const BIG_CHANGE_PERCENT = 30

export interface SheetDiff {
  changes: PriceChange[]
  up: number
  down: number
  added: number
  removed: number
  /** Cambios de más de {@link BIG_CHANGE_PERCENT} %, en cualquier sentido. */
  big: PriceChange[]
}

const rowKey = (row: MatrixRow) => `${row.roomType.code}|${row.projection.code}`

function change(key: string, row: string, column: string, beforeCents: number | null, afterCents: number | null): PriceChange | null {
  if (beforeCents === afterCents) return null
  const kind = beforeCents === null ? 'new' : afterCents === null ? 'removed' : afterCents > beforeCents ? 'up' : 'down'
  const percent = beforeCents && afterCents !== null ? Math.round((afterCents - beforeCents) / beforeCents * 1000) / 10 : null
  return { key, row, column, beforeCents, afterCents, kind, percent }
}

/** Nombre del cargo por lentes en la tabla de cambios, el historial y el ticket. */
export const GLASSES_LABEL = 'Lentes 3D'

/**
 * Compara la tarifa guardada con la editada, celda por celda (solo las combinaciones que se usan o que cambiaron).
 * `glasses` es el cargo por lentes 3D guardado y el editado; `null` en `after` si el campo está vacío (no cuenta como cambio).
 */
export function diffSheets(saved: MatrixRow[], edited: MatrixRow[], ticketTypes: TicketType[], glasses?: { before: number; after: number | null }): SheetDiff {
  const before = new Map(saved.map(row => [rowKey(row), row]))
  const changes: PriceChange[] = []
  for (const row of edited) {
    const old = before.get(rowKey(row))
    const label = `${row.roomType.name} · ${row.projection.name}`
    for (const type of ticketTypes) {
      const item = change(`${rowKey(row)}|${type.id}`, label, type.name, old?.prices[type.id] ?? null, row.prices[type.id] ?? null)
      if (item) changes.push(item)
    }
    const hasPrices = Object.values(row.prices).some(value => value !== null)
    const fee = change(`${rowKey(row)}|fee`, label, 'Cargo en línea', old?.onlineFeeCents ?? null, hasPrices ? row.onlineFeeCents : old?.onlineFeeCents ?? null)
    if (fee && hasPrices) changes.push(fee)
  }
  if (glasses && glasses.after !== null) {
    const item = change('glasses', 'Funciones 3D', GLASSES_LABEL, glasses.before, glasses.after)
    if (item) changes.push(item)
  }
  return {
    changes,
    up: changes.filter(c => c.kind === 'up').length,
    down: changes.filter(c => c.kind === 'down').length,
    added: changes.filter(c => c.kind === 'new').length,
    removed: changes.filter(c => c.kind === 'removed').length,
    big: changes.filter(c => c.percent !== null && Math.abs(c.percent) >= BIG_CHANGE_PERCENT)
  }
}

/** Celdas con precio que la calculadora reemplazaría por otro valor. */
export function overwrittenBy(rows: MatrixRow[], filled: MatrixRow[]): number {
  return rows.reduce((total, row, index) => total + Object.entries(row.prices)
    .filter(([id, value]) => value !== null && filled[index]?.prices[id] !== value).length, 0)
}

/** Topes contra errores de captura (por ejemplo, un cero de más). El servidor valida los mismos. */
export const MAX_TICKET_PRICE_CENTS = 200_000
export const MAX_ONLINE_FEE_CENTS = 20_000
export const MAX_GLASSES_FEE_CENTS = 10_000

/** Celdas que pasan del tope: `fila|tipo` o `fila|fee`. */
export function overCap(rows: MatrixRow[]): Set<string> {
  const keys = new Set<string>()
  for (const row of rows) {
    for (const [id, value] of Object.entries(row.prices)) if (value !== null && value > MAX_TICKET_PRICE_CENTS) keys.add(`${rowKey(row)}|${id}`)
    if (row.onlineFeeCents !== null && row.onlineFeeCents > MAX_ONLINE_FEE_CENTS) keys.add(`${rowKey(row)}|fee`)
  }
  return keys
}

/** Proyección que menciona el nombre de un tipo de boleto («Niño 3D» → «3d»), o null. */
export const mentionedProjection = (name: string) => name.toLowerCase().match(/\b([234]d)\b/)?.[1] ?? null
/** Nombre para comparar repetidos: sin acentos, sin «2D/3D» y en singular («Niños» = «Niño»). */
export const baseName = (name: string) => name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b[234]d\b/g, ' ')
  .split(/[^a-z0-9]+/).filter(Boolean).map(word => word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word).join(' ')

/** ¿La base dice que este tipo de boleto aplica en esta sala y proyección? (activo, `tipos_sala` y `formatos_id`). */
export const appliesTo = (type: TicketType, row: MatrixRow) =>
  type.active !== false
  && (type.roomTypes == null || type.roomTypes.includes(row.roomType.code))
  && (type.projections == null || type.projections.includes(row.projection.code))

/**
 * Tipos de boleto que se muestran en una tarjeta (sala + proyección):
 * - solo los que la base marca para esa sala y proyección (`appliesTo`), más los que ya tienen precio ahí;
 * - un tipo que dice otra proyección en su nombre («General 3D» en la tarjeta 2D) no aparece;
 * - si hay repetidos («Niño» y «Niños», o «Niño» dos veces), queda uno: el que tiene precio en esa tarjeta, luego el que dice esa proyección, luego el primero.
 * Los ocultos no se borran: sus precios se guardan tal cual.
 */
export function typesForRow(row: MatrixRow, types: TicketType[]): TicketType[] {
  const projection = row.projection.code.toLowerCase()
  // Lo que ya tiene precio siempre se ve (para no perderlo); lo demás, solo si la base dice que aplica aquí.
  const valid = types.filter(type => row.prices[type.id] != null || appliesTo(type, row))
  const fits = valid.filter(type => { const said = mentionedProjection(type.name); return !said || said === projection || said === row.projection.name.toLowerCase() })
  const groups = new Map<string, TicketType[]>()
  for (const type of fits) groups.set(baseName(type.name), [...(groups.get(baseName(type.name)) ?? []), type])
  return [...groups.values()].map(list => list.find(type => row.prices[type.id] != null && mentionedProjection(type.name))
    ?? list.find(type => row.prices[type.id] != null) ?? list.find(type => mentionedProjection(type.name)) ?? list[0]!)
}
