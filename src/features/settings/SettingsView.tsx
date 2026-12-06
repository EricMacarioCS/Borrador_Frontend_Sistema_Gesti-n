/**
 * Configuración: la cuenta propia (con cambiar contraseña a un clic), el ambiente, la organización y la bitácora
 * de cambios filtrable por módulo. Todo es de consulta: aquí no hay nada que se pueda romper.
 */
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { Building2, Check, KeyRound, Server, ShieldCheck } from 'lucide-react'
import ActivityList from './ActivityList'
import { NAV_ITEMS } from '@/app/navigation'
import { useConfig, useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import ChangePasswordDialog from '@/features/auth/ChangePasswordDialog'
import './SettingsView.css'

/** Áreas de la bitácora (`datos_nuevos.area`) y cómo se llaman en el menú. */
const AREAS: [string, string][] = [
  ['', 'Todo'], ['Acceso', 'Acceso'], ['Empleados', 'Empleados'], ['Tarifas', 'Tarifas'], ['Promociones', 'Promociones'], ['Club', 'Club'],
  ['Dulcería', 'Dulcería'], ['Funciones', 'Funciones'], ['Películas', 'Películas'], ['Contenido', 'Banners'], ['Complejos', 'Complejos']
]

export default function SettingsView() {
  const store = useSession()
  const config = useConfig()
  const services = useServices()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'bitacora' ? 'activity' : 'general'
  const [area, setArea] = useState('')
  const [changing, setChanging] = useState(false)
  const user = store.session.user
  const modules = NAV_ITEMS.filter(item => store.can(item.permission)).map(item => item.label)
  const showTab = (next: 'general' | 'activity') => setParams(next === 'activity' ? { tab: 'bitacora' } : {}, { replace: true })

  return (
    <section className="settings-view">
      <div className="page-head">
        <div>
          <p className="eyebrow set-eyebrow">Sistema</p>
          <h1 className="set-title">{tab === 'general' ? 'Configuración' : 'Bitácora'}</h1>
        </div>
      </div>

      <div className="tabs" role="tablist" aria-label="Secciones">
        <button type="button" role="tab" aria-selected={tab === 'general'} onClick={() => showTab('general')}>General</button>
        <button type="button" role="tab" aria-selected={tab === 'activity'} onClick={() => showTab('activity')}>Bitácora</button>
      </div>

      {tab === 'general' ? (
        <div className="grid">
          <article className="panel panel-pad card">
            <span className="metric-icon"><ShieldCheck size={18} /></span>
            <h2>Tu cuenta</h2>
            <dl>
              <div><dt>Nombre</dt><dd>{user?.name}</dd></div>
              <div><dt>Usuario</dt><dd>{user?.username}</dd></div>
              <div><dt>Correo</dt><dd>{user?.email}</dd></div>
              <div><dt>Puesto</dt><dd>{user?.roleName}</dd></div>
              <div><dt>Alcance</dt><dd>{store.chainAdmin ? 'Administrador: toda la cadena' : `Solo ${store.complexes[0]?.name ?? 'su complejo'}`}</dd></div>
              <div><dt>Puede</dt><dd>{modules.join(', ')}</dd></div>
              <div><dt>Cierre por inactividad</dt><dd>{config.idleMinutes ? `${config.idleMinutes} minutos` : 'Desactivado'}</dd></div>
            </dl>
            <button type="button" className="btn btn-secondary" onClick={() => setChanging(true)}><KeyRound size={16} /> Cambiar contraseña</button>
          </article>

          <article className="panel panel-pad card">
            <span className="metric-icon"><Server size={18} /></span>
            <h2>Ambiente</h2>
            <dl>
              <div><dt>Nombre</dt><dd>{config.environmentName}</dd></div>
              <div><dt>Datos</dt><dd><span className={`pill ${services.mode === 'mock' ? 'warning' : 'success'}`}>{services.mode === 'mock' ? 'Simulados en el navegador' : 'API conectada'}</span></dd></div>
              <div><dt>API</dt><dd><code>{config.apiBaseUrl}</code></dd></div>
              <div><dt>Versión</dt><dd>{__APP_VERSION__}</dd></div>
              {config.supportEmail && <div><dt>Soporte</dt><dd><a href={`mailto:${config.supportEmail}`}>{config.supportEmail}</a></dd></div>}
            </dl>
          </article>

          <article className="panel panel-pad card">
            <span className="metric-icon"><Building2 size={18} /></span>
            <h2>Organización</h2>
            <dl>
              <div><dt>Administración</dt><dd>Centralizada por cadena, con gerentes por complejo</dd></div>
              <div><dt>Complejos visibles</dt><dd>{store.complexes.length}</dd></div>
              <div><dt>Ciudades</dt><dd>{store.reference?.cities.map(city => city.name).join(', ')}</dd></div>
              <div><dt>Moneda</dt><dd>Peso mexicano (MXN)</dd></div>
              <div><dt>Zona horaria</dt><dd>Centro de México (America/Mexico_City)</dd></div>
            </dl>
          </article>
        </div>
      ) : (
        <>
          <div className="set-chips" role="group" aria-label="Filtrar por módulo">
            {AREAS.map(([key, label]) => (
              <button key={label} type="button" className="set-chip" aria-pressed={area === key} onClick={() => setArea(key)}>
                {area === key && <Check size={14} aria-hidden="true" />}{label}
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
