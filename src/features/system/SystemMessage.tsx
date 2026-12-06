/** Pantalla de aviso del sistema (404, 403): código grande, qué pasó y un solo botón para seguir. */
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import './system.css'

interface Props {
  code: string
  title: string
  text: string
  action?: { to: string; label: string }
  icon: ReactNode
}

export default function SystemMessage({ code, title, text, action, icon }: Props) {
  return (
    <div className="panel system-view" role="status">
      <span className="system-icon" aria-hidden="true">{icon}</span>
      <p className="system-code" aria-hidden="true">{code}</p>
      <h1>{title}</h1>
      <p>{text}</p>
      {action && <Link to={action.to} className="btn btn-primary">{action.label}</Link>}
    </div>
  )
}
