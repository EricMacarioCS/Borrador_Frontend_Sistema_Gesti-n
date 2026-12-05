/**
 * Reglas de los niveles del Club (`nivel_club`). Los niveles forman una escalera de visitas por semestre:
 * el primero empieza en 0, cada uno empieza justo después del anterior y solo el último no tiene límite.
 * Así cada socio cae en un solo nivel. El servidor revisa lo mismo al guardar.
 */
export interface LadderStep {
  name: string
  minVisits: number
  maxVisits: number | null
}

/** Primer problema de la escalera, en palabras para el usuario; `null` si está bien. */
export function ladderProblem(levels: LadderStep[]): string | null {
  const sorted = [...levels].sort((a, b) => a.minVisits - b.minVisits)
  const names = sorted.map(l => l.name.trim().toLowerCase())
  if (names.some(n => !n)) return 'Cada nivel necesita nombre.'
  if (new Set(names).size !== names.length) return 'Dos niveles tienen el mismo nombre.'
  if (sorted.length && sorted[0]!.minVisits !== 0) return `El primer nivel (${sorted[0]!.name}) debe empezar en 0 visitas.`
  for (let i = 0; i < sorted.length; i++) {
    const level = sorted[i]!
    const next = sorted[i + 1]
    if (!next) return level.maxVisits === null ? null : `El último nivel (${level.name}) debe quedar sin límite de visitas.`
    if (level.maxVisits === null) return `Solo el último nivel puede quedar sin límite; ${level.name} no lo es.`
    if (next.minVisits !== level.maxVisits + 1) return `${next.name} debe empezar en ${level.maxVisits + 1} visitas, justo después de ${level.name}.`
  }
  return null
}
