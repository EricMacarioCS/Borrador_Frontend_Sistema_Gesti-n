import { Link } from 'react-router'
import type { ReactNode } from 'react'
import { CalendarDays, CalendarPlus, Copy, List } from 'lucide-react'
import './screenings.css'

/** Secciones del módulo de funciones. `key` es la de la dirección: la lista vive en /funciones y lo demás en /funciones/programar. */
export type ScheduleTab = 'lista' | 'calendario' | 'agregar' | 'copiar'

const TABS: { key: ScheduleTab; label: string; to: string; icon: typeof List }[] = [
  { key: 'lista', label: 'Todas las funciones', to: '/funciones', icon: List },
  { key: 'calendario', label: 'Calendario', to: '/funciones/programar?modo=calendario', icon: CalendarDays },
  { key: 'agregar', label: 'Agregar funciones', to: '/funciones/programar', icon: CalendarPlus },
  { key: 'copiar', label: 'Copiar semana', to: '/funciones/programar?modo=copiar', icon: Copy }
]

/** Pestañas del módulo, con el mismo estilo de lámpara que el resto del panel. */
export default function ScheduleTabs({ current }: { current: ScheduleTab }) {
  return (
    <nav className="tabs fun-tabs" aria-label="Secciones de funciones">
      {TABS.map(tab => (
        <Link key={tab.key} to={tab.to} aria-current={tab.key === current ? 'page' : undefined}>
          <tab.icon size={16} aria-hidden="true" /> {tab.label}
        </Link>
      ))}
    </nav>
  )
}

/** Encabezado de cada sección: etiqueta, título grande y acciones a la derecha. */
export function ScheduleHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <p className="eyebrow fun-eyebrow">Funciones y horarios</p>
        <h1 className="fun-title">{title}</h1>
      </div>
      {children && <div className="page-actions">{children}</div>}
    </div>
  )
}
