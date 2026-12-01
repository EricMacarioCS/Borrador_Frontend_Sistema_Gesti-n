import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import BannerDialog from './BannerDialog'
import { keys, useBanners } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { Banner } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { formatDate } from '@/shared/lib/datetime'

/** Banners del sitio web: tablas `banner_promo` y `banner_promo_complejo`. */
export default function ContentView() {
  const store = useSession()
  const { content } = useServices()
  const queryClient = useQueryClient()
  const banners = useBanners()

  const [bannerDialog, setBannerDialog] = useState<{ banner: Banner | null } | null>(null)
  const bannerState = (b: Banner) => !b.active ? { label: 'Inactivo', tone: 'muted' }
    : b.endsOn && b.endsOn < store.today() ? { label: 'Vencido', tone: 'muted' }
      : b.startsOn > store.today() ? { label: 'Programado', tone: 'info' } : { label: 'Publicado', tone: 'success' }
  const removeBanner = useMutation({
    mutationFn: (b: Banner) => content.removeBanner(b.id, b.version),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.banners() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast('Banner eliminado.')
    },
    onError: toastError
  })
  async function deleteBanner(b: Banner) {
    if (await confirmAction({ title: `Eliminar ${b.title}`, text: 'Se quitará del sitio web.', confirmLabel: 'Eliminar', danger: true })) removeBanner.mutate(b)
  }

  return (
    <section className="content-view">
      <div className="page-head">
        <div>
          <h1>Banners</h1>
          <p>Banners que el sitio público muestra en toda la cadena o en complejos específicos.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setBannerDialog({ banner: null })}><Plus size={16} /> Nuevo banner</button>
      </div>

      <StateView loading={banners.isPending} error={banners.error} empty={!banners.data?.length} skeleton="rows" emptyTitle="Sin banners" onRetry={() => void banners.refetch()}>
        <div className="panel table-wrap">
          <table className="data">
            <thead><tr><th>Banner</th><th>Enlace</th><th>Vigencia</th><th>Dónde</th><th>Estado</th><th className="actions-col"><span className="visually-hidden">Acciones</span></th></tr></thead>
            <tbody>
              {banners.data?.map(b => (
                <tr key={b.id}>
                  <td><span className="stack"><strong>{b.title}</strong><small>{b.imageUrl}</small></span></td>
                  <td>{b.targetUrl}</td>
                  <td>{formatDate(b.startsOn, 'short')} – {b.endsOn ? formatDate(b.endsOn, 'short') : 'sin fin'}</td>
                  <td>{b.appliesToAll ? 'Toda la cadena' : b.complexIds.map(store.complexName).join(', ')}</td>
                  <td><span className={`pill ${bannerState(b).tone}`}>{bannerState(b).label}</span></td>
                  <td className="actions-col">
                    <div className="row-actions">
                      <button type="button" className="action" aria-label={`Editar ${b.title}`} onClick={() => setBannerDialog({ banner: b })}><Pencil size={15} /> Editar</button>
                      <button type="button" className="action danger" aria-label={`Eliminar ${b.title}`} onClick={() => void deleteBanner(b)}><Trash2 size={15} /> Eliminar</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </StateView>

      <BannerDialog open={!!bannerDialog} banner={bannerDialog?.banner ?? null} onClose={() => setBannerDialog(null)} />
    </section>
  )
}
