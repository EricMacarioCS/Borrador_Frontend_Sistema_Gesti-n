/**
 * Calendario de un complejo: un día, una fila por sala y un bloque por función. Se ve qué ocupa
 * cada sala y cuánto queda libre. Desde aquí se agregan, editan (y desactivan una por una), cancelan o se
 * activan y desactivan por día o semana. Ya no se borran: una desactivada sin ventas se reemplaza al programar a su hora.
 */
import { useEffect, useState, type CSSProperties } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { Ban, CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Power, X } from 'lucide-react'
import CancelDialog from './CancelDialog'
import ScheduleTabs, { ScheduleHead } from './ScheduleTabs'
import ActionButton from '@/shared/ui/ActionButton'
import ScreeningDialog from './ScreeningDialog'
import StatusDialog from './StatusDialog'
import TimeField from './TimeField'
import RoomDayGrid, { type GridBlock } from './RoomDayGrid'
import { dayLetter, dayName, weekDates, weekLabel, weekStart } from './carteleraWeek'
import { blocksFor, minutesOf, movieHue } from './dayCalendar'
import { useRooms, useScreenings } from '@/app/queries'
import { useSession } from '@/app/stores/session'
import type { Screening } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import { toast } from '@/shared/hooks/feedback'
import { addDays, formatDate, isIsoDate } from '@/shared/lib/datetime'
import './CalendarView.css'
import ComplexPicker from '@/shared/ui/ComplexPicker'
import { initialComplex, rememberComplex } from './lastComplex'

/** Cancelar: funciones con o sin boletos que no han terminado. */
type Mode = 'cancel' | null

export default function CalendarView() {
  const store = useSession()
  const today = store.today()
  const cleaning = store.reference?.limits.cleaningMinutes ?? 20
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [editing, setEditing] = useState<Screening | null>(null)
  // En el modo de cancelar, tocar funciones las marca; luego se cancelan juntas.
  const [mode, setMode] = useState<Mode>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [cancelling, setCancelling] = useState<Screening[]>([])
  const [statusOpen, setStatusOpen] = useState(false)
  const [rangeFrom, setRangeFrom] = useState('15:00')
  const [rangeTo, setRangeTo] = useState('19:00')
  /** Película resaltada: las demás se atenúan para ver dónde cae en cada sala. */
  const [focusPick, setFocus] = useState<string | null>(null)

  // Complejo y día viven en la dirección: se puede compartir y volver al mismo lugar.
  const complexParam = params.get('complejo')
  // Sin complejo en la dirección: el último que se vio en Funciones (al cambiar de pestaña se conserva).
  const complexId = initialComplex(complexParam, store.complexes.map(c => c.id))
  useEffect(() => rememberComplex(complexId), [complexId])
  const dateParam = params.get('fecha') ?? ''
  const date = isIsoDate(dateParam) ? dateParam : today
  const exitMode = () => { setMode(null); setSelected([]) }
  const go = (changes: { complejo?: string; fecha?: string }) => {
    setSelected([])
    setParams({ modo: 'calendario', complejo: changes.complejo ?? complexId, fecha: changes.fecha ?? date }, { replace: true })
  }

  const rooms = useRooms(complexId || null)
  // Desde el día anterior: sus funciones de la noche que pasan de la medianoche siguen ocupando la sala.
  const screenings = useScreenings({ from: addDays(date, -1), to: date, complexId })
  // Las salas sin plano de asientos no se muestran: sus funciones no tienen asientos y no se pueden vender.
  const hiddenRooms = (rooms.data ?? []).filter(r => r.hasSeatTemplate === false).sort((a, b) => a.number - b.number)
  const allOfDay = (screenings.data ?? []).filter(s => s.date === date && s.complexId === complexId)
  const dayScreenings = allOfDay.filter(s => !hiddenRooms.some(r => r.id === s.roomId))
  const hiddenCount = allOfDay.length - dayScreenings.length
  // Si la película resaltada no tiene funciones en el día elegido, no se atenúa nada.
  const focus = dayScreenings.some(s => s.movieId === focusPick) ? focusPick : null

  const nowMinutes = minutesOf(store.nowTime())
  const startOf = (s: Screening) => minutesOf(s.startTime)
  const endOf = (s: Screening) => minutesOf(s.endTime) + (s.endsNextDay ? 1440 : 0)
  const started = (s: Screening) => s.date < today || (s.date === today && startOf(s) <= nowMinutes)
  const ended = (s: Screening) => s.date < today || (s.date === today && endOf(s) <= nowMinutes)
  /** Lo mismo que revisa el servidor. */
  const cancellable = (s: Screening) => !s.isCancelled && !ended(s) && (s.active || s.hasTicketsSold)
  const eligible = (s: Screening) => mode === 'cancel' && cancellable(s)
  const candidates = dayScreenings.filter(eligible)
  const toggle = (id: string) => setSelected(all => all.includes(id) ? all.filter(x => x !== id) : [...all, id])
  const chosen = dayScreenings.filter(s => selected.includes(s.id))
  const dayLabel = `${store.complexName(complexId)} · ${dayName(date)} ${formatDate(date, 'short')}`
  /** Corte de luz de cierta hora a cierta hora: todas las funciones que se cruzan con ese rango. */
  function markRange() {
    const from = minutesOf(rangeFrom)
    const to = minutesOf(rangeTo) + (rangeTo <= rangeFrom ? 1440 : 0)
    const hits = candidates.filter(s => startOf(s) < to && from < endOf(s))
    setSelected(hits.map(s => s.id))
    if (!hits.length) toast('No hay funciones que cancelar en ese horario.', 'info')
  }

  const shownScreenings = (screenings.data ?? []).filter(s => s.complexId === complexId && !hiddenRooms.some(r => r.id === s.roomId))
  const blocks: GridBlock[] = (rooms.data ?? []).flatMap(room => blocksFor(room.id, shownScreenings, date, cleaning).map(b => {
    const s = b.screening
    const label = `${s.movieTitle}, ${s.startTime} a ${s.endTime}${b.carried ? ' (del día anterior)' : ''}, ${s.language.name}, ${s.projection.name}` +
      `${s.isPresale ? ', preventa' : ''}${s.isCancelled ? ', cancelada' : s.active ? '' : ', inactiva'}${s.hasTicketsSold ? ', con boletos vendidos' : ''}`
    const kind = s.isCancelled ? 'cancelled' as const : s.active ? 'existing' as const : 'inactive' as const
    return {
      id: s.id, roomId: room.id, start: b.start, end: b.end, cleanEnd: b.cleanEnd, hue: movieHue(s.movieId), carried: b.carried,
      title: s.movieTitle,
      detail: `${b.carried ? 'Del día anterior · ' : s.isCancelled ? 'Cancelada · ' : s.isPresale ? 'Preventa · ' : ''}${s.startTime}–${s.endTime}${s.endsNextDay ? ' (+1)' : ''} · ${s.language.name} · ${s.projection.name}`,
      kind, label, dim: !!focus && s.movieId !== focus,
      // Las del día anterior se editan desde su propio día.
      ...(b.carried ? {} : mode
        ? eligible(s) ? { onClick: () => toggle(s.id), selected: selected.includes(s.id), action: 'Marcar para cancelar' } : {}
        : started(s) || s.isCancelled ? {} : { onClick: () => setEditing(s) })
    }
  }))

  const movies = [...new Map(dayScreenings.filter(s => s.active).map(s => [s.movieId, s.movieTitle])).entries()]
    .map(([id, title]) => ({ id, title, count: dayScreenings.filter(s => s.active && s.movieId === id).length }))
    .sort((a, b) => a.title.localeCompare(b.title))
  const cancelledCount = dayScreenings.filter(s => s.isCancelled).length
  const activeCount = dayScreenings.filter(s => s.active && !s.isCancelled).length
  const shownRooms = (rooms.data ?? []).filter(r => r.hasSeatTemplate !== false)
  const roomsUsed = new Set(dayScreenings.filter(s => s.active && !s.isCancelled).map(s => s.roomId)).size
  const week = weekDates(weekStart(date))

  return (
    <section className="calendar-view">
      <ScheduleHead title="Calendario de salas">
        <ActionButton label="Agregar funciones" icon={<CalendarPlus size={17} />} disabled={date < today}
          onClick={() => void navigate(`/funciones/programar?complejo=${encodeURIComponent(complexId)}&fecha=${date}`)} />
      </ScheduleHead>
      <ScheduleTabs current="calendario" />

      <div className="cal-bar">
        <div className="field cal-complex">
          <span className="field-label">Complejo</span>
          <ComplexPicker value={complexId} onChange={next => go({ complejo: next })} />
        </div>
        <div className="cal-week" role="group" aria-label={`Semana de cartelera ${weekLabel(week[0]!)}`}>
          <button type="button" className="cal-arrow" aria-label="Semana anterior" onClick={() => go({ fecha: addDays(date, -7) })}><ChevronLeft size={18} /></button>
          {week.map(day => (
            <button key={day} type="button" className={`cal-day${day === today ? ' today' : ''}${day < today ? ' past' : ''}`} aria-pressed={day === date}
              aria-label={`${dayName(day)} ${formatDate(day, 'short')}${day === today ? ', hoy' : ''}`} onClick={() => go({ fecha: day })}>
              <small>{dayLetter(day)}</small><strong>{Number(day.slice(8))}</strong>
            </button>
          ))}
          <button type="button" className="cal-arrow" aria-label="Semana siguiente" onClick={() => go({ fecha: addDays(date, 7) })}><ChevronRight size={18} /></button>
        </div>
        <label className="cal-pick" title="Ir a una fecha">
          <CalendarDays size={17} aria-hidden="true" />
          <span className="visually-hidden">Ir a una fecha</span>
          <input type="date" value={date} onChange={e => e.target.value && go({ fecha: e.target.value })} />
        </label>
        {date !== today && <button type="button" className="fun-chip" onClick={() => go({ fecha: today })}>Hoy</button>}
      </div>

      <div className="cal-day-head">
        <h2 className="cal-day-title">{formatDate(date)}{date === today && <span className="pill">Hoy</span>}</h2>
        <div className="cal-stats">
          <span className="cal-stat"><strong>{activeCount}</strong> {activeCount === 1 ? 'función' : 'funciones'}</span>
          <span className="cal-stat"><strong>{movies.length}</strong> {movies.length === 1 ? 'película' : 'películas'}</span>
          <span className="cal-stat"><strong>{roomsUsed}</strong> de {shownRooms.length} salas</span>
          {cancelledCount > 0 && <span className="cal-stat off"><strong>{cancelledCount}</strong> {cancelledCount === 1 ? 'cancelada' : 'canceladas'}</span>}
        </div>
        {!mode && (
          <div className="mode-actions">
            {dayScreenings.some(cancellable) && <button type="button" className="btn btn-secondary" onClick={() => setMode('cancel')}><Ban size={16} /> Cancelar</button>}
            {week.at(-1)! >= today && <button type="button" className="btn btn-secondary" onClick={() => setStatusOpen(true)}><Power size={16} /> Activar / desactivar</button>}
          </div>
        )}
      </div>

      {movies.length > 1 && (
        <div className="cal-movies" role="group" aria-label="Resaltar una película">
          {movies.map(m => (
            <button key={m.id} type="button" className="cal-movie" style={{ '--hue': movieHue(m.id) } as CSSProperties} aria-pressed={focus === m.id}
              onClick={() => setFocus(current => current === m.id ? null : m.id)}>
              <span className="swatch" aria-hidden="true" />{m.title}<small>{m.count}</small>
            </button>
          ))}
        </div>
      )}

      {mode && (
        <div className="panel delete-bar cancel-bar" role="region" aria-label="Cancelar funciones">
          <p>
            <strong>{selected.length ? `${selected.length} ${selected.length === 1 ? 'marcada' : 'marcadas'}.` : 'Toca las funciones que quieres cancelar.'}</strong>
          </p>
          <div className="range-row">
            <span className="field-label">Por horario:</span>
            <TimeField label="Desde" value={rangeFrom} step={15} onChange={setRangeFrom} />
            <span>a</span>
            <TimeField label="Hasta" value={rangeTo} step={15} onChange={setRangeTo} />
            <button type="button" className="btn btn-secondary btn-small" onClick={markRange}>Marcar las de ese horario</button>
          </div>
          <div className="presets">
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setSelected(candidates.map(s => s.id))}>Marcar todas las del día ({candidates.length})</button>
            {[...new Map(candidates.map(s => [s.movieId, s.movieTitle])).entries()].map(([id, title]) => (
              <button key={id} type="button" className="btn btn-ghost btn-small" onClick={() => setSelected(candidates.filter(s => s.movieId === id).map(s => s.id))}>Solo {title}</button>
            ))}
            <span className="spacer" />
            <button type="button" className="btn btn-secondary" onClick={exitMode}><X size={16} /> Salir</button>
            <button type="button" className="btn btn-danger" disabled={!selected.length} onClick={() => setCancelling(chosen)}>
              <Ban size={16} /> Cancelar {selected.length || ''}
            </button>
          </div>
        </div>
      )}

      <StateView loading={rooms.isPending || screenings.isPending} error={rooms.error ?? screenings.error} skeleton="rows"
        onRetry={() => { void rooms.refetch(); void screenings.refetch() }}>
        {!rooms.data?.length ? (
          <p className="notice">Este complejo no tiene salas registradas.</p>
        ) : (
          <RoomDayGrid rooms={shownRooms} blocks={blocks} busy={screenings.isFetching} now={date === today ? nowMinutes : null} />
        )}
        {hiddenCount > 0 && (
          <p className="notice warning">
            {hiddenCount} {hiddenCount === 1 ? 'función oculta' : 'funciones ocultas'} en salas sin plano de asientos
            ({hiddenRooms.filter(r => allOfDay.some(s => s.roomId === r.id)).map(r => `sala ${r.number}`).join(', ')}).
          </p>
        )}

        {(movies.length > 0 || cancelledCount > 0) && (
          <ul className="legend" aria-label="Simbología">
            {movies.length === 1 && <li style={{ '--hue': movieHue(movies[0]!.id) } as CSSProperties}><span className="swatch" aria-hidden="true" />{movies[0]!.title}</li>}
            {cancelledCount > 0 && <li><span className="swatch cancelled-swatch" aria-hidden="true" />Cancelada</li>}
            <li><span className="swatch cleaning-swatch" aria-hidden="true" />Limpieza ({cleaning} min)</li>
            {date === today && <li><span className="swatch now-swatch" aria-hidden="true" />Hora actual</li>}
          </ul>
        )}
        {!!rooms.data?.length && dayScreenings.length === 0 && <p className="notice">No hay funciones este día.</p>}
      </StateView>

      <ScreeningDialog screening={editing} onClose={() => setEditing(null)} />
      <StatusDialog complexId={complexId} date={date} open={statusOpen} onClose={() => setStatusOpen(false)}
        // Propone desactivar solo si queda alguna que se pueda desactivar (activa, por venir y sin boletos).
        initialActive={!dayScreenings.some(s => s.active && !started(s) && !s.hasTicketsSold)} />
      <CancelDialog screenings={cancelling} dayLabel={dayLabel} onClose={() => setCancelling([])} onDone={() => { setCancelling([]); exitMode() }} />
    </section>
  )
}
