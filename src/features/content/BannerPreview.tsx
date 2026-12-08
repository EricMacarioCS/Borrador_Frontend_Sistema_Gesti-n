import { useState } from 'react'
import { ImageOff } from 'lucide-react'
import { isSafeLink } from '@/domain/rules'

/**
 * Vista del banner con la proporción del carrusel del sitio (12:5). Si la imagen no carga
 * se muestra un degradado con el título, para que la tarjeta nunca quede vacía.
 */
export default function BannerPreview({ title, imageUrl, large = false, onLoadChange }: {
  title: string; imageUrl: string; large?: boolean
  /** Avisa si la imagen cargó (`true`) o falló (`false`), con la dirección probada. */
  onLoadChange?: (src: string, loaded: boolean) => void
}) {
  const src = imageUrl.trim()
  // Se guarda la dirección que falló: si el usuario escribe otra, se vuelve a intentar sola.
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const showImage = failedSrc !== src && isSafeLink(src)

  return (
    <div className={`ban-preview${large ? ' ban-preview-large' : ''}`}>
      {showImage && <img src={src} alt="" loading="lazy" onLoad={() => onLoadChange?.(src, true)}
        onError={() => { setFailedSrc(src); onLoadChange?.(src, false) }} />}
      {!showImage && (
        <div className="ban-fallback">
          {large && <strong>{title.trim() || 'Título del banner'}</strong>}
          <small><ImageOff size={13} aria-hidden="true" /> {src ? 'La imagen no se pudo cargar' : 'Sin imagen todavía'}</small>
        </div>
      )}
    </div>
  )
}
