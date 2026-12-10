/**
 * Activar o desactivar de una vez las funciones de un día o de toda la semana de cartelera. Desactivar no borra:
 * la función deja de venderse y se puede volver a activar. El servidor dice antes cuántas cambian y por qué se
 * salta las demás (boletos vendidos, sala ocupada…).
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleOff, CirclePlay } from 'lucide-react'
import { dayName, weekDates, weekLabel, weekStart } from './carteleraWeek'
import { keys } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { StatusSummary } from '@/domain/models'
import BaseDialog from '@/shared/ui/BaseDialog'
import { toast, toastError } from '@/shared/hooks/feedback'
import { formatDate } from '@/shared/lib/datetime'

type Scope = 'day' | 'week'
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export default function StatusDialog({ complexId, date, open, initialActive, onClose }: {
  complexId: string; date: string; open: boolean; initialActive: boolean; onClose: () => void
}) {
  const store = useSession()
  const { screenings } = useServices()
  const queryClient = useQueryClient()
  const [active, setActive] = useState(initialActive)
  const [scope, setScope] = useState<Scope>('day')
  const [wasOpen, setWasOpen] = useState(open)
  // Cada vez que se abre parte de lo que conviene ese día y solo del día.
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) { setActive(initialActive); setScope('day') }
  }

  const week = weekDates(weekStart(date))
  const from = scope === 'day' ? date : week[0]!
  const to = scope === 'day' ? date : week.at(-1)!
  const range = scope === 'day' ? `${dayName(date)} ${formatDate(date, 'short')}` : `la semana del ${weekLabel(week[0]!)}`
  const verb = active ? 'activar' : 'desactivar'

  const preview = useQuery({
    queryKey: ['screening-status', complexId, from, to, active],
    queryFn: () => screenings.setStatus({ complexId, from, to, active, apply: false }),
    enabled: open && !!complexId,
    staleTime: 0
  })

  const apply = useMutation({
    mutationFn: () => screenings.setStatus({ complexId, from, to, active, apply: true }),
    onSuccess: (result: StatusSummary) => {
      void queryClient.invalidateQueries({ queryKey: keys.allScreenings() })
      void queryClient.invalidateQueries({ queryKey: keys.movies() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      const left = result.skipped.reduce((sum, s) => sum + s.count, 0)
      toast(`Se ${active ? 'activaron' : 'desactivaron'} ${plural(result.changed, 'función', 'funciones')}${left ? `; ${left} se quedaron como estaban` : ''}.`, left ? 'info' : 'success')
      onClose()
    },
    onError: toastError
  })

  const summary = preview.data
  const skipped = summary?.skipped.reduce((sum, s) => sum + s.count, 0) ?? 0

  return (
    <BaseDialog open={open} label="Activar o desactivar funciones" eyebrow={store.complexName(complexId)} onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cerrar</button>
        <button type="button" className={`btn ${active ? 'btn-primary' : 'btn-danger'}`} disabled={!summary?.changed || apply.isPending || preview.isFetching}
          onClick={() => apply.mutate()}>
          {active ? <CirclePlay size={16} /> : <CircleOff size={16} />}
          {apply.isPending ? (active ? 'Activando…' : 'Desactivando…') : `${active ? 'Activar' : 'Desactivar'} ${summary?.changed || ''}`}
        </button>
      </>}>
      <div className="status-dialog">
        <fieldset className="status-choice">
          <legend className="field-label">Qué hacer</legend>
          <div className="chips" role="radiogroup" aria-label="Qué hacer">
            <button type="button" role="radio" className="chip chip-danger" aria-checked={!active} onClick={() => setActive(false)}><CircleOff size={15} /> Desactivar</button>
            <button type="button" role="radio" className="chip" aria-checked={active} onClick={() => setActive(true)}><CirclePlay size={15} /> Activar</button>
          </div>
        </fieldset>
        <fieldset className="status-choice">
          <legend className="field-label">Cuáles</legend>
          <div className="chips" role="radiogroup" aria-label="Cuáles">
            <button type="button" role="radio" className="chip" aria-checked={scope === 'day'} onClick={() => setScope('day')}>
              Este día <span>{dayName(date)} {formatDate(date, 'short')}</span>
            </button>
            <button type="button" role="radio" className="chip" aria-checked={scope === 'week'} onClick={() => setScope('week')}>
              Toda la semana <span>{weekLabel(week[0]!)}</span>
            </button>
          </div>
        </fieldset>

        <p className="field-hint">
          {active
            ? 'Las funciones vuelven a venderse si su sala sigue libre a esa hora.'
            : 'Dejan de venderse, pero no se borran: después puedes volver a activarlas. Las que tienen boletos se quitan con Cancelar.'}
          {' '}Las que ya empezaron no se tocan.
        </p>

        <div className="status-result" aria-live="polite">
          {preview.isPending ? <p className="muted">Revisando…</p>
            : preview.error ? <p className="field-error">No se pudo revisar: {preview.error.message}</p>
              : summary && (
                <>
                  <p className="status-total">
                    {summary.changed
                      ? <>Se van a {verb} <strong>{plural(summary.changed, 'función', 'funciones')}</strong> de {range}.</>
                      : <>No hay funciones que {verb} en {range}.</>}
                  </p>
                  {skipped > 0 && (
                    <ul className="status-skipped">
                      {summary.skipped.map(s => <li key={s.reason}><strong>{s.count}</strong> se quedan como están: {s.reason}</li>)}
                    </ul>
                  )}
                </>
              )}
        </div>
      </div>
    </BaseDialog>
  )
}
