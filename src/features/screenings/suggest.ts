/**
 * Bloque sugerido: acomoda N funciones de cada versión (idioma, tipo de sala, proyección) en las
 * salas compatibles de un día, sin encimarse con lo ya programado y dejando la limpieza.
 * Es solo una propuesta: se edita a mano y el servidor vuelve a revisar todo al crear.
 * Los tiempos son minutos desde la medianoche del día.
 */

export interface SuggestVersion { id: string; roomType: string; projection: string; count: number }
export interface SuggestRoom { id: string; number: number; type: string; projections: string[] }
/** Tiempo ocupado de una sala; `end` ya incluye la limpieza. Con `start === end` solo se aparta esa hora de inicio. */
export interface Busy { roomId: string; start: number; end: number }
export interface Placement { versionId: string; roomId: string; start: number }

export interface SuggestInput {
  versions: SuggestVersion[]
  rooms: SuggestRoom[]
  busy: Busy[]
  durationMinutes: number
  cleaningMinutes: number
  /** Primera y última hora de inicio permitidas. */
  first: number
  last: number
  round?: number
  /** Separación entre versiones para que no empiecen todas a la misma hora. */
  stagger?: number
}

export const roomsFor = (rooms: SuggestRoom[], roomType: string, projection: string) =>
  rooms.filter(r => r.type === roomType && r.projections.includes(projection))
    // Primero las salas con menos proyecciones, para dejar libres las que admiten más.
    .sort((a, b) => a.projections.length - b.projections.length || a.number - b.number)

const overlaps = (busy: Busy[], roomId: string, start: number, end: number) =>
  busy.some(b => b.roomId === roomId && (b.start === b.end ? start === b.start : start < b.end && b.start < end))

export function suggest(input: SuggestInput): { placements: Placement[]; unplaced: Record<string, number> } {
  // Primero repartidas a lo largo del día. Si así no caben todas, se prueban juntas (cada una en el
  // primer hueco libre), que aprovecha mejor los huecos entre funciones, y se queda la que acomode más.
  const spread = place(input, true)
  if (!Object.keys(spread.unplaced).length) return spread
  const packed = place(input, false)
  const missing = (r: typeof spread) => Object.values(r.unplaced).reduce((a, b) => a + b, 0)
  return missing(packed) < missing(spread) ? packed : spread
}

function place(input: SuggestInput, spreadOut: boolean): { placements: Placement[]; unplaced: Record<string, number> } {
  const { rooms, durationMinutes, cleaningMinutes, first, last, round = 5, stagger = 15 } = input
  const length = durationMinutes + cleaningMinutes
  const occupied = [...input.busy]
  const placements: Placement[] = []
  const unplaced: Record<string, number> = {}
  const up = (m: number) => Math.ceil(m / round) * round

  /** La hora más temprana desde `from` en que cabe en alguna sala; entre salas gana la más temprana. */
  const earliest = (matching: SuggestRoom[], from: number) => {
    let best: { roomId: string; start: number } | null = null
    for (const room of matching) {
      for (let s = up(Math.max(from, first)); s <= last && (!best || s < best.start); s += round) {
        if (!overlaps(occupied, room.id, s, s + length)) {
          best = { roomId: room.id, start: s }
          break
        }
      }
    }
    return best
  }

  const versions = input.versions
    .filter(v => v.count > 0)
    .map((v, index) => ({ v, index, matching: roomsFor(rooms, v.roomType, v.projection) }))
    .sort((a, b) => a.matching.length - b.matching.length)

  for (const { v, index, matching } of versions) {
    const span = last - first
    // Repartidas a lo largo del día; si no alcanzan separadas, una tras otra.
    const even = spreadOut && span / v.count >= length
    for (let k = 0; k < v.count; k++) {
      const target = !spreadOut ? first : (even ? first + (k + 0.5) * (span / v.count) - length / 2 : first + k * length) + index * stagger
      const spot = earliest(matching, Math.min(Math.max(target, first), last)) ?? earliest(matching, first)
      if (!spot) {
        unplaced[v.id] = (unplaced[v.id] ?? 0) + 1
        continue
      }
      placements.push({ versionId: v.id, roomId: spot.roomId, start: spot.start })
      occupied.push({ roomId: spot.roomId, start: spot.start, end: spot.start + length })
    }
  }
  placements.sort((a, b) => a.start - b.start)
  return { placements, unplaced }
}

/** Funciones del plan que chocan con lo programado o con otra del mismo plan (se marca la posterior). */
export function clashes(items: { id: string; roomId: string; start: number }[], busy: Busy[], durationMinutes: number, cleaningMinutes: number): Set<string> {
  const length = durationMinutes + cleaningMinutes
  const bad = new Set<string>()
  const taken: Busy[] = [...busy]
  for (const item of [...items].sort((a, b) => a.start - b.start)) {
    if (overlaps(taken, item.roomId, item.start, item.start + length)) bad.add(item.id)
    else taken.push({ roomId: item.roomId, start: item.start, end: item.start + length })
  }
  return bad
}

/**
 * Sala libre para una función a cierta hora: primero la que ya tiene; si choca, la primera
 * compatible que esté libre. `null` si ninguna lo está.
 */
export function freeRoom(
  matching: SuggestRoom[], current: string, start: number, others: { roomId: string; start: number }[], busy: Busy[],
  durationMinutes: number, cleaningMinutes: number
): string | null {
  const length = durationMinutes + cleaningMinutes
  const taken: Busy[] = [...busy, ...others.map(o => ({ roomId: o.roomId, start: o.start, end: o.start + length }))]
  const ordered = [...matching.filter(r => r.id === current), ...matching.filter(r => r.id !== current)]
  return ordered.find(r => !overlaps(taken, r.id, start, start + length))?.id ?? null
}
