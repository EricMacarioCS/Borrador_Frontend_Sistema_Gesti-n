/**
 * Saludo del inicio: fecha, nombre, accesos a lo que más se hace en el día y una ilustración de cine.
 * Los accesos solo aparecen si la cuenta tiene permiso para ese módulo.
 */
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { CalendarPlus, Popcorn, Tags, Users } from 'lucide-react'
import { useSession } from '@/app/stores/session'
import type { Permission } from '@/domain/models'
import { formatDate } from '@/shared/lib/datetime'

interface Props {
  firstName: string
  today: string
  /** Selector de complejo, si la cuenta ve más de uno. */
  scope?: ReactNode
}

export default function DashboardHero({ firstName, today, scope }: Props) {
  const store = useSession()
  const links = [
    { to: '/funciones/programar', label: 'Programar funciones', Icon: CalendarPlus, permission: 'screenings.manage', tone: 'blue' },
    { to: '/dulceria', label: 'Revisar la dulcería', Icon: Popcorn, permission: 'products.manage', tone: 'peach' },
    { to: '/tarifas', label: 'Ajustar tarifas', Icon: Tags, permission: 'prices.manage', tone: 'lilac' },
    { to: '/empleados', label: 'Ver al personal', Icon: Users, permission: 'employees.manage', tone: 'mint' }
  ] satisfies { to: string; label: string; Icon: typeof Users; permission: Permission; tone: string }[]
  const allowed = links.filter(link => store.can(link.permission))

  return (
    <section className="panel dash-hero" aria-labelledby="dash-hola">
      <div className="dash-hero-copy">
        <p className="eyebrow">{formatDate(today)}</p>
        <h1 id="dash-hola">Hola, {firstName}</h1>
        <p className="dash-hero-question">¿Qué hacemos hoy?</p>
        {allowed.length > 0 && (
          <ul className="dash-quick" role="list">
            {allowed.map(({ to, label, Icon, tone }) => (
              <li key={to}>
                <Link to={to} className={`dash-quick-link ${tone}`}><span className="dash-quick-icon"><Icon size={16} aria-hidden="true" /></span>{label}</Link>
              </li>
            ))}
          </ul>
        )}
        {scope}
      </div>
      <CinemaArt />
    </section>
  )
}

/** Ilustración propia: bote de palomitas, lentes 3D, boleto y destellos. */
function CinemaArt() {
  return (
    <svg className="dash-art" viewBox="0 0 260 200" role="img" aria-label="Palomitas, boleto y lentes 3D">
      <defs>
        <linearGradient id="dash-glow" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--pastel-lilac)" />
          <stop offset="1" stopColor="var(--pastel-blue)" />
        </linearGradient>
      </defs>
      <circle cx="140" cy="104" r="86" fill="url(#dash-glow)" />
      {/* Boleto */}
      <g transform="rotate(-14 70 132)">
        <path d="M30 108h82a8 8 0 0 0 0 16 8 8 0 0 0 0 16H30a8 8 0 0 0 0-16 8 8 0 0 0 0-16z" fill="#fff" stroke="#2b3a9f" strokeWidth="3" />
        <path d="M86 112v28" stroke="#2b3a9f" strokeWidth="2.5" strokeDasharray="4 4" />
        <rect x="42" y="118" width="32" height="5" rx="2.5" fill="#e4003a" />
        <rect x="42" y="128" width="22" height="4" rx="2" fill="#9aa5d6" />
      </g>
      {/* Palomitas */}
      <g>
        <circle cx="130" cy="62" r="14" fill="#fff4d6" stroke="#e8b23a" strokeWidth="2" />
        <circle cx="150" cy="54" r="15" fill="#fffaf0" stroke="#e8b23a" strokeWidth="2" />
        <circle cx="170" cy="62" r="14" fill="#fff4d6" stroke="#e8b23a" strokeWidth="2" />
        <circle cx="186" cy="74" r="11" fill="#fffaf0" stroke="#e8b23a" strokeWidth="2" />
        <circle cx="116" cy="74" r="11" fill="#fffaf0" stroke="#e8b23a" strokeWidth="2" />
        <path d="M110 76h86l-12 98h-62z" fill="#fff" stroke="#1c2340" strokeWidth="3" strokeLinejoin="round" />
        <path d="M128 76l6 98M153 76v98M178 76l-6 98" stroke="#e4003a" strokeWidth="9" />
        <path d="M110 76h86l-12 98h-62z" fill="none" stroke="#1c2340" strokeWidth="3" strokeLinejoin="round" />
        <rect x="104" y="70" width="98" height="12" rx="6" fill="#1c2340" />
      </g>
      {/* Lentes 3D */}
      <g transform="rotate(10 214 150)">
        <rect x="184" y="136" width="26" height="20" rx="6" fill="#ff5a7a" stroke="#1c2340" strokeWidth="3" />
        <rect x="216" y="136" width="26" height="20" rx="6" fill="#4fb3ff" stroke="#1c2340" strokeWidth="3" />
        <path d="M210 144h6" stroke="#1c2340" strokeWidth="3" />
      </g>
      {/* Destellos */}
      <path d="M62 52l4 10 10 4-10 4-4 10-4-10-10-4 10-4z" fill="#ffcf3d" />
      <path d="M224 44l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="#7c5cff" />
      <circle cx="236" cy="96" r="4" fill="#e4003a" />
      <circle cx="48" cy="92" r="3" fill="#2b3a9f" />
    </svg>
  )
}
