/** Piezas comunes de las estadísticas: tarjetas, cifras y listas con barra. Las usan Estadísticas y el Club. */
import type { ReactNode } from 'react'
import { ArrowDownRight, ArrowUpRight, type LucideIcon } from 'lucide-react'
import { Meter } from './StatsCharts'
import { change, formatPercent } from './statsMath'

export function Panel({ Icon, title, note, actions, className, children }: {
  Icon: LucideIcon; title: string; note?: string; actions?: ReactNode; className?: string; children: ReactNode
}) {
  return (
    <article className={`panel st-panel${className ? ` ${className}` : ''}`}>
      <div className="panel-head">
        <div className="st-panel-title">
          <h3><Icon size={18} aria-hidden="true" />{title}</h3>
          {note && <p>{note}</p>}
        </div>
        {actions}
      </div>
      {children}
    </article>
  )
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="st-empty">{children}</p>

export type Tone = 'blue' | 'peach' | 'lilac' | 'mint' | 'butter'

/** Cifra en tarjeta pastel, como las del Inicio. Con `now` y `before`, dice cuánto cambió contra el periodo anterior. */
export function Kpi({ tone, Icon, label, value, now, before, comparing, hint }: {
  tone: Tone; Icon: LucideIcon; label: string; value: string; now?: number; before?: number; comparing?: string; hint?: string
}) {
  const delta = now === undefined || before === undefined ? undefined : change(now, before)
  return (
    <article className={`st-kpi st-tone-${tone}`}>
      <span className="st-kpi-icon"><Icon size={22} strokeWidth={1.9} aria-hidden="true" /></span>
      <span className="st-kpi-label">{label}</span>
      <strong>{value}</strong>
      <span className="st-kpi-foot">
        {delta === null && <span className="st-delta flat">Sin ventas el periodo anterior</span>}
        {delta !== null && delta !== undefined && (
          <span className={`st-delta ${delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'}`} title={`Contra ${comparing}`}>
            {delta > 0 ? <ArrowUpRight size={14} aria-hidden="true" /> : delta < 0 ? <ArrowDownRight size={14} aria-hidden="true" /> : null}
            <span className="st-delta-num">{delta > 0 ? '+' : ''}{formatPercent(delta)}</span> <span className="st-soft">vs. {comparing}</span>
          </span>
        )}
        {hint && <span className="st-soft">{hint}</span>}
      </span>
    </article>
  )
}

/** Fila de cifras secundarias, separadas por líneas: se leen de un vistazo sin competir con las tarjetas. */
export function Metrics({ items }: { items: { label: string; value: string; hint?: string }[] }) {
  return (
    <dl className="panel st-metrics">
      {items.map(item => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
          {item.hint && <dd className="st-metric-hint">{item.hint}</dd>}
        </div>
      ))}
    </dl>
  )
}

/** Nombre y cifra arriba, barra debajo: se lee bien aun en columnas angostas. */
export function BarRow({ name, detail, value, max, figure, share, label }: {
  name: string; detail?: string; value: number; max: number; figure: string; share?: string; label: string
}) {
  return (
    <li className="st-bar">
      <div className="st-bar-top">
        <span className="st-bar-name">{name}{detail && <small>{detail}</small>}</span>
        <span className="st-bar-figure"><span className="num">{figure}</span>{share && <span className="num muted">{share}</span>}</span>
      </div>
      <Meter value={value} max={max} label={label} />
    </li>
  )
}
