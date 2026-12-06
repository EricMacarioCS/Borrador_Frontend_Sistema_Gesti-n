/** Reglas de acceso al sistema que la pantalla usa para guiar. El servidor las vuelve a aplicar. */
import type { Employee, Permission, Role } from '@/domain/models'

export type AccessState = 'active' | 'disabled' | 'eligible' | 'blocked' | 'none'

/**
 * - `active`: tiene cuenta y puede entrar.
 * - `disabled`: tiene cuenta desactivada.
 * - `eligible`: puesto de mando, activo, con correo: se le puede dar cuenta.
 * - `blocked`: puesto de mando, pero le falta algo (correo, estar activo o permisos en el puesto).
 * - `none`: su puesto no entra al sistema.
 */
export function accessState(employee: Employee, role: Role | undefined): AccessState {
  if (employee.account) return employee.account.active ? 'active' : 'disabled'
  if (!role?.isManager) return 'none'
  return accessProblem(employee, role, null) ? 'blocked' : 'eligible'
}

/** Por qué no se le puede dar (o reactivar) la cuenta; `null` si sí se puede. */
export function accessProblem(employee: Employee, role: Role | undefined, myPermissions: Permission[] | null): string | null {
  if (!role?.isManager) return 'Su puesto no entra al sistema.'
  if (employee.status !== 'active') return 'Solo el personal activo puede tener cuenta.'
  if (!employee.email) return 'Registra su correo para darle cuenta.'
  if (!role.permissions.length) return 'Su puesto no tiene permisos todavía.'
  if (myPermissions && role.permissions.some(p => !myPermissions.includes(p))) return 'Su puesto tiene permisos que tú no tienes: pídeselo al administrador.'
  return null
}
