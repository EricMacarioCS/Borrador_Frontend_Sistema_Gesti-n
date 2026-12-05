/**
 * Búsqueda y orden de películas. La usan el catálogo de Películas y el buscador de Funciones,
 * para que las dos pantallas encuentren y ordenen igual.
 */
import type { Movie } from './models'
import { normalizeText } from '@/shared/lib/text'

/** Qué tan bien coincide una película con lo escrito: 0 es la mejor; `null`, no coincide. */
export function matchRank(movie: Movie, query: string, deep = true): number | null {
  const q = normalizeText(query)
  if (!q) return 0
  const title = normalizeText(movie.title)
  if (title.startsWith(q)) return 0
  if (title.split(/[^a-z0-9ñ]+/).some(word => word.startsWith(q))) return 1
  if (title.includes(q)) return 2
  if (!deep) return null
  if (movie.cast.some(person => normalizeText(person.name).includes(q))) return 3
  if (movie.genres.some(genre => normalizeText(genre).includes(q))) return 4
  if (movie.vistaId && normalizeText(movie.vistaId) === q) return 4
  return null
}

/** Por qué coincidió, cuando no fue por el título (para explicarlo en la lista). */
export function matchReason(movie: Movie, query: string): string | null {
  const q = normalizeText(query)
  if (!q || normalizeText(movie.title).includes(q)) return null
  const person = movie.cast.find(p => normalizeText(p.name).includes(q))
  if (person) return `${person.role === 'director' ? 'Dirección' : 'Reparto'}: ${person.name}`
  const genre = movie.genres.find(g => normalizeText(g).includes(q))
  if (genre) return `Género: ${genre}`
  return movie.vistaId && normalizeText(movie.vistaId) === q ? `ID de Vista: ${movie.vistaId}` : null
}

export type MovieSort =
  | 'relevance' | 'title-asc' | 'title-desc' | 'scheduled'
  | 'release-desc' | 'release-asc' | 'duration-asc' | 'duration-desc' | 'newest'

export const MOVIE_SORTS: { value: MovieSort; label: string }[] = [
  { value: 'relevance', label: 'Relevancia' },
  { value: 'title-asc', label: 'Título (A–Z)' },
  { value: 'title-desc', label: 'Título (Z–A)' },
  { value: 'scheduled', label: 'Más funciones próximas' },
  { value: 'release-desc', label: 'Estreno más reciente' },
  { value: 'release-asc', label: 'Estreno más antiguo' },
  { value: 'duration-asc', label: 'Duración: más corta' },
  { value: 'duration-desc', label: 'Duración: más larga' },
  { value: 'newest', label: 'Agregadas recientemente' }
]

export const isMovieSort = (value: string | null): value is MovieSort => MOVIE_SORTS.some(s => s.value === value)

const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true })
const byTitle = (a: Movie, b: Movie) => collator.compare(a.title, b.title)
const hasUpcoming = (m: Movie) => (m.upcomingScreenings > 0 ? 1 : 0)
/** Los ids de la base son números; los del simulador traen prefijo. */
const idNumber = (m: Movie) => Number(m.id.replace(/\D/g, '')) || 0
/** Las películas sin fecha de estreno van siempre al final. */
const byRelease = (dir: 1 | -1) => (a: Movie, b: Movie) =>
  a.releaseDate === b.releaseDate ? 0 : !a.releaseDate ? 1 : !b.releaseDate ? -1 : dir * a.releaseDate.localeCompare(b.releaseDate)

const COMPARE: Record<Exclude<MovieSort, 'relevance'>, (a: Movie, b: Movie) => number> = {
  'title-asc': byTitle,
  'title-desc': (a, b) => byTitle(b, a),
  'scheduled': (a, b) => b.upcomingScreenings - a.upcomingScreenings,
  'release-desc': byRelease(-1),
  'release-asc': byRelease(1),
  'duration-asc': (a, b) => a.durationMinutes - b.durationMinutes,
  'duration-desc': (a, b) => b.durationMinutes - a.durationMinutes,
  'newest': (a, b) => idNumber(b) - idNumber(a)
}

/**
 * Filtra por lo escrito y ordena. "Relevancia" pone primero lo que mejor coincide;
 * a igual coincidencia (o sin búsqueda), las que tienen funciones próximas y luego por título.
 */
export function searchMovies(movies: readonly Movie[], query: string, sort: MovieSort = 'relevance', deep = true): Movie[] {
  const ranked = movies
    .map(movie => ({ movie, rank: matchRank(movie, query, deep) }))
    .filter((r): r is { movie: Movie; rank: number } => r.rank !== null)
  const compare = sort === 'relevance' ? null : COMPARE[sort]
  return ranked
    .sort((a, b) => (compare
      ? compare(a.movie, b.movie)
      : a.rank - b.rank || hasUpcoming(b.movie) - hasUpcoming(a.movie)) || byTitle(a.movie, b.movie))
    .map(r => r.movie)
}
