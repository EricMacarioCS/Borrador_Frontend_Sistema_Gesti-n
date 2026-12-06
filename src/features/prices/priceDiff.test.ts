import { describe, expect, it } from 'vitest'
import { diffSheets, MAX_ONLINE_FEE_CENTS, MAX_TICKET_PRICE_CENTS, overCap, overwrittenBy, type MatrixRow } from './priceMatrix'
import type { TicketType } from '@/domain/models'

const types: TicketType[] = [
  { id: 'general', version: 1, name: 'General', description: '', isPromotional: false, fixedPriceCents: null },
  { id: 'nino', version: 1, name: 'Niño', description: '', isPromotional: false, fixedPriceCents: null }
]
const row = (general: number | null, nino: number | null, fee: number | null = 600): MatrixRow => ({
  roomType: { code: 'imax', name: 'IMAX' }, projection: { code: '3d', name: '3D' },
  prices: { general, nino }, onlineFeeCents: fee, inUse: true
})

describe('cambios de la tarifa', () => {
  it('el cargo por lentes 3D cuenta como un cambio aparte y vacío no se guarda', () => {
    const same = [row(10000, 8000)]
    expect(diffSheets(same, same, types, { before: 0, after: 0 }).changes).toEqual([])
    expect(diffSheets(same, same, types, { before: 0, after: null }).changes).toEqual([])
    const diff = diffSheets(same, same, types, { before: 0, after: 2000 })
    expect(diff.changes).toEqual([expect.objectContaining({ key: 'glasses', column: 'Lentes 3D', beforeCents: 0, afterCents: 2000, kind: 'up' })])
    expect(diff.big).toEqual([])
  })

  it('sin cambios no hay nada que confirmar', () => {
    expect(diffSheets([row(10000, 8000)], [row(10000, 8000)], types).changes).toEqual([])
  })

  it('cuenta subidas, bajadas, precios nuevos y quitados', () => {
    const diff = diffSheets([row(10000, 8000), { ...row(null, 5000), projection: { code: '2d', name: '2D' } }],
      [row(11000, 7000), { ...row(6000, null), projection: { code: '2d', name: '2D' } }], types)
    expect([diff.up, diff.down, diff.added, diff.removed]).toEqual([1, 1, 1, 1])
    expect(diff.changes.find(c => c.kind === 'up')).toMatchObject({ row: 'IMAX · 3D', column: 'General', beforeCents: 10000, afterCents: 11000, percent: 10 })
  })

  it('marca como grandes los cambios de 30 % o más', () => {
    const diff = diffSheets([row(10000, 8000)], [row(13000, 7900)], types)
    expect(diff.big.map(c => c.column)).toEqual(['General'])
  })

  it('incluye el cargo en línea cuando cambia', () => {
    const diff = diffSheets([row(10000, 8000, 600)], [row(10000, 8000, 900)], types)
    expect(diff.changes).toMatchObject([{ column: 'Cargo en línea', beforeCents: 600, afterCents: 900, percent: 50 }])
  })

  it('la calculadora avisa cuántos precios capturados reemplaza', () => {
    expect(overwrittenBy([row(10000, null)], [row(12000, 9000)])).toBe(1)
    expect(overwrittenBy([row(10000, null)], [row(10000, 9000)])).toBe(0)
  })
})

describe('overCap', () => {
  it('marca precios de más de 2,000 pesos y cargos de más de 200', () => {
    const row = { roomType: { code: 'imax', name: 'IMAX' }, projection: { code: '3d', name: '3D' }, prices: { a: 1_500_000, b: 9_000 }, onlineFeeCents: 25_000, inUse: true }
    expect([...overCap([row])].sort()).toEqual(['imax|3d|a', 'imax|3d|fee'])
  })
  it('el tope exacto sí se permite', () => {
    const row = { roomType: { code: 'vip', name: 'VIP' }, projection: { code: '2d', name: '2D' }, prices: { a: MAX_TICKET_PRICE_CENTS }, onlineFeeCents: MAX_ONLINE_FEE_CENTS, inUse: true }
    expect(overCap([row]).size).toBe(0)
  })
})
