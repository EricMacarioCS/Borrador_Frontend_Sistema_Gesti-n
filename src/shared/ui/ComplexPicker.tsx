/**
 * Selector de complejo: botón con el complejo elegido y una ventana con buscador y la lista agrupada por ciudad.
 * Sustituye al <select> nativo, que con 20+ complejos era una lista larga y sin orden.
 * Teclado: flechas para moverse, Enter para elegir y Escape para cerrar.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Building2, Check, ChevronDown, Crown, MapPin, Network, Search, X } from 'lucide-react'
import { useSession } from '@/app/stores/session'
import { normalizeText } from '@/shared/lib/text'
import './ComplexPicker.css'

interface Props {
  value: string
  onChange: (complexId: string) => void
  /** Texto de la opción «todos» (valor ''). Sin él, no se ofrece. */
  allLabel?: string
  /** Nombre accesible del botón. */
  label?: string
  id?: string
  className?: string
  /** Solo estos complejos (por ejemplo, los elegidos en un formulario). Sin él, todos los de la cuenta. */
  ids?: string[]
  /** A todo lo ancho de su campo, para formularios. */
  block?: boolean
}

export default function ComplexPicker({ value, onChange, allLabel, label = 'Complejo', id, className, ids, block }: Props) {
  const store = useSession()
  const autoId = useId()
  const listId = `${id ?? autoId}-lista`
  const [open, setOpen] = useState(false)
  /** Dónde va la lista: dentro de una ventana modal (<dialog>) va en la ventana; en <body> quedaría detrás de ella. */
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  // La ventana va en <body> con posición fija: así no la recorta una tarjeta con overflow oculto.
  const [place, setPlace] = useState<CSSProperties>({})
  useLayoutEffect(() => {
    if (!open) return
    const update = () => {
      const rect = trigger.current?.getBoundingClientRect()
      if (!rect) return
      const width = Math.min(380, window.innerWidth - 24)
      const below = window.innerHeight - rect.bottom > 360 || rect.top < 360
      setPlace({
        width, left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
        ...(below ? { top: rect.bottom + 8, maxHeight: window.innerHeight - rect.bottom - 20 } : { bottom: window.innerHeight - rect.top + 8, maxHeight: rect.top - 20 })
      })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => { window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true) }
  }, [open])

  const complexes = ids ? store.complexes.filter(complex => ids.includes(complex.id)) : store.complexes
  const selected = complexes.find(complex => complex.id === value)
  const term = normalizeText(query.trim())
  const matches = complexes.filter(complex => !term || normalizeText(`${complex.name} ${complex.cityName}`).includes(term))
  const groups = useMemo(() => {
    const byCity = new Map<string, typeof matches>()
    for (const complex of matches) byCity.set(complex.cityName, [...(byCity.get(complex.cityName) ?? []), complex])
    return [...byCity].sort(([a], [b]) => a.localeCompare(b, 'es'))
  }, [matches])
  /** Opciones en el orden en que se ven, para moverse con las flechas. */
  const options = [...(allLabel && !term ? [''] : []), ...groups.flatMap(([, list]) => list.map(complex => complex.id))]

  useEffect(() => {
    if (!open) return
    search.current?.focus({ preventScroll: true })
    const close = (event: MouseEvent) => {
      const target = event.target as Node
      if (!root.current?.contains(target) && !pop.current?.contains(target)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  useEffect(() => {
    pop.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  function choose(next: string) {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
    setQuery('')
    if (next !== value) onChange(next)
  }

  function onKey(event: KeyboardEvent) {
    if (event.key === 'Escape') { event.preventDefault(); setOpen(false); trigger.current?.focus({ preventScroll: true }) }
    else if (event.key === 'ArrowDown') { event.preventDefault(); setActive(i => Math.min(options.length - 1, i + 1)) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(i => Math.max(0, i - 1)) }
    else if (event.key === 'Enter' && options[active] !== undefined) { event.preventDefault(); choose(options[active]) }
  }

  const title = selected?.name ?? allLabel ?? 'Elige un complejo'
  const hint = selected ? selected.cityName : allLabel ? `${complexes.length} complejos` : ''
  let index = 0

  return (
    <div ref={root} className={`cpick${block ? ' cpick-block' : ''}${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`} onKeyDown={event => { if (event.key === 'Escape') setOpen(false) }}>
      <button ref={trigger} id={id} type="button" className="cpick-trigger" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId} aria-label={`${label}: ${title}`}
        onClick={event => {
          if (!open) { setActive(Math.max(0, options.indexOf(value))); setHost(event.currentTarget.closest('dialog') ?? document.body) }
          setOpen(!open)
        }}>
        <span className="cpick-pin" aria-hidden="true">{selected ? (selected.kind === 'vip' ? <Crown size={16} /> : <MapPin size={16} />) : <Network size={16} />}</span>
        <span className="cpick-text">
          <strong>{title}</strong>
          {hint && <small>{hint}</small>}
        </span>
        <ChevronDown size={18} className="cpick-chevron" aria-hidden="true" />
      </button>

      {open && host && createPortal(
        <div ref={pop} className="cpick-pop" style={place} role="dialog" aria-label={`Elegir ${label.toLowerCase()}`} onKeyDown={onKey}>
          <div className="cpick-head">
            <span>Elige un complejo</span>
            <button type="button" className="cpick-close" aria-label="Cerrar" onClick={() => setOpen(false)}><X size={18} /></button>
          </div>
          <div className="cpick-search">
            <input ref={search} value={query} onChange={event => { setQuery(event.target.value); setActive(0) }} placeholder="Busca por complejo o ciudad"
              aria-label="Buscar complejo" aria-controls={listId} aria-activedescendant={`${listId}-${active}`} />
            <Search size={18} aria-hidden="true" />
          </div>
          <div id={listId} className="cpick-list" role="listbox" aria-label={label}>
            {allLabel && !term && (
              <button type="button" role="option" id={`${listId}-${index}`} data-index={index++} aria-selected={value === ''}
                className={`cpick-option${active === 0 ? ' is-active' : ''}`} onMouseEnter={() => setActive(0)} onClick={() => choose('')}>
                <Network size={18} aria-hidden="true" /><span>{allLabel}</span>{value === '' && <Check size={16} className="cpick-check" aria-hidden="true" />}
              </button>
            )}
            {groups.map(([city, list]) => (
              <div key={city} className="cpick-group" role="group" aria-label={city}>
                <p className="cpick-city">{city}<span>{list.length}</span></p>
                {list.map(complex => {
                  const position = index++
                  return (
                    <button key={complex.id} type="button" role="option" id={`${listId}-${position}`} data-index={position} aria-selected={complex.id === value}
                      className={`cpick-option${active === position ? ' is-active' : ''}`} onMouseEnter={() => setActive(position)} onClick={() => choose(complex.id)}>
                      {complex.kind === 'vip' ? <Crown size={18} className="cpick-vip" aria-hidden="true" /> : <Building2 size={18} aria-hidden="true" />}
                      <span>{complex.name}</span>
                      {complex.id === value && <Check size={16} className="cpick-check" aria-hidden="true" />}
                    </button>
                  )
                })}
              </div>
            ))}
            {!options.length && <p className="cpick-empty">Ningún complejo coincide con «{query}».</p>}
          </div>
        </div>,
        host
      )}
    </div>
  )
}
