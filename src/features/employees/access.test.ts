import { describe, expect, it } from 'vitest'
import type { Employee, Role } from '@/domain/models'
import { accessProblem, accessState } from './access'

const manager: Role = { id: 'r1', version: 1, name: 'Subgerente', isManager: true, responsibilities: '', area: '', permissions: ['dashboard.view', 'screenings.manage'] }
const cashier: Role = { ...manager, id: 'r2', name: 'Taquillero', isManager: false, permissions: [] }
const person: Employee = {
  id: 'e1', version: 1, firstName: 'Ana', lastName: 'Ruiz', secondLastName: null, email: 'ana@cine.test', phone: null, birthDate: '1990-01-01',
  hiredOn: '2020-01-01', salaryCents: 100, status: 'active', complexId: 'c1', roleId: 'r1', account: null
}

describe('accessState', () => {
  it('solo los mandos activos y con correo pueden recibir cuenta', () => {
    expect(accessState(person, manager)).toBe('eligible')
    expect(accessState(person, cashier)).toBe('none')
    expect(accessState({ ...person, email: null }, manager)).toBe('blocked')
    expect(accessState({ ...person, status: 'inactive' }, manager)).toBe('blocked')
  })

  it('distingue una cuenta activa de una desactivada', () => {
    const account = { username: 'ana', active: true, chainWide: false, lastAccess: null }
    expect(accessState({ ...person, account }, manager)).toBe('active')
    expect(accessState({ ...person, account: { ...account, active: false } }, manager)).toBe('disabled')
  })
})

describe('accessProblem', () => {
  it('no deja dar permisos que uno mismo no tiene', () => {
    expect(accessProblem(person, manager, ['dashboard.view'])).toMatch(/permisos que tú no tienes/)
    expect(accessProblem(person, manager, ['dashboard.view', 'screenings.manage', 'employees.manage'])).toBeNull()
  })
})
