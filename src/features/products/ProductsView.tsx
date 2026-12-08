import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FolderPlus, LayoutGrid, List, PackageMinus, Pencil, Plus, Search, X } from 'lucide-react'
import CatalogEntryDialog from './CatalogEntryDialog'
import ProductDialog from './ProductDialog'
import { ruleTags } from './ruleGroups'
import { activeOptions, AvailabilitySwitch, CatalogCards, ChainCards } from './ProductCards'
import { keys, useCatalog, usePriceHistory, useProducts } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import { STRUCTURE_LABELS } from '@/domain/labels'
import type { CatalogEntry, Product, ProductCategory } from '@/domain/models'
import BaseDialog from '@/shared/ui/BaseDialog'
import StateView from '@/shared/ui/StateView'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { formatDateTime } from '@/shared/lib/datetime'
import { formatMoney } from '@/shared/lib/money'
import { normalizeText } from '@/shared/lib/text'
import { local } from '@/shared/lib/storage'
import './ProductsView.css'

type Tab = 'catalog' | 'products' | 'history'
type Layout = 'cards' | 'list'
type Availability = 'all' | 'on' | 'off'

const LAYOUT_KEY = 'cp-admin-dulceria-vista'
const optionsText = (entry: CatalogEntry) => {
  const { active, total } = activeOptions(entry)
  return total ? `${active} de ${total}` : '—'
}

/** Categorías presentes en la lista, en orden alfabético, con cuántos productos tiene cada una. */
function categoryChips(items: { category: ProductCategory }[]) {
  const seen = new Map<string, { label: string; count: number }>()
  for (const { category } of items) {
    const current = seen.get(category.id) ?? { label: category.name, count: 0 }
    current.count++
    seen.set(category.id, current)
  }
  return [...seen].map(([id, value]) => ({ id, ...value })).sort((a, b) => a.label.localeCompare(b.label))
}

/** Con «Todo», cada categoría va en su sección, en el mismo orden que los botones. */
function bySection<T extends { category: ProductCategory }>(chips: { id: string; label: string }[], items: T[]) {
  return chips.map(chip => ({ ...chip, items: items.filter(item => item.category.id === chip.id) })).filter(section => section.items.length > 0)
}

export default function ProductsView() {
  const store = useSession()
  const { products: port } = useServices()
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<Tab>('catalog')
  const [complexId, setComplexIdState] = useState(store.complexes[0]?.id ?? '')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [availability, setAvailabilityFilter] = useState<Availability>('all')
  const [layout, setLayoutState] = useState<Layout>(() => local.get<Layout>(LAYOUT_KEY, 'cards'))
  function setLayout(value: Layout) {
    setLayoutState(value)
    local.set(LAYOUT_KEY, value)
  }

  // Solo el administrador define productos de la cadena; cada complejo decide su catálogo.
  const chainAdmin = store.chainAdmin
  const catalog = useCatalog(complexId)
  const productsQuery = useProducts()
  const history = usePriceHistory(complexId, tab === 'history')
  function setComplexId(id: string) {
    setComplexIdState(id)
    setSearch('')
    setCategory('')
  }
  function changeTab(next: Tab) {
    setTab(next)
    setCategory('')
  }
  const complexName = store.complexName(complexId)

  const matches = (text: string) => normalizeText(text).includes(normalizeText(search))
  const allEntries = catalog.data ?? []
  const counts = { all: allEntries.length, on: allEntries.filter(e => e.available).length, off: allEntries.filter(e => !e.available).length }
  // Los botones de categoría cuentan lo que se ve con la búsqueda y la disponibilidad elegidas.
  const catalogBase = allEntries
    .filter(entry => (availability === 'all' || entry.available === (availability === 'on')) && matches(`${entry.product.name} ${entry.product.category.name} ${entry.product.description}`))
    .sort((a, b) => a.product.name.localeCompare(b.product.name))
  const chainBase = (productsQuery.data ?? [])
    .filter(product => matches(`${product.name} ${product.category.name} ${product.description}`))
    .sort((a, b) => a.name.localeCompare(b.name))
  const chips = tab === 'products' ? categoryChips(chainBase) : categoryChips(catalogBase.map(entry => entry.product))
  const entries = catalogBase.filter(entry => !category || entry.product.category.id === category)
  const chainProducts = chainBase.filter(product => !category || product.category.id === category)
  const catalogSections = bySection(chips, entries.map(entry => ({ ...entry, category: entry.product.category })))
  const chainSections = bySection(chips, chainProducts)
  const candidates = (productsQuery.data ?? []).filter(product => !catalog.data?.some(entry => entry.product.id === product.id))

  /* Sin inventario: el personal marca a mano si el producto está disponible en el complejo. */
  const [toggling, setToggling] = useState<string | null>(null)
  const setAvailability = useMutation({
    mutationFn: (entry: CatalogEntry) => port.setAvailability(complexId, entry.product.id, entry.version, !entry.available),
    onMutate: entry => { setToggling(entry.product.id) },
    onSuccess: updated => {
      void queryClient.invalidateQueries({ queryKey: keys.catalog(updated.complexId) })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(`${updated.product.name} quedó ${updated.available ? 'disponible' : 'no disponible'} en ${store.complexName(updated.complexId)}.`)
    },
    onError: error => {
      void queryClient.invalidateQueries({ queryKey: keys.catalog(complexId) })
      toastError(error)
    },
    onSettled: () => { setToggling(null) }
  })

  /* Ventanas */
  const [entryDialog, setEntryDialog] = useState<{ entry: CatalogEntry | null } | null>(null)
  const [productDialog, setProductDialog] = useState<{ product: Product | null } | null>(null)
  const [categoryOpen, setCategoryOpen] = useState(false)
  const [categoryName, setCategoryName] = useState('')

  const removeEntry = useMutation({
    mutationFn: (entry: CatalogEntry) => port.removeCatalogEntry(complexId, entry.product.id, entry.version),
    onSuccess: (_, entry) => {
      void queryClient.invalidateQueries({ queryKey: keys.catalog(complexId) })
      void queryClient.invalidateQueries({ queryKey: keys.products() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(`${entry.product.name} se quitó del menú de ${store.complexName(complexId)}.`)
    },
    onError: toastError
  })
  async function remove(entry: CatalogEntry) {
    const ok = await confirmAction({
      title: `Quitar ${entry.product.name}`, text: `Dejará de venderse en ${store.complexName(complexId)}. El producto sigue existiendo en la cadena y se puede volver a agregar.`,
      confirmLabel: 'Quitar del menú', danger: true
    })
    if (ok) removeEntry.mutate(entry)
  }

  const createCategory = useMutation({
    mutationFn: () => port.createCategory(categoryName.trim()),
    onSuccess: created => {
      void queryClient.invalidateQueries({ queryKey: keys.categories() })
      toast(`Se creó la categoría ${created.name}.`)
      setCategoryOpen(false)
      setCategoryName('')
    },
    onError: toastError
  })
  function submitCategory(event: FormEvent) {
    event.preventDefault()
    if (categoryName.trim()) createCategory.mutate()
  }

  const searchable = tab === 'catalog' || tab === 'products'
  const filtered = Boolean(search || category || availability !== 'all')
  function clearFilters() {
    setSearch('')
    setCategory('')
    setAvailabilityFilter('all')
  }
  const emptyActions = filtered ? <button type="button" className="btn btn-secondary" onClick={clearFilters}>Quitar filtros</button> : undefined
  const sectionTitle = (id: string, label: string, count: number) => (
    <h2 id={`dulceria-${id}`} className="dul-section-title">{label} <span>{count}</span></h2>
  )

  const catalogCards = (items: CatalogEntry[]) => (
    <CatalogCards entries={items} complexName={complexName} toggling={toggling}
      onToggle={entry => setAvailability.mutate(entry)} onEdit={entry => setEntryDialog({ entry })} />
  )
  const chainCards = (items: Product[]) => <ChainCards products={items} canEdit={chainAdmin} onEdit={product => setProductDialog({ product })} />

  return (
    <section className="products-view">
      <div className="page-head">
        <div>
          <p className="eyebrow">Dulcería</p>
          <h1 className="dul-title">{tab === 'products' ? 'Productos de la cadena' : tab === 'history' ? 'Historial de precios' : 'Menú del complejo'}</h1>
          <p>{tab === 'products'
            ? 'Nombre, opciones y reglas son iguales en todos los complejos. Precio y disponibilidad se definen en el menú de cada complejo.'
            : tab === 'history'
              ? 'Cada cambio de precio en el menú del complejo queda registrado.'
              : 'Así lo ven los clientes en el sitio. Marca lo que se acabe como no disponible y ajusta precios y opciones.'}</p>
        </div>
        <div className="page-actions">
          {tab === 'products' && chainAdmin ? (
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setCategoryOpen(true)}><FolderPlus size={16} /> Nueva categoría</button>
              <button type="button" className="btn btn-primary" onClick={() => setProductDialog({ product: null })}><Plus size={16} /> Nuevo producto</button>
            </>
          ) : tab === 'catalog' && (
            <button type="button" className="btn btn-primary" disabled={!candidates.length} title={candidates.length ? undefined : 'Todos los productos de la cadena ya están en este menú'}
              onClick={() => setEntryDialog({ entry: null })}>
              <Plus size={16} /> Agregar al menú
            </button>
          )}
        </div>
      </div>

      <div className="tabs" role="tablist" aria-label="Secciones de dulcería">
        <button type="button" role="tab" aria-selected={tab === 'catalog'} onClick={() => changeTab('catalog')}>Menú del complejo</button>
        <button type="button" role="tab" aria-selected={tab === 'products'} onClick={() => changeTab('products')}>Productos de la cadena</button>
        <button type="button" role="tab" aria-selected={tab === 'history'} onClick={() => changeTab('history')}>Historial de precios</button>
      </div>

      <div className="dul-bar">
        {tab !== 'products' && (
          <div className="field dul-complex">
            <label htmlFor="dulceria-complejo">Complejo</label>
            <select id="dulceria-complejo" value={complexId} onChange={e => setComplexId(e.target.value)} className="select">
              {store.complexes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        )}
        {searchable && (
          <label className="dul-search">
            <Search size={17} aria-hidden="true" />
            <span className="visually-hidden">Buscar en dulcería</span>
            <input value={search} onChange={e => setSearch(e.target.value)} type="search" placeholder="Buscar producto" autoComplete="off" />
            {search && <button type="button" className="dul-clear" aria-label="Borrar búsqueda" onClick={() => setSearch('')}><X size={14} /></button>}
          </label>
        )}
        {searchable && (
          <div className="dul-layout" role="group" aria-label="Vista">
            <button type="button" aria-pressed={layout === 'cards'} onClick={() => setLayout('cards')}><LayoutGrid size={16} aria-hidden="true" /> Tarjetas</button>
            <button type="button" aria-pressed={layout === 'list'} onClick={() => setLayout('list')}><List size={16} aria-hidden="true" /> Lista</button>
          </div>
        )}
      </div>

      {tab === 'catalog' && !catalog.isPending && !catalog.error && allEntries.length > 0 && (
        <div className="dul-status" role="group" aria-label="Disponibilidad">
          <button type="button" className="dul-stat" aria-pressed={availability === 'all'} onClick={() => setAvailabilityFilter('all')}>
            <strong>{counts.all}</strong> en el menú
          </button>
          <button type="button" className="dul-stat on" aria-pressed={availability === 'on'} onClick={() => setAvailabilityFilter('on')}>
            <strong>{counts.on}</strong> disponibles
          </button>
          <button type="button" className="dul-stat off" aria-pressed={availability === 'off'} onClick={() => setAvailabilityFilter('off')}>
            <strong>{counts.off}</strong> no disponibles
          </button>
        </div>
      )}

      {searchable && chips.length > 1 && (
        <div className="dul-chips" role="group" aria-label="Categoría">
          <button type="button" className="dul-chip" aria-pressed={!category} onClick={() => setCategory('')}>
            Todo <span>{tab === 'products' ? chainBase.length : catalogBase.length}</span>
          </button>
          {chips.map(chip => (
            <button key={chip.id} type="button" className="dul-chip" aria-pressed={category === chip.id} onClick={() => setCategory(chip.id)}>
              {chip.label} <span>{chip.count}</span>
            </button>
          ))}
        </div>
      )}

      {tab === 'catalog' && (
        <StateView loading={catalog.isPending} error={catalog.error} empty={!entries.length} skeleton={layout === 'cards' ? 'cards' : 'rows'}
          emptyTitle={search ? `No hay productos con «${search}»` : filtered ? 'Ningún producto coincide' : 'Este menú está vacío'}
          emptyText={filtered ? 'Cambia la búsqueda o los filtros.' : 'Agrega productos de la cadena para que se vendan en este complejo.'}
          emptyActions={emptyActions} onRetry={() => void catalog.refetch()}>
          {layout === 'cards'
            ? category
              ? catalogCards(entries)
              : (
                <div className="dul-sections">
                  {catalogSections.map(section => (
                    <section key={section.id} aria-labelledby={`dulceria-${section.id}`}>
                      {sectionTitle(section.id, section.label, section.items.length)}
                      {catalogCards(section.items)}
                    </section>
                  ))}
                </div>
              )
            : (
              <div className="panel table-wrap">
                <table className="data">
                  <thead><tr><th>Producto</th><th>Categoría</th><th className="num">Precio aquí</th><th>Opciones a la venta</th><th>Disponible</th><th className="actions-col"><span className="visually-hidden">Acciones</span></th></tr></thead>
                  <tbody>
                    {entries.map(entry => (
                      <tr key={entry.product.id} className={entry.available ? undefined : 'row-off'}>
                        <td><span className="stack"><strong>{entry.product.name}</strong><small>{STRUCTURE_LABELS[entry.product.structure]}</small></span></td>
                        <td>{entry.product.category.name}</td>
                        <td className="num">{formatMoney(entry.priceCents)}</td>
                        <td>{optionsText(entry)}</td>
                        <td><AvailabilitySwitch entry={entry} complexName={complexName} busy={toggling === entry.product.id} onToggle={() => setAvailability.mutate(entry)} /></td>
                        <td className="actions-col">
                          <div className="row-actions">
                            <button type="button" className="action" aria-label={`Editar ${entry.product.name}`} onClick={() => setEntryDialog({ entry })}><Pencil size={15} /> Precio y opciones</button>
                            <button type="button" className="action danger" aria-label={`Quitar ${entry.product.name} del menú`} onClick={() => void remove(entry)}><PackageMinus size={15} /> Quitar</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </StateView>
      )}

      {tab === 'products' && (
        <>
          {!chainAdmin && <p className="notice small spaced">Solo el administrador puede crear o modificar productos de la cadena. Tú decides el menú de tu complejo.</p>}
          <StateView loading={productsQuery.isPending} error={productsQuery.error} empty={!chainProducts.length} skeleton={layout === 'cards' ? 'cards' : 'rows'}
            emptyTitle={search ? `No hay productos con «${search}»` : 'Sin productos'} emptyActions={emptyActions} onRetry={() => void productsQuery.refetch()}>
            {layout === 'cards'
              ? category
                ? chainCards(chainProducts)
                : (
                  <div className="dul-sections">
                    {chainSections.map(section => (
                      <section key={section.id} aria-labelledby={`dulceria-${section.id}`}>
                        {sectionTitle(section.id, section.label, section.items.length)}
                        {chainCards(section.items)}
                      </section>
                    ))}
                  </div>
                )
              : (
                <div className="panel table-wrap">
                  <table className="data">
                    <thead><tr><th>Producto</th><th>Categoría</th><th>Estructura</th><th>Personalización</th><th className="num">Complejos</th><th className="actions-col"><span className="visually-hidden">Acciones</span></th></tr></thead>
                    <tbody>
                      {chainProducts.map(product => (
                        <tr key={product.id}>
                          <td><span className="stack"><strong>{product.name}</strong><small>{product.description || 'Sin descripción'}</small></span></td>
                          <td>{product.category.name}</td>
                          <td>{STRUCTURE_LABELS[product.structure]}</td>
                          <td><span className="tags">{ruleTags(product).map(tag => <span key={tag.key} className="tag">{tag.label}</span>)}{!product.rules.length && <span className="muted small">Sin opciones</span>}</span></td>
                          <td className="num">{product.complexCount}</td>
                          <td className="actions-col">{chainAdmin && <button type="button" className="action" aria-label={`Editar ${product.name}`} onClick={() => setProductDialog({ product })}><Pencil size={15} /> Editar</button>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
          </StateView>
        </>
      )}

      {tab === 'history' && (
        <StateView loading={history.isPending} error={history.error} empty={!history.data?.length} skeleton="rows"
          emptyTitle="Sin cambios de precio" emptyText="Cada cambio de precio en este complejo aparecerá aquí." onRetry={() => void history.refetch()}>
          <div className="panel table-wrap">
            <table className="data">
              <thead><tr><th>Fecha</th><th>Producto</th><th className="num">Antes</th><th className="num">Después</th><th className="num">Cambio</th></tr></thead>
              <tbody>
                {history.data?.map(change => (
                  <tr key={change.id}>
                    <td>{formatDateTime(change.changedAt)}</td>
                    <td><strong>{change.productName}</strong></td>
                    <td className="num">{formatMoney(change.previousCents)}</td>
                    <td className="num">{formatMoney(change.newCents)}</td>
                    <td className={`num ${change.newCents >= change.previousCents ? 'dul-up' : 'dul-down'}`}>{change.newCents >= change.previousCents ? '+' : '−'}{formatMoney(Math.abs(change.newCents - change.previousCents))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </StateView>
      )}

      <CatalogEntryDialog open={!!entryDialog} complexId={complexId} entry={entryDialog?.entry ?? null} candidates={candidates} onClose={() => setEntryDialog(null)}
        onRemove={entry => { setEntryDialog(null); void remove(entry) }} />
      <ProductDialog open={!!productDialog} product={productDialog?.product ?? null} onClose={() => setProductDialog(null)} />
      <BaseDialog open={categoryOpen} label="Nueva categoría" size="small" dirty={!!categoryName} onClose={() => { setCategoryOpen(false); setCategoryName('') }}
        footer={<>
          <button type="button" className="btn btn-secondary" onClick={() => { setCategoryOpen(false); setCategoryName('') }}>Cancelar</button>
          <button type="submit" form="form-categoria" className="btn btn-primary" disabled={!categoryName.trim() || createCategory.isPending}>Crear categoría</button>
        </>}>
        <form id="form-categoria" className="field" onSubmit={submitCategory}>
          <label htmlFor="categoria-nombre">Nombre</label>
          <input id="categoria-nombre" value={categoryName} onChange={e => setCategoryName(e.target.value)} className="input" maxLength={60} data-autofocus />
        </form>
      </BaseDialog>
    </section>
  )
}
