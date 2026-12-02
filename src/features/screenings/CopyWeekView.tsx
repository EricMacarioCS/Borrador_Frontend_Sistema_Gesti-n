/**
 * Copiar la programación de una semana de cartelera a otra: misma sala, mismo día de la semana,
 * misma hora. Se quitan las películas que salen y el servidor revisa cada función antes de crear.
 */
import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, Copy } from 'lucide-react'
import { dayName, weekLabel, weekStart } from './carteleraWeek'
import { keys, useRooms } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { Screening, ScreeningItem } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import { toast, toastError } from '@/shared/hooks/feedback'
import { addDays, formatDate } from '@/shared/lib/datetime'
import { newIdempotencyKey } from '@/shared/lib/ids'
import './ScheduleView.css'

interface MovieGroup { movieId: string; title: string; count: number }

export default function CopyWeekView() {
  const store = useSession()
  const { screenings: port } = useServices()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const today = store.today()
  const thisWeek = weekStart(today)
  const idempotencyKey = useRef<string | null>(null)

  const [complexId, setComplexId] = useState(store.complexes[0]?.id ?? '')
  const [source, setSource] = useState(thisWeek)
  const [target, setTarget] = useState(addDays(thisWeek, 7))
  const [leaving, setLeaving] = useState<string[]>([])
  const [excluded, setExcluded] = useState<number[]>([])
  const [reviewing, setReviewing] = useState(false)

  const sourceWeeks = [-2, -1, 0, 1].map(n => addDays(thisWeek, 7 * n))
  const targetWeeks = [0, 1, 2, 3].map(n => addDays(thisWeek, 7 * n))
  const weekName = (start: string) => start === thisWeek ? 'Esta semana' : start === addDays(thisWeek, 7) ? 'Próxima semana' : start < thisWeek ? 'Semana pasada' : 'Más adelante'
  const offset = Math.round((Date.parse(target) - Date.parse(source)) / 86_400_000)

  const query = { from: source, to: addDays(source, 6), complexId }
  const existing = useQuery({
    queryKey: keys.screenings(query),
    queryFn: ({ signal }) => port.list(query, signal),
    enabled: !!complexId
  })
  const active = (existing.data ?? []).filter(s => s.active)
  const groups = Object.values(active.reduce<Record<string, MovieGroup>>((all, s) => {
    all[s.movieId] ??= { movieId: s.movieId, title: s.movieTitle, count: 0 }
    all[s.movieId]!.count++
    return all
  }, {})).sort((a, b) => a.title.localeCompare(b.title))

  // Cada función se copia al mismo día de la semana destino; las que caerían en el pasado se omiten.
  const toItem = (s: Screening): ScreeningItem => ({
    movieId: s.movieId, complexId: s.complexId, roomId: s.roomId, date: addDays(s.date, offset),
    startTime: s.startTime, projection: s.projection.code, language: s.language.code
  })
  const rooms = useRooms(complexId || null)
  const noPlan = new Set((rooms.data ?? []).filter(r => r.hasSeatTemplate === false).map(r => r.id))
  const copied = active.filter(s => !leaving.includes(s.movieId) && !noPlan.has(s.roomId))
  const skippedNoPlan = active.filter(s => !leaving.includes(s.movieId) && noPlan.has(s.roomId)).length
  const items = copied.map(toItem).filter(item => item.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.roomId.localeCompare(b.roomId, undefined, { numeric: true }) || a.startTime.localeCompare(b.startTime))
  const pastSkipped = copied.length - items.length

  const preview = useQuery({
    queryKey: ['screening-list-preview', items],
    queryFn: ({ signal }) => port.previewList(items, signal),
    enabled: reviewing && items.length > 0,
    staleTime: 0,
    refetchOnWindowFocus: false
  })
  const rows = preview.data?.rows ?? []
  const valid = rows.map((row, index) => ({ row, index })).filter(({ row }) => !row.problem)
  const chosen = valid.filter(({ index }) => !excluded.includes(index))
  const problems = rows.filter(row => row.problem)

  function change(apply: () => void) {
    apply()
    setReviewing(false)
    setExcluded([])
  }

  const create = useMutation({
    mutationFn: () => {
      idempotencyKey.current ??= newIdempotencyKey()
      return port.createList(chosen.map(({ index }) => items[index]!), idempotencyKey.current)
    },
    onSuccess: created => {
      idempotencyKey.current = null
      void queryClient.invalidateQueries({ queryKey: keys.allScreenings() })
      void queryClient.invalidateQueries({ queryKey: keys.movies() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      const ids = created.map(s => s.id)
      toast(`Se copiaron ${created.length} ${created.length === 1 ? 'función' : 'funciones'}.`, 'success', {
        label: 'Deshacer',
        run: () => void port.remove(ids).then(() => {
          void queryClient.invalidateQueries({ queryKey: keys.allScreenings() })
          toast('Se deshizo la copia.', 'info')
        }).catch(toastError)
      })
      void navigate('/funciones')
    },
    onError: error => {
      toastError(error)
      void preview.refetch()
    }
  })

  return (
    <section className="schedule-view">
      <div className="page-head">
        <div>
          <h1>Copiar semana</h1>
          <p>Repite la programación de una semana de cartelera en otra. Quita las películas que salen y luego agrega los estrenos.</p>
        </div>
        <Link to="/funciones" className="btn btn-secondary"><ArrowLeft size={16} /> Ver programación</Link>
      </div>

      <div className="wizard wide">
        <div className="panel panel-pad main">
          <div className="form-grid">
            <label className="field full">
              <span className="field-label">Complejo *</span>
              <select className="input" value={complexId} onChange={e => change(() => { setComplexId(e.target.value); setLeaving([]) })}>
                {store.complexes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Copiar de</span>
              <select className="input" value={source} onChange={e => change(() => { setSource(e.target.value); setLeaving([]) })}>
                {sourceWeeks.map(w => <option key={w} value={w}>{weekName(w)}: {weekLabel(w)}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">A la semana</span>
              <select className="input" value={target} onChange={e => change(() => setTarget(e.target.value))}>
                {targetWeeks.filter(w => w !== source).map(w => <option key={w} value={w}>{weekName(w)}: {weekLabel(w)}</option>)}
              </select>
            </label>
          </div>

          <StateView loading={existing.isPending} error={existing.error} skeleton="rows" onRetry={() => void existing.refetch()}>
            {groups.length === 0 ? (
              <p className="notice">No hay funciones en {store.complexName(complexId)} del {weekLabel(source)}.</p>
            ) : (
              <fieldset className="cartelera">
                <legend className="field-label">Películas que se copian</legend>
                <p className="field-hint">Desmarca las que salen de cartelera.</p>
                <ul className="picked" role="list">
                  {groups.map(group => {
                    const on = !leaving.includes(group.movieId)
                    return (
                      <li key={group.movieId}>
                        <label className="check">
                          <input type="checkbox" checked={on} onChange={() => change(() => setLeaving(on ? [...leaving, group.movieId] : leaving.filter(id => id !== group.movieId)))} />
                          <span className="stack"><strong>{group.title}</strong><small>{group.count} {group.count === 1 ? 'función' : 'funciones'}</small></span>
                        </label>
                      </li>
                    )
                  })}
                </ul>
                {target !== source && offset !== 0 && (
                  <p className="field-hint">
                    Se copiarán {items.length} funciones del {weekLabel(target)}, en la misma sala, día y hora.
                    {pastSkipped > 0 && ` Se omiten ${pastSkipped} que caerían en días que ya pasaron.`}
                    {skippedNoPlan > 0 && ` Se omiten ${skippedNoPlan} de salas sin plano de asientos.`}
                  </p>
                )}
              </fieldset>
            )}
          </StateView>

          {reviewing && items.length > 0 && (
            <StateView loading={preview.isPending} error={preview.error} skeleton="rows" onRetry={() => void preview.refetch()}>
              <div className="preview-summary" aria-live="polite">
                <span className="pill success">{chosen.length} por crear</span>
                {problems.length > 0 && <span className="pill warning">{problems.length} con problema: no se crearán</span>}
                {excluded.length > 0 && <span className="pill muted">{excluded.length} desmarcadas</span>}
              </div>
              <div className="table-wrap preview">
                <table className="data">
                  <thead><tr><th>Crear</th><th>Día y horario</th><th>Sala</th><th>Película</th><th>Formato</th><th>Resultado</th></tr></thead>
                  <tbody>
                    {rows.map((row, index) => {
                      const off = excluded.includes(index)
                      return (
                        <tr key={index} className={off || row.problem ? 'row-off' : undefined}>
                          <td><input type="checkbox" checked={!row.problem && !off} disabled={!!row.problem} aria-label={`Crear ${row.movieTitle}, ${row.date}, ${row.startTime}`}
                            onChange={() => setExcluded(off ? excluded.filter(i => i !== index) : [...excluded, index])} /></td>
                          <td><span className="stack"><span>{dayName(row.date)} {formatDate(row.date, 'short')}</span><small>{row.startTime}–{row.endTime}{row.endsNextDay ? ' (+1 día)' : ''}</small></span></td>
                          <td>{row.roomNumber ? `Sala ${row.roomNumber}` : 'Sin sala'}</td>
                          <td><span className="stack"><strong>{row.movieTitle}</strong><small>{row.language.name}</small></span></td>
                          <td><span className="tags"><span className="tag">{row.roomType.name}</span><span className="tag">{row.projection.name}</span></span></td>
                          <td>{row.problem ? <span className="problem">{row.problem}</span> : <span className={`pill ${off ? 'muted' : 'success'}`}>{off ? 'No se creará' : 'Lista'}</span>}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </StateView>
          )}

          <div className="footer">
            {!reviewing ? (
              <button type="button" className="btn btn-primary next" disabled={!items.length || offset === 0} onClick={() => setReviewing(true)}>
                <Copy size={16} /> Revisar {items.length} {items.length === 1 ? 'función' : 'funciones'}
              </button>
            ) : (
              <>
                <button type="button" className="btn btn-secondary" onClick={() => change(() => undefined)}><ArrowLeft size={16} /> Cambiar selección</button>
                <button type="button" className="btn btn-primary next" disabled={!chosen.length || create.isPending} onClick={() => create.mutate()}>
                  <Check size={16} /> {create.isPending ? 'Copiando…' : `Crear ${chosen.length} ${chosen.length === 1 ? 'función' : 'funciones'}`}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
