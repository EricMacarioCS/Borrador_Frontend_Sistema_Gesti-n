/** Bitácora: quién cambió qué y cuándo. Se usa completa en Configuración y en corto en el Inicio. */
import { Link } from 'react-router'
import { useActivity } from '@/app/queries'
import { serverNow } from '@/shared/lib/clock'
import { formatDateTime, timeAgo } from '@/shared/lib/datetime'
import StateView from '@/shared/ui/StateView'
import './ActivityList.css'

export default function ActivityList({ limit, area = '', compact = false }: { limit: number; area?: string; compact?: boolean }) {
  const activity = useActivity(limit, area)
  const now = new Date(serverNow())
  return (
    <StateView loading={activity.isPending} error={activity.error} empty={!activity.data?.length} skeleton="rows" onRetry={() => void activity.refetch()}
      emptyTitle={area ? `Sin cambios en ${area}` : 'Sin cambios todavía'} emptyText={compact ? undefined : 'Aquí aparece cada cambio con quién lo hizo y cuándo.'}>
      <ol className={`act-list${compact ? ' act-compact' : ''}`}>
        {activity.data?.map(a => (
          <li key={a.id}>
            <span className="act-dot" aria-hidden="true" />
            <div>
              <p className="act-summary">{a.summary}</p>
              <p className="act-meta">
                <strong>{a.actor}</strong> · <span className="act-area">{a.area}</span> · <time dateTime={a.at.toISOString()} title={formatDateTime(a.at)}>{timeAgo(a.at, now)}</time>
              </p>
            </div>
          </li>
        ))}
      </ol>
      {compact && <Link to="/configuracion?tab=bitacora" className="act-more">Ver toda la bitácora</Link>}
    </StateView>
  )
}
