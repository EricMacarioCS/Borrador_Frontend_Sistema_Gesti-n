/** Pantalla mientras arranca el sistema (configuración, sesión y catálogos): la animación de carga de la marca. */
import Loader from '@/shared/ui/Loader'

export default function BootLoading() {
  return (
    <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', background: 'var(--page-gradient, var(--background))' }}>
      <Loader showLabel label="Cargando el sistema…" size={56} />
    </div>
  )
}
