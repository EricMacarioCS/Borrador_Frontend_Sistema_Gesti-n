/**
 * Editor del plano de asientos. Las columnas sin asiento son pasillos: así el plano irregular se guarda
 * sin columnas nuevas. Lo usan el plano de una sala existente y el alta de una sala nueva.
 */
import { useId, useState, type CSSProperties } from 'react'
import { Minus, Plus } from 'lucide-react'
import { SEAT_LABELS } from '@/domain/labels'
import type { SeatKind, SeatTemplateRow } from '@/domain/models'
import { rowLabel } from '@/domain/seatPlan'
import './SeatPlanEditor.css'

export interface SeatPlan { rows: SeatTemplateRow[]; columns: number }

type Brush = SeatKind | 'aisle'
const SEAT_KINDS = Object.keys(SEAT_LABELS) as SeatKind[]
const BRUSHES: { value: Brush; label: string }[] = [...SEAT_KINDS.map(value => ({ value, label: SEAT_LABELS[value] })), { value: 'aisle', label: 'Pasillo' }]
const seatAt = (row: SeatTemplateRow, column: number) => row.seats.find(seat => seat.column === column)

export const capacityOf = (rows: SeatTemplateRow[]) => rows.reduce((sum, row) => sum + row.seats.length, 0)

/** Plano a partir de filas guardadas: tantas columnas como la butaca más a la derecha. */
export const planOf = (rows: SeatTemplateRow[]): SeatPlan => ({ rows, columns: Math.max(1, ...rows.flatMap(row => row.seats.map(seat => seat.column))) })

/** Butacas más grandes en salas angostas, para que el plano llene el área sin desbordarse en las anchas. */
const seatSize = (columns: number) => Math.max(14, Math.min(26, Math.floor(680 / columns) - 4))

function Stepper({ label, value, min, max, onChange, less, more }: {
  label: string; value: number; min: number; max: number; onChange: (value: number) => void; less: string; more: string
}) {
  return (
    <div className="sp-stepper" role="group" aria-label={label}>
      <span className="sp-stepper-label">{label}</span>
      <button type="button" className="icon-btn" aria-label={less} disabled={value <= min} onClick={() => onChange(value - 1)}><Minus size={15} /></button>
      <strong aria-live="polite">{value}</strong>
      <button type="button" className="icon-btn" aria-label={more} disabled={value >= max} onClick={() => onChange(value + 1)}><Plus size={15} /></button>
    </div>
  )
}

export default function SeatPlanEditor({ plan, onChange, hint }: { plan: SeatPlan; onChange: (plan: SeatPlan) => void; hint?: string }) {
  const name = useId()
  const [brush, setBrush] = useState<Brush>('standard')
  const { rows, columns } = plan
  const setRows = (next: SeatTemplateRow[]) => onChange({ ...plan, rows: next })
  const counts = Object.fromEntries(SEAT_KINDS.map(kind => [kind, rows.reduce((sum, row) => sum + row.seats.filter(seat => seat.kind === kind).length, 0)])) as Record<SeatKind, number>
  const capacity = capacityOf(rows)

  function paint(index: number, column: number) {
    setRows(rows.map((row, i) => {
      if (i !== index) return row
      if (brush === 'aisle') return { ...row, seats: row.seats.filter(s => s.column !== column) }
      if (seatAt(row, column)) return { ...row, seats: row.seats.map(s => (s.column === column ? { ...s, kind: brush } : s)) }
      return { ...row, seats: [...row.seats, { column, kind: brush }].sort((a, b) => a.column - b.column) }
    }))
  }
  function setRowCount(count: number) {
    if (count < rows.length) return setRows(rows.slice(0, Math.max(1, count)))
    const last = rows.at(-1)
    setRows([...rows, { label: rowLabel(rows.length), seats: last ? last.seats.map(seat => ({ column: seat.column, kind: 'standard' as const })) : [{ column: 1, kind: 'standard' }] }])
  }
  function setColumns(value: number) {
    const next = Math.min(40, Math.max(1, value))
    // Una columna nueva entra con butacas estándar en todas las filas; quitarla borra las de la orilla.
    onChange({
      columns: next,
      rows: rows.map(row => ({
        ...row,
        seats: next > columns
          ? [...row.seats, ...Array.from({ length: next - columns }, (_, i) => ({ column: columns + i + 1, kind: 'standard' as const }))]
          : row.seats.filter(seat => seat.column <= next)
      }))
    })
  }

  return (
    <div className="seat-plan">
      <div className="sp-toolbar">
        <fieldset className="sp-brushes">
          <legend className="sp-legend">Al hacer clic en una butaca, marcarla como</legend>
          {BRUSHES.map(item => (
            <label key={item.value} className={`sp-brush k-${item.value}`}>
              <input type="radio" name={name} value={item.value} checked={brush === item.value} onChange={() => setBrush(item.value)} />
              <i aria-hidden="true" />
              {item.label}
              {item.value !== 'aisle' && <span className="sp-count">{counts[item.value]}</span>}
            </label>
          ))}
        </fieldset>
        <div className="sp-size">
          <Stepper label="Filas" value={rows.length} min={1} max={30} onChange={setRowCount} less="Quitar la última fila" more="Agregar una fila" />
          <Stepper label="Columnas" value={columns} min={1} max={40} onChange={setColumns} less="Quitar columna" more="Agregar columna" />
          <div className="sp-capacity"><strong>{capacity}</strong><span>asientos</span></div>
        </div>
      </div>
      <div className="sp-map" role="grid" aria-label={`Plano de ${rows.length} filas`} style={{ '--seat': `${seatSize(columns)}px`, '--cols': columns } as CSSProperties}>
        <div className="sp-screen" aria-hidden="true">PANTALLA</div>
        {rows.map((row, index) => (
          <div key={row.label} className="sp-row" role="row">
            <span className="sp-label" role="rowheader">{row.label}</span>
            {Array.from({ length: columns }, (_, i) => i + 1).map(column => {
              const seat = seatAt(row, column)
              return (
                <button key={column} type="button" role="gridcell" className={`sp-seat ${seat ? `k-${seat.kind}` : 'k-aisle'}`}
                  aria-label={`Fila ${row.label}, columna ${column}: ${seat ? SEAT_LABELS[seat.kind] : 'pasillo'}`} onClick={() => paint(index, column)} />
              )
            })}
            <span className="sp-label" aria-hidden="true">{row.label}</span>
          </div>
        ))}
      </div>
      {hint && <p className="field-hint">{hint}</p>}
    </div>
  )
}
