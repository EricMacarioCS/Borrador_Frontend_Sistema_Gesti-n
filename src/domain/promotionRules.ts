/**
 * Reglas estructuradas de las promociones (contrato de promociones v1): opciones, valores por defecto, resumen en
 * palabras y la misma validación que el servidor. Gestión solo captura; el motor de la página web aplica el descuento.
 */
import type { PromotionBenefit, PromotionRules, PromotionTarget, QuotaPeriod } from './models'

/** Días en el orden en que se leen (lunes primero); el valor sigue la convención de la base: 0 = domingo. */
export const WEEKDAYS = [
  { day: 1, short: 'L', name: 'lunes', plural: 'lunes' },
  { day: 2, short: 'M', name: 'martes', plural: 'martes' },
  { day: 3, short: 'M', name: 'miércoles', plural: 'miércoles' },
  { day: 4, short: 'J', name: 'jueves', plural: 'jueves' },
  { day: 5, short: 'V', name: 'viernes', plural: 'viernes' },
  { day: 6, short: 'S', name: 'sábado', plural: 'sábados' },
  { day: 0, short: 'D', name: 'domingo', plural: 'domingos' }
] as const

export const BENEFITS: { value: PromotionBenefit | null; label: string; hint: string }[] = [
  { value: null, label: 'Solo informativa', hint: 'Se muestra en el sitio, pero no descuenta nada al cobrar.' },
  { value: '2x1', label: '2×1', hint: 'En cada par, uno sale gratis.' },
  { value: 'percent', label: 'Porcentaje', hint: 'Un porcentaje menos sobre el precio.' },
  { value: 'fixed-amount', label: 'Pesos de descuento', hint: 'Una cantidad fija menos.' },
  { value: 'fixed-price', label: 'Precio fijo', hint: 'Se cobra un precio especial.' },
  { value: 'free-product', label: 'Producto gratis', hint: 'Se regala un producto de dulcería.' }
]

export const TARGETS: { value: PromotionTarget; label: string }[] = [
  { value: 'tickets', label: 'Boletos' },
  { value: 'concessions', label: 'Dulcería' },
  { value: 'both', label: 'Boletos y dulcería' }
]

export const QUOTA_PERIODS: { value: QuotaPeriod; label: string; phrase: string }[] = [
  { value: 'day', label: 'Por día', phrase: 'al día' },
  { value: 'week', label: 'Por semana', phrase: 'a la semana' },
  { value: 'month', label: 'Por mes', phrase: 'al mes' },
  { value: 'semester', label: 'Por semestre', phrase: 'al semestre' },
  { value: 'validity', label: 'En toda la vigencia', phrase: 'en toda la vigencia' }
]

export const MAX_TICKETS = 99

/** Una promoción nueva: solo informativa, en boletos, sin restricciones; no acumulable, en línea y sin folio. */
export const defaultRules = (): PromotionRules => ({
  appliesTo: 'tickets', benefit: null, percent: null, amountCents: null, giftProductId: null,
  weekdays: null, roomTypes: null, projections: [], startsFrom: null, startsUntil: null,
  minTickets: null, maxTickets: null, quotaPerMember: null, quotaPeriod: null,
  stackable: false, online: true, requiresCode: false
})

/** Lo que conviene al elegir un tipo en una promoción nueva; el usuario lo puede cambiar. */
export function suggestedRules(kind: string, rules: PromotionRules): Partial<PromotionRules> {
  switch (kind) {
    case '2x1': return { benefit: '2x1', appliesTo: 'tickets', minTickets: rules.minTickets ?? 2 }
    case 'descuento': return { benefit: 'percent' }
    case 'precio_especial': return { benefit: 'fixed-price' }
    case 'combo': return { appliesTo: rules.appliesTo === 'tickets' ? 'concessions' : rules.appliesTo }
    default: return {}
  }
}

/** Al cambiar el beneficio solo queda el dato que usa (como exige la base). */
export function withBenefit(rules: PromotionRules, benefit: PromotionBenefit | null): PromotionRules {
  const keepAmount = benefit === 'fixed-amount' || benefit === 'fixed-price'
  return {
    ...rules, benefit,
    percent: benefit === 'percent' ? rules.percent : null,
    amountCents: keepAmount ? rules.amountCents : null,
    giftProductId: benefit === 'free-product' ? rules.giftProductId : null,
    appliesTo: benefit === '2x1' ? 'tickets' : rules.appliesTo,
    minTickets: benefit === '2x1' && rules.minTickets === null ? 2 : rules.minTickets
  }
}

export const includesTickets = (r: Pick<PromotionRules, 'appliesTo'>) => r.appliesTo !== 'concessions'

const listJoin = (items: string[]) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} y ${items.at(-1)}`

/** «Los martes», «Viernes, sábados y domingos», «De lunes a viernes». */
export function daysText(weekdays: number[] | null) {
  if (!weekdays || weekdays.length === 7) return 'Todos los días'
  const ordered = WEEKDAYS.filter(d => weekdays.includes(d.day))
  const key = ordered.map(d => d.day).join()
  if (key === '1,2,3,4,5') return 'De lunes a viernes'
  if (key === '6,0') return 'Sábados y domingos'
  const text = listJoin(ordered.map(d => d.plural))
  return ordered.length === 1 ? `Los ${text}` : text.charAt(0).toUpperCase() + text.slice(1)
}

export interface RulesContext {
  roomTypeName: (code: string) => string
  projectionName: (code: string) => string
  productName: (id: string) => string
  formatMoney: (cents: number) => string
}

/** El beneficio en una frase: «2×1 en boletos», «20 % de descuento en dulcería». */
export function benefitText(r: PromotionRules, ctx: Pick<RulesContext, 'productName' | 'formatMoney'>) {
  const target = TARGETS.find(t => t.value === r.appliesTo)!.label.toLowerCase()
  switch (r.benefit) {
    case null: return 'Solo informativa: no descuenta al cobrar'
    case '2x1': return `2×1 en ${target}`
    case 'percent': return `${r.percent ?? '—'} % de descuento en ${target}`
    case 'fixed-amount': return `${r.amountCents === null ? '—' : ctx.formatMoney(r.amountCents)} menos en ${target}`
    case 'fixed-price': return `Precio especial de ${r.amountCents === null ? '—' : ctx.formatMoney(r.amountCents)} en ${target}`
    case 'free-product': return `Regalo: ${r.giftProductId ? ctx.productName(r.giftProductId) : 'elige el producto'}`
  }
}

/**
 * Las condiciones en frases cortas, en el orden en que las revisa el motor. Sala y formato van juntos porque una
 * función debe cumplir los dos («Salas Tradicional, en 2D»). No promete montos finales: los calcula la página web.
 */
export function conditionsText(r: PromotionRules, ctx: RulesContext): string[] {
  const lines = [daysText(r.weekdays)]
  if (r.startsFrom && r.startsUntil) lines.push(`Funciones de ${r.startsFrom} a ${r.startsUntil}`)
  else if (r.startsFrom) lines.push(`Funciones desde las ${r.startsFrom}`)
  else if (r.startsUntil) lines.push(`Funciones hasta las ${r.startsUntil}`)
  if (includesTickets(r)) {
    const rooms = r.roomTypes?.length ? `Salas ${listJoin(r.roomTypes.map(ctx.roomTypeName))}` : 'Todas las salas'
    const formats = r.projections.length ? `en ${listJoin(r.projections.map(ctx.projectionName))}` : 'en cualquier formato'
    lines.push(`${rooms}, ${formats}`)
    if (r.minTickets && r.maxTickets) lines.push(`De ${r.minTickets} a ${r.maxTickets} boletos por compra`)
    else if (r.minTickets) lines.push(`Mínimo ${r.minTickets} ${r.minTickets === 1 ? 'boleto' : 'boletos'} por compra`)
    else if (r.maxTickets) lines.push(`Hasta ${r.maxTickets} ${r.maxTickets === 1 ? 'boleto' : 'boletos'} con descuento por compra`)
  }
  if (r.quotaPerMember && r.quotaPeriod) {
    const period = QUOTA_PERIODS.find(p => p.value === r.quotaPeriod)!.phrase
    lines.push(`${r.quotaPerMember} ${r.quotaPerMember === 1 ? 'vez' : 'veces'} por socio ${period}`)
  }
  lines.push([r.stackable ? 'Acumulable' : 'No acumulable', r.online ? 'en línea' : 'solo en taquilla', r.requiresCode ? 'con folio' : 'sin folio'].join(' · '))
  return lines
}

/** El primer problema de las reglas, con el mismo criterio que el servidor; `null` si están bien. */
export function rulesProblem(r: PromotionRules): string | null {
  if (r.benefit === 'percent' && (r.percent === null || !(r.percent > 0 && r.percent <= 100))) return 'El porcentaje de descuento va de más de 0 a 100.'
  if (r.benefit === 'percent' && Math.round(r.percent! * 100) !== r.percent! * 100) return 'El porcentaje admite hasta dos decimales.'
  if (r.benefit === 'fixed-amount' && (r.amountCents === null || r.amountCents <= 0)) return 'Escribe cuántos pesos se descuentan.'
  if (r.benefit === 'fixed-price' && r.amountCents === null) return 'Escribe el precio especial.'
  if (r.benefit === 'free-product' && !r.giftProductId) return 'Elige el producto que se regala.'
  if (r.weekdays && r.weekdays.length === 0) return 'Elige al menos un día, o deja «Todos los días».'
  if (r.roomTypes && r.roomTypes.length === 0) return 'Elige al menos un tipo de sala, o deja «Todas».'
  if (r.startsFrom && r.startsUntil && r.startsUntil <= r.startsFrom)
    return 'La hora final debe ser después de la inicial. Un horario no puede cruzar la medianoche (por ejemplo, de 22:00 a 01:00): si lo necesitas, crea dos promociones.'
  const tickets = (n: number | null) => n !== null && !(Number.isInteger(n) && n >= 1 && n <= MAX_TICKETS)
  if (tickets(r.minTickets) || tickets(r.maxTickets)) return `Los boletos por compra van de 1 a ${MAX_TICKETS}.`
  if (r.minTickets !== null && r.maxTickets !== null && r.maxTickets < r.minTickets) return 'El máximo de boletos no puede ser menor que el mínimo.'
  if ((r.quotaPerMember === null) !== (r.quotaPeriod === null)) return 'El cupo por socio necesita cuántas veces y en qué periodo.'
  if (r.quotaPerMember !== null && !(Number.isInteger(r.quotaPerMember) && r.quotaPerMember >= 1 && r.quotaPerMember <= 1000)) return 'El cupo por socio va de 1 a 1000.'
  return null
}
