import { describe, expect, it } from 'vitest'
import type { Movie } from './models'
import { matchReason, searchMovies } from './movieSearch'

const movie = (id: string, title: string, extra: Partial<Movie> = {}): Movie => ({
  id, version: 1, title, slug: id, rating: 'B', genres: ['DRAMA'], durationMinutes: 100, synopsis: '', category: 'cartelera',
  isSpecialEvent: false, posterUrl: null, bannerUrl: null, trailerUrl: null, vistaId: null, cast: [],
  releaseDate: null, presaleFrom: null, lastDay: null, upcomingScreenings: 0, ...extra
})

const movies = [
  movie('1', 'El último verano', { durationMinutes: 107, releaseDate: '2026-11-01' }),
  movie('2', 'Verano azul', { upcomingScreenings: 3, durationMinutes: 90 }),
  movie('3', 'Ciudad de sombras', { cast: [{ name: 'Sofía Verástegui', role: 'actor' }], releaseDate: '2026-12-01' }),
  movie('4', 'Ávalon', { genres: ['TERROR'], vistaId: 'HO123', durationMinutes: 140 }),
  movie('5', 'Elverano', {})
]
const titles = (list: Movie[]) => list.map(m => m.title)

describe('búsqueda de películas', () => {
  it('pone primero lo que empieza con lo escrito, luego palabras, luego el resto del título', () => {
    expect(titles(searchMovies(movies, 'vera'))).toEqual(['Verano azul', 'El último verano', 'Elverano', 'Ciudad de sombras'])
  })

  it('ignora acentos y mayúsculas', () => {
    expect(titles(searchMovies(movies, 'AVALON'))).toEqual(['Ávalon'])
  })

  it('busca en reparto, género e ID de Vista solo si se pide', () => {
    expect(titles(searchMovies(movies, 'terror'))).toEqual(['Ávalon'])
    expect(titles(searchMovies(movies, 'ho123'))).toEqual(['Ávalon'])
    expect(searchMovies(movies, 'terror', 'relevance', false)).toEqual([])
    expect(matchReason(movies[2]!, 'verast')).toBe('Reparto: Sofía Verástegui')
  })

  it('sin búsqueda, la relevancia pone primero las que tienen funciones', () => {
    expect(titles(searchMovies(movies, ''))[0]).toBe('Verano azul')
  })

  it('ordena por título, duración, estreno (sin fecha al final) y recientes', () => {
    expect(titles(searchMovies(movies, '', 'title-asc'))).toEqual(['Ávalon', 'Ciudad de sombras', 'El último verano', 'Elverano', 'Verano azul'])
    expect(titles(searchMovies(movies, '', 'duration-desc'))[0]).toBe('Ávalon')
    expect(titles(searchMovies(movies, '', 'release-desc')).slice(0, 2)).toEqual(['Ciudad de sombras', 'El último verano'])
    expect(titles(searchMovies(movies, '', 'release-asc')).slice(0, 2)).toEqual(['El último verano', 'Ciudad de sombras'])
    expect(titles(searchMovies(movies, '', 'newest'))[0]).toBe('Elverano')
  })
})
