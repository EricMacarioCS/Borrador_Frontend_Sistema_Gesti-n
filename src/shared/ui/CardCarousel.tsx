/**
 * Tarjetas agrupadas en un carrusel: una fila que se desliza, con flechas y la tarjeta de enfrente resaltada.
 * Si todas caben, se ven quietas y sin flechas; con una sola tarjeta no hay carrusel. Se usa para varias cosas de la misma categoría
 * (complejos de una ciudad, promociones de un tipo, banners de un complejo).
 */
import { Children, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import './CardCarousel.css'

interface Props {
  /** Nombre del grupo para lectores de pantalla («Complejos de Xalapa»). */
  label: string
  /** Ancho de cada tarjeta, en píxeles. */
  itemWidth?: number
  children: ReactNode
}

export default function CardCarousel({ label, itemWidth = 340, children }: Props) {
  const items = Children.toArray(children)
  const track = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(0)
  const [overflow, setOverflow] = useState(false)
  const [edges, setEdges] = useState({ start: true, end: false })

  const measure = useCallback(() => {
    const el = track.current
    if (!el) return
    const step = (el.firstElementChild as HTMLElement | null)?.offsetWidth ?? itemWidth
    const gap = parseFloat(getComputedStyle(el).columnGap) || 0
    setOverflow(el.scrollWidth > el.clientWidth + 2)
    setActive(Math.min(items.length - 1, Math.round(el.scrollLeft / (step + gap))))
    setEdges({ start: el.scrollLeft <= 2, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 })
  }, [itemWidth, items.length])

  useEffect(() => {
    measure()
    const el = track.current
    if (!el) return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [measure])

  function go(direction: 1 | -1) {
    const el = track.current
    if (!el) return
    const step = (el.firstElementChild as HTMLElement | null)?.offsetWidth ?? itemWidth
    const gap = parseFloat(getComputedStyle(el).columnGap) || 0
    el.scrollBy({ left: direction * (step + gap), behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }

  // Con una sola tarjeta no hay nada que deslizar: se muestra tal cual, a lo ancho de su columna.
  if (items.length < 2) return <div className="carousel-single">{items}</div>

  return (
    <div className={`carousel${overflow ? ' is-sliding' : ''}`} role="region" aria-roledescription="carrusel" aria-label={label}
      style={{ ['--carousel-item' as string]: `${itemWidth}px` }}>
      <div ref={track} className="carousel-track" onScroll={measure}>
        {items.map((item, index) => (
          <div key={index} className={`carousel-item${overflow && index === active ? ' is-active' : ''}`} role="group" aria-roledescription="tarjeta"
            aria-label={`${index + 1} de ${items.length}`}>
            {item}
          </div>
        ))}
      </div>
      {overflow && (
        <div className="carousel-nav">
          <button type="button" className="carousel-btn" aria-label="Anterior" disabled={edges.start} onClick={() => go(-1)}><ChevronLeft size={20} /></button>
          <span className="carousel-count" aria-live="polite">{active + 1} de {items.length}</span>
          <button type="button" className="carousel-btn" aria-label="Siguiente" disabled={edges.end} onClick={() => go(1)}><ChevronRight size={20} /></button>
        </div>
      )}
    </div>
  )
}
