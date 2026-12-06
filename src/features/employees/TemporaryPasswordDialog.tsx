import { useState } from 'react'
import { Check, Copy, KeyRound } from 'lucide-react'
import type { AccountIssued } from '@/domain/models'
import BaseDialog from '@/shared/ui/BaseDialog'

/** Muestra una sola vez el usuario y la contraseña temporal. Al cerrar, se olvida. */
export default function TemporaryPasswordDialog({ issued, onClose }: { issued: AccountIssued | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const close = () => { setCopied(false); onClose() }
  async function copy() {
    if (!issued) return
    try {
      await navigator.clipboard.writeText(issued.temporaryPassword)
      setCopied(true)
    } catch { /* Sin portapapeles: se puede leer en pantalla. */ }
  }

  return (
    <BaseDialog open={!!issued} label="Contraseña temporal" eyebrow="Acceso" size="small" onClose={close}
      footer={<button type="button" className="btn btn-primary" onClick={close}>Listo, ya la entregué</button>}>
      {issued && (
        <div className="emp-secret">
          <KeyRound size={28} aria-hidden="true" />
          <p>Para <strong>{issued.employee.firstName} {issued.employee.lastName}</strong></p>
          <dl>
            <dt>Usuario</dt><dd>{issued.employee.account?.username}</dd>
            <dt>Contraseña temporal</dt>
            <dd className="emp-secret-value">
              <code aria-label="Contraseña temporal">{issued.temporaryPassword}</code>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => void copy()}>
                {copied ? <><Check size={14} /> Copiada</> : <><Copy size={14} /> Copiar</>}
              </button>
            </dd>
          </dl>
          <p className="notice small">Se muestra solo esta vez. Entrégala en persona; no la mandes por correo ni por chat. Al entrar, que la cambie en «Cambiar contraseña».</p>
        </div>
      )}
    </BaseDialog>
  )
}
