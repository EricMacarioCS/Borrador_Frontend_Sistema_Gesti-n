/** Textos de la interfaz para los valores del modelo. */
import type { EmployeeStatus, ModifierKind, Permission, ProductStructure, PromotionKind, SeatKind } from './models'

export const STRUCTURE_LABELS: Record<ProductStructure, string> = {
  simple: 'Simple',
  compound: 'Configurable',
  combo: 'Combo'
}

export const MODIFIER_LABELS: Record<ModifierKind, string> = {
  size: 'Tamaño',
  flavor: 'Sabor',
  extra: 'Adicional',
  choice: 'Elección'
}

export const SEAT_LABELS: Record<SeatKind, string> = {
  standard: 'Estándar',
  accessible: 'Silla de ruedas',
  companion: 'Acompañante',
  premium: 'Preferente'
}

export const PROMOTION_LABELS: Record<PromotionKind, string> = {
  'descuento': 'Descuento',
  '2x1': '2×1',
  'combo': 'Combo',
  'beneficio-nivel': 'Beneficio de nivel',
  'precio-especial': 'Precio especial'
}

export const EMPLOYEE_STATUS_LABELS: Record<EmployeeStatus, string> = {
  active: 'Activo',
  leave: 'Con permiso',
  inactive: 'Baja'
}

/** Qué permite cada permiso, en palabras de quien lo asigna. El orden es el del menú. */
export const PERMISSION_LABELS: Record<Permission, string> = {
  'dashboard.view': 'Ver el panel',
  'movies.manage': 'Películas',
  'screenings.manage': 'Funciones y horarios',
  'products.manage': 'Dulcería',
  'content.manage': 'Banners',
  'prices.manage': 'Tarifas',
  'promotions.manage': 'Promociones y Club',
  'complexes.manage': 'Complejos y salas',
  'employees.manage': 'Empleados',
  'settings.view': 'Configuración'
}
