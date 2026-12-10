/** Búsqueda sin acentos ni mayúsculas. */
export function normalizeText(value: string): string {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()
}

/**
 * Para buscar: además de acentos y mayúsculas, ignora marcas (® ™ ©), apóstrofos, «&» y signos.
 * Así «icee» encuentra «ICEE®», «mms» encuentra «M&M's®» y «topo chico» encuentra «Topo-Chico®».
 */
export function searchText(value: string): string {
  return normalizeText(value).replace(/[®™©'’`&.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

/**
 * Qué tan bien coincide un nombre con la búsqueda, para ordenar: 0 es el nombre exacto, 1 empieza igual,
 * 2 cada palabra empieza una palabra del nombre, 3 el nombre las contiene y 4 solo coincide en `extra`
 * (opciones, categoría…). `null` si alguna palabra no aparece en ningún lado.
 */
export function matchRank(name: string, extra: string, query: string): number | null {
  const q = searchText(query)
  const words = q.split(' ').filter(Boolean)
  if (!words.length) return 4
  const title = searchText(name)
  const all = `${title} ${searchText(extra)}`
  if (!words.every(word => all.includes(word))) return null
  if (title === q) return 0
  if (title.startsWith(q)) return 1
  const titleWords = title.split(' ')
  if (words.every(word => titleWords.some(t => t.startsWith(word)))) return 2
  if (words.every(word => title.includes(word))) return 3
  return 4
}

/** Ordena por `matchRank` y, entre iguales, conserva el orden original. */
export function rankBy<T>(items: T[], query: string, name: (item: T) => string, extra: (item: T) => string): T[] {
  return items
    .map((item, index) => ({ item, index, rank: matchRank(name(item), extra(item), query) }))
    .filter((x): x is { item: T; index: number; rank: number } => x.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(x => x.item)
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/** Color estable a partir de un texto, para el arte sin imágenes. */
export function hashHue(value: string): number {
  let hash = 2166136261
  for (const char of value) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  return (hash >>> 0) % 360
}

/** Folio de boletos ya normalizado: CIN-XXXX-XXXX-XXXX en Crockford Base32. */
export const TICKET_CODE_PATTERN = /^CIN-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/
const CODE_BODY = /^([0-9A-HJKMNP-TV-Z]{4})([0-9A-HJKMNP-TV-Z]{4})([0-9A-HJKMNP-TV-Z]{4})$/

/**
 * Normaliza lo que escribe el cliente: acepta espacios, guiones, minúsculas y el prefijo opcional.
 * En los 12 caracteres del código, O se lee como 0 e I/L como 1 (Crockford); el prefijo no se toca.
 */
export function completeTicketCode(value: string): string | null {
  const compact = value.toUpperCase().replace(/[\s-]/g, '').replace(/^CIN/, '')
  const match = CODE_BODY.exec(compact.replace(/O/g, '0').replace(/[IL]/g, '1'))
  return match ? `CIN-${match[1]}-${match[2]}-${match[3]}` : null
}
