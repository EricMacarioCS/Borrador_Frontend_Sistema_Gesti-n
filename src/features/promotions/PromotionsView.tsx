/**
 * Promociones y Club. Casos de uso (solo administrador de la cadena): crear y editar promociones (con vigencia,
 * complejos y reglas que la página web aplica al cobro) y configurar los niveles del Club. Pensado para hacer cada
 * tarea con los menos pasos: la lista se filtra con un clic, y duplicar, pausar o terminar no requiere el formulario.
 */
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CalendarX, Check, Copy, Info, Pause, Pencil, Play, Plus } from 'lucide-react'
import ClubLevels from './ClubLevels'
import ClubStats from './ClubStats'
import FoliosPanel from './FoliosPanel'
import PromotionDialog, { type PromotionDialogMode } from './PromotionDialog'
import { keys, useClubLevels, usePromotionKinds, usePromotions } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import { benefitText, conditionsText } from '@/domain/promotionRules'
import CardCarousel from '@/shared/ui/CardCarousel'
import type { Promotion } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import ActionButton from '@/shared/ui/ActionButton'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { formatDate } from '@/shared/lib/datetime'
import { formatMoney } from '@/shared/lib/money'
import './PromotionsView.css'

type Status = 'active' | 'upcoming' | 'ended'
const STATUS: Record<Status, { label: string; tone: string }> = {
  active: { label: 'Vigentes', tone: 'success' },
  upcoming: { label: 'Próximas', tone: 'info' },
  ended: { label: 'Terminadas', tone: 'muted' }
}

export default function PromotionsView() {
  const store = useSession()
  const { promotions: port } = useServices()
  const queryClient = useQueryClient()
  const promotions = usePromotions()
  const levels = useClubLevels()
  const kinds = usePromotionKinds()
  const kindName = (code: string) => kinds.data?.find(k => k.code === code)?.name ?? code
  const ruleCtx = {
    roomTypeName: (code: string) => store.reference?.roomTypes.find(t => t.code === code)?.name ?? code,
    projectionName: (code: string) => store.reference?.projections.find(p => p.code === code)?.name ?? code,
    productName: () => 'un producto', formatMoney
  }
  const [tab, setTab] = useState<'promotions' | 'folios' | 'club' | 'club-stats'>('promotions')
  const [filter, setFilter] = useState<Status>('active')
  const [dialog, setDialog] = useState<PromotionDialogMode | null>(null)
  const today = store.today()
  const canEdit = store.chainAdmin

  const status = (p: Promotion): Status => p.validTo && p.validTo < today ? 'ended' : p.validFrom > today ? 'upcoming' : 'active'
  const all = promotions.data ?? []
  const counts = { active: 0, upcoming: 0, ended: 0 }
  for (const p of all) counts[status(p)]++
  const shown = all.filter(p => status(p) === filter).sort((a, b) => (a.validTo ?? '9999').localeCompare(b.validTo ?? '9999') || a.name.localeCompare(b.name))

  const levelName = (id: string | null) => id ? `Socios ${levels.data?.find(l => l.id === id)?.name ?? 'del Club'} o superior` : 'Todo el público'
  const where = (p: Promotion) => p.appliesToAll ? 'Toda la cadena' : p.complexIds.length === 1 ? store.complexName(p.complexIds[0]!) : `${p.complexIds.length} complejos`
  const when = (p: Promotion) => {
    const s = status(p)
    if (s === 'upcoming') return `Empieza el ${formatDate(p.validFrom, 'short')}`
    if (s === 'ended') return `Terminó el ${formatDate(p.validTo!, 'short')}`
    return p.validTo ? (p.validTo === today ? 'Termina hoy' : `Hasta el ${formatDate(p.validTo, 'short')}`) : 'Sin fecha de fin'
  }

  const endToday = useMutation({
    mutationFn: (p: Promotion) => {
      const { id, version, active: _active, ...input } = p
      return port.update(id, { ...input, validTo: today, version })
    },
    onSuccess: saved => {
      void queryClient.invalidateQueries({ queryKey: keys.promotions() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(`${saved.name} termina hoy.`)
    },
    onError: toastError
  })

  const pause = useMutation({
    mutationFn: (p: Promotion) => port.setActive(p.id, !p.active, p.version),
    onSuccess: saved => {
      void queryClient.invalidateQueries({ queryKey: keys.promotions() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(saved.active ? `${saved.name} se reanudó.` : `${saved.name} quedó en pausa.`)
    },
    onError: toastError
  })

  async function askPause(p: Promotion) {
    if (!p.active) return pause.mutate(p)
    const ok = await confirmAction({
      title: 'Pausar la promoción',
      text: `${p.name} deja de mostrarse y de aplicarse al cobrar hasta que la reanudes. Su vigencia no cambia.`,
      confirmLabel: 'Sí, pausar'
    })
    if (ok) pause.mutate(p)
  }

  async function askEnd(p: Promotion) {
    const ok = await confirmAction({
      title: 'Terminar la promoción',
      text: `${p.name} deja de mostrarse en el sitio web después de hoy (${where(p).toLowerCase()}). Las ventas que ya la usaron no cambian. ¿Seguro?`,
      confirmLabel: 'Sí, termina hoy', danger: true
    })
    if (ok) endToday.mutate(p)
  }

  return (
    <section className="promotions-view">
      <div className="page-head">
        <div>
          <p className="eyebrow">Comercial</p>
          <h1>{tab === 'promotions' ? 'Promociones' : tab === 'folios' ? 'Folios' : tab === 'club' ? 'Niveles del Club' : 'Estadísticas del Club'}</h1>
        </div>
        {tab === 'promotions' && canEdit && (
          <div className="page-actions">
            <ActionButton label="Nueva promoción" icon={<Plus size={17} />} onClick={() => setDialog({ promotion: null })} />
          </div>
        )}
      </div>

      <div className="tabs" role="tablist" aria-label="Secciones">
        <button type="button" role="tab" aria-selected={tab === 'promotions'} onClick={() => setTab('promotions')}>Promociones</button>
        <button type="button" role="tab" aria-selected={tab === 'folios'} onClick={() => setTab('folios')}>Folios</button>
        <button type="button" role="tab" aria-selected={tab === 'club'} onClick={() => setTab('club')}>Niveles del Club</button>
        {canEdit && <button type="button" role="tab" aria-selected={tab === 'club-stats'} onClick={() => setTab('club-stats')}>Estadísticas del Club</button>}
      </div>

      {!canEdit && <p className="notice small pro-spaced">Las promociones y el Club son de toda la cadena: solo el administrador los modifica.</p>}

      {tab === 'promotions' ? (
        <>
          <div className="pro-filters" role="group" aria-label="Filtrar por vigencia">
            {(Object.keys(STATUS) as Status[]).map(key => (
              <button key={key} type="button" className="chip" aria-pressed={filter === key} onClick={() => setFilter(key)}>
                {filter === key && <Check size={14} aria-hidden="true" />}{STATUS[key].label} <span>{counts[key]}</span>
              </button>
            ))}
          </div>
          <StateView loading={promotions.isPending} error={promotions.error} skeleton="cards" onRetry={() => void promotions.refetch()}
            empty={!shown.length} emptyTitle={`Sin promociones ${STATUS[filter].label.toLowerCase()}`}
            emptyText={filter === 'active' && canEdit ? 'Crea una con «Nueva promoción» o duplica una terminada.' : undefined}>
            <div className="card-groups">
            {[...new Set(shown.map(p => p.kind))].map(kind => {
              const group = shown.filter(p => p.kind === kind)
              return (
                <section key={kind} className={group.length > 1 ? 'pro-group is-group' : 'pro-group'} aria-label={kindName(kind)}>
                  <h2 className="group-title">{kindName(kind)} <span>{group.length}</span></h2>
                  <CardCarousel label={`Promociones ${kindName(kind)}`} itemWidth={360}>
              {group.map(p => (
                <article key={p.id} className={`panel pro-card pro-card-${status(p)}${p.active ? '' : ' pro-card-paused'}${dialog?.promotion?.id === p.id ? ' pro-card-selected' : ''}`} aria-current={dialog?.promotion?.id === p.id || undefined}>
                  <span className="pro-kind">{kindName(p.kind)}</span>
                  <div className="pro-card-copy">
                    <div className="pro-badges">
                      {!p.active && <span className="pro-badge is-paused"><Pause size={12} aria-hidden="true" />En pausa</span>}
                      {p.rules.benefit === null
                        ? <span className="pro-badge is-info" title="Se muestra en el sitio, pero no descuenta al cobrar"><Info size={12} aria-hidden="true" />Solo informativa</span>
                        : <span className="pro-badge is-benefit">{benefitText(p.rules, ruleCtx)}</span>}
                    </div>
                    <h3>{p.name}</h3>
                    <p>{p.description}</p>
                    {p.rules.benefit !== null && <p className="pro-rules">{conditionsText(p.rules, ruleCtx).slice(0, -1).join(' · ')}</p>}
                    <p className="pro-meta">{where(p)} · {levelName(p.clubLevelId)} · <strong>{when(p)}</strong></p>
                  </div>
                  {canEdit && (
                    <div className="pro-card-actions">
                      <button type="button" className="btn btn-secondary btn-small" aria-label={`Editar ${p.name}`} onClick={() => setDialog({ promotion: p })}><Pencil size={14} /> Editar</button>
                      <button type="button" className="btn btn-ghost btn-small" aria-label={`Duplicar ${p.name}`} onClick={() => setDialog({ promotion: p, copy: true })}><Copy size={14} /> Duplicar</button>
                      {status(p) !== 'ended' && (
                        <button type="button" className="btn btn-ghost btn-small" aria-label={`${p.active ? 'Pausar' : 'Reanudar'} ${p.name}`} disabled={pause.isPending}
                          onClick={() => void askPause(p)}>
                          {p.active ? <><Pause size={14} /> Pausar</> : <><Play size={14} /> Reanudar</>}
                        </button>
                      )}
                      {status(p) === 'active' && p.validTo !== today && (
                        <button type="button" className="btn btn-ghost btn-small pro-end" aria-label={`Terminar hoy ${p.name}`} disabled={endToday.isPending} onClick={() => void askEnd(p)}>
                          <CalendarX size={14} /> Terminar hoy
                        </button>
                      )}
                    </div>
                  )}
                </article>
              ))}
                  </CardCarousel>
                </section>
              )
            })}
            </div>
          </StateView>
        </>
      ) : tab === 'folios' ? <FoliosPanel canEdit={canEdit} /> : tab === 'club' ? <ClubLevels /> : <ClubStats />}

      <PromotionDialog mode={dialog} onClose={() => setDialog(null)} />
    </section>
  )
}
