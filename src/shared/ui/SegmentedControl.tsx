/**
 * Selector segmentado: una barra con las opciones y una píldora que se desliza hasta la elegida.
 * Se maneja como un grupo de radios (flechas, Inicio y Fin), así que sirve con teclado y lector de pantalla.
 */
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import './SegmentedControl.css'

export interface SegmentOption<T extends string> {
  value: T
  label: string
  icon?: ReactNode
  /** Punto de aviso (por ejemplo, cambios sin guardar en esa opción). */
  dot?: boolean
}

interface Props<T extends string> {
  label: string
  value: T
  options: SegmentOption<T>[]
  onChange: (value: T) => void
}

export default function SegmentedControl<T extends string>({ label, value, options, onChange }: Props<T>) {
  const track = useRef<HTMLDivElement>(null)
  const pill = useRef<HTMLSpanElement>(null)
  const ready = useRef(false)

  // La píldora se mueve con estilos directos (sin estado) para que el deslizamiento no vuelva a dibujar el grupo.
  useLayoutEffect(() => {
    const el = track.current
    const indicator = pill.current
    if (!el || !indicator) return
    const place = () => {
      const active = el.querySelector<HTMLElement>('[aria-checked="true"]')
      if (!active) { indicator.style.opacity = '0'; return }
      indicator.style.opacity = '1'
      indicator.style.width = `${active.offsetWidth}px`
      indicator.style.height = `${active.offsetHeight}px`
      indicator.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`
      if (!ready.current) requestAnimationFrame(() => { ready.current = true; el.classList.add('is-ready') })
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(el)
    return () => observer.disconnect()
  }, [value, options.length])

  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    const index = options.findIndex(option => option.value === value)
    const next = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: options.length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    const option = options[(next + options.length) % options.length]!
    onChange(option.value)
    track.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(option.value)}"]`)?.focus()
  }

  return (
    <div ref={track} className="segmented" role="radiogroup" aria-label={label} onKeyDown={onKey}>
      <span ref={pill} className="segmented-pill" aria-hidden="true" />
      {options.map(option => {
        const checked = option.value === value
        return (
          <button key={option.value} type="button" role="radio" aria-checked={checked} tabIndex={checked ? 0 : -1} data-value={option.value}
            className="segmented-option" onClick={() => onChange(option.value)}>
            {option.icon}<span>{option.label}</span>
            {option.dot && <span className="segmented-dot" title="Cambios sin guardar" />}
          </button>
        )
      })}
    </div>
  )
}
