/** Gráficas de Estadísticas, dibujadas a mano en SVG/HTML: no hace falta una librería para tres formas. */
import { useEffect, useRef, useState } from 'react'
import type { Occupancy, Stats } from '@/domain/models'
import { formatMoney } from '@/shared/lib/money'
import { type DayBucket, WEEKDAYS, formatCount, formatPercent, grossCents, heatStep, heatmap, occupancy, revenueParts } from './statsMath'

const dayLabel = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' })
export const shortDate = (iso: string) => dayLabel.format(new Date(`${iso}T12:00:00Z`)).replace('.', '')
export const bucketLabel = (b: DayBucket, unit: 'day' | 'week') =>
  unit === 'day' || b.from === b.to ? shortDate(b.from) : `${shortDate(b.from)} – ${shortDate(b.to)}`

/** Ancho real del contenedor, para dibujar a escala 1:1 (texto nítido, sin estirar). */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const observer = new ResizeObserver(entries => setWidth(Math.floor(entries[0]!.contentRect.width)))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

/** Tope del eje: 1, 2, 2.5 o 5 por una potencia de 10, para que las marcas sean redondas. */
function niceMax(value: number) {
  if (value <= 0) return 100
  const power = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 2.5, 5, 10].find(s => s * power >= value)!
  return step * power
}

const compactMoney = (cents: number) => {
  const pesos = cents / 100
  if (pesos >= 1_000_000) return `$${(pesos / 1_000_000).toLocaleString('es-MX', { maximumFractionDigits: 1 })} M`
  if (pesos >= 1_000) return `$${(pesos / 1_000).toLocaleString('es-MX', { maximumFractionDigits: 1 })} mil`
  return `$${pesos.toLocaleString('es-MX', { maximumFractionDigits: 0 })}`
}

/** Rectángulo con solo las esquinas de arriba redondeadas (el extremo de la barra; la base queda recta). */
function topRounded(x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h)
  return `M${x},${y + h}V${y + radius}Q${x},${y} ${x + radius},${y}H${x + w - radius}Q${x + w},${y} ${x + w},${y + radius}V${y + h}Z`
}

const SERIES = ['tickets', 'concessions', 'fees'] as const

/** Ingresos por día (o por semana) en barras apiladas: boletos, dulcería y cargos. */
export function DailyRevenueChart({ buckets, unit }: { buckets: DayBucket[]; unit: 'day' | 'week' }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const height = 240
  const margin = { top: 12, right: 8, bottom: 28, left: 64 }
  const plotW = Math.max(0, width - margin.left - margin.right)
  const plotH = height - margin.top - margin.bottom
  // Las barras van a precio de lista: con promociones miden ingreso + descuento.
  const max = niceMax(Math.max(...buckets.map(b => grossCents(b.figures)), 0))
  const y = (cents: number) => (cents / max) * plotH
  const band = buckets.length ? plotW / buckets.length : 0
  const barW = Math.max(2, Math.min(36, band * 0.72))
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(t => t * max)
  const labelEvery = Math.max(1, Math.ceil(buckets.length / Math.max(1, Math.floor(plotW / 70))))
  const active = hover === null ? null : buckets[hover]

  return (
    <div className="st-chart" ref={ref}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Ingresos por periodo, en barras apiladas de boletos, dulcería y cargos"
          onMouseLeave={() => setHover(null)}>
          <g transform={`translate(${margin.left},${margin.top})`}>
            {ticks.map(t => (
              <g key={t} transform={`translate(0,${plotH - y(t)})`}>
                <line x1={0} x2={plotW} className={t === 0 ? 'st-axis' : 'st-gridline'} />
                <text x={-8} dy="0.32em" textAnchor="end" className="st-tick">{compactMoney(t)}</text>
              </g>
            ))}
            {buckets.map((b, i) => {
              const x = i * band + (band - barW) / 2
              const parts = revenueParts(b.figures)
              let base = plotH
              const visible = parts.filter(p => p.cents > 0)
              return (
                <g key={b.key} className={hover !== null && hover !== i ? 'st-dim' : undefined}>
                  {parts.map(part => {
                    if (part.cents <= 0) return null
                    const h = y(part.cents)
                    // 2 px de separación entre segmentos, del color de la superficie.
                    const gap = part === visible.at(-1) ? 0 : Math.min(2, h / 2)
                    base -= h
                    const top = base
                    const isTop = part === visible.at(-1)
                    return isTop
                      ? <path key={part.key} d={topRounded(x, top, barW, h, 4)} className={`st-fill-${part.key}`} />
                      : <rect key={part.key} x={x} y={top + gap} width={barW} height={Math.max(0, h - gap)} className={`st-fill-${part.key}`} />
                  })}
                  {i % labelEvery === 0 && (
                    <text x={x + barW / 2} y={plotH + 18} textAnchor="middle" className="st-tick">{shortDate(b.from)}</text>
                  )}
                  {/* Zona de cursor del alto completo: más grande que la barra. */}
                  <rect x={i * band} y={0} width={band} height={plotH} fill="transparent" onMouseEnter={() => setHover(i)} />
                </g>
              )
            })}
          </g>
        </svg>
      )}
      {active && hover !== null && (
        <div className="st-tooltip" role="status" style={{ left: Math.min(Math.max(margin.left + hover * band + band / 2, 110), width - 110) }}>
          <strong>{bucketLabel(active, unit)}</strong>
          <span className="st-tip-total">{formatMoney(active.figures.revenueCents)}</span>
          {revenueParts(active.figures).map(part => (
            <span key={part.key} className="st-tip-row"><i className={`st-swatch st-fill-${part.key}`} />{part.label}<b>{formatMoney(part.cents)}</b></span>
          ))}
          {active.figures.discountCents > 0 && (
            <span className="st-tip-row"><i className="st-swatch st-discount-swatch" />Descuentos<b>−{formatMoney(active.figures.discountCents)}</b></span>
          )}
          {active.figures.refundsCents > 0 && (
            <span className="st-tip-row"><i className="st-swatch st-discount-swatch" />Reembolsos<b>−{formatMoney(active.figures.refundsCents)}</b></span>
          )}
          <span className="st-tip-row muted">{formatCount(active.figures.tickets)} boletos · {formatCount(active.figures.sales)} ventas</span>
        </div>
      )}
    </div>
  )
}

/**
 * Columnas de una sola medida (ventas por hora del día). Un solo color: la altura es lo que se lee. Al pasar el cursor
 * se ve la cifra exacta; `tick` decide qué columnas llevan etiqueta abajo.
 */
export function CountColumns({ values, label, tick, unit, ariaLabel }: {
  values: number[]; label: (i: number) => string; tick: (i: number) => boolean; unit: [string, string]; ariaLabel: string
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const height = 240
  const margin = { top: 10, right: 8, bottom: 26, left: 44 }
  const plotW = Math.max(0, width - margin.left - margin.right)
  const plotH = height - margin.top - margin.bottom
  const max = niceMax(Math.max(...values, 0))
  const y = (n: number) => (n / max) * plotH
  const band = values.length ? plotW / values.length : 0
  const barW = Math.max(2, Math.min(28, band - 2))
  const ticks = [0, 0.5, 1].map(t => t * max)
  const total = values.reduce((sum, n) => sum + n, 0)
  const active = hover === null ? null : values[hover]!

  return (
    <div className="st-chart st-chart-short" ref={ref}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel} onMouseLeave={() => setHover(null)}>
          <g transform={`translate(${margin.left},${margin.top})`}>
            {ticks.map(t => (
              <g key={t} transform={`translate(0,${plotH - y(t)})`}>
                <line x1={0} x2={plotW} className={t === 0 ? 'st-axis' : 'st-gridline'} />
                <text x={-8} dy="0.32em" textAnchor="end" className="st-tick">{formatCount(Math.round(t))}</text>
              </g>
            ))}
            {values.map((n, i) => {
              const x = i * band + (band - barW) / 2
              const h = y(n)
              return (
                <g key={i} className={hover !== null && hover !== i ? 'st-dim' : undefined}>
                  {n > 0 && <path d={topRounded(x, plotH - h, barW, h, Math.min(4, barW / 2))} className="st-fill-tickets" />}
                  {tick(i) && <text x={x + barW / 2} y={plotH + 18} textAnchor="middle" className="st-tick">{label(i)}</text>}
                  <rect x={i * band} y={0} width={band} height={plotH} fill="transparent" onMouseEnter={() => setHover(i)} />
                </g>
              )
            })}
          </g>
        </svg>
      )}
      {active !== null && hover !== null && (
        <div className="st-tooltip st-tooltip-small" role="status" style={{ left: Math.min(Math.max(margin.left + hover * band + band / 2, 80), width - 80) }}>
          <strong>{label(hover)}</strong>
          <span className="st-tip-total">{formatCount(active)} {active === 1 ? unit[0] : unit[1]}</span>
          <span className="st-tip-row muted">{formatPercent(total ? active / total : null)} del total</span>
        </div>
      )}
    </div>
  )
}

export function SeriesLegend() {
  const labels = revenueParts({ sales: 0, tickets: 0, concessionUnits: 0, revenueCents: 0, ticketRevenueCents: 0, concessionsCents: 0, serviceFeesCents: 0, otherCents: 0, discountCents: 0, extraChargesCents: 0, refundsCents: 0 })
  return (
    <ul className="st-legend" aria-label="Series">
      {labels.map((part, i) => <li key={part.key}><i className={`st-swatch st-fill-${SERIES[i]}`} />{part.label}</li>)}
    </ul>
  )
}

/** Barra horizontal delgada: proporción de un valor contra el mayor de la lista. */
export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const width = max > 0 ? Math.max(value > 0 ? 2 : 0, (value / max) * 100) : 0
  return (
    <span className="st-meter" role="img" aria-label={label}>
      <span style={{ width: `${width}%` }} />
    </span>
  )
}

const occupancyText = (o: Occupancy) => `${formatCount(o.sold)} de ${formatCount(o.seats)} asientos (${formatPercent(occupancy(o))})`

/** Ocupación por día de la semana y hora de inicio. Es una tabla: se lee también con lector de pantalla. */
export function OccupancyHeatmap({ slots }: { slots: Stats['slots'] }) {
  const grid = heatmap(slots)
  const [hover, setHover] = useState<string | null>(null)
  const hovered = hover ? grid.cells.get(hover) : undefined
  const [hoverDay, hoverHour] = hover ? hover.split('|').map(Number) : [0, 0]

  return (
    <div className="st-heat">
      <div className="table-wrap">
        <table className="st-heat-table" onMouseLeave={() => setHover(null)}>
          <caption className="visually-hidden">Ocupación por día de la semana y hora de inicio de la función</caption>
          <thead>
            <tr><td />{grid.hours.map(h => <th key={h} scope="col">{h}</th>)}</tr>
          </thead>
          <tbody>
            {WEEKDAYS.map((name, index) => {
              const weekday = index + 1
              return (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  {grid.hours.map(hour => {
                    const key = `${weekday}|${hour}`
                    const cell = grid.cells.get(key)
                    if (!cell) return <td key={hour} className="st-heat-empty"><span className="visually-hidden">Sin funciones</span></td>
                    const value = occupancy(cell) ?? 0
                    return (
                      <td key={hour} className={`st-heat-${heatStep(value, grid.max)}${hover === key ? ' active' : ''}`} onMouseEnter={() => setHover(key)}>
                        <span className="visually-hidden">{name} {hour}:00, {formatPercent(value)}</span>
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="st-heat-foot">
        <p className="st-heat-readout" aria-live="polite">
          {hovered
            ? <><strong>{WEEKDAYS[hoverDay! - 1]} {String(hoverHour).padStart(2, '0')}:00</strong> · {formatCount(hovered.screenings)} funciones · {occupancyText(hovered)}</>
            : 'Pasa el cursor por un recuadro para ver el detalle.'}
        </p>
        <div className="st-heat-scale" aria-hidden="true">
          <span>0 %</span>
          {[1, 2, 3, 4, 5, 6].map(step => <i key={step} className={`st-heat-${step}`} />)}
          <span>{formatPercent(grid.max)}</span>
        </div>
      </div>
    </div>
  )
}
