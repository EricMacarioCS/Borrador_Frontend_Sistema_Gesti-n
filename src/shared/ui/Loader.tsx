/**
 * Animaciones de carga de la marca (de las referencias que eligió el equipo):
 * - `arrow`: flecha circular que gira; la cola se deshace en guiones y puntos.
 * - `orbs`: cuatro círculos que se juntan en uno, se abren girando y vuelven a juntarse.
 * El texto queda para lectores de pantalla y, si se pide, visible debajo.
 */
import './Loader.css'

interface Props {
  label?: string
  showLabel?: boolean
  variant?: 'arrow' | 'orbs'
  size?: number
}

export default function Loader({ label = 'Cargando…', showLabel = false, variant = 'arrow', size = 44 }: Props) {
  return (
    <span className="loader" role="status" style={{ ['--loader-size' as string]: `${size}px` }}>
      {variant === 'arrow' ? (
        <svg className="loader-arrow" viewBox="0 0 50 50" aria-hidden="true">
          <path className="loader-dots-tail" d="M25 7A18 18 0 0 1 41.91 18.84" />
          <path className="loader-dash" d="M42.73 21.87A18 18 0 0 1 29.66 42.39" />
          <path className="loader-solid" d="M26.57 42.93A18 18 0 0 1 7.18 27.51" />
          <path className="loader-head" d="M7 17.5L1.8 27.2H12.2Z" />
        </svg>
      ) : (
        <span className="loader-orbs" aria-hidden="true">
          <i className="orb-a" /><i className="orb-b" /><i className="orb-c" /><i className="orb-d" />
        </span>
      )}
      <span className={showLabel ? 'loader-label' : 'visually-hidden'}>{label}</span>
    </span>
  )
}
