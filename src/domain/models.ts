/**
 * Modelo del sistema de gestión. Sigue las tablas de la base de datos (ver docs/mapeo-bd.md),
 * pero es independiente del JSON del backend: los adaptadores convierten hacia este modelo.
 * Los catálogos abiertos (tipo de sala, proyección, idioma) llegan como código y nombre.
 */
import type { Cents } from '@/shared/lib/money'

export type Id = string

export interface Labeled {
  code: string
  name: string
}

/** Concurrencia optimista: el servidor rechaza un cambio hecho sobre una versión vieja. */
export interface Versioned {
  version: number
}

/* Sesión y permisos */

export type Permission =
  | 'dashboard.view'
  | 'movies.manage' | 'screenings.manage' | 'products.manage' | 'content.manage'
  | 'prices.manage' | 'promotions.manage'
  | 'complexes.manage' | 'employees.manage' | 'settings.view'

/** Cuenta de acceso (`usuario_admin`), ligada a un empleado. */
export interface AdminUser {
  id: Id
  /** Nombre del empleado ligado. */
  name: string
  username: string
  email: string
  /** Puesto (`rol`) de la cuenta. */
  roleName: string
}

export interface Session {
  user: AdminUser | null
  permissions: Permission[]
  /**
   * Complejo asignado (`usuario_admin.complejo_id`): solo puede modificar lo de ese complejo.
   * `null`: administrador, con todos los permisos sobre toda la cadena.
   */
  complexId: Id | null
  csrfToken: string | null
}

/* Datos de referencia que se cargan al iniciar */

export interface City {
  id: Id
  name: string
}

export interface Complex extends Versioned {
  id: Id
  name: string
  slug: string
  /** En la base de datos, la versión VIP de una plaza es un complejo distinto. */
  kind: 'traditional' | 'vip'
  cityId: Id
  cityName: string
  address: string
  postalCode: string
  openedOn: string
  imageUrl: string | null
  /** Identificador en Vista. Nulo si se dio de alta a mano. */
  vistaId: string | null
  timeZone: string
  roomCount: number
  seatCount: number
}

export interface Rating {
  code: string
  description: string
}

export interface Limits {
  /** Funciones por lote en el asistente. */
  maxScreeningsPerBatch: number
  cleaningMinutes: number
}

export interface ReferenceData {
  serverNow: string
  cities: City[]
  complexes: Complex[]
  /** Tipos de sala (infraestructura): Tradicional, VIP, IMAX, Macro XE, 4DX, Junior. */
  roomTypes: Labeled[]
  /** Proyecciones: 2D y 3D (`formato_sala` con `es_proyeccion`). */
  projections: Labeled[]
  languages: Labeled[]
  ratings: Rating[]
  /** Valores de `pelicula.categoria`. */
  movieCategories: Labeled[]
  genres: string[]
  limits: Limits
}

/* Salas y asientos */

export type SeatKind = 'standard' | 'accessible' | 'companion' | 'premium'

export interface Room extends Versioned {
  id: Id
  complexId: Id
  number: number
  name: string
  /** Tipo estructural, fijo: define el plano de asientos. */
  type: Labeled
  /** Proyecciones que admite (`sala_formato_sala`). */
  projections: Labeled[]
  capacity: number
  /** Tiene plano en `asiento_plantilla`. Sin plano no se puede programar: las funciones quedarían sin asientos. */
  hasSeatTemplate?: boolean
}

export interface SeatTemplateRow {
  label: string
  /** Las columnas que faltan son pasillos o huecos. */
  seats: { column: number; kind: SeatKind }[]
}

/** Sala nueva: nace con su plano, porque la BD exige capacidad mayor que cero. */
export interface NewRoom {
  complexId: Id
  number: number
  /** Vacío: «Sala N». */
  name: string
  type: string
  projections: string[]
  rows: SeatTemplateRow[]
}

export interface SeatTemplate extends Versioned {
  roomId: Id
  rows: SeatTemplateRow[]
}

/* Películas */

export interface CastMember {
  name: string
  role: 'director' | 'actor'
}

export interface Movie extends Versioned {
  id: Id
  title: string
  slug: string
  rating: string
  genres: string[]
  durationMinutes: number
  synopsis: string
  /** Código de `pelicula.categoria` (ver `movieCategories` en los datos de referencia). */
  category: string
  isSpecialEvent: boolean
  posterUrl: string | null
  bannerUrl: string | null
  trailerUrl: string | null
  vistaId: string | null
  cast: CastMember[]
  /** Funciones vigentes: impiden retirarla o cambiar su duración. */
  upcomingScreenings: number
  /**
   * En cartelera: tiene funciones por venir, tuvo alguna en los últimos 10 días o se registró hace menos de 10 días.
   * Las demás se ocultan del catálogo hasta que se pidan con el filtro. Lo calcula el servidor; no es un dato guardado.
   */
  inShowing: boolean
  /** Fecha (`AAAA-MM-DD`) de la última función activa, pasada o futura; `null` si nunca ha tenido. */
  lastScreeningDate: string | null
}

/** Datos que calcula el servidor: no se capturan. */
export type MovieComputed = 'id' | 'version' | 'upcomingScreenings' | 'inShowing' | 'lastScreeningDate'
export type MovieInput = Omit<Movie, MovieComputed>

/* Funciones */

export interface Screening extends Versioned {
  id: Id
  movieId: Id
  movieTitle: string
  complexId: Id
  roomId: Id
  roomNumber: number
  roomType: Labeled
  projection: Labeled
  language: Labeled
  /** Fecha y hora locales del complejo, como en `funcion`. */
  date: string
  startTime: string
  endTime: string
  /** La función termina después de la medianoche. */
  endsNextDay: boolean
  isPresale: boolean
  active: boolean
  /** Ya tiene boletos vendidos: no se mueve, no se desactiva y no se retira. */
  hasTicketsSold: boolean
  /** Se canceló con boletos vendidos (corte de luz, falla…): sus boletos se cancelaron y se registró el reembolso. */
  isCancelled?: boolean
}

/** Activar o desactivar las funciones de un complejo en un rango: cuántas cambian y por qué se saltan las demás. */
export interface StatusSummary {
  active: boolean
  /** `false`: vista previa, no se cambió nada. */
  applied: boolean
  changed: number
  skipped: { reason: string; count: number }[]
}

/** Lo que afecta cancelar funciones. El reembolso es académico: solo se registra. */
export interface CancellationSummary {
  screenings: number
  tickets: number
  sales: number
  /** Ventas que quedan sin boletos activos: se reembolsan completas. */
  fullSales: number
  /** Ventas con boletos de otras funciones: se reembolsa solo la parte cancelada. */
  partialSales: number
  refundCents: number
}

export interface ScreeningUpdate {
  version: number
  roomId: Id
  date: string
  startTime: string
  projection: string
  language: string
  active: boolean
}

export interface ScheduleRequest {
  movieIds: Id[]
  languages: string[]
  complexIds: Id[]
  roomTypes: string[]
  projections: string[]
  /** Salas elegidas a mano. Si un tipo de sala no tiene ninguna, el servidor asigna una libre. */
  roomIds: Id[]
  dates: string[]
  times: string[]
}

/** Una función exacta para la programación por día. */
export interface ScreeningItem {
  movieId: Id
  complexId: Id
  roomId: Id
  date: string
  startTime: string
  projection: string
  language: string
  /** `funcion.es_preventa`: se vende antes del estreno. */
  isPresale?: boolean
}

export interface SchedulePlanRow {
  key: string
  movieId: Id
  movieTitle: string
  complexId: Id
  roomId: Id | null
  roomNumber: number | null
  roomType: Labeled
  projection: Labeled
  language: Labeled
  date: string
  startTime: string
  endTime: string
  endsNextDay: boolean
  /** Motivo por el que no se puede crear. */
  problem: string | null
  /** A esa hora y en esa sala hay una función desactivada sin ventas: se borra al crear esta. */
  replacesInactive: boolean
}

export interface SchedulePlan {
  rows: SchedulePlanRow[]
  tooMany: boolean
}

/* Dulcería */

export type ProductStructure = 'simple' | 'compound' | 'combo'
export type ModifierKind = 'size' | 'flavor' | 'extra' | 'choice'

export interface ModifierOption {
  id: Id
  /** Identificador en la API de Vista. */
  apiId: string | null
  name: string
  extraCents: Cents
  isDefault: boolean
}

export interface ModifierRule {
  id: Id
  title: string
  kind: ModifierKind
  min: number
  max: number
  options: ModifierOption[]
  /** Componente del combo al que pertenece (`grupo_titulo`), por ejemplo «Selecciona tu bebida». */
  group: string | null
  /** Orden del componente (`grupo_orden`). Dos componentes pueden llamarse igual si su orden es distinto. */
  groupOrder: number
}

export interface ProductCategory {
  id: Id
  name: string
}

/** Producto de la cadena (`producto_dulceria`). Precio y disponibilidad son de cada complejo. */
export interface Product extends Versioned {
  id: Id
  apiId: string | null
  name: string
  description: string
  imageUrl: string | null
  category: ProductCategory
  structure: ProductStructure
  rules: ModifierRule[]
  /** Complejos que lo tienen en su catálogo. */
  complexCount: number
}

export type ProductInput = Omit<Product, 'id' | 'version' | 'category' | 'complexCount'> & { categoryId: Id }

export interface OptionSetting {
  optionId: Id
  active: boolean
  extraCents: Cents
}

/**
 * Producto en el catálogo de un complejo (`detalle_catalogo` y `disponibilidad_modificador`).
 * No hay inventario: el personal marca a mano si el producto está disponible.
 */
export interface CatalogEntry extends Versioned {
  complexId: Id
  product: Product
  priceCents: Cents
  available: boolean
  optionSettings: OptionSetting[]
}

export interface CatalogEntryInput {
  version: number | null
  priceCents: Cents
  available: boolean
  optionSettings: OptionSetting[]
}

export interface PriceChange {
  id: Id
  productName: string
  previousCents: Cents
  newCents: Cents
  changedAt: Date
}

/* Tarifas */

export interface TicketType extends Versioned {
  id: Id
  name: string
  description: string
  isPromotional: boolean
  /** Precio fijo en todos los complejos (por ejemplo, Fiesta Cinépolis). */
  fixedPriceCents: Cents | null
  /** `false`: ya no se ofrece; solo se ve en las tarjetas donde ya tiene precio. Sin dato = activo. */
  active?: boolean
  /** Tipos de sala (códigos) donde aplica; `null` o sin dato = en todas. */
  roomTypes?: string[] | null
  /** Proyecciones (códigos) donde aplica; `null` o sin dato = en todas. */
  projections?: string[] | null
  /** Categoría de tarifa que le puso la base (`categoria_tarifa`). */
  category?: string | null
}

/** Un precio explícito (`precio_boleto`): complejo + tipo de sala + proyección + tipo de boleto. */
export interface TicketPrice {
  roomType: string
  projection: string
  ticketTypeId: Id
  priceCents: Cents
  onlineFeeCents: Cents
}

export interface PriceSheet extends Versioned {
  complexId: Id
  prices: TicketPrice[]
  /** Cargo por lentes 3D (`complejo.cargo_lentes_3d`): se suma a cada boleto de una función 3D, como concepto aparte. */
  glassesFeeCents: Cents
}

/** Un precio que cambió en un guardado de la tarifa. Sala, proyección y boleto vienen como texto para mostrarse tal cual. */
export interface TicketPriceHistoryChange {
  roomType: string
  projection: string
  /** Tipo de boleto, o «Cargo en línea». */
  ticketType: string
  beforeCents: Cents | null
  afterCents: Cents | null
}

/** Un guardado de la tarifa de un complejo, tomado de la bitácora (`auditoria_cambio`). */
export interface TicketPriceHistoryEntry {
  id: Id
  at: Date
  actor: string
  summary: string
  changes: TicketPriceHistoryChange[]
}

/* Promociones */

/** Un tipo de `cat_tipo_promocion`. Los inactivos no se ofrecen para promociones nuevas, pero se siguen mostrando. */
export interface PromotionKind {
  code: string
  name: string
  description: string
  active: boolean
}

export type PromotionTarget = 'tickets' | 'concessions' | 'both'
/** Cómo descuenta al cobrar. `null`: solo informativa, el motor de la página web la ignora. */
export type PromotionBenefit = '2x1' | 'percent' | 'fixed-price' | 'fixed-amount' | 'free-product'
export type QuotaPeriod = 'day' | 'week' | 'month' | 'semester' | 'validity'

/**
 * Reglas estructuradas que el motor de la página web aplica al cobro (contrato de promociones v1).
 * Una restricción vacía (`null` o lista vacía) significa «sin restricción».
 */
export interface PromotionRules {
  appliesTo: PromotionTarget
  benefit: PromotionBenefit | null
  /** Solo con `percent`: más de 0 y hasta 100. */
  percent: number | null
  /** Solo con `fixed-price` (precio final) o `fixed-amount` (lo que se descuenta). */
  amountCents: Cents | null
  /** Solo con `free-product`. */
  giftProductId: Id | null
  /** 0 = domingo … 6 = sábado. `null`: todos los días. */
  weekdays: number[] | null
  /** Códigos de tipo de sala. `null`: todas. */
  roomTypes: string[] | null
  /** Códigos de proyección. Vacío: todas. */
  projections: string[]
  /** Hora de inicio de la función, desde y hasta (HH:mm). No cruza la medianoche. */
  startsFrom: string | null
  startsUntil: string | null
  minTickets: number | null
  maxTickets: number | null
  /** Cuántas veces puede usarla cada socio en `quotaPeriod`. Exige sesión de socio. */
  quotaPerMember: number | null
  quotaPeriod: QuotaPeriod | null
  stackable: boolean
  /** El sitio web la puede cotizar y aplicar en línea. */
  online: boolean
  /** Hay que capturar un folio (cupón) válido. */
  requiresCode: boolean
}

export interface Promotion extends Versioned {
  id: Id
  name: string
  /** Código de `cat_tipo_promocion`. */
  kind: string
  description: string
  /** Texto libre de la BD (`restricciones`): se publica tal cual en el sitio web. */
  restrictions: string
  validFrom: string
  validTo: string | null
  appliesToAll: boolean
  complexIds: Id[]
  /** Nivel mínimo del Club: aplica a socios de ese nivel o superior. */
  clubLevelId: Id | null
  /** Falso: pausada. Conserva su vigencia, pero ni se muestra ni se aplica. */
  active: boolean
  rules: PromotionRules
}

/** Pausar y reanudar van aparte; al guardar no se envía `active`. */
export type PromotionInput = Omit<Promotion, 'id' | 'version' | 'active'>

/* Contenido del sitio */

export interface Banner extends Versioned {
  id: Id
  title: string
  imageUrl: string
  targetUrl: string
  startsOn: string
  endsOn: string | null
  active: boolean
  appliesToAll: boolean
  complexIds: Id[]
  /** Promoción a la que lleva; entonces `targetUrl` es `/promociones#promo-{id}` y lo pone el servidor. */
  promotionId: Id | null
}

export type BannerInput = Omit<Banner, 'id' | 'version'>

/* Folios (cupones) */

export type FolioKind = 'promotional' | 'corporate' | 'cinepass' | 'mastercard-2x1'
export type FolioUse = 'tickets' | 'concessions' | 'both'
/** Un folio activo con la fecha ya pasada se informa como vencido; cancelar también lo deja vencido. */
export type FolioStatus = 'active' | 'used' | 'expired'

export interface Folio extends Versioned {
  id: Id
  code: string
  kind: FolioKind
  use: FolioUse
  status: FolioStatus
  promotionId: Id | null
  promotionName: string | null
  expiresOn: string | null
  /** `null`: usos ilimitados. */
  maxUses: number | null
  uses: number
}

export interface FolioQuery { promotionId?: Id; status?: FolioStatus; search?: string }
export interface FolioList { items: Folio[]; total: number; shown: number }

/** Lo común al dar de alta uno o varios folios. */
export interface FolioInput {
  kind: FolioKind
  use: FolioUse
  promotionId: Id
  expiresOn: string | null
  maxUses: number | null
}

export interface ClubLevel extends Versioned {
  id: Id
  name: string
  minVisits: number
  maxVisits: number | null
  pointsPercent: number
  benefits: string
}

/* Empleados */

export interface Role extends Versioned {
  id: Id
  name: string
  isManager: boolean
  responsibilities: string
  area: string
  /** Qué puede hacer en el sistema una cuenta con este puesto (`rol_permiso`). Solo los puestos de mando tienen. */
  permissions: Permission[]
}

/** Cuenta de acceso del empleado (`usuario_admin`). */
export interface EmployeeAccount {
  username: string
  active: boolean
  /** Administra toda la cadena (`complejo_id` nulo). Solo el administrador la modifica. */
  chainWide: boolean
  lastAccess: Date | null
}

export type EmployeeStatus = 'active' | 'leave' | 'inactive'

export interface Employee extends Versioned {
  id: Id
  firstName: string
  lastName: string
  secondLastName: string | null
  email: string | null
  phone: string | null
  birthDate: string
  hiredOn: string
  salaryCents: Cents
  status: EmployeeStatus
  complexId: Id
  roleId: Id
  /** `null`: no entra al sistema. */
  account: EmployeeAccount | null
}

export type EmployeeInput = Omit<Employee, 'id' | 'version' | 'account'>

/** La contraseña temporal llega una sola vez: no se guarda en el navegador. */
export interface AccountIssued { employee: Employee; temporaryPassword: string }

/* Bitácora */

export interface Activity {
  id: Id
  at: Date
  actor: string
  area: string
  summary: string
}

/* Estadísticas */

/**
 * Ventas pagadas de un día o un periodo. `revenueCents` ya descuenta reembolsos. Boletos y dulcería van a precio de
 * lista y el descuento de las promociones aparte: revenue = boletos + dulcería + cargos + otros − descuento.
 */
export interface SalesFigures {
  sales: number
  tickets: number
  concessionUnits: number
  revenueCents: Cents
  ticketRevenueCents: Cents
  concessionsCents: Cents
  serviceFeesCents: Cents
  /** Lo que no cuadra con el detalle de la venta (ventas viejas incompletas). Normalmente 0. */
  otherCents: Cents
  /** Lo que descontaron las promociones (`venta.descuento_total`). */
  discountCents: Cents
  /** Cargos por boleto, como los lentes 3D (`detalle_venta_boleto.cargo_extra`). */
  extraChargesCents: Cents
  /** Lo devuelto por cancelaciones parciales de ventas que siguen pagadas. */
  refundsCents: Cents
}

/** Asientos de un grupo de funciones y cuántos se vendieron. */
export interface Occupancy {
  screenings: number
  seats: number
  sold: number
  revenueCents: Cents
  /** Funciones sin ningún boleto vendido. */
  empty: number
}

/** Ventas de un canal (Online, Taquilla, Kiosco) o de una forma de pago. */
export interface ShareStat {
  name: string
  sales: number
  revenueCents: Cents
}

export interface Stats {
  period: {
    from: string
    to: string
    /** Periodo anterior del mismo largo, para comparar. */
    previousFrom: string
    previousTo: string
    /** Último día con ocupación medida (hoy si el rango llega al futuro); `null` si todo el rango es futuro. */
    screeningsThrough: string | null
  }
  sales: SalesFigures
  previous: SalesFigures
  daily: { date: string; figures: SalesFigures }[]
  ticketTypes: { id: Id; name: string; tickets: number; revenueCents: Cents }[]
  products: { id: Id; name: string; category: string; isCombo: boolean; units: number; revenueCents: Cents }[]
  screenings: Occupancy
  movies: { id: Id; title: string; figures: Occupancy }[]
  /** `weekday`: 1 = lunes … 7 = domingo. `hour`: hora de inicio de la función. */
  slots: { weekday: number; hour: number; figures: Occupancy }[]
  formats: { id: Id; name: string; figures: Occupancy }[]
  channels: ShareStat[]
  payments: ShareStat[]
  /**
   * Compradores identificados (socio del Club o correo). Las ventas de taquilla sin correo no se atribuyen a nadie,
   * así que `buyersRevenueCents` puede ser menor que el ingreso total.
   */
  customers: { buyers: number; buyersRevenueCents: Cents; returningBuyers: number; memberSales: number; memberRevenueCents: Cents }
  /** Boletos según cuántos días antes de la función se compraron. */
  advance: { sameDay: number; upToTwoDays: number; upToSixDays: number; weekOrMore: number }
  /** Reembolsos registrados en el periodo (por fecha de cancelación). */
  refunds: { sales: number; amountCents: Cents }
  /** Ranking por complejo; vacío si solo se ve uno. */
  complexes: { id: Id; name: string; sales: number; tickets: number; revenueCents: Cents; occupancy: Occupancy }[]
  /** Descuentos del periodo y folios de gestión (los folios no tienen fecha: son del total). */
  discounts: {
    totalCents: Cents
    salesWithDiscount: number
    promotions: { id: Id; name: string; sales: number; discountCents: Cents }[]
    foliosIssued: number
    foliosUsed: number
    folioRedemptions: number
  }
  /** Ocupación por tipo de sala (Tradicional, VIP, IMAX…). */
  roomTypes: { id: Id; name: string; figures: Occupancy }[]
  /** Ocupación por idioma (Español, Subtitulada, Doblada). */
  languages: { id: Id; name: string; figures: Occupancy }[]
  /** Cuándo se compra: ventas por hora (0–23) y por día de la semana (0 = lunes … 6 = domingo). */
  timing: { hours: number[]; weekdays: number[] }
  /** Carritos de la página creados en el periodo. */
  carts: { created: number; converted: number; abandoned: number; open: number }
  /** Ventas que incluyeron algo de dulcería. */
  salesWithConcessions: number
}

/** Un conteo con nombre (rango de edad, género). */
export interface NamedCount {
  name: string
  count: number
}

/**
 * Estadísticas del Club Cinépolis (toda la cadena). Socios, niveles y saldo de puntos son la foto de hoy; altas,
 * compras y movimientos de puntos son del periodo.
 */
export interface ClubStats {
  from: string
  to: string
  members: number
  newMembers: number
  /** Socios que compraron en el periodo. */
  activeMembers: number
  /** Promedio de visitas del semestre en curso. */
  averageVisits: number
  /** `nearNext`: socios a 1 o 2 visitas del mínimo del siguiente nivel. */
  levels: { id: Id; name: string; minVisits: number; maxVisits: number | null; members: number; nearNext: number }[]
  points: { balance: number; earned: number; redeemed: number; expiring: number; expiringMembers: number }
  sales: {
    memberSales: number; memberRevenueCents: Cents; memberTickets: number
    otherSales: number; otherRevenueCents: Cents; otherTickets: number
  }
  ages: NamedCount[]
  genders: NamedCount[]
}
