/** Producto de la cadena con sus reglas de personalización (`producto_dulceria`, `modificador_regla`, `modificador_opcion`). */
import { useId, useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Package, Plug, Plus, Trash2 } from 'lucide-react'
import { keys, useCategories, useProducts } from '@/app/queries'
import { useServices } from '@/app/services'
import { MODIFIER_LABELS, STRUCTURE_LABELS } from '@/domain/labels'
import type { ModifierKind, ModifierRule, Product, ProductInput, ProductStructure } from '@/domain/models'
import BaseDialog from '@/shared/ui/BaseDialog'
import MoneyInput from '@/shared/ui/MoneyInput'
import { numberValue, useDraft } from '@/shared/hooks/draft'
import { toast, toastError } from '@/shared/hooks/feedback'
import { clone } from '@/shared/lib/clone'
import { groupKey, groupRules, nextGroupOrder } from './ruleGroups'
import { componentLibrary, isVistaId, productComponents, ruleLibrary, type LibraryItem } from './componentLibrary'
import LibraryPicker from './LibraryPicker'
import { plural } from '@/shared/lib/text'
import './ProductDialog.css'

type RuleInput = ProductInput['rules'][number]
type OptionDraft = Omit<RuleInput['options'][number], 'extraCents'> & { extraCents: number | null }
/** `groupKey` solo vive en el diálogo: mantiene junto un componente aunque se le cambie el nombre. */
type RuleDraft = Omit<RuleInput, 'options'> & { options: OptionDraft[]; groupKey: string }
type Draft = Omit<ProductInput, 'rules'> & { rules: RuleDraft[] }

const tempId = () => `tmp-${crypto.randomUUID()}`
const blank = (): Draft => ({ apiId: null, name: '', description: '', imageUrl: null, categoryId: '', structure: 'simple', rules: [] })
const kinds = Object.entries(MODIFIER_LABELS) as [ModifierKind, string][]
const structures = Object.entries(STRUCTURE_LABELS) as [ProductStructure, string][]
const newOption = (isDefault: boolean): OptionDraft => ({ id: tempId(), apiId: null, name: '', extraCents: 0, isDefault })
const newRule = (group: string | null, groupOrder: number, key: string): RuleDraft =>
  ({ id: tempId(), title: '', kind: 'flavor', min: 1, max: 1, options: [newOption(true)], group, groupOrder, groupKey: key })
/** Copia de una regla que ya existe: registros nuevos, con sus IDs de Vista. */
const copyRule = (rule: ModifierRule, group: string | null, groupOrder: number, key: string): RuleDraft => ({
  id: tempId(), title: rule.title, kind: rule.kind, min: rule.min, max: rule.max, group, groupOrder, groupKey: key,
  options: rule.options.map(o => ({ id: tempId(), apiId: o.apiId, name: o.name, extraCents: o.extraCents, isDefault: o.isDefault }))
})
/** Qué se está agregando: un componente del combo o una regla (dentro de un componente, si es combo). */
type Picker = { type: 'component' } | { type: 'rule'; groupKey: string | null }

function problemsOf(d: Draft): string[] {
  const list: string[] = []
  if (!d.name.trim()) list.push('Escribe el nombre del producto.')
  if (!d.categoryId) list.push('Elige la categoría.')
  if (d.structure === 'simple' && d.rules.length) list.push('Un producto simple no tiene opciones: cámbialo a configurable o combo.')
  if (d.structure === 'compound' && !d.rules.length) list.push('Agrega al menos una regla de personalización.')
  if (d.structure === 'combo') {
    if (!d.rules.length) list.push('Agrega al menos un componente: cada parte del paquete (palomitas, refresco…).')
    groupRules(d.rules, rule => rule.groupKey).forEach((group, i) => {
      if (!group.title.trim()) list.push(`Componente ${i + 1}: escribe el nombre que verá el cliente (por ejemplo, «Selecciona tu bebida»).`)
    })
  }
  const seen = new Set<string>()
  d.rules.forEach((rule, i) => {
    const name = rule.title.trim() || `Regla ${i + 1}`
    const where = d.structure === 'combo' && rule.group?.trim() ? `${rule.group.trim()} · ${name}` : name
    if (!rule.title.trim()) list.push(`${where}: escribe el título que verá el cliente.`)
    if (!(rule.min >= 0 && rule.max >= 1 && rule.min <= rule.max)) list.push(`${where}: el mínimo debe ser menor o igual al máximo.`)
    if (rule.options.some(o => !o.name.trim())) list.push(`${where}: hay opciones sin nombre.`)
    if (rule.options.some(o => o.extraCents === null)) list.push(`${where}: hay un precio adicional que no se acepta (negativo o mal escrito).`)
    if (rule.min > rule.options.length) list.push(`${where}: pide más opciones de las que existen.`)
    // La base no admite dos reglas con el mismo título y tipo dentro del mismo componente.
    const key = JSON.stringify([rule.groupKey, rule.title.trim(), rule.kind])
    if (rule.title.trim() && seen.has(key)) list.push(`${where}: ya hay otra regla con ese título y tipo${d.structure === 'combo' ? ' en este componente' : ''}. Cambia el título o el tipo.`)
    seen.add(key)
  })
  return list
}

export default function ProductDialog({ open, product, onClose }: { open: boolean; product: Product | null; onClose: () => void }) {
  const { products } = useServices()
  const categories = useCategories()
  const queryClient = useQueryClient()
  const id = useId()
  const { draft, setDraft, update, dirty, touched, setTouched } = useDraft<Draft>(open, () => product
    ? { apiId: product.apiId, name: product.name, description: product.description, imageUrl: product.imageUrl, categoryId: product.category.id,
        structure: product.structure, rules: clone(product.rules).map(rule => ({ ...rule, groupKey: groupKey(rule) })), sellNewInComplexes: true }
    : { ...blank(), categoryId: categories.data?.[0]?.id ?? '' })

  const setRules = (change: (rules: RuleDraft[]) => RuleDraft[]) => setDraft(current => ({ ...current, rules: change(current.rules) }))
  const updateRule = (r: number, patch: Partial<RuleDraft>) => setRules(rules => rules.map((rule, i) => (i === r ? { ...rule, ...patch } : rule)))
  const updateOption = (r: number, o: number, patch: Partial<OptionDraft>) =>
    setRules(rules => rules.map((rule, i) => (i === r ? { ...rule, options: rule.options.map((option, j) => (j === o ? { ...option, ...patch } : option)) } : rule)))

  const isCombo = draft.structure === 'combo'
  const groups = groupRules(draft.rules, rule => rule.groupKey)

  /* Lo que ya existe en la cadena, para copiarlo en vez de escribirlo. */
  const allProducts = useProducts().data
  const components = useMemo(() => componentLibrary(allProducts ?? [], product?.id), [allProducts, product?.id])
  const ruleItems = useMemo(() => ruleLibrary(allProducts ?? [], product?.id), [allProducts, product?.id])
  const productItems = useMemo(() => productComponents(allProducts ?? [], product?.id), [allProducts, product?.id])
  const [picker, setPicker] = useState<Picker | null>(null)
  const [showVista, setShowVista] = useState(false)
  function close() {
    setPicker(null)
    setShowVista(false)
    onClose()
  }

  /**
   * Fuera de los combos, una regla nueva queda en el mismo grupo que la última (así lo traen los productos de Vista).
   * Con `item`, se copia esa regla; sin él, va vacía.
   */
  function addRule(item?: LibraryItem) {
    setDraft(current => {
      const last = current.rules.at(-1)
      const [group, order, key] = [last?.group ?? null, last?.groupOrder ?? 0, last?.groupKey ?? tempId()]
      return {
        ...current,
        structure: current.structure === 'simple' ? 'compound' : current.structure,
        rules: [...current.rules, ...(item ? item.rules.map(rule => copyRule(rule, group, order, key)) : [newRule(group, order, key)])]
      }
    })
  }
  /** Un componente nuevo, vacío o copiado de otro combo con su nombre. */
  function addGroup(item?: LibraryItem) {
    setRules(rules => {
      const order = nextGroupOrder(rules)
      const key = tempId()
      return [...rules, ...(item ? item.rules.map(rule => copyRule(rule, item.title, order, key)) : [newRule('', order, key)])]
    })
  }
  /** La regla nueva va junto a las de su componente. */
  function addRuleTo(key: string, item?: LibraryItem) {
    setRules(rules => {
      const last = rules.findLastIndex(rule => rule.groupKey === key)
      const model = rules[last]
      if (!model) return rules
      const added = item ? item.rules.map(rule => copyRule(rule, model.group, model.groupOrder, key)) : [newRule(model.group, model.groupOrder, key)]
      return [...rules.slice(0, last + 1), ...added, ...rules.slice(last + 1)]
    })
  }
  function pick(item?: LibraryItem) {
    if (picker?.type === 'component') addGroup(item)
    else if (picker?.groupKey) addRuleTo(picker.groupKey, item)
    else addRule(item)
    setPicker(null)
  }
  /** El buscador aparece donde se pidió: al final de la lista o dentro de su componente. */
  const pickerFor = (type: Picker['type'], key: string | null) =>
    picker && picker.type === type && (picker.type === 'component' || picker.groupKey === key) ? (
      <LibraryPicker items={type === 'component' ? components : ruleItems} products={type === 'component' ? productItems : undefined} noun={type === 'component' ? 'componente' : 'regla'}
        usedIn={type === 'component' ? 'combo' : 'producto'} onPick={item => pick(item)} onBlank={() => pick()} onCancel={() => setPicker(null)} />
    ) : null

  /* IDs de Vista: los reales son números; los demás los generó el sistema y la integración no los reconoce. */
  const options = draft.rules.flatMap(rule => rule.options)
  const optionsWithoutVista = options.filter(o => !isVistaId(o.apiId)).length
  const productWithoutVista = !isVistaId(draft.apiId)
  const renameGroup = (key: string, group: string) => setRules(rules => rules.map(rule => (rule.groupKey === key ? { ...rule, group } : rule)))
  const removeGroup = (key: string) => setRules(rules => rules.filter(rule => rule.groupKey !== key))
  function addOption(r: number) {
    setRules(rules => rules.map((rule, i) => (i === r ? { ...rule, options: [...rule.options, newOption(false)] } : rule)))
  }

  function ruleBlock(rule: RuleDraft, canRemove: boolean) {
    const r = draft.rules.indexOf(rule)
    return (
      <div key={rule.id} className="rule full">
        <div className="rule-head">
          <div className="field grow">
            <label htmlFor={`${id}-rule-${r}`}>Título que ve el cliente</label>
            <input id={`${id}-rule-${r}`} value={rule.title} onChange={e => updateRule(r, { title: e.target.value })} className="input" placeholder="Ej. Elige de 1 a 2 sabores" />
          </div>
          <div className="field">
            <label htmlFor={`${id}-kind-${r}`}>Tipo</label>
            <select id={`${id}-kind-${r}`} value={rule.kind} onChange={e => updateRule(r, { kind: e.target.value as ModifierKind })} className="select">
              {kinds.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <div className="field small-field">
            <label htmlFor={`${id}-min-${r}`}>Mínimo</label>
            <input id={`${id}-min-${r}`} value={numberValue(rule.min)} onChange={e => updateRule(r, { min: e.target.valueAsNumber })} className="input" type="number" min={0} max={20} />
          </div>
          <div className="field small-field">
            <label htmlFor={`${id}-max-${r}`}>Máximo</label>
            <input id={`${id}-max-${r}`} value={numberValue(rule.max)} onChange={e => updateRule(r, { max: e.target.valueAsNumber })} className="input" type="number" min={1} max={20} />
          </div>
          <button type="button" className="icon-btn danger" disabled={!canRemove} title={canRemove ? undefined : 'Es la única regla del componente: quita el componente completo.'}
            aria-label={`Quitar la regla ${rule.title || r + 1}`} onClick={() => setRules(rules => rules.filter(item => item !== rule))}><Trash2 size={16} /></button>
        </div>
        <table className="data options">
          <thead><tr><th>Opción</th><th>Adicional sugerido</th><th>Predeterminada</th>{showVista && <th>ID en Vista</th>}<th className="actions-col"><span className="visually-hidden">Quitar</span></th></tr></thead>
          <tbody>
            {rule.options.map((option, o) => (
              <tr key={option.id}>
                <td><input value={option.name} onChange={e => updateOption(r, o, { name: e.target.value })} className="input" aria-label={`Nombre de la opción ${o + 1}`} /></td>
                <td><MoneyInput value={option.extraCents} onChange={extraCents => updateOption(r, o, { extraCents })} label={`Precio adicional de ${option.name || 'la opción'}`} /></td>
                <td><input checked={option.isDefault} onChange={e => updateOption(r, o, { isDefault: e.target.checked })} type="checkbox" aria-label={`${option.name} es predeterminada`} /></td>
                {showVista && (
                  <td><input value={option.apiId ?? ''} onChange={e => updateOption(r, o, { apiId: e.target.value })} className={`input${isVistaId(option.apiId) ? '' : ' no-vista'}`}
                    placeholder="Sin ID" inputMode="numeric" aria-label={`ID en Vista de ${option.name}`} title={isVistaId(option.apiId) ? undefined : 'Sin ID real de Vista'} /></td>
                )}
                <td className="actions-col">
                  <button type="button" className="icon-btn danger" disabled={rule.options.length === 1} aria-label={`Quitar ${option.name || 'la opción'}`}
                    onClick={() => updateRule(r, { options: rule.options.filter((_, j) => j !== o) })}><Trash2 size={15} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className="btn btn-ghost btn-small" onClick={() => addOption(r)}><Plus size={15} /> Agregar opción</button>
      </div>
    )
  }

  const problems = problemsOf(draft)
  /* Lo nuevo de un producto que ya está en menús nace sin renglón en ellos: el sitio no lo muestra hasta activarlo. */
  const newOptions = product ? draft.rules.flatMap(rule => rule.options).filter(o => o.id.startsWith('tmp-')).length : 0
  const offerSell = newOptions > 0 && (product?.complexCount ?? 0) > 0
  const sellNew = offerSell && draft.sellNewInComplexes !== false

  const save = useMutation({
    mutationFn: () => {
      const d = draft
      const input: ProductInput = {
        ...d, sellNewInComplexes: sellNew, name: d.name.trim(), description: d.description.trim(), imageUrl: d.imageUrl?.trim() || null, apiId: d.apiId?.trim() || null,
        rules: d.rules.map(({ groupKey: _key, ...rule }) => ({
          ...rule, title: rule.title.trim(), group: rule.group?.trim() || null,
          options: rule.options.map(o => ({ ...o, name: o.name.trim(), extraCents: o.extraCents ?? 0 }))
        }))
      }
      return product ? products.update(product.id, { ...input, version: product.version }) : products.create(input)
    },
    onSuccess: saved => {
      void queryClient.invalidateQueries({ queryKey: keys.products() })
      void queryClient.invalidateQueries({ queryKey: ['catalog'] })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(!product ? `${saved.name} se creó. Agrégalo al catálogo de cada complejo.`
        : sellNew ? `${saved.name} se actualizó en toda la cadena y lo nuevo quedó a la venta en los complejos que ya lo venden.`
          : offerSell ? `${saved.name} se actualizó. Lo nuevo no sale en el sitio hasta activarlo en el menú de cada complejo.`
            : `${saved.name} se actualizó en toda la cadena.`)
      close()
    },
    onError: toastError
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (!problems.length) save.mutate()
  }

  return (
    <BaseDialog open={open} label={product ? `Editar ${product.name}` : 'Nuevo producto'} eyebrow="Productos de la cadena" size="wide" dirty={dirty} onClose={close}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={close}>Cancelar</button>
        <button type="submit" form={`${id}-form`} className="btn btn-primary" disabled={save.isPending}>{save.isPending ? 'Guardando…' : 'Guardar producto'}</button>
      </>}>
      <form id={`${id}-form`} className="form-grid product-form" noValidate onSubmit={submit}>
        <p className="notice full small">Nombre, opciones y reglas son iguales en todos los complejos. Precio, disponibilidad y precio adicional de cada opción se definen en el menú de cada complejo; el precio adicional de aquí es el sugerido al agregarlo a un menú.</p>
        <div className="field">
          <label htmlFor={`${id}-name`}>Nombre *</label>
          <input id={`${id}-name`} value={draft.name} onChange={e => update({ name: e.target.value })} className="input" maxLength={120} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-category`}>Categoría *</label>
          <select id={`${id}-category`} value={draft.categoryId} onChange={e => update({ categoryId: e.target.value })} className="select">
            {categories.data?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-structure`}>Estructura</label>
          <select id={`${id}-structure`} value={draft.structure} onChange={e => update({ structure: e.target.value as ProductStructure })} className="select">
            {structures.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <p className="field-hint">Simple: sin opciones. Configurable: tamaño o sabor. Combo: paquete armado con componentes.</p>
        </div>
        <div className="field full">
          <label htmlFor={`${id}-description`}>Descripción</label>
          <textarea id={`${id}-description`} value={draft.description} onChange={e => update({ description: e.target.value })} className="textarea" maxLength={400} />
        </div>
        <div className="field full">
          <label htmlFor={`${id}-image`}>URL de la imagen</label>
          <input id={`${id}-image`} value={draft.imageUrl ?? ''} onChange={e => update({ imageUrl: e.target.value })} className="input" placeholder="https://…" />
        </div>

        {isCombo ? (
          <>
            <h3 className="form-section">Componentes del combo</h3>
            <p className="notice full small combo-hint"><Package size={15} aria-hidden="true" />Cada componente es una parte del paquete: palomitas, refresco, hot dog… El cliente lo ve como un paso con ese nombre y dentro elige según sus reglas (tamaño, sabor, hielo).</p>
            {groups.map((group, g) => (
              <section key={group.key} className="combo-part full" aria-label={`Componente ${g + 1}`}>
                <div className="combo-part-head">
                  <span className="combo-part-num" aria-hidden="true">{g + 1}</span>
                  <div className="field grow">
                    <label htmlFor={`${id}-group-${g}`}>Nombre del componente</label>
                    <input id={`${id}-group-${g}`} value={group.title} onChange={e => renameGroup(group.key, e.target.value)} className="input" maxLength={150} placeholder="Ej. Selecciona tu bebida" />
                  </div>
                  <button type="button" className="btn btn-ghost btn-small danger-text" onClick={() => removeGroup(group.key)}><Trash2 size={15} /> Quitar componente</button>
                </div>
                {group.rules.map(rule => ruleBlock(rule, group.rules.length > 1))}
                {pickerFor('rule', group.key) ?? (
                  <button type="button" className="btn btn-ghost btn-small" onClick={() => setPicker({ type: 'rule', groupKey: group.key })}><Plus size={15} /> Agregar regla a este componente</button>
                )}
              </section>
            ))}
            {pickerFor('component', null) ?? (
              <div className="full">
                <button type="button" className="btn btn-secondary" onClick={() => setPicker({ type: 'component' })}><Plus size={16} /> Agregar componente</button>
              </div>
            )}
          </>
        ) : (
          <>
            <h3 className="form-section">Reglas de personalización</h3>
            {draft.rules.map(rule => ruleBlock(rule, true))}
            {pickerFor('rule', null) ?? (
              <div className="full">
                <button type="button" className="btn btn-secondary" onClick={() => setPicker({ type: 'rule', groupKey: null })}><Plus size={16} /> Agregar regla</button>
              </div>
            )}
          </>
        )}

        <details className="vista full" open={showVista} onToggle={e => setShowVista(e.currentTarget.open)}>
          <summary>
            <Plug size={16} aria-hidden="true" />Integración con Vista
            {(productWithoutVista || optionsWithoutVista > 0) && (
              <span className="vista-missing"><AlertTriangle size={14} aria-hidden="true" />
                {[productWithoutVista && 'el producto', optionsWithoutVista > 0 && plural(optionsWithoutVista, 'opción', 'opciones')].filter(Boolean).join(' y ')} sin ID de Vista
              </span>
            )}
          </summary>
          <p className="field-hint">
            El ID en Vista es el número con el que el punto de venta Vista identifica el producto y cada opción. Los productos que vienen de Vista ya lo traen;
            al copiar un componente o una regla se copian también los suyos. Si se deja vacío, el sistema guarda uno provisional que Vista no reconoce.
          </p>
          <div className="field">
            <label htmlFor={`${id}-api`}>ID del producto en Vista</label>
            <input id={`${id}-api`} value={draft.apiId ?? ''} onChange={e => update({ apiId: e.target.value })} className={`input${productWithoutVista ? ' no-vista' : ''}`}
              inputMode="numeric" placeholder="Ej. 15746" />
            {productWithoutVista && <p className="field-hint">{draft.apiId ? 'Es provisional: no es un ID de Vista.' : 'Sin ID de Vista.'}</p>}
          </div>
          {options.length > 0 && <p className="field-hint">Los IDs de cada opción aparecen como columna en las tablas de opciones mientras esta sección está abierta.</p>}
        </details>
        {offerSell && product && (
          <div className="field full">
            <label className="check">
              <input type="checkbox" checked={draft.sellNewInComplexes !== false} onChange={e => update({ sellNewInComplexes: e.target.checked })} />
              Poner {newOptions === 1 ? 'la opción nueva' : `las ${newOptions} opciones nuevas`} a la venta en {product.complexCount === 1 ? 'el complejo que ya vende' : `los ${product.complexCount} complejos que ya venden`} este producto
            </label>
            <p className="field-hint">
              Entran activas con el adicional sugerido. No se agregan donde el complejo quitó esa pregunta o ese componente de su menú.
              Sin esta casilla, lo nuevo no sale en el sitio hasta activarlo en el menú de cada complejo.
            </p>
          </div>
        )}
        {touched && problems.length > 0 && (
          <ul className="notice danger full problems" role="alert">
            {problems.map(problem => <li key={problem}>{problem}</li>)}
          </ul>
        )}
      </form>
    </BaseDialog>
  )
}
