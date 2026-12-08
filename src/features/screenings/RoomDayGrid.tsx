/**
 * Cuadrícula de un día: una fila por sala y un bloque por función. La usan el calendario de salas
 * y el asistente de programación (para ver las funciones nuevas sobre lo ya programado).
 * Con `drag`, las funciones marcadas como `movable` se arrastran con el mouse (o el dedo) a otra hora o sala.
 */
import { Fragment, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { GripVertical, Lock } from 'lucide-react'
import { clock, freeGaps, snap, visibleRange, type CalendarBlock } from './dayCalendar'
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
  /** `draft`: en el borrador, todavía no existe pero ya aparta su sala. */
  kind: 'existing' | 'inactive' | 'proposed' | 'conflict' | 'cancelled' | 'draft'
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
  /** Se puede arrastrar a otra hora o sala. */
  movable?: boolean
  /** Por qué no se puede mover (se muestra un candado). */
  locked?: string
}

/** Arrastrar funciones. `problem` es `null` si la función cabe donde se soltó. */
export interface GridDrag {
  /** La sala puede proyectar esa función (formato). Las que no, se apagan mientras se arrastra. */
  canHost: (blockId: string, roomId: string) => boolean
  check: (blockId: string, roomId: string, start: number) => string | null
  onDrop: (blockId: string, roomId: string, start: number, problem: string | null) => void
}

interface DragView { id: string; roomId: string; start: number; problem: string | null }

/** Distancia mínima antes de empezar a arrastrar: un clic con pulso tembloroso sigue siendo un clic. */
const DRAG_THRESHOLD = 6

const duration = (minutes: number) => {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`
}

export default function RoomDayGrid({ rooms, blocks, now = null, busy = false, drag }: {
  rooms: Room[]
  blocks: GridBlock[]
  /** Minuto actual si el día es hoy. */
  now?: number | null
  busy?: boolean
  drag?: GridDrag
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const tracks = useRef(new Map<string, HTMLDivElement>())
  const pointer = useRef<{ id: string; roomId: string; start: number; grabPx: number; x0: number; y0: number; moved: boolean } | null>(null)
  const latest = useRef<DragView | null>(null)
  const suppressClick = useRef(false)
  const [dragging, setDragging] = useState<DragView | null>(null)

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

  const show = (view: DragView | null) => { latest.current = view; setDragging(view) }
  const cancelDrag = () => { pointer.current = null; show(null) }

  // Escape suelta la función donde estaba.
  const isDragging = dragging !== null
  useEffect(() => {
    if (!isDragging) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      pointer.current = null
      latest.current = null
      setDragging(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isDragging])

  function onPointerDown(event: ReactPointerEvent<HTMLElement>, block: GridBlock) {
    if (!drag || !block.movable || event.button !== 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    pointer.current = { id: block.id, roomId: block.roomId, start: block.start, grabPx: event.clientX - rect.left, x0: event.clientX, y0: event.clientY, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function onPointerMove(event: ReactPointerEvent<HTMLElement>) {
    const p = pointer.current
    if (!drag || !p) return
    if (!p.moved && Math.hypot(event.clientX - p.x0, event.clientY - p.y0) < DRAG_THRESHOLD) return
    p.moved = true
    // Sala: la fila que está bajo el puntero; fuera de todas, la última elegida.
    let roomId = latest.current?.roomId ?? p.roomId
    for (const [id, track] of tracks.current) {
      const r = track.getBoundingClientRect()
      if (event.clientY >= r.top && event.clientY < r.bottom) { roomId = id; break }
    }
    const track = tracks.current.get(roomId)
    if (!track) return
    const r = track.getBoundingClientRect()
    const start = snap(range.start + ((event.clientX - p.grabPx - r.left) / r.width) * span)
    show({ id: p.id, roomId, start, problem: drag.check(p.id, roomId, start) })
    // Cerca de los bordes, el tablero se desplaza solo.
    const scroller = scrollRef.current
    if (scroller) {
      const box = scroller.getBoundingClientRect()
      const left = box.left + (window.innerWidth <= 720 ? 140 : 200)
      if (event.clientX > box.right - 48) scroller.scrollLeft += 18
      else if (event.clientX < left + 48) scroller.scrollLeft -= 18
      if (event.clientY > box.bottom - 32) scroller.scrollTop += 12
      else if (event.clientY < box.top + 74) scroller.scrollTop -= 12
    }
  }

  function onPointerUp() {
    const p = pointer.current
    const view = latest.current
    pointer.current = null
    show(null)
    if (!drag || !p?.moved) return
    // El clic que sigue a soltar no debe abrir el diálogo de edición.
    suppressClick.current = true
    setTimeout(() => { suppressClick.current = false }, 0)
    if (view && (view.roomId !== p.roomId || view.start !== p.start)) drag.onDrop(view.id, view.roomId, view.start, view.problem)
  }

  const draggedBlock = dragging ? blocks.find(b => b.id === dragging.id) : undefined

  return (
    // Envuelto en .calendar-view para usar los mismos estilos en el calendario y en el asistente.
    <div className="calendar-view">
    <div className={`panel board${busy ? ' refreshing' : ''}${dragging ? ' is-dragging' : ''}`}>
      <div className="scroll" ref={scrollRef}>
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
            const proposed = own.filter(b => b.kind === 'proposed' || b.kind === 'draft').length
            const busyShare = Math.min(1, Math.max(0, (span - free) / span))
            const isTarget = dragging?.roomId === room.id
            const cannotHost = !!dragging && !!drag && !drag.canHost(dragging.id, room.id)
            return (
              <div key={room.id} className={`row${isTarget ? ' drop-target' : ''}${cannotHost ? ' cannot-host' : ''}`} role="group" aria-label={`Sala ${room.number}: ${taken.length} funciones`}>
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
                <div className="track" ref={node => { if (node) tracks.current.set(room.id, node); else tracks.current.delete(room.id) }}>
                  {midnight && <span className="next-day" style={midnight} aria-hidden="true" />}
                  {hours.map(h => <Fragment key={h}>
                    <span className="tick" style={{ left: at(h) }} aria-hidden="true" />
                    <span className="tick half" style={{ left: at(h + 30) }} aria-hidden="true" />
                  </Fragment>)}
                  {own.map(b => {
                    const from = Math.max(b.start, range.start)
                    const style = { left: at(from), width: width(from, Math.max(from, b.end)), '--hue': b.hue } as CSSProperties
                    const movable = !!drag && !!b.movable
                    const className = `block${b.kind === 'existing' ? '' : ` ${b.kind}`}${b.selected ? ' selected' : ''}${b.dim ? ' dim' : ''}` +
                      `${movable ? ' movable' : ''}${dragging?.id === b.id ? ' dragging' : ''}`
                    const body = <>
                      <strong>{b.locked && <Lock size={11} aria-hidden="true" className="block-lock" />}{b.title}</strong>
                      <small>{b.detail}</small>
                      {movable && <GripVertical size={14} aria-hidden="true" className="block-grip" />}
                    </>
                    const title = `${b.label}${b.locked ? `. ${b.locked}` : movable ? '. Arrástrala para cambiar la hora o la sala.' : ''}`
                    return (
                      <Fragment key={b.id}>
                        {b.onClick || movable
                          ? <button type="button" className={className} style={style} title={title} aria-label={`${b.onClick ? b.action ?? 'Editar' : 'Mover'} ${b.label}`}
                              aria-pressed={b.selected === undefined ? undefined : b.selected}
                              onClick={() => { if (!suppressClick.current) b.onClick?.() }}
                              onPointerDown={event => onPointerDown(event, b)} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={cancelDrag}>{body}</button>
                          : <span className={className} style={style} title={title} role="img" aria-label={b.label}>{body}</span>}
                        {b.kind !== 'inactive' && b.kind !== 'cancelled' && <span className="cleaning" style={{ left: at(Math.max(b.end, range.start)), width: width(Math.max(b.end, range.start), b.cleanEnd) }} title={`Limpieza hasta ${clock(Math.max(0, b.cleanEnd))}`} aria-hidden="true" />}
                      </Fragment>
                    )
                  })}
                  {nowVisible && <span className="now" style={{ left: at(now) }} aria-hidden="true" />}
                  {isTarget && draggedBlock && dragging && (
                    <>
                      <span className={`block ghost${dragging.problem ? ' bad' : ' ok'}`} aria-hidden="true"
                        style={{ left: at(dragging.start), width: width(dragging.start, dragging.start + draggedBlock.end - draggedBlock.start), '--hue': draggedBlock.hue } as CSSProperties}>
                        <strong>{draggedBlock.title}</strong>
                        <small>{clock(dragging.start)}–{clock(dragging.start + draggedBlock.end - draggedBlock.start)}</small>
                      </span>
                      <span className="cleaning ghost-cleaning" aria-hidden="true"
                        style={{ left: at(dragging.start + draggedBlock.end - draggedBlock.start), width: width(draggedBlock.end, draggedBlock.cleanEnd) }} />
                      <span className={`drag-tip${dragging.problem ? ' bad' : ''}`} role="status" style={{ left: at(dragging.start) }}>
                        {dragging.problem ?? `${clock(dragging.start)} · Sala ${room.number}`}
                      </span>
                    </>
                  )}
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
