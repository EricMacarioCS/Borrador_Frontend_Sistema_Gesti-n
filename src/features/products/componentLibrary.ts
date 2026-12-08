/**
 * Biblioteca para armar productos sin escribir todo a mano: los componentes de combo y las reglas que ya existen en la
 * cadena, agrupados por lo que se ve (títulos, opciones y precios adicionales). Copiar uno trae los IDs de Vista de su
 * variante más usada, de preferencia una con IDs reales. No hay tabla de plantillas: todo sale de los productos que ya están en la base.
 */
import type { ModifierRule, Product } from '@/domain/models'
import { normalizeText, rankBy } from '@/shared/lib/text'
import { groupRules } from './ruleGroups'

export interface LibraryItem {
  /** Firma del contenido: dos productos con el mismo contenido comparten la misma. */
  key: string
  title: string
  rules: ModifierRule[]
  /** En cuántos productos aparece. */
  uses: number
  /** Algunos productos donde se usa, para reconocerlo. */
  examples: string[]
  search: string
  /** De dónde sale: un componente de otro combo o un producto suelto de la cadena. */
  source?: 'product'
  /** Para los productos: su categoría. */
  category?: string
}

/** Un ID de Vista real es un número; los demás los inventó el sistema a partir del nombre. */
export const isVistaId = (value: string | null | undefined) => !!value && /^\d+$/.test(value.trim())

/**
 * Lo que ve quien elige: títulos, tipo, mínimo y máximo, opciones y precios. Los IDs de Vista no cuentan: dos copias
 * que solo cambian en ellos se verían repetidas en la lista.
 */
const ruleSignature = (rule: ModifierRule) => JSON.stringify([
  normalizeText(rule.title), rule.kind, rule.min, rule.max, rule.options.map(o => [normalizeText(o.name), o.extraCents])
])
/** La copia exacta, con IDs de Vista y predeterminadas. */
const exactSignature = (rules: ModifierRule[]) => JSON.stringify(rules.map(r => r.options.map(o => [o.apiId ?? '', o.isDefault])))
const allVista = (rules: ModifierRule[]) => rules.every(r => r.options.every(o => isVistaId(o.apiId)))

interface Entry { title: string; rules: ModifierRule[]; product: string; productId: string; signature: string }

function collect(entries: Entry[]): LibraryItem[] {
  const groups = new Map<string, Entry[]>()
  for (const entry of entries) groups.set(entry.signature, [...(groups.get(entry.signature) ?? []), entry])
  return [...groups.entries()].map(([key, list]) => {
    // Se copia la variante más usada, de preferencia una con IDs de Vista reales.
    const variants = new Map<string, Entry[]>()
    for (const entry of list) { const k = exactSignature(entry.rules); variants.set(k, [...(variants.get(k) ?? []), entry]) }
    const best = [...variants.values()].sort((a, b) => Number(allVista(b[0]!.rules)) - Number(allVista(a[0]!.rules)) || b.length - a.length)[0]![0]!
    const products = [...new Map(list.map(e => [e.productId, e.product])).values()]
    const words = [best.title, ...best.rules.flatMap(rule => [rule.title, ...rule.options.map(o => o.name)]), ...products.slice(0, 3)]
    return { key, title: best.title, rules: best.rules, uses: products.length, examples: products.slice(0, 3), search: normalizeText(words.join(' ')) }
  }).sort((a, b) => b.uses - a.uses || a.title.localeCompare(b.title, 'es'))
}

/** Componentes de los combos de la cadena (sin contar el producto que se está editando). */
export function componentLibrary(products: Product[], exceptProductId?: string): LibraryItem[] {
  return collect(products
    .filter(p => p.structure === 'combo' && p.id !== exceptProductId)
    .flatMap(p => groupRules(p.rules)
      .filter(group => group.title.trim())
      .map(group => ({
        title: group.title.trim(), rules: group.rules, product: p.name, productId: p.id,
        signature: JSON.stringify([normalizeText(group.title), group.rules.map(ruleSignature)])
      }))))
}

/**
 * Un producto suelto de la cadena (por ejemplo, Salchipapas) convertido en componente de combo, como los arma Vista:
 * una regla con el producto como única opción (con su ID de Vista) y después las reglas propias del producto.
 */
export function productComponents(products: Product[], exceptProductId?: string): LibraryItem[] {
  return products
    .filter(p => p.structure !== 'combo' && p.id !== exceptProductId)
    .map(p => {
      const size = 'Selecciona el tamaño'
      const taken = p.rules.some(r => r.kind === 'size' && normalizeText(r.title) === normalizeText(size))
      const item: ModifierRule = {
        id: `producto-${p.id}`, title: taken ? 'Elige el producto' : size, kind: 'size', min: 1, max: 1, group: null, groupOrder: 0,
        options: [{ id: `producto-${p.id}-o`, apiId: p.apiId, name: p.name, extraCents: 0, isDefault: true }]
      }
      const words = [p.name, p.category.name, ...p.rules.flatMap(rule => [rule.title, ...rule.options.map(o => o.name)])]
      return { key: `producto-${p.id}`, title: p.name, rules: [item, ...p.rules], uses: p.complexCount, examples: [], search: normalizeText(words.join(' ')), source: 'product' as const, category: p.category.name }
    })
    .sort((a, b) => a.title.localeCompare(b.title, 'es'))
}

/** Reglas sueltas de todos los productos (por ejemplo, «Cantidad de hielo»). */
export function ruleLibrary(products: Product[], exceptProductId?: string): LibraryItem[] {
  return collect(products
    .filter(p => p.id !== exceptProductId)
    .flatMap(p => p.rules.map(rule => ({ title: rule.title.trim(), rules: [rule], product: p.name, productId: p.id, signature: ruleSignature(rule) }))))
}

/**
 * Lo que coincide con la búsqueda (todas las palabras, sin importar acentos ni ®): primero lo que se llama así
 * y después lo que solo lo trae en una opción. Entre iguales, los más usados primero.
 */
export function searchLibrary(items: LibraryItem[], query: string, limit = 8): LibraryItem[] {
  return rankBy(items, query, item => item.title, item => item.search).slice(0, limit)
}

/** «Coca-Cola®, Sprite®, Fanta® y 4 más». */
export function optionSummary(rule: ModifierRule, shown = 3): string {
  const names = rule.options.map(o => o.name)
  if (names.length <= shown) return names.join(', ')
  return `${names.slice(0, shown).join(', ')} y ${names.length - shown} más`
}
