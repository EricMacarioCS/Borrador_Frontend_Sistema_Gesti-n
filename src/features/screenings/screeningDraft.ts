/**
 * Borrador de programación: varias películas acomodadas que todavía no existen en la base.
 * Vive en el navegador (por usuario y complejo) para no perderse al cerrar la pestaña; nada se publica
 * hasta crear todas las funciones juntas, en una sola transacción del servidor.
 */
import type { ScreeningItem } from '@/domain/models'
import { addDays } from '@/shared/lib/datetime'
import { minutesOf } from './dayCalendar'
import type { Busy } from './suggest'

export interface DraftEntry<Editor = unknown> {
  id: string
  movieId: string
  movieTitle: string
  durationMinutes: number
  /** Las funciones tal como se mandarán al servidor. */
  items: ScreeningItem[]
  /** Lo que había en la pantalla, para volver a abrir la película y corregirla. */
  editor: Editor
}

const PREFIX = 'cinepolis.borrador-funciones'
export const draftKey = (userId: string, complexId: string) => `${PREFIX}:${userId}:${complexId}`

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0
const isItem = (value: unknown): value is ScreeningItem => {
  const v = value as Partial<ScreeningItem> | null
  return !!v && isText(v.movieId) && isText(v.complexId) && isText(v.roomId) && isText(v.date) && isText(v.startTime) && isText(v.projection) && isText(v.language)
}
const isEntry = (value: unknown): value is DraftEntry => {
  const v = value as Partial<DraftEntry> | null
  return !!v && isText(v.id) && isText(v.movieId) && typeof v.movieTitle === 'string' && typeof v.durationMinutes === 'number' && Array.isArray(v.items)
}

/** Quita los días que ya pasaron y las películas que se quedan sin funciones. */
export function pruneDraft<E>(entries: DraftEntry<E>[], today: string): DraftEntry<E>[] {
  return entries.map(e => ({ ...e, items: e.items.filter(i => i.date >= today) })).filter(e => e.items.length > 0)
}

/** Lee el borrador guardado. Si está dañado o es de otra versión, se ignora: es solo un borrador. */
export function loadDraft<E>(key: string, today: string, storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): DraftEntry<E>[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(key) ?? 'null')
    if (!Array.isArray(parsed)) return []
    const entries = parsed.filter(isEntry).map(e => ({ ...e, items: e.items.filter(isItem) })) as DraftEntry<E>[]
    return pruneDraft(entries, today)
  } catch {
    return []
  }
}

export function saveDraft(key: string, entries: DraftEntry[], storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage) {
  try {
    if (entries.length) storage?.setItem(key, JSON.stringify(entries))
    else storage?.removeItem(key)
  } catch { /* Sin espacio o sin acceso: el borrador sigue en memoria mientras la pantalla esté abierta. */ }
}

/** Una función del borrador dibujada en un día: las de la noche anterior que pasan de medianoche quedan en negativo. */
export interface DraftBlock<E = unknown> { entry: DraftEntry<E>; item: ScreeningItem; index: number; start: number; end: number; cleanEnd: number; carried: boolean }

export function draftBlocksOn<E>(entries: DraftEntry<E>[], day: string, cleaning: number): DraftBlock<E>[] {
  const previous = addDays(day, -1)
  return entries.flatMap(entry => entry.items.flatMap((item, index): DraftBlock<E>[] => {
    const start = minutesOf(item.startTime)
    const end = start + entry.durationMinutes
    if (item.date === day) return [{ entry, item, index, start, end, cleanEnd: end + cleaning, carried: false }]
    if (item.date === previous && end + cleaning > 1440) return [{ entry, item, index, start: start - 1440, end: end - 1440, cleanEnd: end + cleaning - 1440, carried: true }]
    return []
  }))
}

/** Lo que el borrador ya ocupa ese día: cuenta como ocupado al sugerir y al acomodar otra película. */
export const draftBusy = (entries: DraftEntry[], day: string, cleaning: number): Busy[] =>
  draftBlocksOn(entries, day, cleaning).map(b => ({ roomId: b.item.roomId, start: b.start, end: b.cleanEnd }))

export const draftCount = (entries: DraftEntry[]) => entries.reduce((sum, e) => sum + e.items.length, 0)

/** Días del borrador (son de todas sus películas): el primero elegido y los demás de su semana. */
export interface DraftDays { date: string; days: string[] }
const daysKey = (key: string) => `${key}:dias`

/** Los días guardados que aún no pasan; `null` si no hay o ya pasaron todos. */
export function loadDraftDays(key: string, today: string, storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): DraftDays | null {
  try {
    const parsed = JSON.parse(storage?.getItem(daysKey(key)) ?? 'null') as Partial<DraftDays> | null
    const days = (Array.isArray(parsed?.days) ? parsed.days : []).filter((d): d is string => typeof d === 'string' && d >= today).sort()
    if (!days.length) return null
    const date = typeof parsed?.date === 'string' && parsed.date >= today ? parsed.date : days[0]!
    return { date, days }
  } catch {
    return null
  }
}

export function saveDraftDays(key: string, value: DraftDays | null, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage) {
  try {
    if (value) storage?.setItem(daysKey(key), JSON.stringify(value))
    else storage?.removeItem(daysKey(key))
  } catch { /* Solo es comodidad: si no se puede guardar, se eligen de nuevo. */ }
}
