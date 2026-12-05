/**
 * Historial de la tarifa de un complejo: cada guardado con quién, cuándo y qué precios movió.
 * El servidor lo lee de la bitácora que ya existe (`auditoria_cambio`), sin tablas nuevas.
 */
import { useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, Minus, Plus } from 'lucide-react'
import { useTicketPriceHistory } from '@/app/queries'
import type { TicketPriceHistoryChange } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import { formatDateTime } from '@/shared/lib/datetime'
import { formatMoney } from '@/shared/lib/money'
import { plural } from '@/shared/lib/text'

interface Props {
  complexId: string
  complexName: string
}

function Direction({ change }: { change: TicketPriceHistoryChange }) {
  if (change.beforeCents === null) return <span className="tar-dir tar-dir-new"><Plus size={13} aria-hidden="true" /> Nuevo</span>
  if (change.afterCents === null) return <span className="tar-dir tar-dir-removed"><Minus size={13} aria-hidden="true" /> Se quitó</span>
  const percent = Math.round((change.afterCents - change.beforeCents) / change.beforeCents * 1000) / 10
  return change.afterCents > change.beforeCents
    ? <span className="tar-dir tar-dir-up"><ArrowUp size={13} aria-hidden="true" /> {percent} %</span>
    : <span className="tar-dir tar-dir-down"><ArrowDown size={13} aria-hidden="true" /> {Math.abs(percent)} %</span>
}

export default function PriceHistory({ complexId, complexName }: Props) {
  const history = useTicketPriceHistory(complexId, true)
  const [open, setOpen] = useState<string | null>(null)

  return (
    <StateView loading={history.isPending} error={history.error} skeleton="rows" onRetry={() => void history.refetch()}
      empty={!history.data?.length} emptyTitle="Sin cambios registrados"
      emptyText={`Cuando alguien guarde la tarifa de ${complexName}, aquí aparecerá quién fue, cuándo y qué precios cambió.`}>
      <ol className="tar-history" aria-label={`Guardados de la tarifa de ${complexName}`}>
        {history.data?.map(entry => {
          const expanded = open === entry.id
          const panelId = `tar-history-${entry.id}`
          return (
            <li key={entry.id} className="panel tar-history-item">
              <button type="button" className="tar-history-head" aria-expanded={expanded} aria-controls={panelId}
                disabled={!entry.changes.length} onClick={() => setOpen(expanded ? null : entry.id)}>
                <span className="tar-history-when">
                  <strong>{formatDateTime(entry.at)}</strong>
                  <small>{entry.actor}</small>
                </span>
                <span className="tar-history-summary">{entry.summary}</span>
                {entry.changes.length > 0 && (
                  <span className="tar-history-toggle">{plural(entry.changes.length, 'precio', 'precios')} <ChevronDown size={16} aria-hidden="true" /></span>
                )}
              </button>
              {expanded && (
                <div id={panelId} className="table-wrap">
                  <table className="data tar-history-table">
                    <thead><tr><th>Sala</th><th>Proyección</th><th>Boleto</th><th>Antes</th><th>Después</th><th>Cambio</th></tr></thead>
                    <tbody>
                      {entry.changes.map((change, i) => (
                        <tr key={i}>
                          <td>{change.roomType}</td>
                          <td>{change.projection}</td>
                          <td>{change.ticketType}</td>
                          <td className="num">{change.beforeCents === null ? '—' : formatMoney(change.beforeCents)}</td>
                          <td className="num"><strong>{change.afterCents === null ? '—' : formatMoney(change.afterCents)}</strong></td>
                          <td><Direction change={change} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </li>
          )
        })}
      </ol>
      <p className="field-hint tar-spaced-top">Se muestran los últimos 50 guardados. Los registros anteriores a esta versión solo muestran el resumen.</p>
    </StateView>
  )
}
