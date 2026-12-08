import type { LucideIcon } from 'lucide-react'
import {
  BadgePercent, Building2, CalendarDays, ChartColumn, Clapperboard, LayoutDashboard, PanelsTopLeft, Popcorn, Settings, Tags, Users
} from 'lucide-react'
import type { Permission } from '@/domain/models'

export interface NavItem {
  name: string
  path: string
  label: string
  group: string
  icon: LucideIcon
  permission: Permission
}

/** Módulos del sistema. El menú y las rutas salen de esta lista; cada uno exige un permiso. */
export const NAV_ITEMS: NavItem[] = [
  { name: 'dashboard', path: '/', label: 'Inicio', group: 'General', icon: LayoutDashboard, permission: 'dashboard.view' },
  { name: 'stats', path: '/estadisticas', label: 'Estadísticas', group: 'General', icon: ChartColumn, permission: 'dashboard.view' },
  { name: 'movies', path: '/peliculas', label: 'Películas', group: 'Cartelera', icon: Clapperboard, permission: 'movies.manage' },
  { name: 'screenings', path: '/funciones', label: 'Funciones y horarios', group: 'Cartelera', icon: CalendarDays, permission: 'screenings.manage' },
  { name: 'products', path: '/dulceria', label: 'Dulcería', group: 'Cartelera', icon: Popcorn, permission: 'products.manage' },
  { name: 'content', path: '/contenido', label: 'Banners', group: 'Cartelera', icon: PanelsTopLeft, permission: 'content.manage' },
  { name: 'prices', path: '/tarifas', label: 'Tarifas', group: 'Comercial', icon: Tags, permission: 'prices.manage' },
  { name: 'promotions', path: '/promociones', label: 'Promociones y Club', group: 'Comercial', icon: BadgePercent, permission: 'promotions.manage' },
  { name: 'complexes', path: '/complejos', label: 'Complejos y salas', group: 'Operación', icon: Building2, permission: 'complexes.manage' },
  { name: 'employees', path: '/empleados', label: 'Empleados', group: 'Operación', icon: Users, permission: 'employees.manage' },
  { name: 'settings', path: '/configuracion', label: 'Configuración', group: 'Sistema', icon: Settings, permission: 'settings.view' }
]

/* Módulos activos según la configuración (`modules`). Los apagados no se borran: solo no se muestran. */
let enabled: Set<string> | null = null

/** Se llama una vez al arrancar, antes de crear las rutas. `null` activa todos. */
export function setEnabledModules(modules: string[] | null) {
  enabled = modules ? new Set(modules) : null
}

export const isModuleEnabled = (name: string) => !enabled || enabled.has(name)

/** Los módulos visibles, en el orden del menú. */
export const navItems = () => NAV_ITEMS.filter(item => isModuleEnabled(item.name))

export const navGroups = () => [...new Set(navItems().map(item => item.group))]

/** Primer módulo visible al que el usuario tiene acceso. */
export function firstAllowed(can: (permission: Permission) => boolean): NavItem | null {
  return navItems().find(item => can(item.permission)) ?? null
}
