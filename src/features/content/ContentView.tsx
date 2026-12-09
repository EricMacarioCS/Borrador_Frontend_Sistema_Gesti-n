/**
 * Banners del carrusel del sitio web (tablas `banner_promo` y `banner_promo_complejo`). Solo el administrador
 * de la cadena los modifica. Casos de uso con los menos pasos: publicar un banner (un formulario con vista previa),
 * pausarlo o volver a publicarlo (un clic y confirmar) y eliminarlo (un clic y confirmar).
 */
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, ExternalLink, Pause, Pencil, Play, Plus, TicketPercent, Trash2 } from 'lucide-react'
import BannerDialog from './BannerDialog'
import BannerPreview from './BannerPreview'
import CardCarousel from '@/shared/ui/CardCarousel'
import { keys, useBanners, usePromotions } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { Banner } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import ActionButton from '@/shared/ui/ActionButton'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { formatDate } from '@/shared/lib/datetime'
import './ContentView.css'

type Status = 'live' | 'scheduled' | 'paused' | 'ended'
const STATUS: Record<Status, string> = { live: 'Publicados', scheduled: 'Programados', paused: 'Pausados', ended: 'Terminados' }

export default function ContentView() {
  const store = useSession()
  const { content } = useServices()
  const queryClient = useQueryClient()
  const banners = useBanners()
  const promotions = usePromotions()
  const promotionName = (id: string) => `Promoción: ${promotions.data?.find(p => p.id === id)?.name ?? '…'}`
  const [filter, setFilter] = useState<Status>('live')
  const [dialog, setDialog] = useState<{ banner: Banner | null } | null>(null)
  const today = store.today()
  const canEdit = store.chainAdmin

  const status = (b: Banner): Status => b.endsOn && b.endsOn < today ? 'ended' : !b.active ? 'paused' : b.startsOn > today ? 'scheduled' : 'live'
  const all = banners.data ?? []
  const counts: Record<Status, number> = { live: 0, scheduled: 0, paused: 0, ended: 0 }
  for (const b of all) counts[status(b)]++
  const shown = all.filter(b => status(b) === filter).sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.title.localeCompare(b.title))

  // Dónde sale: «Toda la cadena», o los complejos por nombre (con más de dos, los primeros y cuántos más).
  const where = (b: Banner) => {
    if (b.appliesToAll) return 'Toda la cadena'
    const names = b.complexIds.map(id => store.complexName(id))
    if (names.length <= 2) return names.join(' y ')
    return `${names.slice(0, 2).join(', ')} y ${names.length - 2} más`
  }
  const when = (b: Banner) => {
    const s = status(b)
    if (s === 'scheduled') return `Desde el ${formatDate(b.startsOn, 'short')}`
    if (s === 'ended') return `Terminó el ${formatDate(b.endsOn!, 'short')}`
    return b.endsOn ? (b.endsOn === today ? 'Termina hoy' : `Hasta el ${formatDate(b.endsOn, 'short')}`) : 'Sin fecha de fin'
  }

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: keys.banners() })
    void queryClient.invalidateQueries({ queryKey: keys.activity() })
  }
  const toggle = useMutation({
    mutationFn: (b: Banner) => {
      const { id, version, ...input } = b
      return content.updateBanner(id, { ...input, active: !b.active, version })
    },
    onSuccess: saved => { refresh(); toast(saved.active ? `${saved.title} se publicó.` : `${saved.title} quedó en pausa.`) },
    onError: toastError
  })
  const remove = useMutation({
    mutationFn: (b: Banner) => content.removeBanner(b.id, b.version),
    onSuccess: () => { refresh(); toast('Banner eliminado.') },
    onError: toastError
  })

  async function askToggle(b: Banner) {
    const ok = !b.active || await confirmAction({
      title: 'Pausar el banner',
      text: `${b.title} deja de mostrarse en el sitio web (${where(b).toLowerCase()}) hasta que lo vuelvas a publicar. ¿Seguro?`,
      confirmLabel: 'Sí, pausar'
    })
    if (ok) toggle.mutate(b)
  }
  async function askDelete(b: Banner) {
    const ok = await confirmAction({
      title: 'Eliminar el banner',
      text: `${b.title} se quita del sitio web y no se puede recuperar. Si solo quieres ocultarlo un tiempo, mejor páusalo. ¿Seguro?`,
      confirmLabel: 'Sí, eliminar', danger: true
    })
    if (ok) remove.mutate(b)
  }

  const busy = toggle.isPending || remove.isPending

  return (
    <section className="content-view">
      <div className="page-head">
        <div>
          <p className="eyebrow">Cartelera</p>
          <h1>Banners</h1>
        </div>
        {canEdit && (
          <div className="page-actions">
            <ActionButton label="Nuevo banner" icon={<Plus size={17} />} onClick={() => setDialog({ banner: null })} />
          </div>
        )}
      </div>

      {!canEdit && <p className="notice small ban-spaced">Los banners son de toda la cadena: solo el administrador los modifica.</p>}

      <div className="ban-filters" role="group" aria-label="Filtrar por estado">
        {(Object.keys(STATUS) as Status[]).map(key => (
          <button key={key} type="button" className="chip" aria-pressed={filter === key} onClick={() => setFilter(key)}>
            {filter === key && <Check size={14} aria-hidden="true" />}{STATUS[key]} <span>{counts[key]}</span>
          </button>
        ))}
      </div>

      <StateView loading={banners.isPending} error={banners.error} skeleton="cards" onRetry={() => void banners.refetch()}
        empty={!shown.length} emptyTitle={`Sin banners ${STATUS[filter].toLowerCase()}`}
        emptyText={filter === 'live' && canEdit ? 'Crea uno con «Nuevo banner».' : undefined}>
        <div className="card-groups" style={{ ['--group-col' as string]: '340px' }}>
        {[...new Set(shown.map(where))].sort((x, y) => Number(y === 'Toda la cadena') - Number(x === 'Toda la cadena') || x.localeCompare(y, 'es')).map(place => {
          const group = shown.filter(b => where(b) === place)
          return (
            <section key={place} className={group.length > 1 ? 'ban-group is-group' : 'ban-group'} aria-label={place}>
              <h2 className="group-title">{place} <span>{group.length}</span></h2>
              <CardCarousel label={`Banners de ${place}`} itemWidth={340}>
          {group.map(b => {
            const selected = dialog?.banner?.id === b.id
            return (
              <article key={b.id} className={`panel ban-card ban-card-${status(b)}${selected ? ' ban-card-selected' : ''}`} aria-current={selected || undefined}>
                <BannerPreview title={b.title} imageUrl={b.imageUrl} />
                <div className="ban-card-body">
                  <h3>{b.title}</h3>
                  <p className="ban-meta">{where(b)} · <strong>{when(b)}</strong></p>
                  {b.promotionId
                    ? <p className="ban-link is-promotion"><TicketPercent size={13} aria-hidden="true" /> {promotionName(b.promotionId)}</p>
                    : <p className="ban-link"><ExternalLink size={13} aria-hidden="true" /> {b.targetUrl}</p>}
                </div>
                {canEdit && (
                  <div className="ban-card-actions">
                    <button type="button" className="btn btn-secondary btn-small" aria-label={`Editar ${b.title}`} onClick={() => setDialog({ banner: b })}><Pencil size={14} /> Editar</button>
                    {status(b) !== 'ended' && (
                      <button type="button" className="btn btn-ghost btn-small" disabled={busy} aria-label={`${b.active ? 'Pausar' : 'Publicar'} ${b.title}`} onClick={() => void askToggle(b)}>
                        {b.active ? <><Pause size={14} /> Pausar</> : <><Play size={14} /> Publicar</>}
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost btn-small ban-delete" disabled={busy} aria-label={`Eliminar ${b.title}`} onClick={() => void askDelete(b)}><Trash2 size={14} /> Eliminar</button>
                  </div>
                )}
              </article>
            )
          })}
              </CardCarousel>
            </section>
          )
        })}
        </div>
      </StateView>

      <BannerDialog open={!!dialog} banner={dialog?.banner ?? null} onClose={() => setDialog(null)} />
    </section>
  )
}
