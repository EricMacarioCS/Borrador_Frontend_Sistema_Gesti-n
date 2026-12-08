/** Buscador para copiar un componente o una regla que ya existe en la cadena, en vez de escribirlo a mano. */
import { useId, useState } from 'react'
import { Copy, FilePlus, PackagePlus, Search, X } from 'lucide-react'
import { MODIFIER_LABELS } from '@/domain/labels'
import { plural } from '@/shared/lib/text'
import { optionSummary, searchLibrary, type LibraryItem } from './componentLibrary'

interface Props {
  items: LibraryItem[]
  /** Productos sueltos que se pueden meter al combo (solo al agregar componentes). */
  products?: LibraryItem[]
  noun: 'componente' | 'regla'
  /** En qué se usa: «combo» o «producto». */
  usedIn: 'combo' | 'producto'
  onPick: (item: LibraryItem) => void
  onBlank: () => void
  onCancel: () => void
}

export default function LibraryPicker({ items, products, noun, usedIn, onPick, onBlank, onCancel }: Props) {
  const id = useId()
  const [query, setQuery] = useState('')
  const searching = query.trim().length > 0
  const found = searchLibrary(items, query, products ? 5 : 8)
  // Los productos son cientos: solo aparecen al buscar.
  const foundProducts = products && searching ? searchLibrary(products, query, 5) : []
  const blankLabel = noun === 'componente' ? 'Componente vacío' : 'Regla vacía'

  const copied = (item: LibraryItem) => (
    <li key={item.key}>
      <button type="button" className="library-item" onClick={() => onPick(item)}>
        <span className="library-main">
          <strong>{item.title}</strong>
          {item.rules.map(rule => (
            <small key={rule.id}>
              {noun === 'componente' ? <>{rule.title} ({MODIFIER_LABELS[rule.kind]}): </> : <>{MODIFIER_LABELS[rule.kind]} · elige {rule.min === rule.max ? rule.min : `${rule.min} a ${rule.max}`}: </>}
              {optionSummary(rule)}
            </small>
          ))}
          <small className="library-where">Se usa en {plural(item.uses, usedIn, `${usedIn}s`)}, como {item.examples.join(', ')}{item.uses > item.examples.length ? '…' : ''}</small>
        </span>
        <span className="library-copy"><Copy size={15} aria-hidden="true" /> Copiar</span>
      </button>
    </li>
  )
  const fromProduct = (item: LibraryItem) => {
    const own = item.rules.slice(1)
    return (
      <li key={item.key}>
        <button type="button" className="library-item" onClick={() => onPick(item)}>
          <span className="library-main">
            <strong>{item.title}</strong>
            <small>Producto de la cadena · {item.category}</small>
            {own.length
              ? own.map(rule => <small key={rule.id}>{rule.title} ({MODIFIER_LABELS[rule.kind]}): {optionSummary(rule)}</small>)
              : <small>Sin opciones: entra tal cual al combo.</small>}
          </span>
          <span className="library-copy"><PackagePlus size={15} aria-hidden="true" /> Agregar</span>
        </button>
      </li>
    )
  }

  return (
    <section className="library full" aria-label={`Agregar ${noun}`}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onCancel() } }}>
      <div className="library-head">
        <div className="field grow library-search">
          <label htmlFor={`${id}-q`}>{products ? 'Busca un componente de otro combo o un producto de la cadena' : 'Copiar una regla que ya existe'}</label>
          <Search size={16} aria-hidden="true" />
          <input id={`${id}-q`} value={query} onChange={e => setQuery(e.target.value)} className="input" type="search" autoFocus
            placeholder={products ? 'Ej. refresco, palomitas, salchipapas, Combo Clásico' : 'Ej. hielo, tamaño, sabor'} />
        </div>
        <button type="button" className="btn btn-secondary" onClick={onBlank}><FilePlus size={16} /> {blankLabel}</button>
        <button type="button" className="icon-btn" aria-label="Cancelar" title="Cancelar" onClick={onCancel}><X size={17} /></button>
      </div>
      <p className="field-hint">
        {products
          ? 'Un componente de otro combo se copia con sus reglas, opciones, precios adicionales e IDs de Vista. Un producto entra con su ID de Vista y sus propias opciones. Después puedes ajustarlo.'
          : 'Se copian sus opciones, precios adicionales e IDs de Vista. Después puedes ajustarla.'}
      </p>

      {products && found.length > 0 && <h4 className="library-title">De otros combos</h4>}
      {found.length > 0 && <ul className="library-list" role="list">{found.map(copied)}</ul>}

      {foundProducts.length > 0 && (
        <>
          <h4 className="library-title">Desde un producto de la cadena</h4>
          <ul className="library-list" role="list">{foundProducts.map(fromProduct)}</ul>
        </>
      )}
      {products && !searching && <p className="muted small">Escribe para buscar también entre los productos de la cadena (por ejemplo, uno que todavía no está en ningún combo).</p>}

      {!found.length && !foundProducts.length && (
        <p className="muted small">
          {searching ? `${noun === 'regla' ? 'Ninguna' : 'Nada'} coincide. Usa «${blankLabel}» para escribirlo.` : `Todavía no hay ${noun}s para copiar.`}
        </p>
      )}
    </section>
  )
}
