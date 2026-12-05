/**
 * Cancelar funciones con boletos vendidos: motivo, resumen de lo que se afecta y confirmación.
 * Académico: el reembolso no mueve dinero, solo queda registrado en la venta.
 */
import { useId, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban } from 'lucide-react'
import { keys } from '@/app/queries'
import { useServices } from '@/app/services'
import type { Screening } from '@/domain/models'
import BaseDialog from '@/shared/ui/BaseDialog'
import StateView from '@/shared/ui/StateView'
import { toast, toastError } from '@/shared/hooks/feedback'
import { formatMoney } from '@/shared/lib/money'
import { newIdempotencyKey } from '@/shared/lib/ids'

const REASONS = ['Corte de luz', 'Falla técnica', 'Falla de proyección', 'Otro']

export default function CancelDialog({ screenings, dayLabel, onClose, onDone }: {
  /** Vacío: la ventana está cerrada. */
  screenings: Screening[]
  dayLabel: string
  onClose: () => void
  onDone: () => void
}) {
  const id = useId()
  const { screenings: port } = useServices()
  const queryClient = useQueryClient()
  const idempotencyKey = useRef<string | null>(null)
  const [reason, setReason] = useState(REASONS[0]!)
  const [detail, setDetail] = useState('')
  const ids = screenings.map(s => s.id)
  const open = ids.length > 0
  const fullReason = reason === 'Otro' ? detail.trim() : detail.trim() ? `${reason}: ${detail.trim()}` : reason

  const preview = useQuery({
    queryKey: ['cancellation-preview', ids],
    queryFn: ({ signal }) => port.previewCancellation(ids, signal),
    enabled: open,
    staleTime: 0
  })
  const cancel = useMutation({
    mutationFn: () => {
      idempotencyKey.current ??= newIdempotencyKey()
      return port.cancel(ids, fullReason, idempotencyKey.current)
    },
    onSuccess: summary => {
      idempotencyKey.current = null
      void queryClient.invalidateQueries({ queryKey: keys.allScreenings() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(`Se ${summary.screenings === 1 ? 'canceló 1 función' : `cancelaron ${summary.screenings} funciones`}` +
        (summary.tickets ? `. Reembolso registrado: ${formatMoney(summary.refundCents)} de ${summary.sales} ${summary.sales === 1 ? 'venta' : 'ventas'}.` : '.'), 'success')
      onDone()
    },
    onError: toastError
  })

  const titles = [...new Set(screenings.map(s => s.movieTitle))]
  const s = preview.data
  return (
    <BaseDialog open={open} label={ids.length === 1 ? 'Cancelar la función' : `Cancelar ${ids.length} funciones`} eyebrow={dayLabel} onClose={onClose}
      dirty={!!detail} size="medium"
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Volver</button>
        <button type="submit" form={`${id}-form`} className="btn btn-danger" disabled={cancel.isPending || !preview.data || !fullReason}>
          <Ban size={16} /> {cancel.isPending ? 'Cancelando…' : ids.length === 1 ? 'Cancelar función' : `Cancelar ${ids.length} funciones`}
        </button>
      </>}>
      <form id={`${id}-form`} className="form-grid cancel-form" onSubmit={e => { e.preventDefault(); cancel.mutate() }}>
        <p className="full muted">{titles.join(', ')}</p>
        <div className="field">
          <label htmlFor={`${id}-reason`}>Motivo *</label>
          <select id={`${id}-reason`} className="select" value={reason} onChange={e => setReason(e.target.value)}>
            {REASONS.map(r => <option key={r}>{r}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-detail`}>{reason === 'Otro' ? 'Describe el motivo *' : 'Detalle (opcional)'}</label>
          <input id={`${id}-detail`} className="input" value={detail} maxLength={300} onChange={e => setDetail(e.target.value)}
            placeholder={reason === 'Corte de luz' ? 'Ej.: sin energía de 15:00 a 19:00' : ''} />
        </div>

        <div className="full">
          <StateView loading={preview.isPending} error={preview.error} skeleton="rows" onRetry={() => void preview.refetch()}>
            {s && (
              <div className="cancel-summary" aria-live="polite">
                <dl>
                  <div><dt>Funciones</dt><dd>{s.screenings}</dd></div>
                  <div><dt>Boletos</dt><dd>{s.tickets}</dd></div>
                  <div><dt>Ventas</dt><dd>{s.sales}</dd></div>
                  <div className="refund"><dt>Reembolso</dt><dd>{formatMoney(s.refundCents)}</dd></div>
                </dl>
                <ul>
                  <li>Las funciones dejan de venderse y sus boletos quedan cancelados.</li>
                  {s.fullSales > 0 && <li>{s.fullSales} {s.fullSales === 1 ? 'venta queda reembolsada' : 'ventas quedan reembolsadas'} por completo.</li>}
                  {s.partialSales > 0 && <li>{s.partialSales} {s.partialSales === 1 ? 'venta tiene' : 'ventas tienen'} boletos de otras funciones: se reembolsa solo la parte cancelada.</li>}
                  {s.tickets > 0 && <li>Incluye el cargo por servicio proporcional. La dulcería no se reembolsa.</li>}
                  {s.tickets === 0 && <li>No hay boletos vendidos: solo se desactivan.</li>}
                </ul>
                <p className="field-hint">Proyecto académico: el reembolso no mueve dinero, queda registrado en la venta. No se puede deshacer.</p>
              </div>
            )}
          </StateView>
        </div>
      </form>
    </BaseDialog>
  )
}
