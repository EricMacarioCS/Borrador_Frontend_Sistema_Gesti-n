/**
 * Botón de acción en forma de píldora con un círculo para el ícono. Muestra el avance de la acción:
 * en reposo el ícono, mientras trabaja el círculo se llena, y al terminar cambia a azul con una palomita.
 */
import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import './ActionButton.css'

export type ActionStatus = 'idle' | 'pending' | 'done'

interface Props {
  label: string
  pendingLabel?: string
  doneLabel?: string
  icon: ReactNode
  status?: ActionStatus
  type?: 'button' | 'submit'
  form?: string
  disabled?: boolean
  tone?: 'dark' | 'blue'
  block?: boolean
  onClick?: () => void
}

export default function ActionButton({ label, pendingLabel, doneLabel, icon, status = 'idle', type = 'button', form, disabled, tone = 'dark', block, onClick }: Props) {
  const text = status === 'pending' ? pendingLabel ?? label : status === 'done' ? doneLabel ?? label : label
  return (
    <button type={type} form={form} className={`action-btn action-${tone} is-${status}${block ? ' action-block' : ''}`}
      disabled={disabled || status !== 'idle'} aria-busy={status === 'pending' || undefined} onClick={onClick}>
      <span className="action-label" aria-live="polite">{text}</span>
      <span className="action-icon" aria-hidden="true">
        {status === 'done' ? <Check size={17} strokeWidth={2.5} /> : status === 'pending' ? <i className="action-fill" /> : icon}
      </span>
    </button>
  )
}

/** Estado del botón a partir de una mutación de TanStack Query. */
export const actionStatus = (mutation: { isPending: boolean; isSuccess: boolean }): ActionStatus =>
  mutation.isPending ? 'pending' : mutation.isSuccess ? 'done' : 'idle'

/** Tiempo para ver la palomita antes de cerrar un diálogo. */
export const DONE_PAUSE_MS = 650
