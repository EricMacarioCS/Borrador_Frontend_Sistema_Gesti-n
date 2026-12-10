import { describe, expect, it } from 'vitest'
import { benefitText, conditionsText, daysText, defaultRules, rulesProblem, suggestedRules, withBenefit } from './promotionRules'

const ctx = {
  roomTypeName: (code: string) => ({ traditional: 'Tradicional', vip: 'VIP' })[code] ?? code,
  projectionName: (code: string) => code.toUpperCase(),
  productName: () => 'Palomitas',
  formatMoney: (cents: number) => `$${cents / 100}`
}

describe('reglas de promociones', () => {
  it('los días se leen como frase, con domingo = 0', () => {
    expect(daysText(null)).toBe('Todos los días')
    expect(daysText([2])).toBe('Los martes')
    expect(daysText([1, 2, 3, 4, 5])).toBe('De lunes a viernes')
    expect(daysText([0, 6])).toBe('Sábados y domingos')
    expect(daysText([0, 5, 6])).toBe('Viernes, sábados y domingos')
  })

  it('el 2×1 de los martes se resume como lo aplica el motor: sala y formato juntos', () => {
    const rules = { ...defaultRules(), benefit: '2x1' as const, weekdays: [2], roomTypes: ['traditional'], projections: ['2d'], minTickets: 2 }
    expect(benefitText(rules, ctx)).toBe('2×1 en boletos')
    expect(conditionsText(rules, ctx)).toEqual([
      'Los martes', 'Salas Tradicional, en 2D', 'Mínimo 2 boletos por compra', 'No acumulable · en línea · sin folio'
    ])
  })

  it('en dulcería no se habla de salas ni de boletos', () => {
    const rules = { ...defaultRules(), benefit: 'percent' as const, percent: 15, appliesTo: 'concessions' as const, minTickets: 2, quotaPerMember: 1, quotaPeriod: 'week' as const }
    expect(benefitText(rules, ctx)).toBe('15 % de descuento en dulcería')
    expect(conditionsText(rules, ctx)).toEqual(['Todos los días', '1 vez por socio a la semana', 'No acumulable · en línea · sin folio'])
  })

  it('al elegir el tipo de una promoción nueva se propone el beneficio', () => {
    expect(suggestedRules('2x1', defaultRules())).toMatchObject({ benefit: '2x1', appliesTo: 'tickets', minTickets: 2 })
    expect(suggestedRules('descuento', defaultRules())).toEqual({ benefit: 'percent' })
    expect(suggestedRules('combo', defaultRules())).toEqual({ appliesTo: 'concessions' })
    expect(suggestedRules('beneficio_nivel', defaultRules())).toEqual({})
  })

  it('al cambiar el beneficio solo queda el dato que usa', () => {
    const percent = withBenefit({ ...defaultRules(), amountCents: 500, giftProductId: '9' }, 'percent')
    expect(percent).toMatchObject({ benefit: 'percent', amountCents: null, giftProductId: null })
    const twoForOne = withBenefit({ ...defaultRules(), appliesTo: 'both', percent: 20 }, '2x1')
    expect(twoForOne).toMatchObject({ appliesTo: 'tickets', percent: null, minTickets: 2 })
  })

  it('valida igual que el servidor', () => {
    const base = defaultRules()
    expect(rulesProblem(base)).toBeNull()
    expect(rulesProblem({ ...base, benefit: 'percent', percent: 0 })).toMatch(/más de 0 a 100/)
    expect(rulesProblem({ ...base, benefit: 'percent', percent: 12.345 })).toMatch(/dos decimales/)
    expect(rulesProblem({ ...base, benefit: 'fixed-amount', amountCents: 0 })).toMatch(/pesos/)
    expect(rulesProblem({ ...base, benefit: 'fixed-price', amountCents: 0 })).toBeNull()
    expect(rulesProblem({ ...base, benefit: 'free-product' })).toMatch(/producto/)
    expect(rulesProblem({ ...base, startsFrom: '22:00', startsUntil: '01:00' })).toMatch(/medianoche/)
    expect(rulesProblem({ ...base, minTickets: 4, maxTickets: 2 })).toMatch(/menor que el mínimo/)
    expect(rulesProblem({ ...base, quotaPerMember: 2 })).toMatch(/periodo/)
  })
})
