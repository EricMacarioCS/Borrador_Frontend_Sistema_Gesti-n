import { useState } from 'react'
import {
  ArrowDownRight, ArrowUpRight, ChartColumn, Clapperboard, Grid3x3, MonitorPlay, Package, PieChart, Popcorn, Receipt, Ticket, TicketPercent, Wallet
} from 'lucide-react'
import { useStats } from '@/app/queries'
import { useSession } from '@/app/stores/session'
import type { SalesFigures, Stats } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import ProgressRing from '@/shared/ui/ProgressRing'
import { formatDate } from '@/shared/lib/datetime'
import { formatMoney } from '@/shared/lib/money'
import { DailyRevenueChart, Meter, OccupancyHeatmap, SeriesLegend, bucketLabel, shortDate } from './StatsCharts'
import {
  RANGES, averageSale, bucketDays, change, concessionsPerTicket, daysBetween, formatCount, formatPercent, occupancy, productMix, rangeEnding,
  ratio, revenueParts
} from './statsMath'
import './StatsView.css'

const MAX_DAYS = 366
const TOP = 10

/**
 * Estadísticas: lo vendido (por fecha de venta) y qué tan llenas van las funciones (por fecha de función).
 * Solo cuentan las ventas pagadas, ya sin reembolsos. Una cuenta de complejo solo ve su complejo.
 */
export default function StatsView() {
  const store = useSession()
  const today = store.today()
  const [range, setRange] = useState(() => rangeEnding(today, 7))
  const [complexId, setComplexId] = useState('')
  const days = daysBetween(range.from, range.to)
  const validRange = range.from <= range.to && days <= MAX_DAYS
  const stats = useStats({ from: range.from, to: range.to, complexId: complexId || undefined })
  const data = validRange ? stats.data : undefined

  return (
    <section className="stats-view">
      <div className="page-head">
        <div>
          <p className="eyebrow">Ventas y ocupación</p>
          <h1><ChartColumn size={28} aria-hidden="true" />Estadísticas</h1>
          <p>Solo cuentan las ventas pagadas; los reembolsos ya están descontados.</p>
        </div>
        {store.complexes.length > 1 && (
          <div className="field st-scope">
            <label htmlFor="st-complejo" className="visually-hidden">Complejo</label>
            <select id="st-complejo" className="select" value={complexId} onChange={event => setComplexId(event.target.value)}>
              <option value="">Todos los complejos</option>
              {store.complexes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        )}
      </div>

      <div className="toolbar st-toolbar">
        <div className="chips" role="group" aria-label="Periodo">
          {RANGES.map(r => {
            const preset = rangeEnding(today, r.days)
            return (
              <button key={r.days} type="button" className="chip" aria-pressed={range.from === preset.from && range.to === preset.to}
                onClick={() => setRange(preset)}>{r.label}</button>
            )
          })}
        </div>
        <div className="st-dates">
          <div className="field">
            <label htmlFor="st-desde">Desde</label>
            <input id="st-desde" type="date" className="input" value={range.from} max={range.to}
              onChange={event => event.target.value && setRange(r => ({ ...r, from: event.target.value }))} />
          </div>
          <div className="field">
            <label htmlFor="st-hasta">Hasta</label>
            <input id="st-hasta" type="date" className="input" value={range.to} min={range.from}
              onChange={event => event.target.value && setRange(r => ({ ...r, to: event.target.value }))} />
          </div>
        </div>
      </div>

      {!validRange && (
        <p className="notice warning" role="alert">
          {range.from > range.to ? 'La fecha «Desde» es posterior a «Hasta».' : `El periodo puede ser de hasta ${MAX_DAYS} días.`}
        </p>
      )}

      {validRange && (
        <StateView loading={stats.isPending} error={stats.error} skeleton="cards" onRetry={() => void stats.refetch()}>
          {data && <StatsBody stats={data} refreshing={stats.isFetching} />}
        </StateView>
      )}
    </section>
  )
}

function StatsBody({ stats, refreshing }: { stats: Stats; refreshing: boolean }) {
  const { sales, previous, period } = stats
  const comparing = `${shortDate(period.previousFrom)}${period.previousFrom === period.previousTo ? '' : ` – ${shortDate(period.previousTo)}`}`

  return (
    <div className={refreshing ? 'st-body st-refreshing' : 'st-body'} aria-busy={refreshing}>
      <h2 className="st-section">Ventas <small>por fecha de venta · {periodText(period.from, period.to)}</small></h2>
      <div className="st-kpis">
        <Kpi tone="blue" Icon={Wallet} label="Ingresos" value={formatMoney(sales.revenueCents)} now={sales.revenueCents} before={previous.revenueCents} comparing={comparing} />
        <Kpi tone="peach" Icon={Ticket} label="Boletos vendidos" value={formatCount(sales.tickets)} now={sales.tickets} before={previous.tickets} comparing={comparing} />
        <Kpi tone="lilac" Icon={Receipt} label="Venta promedio" value={formatMoney(averageSale(sales))} now={averageSale(sales)} before={averageSale(previous)} comparing={comparing}
          hint={`${formatCount(sales.sales)} ventas`} />
        <Kpi tone="mint" Icon={Popcorn} label="Dulcería por boleto" value={formatMoney(concessionsPerTicket(sales))} now={concessionsPerTicket(sales)}
          before={concessionsPerTicket(previous)} comparing={comparing} hint={`${formatCount(sales.concessionUnits)} productos`} />
      </div>

      <div className="st-grid st-grid-wide">
        <article className="panel">
          <RevenuePanel stats={stats} />
        </article>
        <article className="panel">
          <div className="panel-head"><h2><PieChart size={18} aria-hidden="true" />De dónde viene el ingreso</h2></div>
          <Breakdown figures={sales} />
          <div className="panel-head st-subhead"><h2><Ticket size={18} aria-hidden="true" />Tipos de boleto</h2></div>
          <TicketTypes stats={stats} />
        </article>
      </div>

      <h2 className="st-section">
        Funciones <small>{period.screeningsThrough ? `por fecha de función · ${periodText(period.from, period.screeningsThrough)}` : 'el periodo aún no empieza'}</small>
      </h2>
      {period.screeningsThrough === null
        ? <p className="notice">La ocupación se mide en funciones que ya empezaron o son de hoy: este periodo todavía no tiene ninguna.</p>
        : <Screenings stats={stats} />}

      <h2 className="st-section">Dulcería <small>por fecha de venta · {periodText(period.from, period.to)}</small></h2>
      <Concessions stats={stats} />
    </div>
  )
}

const periodText = (from: string, to: string) => (from === to ? formatDate(from) : `${shortDate(from)} – ${shortDate(to)}`)

type Tone = 'blue' | 'peach' | 'lilac' | 'mint' | 'butter'

/** Cifra en tarjeta pastel, como las del Inicio. Con `now` y `before`, dice cuánto cambió contra el periodo anterior. */
function Kpi({ tone, Icon, label, value, now, before, comparing, hint }: {
  tone: Tone; Icon: typeof Wallet; label: string; value: string; now?: number; before?: number; comparing?: string; hint?: string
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

function RevenuePanel({ stats }: { stats: Stats }) {
  const [asTable, setAsTable] = useState(false)
  const { unit, buckets } = bucketDays(stats.daily)
  const empty = stats.sales.sales === 0
  return (
    <>
      <div className="panel-head">
        <h2><ChartColumn size={18} aria-hidden="true" />Ingresos por {unit === 'day' ? 'día' : 'semana'}</h2>
        <div className="st-head-actions">
          {!asTable && !empty && <SeriesLegend />}
          {!empty && (
            <button type="button" className="btn btn-ghost btn-small" aria-pressed={asTable} onClick={() => setAsTable(v => !v)}>
              {asTable ? 'Ver gráfica' : 'Ver tabla'}
            </button>
          )}
        </div>
      </div>
      {empty
        ? <p className="st-empty">No hubo ventas pagadas en este periodo.</p>
        : asTable
          ? (
            <div className="table-wrap st-scroll">
              <table className="data">
                <thead><tr><th>{unit === 'day' ? 'Día' : 'Semana'}</th><th className="num">Ventas</th><th className="num">Boletos</th>
                  {revenueParts(stats.sales).map(p => <th key={p.key} className="num">{p.label}</th>)}<th className="num">Total</th></tr></thead>
                <tbody>
                  {buckets.map(b => (
                    <tr key={b.key}>
                      <td>{bucketLabel(b, unit)}</td>
                      <td className="num">{formatCount(b.figures.sales)}</td>
                      <td className="num">{formatCount(b.figures.tickets)}</td>
                      {revenueParts(b.figures).map(p => <td key={p.key} className="num">{formatMoney(p.cents)}</td>)}
                      <td className="num"><strong>{formatMoney(b.figures.revenueCents)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
          : <div className="st-chart-pad"><DailyRevenueChart buckets={buckets} unit={unit} /></div>}
    </>
  )
}

function Breakdown({ figures }: { figures: SalesFigures }) {
  const parts = revenueParts(figures)
  return (
    <ul className="st-rows" role="list">
      {parts.map(part => (
        <li key={part.key}>
          <span className="st-row-name"><i className={`st-swatch st-fill-${part.key}`} />{part.label}</span>
          <span className="num">{formatMoney(part.cents)}</span>
          <span className="num muted st-share">{formatPercent(ratio(part.cents, figures.revenueCents))}</span>
        </li>
      ))}
    </ul>
  )
}

const TOP_TICKET_TYPES = 6

/** Los tipos más vendidos; el resto se junta en «Otros» para que la lista no crezca con cada tipo de la base. */
function TicketTypes({ stats }: { stats: Stats }) {
  const total = stats.ticketTypes.reduce((sum, t) => sum + t.tickets, 0)
  if (!stats.ticketTypes.length) return <p className="st-empty">Sin boletos vendidos.</p>
  const shown = stats.ticketTypes.length > TOP_TICKET_TYPES + 1 ? stats.ticketTypes.slice(0, TOP_TICKET_TYPES) : stats.ticketTypes
  const rest = stats.ticketTypes.slice(shown.length)
  const rows = rest.length
    ? [...shown, { id: 'otros', name: `Otros ${formatCount(rest.length)} tipos`, tickets: rest.reduce((sum, t) => sum + t.tickets, 0), revenueCents: 0 }]
    : shown
  // «Otros» no lleva barra: suma muchos tipos y aplastaría a los demás.
  const max = Math.max(0, ...shown.map(t => t.tickets))
  return (
    <ul className="st-rows" role="list">
      {rows.map(t => (
        <li key={t.id} className="st-bar-row">
          <span className="st-row-name">{t.name}</span>
          {t.id === 'otros' ? <span /> : <Meter value={t.tickets} max={max} label={`${formatCount(t.tickets)} boletos`} />}
          <span className="num">{formatCount(t.tickets)}</span>
          <span className="num muted st-share">{formatPercent(ratio(t.tickets, total))}</span>
        </li>
      ))}
    </ul>
  )
}

function Screenings({ stats }: { stats: Stats }) {
  const [all, setAll] = useState(false)
  const movies = all ? stats.movies : stats.movies.slice(0, TOP)
  const maxOccupancy = Math.max(0, ...stats.movies.map(m => occupancy(m.figures) ?? 0))
  const maxFormat = Math.max(0, ...stats.formats.map(f => occupancy(f.figures) ?? 0))
  const s = stats.screenings

  return (
    <>
      <div className="st-kpis st-kpis-3">
        <Kpi tone="butter" Icon={Clapperboard} label="Funciones" value={formatCount(s.screenings)} hint={`${formatCount(stats.movies.length)} películas`} />
        <article className="panel st-ring-card">
          <ProgressRing value={s.sold} total={s.seats} tone="blue" label="Ocupación promedio" text={s.seats ? formatPercent(occupancy(s)).replace(' ', '') : undefined}
            detail={`${formatCount(s.sold)} de ${formatCount(s.seats)} asientos`} />
        </article>
        <Kpi tone="peach" Icon={TicketPercent} label="Taquilla de estas funciones" value={formatMoney(s.revenueCents)} hint="Boletos, sin cargos ni dulcería" />
      </div>

      <div className="st-grid">
        <article className="panel st-span-2">
          <div className="panel-head">
            <h2><Clapperboard size={18} aria-hidden="true" />Películas</h2>
            <p>Ordenadas por boletos vendidos</p>
          </div>
          {stats.movies.length === 0
            ? <p className="st-empty">No hubo funciones en este periodo.</p>
            : (
              <div className="table-wrap">
                <table className="data st-movies">
                  <thead><tr><th>Película</th><th className="num">Funciones</th><th className="num">Boletos</th><th>Ocupación</th><th className="num">Taquilla</th></tr></thead>
                  <tbody>
                    {movies.map((m, i) => {
                      const value = occupancy(m.figures)
                      return (
                        <tr key={m.id}>
                          <td><span className="st-rank">{i + 1}</span>{m.title}</td>
                          <td className="num">{formatCount(m.figures.screenings)}</td>
                          <td className="num">{formatCount(m.figures.sold)}</td>
                          <td><span className="st-occ"><Meter value={value ?? 0} max={maxOccupancy} label={`Ocupación ${formatPercent(value)}`} /><span className="num">{formatPercent(value)}</span></span></td>
                          <td className="num">{formatMoney(m.figures.revenueCents)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                {stats.movies.length > TOP && (
                  <div className="st-more">
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => setAll(v => !v)}>
                      {all ? 'Ver solo las primeras 10' : `Ver las ${formatCount(stats.movies.length)} películas`}
                    </button>
                  </div>
                )}
              </div>
            )}
        </article>

      </div>

      <div className="st-grid st-grid-wide">
        <article className="panel">
          <div className="panel-head">
            <h2><Grid3x3 size={18} aria-hidden="true" />Ocupación por día y hora</h2>
            <p>Más intenso = más lleno, comparado con el horario más lleno del periodo</p>
          </div>
          {stats.slots.length === 0 ? <p className="st-empty">No hubo funciones en este periodo.</p> : <OccupancyHeatmap slots={stats.slots} />}
        </article>

        <article className="panel">
          <div className="panel-head"><h2><MonitorPlay size={18} aria-hidden="true" />Por formato</h2></div>
          {stats.formats.length === 0
            ? <p className="st-empty">No hubo funciones en este periodo.</p>
            : (
              <ul className="st-rows" role="list">
                {stats.formats.map(f => {
                  const value = occupancy(f.figures)
                  return (
                    <li key={f.id} className="st-bar-row">
                      <span className="st-row-name stack">{f.name}<small>{formatCount(f.figures.screenings)} funciones · {formatCount(f.figures.sold)} boletos</small></span>
                      <Meter value={value ?? 0} max={maxFormat} label={`Ocupación ${formatPercent(value)}`} />
                      <span className="num">{formatPercent(value)}</span>
                    </li>
                  )
                })}
              </ul>
            )}
        </article>
      </div>
    </>
  )
}

function Concessions({ stats }: { stats: Stats }) {
  const [all, setAll] = useState(false)
  const products = all ? stats.products : stats.products.slice(0, TOP)
  const maxUnits = Math.max(0, ...stats.products.map(p => p.units))
  const mix = productMix(stats.products)
  const totalUnits = mix.combos.units + mix.singles.units
  const totalCents = mix.combos.cents + mix.singles.cents

  if (!stats.products.length) return <div className="panel"><p className="st-empty">No se vendió dulcería en este periodo.</p></div>

  return (
    <div className="st-grid st-grid-wide">
      <article className="panel">
        <div className="panel-head"><h2><Popcorn size={18} aria-hidden="true" />Productos más vendidos</h2><p>Por unidades</p></div>
        <div className="table-wrap">
          <table className="data st-products">
            <thead><tr><th>Producto</th><th>Unidades</th><th className="num">Ingresos</th></tr></thead>
            <tbody>
              {products.map((p, i) => (
                <tr key={p.id}>
                  <td><span className="st-rank">{i + 1}</span><span className="stack st-inline-stack">{p.name}<small>{p.category}{p.isCombo ? ' · Combo' : ''}</small></span></td>
                  <td><span className="st-occ"><Meter value={p.units} max={maxUnits} label={`${formatCount(p.units)} unidades`} /><span className="num">{formatCount(p.units)}</span></span></td>
                  <td className="num">{formatMoney(p.revenueCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {stats.products.length > TOP && (
            <div className="st-more">
              <button type="button" className="btn btn-ghost btn-small" onClick={() => setAll(v => !v)}>
                {all ? 'Ver solo los primeros 10' : `Ver los ${formatCount(stats.products.length)} productos`}
              </button>
            </div>
          )}
        </div>
      </article>
      <article className="panel">
        <div className="panel-head"><h2><Package size={18} aria-hidden="true" />Combos y productos sueltos</h2></div>
        <ul className="st-rows" role="list">
          {[{ key: 'combos', label: 'Combos', ...mix.combos }, { key: 'singles', label: 'Sueltos', ...mix.singles }].map(row => (
            <li key={row.key} className="st-mix-row">
              <span className="st-row-name">{row.label}</span>
              <span className="stack num">{formatMoney(row.cents)}<small>{formatPercent(ratio(row.cents, totalCents))} del ingreso</small></span>
              <span className="stack num">{formatCount(row.units)}<small>{formatPercent(ratio(row.units, totalUnits))} de las unidades</small></span>
            </li>
          ))}
        </ul>
        <p className="st-note">Dulcería por boleto: <strong>{formatMoney(concessionsPerTicket(stats.sales))}</strong>. Es el gasto en dulcería dividido entre los boletos vendidos del periodo.</p>
      </article>
    </div>
  )
}
