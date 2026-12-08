import { useId, useState } from 'react'
import { ChevronDown, ChevronUp, MapPin, Maximize2, Minimize2, PackageX, Popcorn } from 'lucide-react'
import StateView from '@/shared/ui/StateView'
import { local } from '@/shared/lib/storage'

export interface SoldOutItem { key: string; name: string; complex: string }

interface Props { items: SoldOutItem[]; loading: boolean }

/** Cuántos agotados se ven antes de «Ver todos». */
export const SOLD_OUT_PREVIEW = 5
const MINIMIZED_KEY = 'cp-dash-agotados-min'

/**
 * Panel «Agotados» del Inicio. Se puede minimizar (solo queda el encabezado con el total)
 * y, abierto, muestra los primeros {@link SOLD_OUT_PREVIEW} con «Ver todos» para el resto.
 * Minimizado se recuerda en este navegador.
 */
export default function SoldOutPanel({ items, loading }: Props) {
  const [minimized, setMinimizedState] = useState(() => local.get<boolean>(MINIMIZED_KEY, false))
  const [showAll, setShowAll] = useState(false)
  const bodyId = useId()

  const setMinimized = (value: boolean) => {
    setMinimizedState(value)
    local.set(MINIMIZED_KEY, value)
  }

  const hidden = Math.max(0, items.length - SOLD_OUT_PREVIEW)
  const visible = showAll ? items : items.slice(0, SOLD_OUT_PREVIEW)
  const total = loading ? null : items.length

  return (
    <article className={`panel dash-soldout${minimized ? ' is-minimized' : ''}${showAll ? ' is-all' : ''}`}>
      <div className="panel-head">
        <h2>
          <PackageX size={18} aria-hidden="true" />Agotados
          {total !== null && total > 0 && <span className="dash-count" aria-label={`${total} productos`}>{total}</span>}
        </h2>
        <button type="button" className="icon-btn" aria-expanded={!minimized} aria-controls={bodyId}
          aria-label={minimized ? 'Maximizar agotados' : 'Minimizar agotados'} title={minimized ? 'Maximizar' : 'Minimizar'}
          onClick={() => setMinimized(!minimized)}>
          {minimized ? <Maximize2 size={17} /> : <Minimize2 size={17} />}
        </button>
      </div>
      <div id={bodyId} hidden={minimized}>
        <StateView loading={loading} empty={!items.length} skeleton="rows" emptyTitle="Todo disponible">
          <ul className="list" role="list">
            {visible.map(item => (
              <li key={item.key}>
                <Popcorn size={18} className="off" aria-hidden="true" />
                <strong>{item.name}</strong>
                <span className="meta"><MapPin size={15} aria-hidden="true" />{item.complex}</span>
              </li>
            ))}
          </ul>
          {hidden > 0 && (
            <button type="button" className="dash-more" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
              {showAll
                ? <><ChevronUp size={16} aria-hidden="true" />Ver menos</>
                : <><ChevronDown size={16} aria-hidden="true" />Ver todos ({items.length})</>}
            </button>
          )}
        </StateView>
      </div>
    </article>
  )
}
