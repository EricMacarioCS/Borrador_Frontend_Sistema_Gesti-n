/** Precio, disponibilidad y opciones de un producto en un complejo (`detalle_catalogo`, `disponibilidad_modificador`). */
import { useId, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { PackageMinus, Save } from 'lucide-react'
import { keys } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { CatalogEntry, Product } from '@/domain/models'
import BaseDialog from '@/shared/ui/BaseDialog'
import ActionButton, { actionStatus, DONE_PAUSE_MS } from '@/shared/ui/ActionButton'
import MoneyInput from '@/shared/ui/MoneyInput'
import { useDraft } from '@/shared/hooks/draft'
import { toast, toastError } from '@/shared/hooks/feedback'
import { formatMoney } from '@/shared/lib/money'
import { STRUCTURE_LABELS } from '@/domain/labels'
import { ProductArt } from './ProductCards'
import { ruleLabel } from './ruleGroups'
import './CatalogEntryDialog.css'

interface Props { open: boolean; complexId: string; entry: CatalogEntry | null; candidates: Product[]; onClose: () => void; onRemove?: (entry: CatalogEntry) => void }
interface OptionSetting { optionId: string; active: boolean; extraCents: number | null }
interface Draft { productId: string; price: number | null; available: boolean; settings: OptionSetting[] }

export default function CatalogEntryDialog({ open, complexId, entry, candidates, onClose, onRemove }: Props) {
  const store = useSession()
  const { products } = useServices()
  const queryClient = useQueryClient()
  const id = useId()

  const productFor = (productId: string) => entry?.product ?? candidates.find(p => p.id === productId) ?? null
  const load = (productId: string): Draft => ({
    productId,
    price: entry?.priceCents ?? null,
    available: entry?.available ?? true,
    settings: (productFor(productId)?.rules.flatMap(rule => rule.options) ?? []).map(option => {
      const current = entry?.optionSettings.find(s => s.optionId === option.id)
      return { optionId: option.id, active: current?.active ?? true, extraCents: current?.extraCents ?? option.extraCents }
    })
  })
  const { draft, setDraft, dirty } = useDraft<Draft>(open, () => load(entry?.product.id ?? candidates[0]?.id ?? ''))

  const product = productFor(draft.productId)
  const setting = (optionId: string) => draft.settings.find(s => s.optionId === optionId)
  const updateSetting = (optionId: string, patch: Partial<OptionSetting>) =>
    setDraft(current => ({ ...current, settings: current.settings.map(s => (s.optionId === optionId ? { ...s, ...patch } : s)) }))
  const ruleProblem = product?.rules.find(rule =>
    rule.options.filter(option => setting(option.id)?.active).length < Math.max(rule.min, 1))
  const ruleProblemLabel = ruleProblem ? ruleLabel(ruleProblem) : null
  const valid = Boolean(product) && draft.price !== null && draft.price > 0 && draft.settings.every(s => s.extraCents !== null) && !ruleProblem

  const save = useMutation({
    mutationFn: () => products.saveCatalogEntry(complexId, product!.id, {
      version: entry?.version ?? null, priceCents: draft.price!, available: draft.available,
      optionSettings: draft.settings.map(s => ({ optionId: s.optionId, active: s.active, extraCents: s.extraCents ?? 0 }))
    }),
    onSuccess: saved => {
      void queryClient.invalidateQueries({ queryKey: keys.catalog(complexId) })
      void queryClient.invalidateQueries({ queryKey: keys.priceHistory(complexId) })
      void queryClient.invalidateQueries({ queryKey: keys.products() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(entry ? `${saved.product.name} se actualizó en ${store.complexName(complexId)}.` : `${saved.product.name} se agregó al menú de ${store.complexName(complexId)}.`)
      setTimeout(() => { onClose(); save.reset() }, DONE_PAUSE_MS)
    },
    onError: toastError
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    if (valid) save.mutate()
  }

  return (
    <BaseDialog open={open} label={entry ? 'Precio y opciones' : 'Agregar al menú'} eyebrow={store.complexName(complexId)} size="large" dirty={dirty} onClose={onClose}
      footer={<>
        {entry && onRemove && (
          <button type="button" className="btn btn-secondary dul-remove" onClick={() => onRemove(entry)}><PackageMinus size={16} /> Quitar del menú</button>
        )}
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <ActionButton type="submit" form={`${id}-form`} label="Guardar" pendingLabel="Guardando" doneLabel="Guardado" icon={<Save size={17} />} status={actionStatus(save)} disabled={!valid} />
      </>}>
      <form id={`${id}-form`} className="form-grid catalog-form" noValidate onSubmit={submit}>
        {!entry && (
          <div className="field full">
            <label htmlFor={`${id}-product`}>Producto de la cadena</label>
            <select id={`${id}-product`} value={draft.productId} onChange={e => setDraft(load(e.target.value))} className="select">
              {candidates.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name} · {candidate.category.name}</option>)}
            </select>
            {!candidates.length && <p className="field-hint">Todos los productos de la cadena ya están en este menú.</p>}
          </div>
        )}
        {product && (
          <div className="full dul-summary">
            <ProductArt product={product} className="small" />
            <div>
              <span className="dul-kicker">{product.category.name} · {STRUCTURE_LABELS[product.structure]}</span>
              <h3>{product.name}</h3>
              {product.description && <p>{product.description}</p>}
            </div>
          </div>
        )}
        <div className="field">
          <label htmlFor={`${id}-price`}>Precio en este complejo *</label>
          <MoneyInput id={`${id}-price`} value={draft.price} onChange={price => setDraft(current => ({ ...current, price }))} label="Precio en este complejo" invalid={draft.price !== null && draft.price <= 0} />
          {entry && <p className="field-hint">Actual: {formatMoney(entry.priceCents)}. Cada cambio queda en el historial de precios.</p>}
        </div>
        <div className="field">
          <span className="field-label">Venta en este complejo</span>
          <label className={`dul-available${draft.available ? ' on' : ''}`}>
            <input checked={draft.available} onChange={e => setDraft(current => ({ ...current, available: e.target.checked }))} type="checkbox" />
            <span><strong>{draft.available ? 'Disponible' : 'No disponible'}</strong><small>{draft.available ? 'Los clientes pueden pedirlo.' : 'Aparece como agotado en el sitio.'}</small></span>
          </label>
        </div>

        {!!product?.rules.length && (
          <>
            <h3 className="form-section">Opciones a la venta en este complejo</h3>
            <p className="full field-hint dul-hint">Desmarca lo que no se venda aquí (por ejemplo, un sabor que se acabó). El precio adicional se suma al del producto.</p>
            {product.rules.map(rule => {
              const all = rule.options.every(option => setting(option.id)?.active)
              const activeCount = rule.options.filter(option => setting(option.id)?.active).length
              return (
                <fieldset key={rule.id} className="full dul-rule">
                  <legend>
                    {ruleLabel(rule)}
                    <small>{!rule.min ? `opcional, hasta ${rule.max}` : rule.min === rule.max ? `obligatorio, elige ${rule.min}` : `obligatorio, elige de ${rule.min} a ${rule.max}`}</small>
                    <small>· {activeCount} de {rule.options.length} a la venta</small>
                    <button type="button" className="action" onClick={() => rule.options.forEach(option => updateSetting(option.id, { active: !all }))}>
                      {all ? 'Quitar todas' : 'Vender todas'}
                    </button>
                  </legend>
                  <div className="dul-options">
                    {rule.options.map(option => {
                      const current = setting(option.id)
                      const active = current?.active ?? false
                      return (
                        <div key={option.id} className={`dul-option${active ? ' checked' : ''}`}>
                          <label className="dul-option-name">
                            <input checked={active} onChange={e => updateSetting(option.id, { active: e.target.checked })} type="checkbox" />
                            <span>{option.name}{option.isDefault && <small> · predeterminada</small>}</span>
                          </label>
                          <div className="dul-option-extra">
                            <span aria-hidden="true">+</span>
                            <MoneyInput value={current?.extraCents ?? null} onChange={extraCents => updateSetting(option.id, { extraCents })} label={`Precio adicional de ${option.name}`} />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </fieldset>
              )
            })}
            {ruleProblemLabel && <p className="notice danger full" role="alert">{ruleProblemLabel}: deja suficientes opciones a la venta para que el cliente pueda elegir.</p>}
          </>
        )}
      </form>
    </BaseDialog>
  )
}
