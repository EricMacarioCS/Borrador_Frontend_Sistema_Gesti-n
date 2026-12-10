/**
 * Puertos: lo que la interfaz necesita del backend. Hay dos implementaciones, `src/adapters/http`
 * (API real) y el mismo adaptador sobre el simulador de `src/mocks`. Las vistas solo conocen estas interfaces.
 */
import type {
  AccountIssued, Activity, Banner, BannerInput, CatalogEntry, CatalogEntryInput, ClubLevel, Employee, EmployeeInput,
  Id, Movie, MovieInput, NewRoom, PriceChange, PriceSheet, Product, ProductCategory, ProductInput,
  Folio, FolioInput, FolioList, FolioQuery, Promotion, PromotionInput, PromotionKind, ReferenceData, Role, Room, Complex, Screening, ScreeningItem, ScreeningUpdate, CancellationSummary,
  ScheduleRequest, SchedulePlan, SeatTemplate, Session, Stats, ClubStats, StatusSummary, TicketPrice, TicketPriceHistoryEntry, TicketType
} from './models'

export interface AuthPort {
  getSession(signal?: AbortSignal): Promise<Session>
  /** `login`: correo o nombre de usuario. */
  signIn(login: string, password: string): Promise<Session>
  signOut(): Promise<Session>
  /** Cambia la contraseña propia; las demás sesiones de la cuenta se cierran. */
  changePassword(currentPassword: string, newPassword: string): Promise<void>
}

export interface ReferencePort {
  load(signal?: AbortSignal): Promise<ReferenceData>
}

export interface MoviesPort {
  list(signal?: AbortSignal): Promise<Movie[]>
  create(input: MovieInput): Promise<Movie>
  update(id: Id, input: MovieInput & { version: number }): Promise<Movie>
  remove(id: Id, version: number): Promise<void>
}

export interface ScreeningQuery {
  from: string
  to: string
  complexId?: Id
  movieId?: Id
}

export interface ScreeningsPort {
  list(query: ScreeningQuery, signal?: AbortSignal): Promise<Screening[]>
  preview(request: ScheduleRequest, signal?: AbortSignal): Promise<SchedulePlan>
  /** Crea las funciones del plan, salvo las desmarcadas. El servidor vuelve a validar todo. */
  createBatch(request: ScheduleRequest, excludedKeys: string[], idempotencyKey: string): Promise<Screening[]>
  /**
   * Activa o desactiva las funciones del complejo entre `from` y `to` que no han empezado. Con `apply: false`
   * solo dice qué pasaría. Desactivar no borra: dejan de venderse y se pueden volver a activar.
   */
  setStatus(input: { complexId: Id; from: string; to: string; active: boolean; apply: boolean }): Promise<StatusSummary>
  /** Revisa una lista exacta, en orden: cada función cuenta las anteriores como ocupadas. */
  previewList(items: ScreeningItem[], signal?: AbortSignal): Promise<SchedulePlan>
  /** Crea las funciones válidas de la lista. El servidor vuelve a revisar todo. */
  createList(items: ScreeningItem[], idempotencyKey: string): Promise<Screening[]>
  update(id: Id, input: ScreeningUpdate): Promise<Screening>
  remove(ids: Id[]): Promise<void>
  /** Cuántos boletos, ventas y cuánto reembolso implica cancelar estas funciones. */
  previewCancellation(ids: Id[], signal?: AbortSignal): Promise<CancellationSummary>
  /** Desactiva las funciones, cancela sus boletos y registra el reembolso. */
  cancel(ids: Id[], reason: string, idempotencyKey: string): Promise<CancellationSummary>
}

export interface ComplexesPort {
  update(complex: Complex): Promise<Complex>
  listRooms(complexId: Id, signal?: AbortSignal): Promise<Room[]>
  updateRoom(room: Room): Promise<Room>
  /** Agrega una sala al complejo, con su plano de asientos. */
  createRoom(room: NewRoom): Promise<Room>
  getSeatTemplate(roomId: Id, signal?: AbortSignal): Promise<SeatTemplate>
  saveSeatTemplate(template: SeatTemplate): Promise<SeatTemplate>
}

export interface PricesPort {
  listTicketTypes(signal?: AbortSignal): Promise<TicketType[]>
  saveTicketType(type: Omit<TicketType, 'id'> & { id: Id | null }): Promise<TicketType>
  getSheet(complexId: Id, signal?: AbortSignal): Promise<PriceSheet>
  saveSheet(complexId: Id, version: number, prices: TicketPrice[], glassesFeeCents: number): Promise<PriceSheet>
  /** Últimos guardados de la tarifa del complejo, del más reciente al más viejo. */
  history(complexId: Id, signal?: AbortSignal): Promise<TicketPriceHistoryEntry[]>
  /** Pone el mismo cargo por lentes 3D en todos los complejos que administra la cuenta. */
  applyGlassesFeeToAll(glassesFeeCents: number): Promise<GlassesFeeResult>
}

export interface GlassesFeeResult {
  glassesFeeCents: number
  /** Complejos cuyo cargo cambió. */
  updated: number
  /** Complejos que ya tenían ese cargo. */
  unchanged: number
}

export interface ProductsPort {
  listCategories(signal?: AbortSignal): Promise<ProductCategory[]>
  createCategory(name: string): Promise<ProductCategory>
  list(signal?: AbortSignal): Promise<Product[]>
  create(input: ProductInput): Promise<Product>
  update(id: Id, input: ProductInput & { version: number }): Promise<Product>
  catalog(complexId: Id, signal?: AbortSignal): Promise<CatalogEntry[]>
  saveCatalogEntry(complexId: Id, productId: Id, input: CatalogEntryInput): Promise<CatalogEntry>
  removeCatalogEntry(complexId: Id, productId: Id, version: number): Promise<void>
  /** Marca a mano si el producto se vende en ese complejo. No toca precio ni opciones. */
  setAvailability(complexId: Id, productId: Id, version: number, available: boolean): Promise<CatalogEntry>
  priceHistory(complexId: Id, signal?: AbortSignal): Promise<PriceChange[]>
}

export interface PromotionsPort {
  list(signal?: AbortSignal): Promise<Promotion[]>
  /** Tipos de `cat_tipo_promocion`, activos e inactivos. */
  listKinds(signal?: AbortSignal): Promise<PromotionKind[]>
  /** Pausa o reanuda sin tocar la vigencia. */
  setActive(id: Id, active: boolean, version: number): Promise<Promotion>
  /** Folios de gestión (nunca los comprobantes de compra de la página web); hasta 300 por consulta. */
  listFolios(query: FolioQuery, signal?: AbortSignal): Promise<FolioList>
  /** Un folio; sin código se genera uno. */
  createFolio(input: FolioInput & { code: string | null }): Promise<Folio>
  /** Varios folios con códigos generados; devuelve los códigos. */
  createFolios(input: FolioInput & { count: number; prefix: string | null }): Promise<string[]>
  updateFolio(id: Id, input: { version: number; expiresOn: string | null; maxUses: number | null }): Promise<Folio>
  /** Lo deja vencido: la base no tiene estado «cancelado». */
  cancelFolio(id: Id, version: number): Promise<Folio>
  create(input: PromotionInput): Promise<Promotion>
  update(id: Id, input: PromotionInput & { version: number }): Promise<Promotion>
  listClubLevels(signal?: AbortSignal): Promise<ClubLevel[]>
  /** Guarda todos los niveles a la vez: el servidor revisa que los rangos de visitas formen una escalera. */
  saveClubLevels(levels: ClubLevel[]): Promise<ClubLevel[]>
}

export interface ContentPort {
  listBanners(signal?: AbortSignal): Promise<Banner[]>
  createBanner(input: BannerInput): Promise<Banner>
  updateBanner(id: Id, input: BannerInput & { version: number }): Promise<Banner>
  removeBanner(id: Id, version: number): Promise<void>
  /** Pasa los banners de una promoción a otra (al duplicar); devuelve cuántos. */
  relinkBanners(fromPromotionId: Id, toPromotionId: Id): Promise<number>
}

export interface EmployeesPort {
  list(signal?: AbortSignal): Promise<Employee[]>
  create(input: EmployeeInput): Promise<Employee>
  update(id: Id, input: EmployeeInput & { version: number }): Promise<Employee>
  createAccount(employeeId: Id): Promise<AccountIssued>
  setAccountActive(employeeId: Id, active: boolean): Promise<Employee>
  resetPassword(employeeId: Id): Promise<AccountIssued>
  listRoles(signal?: AbortSignal): Promise<Role[]>
  saveRole(role: Omit<Role, 'id'> & { id: Id | null }): Promise<Role>
}

export interface ActivityPort {
  /**
   * Últimos cambios hechos en el sistema (bitácora), del más reciente al más viejo. Una cuenta de complejo solo recibe
   * lo que hizo el personal de su complejo. `area` filtra por módulo (por ejemplo, «Tarifas»).
   */
  list(limit: number, signal?: AbortSignal, area?: string): Promise<Activity[]>
}

export interface StatsQuery {
  from: string
  to: string
  /** Sin complejo: todos los que la cuenta puede ver. */
  complexId?: Id
}

export interface StatsPort {
  /** Ventas pagadas por fecha de venta y ocupación de las funciones del rango (hasta hoy). */
  get(query: StatsQuery, signal?: AbortSignal): Promise<Stats>
  /** Club Cinépolis de toda la cadena (solo el administrador de la cadena). */
  club(query: { from: string; to: string }, signal?: AbortSignal): Promise<ClubStats>
}

export interface Services {
  mode: 'mock' | 'http'
  auth: AuthPort
  reference: ReferencePort
  movies: MoviesPort
  screenings: ScreeningsPort
  complexes: ComplexesPort
  prices: PricesPort
  products: ProductsPort
  promotions: PromotionsPort
  content: ContentPort
  employees: EmployeesPort
  activity: ActivityPort
  stats: StatsPort
}
