/**
 * Componentes de un combo. En la base no hay tabla de componentes: cada regla guarda el suyo en
 * `grupo_titulo` + `grupo_orden` (por ejemplo «Selecciona tu bebida», 2). Dos componentes pueden llamarse igual
 * (dos «Selecciona tu refresco») si su orden es distinto, así que la llave es el par.
 */
import type { ModifierRule } from '@/domain/models'

type Grouped = Pick<ModifierRule, 'group' | 'groupOrder'>

export const groupKey = (rule: Grouped) => JSON.stringify([rule.group ?? '', rule.groupOrder])

export interface RuleGroup<R extends Grouped> {
  key: string
  title: string
  order: number
  rules: R[]
}

/** Agrupa en el orden en que aparecen (el servidor ya las manda por `grupo_orden`). */
export function groupRules<R extends Grouped>(rules: R[], keyOf: (rule: R) => string = groupKey): RuleGroup<R>[] {
  const groups = new Map<string, RuleGroup<R>>()
  for (const rule of rules) {
    const key = keyOf(rule)
    const group = groups.get(key) ?? { key, title: rule.group ?? '', order: rule.groupOrder, rules: [] }
    group.rules.push(rule)
    groups.set(key, group)
  }
  return [...groups.values()]
}

/** Orden para un componente nuevo: después de todos los que ya existen. */
export const nextGroupOrder = (rules: Grouped[]) => Math.max(0, ...rules.map(rule => rule.groupOrder)) + 1

/** «Selecciona tu bebida · Elige el sabor»: en los combos el título solo no dice de qué parte es. */
export const ruleLabel = (rule: Pick<ModifierRule, 'group' | 'title'>) => (rule.group ? `${rule.group} · ${rule.title}` : rule.title)

/** Etiquetas para las listas: en un combo, sus componentes; en los demás, sus reglas. */
export function ruleTags(product: { structure: string; rules: ModifierRule[] }): { key: string; label: string }[] {
  if (product.structure !== 'combo') return product.rules.map(rule => ({ key: rule.id, label: `${rule.title} (${rule.options.length})` }))
  return groupRules(product.rules).map(group => ({ key: group.key, label: group.title || 'Sin componente' }))
}
