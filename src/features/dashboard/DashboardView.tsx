import { useState } from 'react'
import { Link } from 'react-router'
import { useQueries } from '@tanstack/react-query'
import { Armchair, BadgePercent, CalendarDays, CalendarPlus, CircleCheck, Clapperboard, MapPin, PackageX, Popcorn, Sparkles, Tags, Ticket, TriangleAlert } from 'lucide-react'
import { keys, useMovies, useScreenings } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import StateView from '@/shared/ui/StateView'
import { addDays } from '@/shared/lib/datetime'
import './DashboardView.css'

const count = (n: number) => n.toLocaleString('es-MX')

/**
 * Panel operativo: cifras del día y pendientes. No muestra ventas ni ingresos;
 * esas cifras se consultan en Vista y en los sistemas de la cadena.
 */
export default function DashboardView() {
  const store = useSession()
  const { products: productsPort } = useServices()
  const today = store.today()
  const weekEnd = addDays(today, 6)

  const [complexId, setComplexId] = useState('')
  const scopeComplexes = complexId ? store.complexes.filter(c => c.id === complexId) : store.complexes
  const week = useScreenings({ from: today, to: weekEnd, complexId: complexId || undefined })
  const movies = useMovies()

  const todays = (week.data ?? []).filter(s => s.date === today && s.active)

  /* Cartelera: funciones activas de la semana y categoría de cada película (pelicula.categoria). */
  const scheduledMovieIds = new Set((week.data ?? []).filter(s => s.active).map(s => s.movieId))
  const showing = (movies.data ?? []).filter(m => scheduledMovieIds.has(m.id))
  const releases = (movies.data ?? []).filter(m => m.category === 'estreno' || m.category === 'preventa')
    .sort((a, b) => a.title.localeCompare(b.title, 'es'))

  /* Dulcería: productos marcados como no disponibles en los complejos que se ven */
  const showProducts = store.can('products.manage')
  const catalogs = useQueries({
    queries: (showProducts ? scopeComplexes : []).map(complex => ({
      queryKey: keys.catalog(complex.id),
      queryFn: ({ signal }: { signal: AbortSignal }) => productsPort.catalog(complex.id, signal)
    }))
  })
  const unavailable = catalogs
    .flatMap(query => query.data ?? [])
    .filter(entry => !entry.available)
    .map(entry => ({ key: `${entry.complexId}-${entry.product.id}`, name: entry.product.name, complex: store.complexName(entry.complexId) }))
  const catalogsLoading = catalogs.some(query => query.isPending)

  const canSchedule = store.can('screenings.manage')
  const quickLinks = [
    { to: '/funciones', label: 'Funciones', Icon: CalendarDays, show: canSchedule },
    { to: '/peliculas', label: 'Películas', Icon: Clapperboard, show: store.can('movies.manage') },
    { to: '/dulceria', label: 'Dulcería', Icon: Popcorn, show: showProducts },
    { to: '/tarifas', label: 'Tarifas', Icon: Tags, show: store.can('prices.manage') },
    { to: '/promociones', label: 'Promociones', Icon: BadgePercent, show: store.can('promotions.manage') }
  ].filter(link => link.show)

  const metrics = [
    { label: 'Funciones hoy', value: week.isPending ? '—' : count(todays.length), Icon: Ticket, tone: 'time' },
    { label: 'En cartelera', value: movies.isPending || week.isPending ? '—' : count(showing.length), Icon: Clapperboard, tone: 'film' },
    { label: 'Estrenos', value: movies.isPending ? '—' : count(releases.length), Icon: Sparkles, tone: 'new' },
    { label: 'Salas', value: count(scopeComplexes.reduce((sum, c) => sum + c.roomCount, 0)), Icon: Armchair, tone: 'cx' }
  ]

  return (
    <section className="dashboard-view">
      <div className="page-head">
        <h1>Inicio</h1>
        <div className="page-actions">
          {store.complexes.length > 1 && (
            <div className="field scope">
              <label htmlFor="d-complejo" className="visually-hidden">Complejo</label>
              <select id="d-complejo" value={complexId} onChange={event => setComplexId(event.target.value)} className="select">
                <option value="">Toda la cadena</option>
                {store.complexes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}
          {canSchedule && <Link to="/funciones/programar" className="btn btn-primary"><CalendarPlus size={16} /> Programar</Link>}
        </div>
      </div>

      <div className="metrics">
        {metrics.map(({ label, value, Icon, tone }) => (
          <article key={label} className="panel metric">
            <span className={`metric-icon ${tone}`}><Icon size={24} strokeWidth={1.75} aria-hidden="true" /></span>
            <strong>{value}</strong>
            <span className="label">{label}</span>
          </article>
        ))}
      </div>

      {quickLinks.length > 0 && (
        <nav className="quick" aria-label="Accesos rápidos">
          {quickLinks.map(({ to, label, Icon }) => <Link key={to} to={to} className="panel"><Icon size={28} strokeWidth={1.5} aria-hidden="true" />{label}</Link>)}
        </nav>
      )}

      <div className="grid">
        <article className="panel">
          <div className="panel-head"><h2><Sparkles size={18} aria-hidden="true" />Estrenos</h2></div>
          <StateView loading={movies.isPending || week.isPending} error={movies.error ?? week.error} empty={!releases.length} skeleton="rows"
            emptyTitle="Sin estrenos" onRetry={() => { void movies.refetch(); void week.refetch() }}>
            <ul className="list" role="list">
              {releases.map(m => {
                const scheduled = scheduledMovieIds.has(m.id)
                return (
                  <li key={m.id}>
                    {scheduled
                      ? <CircleCheck size={18} className="ok" role="img" aria-label="Con funciones esta semana" />
                      : <TriangleAlert size={18} className="warn" role="img" aria-label="Sin funciones esta semana" />}
                    <strong>{m.title}</strong>
                    <span className="meta" title="Funciones programadas"><CalendarDays size={15} aria-hidden="true" />{count(m.upcomingScreenings)}<span className="visually-hidden"> funciones programadas</span></span>
                    {!scheduled && canSchedule && <Link to="/funciones/programar" className="icon-btn" aria-label={`Programar ${m.title}`} title="Programar"><CalendarPlus size={17} /></Link>}
                  </li>
                )
              })}
            </ul>
          </StateView>
        </article>

        {showProducts && (
          <article className="panel">
            <div className="panel-head"><h2><PackageX size={18} aria-hidden="true" />Agotados</h2></div>
            <StateView loading={catalogsLoading} empty={!unavailable.length} skeleton="rows" emptyTitle="Todo disponible">
              <ul className="list" role="list">
                {unavailable.map(item => (
                  <li key={item.key}>
                    <Popcorn size={18} className="off" aria-hidden="true" />
                    <strong>{item.name}</strong>
                    <span className="meta"><MapPin size={15} aria-hidden="true" />{item.complex}</span>
                  </li>
                ))}
              </ul>
            </StateView>
          </article>
        )}
      </div>
    </section>
  )
}
