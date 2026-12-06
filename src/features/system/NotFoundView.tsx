import { SearchX } from 'lucide-react'
import SystemMessage from './SystemMessage'
import { useSession } from '@/app/stores/session'

export default function NotFoundView() {
  const store = useSession()
  return (
    <div className={store.signedIn ? undefined : 'system-alone'}>
      <SystemMessage code="404" icon={<SearchX size={26} />} title="Esta página no existe"
        text="Revisa la dirección o vuelve al inicio." action={{ to: '/', label: 'Ir al inicio' }} />
    </div>
  )
}
