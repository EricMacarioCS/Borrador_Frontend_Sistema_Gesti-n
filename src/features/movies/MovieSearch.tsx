/**
 * Buscador del catálogo, con el mismo comportamiento que el de Funciones: mientras se escribe
 * sugiere películas (póster, título resaltado y funciones próximas) y la lista de abajo se filtra.
 * Teclado: flechas para moverse, Enter para abrir la película, Escape para cerrar las sugerencias.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { Clapperboard, Search, X } from 'lucide-react'
import type { Movie } from '@/domain/models'
import { matchReason, searchMovies } from '@/domain/movieSearch'
import { normalizeText } from '@/shared/lib/text'
import PosterImage from './PosterImage'
import './MovieSearch.css'

const MAX = 8

const hours = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`

export default function MovieSearch({ movies, query, onQuery, onPick }: {
  movies: Movie[]
  query: string
  onQuery: (query: string) => void
  /** Se elige una sugerencia: se abre esa película. */
  onPick: (movie: Movie) => void
}) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)

  const q = normalizeText(query)
  const matches = q ? searchMovies(movies, query) : []
  const shown = matches.slice(0, MAX)
  const menuOpen = open && q.length > 0

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  function pick(movie: Movie) {
    setOpen(false)
    onPick(movie)
  }
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!menuOpen) { setOpen(true); setActive(0); return }
      setActive(i => Math.max(0, Math.min(shown.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))))
    } else if (e.key === 'Enter' && menuOpen) {
      e.preventDefault()
      // Sin una sugerencia marcada, Enter solo cierra el menú y deja la lista filtrada.
      const movie = shown[active]
      if (movie) pick(movie)
      else setOpen(false)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      if (menuOpen) setOpen(false)
      else onQuery('')
    }
  }

  /** Resalta lo escrito dentro del título. */
  function highlight(title: string) {
    const at = normalizeText(title).indexOf(q)
    if (!q || at < 0) return title
    return <>{title.slice(0, at)}<mark>{title.slice(at, at + q.length)}</mark>{title.slice(at + q.length)}</>
  }

  return (
    <div ref={root} className="field grow movie-search">
      <label htmlFor={id} className="visually-hidden">Buscar película</label>
      <div className="control">
        <Search size={17} className="icon" aria-hidden="true" />
        <input
          ref={input} id={id} className="input" type="text" autoComplete="off"
          placeholder="Buscar por título, reparto, género o ID de Vista"
          role="combobox" aria-expanded={menuOpen} aria-controls={`${id}-list`} aria-autocomplete="list"
          aria-activedescendant={menuOpen && shown[active] ? `${id}-${shown[active].id}` : undefined}
          value={query}
          onFocus={() => { setOpen(true); setActive(-1) }}
          onChange={e => { onQuery(e.target.value); setOpen(true); setActive(-1) }}
          onKeyDown={onKeyDown}
        />
        {query && (
          <button type="button" className="clear" aria-label="Borrar la búsqueda" onClick={() => { onQuery(''); input.current?.focus() }}><X size={15} /></button>
        )}
        {menuOpen && (
          <div className="menu">
            <ul ref={list} id={`${id}-list`} role="listbox" aria-label="Películas sugeridas" className="list">
              {shown.map((m, i) => {
                const reason = matchReason(m, query)
                return (
                  <li key={m.id} id={`${id}-${m.id}`} data-index={i} role="option" aria-selected={i === active}
                    className={`option${i === active ? ' active' : ''}`}
                    onPointerDown={e => e.preventDefault()} onClick={() => pick(m)} onMouseEnter={() => setActive(i)}>
                    <Thumb url={m.posterUrl} />
                    <span className="text">
                      <strong>{highlight(m.title)}</strong>
                      {reason
                        ? <small className="reason">{reason}</small>
                        : <small><span className="badge">{m.rating}</span>{hours(m.durationMinutes)}</small>}
                    </span>
                    {m.upcomingScreenings > 0 && (
                      <span className="live" title={`${m.upcomingScreenings} funciones próximas`} aria-label={`${m.upcomingScreenings} funciones próximas`}>
                        <span className="dot" aria-hidden="true" />{m.upcomingScreenings}
                      </span>
                    )}
                  </li>
                )
              })}
              {!shown.length && <li className="no-results">No hay películas que coincidan con “{query.trim()}”.</li>}
            </ul>
            {matches.length > 0 && (
              <button type="button" className="more" onPointerDown={e => e.preventDefault()} onClick={() => setOpen(false)}>
                <span>{matches.length > MAX ? `Ver los ${matches.length} resultados` : 'Ver en la lista'}</span>
                <kbd aria-hidden="true">↵</kbd>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** Póster adaptado al recuadro; si no hay o no carga, queda el ícono de abajo. */
function Thumb({ url }: { url: string | null }) {
  if (!url) return <span className="thumb no-poster" aria-hidden="true"><Clapperboard size={18} /></span>
  return (
    <span className="thumb" aria-hidden="true">
      <Clapperboard size={18} className="thumb-icon" />
      <PosterImage url={url} blur={6} />
    </span>
  )
}
