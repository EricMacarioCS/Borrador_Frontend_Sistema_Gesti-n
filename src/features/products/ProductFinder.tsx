/** Elegir qué producto de la cadena se agrega al menú de un complejo: búsqueda, categorías y tarjetas, no una lista de cientos. */
import { useId, useState } from 'react'
import { Search } from 'lucide-react'
import type { Product } from '@/domain/models'
import { STRUCTURE_LABELS } from '@/domain/labels'
import { normalizeText, plural } from '@/shared/lib/text'
import { ProductArt } from './ProductCards'
import { optionSummary } from './componentLibrary'

/** Más que esto no ayuda a elegir: se pide afinar la búsqueda. */
const SHOWN = 60

export function findProducts(products: Product[], query: string, category: string | null): Product[] {
  const words = normalizeText(query).split(/\s+/).filter(Boolean)
  return products
    .filter(p => !category || p.category.id === category)
    .filter(p => {
      const text = normalizeText(`${p.name} ${p.category.name} ${p.apiId ?? ''}`)
      return words.every(word => text.includes(word))
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
}

interface Props { products: Product[]; onPick: (product: Product) => void }

export default function ProductFinder({ products, onPick }: Props) {
  const id = useId()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const categories = [...new Map(products.map(p => [p.category.id, p.category])).values()].sort((a, b) => a.name.localeCompare(b.name, 'es'))
  const countIn = (categoryId: string) => products.filter(p => p.category.id === categoryId).length
  const found = findProducts(products, query, category)

  if (!products.length) return <p className="notice full">Todos los productos de la cadena ya están en este menú.</p>

  return (
    <div className="finder full">
      <div className="field finder-search">
        <label htmlFor={`${id}-q`}>¿Qué producto quieres vender aquí?</label>
        <Search size={17} aria-hidden="true" />
        <input id={`${id}-q`} value={query} onChange={e => setQuery(e.target.value)} className="input" type="search" autoFocus placeholder="Busca por nombre, por ejemplo «salchipapas» o «combo»" />
      </div>
      <div className="finder-cats" role="group" aria-label="Categoría">
        <button type="button" className="chip-toggle" aria-pressed={!category} onClick={() => setCategory(null)}>Todas <span>{products.length}</span></button>
        {categories.map(c => (
          <button key={c.id} type="button" className="chip-toggle" aria-pressed={category === c.id} onClick={() => setCategory(category === c.id ? null : c.id)}>
            {c.name} <span>{countIn(c.id)}</span>
          </button>
        ))}
      </div>
      <p className="field-hint" aria-live="polite">
        {found.length
          ? `${plural(found.length, 'producto que aún no está', 'productos que aún no están')} en este menú${found.length > SHOWN ? `; se muestran ${SHOWN}, escribe para afinar` : ''}.`
          : 'Ninguno coincide. Si es nuevo, primero créalo en «Productos de la cadena».'}
      </p>
      <ul className="finder-list" role="list">
        {found.slice(0, SHOWN).map(product => (
          <li key={product.id}>
            <button type="button" className="finder-item" onClick={() => onPick(product)}>
              <ProductArt product={product} className="tiny" />
              <span className="finder-main">
                <strong>{product.name}</strong>
                <small>{product.category.name} · {STRUCTURE_LABELS[product.structure]}</small>
                {product.rules[0] && <small className="finder-rules">{product.rules[0].group ?? product.rules[0].title}: {optionSummary(product.rules[0], 2)}{product.rules.length > 1 ? ` · ${plural(product.rules.length - 1, 'regla más', 'reglas más')}` : ''}</small>}
              </span>
              <span className="finder-where">{product.complexCount ? `En ${plural(product.complexCount, 'complejo', 'complejos')}` : 'En ningún complejo'}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
