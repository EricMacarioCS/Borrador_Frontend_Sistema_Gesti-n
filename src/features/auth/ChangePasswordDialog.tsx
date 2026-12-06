/**
 * Cambiar la contraseña propia en un paso: la actual, la nueva y Guardar. Las reglas se ven mientras se escribe
 * (largo, sin usuario ni palabras obvias). Al guardar se cierran las demás sesiones de la cuenta.
 */
import { useId, useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Check, Eye, EyeOff, Save, X } from 'lucide-react'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import { PASSWORD_MIN, passwordProblem } from '@/domain/rules'
import BaseDialog from '@/shared/ui/BaseDialog'
import ActionButton, { actionStatus, DONE_PAUSE_MS } from '@/shared/ui/ActionButton'
import { toast } from '@/shared/hooks/feedback'
import { toApiError } from '@/shared/lib/errors'
import { errorMessage } from '@/shared/lib/messages'
import './ChangePasswordDialog.css'

export default function ChangePasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { auth } = useServices()
  const user = useSession().session.user
  const id = useId()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const problem = passwordProblem(next, user?.username ?? '', user?.email ?? '')
  const checks = [
    { ok: next.length >= PASSWORD_MIN, text: `${PASSWORD_MIN} caracteres o más (una frase sirve)` },
    { ok: next.length > 0 && !problem?.includes('usuario'), text: 'Sin tu usuario ni tu correo' },
    { ok: next.length > 0 && !problem?.includes('obvias') && !problem?.includes('distintos'), text: 'Sin palabras obvias' }
  ]

  function close() {
    setCurrent(''); setNext(''); setShow(false); setError(null); save.reset()
    onClose()
  }

  const save = useMutation({
    mutationFn: () => auth.changePassword(current, next),
    onSuccess: () => {
      toast('Tu contraseña cambió. Las demás sesiones se cerraron.')
      setTimeout(close, DONE_PAUSE_MS)
    },
    onError: caught => setError(errorMessage(toApiError(caught)))
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    if (!current) return setError('Escribe tu contraseña actual.')
    if (problem) return setError(problem)
    save.mutate()
  }

  return (
    <BaseDialog open={open} label="Cambiar contraseña" eyebrow="Tu cuenta" size="small" dirty={!!(current || next) && !save.isSuccess} onClose={close}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={close}>Cancelar</button>
        <ActionButton type="submit" form={`${id}-form`} label="Guardar" pendingLabel="Guardando" doneLabel="Guardada" icon={<Save size={17} />} status={actionStatus(save)} />
      </>}>
      <form id={`${id}-form`} className="form pwd-form" noValidate onSubmit={submit}>
        {/* Para que el gestor de contraseñas del navegador sepa de qué cuenta es. */}
        <input type="text" autoComplete="username" value={user?.username ?? ''} readOnly hidden />
        <div className="field">
          <label htmlFor={`${id}-current`}>Contraseña actual</label>
          <input id={`${id}-current`} value={current} onChange={e => setCurrent(e.target.value)} className="input" type={show ? 'text' : 'password'} autoComplete="current-password" autoFocus />
        </div>
        <div className="field">
          <label htmlFor={`${id}-next`}>Nueva contraseña</label>
          <div className="pwd-input">
            <input id={`${id}-next`} value={next} onChange={e => setNext(e.target.value)} className="input" type={show ? 'text' : 'password'} autoComplete="new-password" maxLength={128} />
            <button type="button" className="icon-btn" aria-label={show ? 'Ocultar contraseñas' : 'Mostrar contraseñas'} onClick={() => setShow(!show)}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button>
          </div>
          <div className="pwd-meter" aria-hidden="true"><i style={{ width: `${Math.min(100, (next.length / 20) * 100)}%` }} data-ok={!problem || undefined} /></div>
          <ul className="pwd-checks" aria-label="Reglas">
            {checks.map(c => <li key={c.text} data-ok={c.ok || undefined}>{c.ok ? <Check size={14} aria-hidden="true" /> : <X size={14} aria-hidden="true" />}{c.text}</li>)}
          </ul>
        </div>
        {error && <p className="notice danger" role="alert">{error}</p>}
      </form>
    </BaseDialog>
  )
}
