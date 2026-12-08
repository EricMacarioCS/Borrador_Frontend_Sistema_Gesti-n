/**
 * Confirmación antes de guardar la tarifa de un complejo. Guardar cambia de inmediato lo que pagan los clientes,
 * así que se muestra exactamente qué cambia y, si hay cambios grandes o precios quitados, se pide marcar que se revisaron.
 */
import { useState } from 'react'
import { ArrowDownRight, ArrowUpRight, Minus, Plus, Save, TriangleAlert } from 'lucide-react'
import ActionButton, { type ActionStatus } from '@/shared/ui/ActionButton'
import BaseDialog from '@/shared/ui/BaseDialog'
import { useOnOpen } from '@/shared/hooks/draft'
import { formatMoney } from '@/shared/lib/money'
import { BIG_CHANGE_PERCENT, type PriceChange, type SheetDiff } from './priceMatrix'

interface Props {
  open: boolean
  complexName: string
  diff: SheetDiff
  status: ActionStatus
  onConfirm: () => void
  onClose: () => void
}

const money = (cents: number | null) => cents === null ? 'Sin precio' : formatMoney(cents)

function Variation({ change }: { change: PriceChange }) {
  if (change.kind === 'new') return <span className="tar-delta new"><Plus size={13} aria-hidden="true" /> Nuevo</span>
  if (change.kind === 'removed') return <span className="tar-delta removed"><Minus size={13} aria-hidden="true" /> Se quita</span>
  const up = change.kind === 'up'
  const big = Math.abs(change.percent ?? 0) >= BIG_CHANGE_PERCENT
  return (
    <span className={`tar-delta ${up ? 'up' : 'down'}${big ? ' big' : ''}`}>
      {up ? <ArrowUpRight size={13} aria-hidden="true" /> : <ArrowDownRight size={13} aria-hidden="true" />}
      {change.percent === null ? (up ? 'Sube' : 'Baja') : `${up ? '+' : ''}${change.percent}%`}
    </span>
  )
}

export default function SaveSheetDialog({ open, complexName, diff, status, onConfirm, onClose }: Props) {
  const [reviewed, setReviewed] = useState(false)
  useOnOpen(open, () => setReviewed(false))
  const risky = diff.big.length > 0 || diff.removed > 0
  const total = diff.changes.length
  // Primero lo que hay que revisar: cambios grandes y precios que se quitan.
  const weight = (c: PriceChange) => c.percent !== null && Math.abs(c.percent) >= BIG_CHANGE_PERCENT ? 0 : c.kind === 'removed' ? 1 : 2
  const sorted = [...diff.changes].sort((a, b) => weight(a) - weight(b))

  return (
    <BaseDialog open={open} label={`Guardar la tarifa de ${complexName}`} eyebrow="Tarifas" size="large" onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Seguir editando</button>
        <ActionButton label={`Sí, guardar ${total} ${total === 1 ? 'cambio' : 'cambios'}`} pendingLabel="Guardando" doneLabel="Guardado"
          icon={<Save size={17} />} status={status} disabled={risky && !reviewed} onClick={onConfirm} />
      </>}>
      <div className="tar-confirm">
        <p>Los clientes verán los nuevos precios en el sitio y en taquilla en cuanto guardes. Las compras ya pagadas no cambian.</p>

        <ul className="tar-summary" role="list">
          <li className="up"><strong>{diff.up}</strong> suben</li>
          <li className="down"><strong>{diff.down}</strong> bajan</li>
          <li className="new"><strong>{diff.added}</strong> nuevos</li>
          <li className="removed"><strong>{diff.removed}</strong> se quitan</li>
        </ul>

        {diff.big.length > 0 && (
          <p className="notice warning" role="alert">
            <TriangleAlert size={16} aria-hidden="true" /> {diff.big.length === 1 ? 'Un precio cambia' : `${diff.big.length} precios cambian`} {BIG_CHANGE_PERCENT}% o más. Revisa que no sea un error de captura (por ejemplo, un cero de más).
          </p>
        )}
        {diff.removed > 0 && (
          <p className="notice danger" role="alert">
            <TriangleAlert size={16} aria-hidden="true" /> {diff.removed === 1 ? 'Un precio se queda' : `${diff.removed} precios se quedan`} vacío: esas combinaciones ya no se podrán vender en este complejo.
          </p>
        )}

        <div className="tar-changes table-wrap">
          <table className="data">
            <thead><tr><th>Sala y proyección</th><th>Boleto</th><th className="num">Antes</th><th className="num">Después</th><th>Cambio</th></tr></thead>
            <tbody>
              {sorted.map(change => (
                <tr key={change.key} className={change.percent !== null && Math.abs(change.percent) >= BIG_CHANGE_PERCENT ? 'tar-row-big' : undefined}>
                  <td>{change.row}</td>
                  <td>{change.column}</td>
                  <td className="num muted">{money(change.beforeCents)}</td>
                  <td className="num"><strong>{money(change.afterCents)}</strong></td>
                  <td><Variation change={change} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {risky && (
          <label className="check tar-ack">
            <input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />
            Revisé los cambios marcados y quiero guardarlos.
          </label>
        )}
      </div>
    </BaseDialog>
  )
}
