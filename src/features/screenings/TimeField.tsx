/**
 * Campo de hora en 24 horas: se escribe como sea ("2030", "8:30 pm") y se ajusta con − / + o con
 * las flechas (5 minutos; 15 con Mayús). El cambio se aplica al salir del campo o con Enter,
 * para no reacomodar salas a medio escribir.
 */
import { useState, type KeyboardEvent } from 'react'
import { Minus, Plus } from 'lucide-react'
import { parseTime, shiftTime } from './timeText'
import './TimeField.css'

export default function TimeField({ value, onChange, id, label, step = 5, disabled = false }: {
  /** "HH:MM" */
  value: string
  onChange: (time: string) => void
  id?: string
  /** Nombre para lectores de pantalla cuando no hay <label> visible. */
  label?: string
  step?: number
  disabled?: boolean
}) {
  // null: no se está escribiendo, se muestra el valor.
  const [draft, setDraft] = useState<string | null>(null)
  const invalid = draft !== null && draft.trim() !== '' && parseTime(draft) === null

  const commit = () => {
    if (draft === null) return
    const parsed = parseTime(draft)
    setDraft(null)
    if (parsed && parsed !== value) onChange(parsed)
  }
  const nudge = (minutes: number) => {
    const base = (draft !== null && parseTime(draft)) || value || '00:00'
    setDraft(null)
    onChange(shiftTime(base, minutes))
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); commit() }
    else if (e.key === 'Escape') setDraft(null)
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      nudge((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 15 : step))
    }
  }

  return (
    <span className={`time-field${invalid ? ' invalid' : ''}${disabled ? ' disabled' : ''}`}>
      <button type="button" className="step" tabIndex={-1} disabled={disabled} aria-label={`${step} minutos antes`} onClick={() => nudge(-step)}><Minus size={14} /></button>
      <input id={id} className="time-text" type="text" inputMode="numeric" autoComplete="off" spellCheck={false} placeholder="HH:MM"
        value={draft ?? value} disabled={disabled} aria-label={label} aria-invalid={invalid || undefined}
        title="Escribe la hora (20:30, 2030, 8:30 pm). Flechas: ±5 min."
        onFocus={e => e.target.select()} onChange={e => setDraft(e.target.value)} onBlur={commit} onKeyDown={onKeyDown} />
      <button type="button" className="step" tabIndex={-1} disabled={disabled} aria-label={`${step} minutos después`} onClick={() => nudge(step)}><Plus size={14} /></button>
    </span>
  )
}
