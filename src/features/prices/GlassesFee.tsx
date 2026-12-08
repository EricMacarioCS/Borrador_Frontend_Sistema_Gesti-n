/**
 * Cargo por lentes 3D del complejo (`complejo.cargo_lentes_3d`). Se guarda junto con la tarifa.
 * La venta lo suma a cada boleto de una función 3D y lo muestra como concepto aparte en el ticket.
 */
import { Check, CopyCheck, Glasses } from 'lucide-react'
import type { TicketType } from '@/domain/models'
import MoneyInput from '@/shared/ui/MoneyInput'
import { formatMoney } from '@/shared/lib/money'
import { GLASSES_LABEL, type MatrixRow } from './priceMatrix'
import './GlassesFee.css'

/** Montos de un clic: $4 es el cargo de referencia de la cadena. */
const QUICK = [0, 400]

interface Props {
  value: number | null
  saved: number
  onChange: (cents: number | null) => void
  rows: MatrixRow[]
  rateTypes: TicketType[]
  problem?: string
  /** Aplica el monto escrito a todos los complejos de la cuenta. Sin él no se muestra el botón. */
  onApplyAll?: () => void
  /** Por qué no se puede aplicar a todos ahora. */
  applyAllBlocked?: string
  applyingAll?: boolean
  /** Cuántos complejos alcanza «Aplicar a todos». */
  scopeCount?: number
}

export default function GlassesFee({ value, saved, onChange, rows, rateTypes, problem, onApplyAll, applyAllBlocked, applyingAll, scopeCount }: Props) {
  const rows3d = rows.filter(row => row.inUse && row.projection.code === '3d')
  // Ejemplo de ticket con la primera sala 3D y el primer boleto con precio.
  const sample = rows3d.flatMap(row => rateTypes.filter(type => row.prices[type.id] != null).map(type => ({ row, type }))).at(0)
  const ticket = sample?.row.prices[sample.type.id] ?? null
  const online = sample?.row.onlineFeeCents ?? 0
  const fee = value ?? 0

  return (
    <section className={`panel glasses${value !== saved && value !== null ? ' glasses-changed' : ''}`} aria-labelledby="lentes-titulo">
      <div className="glasses-icon" aria-hidden="true"><Glasses size={26} /></div>
      <div className="glasses-body">
        <h2 id="lentes-titulo">{GLASSES_LABEL}</h2>
        <p className="glasses-hint">Se cobra por boleto solo en funciones 3D y sale aparte en el ticket.{!rows3d.length && ' Este complejo hoy no tiene salas 3D.'}</p>
        <div className="glasses-controls">
          <div className="chips" role="group" aria-label="Montos rápidos">
            {QUICK.map(cents => (
              <button key={cents} type="button" className="chip" aria-pressed={value === cents} onClick={() => onChange(cents)}>
                {value === cents && <Check size={14} aria-hidden="true" />}{cents === 0 ? 'Sin cargo' : formatMoney(cents)}
              </button>
            ))}
          </div>
          <div className="glasses-input">
            <label htmlFor="lentes-monto">Otro monto</label>
            <MoneyInput id="lentes-monto" value={value} onChange={onChange} invalid={!!problem} />
          </div>
        </div>
        {value !== saved && value !== null && <small className="tar-before">antes {saved === 0 ? 'sin cargo' : formatMoney(saved)}</small>}
        {onApplyAll && (
          <div className="glasses-all">
            <button type="button" className="btn btn-secondary" disabled={!!applyAllBlocked || !!problem || value === null || applyingAll} onClick={onApplyAll}
              aria-describedby={applyAllBlocked ? 'lentes-todos-nota' : undefined}>
              <CopyCheck size={16} aria-hidden="true" />
              {value === null ? 'Aplicar a todos los complejos' : `Aplicar ${value === 0 ? 'sin cargo' : formatMoney(value)} a ${scopeCount ? `los ${scopeCount} complejos` : 'todos los complejos'}`}
            </button>
            {applyAllBlocked && <small id="lentes-todos-nota" className="muted">{applyAllBlocked}</small>}
          </div>
        )}
      </div>

      {sample && ticket !== null && (
        <div className="glasses-ticket">
          <p className="glasses-ticket-head">Así sale en el ticket</p>
          <dl>
            <dt>Boleto {sample.type.name} · {sample.row.roomType.name} 3D</dt><dd>{formatMoney(ticket)}</dd>
            <dt className={fee ? 'glasses-line' : 'glasses-line muted'}>{GLASSES_LABEL}</dt><dd className={fee ? 'glasses-line' : 'glasses-line muted'}>{fee ? formatMoney(fee) : 'sin cargo'}</dd>
            <dt>Cargo en línea</dt><dd>{formatMoney(online)}</dd>
            <dt className="glasses-total">Total</dt><dd className="glasses-total">{formatMoney(ticket + fee + online)}</dd>
          </dl>
        </div>
      )}
    </section>
  )
}
