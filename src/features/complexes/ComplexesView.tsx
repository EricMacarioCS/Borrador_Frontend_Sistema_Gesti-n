import { useState } from 'react'
import { Armchair, Building2, CalendarDays, Crown, MapPin, Pencil, Projector } from 'lucide-react'
import ComplexDialog from './ComplexDialog'
import RoomsDialog from './RoomsDialog'
import { useSession } from '@/app/stores/session'
import type { Complex } from '@/domain/models'
import { formatDate } from '@/shared/lib/datetime'
import './ComplexesView.css'

export default function ComplexesView() {
  const store = useSession()
  const [editing, setEditing] = useState<Complex | null>(null)
  const [roomsOf, setRoomsOf] = useState<Complex | null>(null)

  const groups = new Map<string, Complex[]>()
  for (const complex of store.complexes) groups.set(complex.cityName, [...(groups.get(complex.cityName) ?? []), complex])
  const cities = [...groups]
  const rooms = store.complexes.reduce((sum, c) => sum + c.roomCount, 0)
  const seats = store.complexes.reduce((sum, c) => sum + c.seatCount, 0)
  const metrics = [
    { label: 'Complejos', value: store.complexes.length, Icon: Building2, tone: 'blue' },
    { label: 'Ciudades', value: cities.length, Icon: MapPin, tone: 'peach' },
    { label: 'Salas', value: rooms, Icon: Projector, tone: 'lilac' },
    { label: 'Asientos', value: seats.toLocaleString('es-MX'), Icon: Armchair, tone: 'mint' }
  ] as const

  return (
    <section className="complexes-view">
      <div className="page-head">
        <div>
          <p className="eyebrow">Red de cines</p>
          <h1>Complejos y salas</h1>
        </div>
      </div>

      <div className="cx-metrics">
        {metrics.map(({ label, value, Icon, tone }) => (
          <article key={label} className={`cx-metric pastel-${tone}`}>
            <span className="cx-metric-icon"><Icon size={20} aria-hidden="true" /></span>
            <strong>{value}</strong>
            <span>{label}</span>
          </article>
        ))}
      </div>

      {cities.map(([city, list]) => (
        <section key={city} className="city" aria-labelledby={`ciudad-${city}`}>
          <h2 id={`ciudad-${city}`}>
            <span className="city-pin"><MapPin size={15} aria-hidden="true" /></span>{city}
            <span className="city-count">{list.length} {list.length === 1 ? 'complejo' : 'complejos'}</span>
          </h2>
          <div className="grid">
            {list.map(complex => (
              <article key={complex.id} className={`panel card ${complex.kind === 'vip' ? 'is-vip' : 'is-traditional'}`}>
                <div className="card-band" aria-hidden="true" />
                <div className="top">
                  <span className="card-icon" aria-hidden="true">{complex.kind === 'vip' ? <Crown size={20} /> : <Building2 size={20} />}</span>
                  <div className="card-title">
                    <h3>{complex.name}</h3>
                    <p className="muted small">{complex.address}, C.P. {complex.postalCode}</p>
                  </div>
                  <span className="kind">{complex.kind === 'vip' ? 'VIP' : 'Tradicional'}</span>
                </div>
                <dl className="stats">
                  <div className="stat stat-rooms"><dt><Projector size={14} aria-hidden="true" />Salas</dt><dd>{complex.roomCount}</dd></div>
                  <div className="stat stat-seats"><dt><Armchair size={14} aria-hidden="true" />Asientos</dt><dd>{complex.seatCount.toLocaleString('es-MX')}</dd></div>
                  <div className="stat stat-date"><dt><CalendarDays size={14} aria-hidden="true" />Apertura</dt><dd>{formatDate(complex.openedOn, 'short')}</dd></div>
                </dl>
                <p className="muted small">ID en Vista: {complex.vistaId ?? 'sin asignar'} · /{complex.slug}</p>
                <div className="actions">
                  <button type="button" className="btn btn-primary btn-small" onClick={() => setRoomsOf(complex)}><Armchair size={15} /> Salas y asientos</button>
                  <button type="button" className="action" aria-label={`Editar datos de ${complex.name}`} onClick={() => setEditing(complex)}><Pencil size={15} /> Datos</button>
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}

      <ComplexDialog complex={editing} onClose={() => setEditing(null)} />
      <RoomsDialog complex={roomsOf} onClose={() => setRoomsOf(null)} />
    </section>
  )
}
