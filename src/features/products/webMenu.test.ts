import { describe, expect, it } from 'vitest'
import type { ModifierKind, ModifierRule } from '@/domain/models'
import { componentKey, ownRules, scrapedDuplicates, webDuplicates, webPreview, type WebProduct } from './webMenu'

let next = 0
function rule(group: string, groupOrder: number, kind: ModifierKind, min: number, options: [name: string, apiId?: string][], title = 'Elige'): ModifierRule {
  const id = `r${++next}`
  return {
    id, title, kind, min, max: Math.max(min, 1), group, groupOrder,
    options: options.map(([name, apiId], i) => ({ id: `${id}-${i}`, apiId: apiId ?? null, name, extraCents: 0, isDefault: false }))
  }
}
const ids = (...rules: ModifierRule[]) => new Set(rules.flatMap(r => r.options.map(o => o.id)))
const status = (preview: ReturnType<typeof webPreview>, r: ModifierRule) => preview.components.get(componentKey(r))

// El Combo Clásico de Cinépolis Vice City (producto 6976): dos generaciones del scraping en el mismo producto.
const oldPopcorn = rule('Selecciona el sabor de tus palomitas', 1, 'size', 1, [['Para Llevar', '16514'], ['Palomitas', '18446']])
const oldPopcornFlavor = rule('Selecciona el sabor de tus palomitas', 1, 'flavor', 1, [['Mantequilla', '16560'], ['Caramelo', '16564']])
const oldSoda = rule('Selecciona el sabor de tu refresco', 2, 'flavor', 1, [['Coca-Cola®', '14118'], ['Sprite®', '17571']])
const oldIce = rule('Selecciona el sabor de tu refresco', 2, 'choice', 1, [['Hielo Regular'], ['Sin Hielo']], 'Cantidad de hielo')
const oldHotDog = rule('Selecciona el tamaño de tu hot dog', 4, 'flavor', 1, [['Chico', '25840'], ['Jumbo', '25841']])
const newPopcorn = rule('Selecciona tu Palomitas para llevar', 1, 'flavor', 1, [['Mantequilla', '16560'], ['Caramelo', '16564']])
const newSoda = rule('Selecciona tu Refresco jumbo', 1, 'flavor', 1, [['Coca-Cola®', '17327'], ['Sprite®', '17756']])
const newHotDog = rule('Selecciona tu Hot dog individual vip', 1, 'flavor', 1, [['Tradicional', '29228'], ['Texas Dog', '29230']])
const classicRules = [oldPopcorn, oldPopcornFlavor, oldSoda, oldIce, oldHotDog, newPopcorn, newSoda, newHotDog]
const classic: WebProduct = {
  apiId: '15746', name: 'Combo Clásico', structure: 'combo', rules: classicRules,
  description: '1 palomitas para llevar (285 gr), 1 refresco jumbo (1.2 ltr) y 1 hot dog.'
}

describe('lo que muestra el sitio (toe2) de un producto del menú', () => {
  it('Combo Clásico con los componentes viejos apagados: no salen y el combo sigue a la venta', () => {
    const preview = webPreview(classic, id => ids(newPopcorn, newSoda, newHotDog).has(id), true)
    for (const old of [oldPopcorn, oldSoda, oldHotDog]) expect(status(preview, old)).toEqual({ shown: false, reason: 'empty' })
    for (const current of [newPopcorn, newSoda, newHotDog]) expect(status(preview, current)).toEqual({ shown: true })
    expect(preview.soldOut).toBe(false)
  })

  it('Combo Clásico con todo encendido: el sitio solo muestra la versión «Selecciona tu …»', () => {
    const preview = webPreview(classic, () => true, true)
    expect(status(preview, oldPopcorn)).toMatchObject({ shown: false, reason: 'replaced', by: 'Selecciona tu Palomitas para llevar' })
    expect(status(preview, oldSoda)).toMatchObject({ shown: false, reason: 'replaced', by: 'Selecciona tu Refresco jumbo' })
    expect(status(preview, oldHotDog)).toMatchObject({ shown: false, reason: 'replaced', by: 'Selecciona tu Hot dog individual vip' })
    expect(preview.soldOut).toBe(false)
  })

  it('en otros combos, el componente viejo se oculta si hay un «Selecciona tu …» de la misma familia y orden', () => {
    const oldNachos = rule('Selecciona el sabor de tus nachos', 1, 'flavor', 1, [['Queso']])
    const newNachos = rule('Selecciona tu Nachos individuales', 1, 'flavor', 1, [['Queso']])
    const icee = rule('Selecciona el sabor de tu ICEE®', 2, 'flavor', 1, [['Cereza']])
    const icee1 = rule('Selecciona el sabor de tu ICEE® 1', 2, 'flavor', 1, [['Cereza']])
    const preview = webPreview({ apiId: '1', name: 'Combo Nachos', structure: 'combo', description: '', rules: [oldNachos, newNachos, icee, icee1] }, () => true, true)
    expect(status(preview, oldNachos)).toMatchObject({ shown: false, reason: 'replaced', by: 'Selecciona tu Nachos individuales' })
    expect(status(preview, icee)).toMatchObject({ shown: false, reason: 'replaced', by: 'Selecciona el sabor de tu ICEE® 1' })
    expect(status(preview, icee1)).toEqual({ shown: true })
  })

  it('una pregunta sin nada a la venta desaparece; una con menos opciones que su mínimo deja el producto agotado', () => {
    const flavors = rule('Helado', 1, 'flavor', 2, [['Vainilla'], ['Fresa'], ['Chocolate']], 'Elige 2 sabores')
    const toppings = rule('Helado', 1, 'extra', 1, [['Nuez']], 'Topping')
    const product: WebProduct = { apiId: '2', name: 'Helado doble', structure: 'compound', description: '', rules: [flavors, toppings] }
    const vanilla = flavors.options[0]!.id
    const preview = webPreview(product, id => id === vanilla, true)
    expect(preview.hiddenRules.has(toppings.id)).toBe(true)
    expect(preview.soldOutBy).toEqual([flavors])
    expect(preview.soldOut).toBe(true)
  })

  it('el hielo nunca deja agotado un producto, y uno marcado no disponible sale agotado', () => {
    const ice = rule('Refresco', 1, 'choice', 2, [['Hielo Regular'], ['Sin Hielo']], 'Cantidad de hielo')
    const soda: WebProduct = { apiId: '3', name: 'Refresco', structure: 'compound', description: '', rules: [ice] }
    expect(webPreview(soda, id => id === ice.options[0]!.id, true).soldOut).toBe(false)
    expect(webPreview(soda, () => true, false).soldOut).toBe(true)
  })

  it('gestión esconde los repetidos solo si el componente que los reemplaza se vende en el complejo', () => {
    const current = ids(newPopcorn, newSoda, newHotDog)
    const duplicates = scrapedDuplicates(classic, id => current.has(id))
    expect(duplicates).toEqual(new Set([oldPopcorn, oldSoda, oldHotDog].map(componentKey)))
    expect(ownRules(classic, { components: duplicates })).toEqual([newPopcorn, newSoda, newHotDog])

    // Un complejo sin el hot dog nuevo a la venta: el sitio muestra el viejo, así que no es repetido.
    const noNewHotDog = ids(newPopcorn, newSoda, oldHotDog)
    const kept = scrapedDuplicates(classic, id => noNewHotDog.has(id))
    expect(kept.has(componentKey(oldHotDog))).toBe(false)
    expect(kept.has(componentKey(oldPopcorn))).toBe(true)
  })

  it('el refresco incluido del combo: un solo tamaño, solo sabores de refresco y sin reglas repetidas', () => {
    const size = rule('Selecciona tu Refresco jumbo', 1, 'size', 1, [['Refresco', '14089'], ['Mediano', '14087']])
    size.options[0]!.isDefault = true
    const flavor = rule('Selecciona tu Refresco jumbo', 1, 'flavor', 1, [['Coca-Cola®', '17327'], ['Cereza', '22248'], ['Hielo Regular']])
    const repeated = rule('Selecciona tu Refresco jumbo', 1, 'flavor', 1, [['Sprite®', '17756']])
    const combo: WebProduct = { apiId: '9', name: 'Combo Cuates', structure: 'combo', description: '', rules: [size, flavor, repeated] }
    const found = webDuplicates(combo, () => true)
    expect([...found.options].sort()).toEqual([size.options[1]!.id, flavor.options[1]!.id, flavor.options[2]!.id].sort())
    // De dos reglas de sabor, el sitio se queda con la primera que tiene más opciones a la venta.
    expect([...found.rules]).toEqual([repeated.id])
  })

  it('dos reglas que piden lo mismo: queda la que se vende; dos opciones con el mismo nombre: una', () => {
    const old = rule('Helado', 1, 'flavor', 1, [['Vainilla', '1'], ['Fresa', '2']], 'Sabor')
    const current = rule('Helado', 1, 'flavor', 1, [['Vainilla', '1'], ['Fresa', '2'], ['Fresa®', '3']], 'Sabor')
    const product: WebProduct = { apiId: '10', name: 'Helado', structure: 'compound', description: '', rules: [old, current] }
    const selling = ids(current)
    const found = webDuplicates(product, id => selling.has(id))
    expect([...found.rules]).toEqual([old.id])
    expect([...found.options]).toEqual([current.options[2]!.id])
    // Si solo se vende la vieja, el sitio muestra la vieja.
    const onlyOld = ids(old)
    expect([...webDuplicates(product, id => onlyOld.has(id)).rules]).toEqual([current.id])
  })

  it('en el Clásico solo se ofrecen palomitas para llevar', () => {
    const size = rule('Selecciona tu Palomitas para llevar', 1, 'size', 1, [['Para Llevar', '16514'], ['Palomitas', '18446']])
    const product = { ...classic, rules: [size, newPopcorn, newSoda, newHotDog] }
    expect([...webDuplicates(product, () => true).options]).toEqual([size.options[1]!.id])
  })

  it('un componente viejo apagado que repite a uno que se vende no sale (EsAlias), aunque tenga otro orden', () => {
    const oldSodaVip = rule('Selecciona el sabor de tu refresco', 2, 'size', 1, [['Refresco', '14089']])
    const oldHotDogVip = rule('Selecciona el tamaño de tu hot dog', 4, 'size', 1, [['Hot Dog BBQ', '25839']])
    const newSodaVip = rule('Selecciona tu Refresco jumbo', 1, 'size', 1, [['Refresco', '14089']])
    const newHotDogVip = rule('Selecciona tu Hot dog individual vip', 1, 'size', 1, [['Hot Dog Individual Vip', '29258']])
    // Otro código que el Clásico: no aplica su caso especial.
    const vip: WebProduct = { apiId: '15747', name: 'Combo Clásico', structure: 'combo', description: '', rules: [oldSodaVip, oldHotDogVip, newSodaVip, newHotDogVip] }
    const selling = ids(newSodaVip, newHotDogVip)
    expect(scrapedDuplicates(vip, id => selling.has(id))).toEqual(new Set([oldSodaVip, oldHotDogVip].map(componentKey)))
  })
})
