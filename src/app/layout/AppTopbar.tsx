import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { FlaskConical, KeyRound, LogOut, MapPin, Menu } from 'lucide-react'
import WinkAvatar from '@/app/layout/WinkAvatar'
import ThemeToggle from '@/app/theme/ThemeToggle'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import ChangePasswordDialog from '@/features/auth/ChangePasswordDialog'
import './AppTopbar.css'

export default function AppTopbar({ onMenu }: { onMenu: () => void }) {
  const store = useSession()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const user = store.session.user
  const services = useServices()
  const [changing, setChanging] = useState(false)
  const scope = store.chainAdmin ? 'Toda la cadena' : store.complexes[0]?.name ?? 'Sin complejo'

  async function signOut() {
    await store.signOut()
    queryClient.clear()
    await navigate('/acceso')
  }

  return (
    <header className="topbar">
      <button type="button" className="icon-btn menu" aria-label="Abrir menú" onClick={onMenu}><Menu size={20} /></button>
      <div className="right">
        {services.mode === 'mock' && <span className="demo-pill" role="img" aria-label="Demostración con datos simulados" title="Demostración con datos simulados"><FlaskConical size={16} aria-hidden="true" /></span>}
        <ThemeToggle />
        <span className="scope"><MapPin size={14} aria-hidden="true" /> {scope}</span>
        <div className="user">
          <WinkAvatar name={user?.name ?? ''} />
          <span className="who" title={user?.roleName}><strong>{user?.name}</strong></span>
        </div>
        <button type="button" className="icon-btn" aria-label="Cambiar contraseña" title="Cambiar contraseña" onClick={() => setChanging(true)}><KeyRound size={18} /></button>
        <button type="button" className="icon-btn" aria-label="Cerrar sesión" title="Cerrar sesión" onClick={signOut}><LogOut size={18} /></button>
      </div>
      <ChangePasswordDialog open={changing} onClose={() => setChanging(false)} />
    </header>
  )
}
