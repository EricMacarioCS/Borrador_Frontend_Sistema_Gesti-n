import { describe, expect, it } from 'vitest'
import type { ModifierRule, Product } from '@/domain/models'
import { componentLibrary, isVistaId, optionSummary, productComponents, ruleLibrary, searchLibrary } from './componentLibrary'

const rule = (id: string, title: string, group: string | null, groupOrder: number, names: string[], apiIds = names.map((_, i) => String(100 + i))): ModifierRule => ({
  id, title, kind: 'flavor', min: 1, max: 1, group, groupOrder,
  options: names.map((name, i) => ({ id: `${id}-o${i}`, apiId: apiIds[i] ?? null, name, extraCents: 0, isDefault: i === 0 }))
})
const product = (id: string, name: string, structure: Product['structure'], rules: ModifierRule[]): Product => ({
  id, version: 1, apiId: '1', name, description: '', imageUrl: null, category: { id: 'c', name: 'Combos' }, structure, rules, complexCount: 1
})

const drinks = ['Coca-Cola', 'Sprite', 'Fanta', 'Manzana']
const products = [
  product('1', 'Combo Clásico', 'combo', [
    rule('r1', 'Elige el sabor', 'Selecciona tu bebida', 1, drinks),
    rule('r2', 'Cantidad de hielo', 'Selecciona tu bebida', 1, ['Regular', 'Poco', 'Sin hielo']),
    rule('r3', 'Selecciona el sabor', 'Selecciona tus palomitas', 2, ['Mantequilla', 'Caramelo'])
  ]),
  product('2', 'Combo Pareja', 'combo', [
    rule('r4', 'ELIGE EL SABOR', 'Selecciona tu bebida', 1, drinks),
    rule('r5', 'Cantidad de hielo', 'Selecciona tu bebida', 1, ['Regular', 'Poco', 'Sin hielo'])
  ]),
  product('3', 'Refresco', 'compound', [rule('r6', 'Cantidad de hielo', null, 0, ['Regular', 'Poco', 'Sin hielo'])])
]

describe('biblioteca de componentes', () => {
  it('junta los componentes con el mismo contenido, aunque el título cambie de mayúsculas', () => {
    const items = componentLibrary(products)
    expect(items.map(i => [i.title, i.uses])).toEqual([['Selecciona tu bebida', 2], ['Selecciona tus palomitas', 1]])
    expect(items[0]!.rules.map(r => r.title)).toEqual(['Elige el sabor', 'Cantidad de hielo'])
    expect(items[0]!.examples).toEqual(['Combo Clásico', 'Combo Pareja'])
  })

  it('no ofrece los componentes del combo que se está editando', () => {
    expect(componentLibrary(products, '1').map(i => [i.title, i.uses])).toEqual([['Selecciona tu bebida', 1]])
  })

  it('las copias que solo cambian en IDs de Vista son una sola; se copia la que tiene IDs reales', () => {
    const fake = ['coca', 'sprite', 'fanta', 'manzana']
    const others = ['4', '5'].map(id => product(id, `Combo ${id}`, 'combo', [rule(`r${id}`, 'Elige el sabor', 'Selecciona tu bebida', 1, drinks, fake)]))
    const real = product('6', 'Combo Real', 'combo', [rule('r6', 'Elige el sabor', 'Selecciona tu bebida', 1, drinks)])
    const items = componentLibrary([...others, real]).filter(i => i.title === 'Selecciona tu bebida')
    expect(items).toHaveLength(1)
    expect(items[0]!.uses).toBe(3)
    expect(items[0]!.rules[0]!.options.map(o => o.apiId)).toEqual(['100', '101', '102', '103'])
  })

  it('un combo con dos refrescos iguales cuenta como un combo', () => {
    const twice = product('7', 'Combo Pareja', 'combo', [
      rule('a', 'Elige el sabor', 'Selecciona tu refresco', 1, drinks), rule('b', 'Elige el sabor', 'Selecciona tu refresco', 2, drinks)
    ])
    expect(componentLibrary([twice]).map(i => [i.uses, i.examples])).toEqual([[1, ['Combo Pareja']]])
  })

  it('las reglas sueltas se cuentan en todos los productos', () => {
    const ice = ruleLibrary(products).find(i => i.title === 'Cantidad de hielo')
    expect(ice?.uses).toBe(3)
  })

  it('busca por nombre, reglas, opciones y productos donde se usa, con todas las palabras', () => {
    const items = componentLibrary(products)
    expect(searchLibrary(items, 'sprite').map(i => i.title)).toEqual(['Selecciona tu bebida'])
    expect(searchLibrary(items, 'caramelo clasico').map(i => i.title)).toEqual(['Selecciona tus palomitas'])
    expect(searchLibrary(items, 'nachos')).toEqual([])
    expect(searchLibrary(items, '')).toHaveLength(2)
  })

  it('lo que se llama como la búsqueda va primero, aunque muchos combos lo traigan como opción; ® no importa', () => {
    // Siete grupos de bebida con «ICEE Grande» como opción, más usados que el componente «ICEE®».
    const drinks = Array.from({ length: 7 }, (_, i) =>
      ({ key: `b${i}`, title: `Elige tu bebida ${i}`, rules: [], uses: 20 - i, examples: [], search: 'elige tu bebida coca-cola icee grande' }))
    const icee = { key: 'icee', title: 'ICEE®', rules: [], uses: 2, examples: [], search: 'icee® sabor cereza' }
    const found = searchLibrary([...drinks, icee], 'icee', 5)
    expect(found[0]!.title).toBe('ICEE®')
    expect(found).toHaveLength(5)
    expect(searchLibrary([...drinks, icee], 'ICEE®', 5)[0]!.title).toBe('ICEE®')
    const mms = { ...icee, key: 'mms', title: "M&M's® Jumbo", search: "m&m's® jumbo" }
    expect(searchLibrary([mms], 'mms').map(i => i.key)).toEqual(['mms'])
    expect(searchLibrary([mms], "m&m's").map(i => i.key)).toEqual(['mms'])
  })

  it('resume las opciones y reconoce los IDs de Vista reales', () => {
    expect(optionSummary(products[0]!.rules[0]!)).toBe('Coca-Cola, Sprite, Fanta y 1 más')
    expect(isVistaId('22372')).toBe(true)
    expect(isVistaId('coca-cola')).toBe(false)
    expect(isVistaId(null)).toBe(false)
  })

  it('un producto suelto se vuelve componente como lo arma Vista: él mismo como opción y luego sus reglas', () => {
    const salchipapas = { ...product('8', 'Salchipapas', 'compound', [rule('x', 'Elige extra', null, 0, ['Queso', 'Chile'])]), apiId: '0000000122' }
    const items = productComponents([...products, salchipapas])
    expect(items.map(i => i.title)).toEqual(['Refresco', 'Salchipapas'])
    const item = items.find(i => i.title === 'Salchipapas')!
    expect(item.rules.map(r => [r.title, r.kind, r.min, r.max])).toEqual([['Selecciona el tamaño', 'size', 1, 1], ['Elige extra', 'flavor', 1, 1]])
    expect(item.rules[0]!.options).toMatchObject([{ name: 'Salchipapas', apiId: '0000000122', isDefault: true }])
    expect(searchLibrary(items, 'salchi').map(i => i.title)).toEqual(['Salchipapas'])
  })

  it('si el producto ya tiene «Selecciona el tamaño», su propia regla no se repite', () => {
    const sized = product('9', 'Palomitas', 'compound', [{ ...rule('y', 'Selecciona el tamaño', null, 0, ['Chica', 'Grande']), kind: 'size' }])
    expect(productComponents([sized])[0]!.rules.map(r => r.title)).toEqual(['Elige el producto', 'Selecciona el tamaño'])
  })
})
