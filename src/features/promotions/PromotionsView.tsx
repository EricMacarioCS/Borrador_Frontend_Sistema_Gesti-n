/**
 * Promociones y Club. Casos de uso (solo administrador de la cadena): crear y editar promociones (con vigencia,
 * complejos y reglas) y configurar los niveles del Club. Pensado para hacer cada tarea con los menos pasos:
 * la lista se filtra con un clic, y duplicar o terminar una promoción no requiere abrir el formulario.
 */
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CalendarX, Check, Copy, Pencil, Plus } from 'lucide-react'
import ClubLevels from './ClubLevels'
import PromotionDialog, { type PromotionDialogMode } from './PromotionDialog'
import { keys, useClubLevels, usePromotions } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import { PROMOTION_LABELS } from '@/domain/labels'
import CardCarousel from '@/shared/ui/CardCarousel'
import type { Promotion } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import ActionButton from '@/shared/ui/ActionButton'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { formatDate } from '@/shared/lib/datetime'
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
  const [tab, setTab] = useState<'promotions' | 'club'>('promotions')
  const [filter, setFilter] = useState<Status>('active')
  const [dialog, setDialog] = useState<PromotionDialogMode | null>(null)
  const today = store.today()
  const canEdit = store.chainAdmin

  const status = (p: Promotion): Status => p.validTo && p.validTo < today ? 'ended' : p.validFrom > today ? 'upcoming' : 'active'
  const all = promotions.data ?? []
  const counts = { active: 0, upcoming: 0, ended: 0 }
  for (const p of all) counts[status(p)]++
  const shown = all.filter(p => status(p) === filter).sort((a, b) => (a.validTo ?? '9999').localeCompare(b.validTo ?? '9999') || a.name.localeCompare(b.name))

  const levelName = (id: string | null) => id ? `Socios ${levels.data?.find(l => l.id === id)?.name ?? 'del Club'}` : 'Todo el público'
  const where = (p: Promotion) => p.appliesToAll ? 'Toda la cadena' : p.complexIds.length === 1 ? store.complexName(p.complexIds[0]!) : `${p.complexIds.length} complejos`
  const when = (p: Promotion) => {
    const s = status(p)
    if (s === 'upcoming') return `Empieza el ${formatDate(p.validFrom, 'short')}`
    if (s === 'ended') return `Terminó el ${formatDate(p.validTo!, 'short')}`
    return p.validTo ? (p.validTo === today ? 'Termina hoy' : `Hasta el ${formatDate(p.validTo, 'short')}`) : 'Sin fecha de fin'
  }

  const endToday = useMutation({
    mutationFn: (p: Promotion) => {
      const { id, version, ...input } = p
      return port.update(id, { ...input, validTo: today, version })
    },
    onSuccess: saved => {
      void queryClient.invalidateQueries({ queryKey: keys.promotions() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(`${saved.name} termina hoy.`)
    },
    onError: toastError
  })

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
          <h1>{tab === 'promotions' ? 'Promociones' : 'Niveles del Club'}</h1>
        </div>
        {tab === 'promotions' && canEdit && (
          <div className="page-actions">
            <ActionButton label="Nueva promoción" icon={<Plus size={17} />} onClick={() => setDialog({ promotion: null })} />
          </div>
        )}
      </div>

      <div className="tabs" role="tablist" aria-label="Secciones">
        <button type="button" role="tab" aria-selected={tab === 'promotions'} onClick={() => setTab('promotions')}>Promociones</button>
        <button type="button" role="tab" aria-selected={tab === 'club'} onClick={() => setTab('club')}>Niveles del Club</button>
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
                <section key={kind} className={group.length > 1 ? 'pro-group is-group' : 'pro-group'} aria-label={PROMOTION_LABELS[kind]}>
                  <h2 className="group-title">{PROMOTION_LABELS[kind]} <span>{group.length}</span></h2>
                  <CardCarousel label={`Promociones ${PROMOTION_LABELS[kind]}`} itemWidth={360}>
              {group.map(p => (
                <article key={p.id} className={`panel pro-card pro-card-${status(p)}${dialog?.promotion?.id === p.id ? ' pro-card-selected' : ''}`} aria-current={dialog?.promotion?.id === p.id || undefined}>
                  <span className="pro-kind">{PROMOTION_LABELS[p.kind]}</span>
                  <div className="pro-card-copy">
                    <h3>{p.name}</h3>
                    <p>{p.description}</p>
                    <p className="pro-meta">{where(p)} · {levelName(p.clubLevelId)} · <strong>{when(p)}</strong></p>
                  </div>
                  {canEdit && (
                    <div className="pro-card-actions">
                      <button type="button" className="btn btn-secondary btn-small" aria-label={`Editar ${p.name}`} onClick={() => setDialog({ promotion: p })}><Pencil size={14} /> Editar</button>
                      <button type="button" className="btn btn-ghost btn-small" aria-label={`Duplicar ${p.name}`} onClick={() => setDialog({ promotion: p, copy: true })}><Copy size={14} /> Duplicar</button>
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
      ) : <ClubLevels />}

      <PromotionDialog mode={dialog} onClose={() => setDialog(null)} />
    </section>
  )
}
