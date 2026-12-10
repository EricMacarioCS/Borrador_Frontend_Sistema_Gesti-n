/**
 * Calendario de un día por sala: dónde va cada función en la línea de horas. Funciones puras para
 * poder probarlas sin pantalla. Los minutos se cuentan desde la medianoche del día que se ve; lo
 * que pasa de la medianoche sigue contando (01:30 del día siguiente = 1530).
 */
import type { Screening } from '@/domain/models'
import { addDays } from '@/shared/lib/datetime'

export const DAY_START = 10 * 60
/** La última función puede empezar a las 23:30 y terminar pasadas las dos de la mañana. */
export const DAY_END = 26 * 60

export const minutesOf = (time: string) => {
  const [h, m] = time.split(':').map(Number)
  return h! * 60 + m!
}

export interface CalendarBlock {
  screening: Screening
  start: number
  end: number
  /** Fin de la limpieza: la sala vuelve a estar libre. */
  cleanEnd: number
  /** Viene del día anterior: empezó antes de la medianoche y sigue ocupando la sala (minutos negativos). */
  carried?: boolean
}

/**
 * Bloques de una sala en el día, ordenados por hora. Las inactivas también se ven, atenuadas.
 * Incluye las funciones del día anterior que pasan de la medianoche (o cuya limpieza pasa): siguen
 * ocupando la sala, así que una función nueva a la 01:00 debe chocar con ellas.
 */
export function blocksFor(roomId: string, screenings: Screening[], date: string, cleaningMinutes: number): CalendarBlock[] {
  const previous = addDays(date, -1)
  return screenings
    .filter(s => s.roomId === roomId && (s.date === date || s.date === previous))
    .map(s => {
      const shift = s.date === date ? 0 : -1440
      const start = minutesOf(s.startTime)
      let end = minutesOf(s.endTime)
      if (s.endsNextDay || end <= start) end += 1440
      const block: CalendarBlock = { screening: s, start: start + shift, end: end + shift, cleanEnd: end + shift + cleaningMinutes }
      return shift ? { ...block, carried: true } : block
    })
    .filter(b => !b.carried || b.cleanEnd > 0)
    .sort((a, b) => a.start - b.start)
}

/**
 * Cómo se dibuja una función que ya existe. Las desactivadas y canceladas no ocupan la sala: se ven
 * punteadas para que no parezca que la sala está llena.
 */
export function existingLook(s: Screening): { kind: 'existing' | 'inactive' | 'cancelled'; note: string } {
  if (s.active) return { kind: 'existing', note: 'ya programada' }
  return s.isCancelled ? { kind: 'cancelled', note: 'cancelada, no ocupa la sala' } : { kind: 'inactive', note: 'desactivada, no ocupa la sala' }
}

/**
 * Inicios de las funciones inactivas del día que no se pueden reemplazar. La BD (`uq_funcion_logica`) no admite otra
 * función en la misma sala, fecha y hora de inicio. Una desactivada sin ventas no estorba: la nueva la reemplaza.
 * Una cancelada con boletos vendidos es historial: su hora de inicio se aparta como un instante.
 */
export const inactiveStarts = (screenings: Screening[], date: string) =>
  screenings.filter(s => !s.active && s.hasTicketsSold && s.date === date).map(s => ({ roomId: s.roomId, start: minutesOf(s.startTime), end: minutesOf(s.startTime) }))

/**
 * Rango visible: de 10:00 a 02:00, más amplio si alguna función se sale de ahí. Lo que viene del día
 * anterior solo amplía el rango si el día tiene funciones de madrugada; si no, ocuparía horas vacías.
 */
export function visibleRange(blocks: CalendarBlock[]): { start: number; end: number } {
  const own = blocks.filter(b => !b.carried)
  const early = own.some(b => b.start < DAY_START)
  const start = Math.min(DAY_START, ...(early ? blocks : own).map(b => Math.max(0, b.start)))
  const end = Math.max(DAY_END, ...own.map(b => b.cleanEnd))
  return { start: Math.floor(start / 60) * 60, end: Math.ceil(end / 60) * 60 }
}

/** Huecos libres de la sala dentro del rango, para decir cuánto tiempo queda. */
export function freeGaps(blocks: CalendarBlock[], range: { start: number; end: number }): { start: number; end: number }[] {
  const gaps: { start: number; end: number }[] = []
  let cursor = range.start
  for (const block of blocks.filter(b => b.screening.active)) {
    if (block.start > cursor) gaps.push({ start: cursor, end: block.start })
    cursor = Math.max(cursor, block.cleanEnd)
  }
  if (cursor < range.end) gaps.push({ start: cursor, end: range.end })
  return gaps
}

/** "14:05" o "01:30 (+1)" para minutos que pasan de la medianoche. */
export function clock(minutes: number): string {
  const day = Math.floor(minutes / 1440)
  const m = minutes % 1440
  const text = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  return day > 0 ? `${text} (+1)` : text
}

/**
 * Color estable por película, para reconocerla en todas las salas. Se reparte con el ángulo áureo:
 * ids seguidos (123, 124…) caen en colores muy distintos en lugar de tonos casi iguales.
 */
export function movieHue(movieId: string): number {
  let hash = 0
  for (const char of movieId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return Math.round((hash * 137.508) % 360)
}

/** Paso al arrastrar una función: la hora cae en múltiplos de 5 minutos. */
export const DRAG_STEP = 5

export const snap = (minutes: number, step = DRAG_STEP) => Math.round(minutes / step) * step

/** Lo que ocupa una función en una sala: de su inicio al fin de la limpieza. */
export interface Occupied { id: string; start: number; cleanEnd: number; title: string }

/**
 * Revisa si una función cabe en una sala a cierta hora, como lo hará el servidor: sin cruzarse con otra
 * función ni con su limpieza, el mismo día y sin empezar en el pasado. `null`: cabe. Si no, el motivo.
 */
export function moveProblem(options: {
  start: number
  /** Minutos de la película más la limpieza. */
  length: number
  occupied: Occupied[]
  movingId: string
  /** Minuto a partir del cual se puede empezar (ahora, si es hoy). */
  earliest: number
  /** La sala proyecta el formato de la función. */
  projects: boolean
  roomNumber: number
  projectionName: string
}): string | null {
  const { start, length, occupied, movingId, earliest, projects, roomNumber, projectionName } = options
  if (!projects) return `La sala ${roomNumber} no proyecta en ${projectionName}.`
  if (start < 0 || start >= 1440) return 'La función debe empezar el mismo día.'
  if (start <= earliest) return 'Ese horario ya pasó.'
  const end = start + length
  const hit = occupied.find(o => o.id !== movingId && start < o.cleanEnd && o.start < end)
  return hit ? `Choca con ${hit.title} (${clock(Math.max(0, hit.start))}–${clock(hit.cleanEnd)} con limpieza).` : null
}
