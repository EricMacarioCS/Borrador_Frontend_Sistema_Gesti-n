import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Archive, CalendarCheck, CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Clapperboard, Clock, Film, Flame, History, LayoutGrid, Pencil, Plus,
  Search, ShieldCheck, Sparkles, Ticket, Trash2, type LucideIcon
} from 'lucide-react'
import MoviePoster from './MoviePoster'
import MovieDialog from './MovieDialog'
import { keys, useMovies } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { Movie } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { normalizeText, plural } from '@/shared/lib/text'
import { formatDate } from '@/shared/lib/datetime'
import './MoviesView.css'

/** Color e ícono de cada sección; las categorías que no estén aquí usan el estilo general. */
const SECTION_STYLE: Record<string, { tone: string; Icon: LucideIcon }> = {
  estreno: { tone: 'red', Icon: Flame },
  preventa: { tone: 'purple', Icon: Ticket },
  cartelera: { tone: 'blue', Icon: Film },
  'garantia-cinepolis': { tone: 'amber', Icon: ShieldCheck },
  evento: { tone: 'teal', Icon: Sparkles }
}
const SECTION_ORDER = Object.keys(SECTION_STYLE)
const sectionStyle = (code: string) => SECTION_STYLE[code] ?? { tone: 'blue', Icon: Clapperboard }
const rank = (code: string) => (SECTION_ORDER.indexOf(code) + 1) || SECTION_ORDER.length + 1

/**
 * Primero las que tienen más funciones por venir; entre iguales (por ejemplo, las que están fuera de cartelera, todas con 0),
 * la que tuvo función más reciente, y al final por título.
 */
const byActivity = (a: Movie, b: Movie) =>
  b.upcomingScreenings - a.upcomingScreenings ||
  (b.lastScreeningDate ?? '').localeCompare(a.lastScreeningDate ?? '') ||
  a.title.localeCompare(b.title, 'es')

export default function MoviesView() {
  const store = useSession()
  const { movies: port } = useServices()
  const queryClient = useQueryClient()
  const movies = useMovies()
  const [search, setSearch] = useState('')
  // "all" o un código de pelicula.categoria.
  // El Inicio puede abrir la vista ya filtrada: ?categoria=estreno o ?con-funciones=1.
  const [params] = useSearchParams()
  const [filter, setFilter] = useState(() => params.get('categoria') ?? 'all')
  const [onlyScheduled, setOnlyScheduled] = useState(() => params.get('con-funciones') === '1')
  /** Por defecto solo las que están en cartelera; las viejas se ven aparte para que no llenen el catálogo. */
  const [archived, setArchived] = useState(false)
  const [slide, setSlide] = useState(0)
  const [editing, setEditing] = useState<Movie | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)

  const categoryName = (code: string) => store.reference?.movieCategories.find(c => c.code === code)?.name ?? code
  const all = movies.data ?? []
  // Solo las categorías que tienen películas de este lado (en cartelera o fuera), más la elegida.
  const present = new Set(all.filter(movie => movie.inShowing !== archived).map(movie => movie.category))
  const categories = [...(store.reference?.movieCategories ?? [])]
    .filter(c => present.has(c.code) || c.code === filter)
    .sort((a, b) => rank(a.code) - rank(b.code))
  const matches = all
    .filter(movie => filter === 'all' || movie.category === filter)
    .filter(movie => !onlyScheduled || movie.upcomingScreenings > 0)
    .filter(movie => normalizeText(`${movie.title} ${movie.genres.join(' ')} ${movie.cast.map(p => p.name).join(' ')}`).includes(normalizeText(search)))
  const shown = matches.filter(movie => movie.inShowing !== archived)
  /** Las que coinciden con la búsqueda pero están del otro lado: se avisa para que no parezca que no existen. */
  const elsewhere = search.trim() ? matches.length - shown.length : 0
  const archivedCount = all.filter(movie => !movie.inShowing).length
  const sections = [...new Set(shown.map(movie => movie.category))].sort((a, b) => rank(a) - rank(b))
    .map(code => ({ code, items: shown.filter(movie => movie.category === code).sort(byActivity) }))

  /* Destacadas del carrusel: estrenos y preventas. */
  const featured = all.filter(movie => movie.inShowing && (movie.category === 'estreno' || movie.category === 'preventa'))
  const current = featured.length ? featured[slide % featured.length] : undefined
  const move = (step: number) => setSlide(value => (value + step + featured.length) % featured.length)
  const canSchedule = store.can('screenings.manage')
  const scheduleLink = (movie: Movie) => `/funciones/programar?pelicula=${encodeURIComponent(movie.id)}`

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
        <h1><Clapperboard size={26} aria-hidden="true" />Películas</h1>
        <button type="button" className="btn btn-cine" onClick={() => open(null)}><Plus size={17} /> Agregar</button>
      </div>

      {current && (
        <div className={`billboard tone-${sectionStyle(current.category).tone}`}>
          <MoviePoster movie={current} wide />
          <div className="billboard-info">
            <span className="flag">{categoryName(current.category)}</span>
            <h2>{current.title}</h2>
            <p>
              <span className={`rating r-${current.rating.toLowerCase()}`}>{current.rating}</span>
              <Clock size={15} aria-hidden="true" />{current.durationMinutes} min
            </p>
            {canSchedule && <Link to={scheduleLink(current)} className="btn btn-cine"><CalendarPlus size={16} /> Programar</Link>}
          </div>
          {featured.length > 1 && (
            <>
              <button type="button" className="arrow prev" aria-label="Destacada anterior" onClick={() => move(-1)}><ChevronLeft size={22} /></button>
              <button type="button" className="arrow next" aria-label="Destacada siguiente" onClick={() => move(1)}><ChevronRight size={22} /></button>
              <div className="dots" aria-hidden="true">{featured.map(movie => <span key={movie.id} className={movie.id === current.id ? 'on' : ''} />)}</div>
            </>
          )}
        </div>
      )}

      <div className="filters">
        <div className="showing" role="group" aria-label="Vigencia">
          <button type="button" aria-pressed={!archived} onClick={() => setArchived(false)}><Film size={16} aria-hidden="true" />En cartelera<span>{all.length - archivedCount}</span></button>
          <button type="button" aria-pressed={archived} onClick={() => setArchived(true)}><Archive size={16} aria-hidden="true" />Fuera de cartelera<span>{archivedCount}</span></button>
        </div>
        <div className="cats" role="group" aria-label="Categoría">
          <button type="button" className="cat tone-red" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}><LayoutGrid size={16} aria-hidden="true" />Todas</button>
          {categories.map(c => {
            const { tone, Icon } = sectionStyle(c.code)
            return <button key={c.code} type="button" className={`cat tone-${tone}`} aria-pressed={filter === c.code} onClick={() => setFilter(c.code)}><Icon size={16} aria-hidden="true" />{c.name}</button>
          })}
        </div>
        <div className="field search">
          <label htmlFor="buscar-pelicula" className="visually-hidden">Buscar película</label>
          <Search size={17} aria-hidden="true" />
          <input id="buscar-pelicula" value={search} onChange={event => setSearch(event.target.value)} className="input" type="search" placeholder="Buscar" />
        </div>
        <button type="button" className="cat tone-teal" aria-pressed={onlyScheduled} onClick={() => setOnlyScheduled(value => !value)}><CalendarCheck size={16} aria-hidden="true" />Con funciones</button>
      </div>

      {archived && <p className="notice small archive-note"><History size={15} aria-hidden="true" />Películas sin funciones en los últimos 30 días (las de preventa nunca se archivan). Vuelven solas a la cartelera en cuanto les programas una función.</p>}
      {elsewhere > 0 && (
        <p className="notice small archive-note">
          <Search size={15} aria-hidden="true" />{plural(elsewhere, archived ? 'película en cartelera coincide' : 'película fuera de cartelera coincide', archived ? 'películas en cartelera coinciden' : 'películas fuera de cartelera coinciden')} con la búsqueda.
          <button type="button" className="link-button" onClick={() => setArchived(!archived)}>Ver {elsewhere === 1 ? 'esa' : 'esas'}</button>
        </p>
      )}

      <StateView loading={movies.isPending} error={movies.error} empty={!shown.length} skeleton="cards"
        emptyTitle={archived ? 'No hay películas fuera de cartelera con estos criterios' : 'No hay películas en cartelera con estos criterios'} onRetry={() => void movies.refetch()}>
        {sections.map(section => {
          const { tone, Icon } = sectionStyle(section.code)
          return (
            <section key={section.code} className={`shelf tone-${tone}`}>
              <header>
                <span className="shelf-icon"><Icon size={20} aria-hidden="true" /></span>
                <h2>{categoryName(section.code)}</h2>
                <span className="shelf-count">{section.items.length}</span>
              </header>
              <ul className="grid" role="list">
                {section.items.map(movie => (
                  <li key={movie.id} className={`card${movie.inShowing ? '' : ' card-archived'}`}>
                    <div className="frame">
                      <MoviePoster movie={movie} />
                      <span className={`rating r-${movie.rating.toLowerCase()}`} title="Clasificación">{movie.rating}</span>
                      <div className="tools">
                        <button type="button" aria-label={`Editar ${movie.title}`} title="Editar" onClick={() => open(movie)}><Pencil size={15} /></button>
                        <button type="button" className="danger" aria-label={`Retirar ${movie.title}`} disabled={movie.upcomingScreenings > 0}
                          title={movie.upcomingScreenings ? 'Tiene funciones programadas' : 'Retirar'} onClick={() => void retire(movie)}><Trash2 size={15} /></button>
                      </div>
                    </div>
                    <h3>{movie.title}</h3>
                    <p className="meta">
                      <span title="Duración"><Clock size={14} aria-hidden="true" />{movie.durationMinutes} min</span>
                      {movie.inShowing
                        ? <span title="Funciones programadas"><CalendarDays size={14} aria-hidden="true" />{movie.upcomingScreenings}<span className="visually-hidden"> funciones programadas</span></span>
                        : <span title="Última función"><History size={14} aria-hidden="true" />{movie.lastScreeningDate ? formatDate(movie.lastScreeningDate, 'short') : 'Sin funciones'}</span>}
                    </p>
                    <p className="genres">{movie.genres.map(genre => <span key={genre}>{genre}</span>)}</p>
                    {canSchedule && <Link to={scheduleLink(movie)} className="btn btn-cine btn-small"><CalendarPlus size={15} /> Programar</Link>}
                  </li>
                ))}
              </ul>
            </section>
          )
        })}
      </StateView>

      <MovieDialog open={dialogOpen} movie={editing} onClose={() => setDialogOpen(false)} />
    </section>
  )
}
