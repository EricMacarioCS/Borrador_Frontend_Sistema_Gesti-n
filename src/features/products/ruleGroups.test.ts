import { describe, expect, it } from 'vitest'
import type { ModifierRule } from '@/domain/models'
import { groupRules, nextGroupOrder, ruleLabel, ruleTags } from './ruleGroups'

const rule = (id: string, title: string, group: string | null, groupOrder: number): ModifierRule =>
  ({ id, title, kind: 'flavor', min: 1, max: 1, options: [], group, groupOrder })

describe('componentes del combo', () => {
  it('agrupa por título y orden, aunque las reglas vengan intercaladas', () => {
    const groups = groupRules([
      rule('1', 'Tamaño', 'Palomitas', 1), rule('2', 'Sabor', 'Refresco', 1), rule('3', 'Sabor', 'Palomitas', 1)
    ])
    expect(groups.map(g => [g.title, g.rules.map(r => r.id)])).toEqual([['Palomitas', ['1', '3']], ['Refresco', ['2']]])
  })

  it('dos componentes con el mismo nombre y distinto orden son distintos', () => {
    const groups = groupRules([rule('1', 'Sabor', 'Refresco', 2), rule('2', 'Sabor', 'Refresco', 3)])
    expect(groups).toHaveLength(2)
  })

  it('un componente nuevo va después del último', () => {
    expect(nextGroupOrder([])).toBe(1)
    expect(nextGroupOrder([rule('1', 'a', 'x', 1), rule('2', 'b', 'y', 4)])).toBe(5)
  })

  it('las etiquetas de un combo dicen de qué componente es cada regla', () => {
    expect(ruleLabel(rule('1', 'Elige el sabor', 'Selecciona tu bebida', 1))).toBe('Selecciona tu bebida · Elige el sabor')
    expect(ruleLabel(rule('1', 'Tamaño', null, 0))).toBe('Tamaño')
    const combo = { structure: 'combo', rules: [rule('1', 'a', 'Palomitas', 1), rule('2', 'b', 'Palomitas', 1), rule('3', 'c', 'Refresco', 2)] }
    expect(ruleTags(combo).map(t => t.label)).toEqual(['Palomitas', 'Refresco'])
  })
})
