/**
 * Imagen de póster que se adapta a su recuadro sin franjas ni recortes feos:
 * - Si su proporción es casi la del recuadro (2:3 por omisión), se escala un poco para llenarlo
 *   (se pierde muy poco borde y no quedan líneas arriba o abajo).
 * - Si es muy distinta (p. ej. una imagen horizontal), se muestra completa y el espacio sobrante
 *   se llena con la misma imagen desenfocada.
 * Si no carga, no se dibuja nada y queda lo que haya debajo (iniciales o ícono).
 * El contenedor debe tener `position: relative` y `overflow: hidden`.
 */
import { useState, type CSSProperties } from 'react'

/** Diferencia de proporción que todavía se corrige escalando (0.12 = 12 %). */
const TOLERANCE = 0.12

export function fitFor(width: number, height: number, ratio: number, tolerance = TOLERANCE): 'cover' | 'contain' {
  if (!width || !height) return 'cover'
  return Math.abs(width / height / ratio - 1) <= tolerance ? 'cover' : 'contain'
}

const layer: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' }

export default function PosterImage({ url, ratio = 2 / 3, className, blur = 14, lazy = true }: {
  url: string
  /** Ancho entre alto del recuadro. */
  ratio?: number
  className?: string
  /** Desenfoque del fondo, en píxeles, cuando la imagen no llena el recuadro. */
  blur?: number
  lazy?: boolean
}) {
  const [state, setState] = useState<{ url: string; fit: 'cover' | 'contain'; failed: boolean }>({ url, fit: 'cover', failed: false })
  // Si cambia la dirección, se vuelve a medir.
  const current = state.url === url ? state : { url, fit: 'cover' as const, failed: false }
  if (current.failed) return null
  const loading = lazy ? 'lazy' : undefined
  return (
    <>
      {current.fit === 'contain' && (
        <img src={url} alt="" aria-hidden="true" loading={loading} decoding="async"
          style={{ ...layer, objectFit: 'cover', filter: `blur(${blur}px) brightness(.72)`, transform: 'scale(1.15)' }} />
      )}
      <img src={url} alt="" loading={loading} decoding="async" className={className}
        style={{ ...layer, objectFit: current.fit }}
        onLoad={e => setState({ url, fit: fitFor(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight, ratio), failed: false })}
        onError={() => setState({ url, fit: 'cover', failed: true })} />
    </>
  )
}
