/**
 * Calendario de un complejo: un día, una fila por sala y un bloque por función. Se ve qué ocupa
 * cada sala y cuánto queda libre. Desde aquí se agregan funciones para ese complejo y ese día.
 */
import { useState, type CSSProperties } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { CalendarPlus, ChevronLeft, ChevronRight, Trash2, X } from 'lucide-react'
import ScreeningDialog from './ScreeningDialog'
import RoomDayGrid, { type GridBlock } from './RoomDayGrid'
import { dayName } from './carteleraWeek'
import { blocksFor, clock, minutesOf, movieHue } from './dayCalendar'
import { keys, useRooms, useScreenings } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { Screening } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { addDays, formatDate, isIsoDate } from '@/shared/lib/datetime'
import './CalendarView.css'

export default function CalendarView() {
  const store = useSession()
  const today = store.today()
  const cleaning = store.reference?.limits.cleaningMinutes ?? 20
  const [params, setParams] = useSearchParams()
  const [editing, setEditing] = useState<Screening | null>(null)
  const { screenings: port } = useServices()
  const queryClient = useQueryClient()
  // Modo eliminar: tocar funciones las marca; luego se eliminan juntas.
  const [deleting, setDeleting] = useState(false)
  const [selected, setSelected] = useState<string[]>([])

  // Complejo y día viven en la dirección: se puede compartir y volver al mismo lugar.
  const complexParam = params.get('complejo')
  const complexId = store.complexes.some(c => c.id === complexParam) ? complexParam! : store.complexes[0]?.id ?? ''
  const dateParam = params.get('fecha') ?? ''
  const date = isIsoDate(dateParam) ? dateParam : today
  const go = (changes: { complejo?: string; fecha?: string }) => {
    setSelected([])
    setParams({ modo: 'calendario', complejo: changes.complejo ?? complexId, fecha: changes.fecha ?? date }, { replace: true })
  }

  const rooms = useRooms(complexId || null)
  const screenings = useScreenings({ from: date, to: date, complexId })
  // Las salas sin plano de asientos no se muestran: sus funciones no tienen asientos y no se pueden vender.
  const hiddenRooms = (rooms.data ?? []).filter(r => r.hasSeatTemplate === false).sort((a, b) => a.number - b.number)
  const allOfDay = (screenings.data ?? []).filter(s => s.date === date && s.complexId === complexId)
  const dayScreenings = allOfDay.filter(s => !hiddenRooms.some(r => r.id === s.roomId))
  const hiddenCount = allOfDay.length - dayScreenings.length
  const started = (s: Screening) => s.date < today || (s.date === today && s.startTime <= store.nowTime())
  /** Lo mismo que revisa el servidor: sin boletos vendidos y sin haber empezado. */
  const removable = (s: Screening) => !started(s) && !s.hasTicketsSold
  const toggle = (id: string) => setSelected(all => all.includes(id) ? all.filter(x => x !== id) : [...all, id])
  const removableToday = dayScreenings.filter(removable)
  const chosen = dayScreenings.filter(s => selected.includes(s.id))
  const remove = useMutation({
    mutationFn: (ids: string[]) => port.remove(ids),
    onSuccess: (_, ids) => {
      void queryClient.invalidateQueries({ queryKey: keys.allScreenings() })
      void queryClient.invalidateQueries({ queryKey: keys.movies() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(`Se eliminaron ${ids.length} ${ids.length === 1 ? 'función' : 'funciones'}.`, 'success')
      setSelected([])
      setDeleting(false)
    },
    onError: toastError
  })
  async function confirmRemove() {
    const titles = [...new Set(chosen.map(s => s.movieTitle))].join(', ')
    const ok = await confirmAction({
      title: chosen.length === 1 ? 'Eliminar la función' : `Eliminar ${chosen.length} funciones`,
      text: `${titles}, ${dayName(date)} ${formatDate(date, 'short')}. Se borran junto con sus asientos y dejan de estar a la venta. No se puede deshacer.`,
      confirmLabel: 'Eliminar', danger: true
    })
    if (ok) remove.mutate(chosen.map(s => s.id))
  }

  const blocks: GridBlock[] = (rooms.data ?? []).flatMap(room => blocksFor(room.id, dayScreenings, date, cleaning).map(b => {
    const s = b.screening
    const label = `${s.movieTitle}, ${clock(b.start)} a ${clock(b.end)}, ${s.language.name}, ${s.projection.name}` +
      `${s.active ? '' : ', inactiva'}${s.hasTicketsSold ? ', con boletos vendidos' : ''}`
    return {
      id: s.id, roomId: room.id, start: b.start, end: b.end, cleanEnd: b.cleanEnd, hue: movieHue(s.movieId),
      title: s.movieTitle, detail: `${s.startTime}–${s.endTime}${s.endsNextDay ? ' (+1)' : ''} · ${s.language.name} · ${s.projection.name}`,
      kind: s.active ? 'existing' as const : 'inactive' as const, label,
      ...(deleting
        ? removable(s) ? { onClick: () => toggle(s.id), selected: selected.includes(s.id), action: 'Marcar para eliminar' } : {}
        : started(s) ? {} : { onClick: () => setEditing(s) })
    }
  }))

  const movies = [...new Map(dayScreenings.filter(s => s.active).map(s => [s.movieId, s.movieTitle])).entries()]
    .map(([id, title]) => ({ id, title, count: dayScreenings.filter(s => s.active && s.movieId === id).length }))
    .sort((a, b) => a.title.localeCompare(b.title))

  return (
    <section className="calendar-view">
      <div className="page-head">
        <div>
          <h1>Calendario de salas</h1>
          <p>Elige un complejo y un día para ver qué película ocupa cada sala y a qué hora. Toca una función para editarla.</p>
        </div>
        <Link to={`/funciones/programar?complejo=${encodeURIComponent(complexId)}&fecha=${date}`} className={`btn btn-primary${date < today ? ' disabled' : ''}`}
          aria-disabled={date < today} onClick={e => { if (date < today) e.preventDefault() }}>
          <CalendarPlus size={17} /> Agregar funciones
        </Link>
      </div>

      <div className="panel toolbar">
        <label className="field">
          <span className="field-label">Complejo</span>
          <select className="input" value={complexId} onChange={e => go({ complejo: e.target.value })}>
            {store.complexes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <div className="day-nav" role="group" aria-label="Día">
          <button type="button" className="icon-btn" aria-label="Día anterior" onClick={() => go({ fecha: addDays(date, -1) })}><ChevronLeft size={18} /></button>
          <input className="input" type="date" value={date} aria-label="Fecha" onChange={e => e.target.value && go({ fecha: e.target.value })} />
          <button type="button" className="icon-btn" aria-label="Día siguiente" onClick={() => go({ fecha: addDays(date, 1) })}><ChevronRight size={18} /></button>
          {date !== today && <button type="button" className="btn btn-ghost btn-small" onClick={() => go({ fecha: today })}>Hoy</button>}
        </div>
        <p className="day-title"><strong>{dayName(date)}</strong> {formatDate(date)}{date === today && <span className="pill">Hoy</span>}</p>
        {!deleting && removableToday.length > 0 && (
          <button type="button" className="btn btn-secondary" onClick={() => setDeleting(true)}><Trash2 size={16} /> Eliminar funciones</button>
        )}
      </div>

      {deleting && (
        <div className="panel delete-bar" role="region" aria-label="Eliminar funciones">
          <p><strong>{selected.length ? `${selected.length} ${selected.length === 1 ? 'marcada' : 'marcadas'}.` : 'Toca las funciones que quieres eliminar.'}</strong>
            {' '}Las que ya empezaron o tienen boletos vendidos no se pueden eliminar.</p>
          <div className="presets">
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setSelected(removableToday.map(s => s.id))}>Marcar todas las del día ({removableToday.length})</button>
            {[...new Map(removableToday.map(s => [s.movieId, s.movieTitle])).entries()].map(([id, title]) => (
              <button key={id} type="button" className="btn btn-ghost btn-small" onClick={() => setSelected(removableToday.filter(s => s.movieId === id).map(s => s.id))}>Solo {title}</button>
            ))}
            <span className="spacer" />
            <button type="button" className="btn btn-secondary" onClick={() => { setDeleting(false); setSelected([]) }}><X size={16} /> Cancelar</button>
            <button type="button" className="btn btn-danger" disabled={!selected.length || remove.isPending} onClick={() => void confirmRemove()}>
              <Trash2 size={16} /> {remove.isPending ? 'Eliminando…' : `Eliminar ${selected.length || ''}`}
            </button>
          </div>
        </div>
      )}

      <StateView loading={rooms.isPending || screenings.isPending} error={rooms.error ?? screenings.error} skeleton="rows"
        onRetry={() => { void rooms.refetch(); void screenings.refetch() }}>
        {!rooms.data?.length ? (
          <p className="notice">Este complejo no tiene salas registradas.</p>
        ) : (
          <RoomDayGrid rooms={rooms.data.filter(r => r.hasSeatTemplate !== false)} blocks={blocks} busy={screenings.isFetching} now={date === today ? minutesOf(store.nowTime()) : null} />
        )}
        {hiddenCount > 0 && (
          <p className="notice warning">
            No se muestran {hiddenCount} {hiddenCount === 1 ? 'función' : 'funciones'} de este día en salas sin plano de asientos
            ({hiddenRooms.filter(r => allOfDay.some(s => s.roomId === r.id)).map(r => `sala ${r.number}`).join(', ')}): no tienen asientos y no se pueden vender.
          </p>
        )}

        {movies.length > 0 && (
          <ul className="legend" aria-label="Películas del día">
            {movies.map(m => (
              <li key={m.id} style={{ '--hue': movieHue(m.id) } as CSSProperties}>
                <span className="swatch" aria-hidden="true" />{m.title} <small>{m.count} {m.count === 1 ? 'función' : 'funciones'}</small>
              </li>
            ))}
            <li className="muted"><span className="swatch cleaning-swatch" aria-hidden="true" />Limpieza ({cleaning} min)</li>
          </ul>
        )}
        {!!rooms.data?.length && dayScreenings.length === 0 && <p className="notice">No hay funciones este día. Usa <strong>Agregar funciones</strong> para programar.</p>}
      </StateView>

      <ScreeningDialog screening={editing} onClose={() => setEditing(null)} />
    </section>
  )
}
