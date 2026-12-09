/**
 * Estado del simulador. Se guarda en localStorage (una "base de datos" por navegador) y se reconstruye
 * con los datos por defecto si no existe o cambió de versión. Nada de esto existe con la API real.
 */
import type { Permission } from '@/domain/models'

const KEY = 'cp-admin-mock-v4'
/** Versiones anteriores del estado. Se borran al cargar. */
const OLD_KEYS = ['cp-admin-mock-v1', 'cp-admin-mock-v2', 'cp-admin-mock-v3']
const SESSION_KEY = 'cp-admin-mock-session'

export interface ComplexRec {
  id: string; version: number; name: string; slug: string; kind: string; cityId: string; address: string; postalCode: string
  openedOn: string; imageUrl: string | null; vistaId: string | null; timeZone: string
}
export interface RoomRec { id: string; version: number; complexId: string; number: number; name: string; type: string; projections: string[] }
export interface TemplateRec { version: number; rows: { label: string; seats: { column: number; kind: string }[] }[] }
export interface MovieRec {
  id: string; version: number; title: string; slug: string; rating: string; genres: string[]; durationMinutes: number; synopsis: string
  category: string; isSpecialEvent: boolean; posterUrl: string | null; bannerUrl: string | null; trailerUrl: string | null; vistaId: string | null
  cast: { name: string; role: string }[]
  /** Fecha local en que se registró desde la gestión (la base real la saca de la bitácora). */
  addedOn?: string
}
export interface ScreeningRec {
  id: string; version: number; movieId: string; roomId: string; date: string; startTime: string; projection: string; language: string; active: boolean
  cancelled?: boolean
  presale?: boolean
}
export interface TicketTypeRec { id: string; version: number; name: string; description: string; isPromotional: boolean; fixedPriceCents: number | null }
export interface PriceRec { roomType: string; projection: string; ticketTypeId: string; priceCents: number; onlineFeeCents: number }
export interface OptionRec { id: string; apiId: string | null; name: string; extraCents: number; isDefault: boolean }
export interface RuleRec { id: string; title: string; kind: string; min: number; max: number; options: OptionRec[]; group: string | null; groupOrder: number }
export interface ProductRec {
  id: string; version: number; apiId: string | null; name: string; description: string; imageUrl: string | null; categoryId: string
  structure: string; rules: RuleRec[]
}
export interface CatalogRec {
  productId: string; version: number; priceCents: number; available: boolean
  options: { optionId: string; active: boolean; extraCents: number }[]
}
export interface PriceChangeRec { id: string; productId: string; previousCents: number; newCents: number; changedAt: string }
/** Reglas en la forma del contrato del API (el dinero como `{ amount, currency }`). */
export interface PromotionRulesRec {
  appliesTo: string; benefit: string | null; percent: number | null; amount: { amount: number; currency: 'MXN' } | null; giftProductId: string | null
  weekdays: number[] | null; roomTypes: string[] | null; projections: string[]; startsFrom: string | null; startsUntil: string | null
  minTickets: number | null; maxTickets: number | null; quotaPerMember: number | null; quotaPeriod: string | null
  stackable: boolean; online: boolean; requiresCode: boolean
}
export interface PromotionRec {
  id: string; version: number; name: string; kind: string; description: string; restrictions: string; validFrom: string; validTo: string | null
  appliesToAll: boolean; complexIds: string[]; clubLevelId: string | null; active: boolean; rules: PromotionRulesRec
}
export interface ClubLevelRec { id: string; version: number; name: string; minVisits: number; maxVisits: number | null; pointsPercent: number; benefits: string }
export interface BannerRec {
  id: string; version: number; title: string; imageUrl: string; targetUrl: string; startsOn: string; endsOn: string | null
  active: boolean; appliesToAll: boolean; complexIds: string[]; promotionId: string | null
}
/** Folio en la forma del contrato del API. */
export interface FolioRec {
  id: string; version: number; code: string; kind: string; use: string; status: 'active' | 'used' | 'expired'
  promotionId: string | null; promotionName: string | null; expiresOn: string | null; maxUses: number | null; uses: number
}
export interface RoleRec {
  id: string; version: number; name: string; isManager: boolean; responsibilities: string; area: string
  /** `rol_permiso`. Opcional para no invalidar datos ya guardados en el navegador: sin él se usan los permisos por alcance. */
  permissions?: Permission[]
}
export interface EmployeeRec {
  id: string; version: number; firstName: string; lastName: string; secondLastName: string | null; email: string | null; phone: string | null
  birthDate: string; hiredOn: string; salaryCents: number; status: string; complexId: string; roleId: string
}
export interface ActivityRec {
  id: string; at: string; actor: string; area: string; summary: string
  /** Complejo de la cuenta que hizo el cambio (`usuario_admin.complejo_id`); nulo o ausente: toda la cadena. */
  complexId?: string | null
}
/** Cuenta de acceso, como `usuario_admin`. `complexId` nulo: administrador de toda la cadena. */
export interface UserRec {
  id: string; employeeId: string; username: string; email: string
  /** Solo en el simulador. La base de datos guarda `password_hash`. */
  password: string
  roleId: string; complexId: string | null; active: boolean; lastAccess: string | null; createdAt: string
}

export interface TicketPriceHistoryRec {
  id: string
  at: string
  actor: string
  summary: string
  changes: { roomType: string; projection: string; ticketType: string; beforeCents: number | null; afterCents: number | null }[]
}

export interface MockState {
  v: 3
  seq: number
  seededOn: string
  sessions: Record<string, { csrf: string; userId: string | null; startedAt: number }>
  logins: Record<string, { failures: number; lockedUntil: number }>
  users: UserRec[]
  complexes: ComplexRec[]
  rooms: RoomRec[]
  templates: Record<string, TemplateRec>
  movies: MovieRec[]
  screenings: ScreeningRec[]
  ticketTypes: TicketTypeRec[]
  priceSheets: Record<string, { version: number; prices: PriceRec[]; glassesFeeCents?: number }>
  /** Guardados de la tarifa por complejo, como los que el servidor saca de `auditoria_cambio`. Opcional para no invalidar datos ya guardados en el navegador. */
  ticketPriceHistory?: Record<string, TicketPriceHistoryRec[]>
  categories: { id: string; name: string }[]
  products: ProductRec[]
  catalogs: Record<string, CatalogRec[]>
  priceHistory: Record<string, PriceChangeRec[]>
  promotions: PromotionRec[]
  clubLevels: ClubLevelRec[]
  /** Boletos vendidos por función. Los registra el sitio web; la gestión solo los consulta para proteger la función. */
  ticketSales: Record<string, number>
  banners: BannerRec[]
  folios: FolioRec[]
  roles: RoleRec[]
  employees: EmployeeRec[]
  activity: ActivityRec[]
  idempotency: Record<string, { fingerprint: string; result: unknown }>
}

/** Usuario de la sesión ya resuelto: nombre del empleado, puesto y permisos. */
export interface MockUser {
  id: string; name: string; username: string; email: string; roleName: string; permissions: Permission[]; complexId: string | null
}

/** Memoria de respaldo si el navegador bloquea el almacenamiento (también se usa en pruebas). */
let memory: string | null = null
let memorySid: string | null = null

export function load(seed: () => MockState): MockState {
  let raw: string | null = memory
  try {
    raw = localStorage.getItem(KEY) ?? memory
    OLD_KEYS.forEach(key => localStorage.removeItem(key))
  } catch { /* Sin acceso: memoria. */ }
  try {
    const parsed = raw ? JSON.parse(raw) as MockState : null
    if (parsed?.v === 3) return parsed
  } catch { /* Dato dañado: se regenera. */ }
  const fresh = seed()
  save(fresh)
  return fresh
}

export function save(state: MockState) {
  const raw = JSON.stringify(state)
  memory = raw
  try { localStorage.setItem(KEY, raw) } catch { /* Se queda en memoria. */ }
}

/** Identificador de la "cookie" de sesión del simulador, por pestaña del navegador. */
export function sessionId(): string {
  try {
    let sid = sessionStorage.getItem(SESSION_KEY)
    if (!sid) {
      sid = crypto.randomUUID()
      sessionStorage.setItem(SESSION_KEY, sid)
    }
    return sid
  } catch {
    memorySid ??= crypto.randomUUID()
    return memorySid
  }
}

/** Para pruebas: borra el estado y la sesión. */
export function resetForTests() {
  memory = null
  memorySid = null
  try {
    localStorage.removeItem(KEY)
    sessionStorage.removeItem(SESSION_KEY)
  } catch { /* Nada que borrar. */ }
}
