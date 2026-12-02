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
  kind: 'existing' | 'inactive' | 'proposed' | 'conflict'
  label: string
  onClick?: () => void
  /** En modo de selección: marcada para eliminar. */
  selected?: boolean
  /** Texto del botón para lectores de pantalla; por omisión "Editar …". */
  action?: string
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
  const asCalendar = (b: GridBlock) => ({ start: b.start, end: b.end, cleanEnd: b.cleanEnd, screening: { active: b.kind !== 'inactive' } }) as unknown as CalendarBlock
  const range = visibleRange(blocks.map(asCalendar))
  const span = range.end - range.start
  const at = (minutes: number) => `${((minutes - range.start) / span) * 100}%`
  const width = (from: number, to: number) => `${((to - from) / span) * 100}%`
  const hours = Array.from({ length: span / 60 }, (_, i) => range.start + i * 60)
  const sortedRooms = [...rooms].sort((a, b) => a.number - b.number)

  return (
    // Envuelto en .calendar-view para usar los mismos estilos en el calendario y en el asistente.
    <div className="calendar-view">
    <div className={`panel board${busy ? ' refreshing' : ''}`}>
      <div className="scroll">
        <div className="grid" style={{ '--hours': hours.length } as CSSProperties}>
          <div className="corner">Sala</div>
          <div className="hours" aria-hidden="true">
            {hours.map(h => <span key={h} style={{ left: at(h) }}>{clock(h).replace(' (+1)', '')}</span>)}
          </div>

          {sortedRooms.map(room => {
            const own = blocks.filter(b => b.roomId === room.id).sort((a, b) => a.start - b.start)
            const taken = own.filter(b => b.kind !== 'inactive')
            const free = freeGaps(own.map(asCalendar), range).reduce((sum, gap) => sum + gap.end - gap.start, 0)
            const proposed = own.filter(b => b.kind === 'proposed').length
            return (
              <div key={room.id} className="row" role="group" aria-label={`Sala ${room.number}: ${taken.length} funciones`}>
                <div className="room-head">
                  <strong>Sala {room.number}</strong>
                  <small>{room.type.name} · {room.projections.map(p => p.name).join(', ')}</small>
                  {room.hasSeatTemplate === false && <small className="no-plan">Sin plano de asientos</small>}
                  <small className="free">{taken.length ? `Libre ${duration(free)}` : 'Libre todo el día'}</small>
                  {proposed > 0 && <small className="new-count">+{proposed} {proposed === 1 ? 'nueva' : 'nuevas'}</small>}
                </div>
                <div className="track">
                  {hours.map(h => <span key={h} className="tick" style={{ left: at(h) }} aria-hidden="true" />)}
                  {own.map(b => {
                    const style = { left: at(b.start), width: width(b.start, b.end), '--hue': b.hue } as CSSProperties
                    const className = `block${b.kind === 'existing' ? '' : ` ${b.kind}`}${b.selected ? ' selected' : ''}`
                    const body = <><strong>{b.title}</strong><small>{b.detail}</small></>
                    return (
                      <Fragment key={b.id}>
                        {b.onClick
                          ? <button type="button" className={className} style={style} title={b.label} aria-label={`${b.action ?? 'Editar'} ${b.label}`}
                              aria-pressed={b.selected === undefined ? undefined : b.selected} onClick={b.onClick}>{body}</button>
                          : <span className={className} style={style} title={b.label} role="img" aria-label={b.label}>{body}</span>}
                        {b.kind !== 'inactive' && <span className="cleaning" style={{ left: at(b.end), width: width(b.end, b.cleanEnd) }} title={`Limpieza hasta ${clock(b.cleanEnd)}`} aria-hidden="true" />}
                      </Fragment>
                    )
                  })}
                  {now !== null && now >= range.start && now <= range.end && <span className="now" style={{ left: at(now) }} aria-hidden="true" />}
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
