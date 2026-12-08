import { ShieldAlert } from 'lucide-react'
import SystemMessage from './SystemMessage'
import { firstAllowed } from '@/app/navigation'
import { useSession } from '@/app/stores/session'

/** Se llega aquí al abrir un módulo que la cuenta no tiene. El servidor también lo rechaza. */
export default function ForbiddenView() {
  const store = useSession()
  const home = firstAllowed(store.can)
  return (
    <SystemMessage code="403" icon={<ShieldAlert size={26} />} title="No tienes acceso a este módulo"
      text="Tu puesto no incluye este módulo. Si lo necesitas, pídelo al administrador de la cadena."
      action={home ? { to: home.path, label: `Ir a ${home.label}` } : undefined} />
  )
}
