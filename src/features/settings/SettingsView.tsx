/**
 * Configuración: la cuenta propia (con cambiar contraseña a un clic), los permisos, la organización y la bitácora
 * de cambios filtrable por módulo. Todo es de consulta: aquí no hay nada que se pueda romper.
 * La versión y el ambiente van al pie, discretos: sirven para soporte, no para el trabajo diario.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import type { LucideIcon } from 'lucide-react'
import {
  AtSign, BadgePercent, Banknote, Building2, CalendarDays, Check, Clapperboard, Globe2, KeyRound, Layers,
  LogIn, MapPin, PanelsTopLeft, Popcorn, Server, ShieldCheck, Star, Tags, Timer, UserRound, Users
} from 'lucide-react'
import ActivityList from './ActivityList'
import { navItems } from '@/app/navigation'
import { useConfig, useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import ChangePasswordDialog from '@/features/auth/ChangePasswordDialog'
import { serverNow } from '@/shared/lib/clock'
import { DEFAULT_TIME_ZONE, formatTime } from '@/shared/lib/datetime'
import './SettingsView.css'

/** Áreas de la bitácora (`datos_nuevos.area`), cómo se llaman en el menú y su ícono. */
const AREAS: [string, string, LucideIcon][] = [
  ['', 'Todo', Layers], ['Acceso', 'Acceso', LogIn], ['Empleados', 'Empleados', Users], ['Tarifas', 'Tarifas', Tags],
  ['Promociones', 'Promociones', BadgePercent], ['Club', 'Club', Star], ['Dulcería', 'Dulcería', Popcorn],
  ['Funciones', 'Funciones', CalendarDays], ['Películas', 'Películas', Clapperboard], ['Contenido', 'Banners', PanelsTopLeft],
  ['Complejos', 'Complejos', Building2]
]

/** «UTC−6» a partir de la zona, sin depender de la del navegador. */
function utcOffset(timeZone: string, at: Date): string {
  const name = new Intl.DateTimeFormat('es-MX', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(at)
    .find(part => part.type === 'timeZoneName')?.value ?? ''
  return name.replace('GMT', 'UTC').replace('-', '−') || 'UTC'
}

/** Hora actual del servidor, refrescada cada 30 segundos. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date(serverNow()))
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date(serverNow())), 30_000)
    return () => window.clearInterval(id)
  }, [])
  return now
}

function Row({ icon: Icon, label, children, aside }: { icon: LucideIcon; label: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="set-row">
      <span className="set-row-icon" aria-hidden="true"><Icon size={16} /></span>
      <div className="set-row-body">
        <dt>{label}</dt>
        <dd>{children}</dd>
      </div>
      {aside && <div className="set-row-aside">{aside}</div>}
    </div>
  )
}

function initials(name = ''): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]?.toUpperCase()).join('') || '·'
}

export default function SettingsView() {
  const store = useSession()
  const config = useConfig()
  const services = useServices()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'bitacora' ? 'activity' : 'general'
  const [area, setArea] = useState('')
  const [changing, setChanging] = useState(false)
  const now = useNow()
  const user = store.session.user
  const modules = navItems().filter(item => store.can(item.permission))
  const perCity = new Map<string, number>()
  for (const complex of store.complexes) perCity.set(String(complex.cityId), (perCity.get(String(complex.cityId)) ?? 0) + 1)
  const cities = (store.reference?.cities ?? []).filter(city => !perCity.size || perCity.has(String(city.id)))
  const showTab = (next: 'general' | 'activity') => setParams(next === 'activity' ? { tab: 'bitacora' } : {}, { replace: true })

  return (
    <section className="settings-view">
      <div className="page-head">
        <div>
          <p className="eyebrow">Sistema</p>
          <h1>{tab === 'general' ? 'Configuración' : 'Bitácora'}</h1>
        </div>
      </div>

      <div className="tabs" role="tablist" aria-label="Secciones">
        <button type="button" role="tab" aria-selected={tab === 'general'} onClick={() => showTab('general')}>General</button>
        <button type="button" role="tab" aria-selected={tab === 'activity'} onClick={() => showTab('activity')}>Bitácora</button>
      </div>

      {tab === 'general' ? (
        <>
          <div className="set-grid">
            <article className="panel set-card set-account">
              <header className="set-profile">
                <span className="set-avatar" aria-hidden="true">{initials(user?.name)}</span>
                <div>
                  <h2>{user?.name}</h2>
                  <p className="set-sub">{user?.roleName}</p>
                </div>
              </header>
              <dl className="set-rows">
                <Row icon={UserRound} label="Usuario">{user?.username}</Row>
                <Row icon={AtSign} label="Correo">{user?.email}</Row>
                <Row icon={MapPin} label="Alcance">{store.chainAdmin ? 'Toda la cadena' : `Solo ${store.complexes[0]?.name ?? 'su complejo'}`}</Row>
                <Row icon={Timer} label="Cierre por inactividad">{config.idleMinutes ? `${config.idleMinutes} minutos sin uso` : 'Desactivado'}</Row>
              </dl>
              <div className="set-foot">
                <button type="button" className="btn btn-secondary" onClick={() => setChanging(true)}><KeyRound size={16} /> Cambiar contraseña</button>
              </div>
            </article>

            <article className="panel set-card">
              <header className="set-head">
                <span className="set-head-icon" aria-hidden="true"><ShieldCheck size={18} /></span>
                <h2>Permisos</h2>
              </header>
              <ul className="set-list" aria-label="Módulos a los que tienes acceso">
                {modules.map(({ name, label, group, icon: Icon }) => (
                  <li key={name}>
                    <span className="set-list-icon" aria-hidden="true"><Icon size={16} /></span>
                    <span className="set-list-text">{label}<small>{group}</small></span>
                    <Check size={16} className="set-list-ok" aria-label="Con acceso" />
                  </li>
                ))}
              </ul>
            </article>

            <article className="panel set-card">
              <header className="set-head">
                <span className="set-head-icon" aria-hidden="true"><Building2 size={18} /></span>
                <h2>Organización</h2>
              </header>
              <dl className="set-rows">
                <Row icon={Building2} label="Complejos visibles">{store.complexes.length}</Row>
                <Row icon={Banknote} label="Moneda" aside={<span className="set-tag">MXN</span>}>Peso mexicano</Row>
                <Row icon={Globe2} label="Zona horaria" aside={<span className="set-clock"><time dateTime={now.toISOString()}>{formatTime(now)}</time><small>hora local</small></span>}>
                  Centro de México
                  <span className="set-meta">{utcOffset(DEFAULT_TIME_ZONE, now)} · {DEFAULT_TIME_ZONE}</span>
                </Row>
              </dl>
              {cities.length > 0 && (
                <>
                  <p className="set-kicker set-cities-title">Ciudades · {cities.length}</p>
                  <ul className="set-cities">
                    {cities.map(city => (
                      <li key={city.id}>
                        <MapPin size={14} aria-hidden="true" />
                        <span>{city.name}</span>
                        {perCity.get(String(city.id)) ? <small title="Complejos">{perCity.get(String(city.id))}</small> : null}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </article>
          </div>

          <footer className="set-about">
            <Server size={14} aria-hidden="true" />
            <span>Versión {__APP_VERSION__}</span>
            <span aria-hidden="true">·</span>
            <span>{config.environmentName}</span>
            <span aria-hidden="true">·</span>
            <span className={`set-status ${services.mode === 'mock' ? 'is-mock' : 'is-live'}`}>{services.mode === 'mock' ? 'Datos simulados' : 'API conectada'}</span>
            {config.supportEmail && <><span aria-hidden="true">·</span><a href={`mailto:${config.supportEmail}`}>Soporte</a></>}
          </footer>
        </>
      ) : (
        <>
          <div className="chips set-areas" role="group" aria-label="Filtrar por módulo">
            {AREAS.map(([key, label, Icon]) => (
              <button key={label} type="button" className="chip" aria-pressed={area === key} onClick={() => setArea(key)}>
                <Icon size={14} aria-hidden="true" />{label}
              </button>
            ))}
          </div>
          {!store.chainAdmin && <p className="notice small set-spaced">Ves los cambios que hizo el personal de tu complejo.</p>}
          <div className="panel panel-pad"><ActivityList limit={100} area={area} /></div>
        </>
      )}

      <ChangePasswordDialog open={changing} onClose={() => setChanging(false)} />
    </section>
  )
}
