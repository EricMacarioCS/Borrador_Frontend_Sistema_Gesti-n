import { useState, type CSSProperties } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowUpDown, CalendarPlus, Pencil, Plus, Trash2 } from 'lucide-react'
import MovieDialog from './MovieDialog'
import MovieSearch from './MovieSearch'
import PosterImage from './PosterImage'
import { keys, useMovies } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import { STAGE_LABELS } from '@/domain/labels'
import type { Movie, MovieStage } from '@/domain/models'
import { isMovieSort, MOVIE_SORTS, searchMovies, type MovieSort } from '@/domain/movieSearch'
import { movieStage } from '@/domain/rules'
import StateView from '@/shared/ui/StateView'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { hashHue } from '@/shared/lib/text'
import './MoviesView.css'

type StageFilter = 'all' | MovieStage | 'events'
const STAGE_FILTERS: { value: StageFilter; label: string }[] = [
  { value: 'all', label: 'Vigentes' },
  { value: 'now-showing', label: 'En cartelera' },
  { value: 'premiere', label: 'Estreno' },
  { value: 'presale', label: 'Preventa' },
  { value: 'coming-soon', label: 'Próximamente' },
  { value: 'events', label: 'Eventos especiales' },
  { value: 'finished', label: 'Finalizadas' }
]
const isStageFilter = (value: string | null): value is StageFilter => STAGE_FILTERS.some(f => f.value === value)

const STAGE_TONE: Record<MovieStage, string> = { 'coming-soon': 'info', 'presale': 'warning', 'premiere': 'success', 'now-showing': 'success', 'finished': 'muted' }

export default function MoviesView() {
  const store = useSession()
  const { movies: port } = useServices()
  const queryClient = useQueryClient()
  const movies = useMovies()
  // Búsqueda, etapa y orden viven en la dirección: se conservan al recargar y se pueden compartir.
  const [params, setParams] = useSearchParams()
  const search = params.get('q') ?? ''
  const filterParam = params.get('etapa')
  const filter: StageFilter = isStageFilter(filterParam) ? filterParam : 'all'
  const sortParam = params.get('orden')
  const sort: MovieSort = isMovieSort(sortParam) ? sortParam : 'relevance'
  function setParam(key: string, value: string, fallback: string) {
    setParams(current => {
      const next = new URLSearchParams(current)
      if (!value || value === fallback) next.delete(key)
      else next.set(key, value)
      return next
    }, { replace: true })
  }
  const [editing, setEditing] = useState<Movie | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)

  const stageOf = (movie: Movie) => movieStage(movie, store.today())
  const categoryName = (code: string) => store.reference?.movieCategories.find(c => c.code === code)?.name ?? code
  const all = movies.data ?? []
  const inStage = all.filter(movie => filter === 'all' ? stageOf(movie) !== 'finished'
    : filter === 'events' ? movie.isSpecialEvent : stageOf(movie) === filter)
  const shown = searchMovies(inStage, search, sort)
  const filtered = Boolean(search.trim()) || filter !== 'all'

  function open(movie: Movie | null) {
    setEditing(movie)
    setDialogOpen(true)
  }

  const remove = useMutation({
    mutationFn: (movie: Movie) => port.remove(movie.id, movie.version),
    onSuccess: (_, movie) => {
      void queryClient.invalidateQueries({ queryKey: keys.movies() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(`${movie.title} se retiró del catálogo.`)
    },
    onError: toastError
  })

  async function retire(movie: Movie) {
    const ok = await confirmAction({ title: `Retirar ${movie.title}`, text: 'Se quitará del catálogo. Solo es posible si no tiene funciones.', confirmLabel: 'Retirar', danger: true })
    if (ok) remove.mutate(movie)
  }

  return (
    <section className="movies-view">
      <div className="page-head">
        <div>
          <h1>Películas</h1>
          <p>Catálogo de películas y eventos especiales de toda la cadena. Dónde se exhiben lo deciden sus funciones.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => open(null)}><Plus size={17} /> Agregar película</button>
      </div>

      <div className="toolbar">
        <MovieSearch movies={inStage} query={search} onQuery={value => setParam('q', value, '')} onPick={open} />
        <div className="field">
          <label htmlFor="filtro-etapa" className="visually-hidden">Etapa</label>
          <select id="filtro-etapa" value={filter} onChange={event => setParam('etapa', event.target.value, 'all')} className="select">
            {STAGE_FILTERS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </div>
        <div className="field sort">
          <label htmlFor="orden-peliculas" className="visually-hidden">Ordenar por</label>
          <ArrowUpDown size={16} aria-hidden="true" />
          <select id="orden-peliculas" value={sort} onChange={event => setParam('orden', event.target.value, 'relevance')} className="select" title="Ordenar por">
            {MOVIE_SORTS.map(s => <option key={s.value} value={s.value}>{s.value === 'relevance' && !search.trim() ? 'Recomendado' : s.label}</option>)}
          </select>
        </div>
        <span className="count" aria-live="polite">
          {filtered ? `${shown.length} de ${all.length}` : shown.length} {(filtered ? all.length : shown.length) === 1 ? 'película' : 'películas'}
        </span>
        {filtered && <button type="button" className="action" onClick={() => setParams({}, { replace: true })}>Limpiar filtros</button>}
      </div>

      <StateView loading={movies.isPending} error={movies.error} empty={!shown.length} skeleton="cards"
        emptyTitle="No hay películas con estos criterios" onRetry={() => void movies.refetch()}>
        <ul className="grid" role="list">
          {shown.map(movie => (
            <li key={movie.id} className="panel card">
              <div className="art" style={{ '--hue': hashHue(movie.title) } as CSSProperties}>
                <span className="initials" aria-hidden="true">{movie.title.split(' ').filter(w => w.length > 2).slice(0, 2).map(w => w[0]).join('').toUpperCase()}</span>
                {movie.posterUrl && <PosterImage url={movie.posterUrl} className="poster" />}
                <span className="rating" title="Clasificación">{movie.rating}</span>
                {movie.upcomingScreenings > 0 && (
                  <span className="live" title={`${movie.upcomingScreenings} funciones programadas`}>
                    <span className="dot" aria-hidden="true" />{movie.upcomingScreenings}<span className="visually-hidden"> funciones programadas</span>
                  </span>
                )}
                <span className="overlay">
                  <span className={`pill ${STAGE_TONE[stageOf(movie)]}`}>{STAGE_LABELS[stageOf(movie)]}</span>
                  {movie.isSpecialEvent && <span className="pill info">Evento</span>}
                </span>
                {/* Acciones: aparecen al pasar el mouse (en pantallas táctiles, siempre). */}
                <div className="hover-actions">
                  {store.can('screenings.manage') && stageOf(movie) !== 'finished' && (
                    <Link to={`/funciones/programar?pelicula=${encodeURIComponent(movie.id)}`} className="btn btn-small hover-primary">
                      <CalendarPlus size={15} /> Programar
                    </Link>
                  )}
                  <span className="icon-actions">
                    <button type="button" className="icon-action" aria-label={`Editar ${movie.title}`} title="Editar" onClick={() => open(movie)}><Pencil size={15} /></button>
                    <button type="button" className="icon-action danger" aria-label={`Retirar ${movie.title}`} disabled={movie.upcomingScreenings > 0}
                      title={movie.upcomingScreenings ? 'No se puede retirar: tiene funciones programadas' : 'Retirar del catálogo'} onClick={() => void retire(movie)}><Trash2 size={15} /></button>
                  </span>
                </div>
              </div>
              <div className="body">
                {/* Solo el título; el resto de los datos está en el formulario. El área del botón cubre toda la tarjeta. */}
                <h2>
                  <button type="button" className="card-open" onClick={() => open(movie)}
                    title={`${movie.title}
${movie.genres.slice(0, 2).join(', ')} · ${hours(movie.durationMinutes)} · ${categoryName(movie.category)}`}>
                    {movie.title}
                  </button>
                </h2>
              </div>
            </li>
          ))}
        </ul>
      </StateView>

      <MovieDialog open={dialogOpen} movie={editing} onClose={() => setDialogOpen(false)} />
    </section>
  )
}

const hours = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`
