/** Interruptor de día y noche: cielo con nubes y sol, o noche con estrellas y luna. */
import { setTheme, useTheme } from './theme'
import './ThemeToggle.css'

export default function ThemeToggle() {
  const dark = useTheme() === 'dark'
  return (
    <button type="button" role="switch" aria-checked={dark} aria-label="Modo noche" title={dark ? 'Cambiar a modo día' : 'Cambiar a modo noche'}
      className={`theme-toggle${dark ? ' night' : ''}`} onClick={() => setTheme(dark ? 'light' : 'dark')}>
      <span className="tt-sky" aria-hidden="true">
        <span className="tt-cloud c1" /><span className="tt-cloud c2" /><span className="tt-cloud c3" />
        <span className="tt-star s1" /><span className="tt-star s2" /><span className="tt-star s3" /><span className="tt-star s4" />
      </span>
      <span className="tt-knob" aria-hidden="true">
        <span className="tt-crater k1" /><span className="tt-crater k2" /><span className="tt-crater k3" />
      </span>
    </button>
  )
}
