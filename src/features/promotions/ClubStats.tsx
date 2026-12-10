/**
 * Estadísticas del Club Cinépolis, dentro de Promociones y Club. Socios, niveles y saldo de puntos son la foto de hoy;
 * altas, compras y movimientos de puntos son del periodo elegido. Es de toda la cadena: solo la ve el administrador.
 */
import { useState } from 'react'
import { Cake, CalendarHeart, Coins, Crown, Hourglass, Layers, PersonStanding, ShoppingBag, Users } from 'lucide-react'
import { useClubStats } from '@/app/queries'
import { useSession } from '@/app/stores/session'
import type { ClubStats as ClubStatsModel, NamedCount } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import { formatMoney } from '@/shared/lib/money'
import { Meter } from '@/features/stats/StatsCharts'
import { BarRow, Empty, Kpi, Panel } from '@/features/stats/StatsParts'
import { RANGES, change, formatCount, formatPercent, memberSplit, rangeEnding, ratio } from '@/features/stats/statsMath'
import '@/features/stats/StatsView.css'

export default function ClubStats() {
  const store = useSession()
  const today = store.today()
  const [days, setDays] = useState(30)
  const range = rangeEnding(today, days)
  const stats = useClubStats(range.from, range.to)

  return (
    <div className="stats-view st-body st-club">
      <div className="panel st-filters">
        <div className="field st-period">
          <span className="field-label" id="club-periodo">Periodo de altas, compras y puntos</span>
          <div className="st-segmented" role="group" aria-labelledby="club-periodo">
            {RANGES.map(r => (
              <button key={r.days} type="button" aria-pressed={days === r.days} onClick={() => setDays(r.days)}>{r.label}</button>
            ))}
          </div>
        </div>
      </div>
      <StateView loading={stats.isPending} error={stats.error} skeleton="cards" onRetry={() => void stats.refetch()}>
        {stats.data && <ClubBody club={stats.data} refreshing={stats.isFetching} />}
      </StateView>
    </div>
  )
}

function ClubBody({ club, refreshing }: { club: ClubStatsModel; refreshing: boolean }) {
  const split = memberSplit(club.sales)
  const allSales = split.members.sales + split.others.sales
  const diff = change(split.members.average, split.others.average)
  const maxLevel = Math.max(0, ...club.levels.map(l => l.members))
  const redeemedShare = ratio(club.points.redeemed, club.points.earned)

  return (
    <div className={refreshing ? 'st-body st-refreshing' : 'st-body'} aria-busy={refreshing}>
      <div className="st-kpis">
        <Kpi tone="butter" Icon={Crown} label="Socios" value={formatCount(club.members)}
          hint={club.newMembers ? `+${formatCount(club.newMembers)} nuevos en el periodo` : 'Sin altas en el periodo'} />
        <Kpi tone="blue" Icon={ShoppingBag} label="Socios que compraron" value={formatCount(club.activeMembers)}
          hint={club.members ? `${formatPercent(ratio(club.activeMembers, club.members))} de los socios` : undefined} />
        <Kpi tone="mint" Icon={CalendarHeart} label="Visitas promedio" value={club.averageVisits.toLocaleString('es-MX', { maximumFractionDigits: 1 })}
          hint="Por socio, en el semestre en curso" />
        <Kpi tone="peach" Icon={Hourglass} label="Puntos por vencer" value={formatCount(club.points.expiring)}
          hint={`En los próximos 30 días · ${formatCount(club.points.expiringMembers)} ${club.points.expiringMembers === 1 ? 'socio' : 'socios'}`} />
      </div>

      <div className="st-grid">
        <Panel Icon={Layers} title="Socios por nivel" note="Según sus visitas del semestre">
          {club.levels.length === 0 ? <Empty>No hay niveles del Club configurados.</Empty> : (
            <ul className="st-levels" role="list">
              {club.levels.map((l, i) => (
                <li key={l.id} className="st-level">
                  <span><strong>{l.name}</strong><br /><small>{l.maxVisits === null ? `${l.minVisits} visitas o más` : `${l.minVisits} a ${l.maxVisits} visitas`}</small></span>
                  <span className="num">{formatCount(l.members)}<br /><small>{formatPercent(ratio(l.members, club.members))}</small></span>
                  <Meter value={l.members} max={maxLevel} label={`${formatCount(l.members)} socios`} />
                  {i < club.levels.length - 1 && (
                    <span className="st-level-near">
                      {l.nearNext
                        ? <><b>{formatCount(l.nearNext)}</b> {l.nearNext === 1 ? 'está' : 'están'} a 1 o 2 visitas de subir a {club.levels[i + 1]!.name}.</>
                        : `Nadie está a punto de subir a ${club.levels[i + 1]!.name}.`}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel Icon={Users} title="Socios contra el resto" note="Ventas pagadas del periodo">
          {allSales === 0 ? <Empty>Sin ventas en este periodo.</Empty> : (
            <>
              <div className="st-compare">
                {[{ key: 'members', label: 'Socios', ...split.members }, { key: 'others', label: 'No socios', ...split.others }].map(row => (
                  <div key={row.key} className={`st-compare-col st-compare-${row.key}`}>
                    <span className="st-compare-label">{row.label}</span>
                    <strong>{formatMoney(row.average)}</strong>
                    <span className="muted">venta promedio</span>
                    <span className="st-compare-share">
                      {formatPercent(ratio(row.sales, allSales))} de las ventas<br />
                      {row.ticketsPerSale.toLocaleString('es-MX', { maximumFractionDigits: 1 })} boletos por compra
                    </span>
                  </div>
                ))}
              </div>
              {split.members.sales > 0 && diff !== null && (
                <p className="st-note">
                  {Math.abs(diff) < 0.01
                    ? 'Socios y no socios gastan lo mismo por compra.'
                    : <>Los socios gastan <strong>{formatPercent(Math.abs(diff))} {diff > 0 ? 'más' : 'menos'}</strong> por compra que los no socios.</>}
                </p>
              )}
            </>
          )}
        </Panel>
      </div>

      <div className="st-grid st-grid-3">
        <Panel Icon={Coins} title="Puntos" note="Saldo de hoy y movimientos del periodo">
          <dl className="st-figures">
            <div><dt>Saldo en las cuentas</dt><dd>{formatCount(club.points.balance)}</dd></div>
            <div><dt>Ganados en el periodo</dt><dd>{formatCount(club.points.earned)}</dd></div>
            <div>
              <dt>Canjeados en el periodo</dt>
              <dd>{formatCount(club.points.redeemed)}{redeemedShare !== null && <small>{formatPercent(redeemedShare)} de lo ganado</small>}</dd>
            </div>
          </dl>
        </Panel>
        <Panel Icon={Cake} title="Edades" note="Socios por rango de edad">
          <Counts items={club.ages} total={club.members} />
        </Panel>
        <Panel Icon={PersonStanding} title="Género" note="Como lo registró el socio">
          <Counts items={club.genders} total={club.members} />
        </Panel>
      </div>
    </div>
  )
}

function Counts({ items, total }: { items: NamedCount[]; total: number }) {
  if (!items.length || !total) return <Empty>Todavía no hay socios.</Empty>
  const max = Math.max(...items.map(i => i.count))
  return (
    <ul className="st-bars" role="list">
      {items.map(item => (
        <BarRow key={item.name} name={item.name} value={item.count} max={max} figure={formatCount(item.count)}
          share={formatPercent(ratio(item.count, total))} label={`${formatCount(item.count)} socios`} />
      ))}
    </ul>
  )
}
