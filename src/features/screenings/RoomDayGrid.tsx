/**
 * Cuadrícula de un día: una fila por sala y un bloque por función. La usan el calendario de salas
 * y el asistente de programación (para ver las funciones nuevas sobre lo ya programado).
 */
import { Fragment, type CSSProperties } from 'react'
import { clock, freeGaps, visibleRange, type CalendarBlock } from './dayCalendar'
import type { Room } from '@/domain/models'
import './CalendarView.css'

export interface GridBlock {
  id: string
  roomId: string
  start: number
  end: number
  cleanEnd: number
  title: string
  detail: string
  hue: number
  /** Programada, inactiva, propuesta (aún no se crea) o propuesta que choca. */
  kind: 'existing' | 'inactive' | 'proposed' | 'conflict' | 'cancelled'
  label: string
  onClick?: () => void
  /** En modo de selección: marcada para eliminar. */
  selected?: boolean
  /** Texto del botón para lectores de pantalla; por omisión "Editar …". */
  action?: string
  /** Viene del día anterior (pasa de la medianoche): se recorta al inicio del rango. */
  carried?: boolean
  /** Atenuada porque se resalta otra película. */
  dim?: boolean
}

const duration = (minutes: number) => {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`
}

export default function RoomDayGrid({ rooms, blocks, now = null, busy = false }: {
  rooms: Room[]
  blocks: GridBlock[]
  /** Minuto actual si el día es hoy. */
  now?: number | null
  busy?: boolean
}) {
  const asCalendar = (b: GridBlock) => ({ start: b.start, end: b.end, cleanEnd: b.cleanEnd, carried: b.carried, screening: { active: b.kind !== 'inactive' && b.kind !== 'cancelled' } }) as unknown as CalendarBlock
  const range = visibleRange(blocks.map(asCalendar))
  const span = range.end - range.start
  const at = (minutes: number) => `${((minutes - range.start) / span) * 100}%`
  const width = (from: number, to: number) => `${((to - from) / span) * 100}%`
  const hours = Array.from({ length: span / 60 }, (_, i) => range.start + i * 60)
  const sortedRooms = [...rooms].sort((a, b) => a.number - b.number)
  // Lo que pasa de la medianoche se sombrea: es el día siguiente.
  const midnight = 1440 < range.end ? { left: at(Math.max(1440, range.start)), width: width(Math.max(1440, range.start), range.end) } : null
  const nowVisible = now !== null && now >= range.start && now <= range.end

  return (
    // Envuelto en .calendar-view para usar los mismos estilos en el calendario y en el asistente.
    <div className="calendar-view">
    <div className={`panel board${busy ? ' refreshing' : ''}`}>
      <div className="scroll">
        <div className="grid" style={{ '--hours': hours.length } as CSSProperties}>
          <div className="corner">Salas</div>
          <div className="hours" aria-hidden="true">
            {midnight && <span className="next-day" style={midnight}>Día siguiente</span>}
            {/* La hora en punto que queda debajo de la hora actual se oculta para que no se encimen. */}
            {hours.map((h, i) => <span key={h} className={`hour${i === 0 ? ' first' : ''}`} style={{ left: at(h), visibility: nowVisible && Math.abs(h - now) < 25 ? 'hidden' : undefined }}>{clock(h).replace(' (+1)', '')}</span>)}
            {nowVisible && <span className="now-label" style={{ left: at(now) }}>{clock(now).replace(' (+1)', '')}</span>}
          </div>

          {sortedRooms.map(room => {
            // Lo del día anterior que ya terminó antes del inicio del rango no se dibuja.
            const own = blocks.filter(b => b.roomId === room.id && b.cleanEnd > range.start).sort((a, b) => a.start - b.start)
            const taken = own.filter(b => b.kind !== 'inactive' && b.kind !== 'cancelled')
            const free = freeGaps(own.map(asCalendar), range).reduce((sum, gap) => sum + gap.end - gap.start, 0)
            const proposed = own.filter(b => b.kind === 'proposed').length
            const busyShare = Math.min(1, Math.max(0, (span - free) / span))
            return (
              <div key={room.id} className="row" role="group" aria-label={`Sala ${room.number}: ${taken.length} funciones`}>
                <div className="room-head">
                  <span className="room-num" aria-hidden="true">{room.number}</span>
                  <span className="room-info">
                    <strong>Sala {room.number}</strong>
                    <small>{room.type.name} · {room.projections.map(p => p.name).join(', ')}</small>
                    {room.hasSeatTemplate === false && <small className="no-plan">Sin plano de asientos</small>}
                    <small className="free">{taken.length ? `Libre ${duration(free)}` : 'Libre todo el día'}</small>
                    {proposed > 0 && <small className="new-count">+{proposed} {proposed === 1 ? 'nueva' : 'nuevas'}</small>}
                    <span className="occupancy" title={`Ocupada ${Math.round(busyShare * 100)} % del horario`} aria-hidden="true"><i style={{ width: `${busyShare * 100}%` }} /></span>
                  </span>
                </div>
                <div className="track">
                  {midnight && <span className="next-day" style={midnight} aria-hidden="true" />}
                  {hours.map(h => <Fragment key={h}>
                    <span className="tick" style={{ left: at(h) }} aria-hidden="true" />
                    <span className="tick half" style={{ left: at(h + 30) }} aria-hidden="true" />
                  </Fragment>)}
                  {own.map(b => {
                    const from = Math.max(b.start, range.start)
                    const style = { left: at(from), width: width(from, Math.max(from, b.end)), '--hue': b.hue } as CSSProperties
                    const className = `block${b.kind === 'existing' ? '' : ` ${b.kind}`}${b.selected ? ' selected' : ''}${b.dim ? ' dim' : ''}`
                    const body = <><strong>{b.title}</strong><small>{b.detail}</small></>
                    return (
                      <Fragment key={b.id}>
                        {b.onClick
                          ? <button type="button" className={className} style={style} title={b.label} aria-label={`${b.action ?? 'Editar'} ${b.label}`}
                              aria-pressed={b.selected === undefined ? undefined : b.selected} onClick={b.onClick}>{body}</button>
                          : <span className={className} style={style} title={b.label} role="img" aria-label={b.label}>{body}</span>}
                        {b.kind !== 'inactive' && b.kind !== 'cancelled' && <span className="cleaning" style={{ left: at(Math.max(b.end, range.start)), width: width(Math.max(b.end, range.start), b.cleanEnd) }} title={`Limpieza hasta ${clock(Math.max(0, b.cleanEnd))}`} aria-hidden="true" />}
                      </Fragment>
                    )
                  })}
                  {nowVisible && <span className="now" style={{ left: at(now) }} aria-hidden="true" />}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
    </div>
  )
}
