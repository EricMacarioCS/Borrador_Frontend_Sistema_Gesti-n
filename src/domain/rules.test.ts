import { describe, expect, it } from 'vitest'
import { can, canManageComplex, isChainAdmin, centsToPesos, endTime, moneyProblem, pesosToCents, slugify } from './rules'
import type { Session } from './models'

describe('reglas del dominio', () => {
  it('pesos escritos a centavos sin errores de punto flotante', () => {
    expect(pesosToCents('85.5')).toBe(8550)
    expect(pesosToCents('$1,234.07')).toBe(123407)
    expect(pesosToCents('0.1')).toBe(10)
    expect(pesosToCents('1.234')).toBeNull()
    expect(pesosToCents('-5')).toBeNull()
    expect(centsToPesos(8550)).toBe('85.50')
    expect(centsToPesos(9000)).toBe('90')
  })

  it('explica por qué no se acepta un importe', () => {
    expect(moneyProblem('')).toBeNull()
    expect(moneyProblem('15.50')).toBeNull()
    expect(moneyProblem('$1,200')).toBeNull()
    expect(moneyProblem('-5')).toContain('negativas')
    expect(moneyProblem('-0.50')).toContain('negativas')
    expect(moneyProblem('1.234')).toContain('dos decimales')
    expect(moneyProblem('quince')).toContain('por ejemplo')
  })

  it('hora de término y cruce de medianoche', () => {
    expect(endTime('22:30', 125)).toEqual({ time: '00:35', nextDay: true })
    expect(endTime('11:00', 98)).toEqual({ time: '12:38', nextDay: false })
  })

  it('URL amigable sin acentos ni signos', () => {
    expect(slugify('¡El Último Verano: Edición 2!')).toBe('el-ultimo-verano-edicion-2')
  })

  it('permisos y alcance', () => {
    const user = { id: 'u', name: 'U', username: 'u', email: 'u@x.test', roleName: 'Gerente' }
    const session: Session = { user, permissions: ['screenings.manage'], complexId: 'a', csrfToken: null }
    expect(can(session, 'screenings.manage')).toBe(true)
    expect(can(session, 'prices.manage')).toBe(false)
    expect(canManageComplex(session, 'a')).toBe(true)
    expect(canManageComplex(session, 'b')).toBe(false)
    expect(isChainAdmin(session)).toBe(false)
    const admin = { ...session, complexId: null }
    expect(canManageComplex(admin, 'b')).toBe(true)
    expect(isChainAdmin(admin)).toBe(true)
    // Sin sesión no hay alcance, aunque el complejo sea nulo.
    expect(isChainAdmin({ ...admin, user: null })).toBe(false)
  })
})
