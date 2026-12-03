import { useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CalendarPlus, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import MovieDialog from './MovieDialog'
import { keys, useMovies } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { Movie } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { hashHue, normalizeText } from '@/shared/lib/text'
import './MoviesView.css'

export default function MoviesView() {
  const store = useSession()
  const { movies: port } = useServices()
  const queryClient = useQueryClient()
  const movies = useMovies()
  const [search, setSearch] = useState('')
  // "all", "scheduled", "events" o un código de pelicula.categoria.
  const [filter, setFilter] = useState('all')
  const [editing, setEditing] = useState<Movie | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)

  const categoryName = (code: string) => store.reference?.movieCategories.find(c => c.code === code)?.name ?? code
  const shown = (movies.data ?? [])
    .filter(movie => filter === 'all' ? true
      : filter === 'scheduled' ? movie.upcomingScreenings > 0
        : filter === 'events' ? movie.isSpecialEvent : movie.category === filter)
    .filter(movie => normalizeText(`${movie.title} ${movie.genres.join(' ')} ${movie.cast.map(p => p.name).join(' ')}`).includes(normalizeText(search)))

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
        <div className="field grow search">
          <label htmlFor="buscar-pelicula" className="visually-hidden">Buscar película</label>
          <Search size={17} aria-hidden="true" />
          <input id="buscar-pelicula" value={search} onChange={event => setSearch(event.target.value)} className="input" type="search" placeholder="Título, género o reparto" />
        </div>
        <div className="field">
          <label htmlFor="filtro-categoria" className="visually-hidden">Categoría</label>
          <select id="filtro-categoria" value={filter} onChange={event => setFilter(event.target.value)} className="select">
            <option value="all">Todas</option>
            <option value="scheduled">Con funciones programadas</option>
            <option value="events">Eventos especiales</option>
            {store.reference?.movieCategories.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
        </div>
        <span className="count">{shown.length} {shown.length === 1 ? 'película' : 'películas'}</span>
      </div>

      <StateView loading={movies.isPending} error={movies.error} empty={!shown.length} skeleton="cards"
        emptyTitle="No hay películas con estos criterios" onRetry={() => void movies.refetch()}>
        <ul className="grid" role="list">
          {shown.map(movie => (
            <li key={movie.id} className="panel card">
              <div className="art" style={{ '--hue': hashHue(movie.title) } as CSSProperties} aria-hidden="true">
                <span className="rating">{movie.rating}</span>
                <span className="initials">{movie.title.split(' ').filter(w => w.length > 2).slice(0, 2).map(w => w[0]).join('').toUpperCase()}</span>
                {movie.posterUrl && <Poster url={movie.posterUrl} />}
              </div>
              <div className="body">
                <div className="tags">
                  <span className="pill muted">{categoryName(movie.category)}</span>
                  {movie.isSpecialEvent && <span className="pill info">Evento especial</span>}
                </div>
                <h2>{movie.title}</h2>
                <p className="meta">{movie.genres.join(', ')} · {movie.durationMinutes} min</p>
                <p className="meta"><strong>{movie.upcomingScreenings}</strong> {movie.upcomingScreenings === 1 ? 'función programada' : 'funciones programadas'}</p>
                <div className="actions">
                  {store.can('screenings.manage') && (
                    <Link to={`/funciones/programar?pelicula=${encodeURIComponent(movie.id)}`} className="btn btn-secondary btn-small">
                      <CalendarPlus size={15} /> Programar
                    </Link>
                  )}
                  <button type="button" className="action" aria-label={`Editar ${movie.title}`} onClick={() => open(movie)}><Pencil size={15} /> Editar</button>
                  <button type="button" className="action danger" aria-label={`Retirar ${movie.title}`} disabled={movie.upcomingScreenings > 0}
                    title={movie.upcomingScreenings ? 'Tiene funciones programadas' : undefined} onClick={() => void retire(movie)}><Trash2 size={15} /> Retirar</button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </StateView>

      <MovieDialog open={dialogOpen} movie={editing} onClose={() => setDialogOpen(false)} />
    </section>
  )
}

/** Póster sobre las iniciales: si la imagen no carga, se oculta y quedan las iniciales. */
function Poster({ url }: { url: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return <img className="poster" src={url} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
}
