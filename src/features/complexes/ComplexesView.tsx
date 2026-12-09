import { useState } from 'react'
import { Armchair, Building2, CalendarDays, Crown, MapPin, Pencil, Projector } from 'lucide-react'
import ComplexDialog from './ComplexDialog'
import RoomsDialog from './RoomsDialog'
import CardCarousel from '@/shared/ui/CardCarousel'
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

  const complexCard = (complex: Complex) => (
    <article key={complex.id} className={`panel card ${complex.kind === 'vip' ? 'is-vip' : 'is-traditional'}`}>
      <div className="card-band" aria-hidden="true" />
      <div className="top">
        <span className="card-icon" aria-hidden="true">{complex.kind === 'vip' ? <Crown size={22} /> : <Building2 size={22} />}</span>
        <div className="card-title">
          <h3>{complex.name}</h3>
          <p className="card-address" title={`${complex.address}, C.P. ${complex.postalCode}`}><MapPin size={13} aria-hidden="true" />{complex.address} · C.P. {complex.postalCode}</p>
        </div>
        <span className="kind">{complex.kind === 'vip' ? 'VIP' : 'Tradicional'}</span>
      </div>
      <dl className="stats">
        <div className="stat"><dt><Projector size={15} aria-hidden="true" />Salas</dt><dd>{complex.roomCount}</dd></div>
        <div className="stat"><dt><Armchair size={15} aria-hidden="true" />Asientos</dt><dd>{complex.seatCount.toLocaleString('es-MX')}</dd></div>
        <div className="stat"><dt><CalendarDays size={15} aria-hidden="true" />Apertura</dt><dd>{formatDate(complex.openedOn, 'short')}</dd></div>
      </dl>
      <div className="card-foot">
        <span className="card-meta">
          <span className="meta-chip">Vista {complex.vistaId ?? 'sin asignar'}</span>
          <span className="meta-chip meta-slug" title={`/${complex.slug}`}>/{complex.slug}</span>
        </span>
        <div className="actions">
          <button type="button" className="action" aria-label={`Editar datos de ${complex.name}`} onClick={() => setEditing(complex)}><Pencil size={15} /> Datos</button>
          <button type="button" className="btn btn-primary btn-small" onClick={() => setRoomsOf(complex)}><Armchair size={15} /> Salas y asientos</button>
        </div>
      </div>
    </article>
  )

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

      <div className="cities">
      {cities.map(([city, list]) => (
        <section key={city} className={list.length > 1 ? 'city is-group' : 'city'} aria-labelledby={`ciudad-${city}`}>
          <h2 id={`ciudad-${city}`}>
            <span className="city-pin"><MapPin size={15} aria-hidden="true" /></span>{city}
            <span className="city-count">{list.length} {list.length === 1 ? 'complejo' : 'complejos'}</span>
          </h2>
          {list.length > 1
            ? <CardCarousel label={`Complejos de ${city}`} itemWidth={460}>{list.map(complexCard)}</CardCarousel>
            : <div className="grid">{list.map(complexCard)}</div>}
        </section>
      ))}
      </div>

      <ComplexDialog complex={editing} onClose={() => setEditing(null)} />
      <RoomsDialog complex={roomsOf} onClose={() => setRoomsOf(null)} />
    </section>
  )
}
