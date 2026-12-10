import { describe, expect, it } from 'vitest'
import { appliesTo, baseName, rowFee, buildMatrix, calculate, toPrices, typesForRow } from './priceMatrix'
import type { Room, TicketType } from '@/domain/models'

const L = (code: string) => ({ code, name: code.toUpperCase() })
const room = (type: string, projections: string[]): Room => ({ id: type, version: 1, complexId: 'c', number: 1, name: 'Sala', type: L(type), projections: projections.map(L), capacity: 100 })
const types: TicketType[] = [
  { id: 'general', version: 1, name: 'General', description: '', isPromotional: false, fixedPriceCents: null },
  { id: 'nino', version: 1, name: 'Niño', description: '', isPromotional: false, fixedPriceCents: null }
]
const roomTypes = [L('traditional'), L('imax')]
const projections = [L('2d'), L('3d')]

describe('matriz de tarifas', () => {
  it('una fila por combinación de sala y proyección que existe en el complejo, más los precios viejos sin sala', () => {
    const rows = buildMatrix([room('traditional', ['2d', '3d'])], [
      { roomType: 'traditional', projection: '2d', ticketTypeId: 'general', priceCents: 8500, onlineFeeCents: 600 },
      { roomType: 'imax', projection: '2d', ticketTypeId: 'general', priceCents: 13000, onlineFeeCents: 600 }
    ], types, roomTypes, projections)
    expect(rows.map(r => `${r.roomType.code}-${r.projection.code}-${r.inUse}`)).toEqual(['traditional-2d-true', 'traditional-3d-true', 'imax-2d-false'])
    expect(rows[0]!.prices).toEqual({ general: 8500, nino: null })
  })

  it('las celdas vacías no se envían', () => {
    const rows = buildMatrix([room('traditional', ['2d'])], [], types, roomTypes, projections)
    rows[0]!.prices.general = 9000
    rows[0]!.onlineFeeCents = 600
    expect(toPrices(rows)).toEqual([{ roomType: 'traditional', projection: '2d', ticketTypeId: 'general', priceCents: 9000, onlineFeeCents: 600 }])
  })

  it('la calculadora suma recargos y redondea cada porcentaje al peso', () => {
    const [row] = buildMatrix([room('imax', ['3d'])], [], types, roomTypes, projections)
    const result = calculate(row!, { baseCents: 8500, roomSurcharges: { imax: 4500 }, projectionSurcharges: { '3d': 2500 }, percents: { general: 100, nino: 75 }, onlineFeeCents: 600 })
    expect(result.prices).toEqual({ general: 15500, nino: 11600 })
    expect(result.onlineFeeCents).toBe(600)
  })
})

describe('typesForRow', () => {
  const type = (id: string, name: string) => ({ id, name, description: '', isPromotional: false, fixedPriceCents: null, version: 1 })
  const row = (projection: string, prices: Record<string, number | null>) => ({
    roomType: { code: 'traditional', name: 'Tradicional' }, projection: { code: projection, name: projection.toUpperCase() }, prices, onlineFeeCents: 600, inUse: true
  })
  const types = [type('1', 'General'), type('2', 'Niño'), type('3', 'Niño'), type('4', 'General 3D'), type('5', 'Adulto mayor')]

  it('quita los que dicen otra proyección y deja un solo repetido, el que tiene precio', () => {
    const shown = typesForRow(row('2d', { 1: 8500, 2: null, 3: 6400, 4: 11000, 5: 6800 }), types).map(t => t.id)
    expect(shown).toEqual(['1', '3', '5'])
  })

  it('en 3D prefiere el tipo que dice 3D si tiene precio', () => {
    const shown = typesForRow(row('3d', { 1: null, 2: 8300, 3: null, 4: 11000, 5: 8800 }), types).map(t => t.id)
    expect(shown).toEqual(['4', '2', '5'])
  })

  it('muestra solo los que la base marca para esa sala y proyección, más los que ya tienen precio', () => {
    const limited = [
      { ...type('1', 'General') },
      { ...type('6', 'General 4DX'), roomTypes: ['4dx'] },
      { ...type('7', 'Estudiante'), projections: ['3d'] },
      { ...type('8', 'INAPAM'), active: false },
      { ...type('9', 'Evento especial'), active: false }
    ]
    const shown = typesForRow(row('2d', { 1: 8500, 6: null, 7: null, 8: null, 9: 9000 }), limited).map(t => t.id)
    expect(shown).toEqual(['1', '9'])
    expect(appliesTo(limited[1]!, row('2d', {}))).toBe(false)
    expect(appliesTo({ ...limited[1]!, roomTypes: ['traditional'] }, row('2d', {}))).toBe(true)
  })
})

describe('baseName', () => {
  it('junta singular y plural, acentos y la proyección', () => {
    expect(baseName('Niños')).toBe(baseName('Niño'))
    expect(baseName('Admisión General 3D')).toBe(baseName('Admision general'))
    expect(baseName('Adulto mayor')).not.toBe(baseName('Adulto'))
  })
})

describe('rowFee', () => {
  it('toma el cargo que no es 0 aunque el primer precio tenga 0', () => {
    expect(rowFee([{ onlineFeeCents: 0 }, { onlineFeeCents: 600 }, { onlineFeeCents: 600 }, { onlineFeeCents: 0 }])).toBe(600)
  })
  it('da 0 si todos son 0 y null si no hay precios', () => {
    expect(rowFee([{ onlineFeeCents: 0 }])).toBe(0)
    expect(rowFee([])).toBeNull()
  })
})
