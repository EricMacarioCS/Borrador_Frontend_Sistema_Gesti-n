import { useLayoutEffect, useRef, useState } from 'react'
import { Link, NavLink } from 'react-router'
import { X } from 'lucide-react'
import { navGroups, navItems } from '@/app/navigation'
import { useSession } from '@/app/stores/session'
import { useRouteHandle } from '@/App'
import './AppSidebar.css'

export default function AppSidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const store = useSession()
  const handle = useRouteHandle()
  const nav = useRef<HTMLElement>(null)
  /** Posición de la «lámpara» que ilumina el módulo activo; se desliza al cambiar de módulo. */
  const [lamp, setLamp] = useState<{ top: number; height: number } | null>(null)
  useLayoutEffect(() => {
    const place = () => {
      const active = nav.current?.querySelector<HTMLElement>('.link.active')
      setLamp(active ? { top: active.offsetTop, height: active.offsetHeight } : null)
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [handle.name, store.session.permissions])
  const groups = navGroups()
    .map(group => ({ group, items: navItems().filter(item => item.group === group && store.can(item.permission)) }))
    .filter(entry => entry.items.length)

  return (
    <aside className={`sidebar${open ? ' open' : ''}`} aria-label="Menú principal">
      <div className="brand">
        <Link to="/" className="brand-link">
          <img className="logo" src="/logo.svg" alt="Cinépolis" />
        </Link>
        <button type="button" className="icon-btn close" aria-label="Cerrar menú" onClick={onClose}><X size={18} /></button>
      </div>
      <nav className="nav" ref={nav}>
        {lamp && <span className="lamp" aria-hidden="true" style={{ transform: `translateY(${lamp.top}px)`, height: lamp.height }}><i className="lamp-bulb" /><i className="lamp-glow" /></span>}
        {groups.map(entry => (
          <div key={entry.group} className="section" role="group" aria-label={entry.group}>
            {entry.items.map(item => {
              const Icon = item.icon
              const active = handle.name === item.name || (handle.name === 'schedule' && item.name === 'screenings')
              return (
                <NavLink key={item.name} to={item.path} end className={`link${active ? ' active' : ''}`} aria-current={active ? 'page' : undefined}>
                  <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
                  <span>{item.label}</span>
                </NavLink>
              )
            })}
          </div>
        ))}
      </nav>
    </aside>
  )
}
