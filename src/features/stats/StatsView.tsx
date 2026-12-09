import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDownRight, ArrowUpRight, Building2, CalendarClock, ChartColumn, Clapperboard, CreditCard, Crown, Grid3x3, LayoutGrid, MonitorPlay,
  Package, PieChart, Popcorn, Receipt, Store, Tag, Ticket, TicketPercent, TicketX, Users, Wallet
} from 'lucide-react'
import { useStats } from '@/app/queries'
import { useSession } from '@/app/stores/session'
import type { SalesFigures, ShareStat, Stats } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import ProgressRing from '@/shared/ui/ProgressRing'
import { formatDate } from '@/shared/lib/datetime'
import { formatMoney } from '@/shared/lib/money'
import { DailyRevenueChart, Meter, OccupancyHeatmap, SeriesLegend, bucketLabel, shortDate } from './StatsCharts'
import {
  RANGES, WEEKDAYS, advanceRows, averageSale, averageTicketPrice, bucketDays, categoryMix, change, concessionsPerTicket, daysBetween, formatCount,
  formatPercent, grossCents, memberSplit, occupancy, peakSlots, productMix, rangeEnding, ratio, revenueParts, spendPerBuyer, ticketsPerSale
} from './statsMath'
import './StatsView.css'

const MAX_DAYS = 366
const TOP = 10
/** Totales grandes en pesos cerrados: los centavos de una suma de millones solo estorban. */
const pesos = (cents: number) => formatMoney(Math.round(cents / 100) * 100)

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
      </div>

      <div className="panel st-filters">
        {store.complexes.length > 1 && (
          <div className="field st-scope">
            <label htmlFor="st-complejo">Complejo</label>
            <select id="st-complejo" className="select" value={complexId} onChange={event => setComplexId(event.target.value)}>
              <option value="">Todos los complejos</option>
              {store.complexes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        )}
        <div className="field st-period">
          <span className="field-label" id="st-periodo">Periodo</span>
          <div className="st-segmented" role="group" aria-labelledby="st-periodo">
            {RANGES.map(r => {
              const preset = rangeEnding(today, r.days)
              return (
                <button key={r.days} type="button" aria-pressed={range.from === preset.from && range.to === preset.to}
                  onClick={() => setRange(preset)}>{r.label}</button>
              )
            })}
          </div>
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

/* Estructura */

const periodText = (from: string, to: string) => (from === to ? formatDate(from) : `${shortDate(from)} – ${shortDate(to)}`)

function StatsBody({ stats, refreshing }: { stats: Stats; refreshing: boolean }) {
  const { period } = stats
  const salesNote = `por fecha de venta · ${periodText(period.from, period.to)}`
  const sections = [
    { id: 'st-resumen', label: 'Resumen' },
    { id: 'st-ventas', label: 'Ventas' },
    { id: 'st-clientes', label: 'Clientes' },
    ...(stats.complexes.length > 1 ? [{ id: 'st-complejos', label: 'Complejos' }] : []),
    { id: 'st-funciones', label: 'Funciones' },
    { id: 'st-dulceria', label: 'Dulcería' },
    { id: 'st-promociones', label: 'Promociones' }
  ]

  return (
    <div className={refreshing ? 'st-body st-refreshing' : 'st-body'} aria-busy={refreshing}>
      <SectionNav sections={sections} />

      <Section id="st-resumen" title="Resumen" note={salesNote}>
        <Summary stats={stats} />
      </Section>

      <Section id="st-ventas" title="Ventas" note={salesNote}>
        <Sales stats={stats} />
      </Section>

      <Section id="st-clientes" title="Clientes" note={salesNote}>
        <Customers stats={stats} />
      </Section>

      {stats.complexes.length > 1 && (
        <Section id="st-complejos" title="Complejos" note={salesNote}>
          <Complexes stats={stats} />
        </Section>
      )}

      <Section id="st-funciones" title="Funciones"
        note={period.screeningsThrough ? `por fecha de función · ${periodText(period.from, period.screeningsThrough)}` : 'el periodo aún no empieza'}>
        {period.screeningsThrough === null
          ? <p className="notice">La ocupación se mide en funciones que ya empezaron o son de hoy: este periodo todavía no tiene ninguna.</p>
          : <Screenings stats={stats} />}
      </Section>

      <Section id="st-dulceria" title="Dulcería" note={salesNote}>
        <Concessions stats={stats} />
      </Section>

      <Section id="st-promociones" title="Promociones" note={salesNote}>
        <Discounts stats={stats} />
      </Section>
    </div>
  )
}

/** Índice de secciones, fijo bajo la barra superior. Marca la sección que se está viendo. */
function SectionNav({ sections }: { sections: { id: string; label: string }[] }) {
  const [current, setCurrent] = useState(sections[0]!.id)
  const nav = useRef<HTMLElement>(null)
  const ids = sections.map(s => s.id).join('|')
  // En pantallas angostas el índice se desplaza solo para que la sección actual quede a la vista.
  useEffect(() => {
    const bar = nav.current
    const button = bar?.querySelector<HTMLElement>('[aria-current="true"]')
    if (bar && button) bar.scrollTo({ left: button.offsetLeft - (bar.clientWidth - button.offsetWidth) / 2, behavior: 'smooth' })
  }, [current])
  useEffect(() => {
    const nodes = ids.split('|').map(id => document.getElementById(id)).filter((n): n is HTMLElement => !!n)
    const observer = new IntersectionObserver(entries => {
      const visible = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
      if (visible) setCurrent(visible.target.id)
    }, { rootMargin: '-140px 0px -60% 0px' })
    nodes.forEach(n => observer.observe(n))
    // Al final de la página la última sección ya no sube hasta arriba: se marca al llegar al fondo.
    const atBottom = () => {
      const root = document.documentElement
      if (window.innerHeight + window.scrollY >= root.scrollHeight - 4) setCurrent(ids.split('|').at(-1)!)
    }
    window.addEventListener('scroll', atBottom, { passive: true })
    return () => { observer.disconnect(); window.removeEventListener('scroll', atBottom) }
  }, [ids])

  return (
    <nav className="st-nav" ref={nav} aria-label="Secciones de estadísticas">
      {sections.map(s => (
        <button key={s.id} type="button" aria-current={current === s.id ? 'true' : undefined}
          onClick={() => { setCurrent(s.id); document.getElementById(s.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}>{s.label}</button>
      ))}
    </nav>
  )
}

function Section({ id, title, note, children }: { id: string; title: string; note: string; children: ReactNode }) {
  return (
    <section id={id} className="st-section-block" aria-labelledby={`${id}-t`}>
      <h2 className="st-section" id={`${id}-t`}>{title} <small>{note}</small></h2>
      {children}
    </section>
  )
}

function Panel({ Icon, title, note, actions, className, children }: {
  Icon: typeof Wallet; title: string; note?: string; actions?: ReactNode; className?: string; children: ReactNode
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

const Empty = ({ children }: { children: ReactNode }) => <p className="st-empty">{children}</p>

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

/** Fila de cifras secundarias, separadas por líneas: se leen de un vistazo sin competir con las tarjetas. */
function Metrics({ items }: { items: { label: string; value: string; hint?: string }[] }) {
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

/* Resumen */

function Summary({ stats }: { stats: Stats }) {
  const { sales, previous, period, customers, refunds } = stats
  const comparing = `${shortDate(period.previousFrom)}${period.previousFrom === period.previousTo ? '' : ` – ${shortDate(period.previousTo)}`}`
  return (
    <>
      <div className="st-kpis">
        <Kpi tone="blue" Icon={Wallet} label="Ingresos" value={formatMoney(sales.revenueCents)} now={sales.revenueCents} before={previous.revenueCents} comparing={comparing} />
        <Kpi tone="peach" Icon={Ticket} label="Boletos vendidos" value={formatCount(sales.tickets)} now={sales.tickets} before={previous.tickets} comparing={comparing} />
        <Kpi tone="lilac" Icon={Receipt} label="Venta promedio" value={formatMoney(averageSale(sales))} now={averageSale(sales)} before={averageSale(previous)}
          comparing={comparing} hint={`${formatCount(sales.sales)} ventas`} />
        <Kpi tone="mint" Icon={Users} label="Gasto por persona" value={customers.buyers ? formatMoney(spendPerBuyer(customers)) : '—'}
          hint={customers.buyers ? `${formatCount(customers.buyers)} compradores identificados` : 'Sin compradores identificados'} />
      </div>
      <Metrics items={[
        { label: 'Precio promedio del boleto', value: sales.tickets ? formatMoney(averageTicketPrice(sales)) : '—', hint: 'Sin cargos ni dulcería' },
        { label: 'Boletos por compra', value: sales.sales ? ticketsPerSale(sales).toLocaleString('es-MX', { maximumFractionDigits: 1 }) : '—' },
        { label: 'Dulcería por boleto', value: formatMoney(concessionsPerTicket(sales)), hint: `${formatCount(sales.concessionUnits)} productos` },
        { label: 'Reembolsos', value: formatMoney(refunds.amountCents), hint: `${formatCount(refunds.sales)} ${refunds.sales === 1 ? 'venta' : 'ventas'}` }
      ]} />
    </>
  )
}

/* Ventas */

function Sales({ stats }: { stats: Stats }) {
  return (
    <>
      <div className="st-grid st-grid-wide">
        <RevenuePanel stats={stats} />
        <Panel Icon={PieChart} title="De dónde viene el ingreso">
          <IncomeSources figures={stats.sales} />
        </Panel>
      </div>
      <div className="st-grid">
        <div className="st-stack">
          <Panel Icon={Store} title="Canal de venta" note="Por ingreso"><ShareList items={stats.channels} empty="Sin ventas en este periodo." /></Panel>
          <Panel Icon={Ticket} title="Tipos de boleto" note="Por boletos vendidos"><TicketTypes stats={stats} /></Panel>
        </div>
        <Panel Icon={CreditCard} title="Forma de pago" note="Por ingreso"><ShareList items={stats.payments} empty="Sin ventas en este periodo." /></Panel>
      </div>
    </>
  )
}

function RevenuePanel({ stats }: { stats: Stats }) {
  const [asTable, setAsTable] = useState(false)
  const { unit, buckets } = bucketDays(stats.daily)
  const empty = stats.sales.sales === 0
  return (
    <Panel Icon={ChartColumn} title={`Ingresos por ${unit === 'day' ? 'día' : 'semana'}`}
      actions={!empty && (
        <div className="st-head-actions">
          {!asTable && <SeriesLegend />}
          <button type="button" className="btn btn-ghost btn-small" aria-pressed={asTable} onClick={() => setAsTable(v => !v)}>
            {asTable ? 'Ver gráfica' : 'Ver tabla'}
          </button>
        </div>
      )}>
      {empty
        ? <Empty>No hubo ventas pagadas en este periodo.</Empty>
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
    </Panel>
  )
}

/** Barra 100 % con las tres partes del ingreso y su detalle debajo. */
function IncomeSources({ figures }: { figures: SalesFigures }) {
  const parts = revenueParts(figures)
  if (!figures.revenueCents) return <Empty>Sin ingresos en este periodo.</Empty>
  const gross = grossCents(figures)
  const deductions = figures.discountCents > 0 || figures.refundsCents > 0
  return (
    <div className="st-sources">
      <div className="st-stack-bar" role="img" aria-label={parts.map(p => `${p.label} ${formatPercent(ratio(p.cents, figures.revenueCents))}`).join(', ')}>
        {parts.filter(p => p.cents > 0).map(p => <span key={p.key} className={`st-fill-${p.key}`} style={{ flexGrow: p.cents }} />)}
      </div>
      <ul className="st-rows" role="list">
        {parts.map(part => (
          <li key={part.key}>
            <span className="st-row-name"><i className={`st-swatch st-fill-${part.key}`} />{part.label}</span>
            <span className="num">{formatMoney(part.cents)}</span>
            <span className="num muted st-share">{formatPercent(ratio(part.cents, gross))}</span>
          </li>
        ))}
        {figures.discountCents > 0 && (
          <li className="st-discount-row">
            <span className="st-row-name"><i className="st-swatch st-discount-swatch" />Descuentos de promociones</span>
            <span className="num">−{formatMoney(figures.discountCents)}</span>
            <span className="num muted st-share">{formatPercent(ratio(figures.discountCents, gross))}</span>
          </li>
        )}
        {figures.refundsCents > 0 && (
          <li className="st-discount-row">
            <span className="st-row-name"><i className="st-swatch st-discount-swatch" />Reembolsos por cancelaciones</span>
            <span className="num">−{formatMoney(figures.refundsCents)}</span>
            <span className="num muted st-share">{formatPercent(ratio(figures.refundsCents, gross))}</span>
          </li>
        )}
        {deductions && (
          <>
            <li className="st-total-row">
              <span className="st-row-name">Ingresos</span>
              <span className="num">{formatMoney(figures.revenueCents)}</span>
              <span />
            </li>
          </>
        )}
      </ul>
      {(figures.extraChargesCents > 0 || deductions) && (
        <p className="st-note st-note-tight">
          {figures.extraChargesCents > 0 && `«Cargos y otros» incluye ${formatMoney(figures.extraChargesCents)} de lentes 3D. `}
          {figures.discountCents > 0 && 'Boletos y dulcería van a precio de lista; las promociones se restan aparte. '}
          {figures.refundsCents > 0 && 'Los boletos cancelados cuentan como vendidos y lo devuelto se resta aparte.'}
        </p>
      )}
    </div>
  )
}

const TOP_TICKET_TYPES = 6

/** Los tipos más vendidos; el resto se junta en «Otros» para que la lista no crezca con cada tipo de la base. */
function TicketTypes({ stats }: { stats: Stats }) {
  const total = stats.ticketTypes.reduce((sum, t) => sum + t.tickets, 0)
  if (!stats.ticketTypes.length) return <Empty>Sin boletos vendidos.</Empty>
  const shown = stats.ticketTypes.length > TOP_TICKET_TYPES + 1 ? stats.ticketTypes.slice(0, TOP_TICKET_TYPES) : stats.ticketTypes
  const rest = stats.ticketTypes.slice(shown.length)
  const max = Math.max(0, ...shown.map(t => t.tickets))
  return (
    <ul className="st-bars" role="list">
      {shown.map(t => (
        <BarRow key={t.id} name={t.name} value={t.tickets} max={max} figure={formatCount(t.tickets)} share={formatPercent(ratio(t.tickets, total))}
          label={`${formatCount(t.tickets)} boletos`} />
      ))}
      {rest.length > 0 && (
        <li className="st-bar-rest"><span>Otros {formatCount(rest.length)} tipos</span><span className="num">{formatCount(rest.reduce((sum, t) => sum + t.tickets, 0))}</span></li>
      )}
    </ul>
  )
}

/** Nombre y cifra arriba, barra debajo: se lee bien aun en columnas angostas. */
function BarRow({ name, detail, value, max, figure, share, label }: {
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

function ShareList({ items, empty }: { items: ShareStat[]; empty: string }) {
  const total = items.reduce((sum, i) => sum + i.revenueCents, 0)
  if (!items.length || !total) return <Empty>{empty}</Empty>
  const max = Math.max(...items.map(i => i.revenueCents))
  return (
    <ul className="st-bars" role="list">
      {items.map(item => (
        <BarRow key={item.name} name={item.name} detail={`${formatCount(item.sales)} ${item.sales === 1 ? 'venta' : 'ventas'}`}
          value={item.revenueCents} max={max} figure={pesos(item.revenueCents)} share={formatPercent(ratio(item.revenueCents, total))}
          label={pesos(item.revenueCents)} />
      ))}
    </ul>
  )
}

/* Clientes */

function Customers({ stats }: { stats: Stats }) {
  const { customers } = stats
  const split = memberSplit(stats)
  const returning = ratio(customers.returningBuyers, customers.buyers)
  const rows = advanceRows(stats.advance)
  const totalTickets = rows.reduce((sum, r) => sum + r.tickets, 0)
  const maxTickets = Math.max(0, ...rows.map(r => r.tickets))
  const ahead = ratio(stats.advance.upToSixDays + stats.advance.weekOrMore, totalTickets)

  return (
    <div className="st-grid st-grid-3">
      <Panel Icon={Users} title="Compradores" note="Identificados por correo o tarjeta del Club">
        {customers.buyers === 0 ? <Empty>No hay compradores identificados en este periodo.</Empty> : (
          <dl className="st-figures">
            <div><dt>Personas distintas</dt><dd>{formatCount(customers.buyers)}</dd></div>
            <div><dt>Gasto promedio por persona</dt><dd>{formatMoney(spendPerBuyer(customers))}</dd></div>
            <div>
              <dt>Compraron más de una vez</dt>
              <dd>{formatPercent(returning)}<small>{formatCount(customers.returningBuyers)} {customers.returningBuyers === 1 ? 'persona' : 'personas'}</small></dd>
            </div>
          </dl>
        )}
        <p className="st-note">Las compras en taquilla sin correo no se pueden atribuir a nadie y no cuentan aquí.</p>
      </Panel>

      <Panel Icon={Crown} title="Club Cinépolis" note="Socios contra el resto">
        {stats.sales.sales === 0 ? <Empty>Sin ventas en este periodo.</Empty> : (
          <div className="st-compare">
            {[
              { key: 'members', label: 'Socios', ...split.members },
              { key: 'others', label: 'No socios', ...split.others }
            ].map(row => (
              <div key={row.key} className={`st-compare-col st-compare-${row.key}`}>
                <span className="st-compare-label">{row.label}</span>
                <strong>{formatMoney(row.average)}</strong>
                <span className="muted">venta promedio</span>
                <span className="st-compare-share">{formatPercent(ratio(row.sales, stats.sales.sales))} de las ventas</span>
              </div>
            ))}
          </div>
        )}
        {split.members.sales > 0 && split.others.average > 0 && (
          <p className="st-note">
            {(() => {
              const diff = change(split.members.average, split.others.average) ?? 0
              return Math.abs(diff) < 0.01
                ? 'Socios y no socios gastan lo mismo por compra.'
                : <>Los socios gastan <strong>{formatPercent(Math.abs(diff))} {diff > 0 ? 'más' : 'menos'}</strong> por compra que los no socios.</>
            })()}
          </p>
        )}
      </Panel>

      <Panel Icon={CalendarClock} title="Anticipación de compra" note="Cuántos días antes de la función se compra el boleto">
        {totalTickets === 0 ? <Empty>Sin boletos vendidos.</Empty> : (
          <>
            <ul className="st-bars" role="list">
              {rows.map(r => (
                <BarRow key={r.key} name={r.label} value={r.tickets} max={maxTickets} figure={formatCount(r.tickets)}
                  share={formatPercent(ratio(r.tickets, totalTickets))} label={`${formatCount(r.tickets)} boletos`} />
              ))}
            </ul>
            <p className="st-note"><strong>{formatPercent(ahead)}</strong> de los boletos se compra con 3 días o más de anticipación.</p>
          </>
        )}
      </Panel>
    </div>
  )
}

/* Complejos */

function Complexes({ stats }: { stats: Stats }) {
  const [all, setAll] = useState(false)
  const list = all ? stats.complexes : stats.complexes.slice(0, TOP)
  const total = stats.complexes.reduce((sum, c) => sum + c.revenueCents, 0)
  const max = Math.max(0, ...stats.complexes.map(c => c.revenueCents))
  return (
    <Panel Icon={Building2} title="Complejos con más ventas" note="Ordenados por ingresos">
      <div className="table-wrap">
        <table className="data st-complexes">
          <thead>
            <tr><th>Complejo</th><th>Ingresos</th><th className="num">Ventas</th><th className="num">Boletos</th><th className="num">Venta promedio</th><th className="num">Ocupación</th></tr>
          </thead>
          <tbody>
            {list.map((c, i) => (
              <tr key={c.id}>
                <td><span className="st-rank">{i + 1}</span>{c.name}</td>
                <td>
                  <span className="st-occ st-occ-wide">
                    <Meter value={c.revenueCents} max={max} label={pesos(c.revenueCents)} />
                    <span className="num">{pesos(c.revenueCents)}</span>
                    <span className="num muted">{formatPercent(ratio(c.revenueCents, total))}</span>
                  </span>
                </td>
                <td className="num">{formatCount(c.sales)}</td>
                <td className="num">{formatCount(c.tickets)}</td>
                <td className="num">{c.sales ? formatMoney(Math.round(c.revenueCents / c.sales)) : '—'}</td>
                <td className="num">{formatPercent(occupancy(c.occupancy))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {stats.complexes.length > TOP && (
          <div className="st-more">
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setAll(v => !v)}>
              {all ? 'Ver solo los primeros 10' : `Ver los ${formatCount(stats.complexes.length)} complejos`}
            </button>
          </div>
        )}
      </div>
    </Panel>
  )
}

/* Funciones */

function Screenings({ stats }: { stats: Stats }) {
  const [all, setAll] = useState(false)
  const movies = all ? stats.movies : stats.movies.slice(0, TOP)
  const maxOccupancy = Math.max(0, ...stats.movies.map(m => occupancy(m.figures) ?? 0))
  const maxFormat = Math.max(0, ...stats.formats.map(f => occupancy(f.figures) ?? 0))
  const s = stats.screenings
  const peaks = peakSlots(stats.slots)

  return (
    <>
      <div className="st-kpis">
        <Kpi tone="butter" Icon={Clapperboard} label="Funciones" value={formatCount(s.screenings)} hint={`${formatCount(stats.movies.length)} películas`} />
        <article className="panel st-ring-card">
          <ProgressRing value={s.sold} total={s.seats} tone="blue" label="Ocupación promedio" text={s.seats ? formatPercent(occupancy(s)).replace(' ', '') : undefined}
            detail={`${formatCount(s.sold)} de ${formatCount(s.seats)} asientos`} />
        </article>
        <Kpi tone="lilac" Icon={TicketX} label="Funciones sin boletos" value={formatCount(s.empty)}
          hint={s.screenings ? `${formatPercent(ratio(s.empty, s.screenings))} de las funciones` : undefined} />
        <Kpi tone="peach" Icon={TicketPercent} label="Taquilla de estas funciones" value={formatMoney(s.revenueCents)} hint="Boletos, sin cargos ni dulcería" />
      </div>

      <Panel Icon={Clapperboard} title="Películas" note="Ordenadas por boletos vendidos">
        {stats.movies.length === 0
          ? <Empty>No hubo funciones en este periodo.</Empty>
          : (
            <div className="table-wrap">
              <table className="data st-movies">
                <thead><tr><th>Película</th><th className="num">Funciones</th><th className="num">Boletos</th><th>Ocupación</th><th className="num">Taquilla</th><th className="num">Por función</th></tr></thead>
                <tbody>
                  {movies.map((m, i) => {
                    const value = occupancy(m.figures)
                    return (
                      <tr key={m.id}>
                        <td><span className="st-rank">{i + 1}</span>{m.title}</td>
                        <td className="num">{formatCount(m.figures.screenings)}</td>
                        <td className="num">{formatCount(m.figures.sold)}</td>
                        <td><span className="st-occ"><Meter value={value ?? 0} max={maxOccupancy} label={`Ocupación ${formatPercent(value)}`} /><span className="num">{formatPercent(value)}</span></span></td>
                        <td className="num">{pesos(m.figures.revenueCents)}</td>
                        <td className="num">{m.figures.screenings ? pesos(m.figures.revenueCents / m.figures.screenings) : '—'}</td>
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
      </Panel>

      <div className="st-grid st-grid-wide">
        <Panel Icon={Grid3x3} title="Ocupación por día y hora" note="Más intenso = más lleno, comparado con el horario más lleno del periodo">
          {stats.slots.length === 0 ? <Empty>No hubo funciones en este periodo.</Empty> : <OccupancyHeatmap slots={stats.slots} />}
        </Panel>

        <div className="st-stack">
          <Panel Icon={LayoutGrid} title="Horarios más llenos">
            {peaks.length === 0 ? <Empty>No hubo funciones en este periodo.</Empty> : (
              <ol className="st-peaks">
                {peaks.map((p, i) => (
                  <li key={`${p.weekday}|${p.hour}`}>
                    <span className="st-rank">{i + 1}</span>
                    <span className="st-peak-name">{WEEKDAYS[p.weekday - 1]} {String(p.hour).padStart(2, '0')}:00<small>{formatCount(p.figures.screenings)} funciones</small></span>
                    <span className="num">{formatPercent(occupancy(p.figures))}</span>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
          <Panel Icon={MonitorPlay} title="Por formato">
            {stats.formats.length === 0 ? <Empty>No hubo funciones en este periodo.</Empty> : (
              <ul className="st-bars" role="list">
                {stats.formats.map(f => {
                  const value = occupancy(f.figures)
                  return (
                    <BarRow key={f.id} name={f.name} detail={`${formatCount(f.figures.screenings)} funciones · ${formatCount(f.figures.sold)} boletos`}
                      value={value ?? 0} max={maxFormat} figure={formatPercent(value)} label={`Ocupación ${formatPercent(value)}`} />
                  )
                })}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </>
  )
}

/* Dulcería */

function Concessions({ stats }: { stats: Stats }) {
  const [all, setAll] = useState(false)
  const products = all ? stats.products : stats.products.slice(0, TOP)
  const maxUnits = Math.max(0, ...stats.products.map(p => p.units))
  const mix = productMix(stats.products)
  const totalUnits = mix.combos.units + mix.singles.units
  const totalCents = mix.combos.cents + mix.singles.cents
  const categories = categoryMix(stats.products)
  const maxCategory = Math.max(0, ...categories.map(c => c.cents))

  if (!stats.products.length) return <div className="panel"><Empty>No se vendió dulcería en este periodo.</Empty></div>

  return (
    <div className="st-grid st-grid-wide">
      <Panel Icon={Popcorn} title="Productos más vendidos" note="Por unidades">
        <div className="table-wrap">
          <table className="data st-products">
            <thead><tr><th>Producto</th><th>Unidades</th><th className="num">Ingresos</th></tr></thead>
            <tbody>
              {products.map((p, i) => (
                <tr key={p.id}>
                  <td><span className="st-rank">{i + 1}</span><span className="stack st-inline-stack">{p.name}<small>{p.category}{p.isCombo ? ' · Combo' : ''}</small></span></td>
                  <td><span className="st-occ"><Meter value={p.units} max={maxUnits} label={`${formatCount(p.units)} unidades`} /><span className="num">{formatCount(p.units)}</span></span></td>
                  <td className="num">{pesos(p.revenueCents)}</td>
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
      </Panel>

      <div className="st-stack">
        <Panel Icon={Package} title="Combos y productos sueltos">
          <div className="st-compare">
            {[{ key: 'combos', label: 'Combos', ...mix.combos }, { key: 'singles', label: 'Sueltos', ...mix.singles }].map(row => (
              <div key={row.key} className="st-compare-col">
                <span className="st-compare-label">{row.label}</span>
                <strong>{pesos(row.cents)}</strong>
                <span className="muted">{formatPercent(ratio(row.cents, totalCents))} del ingreso</span>
                <span className="st-compare-share">{formatCount(row.units)} unidades<br />{formatPercent(ratio(row.units, totalUnits))} de las unidades</span>
              </div>
            ))}
          </div>
          <p className="st-note">Dulcería por boleto: <strong>{formatMoney(concessionsPerTicket(stats.sales))}</strong>, el gasto en dulcería entre los boletos vendidos.</p>
        </Panel>
        <Panel Icon={PieChart} title="Por categoría" note="Por ingreso">
          <ul className="st-bars" role="list">
            {categories.map(c => (
              <BarRow key={c.name} name={c.name} detail={`${formatCount(c.units)} unidades`} value={c.cents} max={maxCategory}
                figure={pesos(c.cents)} share={formatPercent(ratio(c.cents, totalCents))} label={pesos(c.cents)} />
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  )
}

/* Promociones: lo que descontó la página web al cobrar (venta.descuento_total y detalle_venta_promocion) */

function Discounts({ stats }: { stats: Stats }) {
  const d = stats.discounts
  const max = Math.max(0, ...d.promotions.map(p => p.discountCents))
  return (
    <>
      <Metrics items={[
        { label: 'Descuentos otorgados', value: pesos(d.totalCents), hint: 'Ya restados de los ingresos' },
        { label: 'Ventas con descuento', value: formatCount(d.salesWithDiscount), hint: `${formatPercent(ratio(d.salesWithDiscount, stats.sales.sales))} de las ventas` },
        { label: 'Folios emitidos', value: formatCount(d.foliosIssued), hint: 'En total, no solo del periodo' },
        { label: 'Folios usados', value: formatCount(d.foliosUsed), hint: `${formatCount(d.folioRedemptions)} ${d.folioRedemptions === 1 ? 'uso' : 'usos'} en total` }
      ]} />
      <Panel Icon={Tag} title="Descuento por promoción" note="Lo que restó cada promoción al cobrar">
        {d.promotions.length === 0
          ? <Empty>Ninguna venta del periodo tiene promociones aplicadas. Las registra la página web al cobrar.</Empty>
          : (
            <ul className="st-bars" role="list">
              {d.promotions.map(p => (
                <BarRow key={p.id} name={p.name} detail={`${formatCount(p.sales)} ${p.sales === 1 ? 'venta' : 'ventas'}`} value={p.discountCents} max={max}
                  figure={pesos(p.discountCents)} share={formatPercent(ratio(p.discountCents, d.totalCents))} label={pesos(p.discountCents)} />
              ))}
            </ul>
          )}
      </Panel>
    </>
  )
}
