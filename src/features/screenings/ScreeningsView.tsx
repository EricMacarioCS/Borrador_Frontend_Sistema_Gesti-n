import { useState } from 'react'
import { useNavigate } from 'react-router'
import { CalendarPlus, Pencil, Search, X } from 'lucide-react'
import ScreeningDialog from './ScreeningDialog'
import ScheduleTabs, { ScheduleHead } from './ScheduleTabs'
import ActionButton from '@/shared/ui/ActionButton'
import { useScreenings } from '@/app/queries'
import { useSession } from '@/app/stores/session'
import type { Screening } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import { addDays, formatDate } from '@/shared/lib/datetime'
import { normalizeText } from '@/shared/lib/text'
import './ScreeningsView.css'
import ComplexPicker from '@/shared/ui/ComplexPicker'
import { initialListComplex, rememberListComplex } from './lastComplex'

const RANGES = [{ days: 1, label: 'Hoy' }, { days: 7, label: '7 días' }, { days: 14, label: '14 días' }]

export default function ScreeningsView() {
  const navigate = useNavigate()
  const store = useSession()
  const today = store.today()

  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(addDays(today, 6))
  const [complexId, setComplexId] = useState(() => initialListComplex(store.complexes.map(c => c.id)))
  const [projection, setProjection] = useState('')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Screening | null>(null)

  const screenings = useScreenings({ from, to: to < from ? from : to, complexId: complexId || undefined })

  const shown = (screenings.data ?? []).filter(s =>
    (!projection || s.projection.code === projection) &&
    (!search || normalizeText(s.movieTitle).includes(normalizeText(search))))
  const groups = new Map<string, Screening[]>()
  for (const s of shown) groups.set(s.date, [...(groups.get(s.date) ?? []), s])
  const days = [...groups]
  /** Una función que ya empezó es historia: no se edita. Para quitar una, se desactiva al editarla o se cancela. */
  const started = (s: Screening) => s.date < today || (s.date === today && s.startTime <= store.nowTime())

  function setRange(count: number) {
    setFrom(today)
    setTo(addDays(today, count - 1))
  }

  return (
    <section className="screenings-view">
      <ScheduleHead title="Todas las funciones">
        <ActionButton label="Agregar funciones" icon={<CalendarPlus size={17} />} onClick={() => void navigate('/funciones/programar')} />
      </ScheduleHead>
      <ScheduleTabs current="lista" />

      <div className="fun-bar">
        <label className="fun-search">
          <Search size={17} aria-hidden="true" />
          <span className="visually-hidden">Buscar película</span>
          <input value={search} onChange={e => setSearch(e.target.value)} type="search" placeholder="Buscar película" />
          {search && <button type="button" className="fun-clear" aria-label="Borrar búsqueda" onClick={() => setSearch('')}><X size={14} /></button>}
        </label>
        <div className="fun-ranges" role="group" aria-label="Periodo">
          {RANGES.map(range => (
            <button key={range.days} type="button" className="fun-chip" aria-pressed={from === today && to === addDays(today, range.days - 1)} onClick={() => setRange(range.days)}>{range.label}</button>
          ))}
        </div>
      </div>

      <div className="panel filters">
        <div className="field">
          <span className="field-label">Complejo</span>
          <ComplexPicker id="f-complejo" value={complexId} onChange={next => { setComplexId(next); rememberListComplex(next) }} allLabel="Todos los complejos" />
        </div>
        <div className="field">
          <label htmlFor="f-proyeccion">Proyección</label>
          <select id="f-proyeccion" value={projection} onChange={e => setProjection(e.target.value)} className="select">
            <option value="">Todas</option>
            {store.reference?.projections.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-desde">Desde</label>
          <input id="f-desde" value={from} onChange={e => setFrom(e.target.value)} className="input" type="date" />
        </div>
        <div className="field">
          <label htmlFor="f-hasta">Hasta</label>
          <input id="f-hasta" value={to} onChange={e => setTo(e.target.value)} className="input" type="date" min={from} />
        </div>
      </div>

      <div className="summary">
        <p className="fun-count"><strong>{shown.length.toLocaleString('es-MX')}</strong> {shown.length === 1 ? 'función' : 'funciones'}</p>
      </div>

      <StateView loading={screenings.isPending} error={screenings.error} empty={!shown.length} skeleton="rows"
        emptyTitle="No hay funciones con estos criterios" emptyText="Cambia los filtros o programa funciones nuevas." onRetry={() => void screenings.refetch()}>
        <div className="panel table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Horario</th><th>Película</th><th>Complejo</th><th>Sala</th><th>Proyección</th><th>Estado</th><th className="actions-col"><span className="visually-hidden">Acciones</span></th>
              </tr>
            </thead>
            {days.map(([date, items]) => (
              <tbody key={date}>
                <tr className="day"><th colSpan={7} scope="colgroup">{formatDate(date)}{date === today && <span> · Hoy</span>}</th></tr>
                {items.map(s => (
                  <tr key={s.id} className={s.active ? undefined : 'row-off'}>
                    <td className="time">{s.startTime} – {s.endTime}{s.endsNextDay && <small> (+1 día)</small>}</td>
                    <td><span className="stack"><strong>{s.movieTitle}</strong><small>{s.language.name}</small></span></td>
                    <td>{store.complexName(s.complexId)}</td>
                    <td>Sala {s.roomNumber} · {s.roomType.name}</td>
                    <td><span className="tag">{s.projection.name}</span></td>
                    <td><span className={`pill ${started(s) ? 'muted' : s.active ? 'success' : 'warning'}`}>{started(s) ? 'Ya empezó' : s.active ? 'A la venta' : 'Inactiva'}</span></td>
                    <td className="actions-col">
                      <div className="row-actions">
                        <button type="button" className="action" disabled={started(s)} aria-label={`Editar ${s.movieTitle}, ${s.startTime}`} onClick={() => setEditing(s)}><Pencil size={15} /> Editar</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </StateView>

      <ScreeningDialog screening={editing} onClose={() => setEditing(null)} />
    </section>
  )
}
