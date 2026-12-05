/**
 * Buscador de películas: se escribe parte del título y se elige de una lista con el estilo del panel.
 * Teclado: flechas para moverse, Enter para elegir, Escape para cerrar.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { Clapperboard, Search, X } from 'lucide-react'
import type { Movie } from '@/domain/models'
import { searchMovies } from '@/domain/movieSearch'
import { normalizeText } from '@/shared/lib/text'
import './MoviePicker.css'

const MAX = 60

export default function MoviePicker({ movies, value, onChange, categoryName, label = 'Película *' }: {
  movies: Movie[]
  value: string
  onChange: (movieId: string) => void
  categoryName: (code: string) => string
  label?: string
}) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const selected = movies.find(m => m.id === value)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)

  // Mientras no se escribe, el campo muestra la película elegida.
  const text = open ? query : selected?.title ?? ''
  const q = normalizeText(query.trim())
  // Mismo orden que el catálogo de Películas: lo que empieza con lo escrito, luego por palabra,
  // luego las que tienen funciones próximas. Aquí solo se busca en el título.
  const matches = searchMovies(movies, query, 'relevance', false)
  const shown = matches.slice(0, MAX)

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  function choose(movie: Movie) {
    onChange(movie.id)
    setOpen(false)
    setQuery('')
  }
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) { setOpen(true); setQuery(''); setActive(0); return }
      setActive(i => Math.max(0, Math.min(shown.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))))
    } else if (e.key === 'Enter' && open) {
      e.preventDefault()
      const movie = shown[active]
      if (movie) choose(movie)
    } else if (e.key === 'Escape' && open) {
      e.preventDefault()
      setOpen(false)
      setQuery('')
    }
  }

  /** Resalta lo escrito dentro del título. */
  function highlight(title: string) {
    if (!q) return title
    const at = normalizeText(title).indexOf(q)
    if (at < 0) return title
    return <>{title.slice(0, at)}<mark>{title.slice(at, at + q.length)}</mark>{title.slice(at + q.length)}</>
  }

  return (
    <div ref={root} className="field movie-picker">
      <label htmlFor={id} className="field-label">{label}</label>
      <div className="control">
        <Search size={16} className="icon" aria-hidden="true" />
        <input
          ref={input} id={id} className="input" type="text" autoComplete="off" placeholder="Escribe el título de la película"
          role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list"
          aria-activedescendant={open && shown[active] ? `${id}-${shown[active].id}` : undefined}
          value={text}
          onFocus={() => { setOpen(true); setQuery(''); setActive(0) }}
          onChange={e => { setQuery(e.target.value); setOpen(true); setActive(0) }}
          onKeyDown={onKeyDown}
        />
        {selected && !open && (
          <button type="button" className="clear" aria-label="Quitar la película" onClick={() => { onChange(''); input.current?.focus() }}><X size={15} /></button>
        )}
        {open && (
          <div className="menu">
            <ul ref={list} id={`${id}-list`} role="listbox" aria-label="Películas" className="list">
              {shown.map((m, i) => (
                <li key={m.id} id={`${id}-${m.id}`} data-index={i} role="option" aria-selected={m.id === value}
                  className={`option${i === active ? ' active' : ''}${m.id === value ? ' chosen' : ''}`}
                  onPointerDown={e => e.preventDefault()} onClick={() => choose(m)} onMouseEnter={() => setActive(i)}>
                  {m.posterUrl
                    ? <img src={m.posterUrl} alt="" className="poster" loading="lazy" />
                    : <span className="poster empty" aria-hidden="true"><Clapperboard size={16} /></span>}
                  <span className="text">
                    <strong>{highlight(m.title)}</strong>
                    <small>{m.durationMinutes} min · {m.rating} · {categoryName(m.category)}</small>
                  </span>
                  {m.upcomingScreenings > 0 && <span className="pill success">{m.upcomingScreenings} próximas</span>}
                </li>
              ))}
              {!shown.length && <li className="empty">No hay películas que coincidan con “{query.trim()}”.</li>}
            </ul>
            {matches.length > MAX && <p className="more">Hay {matches.length - MAX} más: sigue escribiendo para encontrarla.</p>}
          </div>
        )}
      </div>
    </div>
  )
}
