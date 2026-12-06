import { useState } from 'react'
import { Link } from 'react-router'
import { useQueries } from '@tanstack/react-query'
import { Armchair, CalendarDays, CalendarPlus, CircleCheck, Clapperboard, History, MapPin, PackageX, Popcorn, Sparkles, Ticket, TriangleAlert } from 'lucide-react'
import DashboardHero from './DashboardHero'
import ProgressRing from '@/shared/ui/ProgressRing'
import { keys, useMovies, useScreenings } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import ActivityList from '@/features/settings/ActivityList'
import StateView from '@/shared/ui/StateView'
import { addDays } from '@/shared/lib/datetime'
import './DashboardView.css'

const count = (n: number) => n.toLocaleString('es-MX')

/**
 * Inicio: cifras del día, lo que necesita atención (estrenos sin funciones, productos agotados) y los últimos cambios.
 * No muestra ventas ni ingresos; esas cifras se consultan en Vista y en los sistemas de la cadena.
 * El saludo lleva a lo que más se hace en el día; los anillos dicen cómo va el día de un vistazo.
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
  const firstName = store.session.user?.name.split(' ')[0] ?? ''
  const metrics = [
    { label: 'Funciones hoy', value: week.isPending ? '—' : count(todays.length), Icon: Ticket, tone: 'blue' },
    { label: 'En cartelera', value: movies.isPending || week.isPending ? '—' : count(showing.length), Icon: Clapperboard, tone: 'mint' },
    { label: 'Estrenos', value: movies.isPending ? '—' : count(releases.length), Icon: Sparkles, tone: 'butter' },
    { label: 'Salas', value: count(scopeComplexes.reduce((sum, c) => sum + c.roomCount, 0)), Icon: Armchair, tone: 'lilac' }
  ]

  /* Anillos: cómo va el día. */
  const now = store.nowTime()
  const started = todays.filter(s => s.startTime <= now).length
  const releasesScheduled = releases.filter(m => scheduledMovieIds.has(m.id)).length
  const catalogTotal = catalogs.reduce((sum, query) => sum + (query.data?.length ?? 0), 0)

  return (
    <section className="dashboard-view">
      <div className="dash-top">
        <DashboardHero firstName={firstName} today={today} scope={store.complexes.length > 1 && (
          <div className="field scope">
            <label htmlFor="d-complejo" className="visually-hidden">Complejo</label>
            <select id="d-complejo" value={complexId} onChange={event => setComplexId(event.target.value)} className="select">
              <option value="">Toda la cadena</option>
              {store.complexes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        )} />
        <article className="panel dash-rings" aria-labelledby="dash-dia">
          <h2 id="dash-dia">Cómo va el día</h2>
          <ProgressRing value={started} total={todays.length} label="Funciones iniciadas" detail={`${count(started)} de ${count(todays.length)}`} tone="blue" />
          <ProgressRing value={releasesScheduled} total={releases.length} label="Estrenos con funciones" detail={`${count(releasesScheduled)} de ${count(releases.length)}`} tone="peach" />
          {showProducts && <ProgressRing value={catalogTotal - unavailable.length} total={catalogTotal} label="Dulcería disponible" detail={`${count(unavailable.length)} agotados`} tone="mint" />}
        </article>
      </div>

      <div className="metrics">
        {metrics.map(({ label, value, Icon, tone }) => (
          <article key={label} className={`metric pastel-${tone}`}>
            <span className="metric-icon"><Icon size={22} strokeWidth={1.9} aria-hidden="true" /></span>
            <span className="label">{label}</span>
            <strong>{value}</strong>
          </article>
        ))}
      </div>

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

        <article className="panel dash-activity">
          <div className="panel-head"><h2><History size={18} aria-hidden="true" />Últimos cambios</h2></div>
          <div className="dash-activity-body"><ActivityList limit={6} compact /></div>
        </article>
      </div>
    </section>
  )
}
