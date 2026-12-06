import { useEffect, useId, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowRight, Eye, EyeOff, LockKeyhole, UserRound } from 'lucide-react'
import LoginArt from './LoginArt'
import ActionButton from '@/shared/ui/ActionButton'
import { useServices } from '@/app/services'
import { useSessionStore } from '@/app/stores/session'
import { toApiError } from '@/shared/lib/errors'
import { errorMessage } from '@/shared/lib/messages'
import './LoginView.css'

export default function LoginView() {
  const endedReason = useSessionStore(state => state.endedReason)
  const signIn = useSessionStore(state => state.signIn)
  const services = useServices()
  const id = useId()
  /** Correo o nombre de usuario (`usuario_admin.correo` o `username`). */
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Segundos que faltan para poder intentar de nuevo tras el bloqueo por intentos fallidos. */
  const [lockedFor, setLockedFor] = useState(0)
  const [capsLock, setCapsLock] = useState(false)

  useEffect(() => {
    if (lockedFor <= 0) return
    const timer = setTimeout(() => setLockedFor(lockedFor - 1), 1000)
    return () => clearTimeout(timer)
  }, [lockedFor])
  const readCaps = (event: KeyboardEvent<HTMLInputElement>) => setCapsLock(event.getModifierState('CapsLock'))
  const clock = `${Math.floor(lockedFor / 60)}:${String(lockedFor % 60).padStart(2, '0')}`

  const notice = endedReason === 'idle'
    ? 'Cerramos tu sesión por inactividad.'
    : endedReason === 'expired' ? 'Tu sesión terminó. Vuelve a entrar.' : null

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    if (!login.trim() || !password) {
      setError('Escribe tu correo o usuario y tu contraseña.')
      return
    }
    setBusy(true)
    try {
      await signIn(login.trim(), password)
      // Con la sesión abierta, el guardia de `App` lleva a la ruta pedida o al primer módulo permitido.
    } catch (caught) {
      const apiError = toApiError(caught)
      if (apiError.code === 'ACCOUNT_LOCKED' && apiError.retryAfterSeconds) {
        setLockedFor(apiError.retryAfterSeconds)
        setError('Por seguridad, la cuenta quedó en pausa tras varios intentos fallidos.')
      } else {
        setError(errorMessage(apiError))
      }
      setPassword('')
      setBusy(false)
    }
  }

  return (
    <div className="login">
      <div className="login-bg" aria-hidden="true">
        <i className="blob b1" /><i className="blob b2" /><i className="blob b3" />
        <svg className="wave" viewBox="0 0 1440 220" preserveAspectRatio="none"><path d="M0 120 C 240 40 480 200 720 130 C 960 60 1200 170 1440 90 L1440 220 L0 220 Z" /></svg>
        <i className="cloud c1" /><i className="cloud c2" />
      </div>
      <main className="login-card">
        <section className="login-hero" aria-hidden="true">
          <LoginArt />
          <div className="login-hero-copy">
            <p className="login-hello">¡Bienvenido!</p>
            <p>Sistema de gestión de complejos</p>
          </div>
        </section>
        <section className="login-panel" aria-labelledby="titulo-acceso">
          <img className="form-logo" src="/logo.svg" alt="Cinépolis" />
          <h1 id="titulo-acceso">Inicia sesión</h1>
          <p className="muted">Entra con tu correo o tu usuario.</p>
          {notice && <p className="notice warning" role="status">{notice}</p>}
          <form className="form" noValidate onSubmit={submit}>
            <div className="login-field">
              <label htmlFor={`${id}-login`}>Correo o usuario</label>
              <div className="login-input">
                <UserRound size={18} aria-hidden="true" />
                <input id={`${id}-login`} value={login} onChange={event => setLogin(event.target.value)} type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus aria-invalid={error ? 'true' : undefined} placeholder="nombre@cinepolis.com" />
              </div>
            </div>
            <div className="login-field">
              <label htmlFor={`${id}-password`}>Contraseña</label>
              <div className="login-input">
                <LockKeyhole size={18} aria-hidden="true" />
                <input id={`${id}-password`} value={password} onChange={event => setPassword(event.target.value)} type={show ? 'text' : 'password'} autoComplete="current-password" aria-invalid={error ? 'true' : undefined} onKeyUp={readCaps} onKeyDown={readCaps} onBlur={() => setCapsLock(false)} />
                <button type="button" className="login-eye" aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'} onClick={() => setShow(!show)}>
                  {show ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>
            {capsLock && <p className="login-caps" role="status">Tienes activadas las mayúsculas.</p>}
            {error && <p className="notice danger" role="alert">{error}{lockedFor > 0 && <> Intenta de nuevo en <strong>{clock}</strong>.</>}</p>}
            <ActionButton type="submit" tone="blue" block label={lockedFor > 0 ? `Espera ${clock}` : 'Entrar'} pendingLabel="Entrando" icon={<ArrowRight size={18} />} status={busy ? 'pending' : 'idle'} disabled={lockedFor > 0} />
          </form>
          {services.mode === 'mock' && (
            <div className="demo">
              <p><strong>Ambiente de demostración.</strong> Contraseña <code>Demo-2026</code>:</p>
              <ul>
                <li><code>admin</code>: administrador general.</li>
                <li><code>gerente.xalapa</code>: gerente de un complejo.</li>
              </ul>
            </div>
          )}
        </section>
      </main>
    </div>
  )
}
