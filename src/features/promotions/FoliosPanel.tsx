/**
 * Folios (cupones) de las promociones que piden uno. Se filtran por promoción, estado o código; se dan de alta uno o
 * varios; se cambia su vencimiento o sus usos, o se cancelan. Los comprobantes de compra de la página web no aparecen.
 * Los usos los suma la página web al cobrar: aquí solo se ven.
 */
import { useDeferredValue, useId, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Ban, CalendarClock, Plus, Search, TicketCheck } from 'lucide-react'
import FolioDialog, { FOLIO_KINDS, FOLIO_USES } from './FolioDialog'
import { keys, useFolios, usePromotions } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { Folio, FolioStatus } from '@/domain/models'
import BaseDialog from '@/shared/ui/BaseDialog'
import StateView from '@/shared/ui/StateView'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { formatDate } from '@/shared/lib/datetime'

const STATUSES: { value: FolioStatus | ''; label: string }[] = [
  { value: 'active', label: 'Activos' }, { value: 'used', label: 'Usados' }, { value: 'expired', label: 'Vencidos' }, { value: '', label: 'Todos' }
]
const STATUS_LABEL: Record<FolioStatus, string> = { active: 'Activo', used: 'Usado', expired: 'Vencido' }

export default function FoliosPanel({ canEdit }: { canEdit: boolean }) {
  const store = useSession()
  const { promotions: port } = useServices()
  const queryClient = useQueryClient()
  const promotions = usePromotions()
  const [promotionId, setPromotionId] = useState('')
  const [status, setStatus] = useState<FolioStatus | ''>('active')
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search.trim().toUpperCase())
  const folios = useFolios({ promotionId: promotionId || undefined, status: status || undefined, search: deferredSearch || undefined })
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Folio | null>(null)
  const today = store.today()
  const needsFolio = (promotions.data ?? []).filter(p => p.rules.requiresCode && (!p.validTo || p.validTo >= today))

  const cancel = useMutation({
    mutationFn: (f: Folio) => port.cancelFolio(f.id, f.version),
    onSuccess: f => {
      void queryClient.invalidateQueries({ queryKey: keys.folios() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(`Folio ${f.code} cancelado.`)
    },
    onError: toastError
  })
  async function askCancel(f: Folio) {
    const ok = await confirmAction({
      title: `Cancelar el folio ${f.code}`,
      text: 'Ya no se podrá usar al cobrar. Queda como vencido (la base no tiene un estado «cancelado») y no se puede reactivar.',
      confirmLabel: 'Sí, cancelar', danger: true
    })
    if (ok) cancel.mutate(f)
  }

  const list = folios.data
  return (
    <>
      <div className="fol-toolbar">
        <select aria-label="Promoción" className="select fol-filter" value={promotionId} onChange={e => setPromotionId(e.target.value)}>
          <option value="">Todas las promociones</option>
          {[...(promotions.data ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'es')).map(p => <option key={p.id} value={p.id}>{p.name}{p.rules.requiresCode ? ' · pide folio' : ''}</option>)}
        </select>
        <div className="fol-segmented" role="radiogroup" aria-label="Estado">
          {STATUSES.map(s => <button key={s.label} type="button" role="radio" aria-checked={status === s.value} onClick={() => setStatus(s.value)}>{s.label}</button>)}
        </div>
        <label className="fol-search">
          <Search size={16} aria-hidden="true" />
          <span className="visually-hidden">Buscar por código</span>
          <input className="input" value={search} placeholder="Buscar código" onChange={e => setSearch(e.target.value)} />
        </label>
        {canEdit && <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={16} /> Dar de alta</button>}
      </div>

      {needsFolio.length > 0 && (
        <p className="notice small fol-spaced">
          Piden folio: {needsFolio.map(p => p.name).join(', ')}. Solo se aplican al cobrar si el cliente captura uno válido.
        </p>
      )}

      <StateView loading={folios.isPending} error={folios.error} skeleton="rows" onRetry={() => void folios.refetch()}
        empty={!list?.items.length} emptyTitle={search || promotionId || status ? 'Ningún folio coincide' : 'Todavía no hay folios'}
        emptyText={canEdit ? 'Da de alta folios para las promociones que piden uno.' : undefined}>
        {list && (
          <div className="panel">
            <div className="table-wrap">
              <table className="data fol-table">
                <thead>
                  <tr><th>Código</th><th>Promoción</th><th>Tipo</th><th className="num">Usos</th><th>Vence</th><th>Estado</th>{canEdit && <th className="actions-col"><span className="visually-hidden">Acciones</span></th>}</tr>
                </thead>
                <tbody>
                  {list.items.map(f => (
                    <tr key={f.id} className={f.status === 'active' ? undefined : 'is-off'}>
                      <td><code className="fol-code">{f.code}</code></td>
                      <td>{f.promotionName ?? '—'}</td>
                      <td>{FOLIO_KINDS.find(k => k.value === f.kind)?.label ?? f.kind}<small className="fol-sub">{FOLIO_USES.find(u => u.value === f.use)?.label}</small></td>
                      <td className="num">{f.uses} / {f.maxUses ?? '∞'}</td>
                      <td>{f.expiresOn ? formatDate(f.expiresOn, 'short') : 'Sin fecha'}</td>
                      <td><span className={`fol-status is-${f.status}`}>{STATUS_LABEL[f.status]}</span></td>
                      {canEdit && (
                        <td className="actions-col">
                          {f.status !== 'expired' && (
                            <div className="row-actions">
                              <button type="button" className="action" aria-label={`Cambiar el folio ${f.code}`} onClick={() => setEditing(f)}><CalendarClock size={15} /> {f.status === 'used' ? 'Dar más usos' : 'Cambiar'}</button>
                              {f.status === 'active' && <button type="button" className="action danger" aria-label={`Cancelar el folio ${f.code}`} disabled={cancel.isPending} onClick={() => void askCancel(f)}><Ban size={15} /> Cancelar</button>}
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {list.total > list.shown && <p className="fol-more">Se muestran {list.shown} de {list.total}. Filtra por promoción o busca un código para ver los demás.</p>}
          </div>
        )}
      </StateView>

      <FolioDialog open={creating} promotions={promotions.data ?? []} initialPromotionId={promotionId || null} onClose={() => setCreating(false)} />
      <FolioEditDialog folio={editing} onClose={() => setEditing(null)} />
    </>
  )
}

/** Cambiar vencimiento o usos de un folio activo o usado; los usos no bajan de los que ya tiene. Con más usos, un usado vuelve a activo. */
function FolioEditDialog({ folio, onClose }: { folio: Folio | null; onClose: () => void }) {
  const store = useSession()
  const { promotions: port } = useServices()
  const queryClient = useQueryClient()
  const id = useId()
  const [expiresOn, setExpiresOn] = useState('')
  const [maxUses, setMaxUses] = useState('')
  const [unlimited, setUnlimited] = useState(false)
  const [seen, setSeen] = useState<Folio | null>(null)
  if (folio !== seen) {
    setSeen(folio)
    if (folio) { setExpiresOn(folio.expiresOn ?? ''); setMaxUses(String(folio.maxUses ?? '')); setUnlimited(folio.maxUses === null) }
  }
  const uses = Number.parseInt(maxUses, 10)
  const problem = !folio ? null
    : !unlimited && !(uses >= 1) ? 'Los usos van de 1 en adelante, o marca «Ilimitados».'
      : !unlimited && uses < folio.uses ? `Ya se usó ${folio.uses} ${folio.uses === 1 ? 'vez' : 'veces'}: el máximo no puede ser menor.`
        : expiresOn && expiresOn < store.today() ? 'El vencimiento ya pasó.' : null

  const save = useMutation({
    mutationFn: () => port.updateFolio(folio!.id, { version: folio!.version, expiresOn: expiresOn || null, maxUses: unlimited ? null : uses }),
    onSuccess: f => {
      void queryClient.invalidateQueries({ queryKey: keys.folios() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(`Folio ${f.code} actualizado.`)
      onClose()
    },
    onError: toastError
  })

  return (
    <BaseDialog open={!!folio} label={folio ? `Folio ${folio.code}` : 'Folio'} eyebrow="Folios" size="small" onClose={onClose}
      footer={<>
        {problem && <p className="field-error fol-footer-problem" role="status">{problem}</p>}
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn btn-primary" disabled={!!problem || save.isPending} onClick={() => save.mutate()}><TicketCheck size={16} /> Guardar</button>
      </>}>
      {folio && (
        <div className="fol-form">
          <p className="muted small">
            De {folio.promotionName}. Se ha usado {folio.uses} {folio.uses === 1 ? 'vez' : 'veces'}.
            {folio.status === 'used' && ' Ya llegó a su máximo: súbelo para que se pueda volver a usar.'}
          </p>
          <div className="field">
            <label htmlFor={`${id}-expires`}>Vence</label>
            <input id={`${id}-expires`} type="date" className="input" min={store.today()} value={expiresOn} onChange={e => setExpiresOn(e.target.value)} />
            <p className="field-hint">Déjalo vacío para que valga mientras la promoción esté vigente.</p>
          </div>
          <div className="field">
            <label htmlFor={`${id}-uses`}>Usos máximos</label>
            <input id={`${id}-uses`} type="number" className="input" min={Math.max(1, folio.uses)} disabled={unlimited} value={unlimited ? '' : maxUses}
              placeholder={unlimited ? 'Ilimitados' : ''} onChange={e => setMaxUses(e.target.value)} />
            <label className="check fol-check"><input type="checkbox" checked={unlimited} onChange={e => setUnlimited(e.target.checked)} /> Ilimitados</label>
          </div>
        </div>
      )}
    </BaseDialog>
  )
}
