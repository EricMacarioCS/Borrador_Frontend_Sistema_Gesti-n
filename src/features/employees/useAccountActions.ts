import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { keys } from '@/app/queries'
import { useServices } from '@/app/services'
import type { AccountIssued, Employee } from '@/domain/models'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'

const fullName = (e: Employee) => `${e.firstName} ${e.lastName}`

/**
 * Dar acceso, restablecer la contraseña y activar o desactivar la cuenta de un empleado.
 * Cada acción pide confirmación; la contraseña temporal se guarda solo en memoria hasta que se cierra su ventana.
 */
export function useAccountActions() {
  const { employees } = useServices()
  const queryClient = useQueryClient()
  const [issued, setIssued] = useState<AccountIssued | null>(null)
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: keys.employees() })
    void queryClient.invalidateQueries({ queryKey: keys.activity() })
  }

  const give = useMutation({ mutationFn: (e: Employee) => employees.createAccount(e.id), onSuccess: r => { refresh(); setIssued(r) }, onError: toastError })
  const reset = useMutation({ mutationFn: (e: Employee) => employees.resetPassword(e.id), onSuccess: r => { refresh(); setIssued(r) }, onError: toastError })
  const toggle = useMutation({
    mutationFn: (e: Employee) => employees.setAccountActive(e.id, !e.account!.active),
    onSuccess: saved => { refresh(); toast(saved.account?.active ? `${fullName(saved)} puede volver a entrar.` : `${fullName(saved)} ya no puede entrar.`) },
    onError: toastError
  })

  return {
    issued,
    closeIssued: () => setIssued(null),
    pending: give.isPending || reset.isPending || toggle.isPending,
    async give(e: Employee) {
      const ok = await confirmAction({
        title: 'Dar acceso al sistema',
        text: `${fullName(e)} podrá entrar con su correo (${e.email}) y hacer lo que permite su puesto. Se genera una contraseña temporal que verás una sola vez. ¿Seguro?`,
        confirmLabel: 'Sí, dar acceso'
      })
      if (ok) give.mutate(e)
    },
    async reset(e: Employee) {
      const ok = await confirmAction({
        title: 'Nueva contraseña temporal',
        text: `La contraseña actual de ${fullName(e)} deja de servir y se cierran sus sesiones abiertas. ¿Seguro?`,
        confirmLabel: 'Sí, generar'
      })
      if (ok) reset.mutate(e)
    },
    async toggle(e: Employee) {
      const disabling = e.account!.active
      const ok = await confirmAction(disabling
        ? { title: 'Quitar el acceso', text: `${fullName(e)} ya no podrá entrar y se cierran sus sesiones abiertas. Su registro como empleado no cambia. ¿Seguro?`, confirmLabel: 'Sí, quitar acceso', danger: true }
        : { title: 'Devolver el acceso', text: `${fullName(e)} podrá volver a entrar con su contraseña de antes. ¿Seguro?`, confirmLabel: 'Sí, devolver acceso' })
      if (ok) toggle.mutate(e)
    }
  }
}
