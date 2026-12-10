/**
 * Tarjetas de dulcería con el mismo estilo que la dulcería del sitio web:
 * imagen (o tarjeta de color con la inicial), nombre, descripción y precio.
 * Aquí, en vez de «Agregar», cada tarjeta trae lo que el personal necesita: disponibilidad, precio y opciones.
 * «Quitar del menú» está dentro de «Editar», para no tenerlo a un clic por accidente.
 */
import { useState, type CSSProperties } from 'react'
import { Pencil, Store } from 'lucide-react'
import { STRUCTURE_LABELS } from '@/domain/labels'
import type { CatalogEntry, Product } from '@/domain/models'
import { formatMoney } from '@/shared/lib/money'
import { hashHue, plural } from '@/shared/lib/text'
import { ruleTags } from './ruleGroups'
import { ownRules, webDuplicates } from './webMenu'

/** Imagen del producto (`producto_dulceria.imagen_url`); si no hay o no carga, la tarjeta de color con la inicial. */
export function ProductArt({ product, className = '' }: { product: Product; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  const src = product.imageUrl && product.imageUrl !== failed ? product.imageUrl : null
  if (src) {
    return (
      <div className={`dul-art photo ${className}`} aria-hidden="true">
        <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(src)} />
      </div>
    )
  }
  return (
    <div className={`dul-art ${className}`} style={{ '--hue': hashHue(product.category.id) } as CSSProperties} aria-hidden="true">
      {product.name.slice(0, 1)}
    </div>
  )
}

/** Opciones que se venden en el complejo, de las que tiene el producto. */
export function activeOptions(entry: CatalogEntry): { active: number; total: number } {
  // Sin los componentes repetidos del scraping, que el sitio no muestra.
  const active = new Set(entry.optionSettings.filter(s => s.active).map(s => s.optionId))
  const duplicates = webDuplicates(entry.product, id => active.has(id))
  const ids = new Set(ownRules(entry.product, duplicates).flatMap(rule => rule.options.map(option => option.id))
    .filter(id => !duplicates.options.has(id)))
  return { active: entry.optionSettings.filter(s => s.active && ids.has(s.optionId)).length, total: ids.size }
}

interface AvailabilitySwitchProps { entry: CatalogEntry; complexName: string; busy: boolean; onToggle: () => void }

export function AvailabilitySwitch({ entry, complexName, busy, onToggle }: AvailabilitySwitchProps) {
  return (
    <button type="button" role="switch" className="switch" aria-checked={entry.available} disabled={busy}
      aria-label={`${entry.product.name} disponible en ${complexName}`} onClick={onToggle}>
      <span className="track" aria-hidden="true"><span className="thumb" /></span>
      <span className="switch-label">{entry.available ? 'Disponible' : 'No disponible'}</span>
    </button>
  )
}

interface CatalogCardsProps {
  entries: CatalogEntry[]
  complexName: string
  toggling: string | null
  onToggle: (entry: CatalogEntry) => void
  onEdit: (entry: CatalogEntry) => void
}

/** Catálogo de un complejo: precio aquí, opciones activas y el interruptor de disponible. */
export function CatalogCards({ entries, complexName, toggling, onToggle, onEdit }: CatalogCardsProps) {
  return (
    <ul className="dul-grid" role="list">
      {entries.map(entry => {
        const options = activeOptions(entry)
        return (
          <li key={entry.product.id} className={`dul-card${entry.available ? '' : ' off'}`}>
            <div className="dul-art-wrap">
              <ProductArt product={entry.product} />
              {!entry.available && <span className="dul-badge">No disponible</span>}
            </div>
            <div className="dul-copy">
              <span className="dul-kicker">{entry.product.category.name} · {STRUCTURE_LABELS[entry.product.structure]}</span>
              <h3>{entry.product.name}</h3>
              {entry.product.description && <p>{entry.product.description}</p>}
            </div>
            <div className="dul-price">
              <strong>{entry.product.rules.length ? 'Desde ' : ''}{formatMoney(entry.priceCents)}</strong>
              {options.total > 0 && <small>{options.active} de {options.total} opciones a la venta</small>}
            </div>
            <div className="dul-foot">
              <AvailabilitySwitch entry={entry} complexName={complexName} busy={toggling === entry.product.id} onToggle={() => onToggle(entry)} />
              <button type="button" className="btn btn-secondary btn-small" aria-label={`Editar precio y opciones de ${entry.product.name}`} onClick={() => onEdit(entry)}>
                <Pencil size={14} /> Editar
              </button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

interface ChainCardsProps { products: Product[]; canEdit: boolean; onEdit: (product: Product) => void }

/** Productos de la cadena: nombre, opciones y reglas iguales en todos los complejos. */
export function ChainCards({ products, canEdit, onEdit }: ChainCardsProps) {
  return (
    <ul className="dul-grid" role="list">
      {products.map(product => (
        <li key={product.id} className="dul-card">
          <ProductArt product={product} />
          <div className="dul-copy">
            <span className="dul-kicker">{product.category.name} · {STRUCTURE_LABELS[product.structure]}</span>
            <h3>{product.name}</h3>
            <p>{product.description || 'Sin descripción'}</p>
          </div>
          <div className="tags">
            {ruleTags(product).map(tag => <span key={tag.key} className="tag">{tag.label}</span>)}
            {!product.rules.length && <span className="muted small">Sin opciones</span>}
          </div>
          <div className="dul-foot">
            <span className="dul-where"><Store size={15} aria-hidden="true" /> {product.complexCount ? `En ${plural(product.complexCount, 'complejo', 'complejos')}` : 'En ningún complejo'}</span>
            {canEdit && (
              <button type="button" className="btn btn-secondary btn-small" aria-label={`Editar ${product.name}`} onClick={() => onEdit(product)}>
                <Pencil size={14} /> Editar
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}
