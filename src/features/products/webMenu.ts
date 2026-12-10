/**
 * Qué muestra el sitio web del menú de un complejo. Replica la rama `toe2` del repo ChitstoperRoblesRi/Cinepolis
 * (`DulceriaRepository`, `ComposicionComboDulceria.Organizar` y `toProduct` del frontend):
 * - una opción sin renglón en `disponibilidad_modificador` no existe para el sitio, y con el renglón apagado sale
 *   «Agotado». Gestión conserva el renglón apagado mientras su pregunta tenga algo a la venta y lo quita si se
 *   apaga la pregunta completa, así que una pregunta sin opciones a la venta desaparece;
 * - en los combos, un componente viejo del scraping se oculta si hay uno «Selecciona tu …» de la misma familia
 *   (palomitas, refresco, hot dog, nachos…), y «X» se oculta si existe «X 1»;
 * - el producto sale agotado si no está disponible o si una pregunta obligatoria que sí se muestra tiene menos
 *   opciones a la venta que su mínimo (el hielo nunca es obligatorio).
 */
import type { ModifierRule, Product } from '@/domain/models'

type Family = 'other' | 'soda' | 'soda-or-beer' | 'popcorn' | 'hotdog' | 'candy' | 'nachos' | 'crepe' | 'churros'

const CLASSIC_COMBO = '15746'
const SODA = /\b(?:refrescos?|ref\s+jumbo)\b/i
const UNIT_NUMBER = /\s+(\d+)(?:\s+\d+)*$/
const ICEE = /\b(?:icee|ice\s+gd)\b/i
const ICE = /\bhielos?\b/i
const DRINK_TO_CHOOSE = /\bbebidas?\s+a\s+elegir\b/i
const SODA_SIZES = new Set(['14086', '14087', '14088', '14089', '21491', '22262', '26160', '26169', '26442'])

export type WebProduct = Pick<Product, 'apiId' | 'name' | 'structure' | 'description' | 'rules'>

interface Component {
  key: string
  title: string
  order: number
  family: Family
  unit: number | null
  /** Reglas tal como las recibe el sitio. */
  rules: ModifierRule[]
  /** `Componente.Activo`: tiene alguna opción a la venta. */
  active: boolean
}

export type ComponentStatus =
  | { shown: true }
  | { shown: false; reason: 'replaced'; by: string; byKey: string | null }
  | { shown: false; reason: 'empty' }

export interface WebPreview {
  /** Por componente (`grupo_titulo` + `grupo_orden`, ver {@link componentKey}). */
  components: Map<string, ComponentStatus>
  /** Reglas que el sitio no muestra porque no les queda ninguna opción a la venta. */
  hiddenRules: Set<string>
  /** Preguntas obligatorias que dejan el producto agotado en el sitio. */
  soldOutBy: ModifierRule[]
  soldOut: boolean
}

export function componentKey(rule: Pick<ModifierRule, 'group' | 'groupOrder'>): string {
  return `${rule.group?.trim() ?? ''}\u0000${rule.groupOrder}`
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const startsWithSelect = (title: string) => title.toLowerCase().startsWith('selecciona tu ')
const sizeCodes = (component: Component) => component.rules.filter(r => r.kind === 'size')
  .flatMap(r => r.options).map(o => o.apiId).filter((code): code is string => !!code)

export function isPackage(product: Pick<Product, 'structure' | 'name'>): boolean {
  return product.structure === 'combo' && (/combo/i.test(product.name) || product.name.includes(' + '))
}

function family(title: string, rules: ModifierRule[], product: WebProduct): Family {
  const sizes = rules.filter(r => r.kind === 'size').flatMap(r => r.options).map(o => o.apiId ?? '')
  const lower = title.toLowerCase()
  if (lower.includes('palomitas')) return 'popcorn'
  if (lower.includes('nachos') && (!lower.includes('hot dog') || sizes.some(c => c === '14162' || c === '14175'))) return 'nachos'
  if (lower.includes('hot dog')) return 'hotdog'
  if (lower.includes('crepa')) return 'crepe'
  if (lower.includes('dulce') || lower.includes('snickers')) return 'candy'
  if (sizes.some(c => c === '27838' || c === '29126')) return 'churros'
  if (ICEE.test(title)) return 'other'
  if (SODA.test(title) || (lower.includes('bebida') && !DRINK_TO_CHOOSE.test(product.description ?? '') && sizes.some(c => SODA_SIZES.has(c))))
    return lower.includes('cerveza') || sizes.includes('26442') ? 'soda-or-beer' : 'soda'
  return 'other'
}

function unit(title: string): number | null {
  const match = UNIT_NUMBER.exec(title)
  return match ? Number(match[1]) : null
}

const isActive = (component: Component) => component.active

function isCurrentClassic(component: Component): boolean {
  return (component.family === 'popcorn' || component.family === 'soda' || component.family === 'hotdog') && startsWithSelect(component.title)
}

interface Organized {
  components: Map<string, ComponentStatus>
  visible: Component[]
}

/**
 * `ComposicionComboDulceria.Organizar`: qué componentes muestra el sitio.
 * @param received las reglas que le llegan al sitio (las que tienen renglón en `disponibilidad_modificador`).
 * @param on si la opción está a la venta.
 */
function organize(product: WebProduct, received: ModifierRule[], on: (optionId: string) => boolean): Organized {
  const pkg = isPackage(product)
  const byKey = new Map<string, ModifierRule[]>()
  for (const rule of received) byKey.set(componentKey(rule), [...(byKey.get(componentKey(rule)) ?? []), rule])
  let groups: Component[] = [...byKey.entries()].map(([key, rules]) => {
    const title = rules[0]!.group?.trim() ?? ''
    return { key, title, order: rules[0]!.groupOrder, family: family(title, rules, product), unit: unit(title), rules,
      active: rules.some(r => r.options.some(o => on(o.id))) }
  })

  const components = new Map<string, ComponentStatus>()
  for (const rule of product.rules)
    if (!byKey.has(componentKey(rule))) components.set(componentKey(rule), { shown: false, reason: 'empty' })
  const hide = (removed: Component[], by: (g: Component) => Component | undefined) => {
    for (const g of removed) {
      const replacement = by(g)
      components.set(g.key, { shown: false, reason: 'replaced', by: replacement?.title || 'otro componente', byKey: replacement?.key ?? null })
    }
  }

  if (product.apiId === CLASSIC_COMBO) {
    // El Clásico trae una unidad por familia: el sitio se queda con la versión «Selecciona tu …» que se vende.
    const current = groups.filter(g => isCurrentClassic(g) && g.active)
    const families = new Set(current.map(g => g.family))
    const removed = groups.filter(g => families.has(g.family) && !current.includes(g))
    hide(removed, g => current.find(c => c.family === g.family))
    groups = groups.filter(g => !removed.includes(g))
  }
  if (pkg) {
    const all = groups
    const removed = all.filter(g => all.some(c => replaces(g, c, all)))
    hide(removed, g => all.find(c => replaces(g, c, all)))
    groups = groups.filter(g => !removed.includes(g))
  }
  const actives = groups.filter(isActive)
  const numbered = (g: Component) => actives.find(a => same(a.title, `${g.title} 1`))
  const alias = (g: Component) => pkg && !isActive(g) ? actives.find(a => isAlias(g, a)) : undefined
  const removed = groups.filter(g => numbered(g) ?? alias(g))
  hide(removed, g => numbered(g) ?? alias(g))
  const visible = groups.filter(g => !removed.includes(g))
  for (const g of visible) components.set(g.key, { shown: true })
  return { components, visible }
}

/** `Sustituye`: el componente `old` es una versión anterior de `current`. */
function replaces(old: Component, current: Component, all: Component[]): boolean {
  if (old === current || (isActive(old) && !isActive(current))) return false
  if (same(current.title, `${old.title} 1`)) return true
  if (old.family === 'other' || old.family !== current.family || startsWithSelect(old.title) || !startsWithSelect(current.title)) return false
  if (old.unit !== null && current.unit !== null) return old.unit === current.unit
  if (old.unit === null && current.unit !== null)
    return all.some(g => g.family === old.family && g.title.toLowerCase().startsWith(`${old.title.toLowerCase()} `)) || old.order === current.order
  return old.order === current.order
}

/** `EsAlias`: un componente sin opciones a la venta que repite a otro que sí las tiene. */
function isAlias(old: Component, current: Component): boolean {
  if (same(old.title, current.title) || same(old.title, `${current.title} 1`)) return true
  if (old.unit !== null && current.unit !== null && old.unit !== current.unit) return false
  const sizes = new Set(sizeCodes(current))
  if (sizeCodes(old).some(code => sizes.has(code))) return true
  if (old.family === 'other' || old.family !== current.family) return false
  if (old.unit !== null && current.unit !== null) return true
  return old.order === current.order || (old.unit === null && current.unit === null &&
    (startsWithSelect(current.title) || old.family === 'churros'))
}

function isIceRule(rule: ModifierRule): boolean {
  return ICE.test(`${rule.title} ${rule.group ?? ''}`) || (rule.options.length > 0 && rule.options.every(o => ICE.test(o.name)))
}

/**
 * Componentes repetidos del scraping: los que el sitio oculta porque otro los reemplaza (la versión «Selecciona tu …»,
 * «X 1», o uno vendido del que este, apagado, es copia). Se calcula como si cada opción estuviera en el menú del
 * complejo, a la venta o agotada. Si el reemplazo no se vende ahí, el sitio muestra el viejo y no es repetido.
 * Gestión no los muestra y los deja fuera de la venta, igual que el sitio.
 * @param active si la opción está a la venta en el complejo.
 */
export function scrapedDuplicates(product: WebProduct, active: (optionId: string) => boolean): Set<string> {
  const { components } = organize(product, product.rules, active)
  return new Set([...components].filter(([, status]) => !status.shown && status.reason === 'replaced').map(([key]) => key))
}

/** Lo que el sitio oculta de un producto por repetido, y que gestión tampoco muestra. */
export interface WebDuplicates {
  components: Set<string>
  rules: Set<string>
  options: Set<string>
}

/** Las reglas que el personal administra: sin los componentes ni las reglas repetidas del scraping. */
export function ownRules(product: WebProduct, duplicates: Pick<WebDuplicates, 'components'> & Partial<WebDuplicates>): ModifierRule[] {
  return product.rules.filter(rule => !duplicates.components.has(componentKey(rule)) && !duplicates.rules?.has(rule.id))
}

const SELECTION_NUMBER = /\s(\d+)\s*$/
const NOT_SODA = new Set(['17866', '19235', '24099', '22248', '22249', '22255', '26582', '18972', '18976', '18979', '18982', '26581', '28712', '21722'])
const half = (rule: ModifierRule) => /primera mitad/i.test(rule.title) ? 1 : /segunda mitad/i.test(rule.title) ? 2 : 0
const comparable = (name: string) => name.replace(/[®™]/g, '').trim().toLowerCase()
const numericId = (id: string) => Number(id) || 0

/** `PresentacionCatalogoDulceria.Etiqueta`: el nombre con el que el sitio muestra la opción. */
function label(product: WebProduct, rule: ModifierRule, option: ModifierRule['options'][number], fixedSize: boolean): string {
  const code = option.apiId ?? ''
  const pkg = isPackage(product)
  if (rule.kind === 'size') {
    if (['18446', '14089', '21491'].includes(code)) return 'Jumbo'
    if (code === '16514') return 'Para llevar'
    if (code === '14087' && fixedSize) return 'Mediano'
    if (code === '14175') return 'Grandes'
    if (code === '25840' || code === '25851') return 'Chico'
    if (code === '25841' || code === '25852') return 'Jumbo'
    if (code === '15973' && product.apiId === '16454') return 'M&M®'
    if (code === '18972' && ['17504', '18972', '23284'].includes(product.apiId ?? '')) return 'Grande'
    if (['22262', '26160', '26169', '26442'].includes(code) && fixedSize) return 'Jumbo'
  }
  if (rule.kind === 'flavor') {
    if (code === '14120' || code === '17329') return 'Coca-Cola® Sin Azúcar'
    if (code === '14212' && /personalizado/i.test(rule.group ?? '')) return 'Chico'
    if ((code === '4334' || code === '18793') && pkg) return 'Agua Ciel® 1.2 L'
    if (code === '18791' && pkg) return 'Agua Ciel® 1 lt'
  }
  if (rule.kind === 'size' || rule.kind === 'flavor') {
    if (code === '275') return 'Agua Ciel® 1 lt'
    if (code === '1783') return 'Classic'
    if (code === '21213') return "M&M's®"
    if (code === '8138') return 'Oreo®'
  }
  return option.name
}

/**
 * Qué oculta el sitio por repetido, con lo que hoy se vende en el complejo (`Organizar`, `Consolidar`,
 * `RefrescosIncluidos` y `OrdenarOpciones` de toe2): componentes viejos del scraping, reglas que repiten a otra del
 * mismo componente, tamaños y sabores que el refresco incluido no ofrece y opciones con el mismo nombre que otra.
 * @param active si la opción está a la venta en el complejo (en uno nuevo, todo).
 */
export function webDuplicates(product: WebProduct, active: (optionId: string) => boolean): WebDuplicates {
  const components = scrapedDuplicates(product, active)
  const rules = new Set<string>()
  const options = new Set<string>()
  const pkg = isPackage(product)
  const selling = (rule: ModifierRule) => rule.options.filter(o => active(o.id)).length
  const priority = (rule: ModifierRule) => {
    const count = selling(rule)
    return [count >= rule.min && count > 0 ? 1 : 0, count > 0 ? 1 : 0, numericId(rule.id)]
  }
  const better = (a: ModifierRule, b: ModifierRule) => {
    const [pa, pb] = [priority(a), priority(b)]
    for (let i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) return pa[i]! > pb[i]!
    return false
  }

  /** `ReglasCatalogoDulceria.MismaSeleccion`. */
  function sameSelection(a: ModifierRule, b: ModifierRule): boolean {
    if (half(a) !== half(b) || (SELECTION_NUMBER.exec(a.title)?.[1] ?? '') !== (SELECTION_NUMBER.exec(b.title)?.[1] ?? '')) return false
    const [aOn, bOn] = [selling(a) > 0, selling(b) > 0]
    if (a.kind !== b.kind) {
      if (aOn === bOn || !/sabor/i.test(a.title) || !/sabor/i.test(b.title)) return false
      const [off, on] = aOn ? [b, a] : [a, b]
      if (off.kind !== 'size' || on.kind !== 'flavor') return false
    } else if (a.kind === 'size' && aOn !== bOn && a.min === 1 && a.max === 1 && b.min === 1 && b.max === 1) return true
    const codes = new Set(a.options.map(o => o.apiId).filter(Boolean))
    const others = new Set(b.options.map(o => o.apiId).filter(Boolean))
    const fewer = Math.min(codes.size, others.size)
    if (fewer > 0 && [...codes].filter(c => others.has(c)).length * 2 >= fewer) return true
    if (aOn === bOn || a.kind !== 'flavor' || b.kind !== 'flavor') return false
    const names = new Set(a.options.map(o => comparable(o.name)))
    const otherNames = new Set(b.options.map(o => comparable(o.name)))
    const fewerNames = Math.min(names.size, otherNames.size)
    return fewerNames > 0 && [...names].filter(n => otherNames.has(n)).length * 2 >= fewerNames
  }

  const byComponent = new Map<string, ModifierRule[]>()
  for (const rule of product.rules)
    if (!components.has(componentKey(rule))) byComponent.set(componentKey(rule), [...(byComponent.get(componentKey(rule)) ?? []), rule])

  for (const componentRules of byComponent.values()) {
    // Consolidar: de dos reglas que piden lo mismo, el sitio se queda con la que se puede usar (o la más reciente).
    const kept: ModifierRule[] = []
    for (const rule of componentRules) {
      const index = kept.findIndex(other => sameSelection(other, rule))
      if (index < 0) kept.push(rule)
      else if (better(rule, kept[index]!)) { rules.add(kept[index]!.id); kept[index] = rule }
      else rules.add(rule.id)
    }
    let current = kept
    if (product.apiId === '18972' || (product.apiId === '23284' && kept.some(r => r.kind === 'size' && r.options.some(o => o.apiId === '18972')))) {
      // ICEE: o las dos mitades de sabor, o una sola selección de sabores.
      const flavors = kept.filter(r => r.kind === 'flavor')
      const halves = flavors.filter(r => half(r) !== 0 && selling(r) > 0)
      const keep = new Set(new Set(halves.map(half)).size === 2 ? halves : flavors.length ? [[...flavors].sort((a, b) =>
        priority(b)[0]! - priority(a)[0]! || selling(b) - selling(a) || Number(half(b) === 0) - Number(half(a) === 0))[0]!] : [])
      for (const r of flavors) if (!keep.has(r)) rules.add(r.id)
      current = kept.filter(r => r.kind !== 'flavor' || keep.has(r))
    }

    const first = current[0]
    const title = first?.group?.trim() ?? ''
    const fam = first ? family(title, current, product) : 'other'
    const fixed = new Set<string>()
    if (pkg && (fam === 'soda' || fam === 'soda-or-beer')) {
      // RefrescosIncluidos: el refresco del combo trae un tamaño fijo y solo sabores de refresco, sin hielo.
      const step = (rule: ModifierRule) => rule.options.length && rule.options.every(o => ICE.test(o.name)) ? 'ice'
        : rule.kind === 'size' || rule.kind === 'flavor' ? rule.kind : null
      for (const rule of current) {
        if (step(rule) !== 'size' && step(rule) !== 'flavor') continue
        for (const o of rule.options)
          if (ICEE.test(o.name) || NOT_SODA.has(o.apiId ?? '') || (step(rule) === 'flavor' && ICE.test(o.name))) options.add(o.id)
      }
      const allowed = (rule: ModifierRule) => rule.options.filter(o => !options.has(o.id))
      const steps = new Map<string, ModifierRule[]>()
      for (const rule of current) { const s = step(rule); if (s) steps.set(s, [...(steps.get(s) ?? []), rule]) }
      for (const [s, candidates] of steps) {
        const ranked = [...candidates].sort((a, b) =>
          Number(allowed(b).some(o => active(o.id))) - Number(allowed(a).some(o => active(o.id))) ||
          Number(allowed(b).some(o => active(o.id) && o.isDefault)) - Number(allowed(a).some(o => active(o.id) && o.isDefault)) ||
          allowed(b).filter(o => active(o.id)).length - allowed(a).filter(o => active(o.id)).length)
        for (const loser of ranked.slice(1)) rules.add(loser.id)
        const main = ranked[0]!
        if (s === 'size') {
          const pick = allowed(main).filter(o => active(o.id)).sort((a, b) => Number(b.isDefault) - Number(a.isDefault))[0]
          if (pick) { fixed.add(main.id); for (const o of main.options) if (o !== pick) options.add(o.id) }
        }
      }
    } else if (fam === 'popcorn' && product.apiId === CLASSIC_COMBO && /palomitas para llevar/i.test(product.description ?? '')) {
      // El Clásico trae palomitas para llevar: el sitio solo ofrece ese tamaño.
      for (const rule of current)
        if (rule.kind === 'size' && rule.options.some(o => o.apiId === '16514'))
          for (const o of rule.options) if (o.apiId !== '16514') options.add(o.id)
    }

    // OrdenarOpciones: dos opciones que el sitio muestra con el mismo nombre aparecen una sola vez.
    for (const rule of current) {
      if (rules.has(rule.id)) continue
      const seen = new Set<string>()
      const ordered = rule.options.filter(o => !options.has(o.id)).sort((a, b) =>
        Number(active(b.id)) - Number(active(a.id)) || Number(b.isDefault) - Number(a.isDefault) || numericId(a.id) - numericId(b.id))
      for (const o of ordered) {
        const name = comparable(label(product, rule, o, fixed.has(rule.id)))
        if (seen.has(name)) options.add(o.id)
        else seen.add(name)
      }
    }
  }
  return { components, rules, options }
}

/**
 * Qué verá el cliente en el sitio si se guarda el producto con estas opciones a la venta.
 * @param active si la opción queda a la venta en el complejo.
 */
export function webPreview(product: WebProduct, active: (optionId: string) => boolean, available: boolean): WebPreview {
  const hiddenRules = new Set<string>()
  // El sitio solo recibe las opciones con renglón; una regla con opciones pero ninguna a la venta no le llega.
  const received = product.rules.flatMap(rule => {
    const options = rule.options.filter(o => active(o.id))
    if (rule.options.length > 0 && options.length === 0) {
      hiddenRules.add(rule.id)
      return []
    }
    return [{ ...rule, options }]
  })

  const { components, visible } = organize(product, received, active)

  // El sitio se queda con la mejor de dos reglas repetidas de un componente: una pregunta solo deja el producto
  // agotado si ninguna otra del mismo tipo en su componente alcanza el mínimo.
  const short = (rule: ModifierRule) => !isIceRule(rule) && rule.options.length < rule.min
  const soldOutBy = visible.flatMap(g => g.rules.filter(rule =>
    short(rule) && !g.rules.some(other => other !== rule && other.kind === rule.kind && !short(other))))
    .map(rule => product.rules.find(r => r.id === rule.id)!)
  return { components, hiddenRules, soldOutBy, soldOut: !available || soldOutBy.length > 0 }
}
