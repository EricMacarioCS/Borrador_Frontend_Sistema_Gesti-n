/** Precio, disponibilidad y opciones de un producto en un complejo (`detalle_catalogo`, `disponibilidad_modificador`). */
import { useId, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeftRight, PackageMinus, Save } from 'lucide-react'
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
import ProductFinder from './ProductFinder'
import { ruleLabel } from './ruleGroups'
import { componentKey, ownRules, webDuplicates, webPreview, type WebDuplicates } from './webMenu'
import './CatalogEntryDialog.css'

interface Props { open: boolean; complexId: string; entry: CatalogEntry | null; candidates: Product[]; onClose: () => void; onRemove?: (entry: CatalogEntry) => void }
interface OptionSetting { optionId: string; active: boolean; extraCents: number | null }
interface Draft { productId: string; price: number | null; available: boolean; settings: OptionSetting[] }

const NO_DUPLICATES: WebDuplicates = { components: new Set(), rules: new Set(), options: new Set() }

/** Lo repetido según lo que hoy se vende en el complejo; en un producto nuevo en el menú, todo. */
function repeatedIn(product: Product | null, entry: CatalogEntry | null): WebDuplicates {
  return product
    ? webDuplicates(product, optionId => !entry || (entry.optionSettings.find(s => s.optionId === optionId)?.active ?? false))
    : NO_DUPLICATES
}

export default function CatalogEntryDialog({ open, complexId, entry, candidates, onClose, onRemove }: Props) {
  const store = useSession()
  const { products } = useServices()
  const queryClient = useQueryClient()
  const id = useId()

  const productFor = (productId: string) => entry?.product ?? candidates.find(p => p.id === productId) ?? null
  /**
   * Lo que el sitio oculta por repetido (componentes viejos del scraping, reglas y opciones duplicadas), según lo que
   * hoy se vende en el complejo; en uno nuevo, todo. Gestión tampoco lo muestra y lo deja fuera de la venta.
   */
  const duplicatesFor = (chosen: Product | null): WebDuplicates => repeatedIn(chosen, entry)
  const load = (productId: string): Draft => {
    const chosen = productFor(productId)
    const duplicates = duplicatesFor(chosen)
    return {
      productId,
      price: entry?.priceCents ?? null,
      available: entry?.available ?? true,
      settings: (chosen?.rules ?? []).flatMap(rule => rule.options.map(option => {
        const current = entry?.optionSettings.find(s => s.optionId === option.id)
        // Al agregarlo al menú todo empieza a la venta; en uno que ya está, lo que no tiene ajuste no se vende (así lo lee la web).
        // Los componentes repetidos del scraping no se venden: el sitio los oculta y gestión tampoco los muestra.
        const repeated = duplicates.components.has(componentKey(rule)) || duplicates.rules.has(rule.id) || duplicates.options.has(option.id)
        const active = !repeated && (current?.active ?? !entry)
        return { optionId: option.id, active, extraCents: current?.extraCents ?? option.extraCents }
      }))
    }
  }
  const { draft, setDraft, dirty } = useDraft<Draft>(open, () => load(entry?.product.id ?? ''))

  const product = productFor(draft.productId)
  const setting = (optionId: string) => draft.settings.find(s => s.optionId === optionId)
  const updateSetting = (optionId: string, patch: Partial<OptionSetting>) =>
    setDraft(current => ({ ...current, settings: current.settings.map(s => (s.optionId === optionId ? { ...s, ...patch } : s)) }))
  // Qué se vende lo decide el personal; si el producto ya no se puede armar, lo marca no disponible a mano.
  const available = draft.available
  // Lo que verá el cliente en el sitio al guardar (misma lógica que la web).
  const web = product ? webPreview(product, optionId => setting(optionId)?.active ?? false, available) : null
  // Fijo mientras el diálogo está abierto: lo repetido se apagó al cargar y no reaparece al marcar o desmarcar.
  const duplicates = repeatedIn(product, entry)
  const rules = (product ? ownRules(product, duplicates) : [])
    .map(rule => ({ ...rule, options: rule.options.filter(option => !duplicates.options.has(option.id)) }))
    .filter(rule => rule.options.length > 0)
  const repeated = product ? product.rules.flatMap(rule => rule.options).length - rules.flatMap(rule => rule.options).length : 0
  const valid = Boolean(product) && draft.price !== null && draft.price > 0 && draft.settings.every(s => s.extraCents !== null)

  const save = useMutation({
    mutationFn: () => products.saveCatalogEntry(complexId, product!.id, {
      version: entry?.version ?? null, priceCents: draft.price!, available,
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

  /** Al elegir el producto, lo siguiente es su precio. */
  function pick(chosen: Product) {
    setDraft(load(chosen.id))
    requestAnimationFrame(() => document.getElementById(`${id}-price`)?.focus())
  }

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
        {!entry && !product && <ProductFinder products={candidates} onPick={pick} />}
        {product && (
          <div className="full dul-summary">
            <ProductArt product={product} className="small" />
            <div>
              <span className="dul-kicker">{product.category.name} · {STRUCTURE_LABELS[product.structure]}</span>
              <h3>{product.name}</h3>
              {product.description && <p>{product.description}</p>}
            </div>
            {!entry && <button type="button" className="btn btn-ghost btn-small dul-change" onClick={() => setDraft(load(''))}><ArrowLeftRight size={15} /> Cambiar producto</button>}
          </div>
        )}
        {product && (<>
        <div className="field">
          <label htmlFor={`${id}-price`}>Precio en este complejo *</label>
          <MoneyInput id={`${id}-price`} value={draft.price} onChange={price => setDraft(current => ({ ...current, price }))} label="Precio en este complejo" invalid={draft.price !== null && draft.price <= 0} />
          {entry && <p className="field-hint">Actual: {formatMoney(entry.priceCents)}. Cada cambio queda en el historial de precios.</p>}
        </div>
        <div className="field">
          <span className="field-label">Venta en este complejo</span>
          <label className={`dul-available${available ? ' on' : ''}`}>
            <input checked={available} onChange={e => setDraft(current => ({ ...current, available: e.target.checked }))} type="checkbox" />
            <span><strong>{available ? 'Disponible' : 'No disponible'}</strong><small>{available ? 'Los clientes pueden pedirlo.' : 'Sale como agotado en el sitio.'}</small></span>
          </label>
        </div>
        {available && !!web?.soldOutBy.length && (
          <p className="notice warning small full" role="status">
            Así saldría agotado en el sitio: {web.soldOutBy.map(rule => `«${ruleLabel(rule)}»`).join(', ')} {web.soldOutBy.length === 1 ? 'pide' : 'piden'} más opciones de las que hay a la venta.
            Vende más opciones o quita las de esa pregunta.
          </p>
        )}

        {!!rules.length && (
          <>
            <h3 className="form-section">Opciones a la venta en este complejo</h3>
            <p className="full field-hint dul-hint">Desmarca lo que no se venda aquí: un sabor que se acabó sale «Agotado» en el sitio, y si desmarcas todas las opciones de una pregunta, la pregunta ya no aparece (el combo se sigue vendiendo). El precio adicional se suma al del producto.{repeated > 0 && ` Se ocultan ${repeated === 1 ? 'una opción repetida' : `${repeated} opciones repetidas`} de la importación, que el sitio tampoco muestra.`}</p>
            {rules.map(rule => {
              const all = rule.options.every(option => setting(option.id)?.active)
              const activeCount = rule.options.filter(option => setting(option.id)?.active).length
              const component = web?.components.get(componentKey(rule))
              const note = component && !component.shown && component.reason === 'replaced' ? `No sale en el sitio: se muestra «${component.by}»`
                : web?.hiddenRules.has(rule.id) || (component && !component.shown) ? 'No sale en el sitio'
                  : web?.soldOutBy.some(r => r.id === rule.id) ? `Faltan opciones: pide ${rule.min}` : null
              const hidden = note !== null && !web?.soldOutBy.some(r => r.id === rule.id)
              return (
                <fieldset key={rule.id} className={`full dul-rule${hidden ? ' off-web' : ''}`}>
                  <legend>
                    {ruleLabel(rule)}
                    <small>{!rule.min ? `opcional, hasta ${rule.max}` : rule.min === rule.max ? `obligatorio, elige ${rule.min}` : `obligatorio, elige de ${rule.min} a ${rule.max}`}</small>
                    <small>· {activeCount} de {rule.options.length} a la venta</small>
                    {note && <small className="dul-web-note">· {note}</small>}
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
          </>
        )}
        </>)}
      </form>
    </BaseDialog>
  )
}
