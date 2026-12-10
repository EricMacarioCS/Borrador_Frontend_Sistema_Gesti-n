/** Tarifas, dulcería, promociones y Club. */
import { PROJECTIONS, PROMOTION_KINDS, ROOM_TYPES, TIME_ZONE, emptyPromotionRules } from '../fixtures'
import { dateInZone } from '@/shared/lib/datetime'
import type { CatalogRec, FolioRec, PriceRec, ProductRec, PromotionRec, PromotionRulesRec, RuleRec, TicketPriceHistoryRec } from '../store'
import {
  body, cents, checkVersion, fail, integer, invalid, isoDate, list, logActivity, money, nextId, noContent, nullableText, ok,
  inScope, requireChain, requireScope, route, strings, text, type Context
} from './core'
import { catalogJson, productJson } from './views'
import { ladderProblem } from '@/domain/club'

/* Tipos de boleto y tarifas */

const ticketTypeJson = (t: { id: string; version: number; name: string; description: string; isPromotional: boolean; fixedPriceCents: number | null }) => ({
  id: t.id, version: t.version, name: t.name, description: t.description, isPromotional: t.isPromotional,
  fixedPrice: t.fixedPriceCents === null ? null : money(t.fixedPriceCents)
})

route('GET', '/ticket-types', 'any', ctx => ok({ items: ctx.state.ticketTypes.map(ticketTypeJson) }))

function saveTicketType(ctx: Context, id: string | null) {
  requireChain(ctx, 'los tipos de boleto')
  const input = body(ctx)
  const name = text(input, 'name', 'el nombre', { max: 60 })
  if (ctx.state.ticketTypes.some(t => t.id !== id && t.name.toLowerCase() === name.toLowerCase())) fail(409, 'DUPLICATE', 'Ya existe un tipo de boleto con ese nombre.')
  const fixed = input.fixedPrice === null || input.fixedPrice === undefined ? null : cents(input.fixedPrice, 'El precio fijo', 'fixedPrice', 1)
  const values = { name, description: text(input, 'description', 'la descripción', { optional: true, max: 200 }), isPromotional: input.isPromotional === true, fixedPriceCents: fixed }
  if (id) {
    const current = ctx.state.ticketTypes.find(t => t.id === id) ?? fail(404, 'NOT_FOUND')
    checkVersion(current, input.version)
    Object.assign(current, values, { version: current.version + 1 })
    logActivity(ctx, 'Tarifas', `Actualizó el tipo de boleto ${name}.`)
    return ok(ticketTypeJson(current))
  }
  const created = { id: nextId(ctx.state, 'tt'), version: 1, ...values }
  ctx.state.ticketTypes.push(created)
  logActivity(ctx, 'Tarifas', `Creó el tipo de boleto ${name}.`)
  return ok(ticketTypeJson(created), 201)
}
route('POST', '/ticket-types', 'prices.manage', ctx => saveTicketType(ctx, null))
route('PUT', '/ticket-types/:id', 'prices.manage', ctx => saveTicketType(ctx, ctx.params[0]!))

const sheetJson = (complexId: string, sheet: { version: number; glassesFeeCents?: number; prices: { roomType: string; projection: string; ticketTypeId: string; priceCents: number; onlineFeeCents: number }[] }) => ({
  complexId, version: sheet.version,
  prices: sheet.prices.map(p => ({ roomType: p.roomType, projection: p.projection, ticketTypeId: p.ticketTypeId, price: money(p.priceCents), onlineFee: money(p.onlineFeeCents) })),
  glassesFee: money(sheet.glassesFeeCents ?? 0)
})

/** Topes contra errores de captura (un cero de más). Iguales a los del servidor real. */
const MAX_TICKET_PRICE_CENTS = 200_000
const MAX_GLASSES_FEE_CENTS = 10_000
const MAX_ONLINE_FEE_CENTS = 20_000

/** Lo que cambió entre dos tarifas, como lo guarda el servidor en la bitácora. */
function priceDiff(ctx: Context, before: PriceRec[], after: PriceRec[]) {
  const roomName = (code: string) => ROOM_TYPES.find(t => t.code === code)?.name ?? code
  const projectionName = (code: string) => PROJECTIONS.find(p => p.code === code)?.name ?? code
  const typeName = (id: string) => ctx.state.ticketTypes.find(t => t.id === id)?.name ?? id
  const key = (p: PriceRec) => `${p.roomType}|${p.projection}|${p.ticketTypeId}`
  const previous = new Map(before.map(p => [key(p), p]))
  const changes: TicketPriceHistoryRec['changes'] = []
  const feeRows = new Set<string>()
  let up = 0, down = 0, added = 0
  for (const p of after) {
    const old = previous.get(key(p))
    previous.delete(key(p))
    const base = { roomType: roomName(p.roomType), projection: projectionName(p.projection) }
    if (!old) { added++; changes.push({ ...base, ticketType: typeName(p.ticketTypeId), beforeCents: null, afterCents: p.priceCents }); continue }
    if (old.priceCents !== p.priceCents) {
      if (p.priceCents > old.priceCents) up++; else down++
      changes.push({ ...base, ticketType: typeName(p.ticketTypeId), beforeCents: old.priceCents, afterCents: p.priceCents })
    }
    const row = `${p.roomType}|${p.projection}`
    if (old.onlineFeeCents !== p.onlineFeeCents && !feeRows.has(row)) {
      feeRows.add(row)
      changes.push({ ...base, ticketType: 'Cargo en línea', beforeCents: old.onlineFeeCents, afterCents: p.onlineFeeCents })
    }
  }
  for (const gone of previous.values()) {
    changes.push({ roomType: roomName(gone.roomType), projection: projectionName(gone.projection), ticketType: typeName(gone.ticketTypeId), beforeCents: gone.priceCents, afterCents: null })
  }
  const summary = `Guardó la tarifa del complejo: ${up} precios suben, ${down} bajan, ${added} nuevos y ${previous.size} quitados (${after.length} en total).`
  return { summary, changes }
}

const historyJson = (h: TicketPriceHistoryRec) => ({
  id: h.id, at: h.at, actor: h.actor, summary: h.summary,
  changes: h.changes.map(c => ({ roomType: c.roomType, projection: c.projection, ticketType: c.ticketType, before: c.beforeCents === null ? null : money(c.beforeCents), after: c.afterCents === null ? null : money(c.afterCents) }))
})

route('GET', '/complexes/:id/ticket-price-history', 'prices.manage', ctx => {
  const complexId = ctx.params[0]!
  requireScope(ctx, complexId)
  if (!ctx.state.priceSheets[complexId]) fail(404, 'NOT_FOUND')
  return ok({ items: (ctx.state.ticketPriceHistory?.[complexId] ?? []).map(historyJson) })
})

route('GET', '/complexes/:id/ticket-prices', 'any', ctx => {
  requireScope(ctx, ctx.params[0]!)
  const sheet = ctx.state.priceSheets[ctx.params[0]!] ?? fail(404, 'NOT_FOUND')
  return ok(sheetJson(ctx.params[0]!, sheet))
})

route('PUT', '/complexes/:id/ticket-prices', 'prices.manage', ctx => {
  const complexId = ctx.params[0]!
  requireScope(ctx, complexId)
  const sheet = ctx.state.priceSheets[complexId] ?? fail(404, 'NOT_FOUND')
  const input = body(ctx)
  checkVersion(sheet, input.version)
  const seen = new Set<string>()
  const prices = list(input, 'prices').map(raw => {
    const p = raw as Record<string, unknown>
    const roomType = String(p.roomType)
    const projection = String(p.projection)
    const ticketTypeId = String(p.ticketTypeId)
    if (!ROOM_TYPES.some(t => t.code === roomType) || !PROJECTIONS.some(x => x.code === projection)) invalid('Combinación de sala o proyección desconocida.', 'prices')
    const type = ctx.state.ticketTypes.find(t => t.id === ticketTypeId) ?? invalid('Tipo de boleto desconocido.', 'prices')
    if (type.fixedPriceCents !== null) invalid(`${type.name} tiene precio fijo: no lleva tarifa por complejo.`, 'prices')
    const key = `${roomType}|${projection}|${ticketTypeId}`
    if (seen.has(key)) invalid('Hay precios repetidos.', 'prices')
    seen.add(key)
    const priceCents = cents(p.price, 'Un precio', 'prices', 1)
    const onlineFeeCents = cents(p.onlineFee, 'Un cargo por servicio', 'prices')
    if (priceCents > MAX_TICKET_PRICE_CENTS) invalid('Un precio pasa del tope de 2,000 pesos. Revisa que no tenga un cero de más.', 'prices')
    if (onlineFeeCents > MAX_ONLINE_FEE_CENTS) invalid('Un cargo en línea pasa del tope de 200 pesos.', 'prices')
    return { roomType, projection, ticketTypeId, priceCents, onlineFeeCents }
  })
  const before = sheet.glassesFeeCents ?? 0
  const glassesFeeCents = input.glassesFee === undefined || input.glassesFee === null ? before : cents(input.glassesFee, 'El cargo por lentes 3D', 'glassesFee')
  if (glassesFeeCents > MAX_GLASSES_FEE_CENTS) invalid('El cargo por lentes 3D pasa del tope de 100 pesos.', 'glassesFee')
  const diff = priceDiff(ctx, sheet.prices, prices)
  let { summary, changes } = diff
  if (glassesFeeCents !== before) {
    const pesos = (value: number) => `$${(value / 100).toFixed(2)}`
    const glassesSummary = `Lentes 3D: de ${pesos(before)} a ${pesos(glassesFeeCents)}.`
    summary = changes.length === 0 ? `Cambió el cargo por lentes 3D. ${glassesSummary}` : `${summary} ${glassesSummary}`
    changes = [...changes, { roomType: 'Todas', projection: '3D', ticketType: 'Lentes 3D', beforeCents: before, afterCents: glassesFeeCents }]
  }
  ctx.state.priceSheets[complexId] = { version: sheet.version + 1, prices, glassesFeeCents }
  const history = ctx.state.ticketPriceHistory ??= {}
  history[complexId] = [{ id: nextId(ctx.state, 'tph'), at: new Date(ctx.now).toISOString(), actor: ctx.user.name, summary, changes }, ...(history[complexId] ?? [])].slice(0, 50)
  logActivity(ctx, 'Tarifas', `Actualizó ${prices.length} precios de ${ctx.state.complexes.find(c => c.id === complexId)?.name}.`)
  return ok(sheetJson(complexId, ctx.state.priceSheets[complexId]))
})

/** El mismo cargo por lentes 3D en todos los complejos de la cuenta; cada uno que cambia queda en su historial. */
route('PUT', '/glasses-fee', 'prices.manage', ctx => {
  const input = body(ctx)
  if (input.glassesFee === undefined || input.glassesFee === null) invalid('Escribe el cargo por lentes 3D (0 si no se cobra).', 'glassesFee')
  const glassesFeeCents = cents(input.glassesFee, 'El cargo por lentes 3D', 'glassesFee')
  if (glassesFeeCents > MAX_GLASSES_FEE_CENTS) invalid('El cargo por lentes 3D pasa del tope de 100 pesos.', 'glassesFee')
  const pesos = (value: number) => `$${(value / 100).toFixed(2)}`
  let updated = 0
  let unchanged = 0
  for (const [complexId, sheet] of Object.entries(ctx.state.priceSheets)) {
    if (!inScope(ctx, complexId)) continue
    const before = sheet.glassesFeeCents ?? 0
    if (before === glassesFeeCents) { unchanged++; continue }
    ctx.state.priceSheets[complexId] = { ...sheet, version: sheet.version + 1, glassesFeeCents }
    const summary = `Aplicó el cargo por lentes 3D a todos los complejos. Lentes 3D: de ${pesos(before)} a ${pesos(glassesFeeCents)}.`
    const history = ctx.state.ticketPriceHistory ??= {}
    history[complexId] = [{ id: nextId(ctx.state, 'tph'), at: new Date(ctx.now).toISOString(), actor: ctx.user.name, summary,
      changes: [{ roomType: 'Todas', projection: '3D', ticketType: 'Lentes 3D', beforeCents: before, afterCents: glassesFeeCents }] }, ...(history[complexId] ?? [])].slice(0, 50)
    logActivity(ctx, 'Tarifas', `Cambió los lentes 3D de ${ctx.state.complexes.find(c => c.id === complexId)?.name} a ${pesos(glassesFeeCents)}.`)
    updated++
  }
  return ok({ glassesFee: money(glassesFeeCents), updated, unchanged })
})

/* Dulcería: productos de la cadena */

route('GET', '/product-categories', 'any', ctx => ok({ items: ctx.state.categories }))

/** Los productos son de toda la cadena: solo el administrador los define. */
const requireChainProducts = (ctx: Context) => requireChain(ctx, 'los productos de la cadena')

route('POST', '/product-categories', 'products.manage', ctx => {
  requireChainProducts(ctx)
  const name = text(body(ctx), 'name', 'el nombre', { max: 60 })
  if (ctx.state.categories.some(c => c.name.toLowerCase() === name.toLowerCase())) fail(409, 'DUPLICATE', 'Esa categoría ya existe.')
  const category = { id: nextId(ctx.state, 'cat'), name }
  ctx.state.categories.push(category)
  logActivity(ctx, 'Dulcería', `Creó la categoría ${name}.`)
  return ok(category, 201)
})

route('GET', '/products', 'any', ctx => ok({ items: ctx.state.products.map(p => productJson(ctx.state, p)) }))

function readProduct(ctx: Context, current: ProductRec | null): Omit<ProductRec, 'id' | 'version'> {
  const input = body(ctx)
  const name = text(input, 'name', 'el nombre', { max: 120 })
  if (ctx.state.products.some(p => p.id !== current?.id && p.name.toLowerCase() === name.toLowerCase())) fail(409, 'DUPLICATE', 'Ya existe un producto con ese nombre.')
  const categoryId = text(input, 'categoryId', 'la categoría')
  if (!ctx.state.categories.some(c => c.id === categoryId)) invalid('La categoría no existe.', 'categoryId')
  const structure = String(input.structure)
  if (!['simple', 'compound', 'combo'].includes(structure)) invalid('Estructura desconocida.', 'structure')
  const previous = new Map(current?.rules.map(rule => [rule.id, rule]))
  const rules: RuleRec[] = list(input, 'rules').map(raw => {
    const r = raw as Record<string, unknown>
    const title = text(r, 'title', 'el título de cada regla', { max: 80 })
    const min = integer(r, 'min', `${title}: mínimo`, 0, 20)
    const max = integer(r, 'max', `${title}: máximo`, 1, 20)
    if (min > max) invalid(`${title}: el mínimo no puede ser mayor que el máximo.`, 'rules')
    const options = list(r, 'options').map(rawOption => {
      const o = rawOption as Record<string, unknown>
      const known = typeof o.id === 'string' && !o.id.startsWith('tmp-')
      return {
        id: known ? o.id as string : nextId(ctx.state, 'opt'), apiId: nullableText(o, 'apiId', 'El ID de Vista'),
        name: text(o, 'name', 'el nombre de cada opción', { max: 80 }), extraCents: cents(o.extra, `${title}: precio adicional`, 'rules'), isDefault: o.isDefault === true
      }
    })
    if (!options.length) invalid(`${title}: agrega al menos una opción.`, 'rules')
    if (min > options.length) invalid(`${title}: pide más opciones de las que existen.`, 'rules')
    const kind = ['size', 'flavor', 'extra', 'choice'].includes(String(r.kind)) ? String(r.kind) : 'choice'
    const id = typeof r.id === 'string' && !r.id.startsWith('tmp-') ? r.id : nextId(ctx.state, 'rule')
    // Igual que el servidor: si no viene el componente, la regla conserva el que tenía.
    const group = nullableText(r, 'group', `${title}: el componente`) ?? previous.get(id)?.group ?? null
    const groupOrder = typeof r.groupOrder === 'number' ? integer(r, 'groupOrder', `${title}: orden del componente`, 0, 99) : previous.get(id)?.groupOrder ?? (structure === 'combo' ? 1 : 0)
    return { id, title, kind, min, max: Math.min(max, options.length), options, group, groupOrder }
  })
  if (structure === 'combo' && rules.some(rule => !rule.group)) invalid('En un combo cada regla va dentro de un componente con nombre (por ejemplo, «Selecciona tu bebida»).', 'rules')
  const seen = new Set<string>()
  for (const rule of rules) {
    const key = JSON.stringify([rule.group, rule.groupOrder, rule.title, rule.kind])
    if (seen.has(key)) invalid(rule.group ? `En «${rule.group}» hay dos reglas «${rule.title}» del mismo tipo. Cambia el título o el tipo de una.` : `Hay dos reglas «${rule.title}» del mismo tipo. Cambia el título o el tipo de una.`, 'rules')
    seen.add(key)
  }
  if (structure === 'simple' && rules.length) invalid('Un producto simple no tiene opciones. Cámbialo a configurable o combo.', 'structure')
  if (structure !== 'simple' && !rules.length) invalid('Agrega al menos una regla de personalización.', 'rules')
  return {
    apiId: nullableText(input, 'apiId', 'El ID de Vista'), name, description: text(input, 'description', 'la descripción', { optional: true, max: 400 }),
    imageUrl: nullableText(input, 'imageUrl', 'La imagen'), categoryId, structure, rules
  }
}

/**
 * Como el servidor: los menús pierden las opciones que ya no existen y, si se pide, las nuevas entran activas donde el
 * producto ya está. Una opción nueva de una regla existente solo entra si esa regla está en el menú; una regla nueva, si
 * su componente lo está, o siempre si el componente también es nuevo.
 */
function syncCatalogs(ctx: Context, before: ProductRec, product: ProductRec, sellNew: boolean) {
  const options = product.rules.flatMap(rule => rule.options)
  const oldOptions = new Set(before.rules.flatMap(rule => rule.options.map(o => o.id)))
  const oldRules = product.rules.filter(rule => before.rules.some(b => b.id === rule.id))
  const component = (rule: RuleRec) => `${(rule.group ?? '').trim()} | ${rule.groupOrder}`
  for (const entries of Object.values(ctx.state.catalogs)) {
    const entry = entries.find(e => e.productId === product.id)
    if (!entry) continue
    entry.options = entry.options.filter(o => options.some(option => option.id === o.optionId))
    if (!sellNew) continue
    const listed = (rule: RuleRec) => rule.options.some(o => entry.options.some(s => s.optionId === o.id))
    for (const rule of product.rules) {
      const siblings = oldRules.filter(o => component(o) === component(rule))
      const sells = oldRules.includes(rule) ? listed(rule) : !siblings.length || siblings.some(listed)
      if (!sells) continue
      for (const option of rule.options.filter(o => !oldOptions.has(o.id)))
        entry.options.push({ optionId: option.id, active: true, extraCents: option.extraCents })
    }
  }
}

route('POST', '/products', 'products.manage', ctx => {
  requireChainProducts(ctx)
  const product: ProductRec = { id: nextId(ctx.state, 'p'), version: 1, ...readProduct(ctx, null) }
  ctx.state.products.push(product)
  logActivity(ctx, 'Dulcería', `Creó el producto ${product.name}.`)
  return ok(productJson(ctx.state, product), 201)
})

route('PUT', '/products/:id', 'products.manage', ctx => {
  requireChainProducts(ctx)
  const product = ctx.state.products.find(p => p.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  checkVersion(product, body(ctx).version)
  const before = structuredClone(product)
  Object.assign(product, readProduct(ctx, product), { version: product.version + 1 })
  syncCatalogs(ctx, before, product, body(ctx).sellNewInComplexes === true)
  logActivity(ctx, 'Dulcería', `Actualizó el producto ${product.name}.`)
  return ok(productJson(ctx.state, product))
})

/* Dulcería: catálogo, precios y disponibilidad de cada complejo */

route('GET', '/complexes/:id/catalog', 'any', ctx => {
  requireScope(ctx, ctx.params[0]!)
  const entries = ctx.state.catalogs[ctx.params[0]!] ?? fail(404, 'NOT_FOUND')
  return ok({ items: entries.map(entry => catalogJson(ctx.state, ctx.params[0]!, entry)) })
})

route('PUT', '/complexes/:id/catalog/:productId', 'products.manage', ctx => {
  const [complexId, productId] = ctx.params as [string, string]
  requireScope(ctx, complexId)
  const entries = ctx.state.catalogs[complexId] ?? fail(404, 'NOT_FOUND')
  const product = ctx.state.products.find(p => p.id === productId) ?? fail(404, 'NOT_FOUND')
  const input = body(ctx)
  const priceCents = cents(input.price, 'El precio', 'price', 1)
  const optionIds = product.rules.flatMap(rule => rule.options.map(option => option.id))
  const options = list(input, 'optionSettings').map(raw => {
    const o = raw as Record<string, unknown>
    if (!optionIds.includes(String(o.optionId))) invalid('Opción desconocida.', 'optionSettings')
    return { optionId: String(o.optionId), active: o.active !== false, extraCents: cents(o.extra, 'Un precio adicional', 'optionSettings') }
  })
  let entry = entries.find(e => e.productId === productId)
  // Como el servidor: lo apagado en una pregunta que sigue a la venta conserva su renglón (el sitio lo muestra
  // «Agotado»); una pregunta apagada completa se quita del menú, y lo que nunca estuvo en él no se agrega.
  const ruleOf = new Map(product.rules.flatMap(rule => rule.options.map(option => [option.id, rule.id] as const)))
  const selling = new Set(options.filter(o => o.active).map(o => ruleOf.get(o.optionId)))
  const listed = new Set(entry?.options.map(o => o.optionId) ?? [])
  const keep = (o: { optionId: string; active: boolean }) => o.active || (selling.has(ruleOf.get(o.optionId)) && listed.has(o.optionId))
  // Igual que el servidor: qué opciones se venden lo decide el personal; la disponibilidad se marca a mano.
  const complexName = ctx.state.complexes.find(c => c.id === complexId)?.name
  if (entry) {
    checkVersion(entry, input.version)
    if (entry.priceCents !== priceCents) {
      // Igual que historial_producto: cada cambio de precio queda registrado.
      (ctx.state.priceHistory[complexId] ??= []).unshift({ id: nextId(ctx.state, 'ph'), productId, previousCents: entry.priceCents, newCents: priceCents, changedAt: new Date(ctx.now).toISOString() })
      logActivity(ctx, 'Dulcería', `Cambió el precio de ${product.name} en ${complexName}.`)
    }
    // Como el servidor: las opciones que no vienen conservan su ajuste.
    const kept = entry.options.filter(old => !options.some(o => o.optionId === old.optionId))
    Object.assign(entry, { priceCents, available: input.available !== false, options: [...kept, ...options.filter(keep)], version: entry.version + 1 })
  } else {
    entry = { productId, version: 1, priceCents, available: input.available !== false, options: options.filter(keep) } satisfies CatalogRec
    entries.push(entry)
    logActivity(ctx, 'Dulcería', `Agregó ${product.name} al catálogo de ${complexName}.`)
  }
  return ok(catalogJson(ctx.state, complexId, entry))
})

route('DELETE', '/complexes/:id/catalog/:productId', 'products.manage', ctx => {
  const [complexId, productId] = ctx.params as [string, string]
  requireScope(ctx, complexId)
  const entries = ctx.state.catalogs[complexId] ?? fail(404, 'NOT_FOUND')
  const entry = entries.find(e => e.productId === productId) ?? fail(404, 'NOT_FOUND')
  checkVersion(entry, Number(ctx.request.query.get('version')))
  ctx.state.catalogs[complexId] = entries.filter(e => e !== entry)
  logActivity(ctx, 'Dulcería', `Quitó ${ctx.state.products.find(p => p.id === productId)?.name} del catálogo de ${ctx.state.complexes.find(c => c.id === complexId)?.name}.`)
  return noContent()
})

route('GET', '/complexes/:id/price-history', 'any', ctx => {
  requireScope(ctx, ctx.params[0]!)
  return ok({ items: (ctx.state.priceHistory[ctx.params[0]!] ?? []).map(change => ({
    id: change.id, productName: ctx.state.products.find(p => p.id === change.productId)?.name ?? 'Producto retirado',
    previous: money(change.previousCents), current: money(change.newCents), changedAt: change.changedAt
  })) })
})

/** Sin inventario: el personal marca a mano si el producto está disponible en el complejo. */
route('PUT', '/complexes/:id/catalog/:productId/availability', 'products.manage', ctx => {
  const [complexId, productId] = ctx.params as [string, string]
  requireScope(ctx, complexId)
  const entry = ctx.state.catalogs[complexId]?.find(e => e.productId === productId) ?? fail(404, 'NOT_FOUND')
  const input = body(ctx)
  checkVersion(entry, input.version)
  if (typeof input.available !== 'boolean') invalid('Indica si el producto está disponible.', 'available')
  const product = ctx.state.products.find(p => p.id === productId)
  Object.assign(entry, { available: input.available, version: entry.version + 1 })
  const productName = product?.name
  const complexName = ctx.state.complexes.find(c => c.id === complexId)?.name
  logActivity(ctx, 'Dulcería', `Marcó ${productName} como ${input.available ? 'disponible' : 'no disponible'} en ${complexName}.`)
  return ok(catalogJson(ctx.state, complexId, entry))
})

/* Promociones y Club */

route('GET', '/promotions', 'any', ctx => ok({ items: ctx.state.promotions }))
route('GET', '/promotion-kinds', 'any', () => ok({ items: PROMOTION_KINDS }))

const BENEFITS = ['2x1', 'percent', 'fixed-price', 'fixed-amount', 'free-product']
const QUOTA_PERIODS = ['day', 'week', 'month', 'semester', 'validity']
const HOUR = /^([01]\d|2[0-3]):[0-5]\d$/

/** Igual que el servidor (PromotionRules.Read): repite los CHECK de la base con mensajes claros. */
function readRules(ctx: Context, raw: unknown): PromotionRulesRec {
  if (raw === null || raw === undefined) return emptyPromotionRules()
  const r = raw as Record<string, unknown>
  const str = (value: unknown) => (typeof value === 'string' ? value : '')
  const appliesTo = r.appliesTo === undefined ? 'tickets' : str(r.appliesTo)
  if (!['tickets', 'concessions', 'both'].includes(appliesTo)) invalid('A qué aplica desconocido.', 'rules.appliesTo')
  const benefit = str(r.benefit) || null
  if (r.benefit !== null && r.benefit !== undefined && typeof r.benefit !== 'string') invalid('Beneficio desconocido.', 'rules.benefit')
  if (benefit !== null && !BENEFITS.includes(benefit)) invalid('Beneficio desconocido.', 'rules.benefit')
  const rules = emptyPromotionRules()
  rules.appliesTo = appliesTo
  rules.benefit = benefit
  const amount = (r.amount as { amount?: unknown } | null)?.amount
  if (benefit === 'percent') {
    const percent = Number(r.percent)
    if (!(percent > 0 && percent <= 100)) invalid('El porcentaje de descuento va de más de 0 a 100.', 'rules.percent')
    if (Math.round(percent * 100) !== percent * 100) invalid('El porcentaje admite hasta dos decimales.', 'rules.percent')
    rules.percent = percent
  }
  if (benefit === 'fixed-price' || benefit === 'fixed-amount') {
    const min = benefit === 'fixed-amount' ? 1 : 0
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < min) {
      invalid(benefit === 'fixed-amount' ? 'El descuento en pesos debe ser mayor que cero.' : 'El precio fijo no puede ser negativo.', 'rules.amount')
    }
    rules.amount = { amount: amount as number, currency: 'MXN' }
  }
  if (benefit === 'free-product') {
    const gift = typeof r.giftProductId === 'string' ? r.giftProductId : ''
    if (!gift) invalid('Elige el producto que se regala.', 'rules.giftProductId')
    const product = ctx.state.products.find(p => p.id === gift) ?? invalid('El producto de regalo no existe.', 'rules.giftProductId')
    if (product.rules.some(rule => rule.min > 0)) {
      invalid('El producto de regalo pide elegir opciones (como el sabor o el refresco). Elige uno que no las pida.', 'rules.giftProductId')
    }
    rules.giftProductId = gift
  }
  if (Array.isArray(r.weekdays)) {
    const days = [...new Set(r.weekdays as number[])].sort((a, b) => a - b)
    if (!days.length) invalid('Elige al menos un día, o deja «Todos los días».', 'rules.weekdays')
    if (days.some(d => !Number.isInteger(d) || d < 0 || d > 6)) invalid('Día de la semana inválido (0 = domingo … 6 = sábado).', 'rules.weekdays')
    rules.weekdays = days.length === 7 ? null : days
  }
  if (Array.isArray(r.roomTypes)) {
    const types = [...new Set(r.roomTypes as string[])]
    if (!types.length) invalid('Elige al menos un tipo de sala, o deja «Todas».', 'rules.roomTypes')
    if (types.some(t => !ROOM_TYPES.some(x => x.code === t))) invalid('Tipo de sala desconocido.', 'rules.roomTypes')
    rules.roomTypes = types.length === ROOM_TYPES.length ? null : types
  }
  const projections = Array.isArray(r.projections) ? [...new Set(r.projections as string[])] : []
  if (projections.some(code => !PROJECTIONS.some(p => p.code === code))) invalid('Proyección desconocida.', 'rules.projections')
  rules.projections = projections
  const hour = (key: 'startsFrom' | 'startsUntil', label: string) => {
    const value = r[key]
    if (value === null || value === undefined || value === '') return null
    if (typeof value !== 'string' || !HOUR.test(value)) invalid(`${label}: hora inválida.`, `rules.${key}`)
    return value as string
  }
  rules.startsFrom = hour('startsFrom', 'Hora inicial')
  rules.startsUntil = hour('startsUntil', 'Hora final')
  if (rules.startsFrom && rules.startsUntil && rules.startsUntil <= rules.startsFrom) {
    invalid('La hora final debe ser después de la inicial. Un horario no puede cruzar la medianoche (por ejemplo, de 22:00 a 01:00): si lo necesitas, crea dos promociones.', 'rules.startsUntil')
  }
  rules.minTickets = r.minTickets === null || r.minTickets === undefined ? null : integer(r, 'minTickets', 'El mínimo de boletos', 1, 99)
  rules.maxTickets = r.maxTickets === null || r.maxTickets === undefined ? null : integer(r, 'maxTickets', 'El máximo de boletos', 1, 99)
  if (rules.minTickets !== null && rules.maxTickets !== null && rules.maxTickets < rules.minTickets) invalid('El máximo de boletos no puede ser menor que el mínimo.', 'rules.maxTickets')
  const hasQuota = r.quotaPerMember !== null && r.quotaPerMember !== undefined
  const hasPeriod = r.quotaPeriod !== null && r.quotaPeriod !== undefined && r.quotaPeriod !== ''
  if (hasQuota !== hasPeriod) invalid(hasQuota ? 'Indica el periodo del cupo (por día, semana, mes…).' : 'Indica cuántas veces puede usarla cada socio.', hasQuota ? 'rules.quotaPeriod' : 'rules.quotaPerMember')
  if (hasQuota) {
    rules.quotaPerMember = integer(r, 'quotaPerMember', 'El cupo por socio', 1, 1000)
    if (!QUOTA_PERIODS.includes(str(r.quotaPeriod))) invalid('Periodo del cupo desconocido.', 'rules.quotaPeriod')
    rules.quotaPeriod = str(r.quotaPeriod)
  }
  rules.stackable = r.stackable === true
  rules.online = r.online !== false
  rules.requiresCode = r.requiresCode === true
  return rules
}

function readPromotion(ctx: Context, current: PromotionRec | null): Omit<PromotionRec, 'id' | 'version' | 'active'> {
  const input = body(ctx)
  const kind = String(input.kind)
  const catalog = PROMOTION_KINDS.find(k => k.code === kind) ?? invalid('Tipo de promoción desconocido.', 'kind')
  if (!catalog.active && current?.kind !== kind) invalid(`El tipo «${catalog.name}» ya no está disponible para promociones nuevas.`, 'kind')
  const validFrom = isoDate(input, 'validFrom', 'Inicio de vigencia')!
  const validTo = isoDate(input, 'validTo', 'Fin de vigencia', true)
  if (validTo && validTo < validFrom) invalid('La vigencia termina antes de empezar.', 'validTo')
  const appliesToAll = input.appliesToAll === true
  const complexIds = appliesToAll ? [] : strings(input, 'complexIds')
  if (!appliesToAll && !complexIds.length) invalid('Elige los complejos o márcala para toda la cadena.', 'complexIds')
  const clubLevelId = typeof input.clubLevelId === 'string' && input.clubLevelId ? input.clubLevelId : null
  if (clubLevelId && !ctx.state.clubLevels.some(level => level.id === clubLevelId)) invalid('Nivel del Club desconocido.', 'clubLevelId')
  return {
    name: text(input, 'name', 'el nombre', { max: 120 }), kind, description: text(input, 'description', 'la descripción', { max: 500 }),
    restrictions: text(input, 'restrictions', 'las restricciones', { max: 1000 }), validFrom, validTo, appliesToAll, complexIds, clubLevelId,
    rules: readRules(ctx, input.rules)
  }
}

route('POST', '/promotions', 'promotions.manage', ctx => {
  requireChain(ctx, 'las promociones')
  const promotion: PromotionRec = { id: nextId(ctx.state, 'promo'), version: 1, active: true, ...readPromotion(ctx, null) }
  ctx.state.promotions.unshift(promotion)
  logActivity(ctx, 'Promociones', `Creó la promoción ${promotion.name}.`)
  return ok(promotion, 201)
})

route('PUT', '/promotions/:id', 'promotions.manage', ctx => {
  requireChain(ctx, 'las promociones')
  const promotion = ctx.state.promotions.find(p => p.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  checkVersion(promotion, body(ctx).version)
  Object.assign(promotion, readPromotion(ctx, promotion), { version: promotion.version + 1 })
  logActivity(ctx, 'Promociones', `Actualizó la promoción ${promotion.name}.`)
  return ok(promotion)
})

/* Folios (cupones): igual que el servidor, nunca los comprobantes WEB- ni el tipo Compra. */

const FOLIO_KINDS = ['promotional', 'corporate', 'cinepass', 'mastercard-2x1']
const FOLIO_USES = ['tickets', 'concessions', 'both']
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const newCode = (prefix: string | null) => {
  const body = Array.from({ length: 8 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('')
  return prefix ? `${prefix}-${body}` : body
}
/** Hoy en la zona del negocio (en UTC, de noche ya sería mañana). */
const todayOf = (ctx: Context) => dateInZone(new Date(ctx.now), TIME_ZONE)
const folioStatus = (ctx: Context, f: FolioRec) => (f.status === 'active' && f.expiresOn && f.expiresOn < todayOf(ctx) ? 'expired' : f.status)
const folioJson = (ctx: Context, f: FolioRec) => ({ ...f, status: folioStatus(ctx, f) })

route('GET', '/folios', 'promotions.manage', ctx => {
  const promotionId = ctx.request.query.get('promotionId')
  const status = ctx.request.query.get('status')
  const search = ctx.request.query.get('search')?.toUpperCase()
  const all = ctx.state.folios.filter(f => !f.code.startsWith('WEB-'))
    .filter(f => !promotionId || f.promotionId === promotionId)
    .filter(f => !search || f.code.includes(search))
    .filter(f => !status || folioStatus(ctx, f) === status)
  const items = all.slice(0, 300).map(f => folioJson(ctx, f))
  return ok({ items, total: all.length, shown: items.length })
})

function readFolio(ctx: Context, input: Record<string, unknown>) {
  const kind = typeof input.kind === 'string' ? input.kind : ''
  if (!FOLIO_KINDS.includes(kind)) invalid('Tipo de folio desconocido.', 'kind')
  const use = typeof input.use === 'string' ? input.use : 'tickets'
  if (!FOLIO_USES.includes(use)) invalid('Uso del folio desconocido.', 'use')
  const promotion = ctx.state.promotions.find(p => p.id === input.promotionId) ?? invalid('La promoción no existe.', 'promotionId')
  if (promotion.validTo && promotion.validTo < todayOf(ctx)) invalid(`La promoción ${promotion.name} ya terminó.`, 'promotionId')
  const expiresOn = isoDate(input, 'expiresOn', 'Vencimiento', true)
  if (expiresOn && expiresOn < todayOf(ctx)) invalid('El vencimiento ya pasó.', 'expiresOn')
  const maxUses = input.unlimited === true ? null : integer({ maxUses: input.maxUses ?? 1 }, 'maxUses', 'Los usos por folio', 1, 100_000)
  return { kind, use, promotionId: promotion.id, promotionName: promotion.name, expiresOn, maxUses }
}

route('POST', '/folios', 'promotions.manage', ctx => {
  requireChain(ctx, 'los folios')
  const input = body(ctx)
  const typed = typeof input.code === 'string' ? input.code.trim().toUpperCase() : ''
  if (typed && !/^[A-Z0-9-]{4,30}$/.test(typed)) invalid('El código lleva de 4 a 30 letras, números o guiones.', 'code')
  if (typed.startsWith('WEB-')) invalid('Los códigos WEB- son de las compras de la página web.', 'code')
  const code = typed || newCode(null)
  if (ctx.state.folios.some(f => f.code === code)) fail(409, 'DUPLICATE', `Ya existe un folio con el código ${code}.`)
  const folio: FolioRec = { id: nextId(ctx.state, 'fol'), version: 1, code, status: 'active', uses: 0, ...readFolio(ctx, input) }
  ctx.state.folios.unshift(folio)
  logActivity(ctx, 'Promociones', `Dio de alta el folio ${code} de ${folio.promotionName}.`)
  return ok(folioJson(ctx, folio), 201)
})

route('POST', '/folios/batch', 'promotions.manage', ctx => {
  requireChain(ctx, 'los folios')
  const input = body(ctx)
  const count = integer(input, 'count', 'La cantidad de folios', 1, 1000)
  const prefix = typeof input.prefix === 'string' && input.prefix.trim() ? input.prefix.trim().toUpperCase().replace(/-+$/, '') : null
  if (prefix && !/^[A-Z0-9]{1,12}$/.test(prefix)) invalid('El prefijo lleva de 1 a 12 letras o números.', 'prefix')
  if (prefix === 'WEB') invalid('El prefijo WEB es de las compras de la página web.', 'prefix')
  const values = readFolio(ctx, input)
  const taken = new Set(ctx.state.folios.map(f => f.code))
  const codes: string[] = []
  while (codes.length < count) {
    const code = newCode(prefix)
    if (!taken.has(code)) { taken.add(code); codes.push(code) }
  }
  ctx.state.folios.unshift(...codes.map(code => ({ id: nextId(ctx.state, 'fol'), version: 1, code, status: 'active' as const, uses: 0, ...values })))
  logActivity(ctx, 'Promociones', `Dio de alta ${count} ${count === 1 ? 'folio' : 'folios'} de ${values.promotionName}.`)
  return ok({ codes }, 201)
})

route('PUT', '/folios/:id', 'promotions.manage', ctx => {
  requireChain(ctx, 'los folios')
  const folio = ctx.state.folios.find(f => f.id === ctx.params[0] && !f.code.startsWith('WEB-')) ?? fail(404, 'NOT_FOUND')
  const input = body(ctx)
  checkVersion(folio, input.version)
  const expiresOn = isoDate(input, 'expiresOn', 'Vencimiento', true)
  const maxUses = input.unlimited === true ? null : integer({ maxUses: input.maxUses ?? 1 }, 'maxUses', 'Los usos por folio', 1, 100_000)
  if (expiresOn && expiresOn < todayOf(ctx)) invalid('El vencimiento ya pasó.', 'expiresOn')
  if (folioStatus(ctx, folio) === 'expired') fail(409, 'RESOURCE_IN_USE', 'El folio está vencido o cancelado: ya no se cambia.')
  if (maxUses !== null && maxUses < folio.uses) invalid(`Ya se usó ${folio.uses} ${folio.uses === 1 ? 'vez' : 'veces'}: el máximo no puede ser menor.`, 'maxUses')
  // Igual que el servidor: un usado al que se le suben los usos vuelve a activo.
  Object.assign(folio, { expiresOn, maxUses, status: maxUses !== null && folio.uses >= maxUses ? 'used' : 'active', version: folio.version + 1 })
  logActivity(ctx, 'Promociones', `Cambió el folio ${folio.code}.`)
  return ok(folioJson(ctx, folio))
})

route('PUT', '/folios/:id/cancel', 'promotions.manage', ctx => {
  requireChain(ctx, 'los folios')
  const folio = ctx.state.folios.find(f => f.id === ctx.params[0] && !f.code.startsWith('WEB-')) ?? fail(404, 'NOT_FOUND')
  checkVersion(folio, body(ctx).version)
  if (folioStatus(ctx, folio) !== 'active') fail(409, 'RESOURCE_IN_USE', 'Solo se cancela un folio activo.')
  Object.assign(folio, { status: 'expired', version: folio.version + 1 })
  logActivity(ctx, 'Promociones', `Canceló el folio ${folio.code}.`)
  return ok(folioJson(ctx, folio))
})

/** Pausar o reanudar: no toca la vigencia. */
route('PUT', '/promotions/:id/active', 'promotions.manage', ctx => {
  requireChain(ctx, 'las promociones')
  const promotion = ctx.state.promotions.find(p => p.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  const input = body(ctx)
  checkVersion(promotion, input.version)
  if (typeof input.active !== 'boolean') invalid('Indica si se pausa o se reanuda.', 'active')
  if (promotion.active !== input.active) {
    Object.assign(promotion, { active: input.active, version: promotion.version + 1 })
    logActivity(ctx, 'Promociones', `${input.active ? 'Reanudó' : 'Pausó'} la promoción ${promotion.name}.`)
  }
  return ok(promotion)
})

route('GET', '/club-levels', 'any', ctx => ok({ items: ctx.state.clubLevels }))

/** Igual que el servidor: todos los niveles a la vez y formando una escalera de visitas. */
route('PUT', '/club-levels', 'promotions.manage', ctx => {
  requireChain(ctx, 'los niveles del Club')
  const items = list(body(ctx), 'levels').map(raw => {
    const input = raw as Record<string, unknown>
    const level = ctx.state.clubLevels.find(l => l.id === input.id) ?? invalid('El nivel no existe.', 'levels')
    checkVersion(level, input.version)
    const minVisits = integer(input, 'minVisits', 'Visitas mínimas', 0, 365)
    const maxVisits = input.maxVisits === null ? null : integer(input, 'maxVisits', 'Visitas máximas', 0, 365)
    if (maxVisits !== null && maxVisits < minVisits) invalid('Las visitas máximas no pueden ser menores que las mínimas.', 'maxVisits')
    const pointsPercent = Number(input.pointsPercent)
    if (!(pointsPercent > 0 && pointsPercent <= 100)) invalid('El porcentaje de puntos va de más de 0 a 100.', 'pointsPercent')
    return { level, next: { name: text(input, 'name', 'el nombre', { max: 50 }), minVisits, maxVisits, pointsPercent, benefits: text(input, 'benefits', 'los beneficios', { optional: true, max: 2000 }) } }
  })
  if (items.length !== ctx.state.clubLevels.length || new Set(items.map(i => i.level.id)).size !== items.length) invalid('Envía todos los niveles del Club, ni más ni menos.', 'levels')
  const problem = ladderProblem(items.map(i => i.next))
  if (problem) invalid(problem, 'levels')
  for (const { level, next } of items) {
    if (JSON.stringify(next) === JSON.stringify({ name: level.name, minVisits: level.minVisits, maxVisits: level.maxVisits, pointsPercent: level.pointsPercent, benefits: level.benefits })) continue
    Object.assign(level, next, { version: level.version + 1 })
    logActivity(ctx, 'Club', `Actualizó el nivel ${level.name}.`)
  }
  ctx.state.clubLevels.sort((a, b) => a.minVisits - b.minVisits)
  return ok({ items: ctx.state.clubLevels })
})

route('PUT', '/club-levels/:id', 'promotions.manage', ctx => {
  requireChain(ctx, 'los niveles del Club')
  const level = ctx.state.clubLevels.find(l => l.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  const input = body(ctx)
  checkVersion(level, input.version)
  const minVisits = integer(input, 'minVisits', 'Visitas mínimas', 0, 365)
  const maxVisits = input.maxVisits === null ? null : integer(input, 'maxVisits', 'Visitas máximas', 0, 365)
  if (maxVisits !== null && maxVisits < minVisits) invalid('Las visitas máximas no pueden ser menores que las mínimas.', 'maxVisits')
  const pointsPercent = Number(input.pointsPercent)
  if (!(pointsPercent > 0 && pointsPercent <= 100)) invalid('El porcentaje de puntos va de más de 0 a 100.', 'pointsPercent')
  Object.assign(level, {
    name: text(input, 'name', 'el nombre', { max: 60 }), minVisits, maxVisits, pointsPercent,
    benefits: text(input, 'benefits', 'los beneficios', { optional: true, max: 1000 }), version: level.version + 1
  })
  logActivity(ctx, 'Club', `Actualizó el nivel ${level.name}.`)
  return ok(level)
})
