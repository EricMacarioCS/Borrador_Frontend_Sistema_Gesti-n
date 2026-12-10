/**
 * Contrato JSON del API de gestión (`/api/admin/v1`). Es la referencia para backend: camelCase,
 * IDs como texto, dinero en centavos, instantes ISO 8601 con zona y fechas de negocio AAAA-MM-DD.
 * El simulador produce exactamente estas formas, así que ambos modos usan los mismos conversores.
 */
import { z } from 'zod'
import { isInstant, isIsoDate } from '@/shared/lib/datetime'

export const MoneyDto = z.object({ amount: z.number().int(), currency: z.literal('MXN') })
export const LabeledDto = z.object({ code: z.string(), name: z.string() })
const Instant = z.string().refine(isInstant, 'Se esperaba un instante ISO 8601 con zona horaria')
const BusinessDate = z.string().refine(isIsoDate, 'Se esperaba una fecha AAAA-MM-DD')
const LocalTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Se esperaba una hora HH:MM')
const Version = z.number().int().min(0)

export const ListOf = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item) })

/* Sesión */

export const SessionDto = z.object({
  user: z.object({ id: z.string(), name: z.string(), username: z.string(), email: z.string(), roleName: z.string() }).nullable(),
  permissions: z.array(z.string()),
  complexId: z.string().nullable(),
  csrfToken: z.string().nullable()
})

/* Datos de referencia */

export const ComplexDto = z.object({
  id: z.string(), version: Version, name: z.string(), slug: z.string(), kind: z.string(),
  cityId: z.string(), cityName: z.string(), address: z.string(), postalCode: z.string(), openedOn: BusinessDate,
  imageUrl: z.string().nullable(), vistaId: z.string().nullable(), timeZone: z.string(),
  roomCount: z.number().int().min(0), seatCount: z.number().int().min(0)
})

export const ReferenceDto = z.object({
  serverNow: Instant,
  cities: z.array(z.object({ id: z.string(), name: z.string() })),
  complexes: z.array(ComplexDto),
  roomTypes: z.array(LabeledDto),
  projections: z.array(LabeledDto),
  languages: z.array(LabeledDto),
  movieCategories: z.array(LabeledDto),
  ratings: z.array(z.object({ code: z.string(), description: z.string() })),
  genres: z.array(z.string()),
  limits: z.object({ maxScreeningsPerBatch: z.number().int().positive(), cleaningMinutes: z.number().int().min(0) })
})

export const RoomDto = z.object({
  id: z.string(), version: Version, complexId: z.string(), number: z.number().int().positive(), name: z.string(),
  type: LabeledDto, projections: z.array(LabeledDto), capacity: z.number().int().min(0),
  /** Sin plano de asientos no se puede programar. Si el servidor no lo manda, se asume que sí tiene. */
  hasSeatTemplate: z.boolean().default(true)
})

export const SeatTemplateDto = z.object({
  roomId: z.string(), version: Version,
  rows: z.array(z.object({
    label: z.string().min(1),
    seats: z.array(z.object({ column: z.number().int().positive(), kind: z.string() }))
  }))
})

/* Películas y funciones */

export const MovieDto = z.object({
  id: z.string(), version: Version, title: z.string(), slug: z.string(), rating: z.string(),
  genres: z.array(z.string()), durationMinutes: z.number().int().positive(), synopsis: z.string(), category: z.string(),
  isSpecialEvent: z.boolean(),
  media: z.object({ posterUrl: z.string().nullable(), bannerUrl: z.string().nullable(), trailerUrl: z.string().nullable() }),
  vistaId: z.string().nullable(),
  cast: z.array(z.object({ name: z.string(), role: z.string() })),
  upcomingScreenings: z.number().int().min(0),
  // Servidores viejos no los mandan: entonces todas cuentan como en cartelera.
  inShowing: z.boolean().default(true),
  lastScreeningDate: z.string().nullable().default(null)
})

export const ScreeningDto = z.object({
  id: z.string(), version: Version, movieId: z.string(), movieTitle: z.string(), complexId: z.string(),
  room: z.object({ id: z.string(), number: z.number().int().positive(), type: LabeledDto }),
  projection: LabeledDto, language: LabeledDto,
  date: BusinessDate, startTime: LocalTime, endTime: LocalTime, endsNextDay: z.boolean(),
  isPresale: z.boolean(), active: z.boolean(), hasTicketsSold: z.boolean(), isCancelled: z.boolean().default(false)
})

export const CancellationSummaryDto = z.object({
  screenings: z.number().int(), tickets: z.number().int(), sales: z.number().int(),
  fullSales: z.number().int(), partialSales: z.number().int(), refund: MoneyDto
})

export const StatusSummaryDto = z.object({
  active: z.boolean(), applied: z.boolean(), changed: z.number().int(),
  skipped: z.array(z.object({ reason: z.string(), count: z.number().int() }))
})

export const SchedulePlanDto = z.object({
  tooMany: z.boolean(),
  rows: z.array(z.object({
    key: z.string(), movieId: z.string(), movieTitle: z.string(), complexId: z.string(),
    room: z.object({ id: z.string(), number: z.number().int().positive() }).nullable(),
    roomType: LabeledDto, projection: LabeledDto, language: LabeledDto,
    date: BusinessDate, startTime: LocalTime, endTime: LocalTime, endsNextDay: z.boolean(),
    problem: z.string().nullable(), replacesInactive: z.boolean().default(false)
  }))
})

/* Dulcería */

export const ProductDto = z.object({
  id: z.string(), version: Version, apiId: z.string().nullable(), name: z.string(), description: z.string(),
  imageUrl: z.string().nullable(), category: z.object({ id: z.string(), name: z.string() }), structure: z.string(),
  rules: z.array(z.object({
    id: z.string(), title: z.string(), kind: z.string(), min: z.number().int().min(0), max: z.number().int().min(1),
    options: z.array(z.object({ id: z.string(), apiId: z.string().nullable(), name: z.string(), extra: MoneyDto, isDefault: z.boolean() })),
    group: z.string().nullable().default(null), groupOrder: z.number().int().default(0)
  })),
  complexCount: z.number().int().min(0)
})

export const CatalogEntryDto = z.object({
  complexId: z.string(), version: Version, product: ProductDto, price: MoneyDto, available: z.boolean(),
  optionSettings: z.array(z.object({ optionId: z.string(), active: z.boolean(), extra: MoneyDto }))
})

export const PriceChangeDto = z.object({
  id: z.string(), productName: z.string(), previous: MoneyDto, current: MoneyDto, changedAt: Instant
})

/* Tarifas y promociones */

export const TicketTypeDto = z.object({
  id: z.string(), version: Version, name: z.string(), description: z.string(), isPromotional: z.boolean(),
  fixedPrice: MoneyDto.nullable(),
  // Dónde aplica en la tarifa (columnas nuevas de tipo_boleto). Si el servidor aún no las manda, aplica en todas.
  active: z.boolean().optional(), roomTypes: z.array(z.string()).nullable().optional(),
  projections: z.array(z.string()).nullable().optional(), category: z.string().nullable().optional()
})

export const GlassesFeeResultDto = z.object({ glassesFee: MoneyDto, updated: z.number().int(), unchanged: z.number().int() })

export const PriceSheetDto = z.object({
  complexId: z.string(), version: Version,
  prices: z.array(z.object({
    roomType: z.string(), projection: z.string(), ticketTypeId: z.string(), price: MoneyDto, onlineFee: MoneyDto
  })),
  glassesFee: MoneyDto
})

export const TicketPriceHistoryDto = z.object({
  id: z.string(), at: Instant, actor: z.string(), summary: z.string(),
  changes: z.array(z.object({
    roomType: z.string(), projection: z.string(), ticketType: z.string(), before: MoneyDto.nullable(), after: MoneyDto.nullable()
  }))
})

const HourMinute = z.string().regex(/^\d{2}:\d{2}$/)

export const PromotionRulesDto = z.object({
  appliesTo: z.enum(['tickets', 'concessions', 'both']),
  benefit: z.enum(['2x1', 'percent', 'fixed-price', 'fixed-amount', 'free-product']).nullable(),
  percent: z.number().nullable(), amount: MoneyDto.nullable(), giftProductId: z.string().nullable(),
  weekdays: z.array(z.number().int().min(0).max(6)).nullable(), roomTypes: z.array(z.string()).nullable(), projections: z.array(z.string()),
  startsFrom: HourMinute.nullable(), startsUntil: HourMinute.nullable(),
  minTickets: z.number().int().nullable(), maxTickets: z.number().int().nullable(),
  quotaPerMember: z.number().int().nullable(), quotaPeriod: z.enum(['day', 'week', 'month', 'semester', 'validity']).nullable(),
  stackable: z.boolean(), online: z.boolean(), requiresCode: z.boolean()
})

export const PromotionDto = z.object({
  id: z.string(), version: Version, name: z.string(), kind: z.string(),
  description: z.string(), restrictions: z.string(),
  validFrom: BusinessDate, validTo: BusinessDate.nullable(), appliesToAll: z.boolean(), complexIds: z.array(z.string()),
  clubLevelId: z.string().nullable(), active: z.boolean(), rules: PromotionRulesDto
})

export const PromotionKindDto = z.object({ code: z.string(), name: z.string(), description: z.string(), active: z.boolean() })

export const ClubLevelDto = z.object({
  id: z.string(), version: Version, name: z.string(), minVisits: z.number().int().min(0),
  maxVisits: z.number().int().min(0).nullable(), pointsPercent: z.number().min(0), benefits: z.string()
})

/* Contenido */

export const BannerDto = z.object({
  id: z.string(), version: Version, title: z.string(), imageUrl: z.string(), targetUrl: z.string(),
  startsOn: BusinessDate, endsOn: BusinessDate.nullable(), active: z.boolean(), appliesToAll: z.boolean(), complexIds: z.array(z.string()),
  promotionId: z.string().nullable()
})

export const FolioDto = z.object({
  id: z.string(), version: Version, code: z.string(), kind: z.enum(['promotional', 'corporate', 'cinepass', 'mastercard-2x1']),
  use: z.enum(['tickets', 'concessions', 'both']), status: z.enum(['active', 'used', 'expired']),
  promotionId: z.string().nullable(), promotionName: z.string().nullable(), expiresOn: BusinessDate.nullable(),
  maxUses: z.number().int().nullable(), uses: z.number().int()
})
export const FolioListDto = z.object({ items: z.array(FolioDto), total: z.number().int(), shown: z.number().int() })

/* Empleados y bitácora */

export const RoleDto = z.object({
  id: z.string(), version: Version, name: z.string(), isManager: z.boolean(), responsibilities: z.string(), area: z.string(),
  permissions: z.array(z.string()).default([])
})

export const EmployeeAccountDto = z.object({ username: z.string(), active: z.boolean(), chainWide: z.boolean(), lastAccess: Instant.nullable() })

export const EmployeeDto = z.object({
  id: z.string(), version: Version, firstName: z.string(), lastName: z.string(), secondLastName: z.string().nullable(),
  email: z.string().nullable(), phone: z.string().nullable(), birthDate: BusinessDate, hiredOn: BusinessDate,
  salary: MoneyDto, status: z.string(), complexId: z.string(), roleId: z.string(), account: EmployeeAccountDto.nullable().default(null)
})

export const AccountIssuedDto = z.object({ employee: EmployeeDto, temporaryPassword: z.string().min(1) })

export const ActivityDto = z.object({ id: z.string(), at: Instant, actor: z.string(), area: z.string(), summary: z.string() })

const SalesFiguresDto = z.object({
  sales: z.number().int(), tickets: z.number().int(), concessionUnits: z.number().int(),
  revenue: MoneyDto, ticketRevenue: MoneyDto, concessions: MoneyDto, serviceFees: MoneyDto, other: MoneyDto, discount: MoneyDto,
  extraCharges: MoneyDto, refunds: MoneyDto
})
const OccupancyDto = z.object({ screenings: z.number().int(), seats: z.number().int(), sold: z.number().int(), revenue: MoneyDto, empty: z.number().int() })
const ShareStatDto = z.object({ name: z.string(), sales: z.number().int(), revenue: MoneyDto })
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const StatsDto = z.object({
  period: z.object({ from: IsoDate, to: IsoDate, previousFrom: IsoDate, previousTo: IsoDate, screeningsThrough: IsoDate.nullable() }),
  sales: SalesFiguresDto,
  previous: SalesFiguresDto,
  daily: z.array(z.object({ date: IsoDate, figures: SalesFiguresDto })),
  ticketTypes: z.array(z.object({ ticketTypeId: z.string(), name: z.string(), tickets: z.number().int(), revenue: MoneyDto })),
  products: z.array(z.object({
    productId: z.string(), name: z.string(), category: z.string(), isCombo: z.boolean(), units: z.number().int(), revenue: MoneyDto
  })),
  screenings: OccupancyDto,
  movies: z.array(z.object({ movieId: z.string(), title: z.string(), figures: OccupancyDto })),
  slots: z.array(z.object({ weekday: z.number().int().min(1).max(7), hour: z.number().int().min(0).max(23), figures: OccupancyDto })),
  formats: z.array(z.object({ formatId: z.string(), name: z.string(), figures: OccupancyDto })),
  channels: z.array(ShareStatDto),
  payments: z.array(ShareStatDto),
  customers: z.object({
    buyers: z.number().int(), buyersRevenue: MoneyDto, returningBuyers: z.number().int(), memberSales: z.number().int(), memberRevenue: MoneyDto
  }),
  advance: z.object({ sameDay: z.number().int(), upToTwoDays: z.number().int(), upToSixDays: z.number().int(), weekOrMore: z.number().int() }),
  refunds: z.object({ sales: z.number().int(), amount: MoneyDto }),
  complexes: z.array(z.object({
    complexId: z.string(), name: z.string(), sales: z.number().int(), tickets: z.number().int(), revenue: MoneyDto, occupancy: OccupancyDto
  })),
  discounts: z.object({
    total: MoneyDto, salesWithDiscount: z.number().int(),
    promotions: z.array(z.object({ promotionId: z.string(), name: z.string(), sales: z.number().int(), discount: MoneyDto })),
    foliosIssued: z.number().int(), foliosUsed: z.number().int(), folioRedemptions: z.number().int()
  }),
  roomTypes: z.array(z.object({ formatId: z.string(), name: z.string(), figures: OccupancyDto })).default([]),
  languages: z.array(z.object({ formatId: z.string(), name: z.string(), figures: OccupancyDto })).default([]),
  timing: z.object({ hours: z.array(z.number().int()), weekdays: z.array(z.number().int()) })
    .default({ hours: Array<number>(24).fill(0), weekdays: Array<number>(7).fill(0) }),
  carts: z.object({ created: z.number().int(), converted: z.number().int(), abandoned: z.number().int(), open: z.number().int() })
    .default({ created: 0, converted: 0, abandoned: 0, open: 0 }),
  salesWithConcessions: z.number().int().default(0)
})

const NamedCountDto = z.object({ name: z.string(), count: z.number().int() })
export const ClubStatsDto = z.object({
  from: IsoDate, to: IsoDate, members: z.number().int(), newMembers: z.number().int(), activeMembers: z.number().int(),
  averageVisits: z.number(),
  levels: z.array(z.object({
    levelId: z.string(), name: z.string(), minVisits: z.number().int(), maxVisits: z.number().int().nullable(),
    members: z.number().int(), nearNext: z.number().int()
  })),
  points: z.object({ balance: z.number(), earned: z.number(), redeemed: z.number(), expiring: z.number(), expiringMembers: z.number().int() }),
  sales: z.object({
    memberSales: z.number().int(), memberRevenue: MoneyDto, memberTickets: z.number().int(),
    otherSales: z.number().int(), otherRevenue: MoneyDto, otherTickets: z.number().int()
  }),
  ages: z.array(NamedCountDto),
  genders: z.array(NamedCountDto)
})

export type MoneyJson = z.input<typeof MoneyDto>
export type SessionJson = z.input<typeof SessionDto>
export type ReferenceJson = z.input<typeof ReferenceDto>
export type ComplexJson = z.input<typeof ComplexDto>
export type RoomJson = z.input<typeof RoomDto>
export type SeatTemplateJson = z.input<typeof SeatTemplateDto>
export type MovieJson = z.input<typeof MovieDto>
export type ScreeningJson = z.input<typeof ScreeningDto>
export type SchedulePlanJson = z.input<typeof SchedulePlanDto>
export type ProductJson = z.input<typeof ProductDto>
export type CatalogEntryJson = z.input<typeof CatalogEntryDto>
export type PriceChangeJson = z.input<typeof PriceChangeDto>
export type TicketTypeJson = z.input<typeof TicketTypeDto>
export type PriceSheetJson = z.input<typeof PriceSheetDto>
export type TicketPriceHistoryJson = z.input<typeof TicketPriceHistoryDto>
export type PromotionJson = z.input<typeof PromotionDto>
export type ClubLevelJson = z.input<typeof ClubLevelDto>
export type BannerJson = z.input<typeof BannerDto>
export type RoleJson = z.input<typeof RoleDto>
export type EmployeeJson = z.input<typeof EmployeeDto>
export type ActivityJson = z.input<typeof ActivityDto>
export type StatsJson = z.input<typeof StatsDto>
