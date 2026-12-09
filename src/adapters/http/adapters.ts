/**
 * Implementación HTTP de los puertos. En modo simulado se usa este mismo código con un `fetch` falso,
 * así que lo que funciona en la simulación ya ejercita la conversión real.
 */
import { z } from 'zod'
import type { Services } from '@/domain/ports'
import { ApiError } from '@/shared/lib/errors'
import { createHttpClient, type HttpClient, type RequestOptions } from '@/shared/lib/http'
import { syncClock } from '@/shared/lib/clock'
import * as S from './schemas'
import * as M from './mappers'

export interface HttpAdapterOptions {
  baseUrl: string
  fetchImpl?: typeof fetch
  /** Se llama cuando el servidor responde que la sesión ya no es válida. */
  onUnauthorized?: () => void
}

const path = (template: string, ...values: string[]) =>
  values.reduce((result, value) => result.replace(/\{[^}]+\}/, encodeURIComponent(value)), template)

export function createHttpAdapters(options: HttpAdapterOptions): Omit<Services, 'mode'> {
  let csrfToken: string | null = null
  const raw = createHttpClient({ baseUrl: options.baseUrl, fetchImpl: options.fetchImpl, csrfToken: () => csrfToken })

  async function guard<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      if (error instanceof ApiError && (error.code === 'SESSION_REQUIRED' || error.code === 'SESSION_EXPIRED')) options.onUnauthorized?.()
      throw error
    }
  }

  // Ante CSRF_INVALID se renueva la sesión y se repite la escritura una sola vez.
  async function write<T>(send: (target: string, request?: RequestOptions) => Promise<T>, target: string, request?: RequestOptions): Promise<T> {
    try {
      return await send(target, request)
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'CSRF_INVALID') throw error
      const session = M.parse(S.SessionDto, await raw.get('/session'), 'session')
      csrfToken = session.csrfToken
      return send(target, request)
    }
  }

  const http: HttpClient = {
    get: <T>(target: string, request?: RequestOptions) => guard(() => raw.get<T>(target, request)),
    post: <T>(target: string, request?: RequestOptions) => guard(() => write<T>((p, r) => raw.post<T>(p, r), target, request)),
    put: <T>(target: string, request?: RequestOptions) => guard(() => write<T>((p, r) => raw.put<T>(p, r), target, request)),
    delete: <T>(target: string, request?: RequestOptions) => guard(() => write<T>((p, r) => raw.delete<T>(p, r), target, request))
  }

  const list = async <T extends z.ZodType, R>(target: string, schema: T, map: (dto: z.output<T>) => R, what: string, request?: RequestOptions) =>
    M.parse(S.ListOf(schema), await http.get(target, request), what).items.map(map)

  const keepSession = (dto: z.output<typeof S.SessionDto>) => {
    csrfToken = dto.csrfToken
    return M.toSession(dto)
  }

  return {
    auth: {
      async getSession(signal) {
        return keepSession(M.parse(S.SessionDto, await raw.get('/session', { signal }), 'session'))
      },
      async signIn(login, password) {
        // Inicia sin token: el servidor emite uno nuevo con la sesión.
        return keepSession(M.parse(S.SessionDto, await raw.post('/session', { body: { login, password } }), 'session'))
      },
      async signOut() {
        return keepSession(M.parse(S.SessionDto, await raw.delete('/session'), 'session'))
      },
      async changePassword(currentPassword, newPassword) {
        await http.put('/session/password', { body: { currentPassword, newPassword } })
      }
    },

    reference: {
      async load(signal) {
        const started = Date.now()
        const data = M.toReference(M.parse(S.ReferenceDto, await http.get('/reference-data', { signal }), 'reference-data'))
        syncClock(data.serverNow, started)
        return data
      }
    },

    movies: {
      list: signal => list('/movies', S.MovieDto, M.toMovie, 'movies', { signal }),
      async create(input) {
        return M.toMovie(M.parse(S.MovieDto, await http.post('/movies', { body: M.fromMovie(input) }), 'movie'))
      },
      async update(id, input) {
        return M.toMovie(M.parse(S.MovieDto, await http.put(path('/movies/{id}', id), { body: M.fromMovie(input) }), 'movie'))
      },
      async remove(id, version) {
        await http.delete(path('/movies/{id}', id), { query: { version } })
      }
    },

    screenings: {
      list: (query, signal) => list('/screenings', S.ScreeningDto, M.toScreening, 'screenings', {
        signal, query: { from: query.from, to: query.to, complexId: query.complexId, movieId: query.movieId }
      }),
      async preview(request, signal) {
        return M.toSchedulePlan(M.parse(S.SchedulePlanDto, await http.post('/screening-batches/preview', { body: request, signal }), 'schedule-plan'))
      },
      async createBatch(request, excludedKeys, idempotencyKey) {
        const body = await http.post('/screening-batches', { body: { ...request, excludedKeys }, idempotencyKey })
        return M.parse(S.ListOf(S.ScreeningDto), body, 'screening-batch').items.map(M.toScreening)
      },
      async previewList(items, signal) {
        return M.toSchedulePlan(M.parse(S.SchedulePlanDto, await http.post('/screening-lists/preview', { body: { items }, signal }), 'schedule-plan'))
      },
      async createList(items, idempotencyKey) {
        const body = await http.post('/screening-lists', { body: { items }, idempotencyKey })
        return M.parse(S.ListOf(S.ScreeningDto), body, 'screening-list').items.map(M.toScreening)
      },
      async update(id, input) {
        return M.toScreening(M.parse(S.ScreeningDto, await http.put(path('/screenings/{id}', id), { body: input }), 'screening'))
      },
      async setStatus(input) {
        return M.parse(S.StatusSummaryDto, await http.post('/screenings/status', { body: input }), 'screening-status')
      },
      async remove(ids) {
        await http.post('/screenings/removals', { body: { ids } })
      },
      async previewCancellation(ids, signal) {
        const body = await http.post('/screenings/cancellations/preview', { body: { ids }, signal })
        return M.toCancellationSummary(M.parse(S.CancellationSummaryDto, body, 'cancellation'))
      },
      async cancel(ids, reason, idempotencyKey) {
        const body = await http.post('/screenings/cancellations', { body: { ids, reason }, idempotencyKey })
        return M.toCancellationSummary(M.parse(S.CancellationSummaryDto, body, 'cancellation'))
      }
    },

    complexes: {
      async update(complex) {
        const { roomCount: _r, seatCount: _s, cityName: _c, ...body } = complex
        return M.toComplex(M.parse(S.ComplexDto, await http.put(path('/complexes/{id}', complex.id), { body }), 'complex'))
      },
      listRooms: (complexId, signal) => list(path('/complexes/{id}/rooms', complexId), S.RoomDto, M.toRoom, 'rooms', { signal }),
      async updateRoom(room) {
        const body = { version: room.version, name: room.name, type: room.type.code, projections: room.projections.map(p => p.code) }
        return M.toRoom(M.parse(S.RoomDto, await http.put(path('/rooms/{id}', room.id), { body }), 'room'))
      },
      async createRoom({ complexId, ...body }) {
        return M.toRoom(M.parse(S.RoomDto, await http.post(path('/complexes/{id}/rooms', complexId), { body }), 'room'))
      },
      async getSeatTemplate(roomId, signal) {
        return M.toSeatTemplate(M.parse(S.SeatTemplateDto, await http.get(path('/rooms/{id}/seat-template', roomId), { signal }), 'seat-template'))
      },
      async saveSeatTemplate(template) {
        const body = await http.put(path('/rooms/{id}/seat-template', template.roomId), { body: template })
        return M.toSeatTemplate(M.parse(S.SeatTemplateDto, body, 'seat-template'))
      }
    },

    prices: {
      listTicketTypes: signal => list('/ticket-types', S.TicketTypeDto, M.toTicketType, 'ticket-types', { signal }),
      async saveTicketType(type) {
        const body = { version: type.version, name: type.name, description: type.description, isPromotional: type.isPromotional, fixedPrice: type.fixedPriceCents === null ? null : M.money(type.fixedPriceCents) }
        const response = type.id ? await http.put(path('/ticket-types/{id}', type.id), { body }) : await http.post('/ticket-types', { body })
        return M.toTicketType(M.parse(S.TicketTypeDto, response, 'ticket-type'))
      },
      async getSheet(complexId, signal) {
        return M.toPriceSheet(M.parse(S.PriceSheetDto, await http.get(path('/complexes/{id}/ticket-prices', complexId), { signal }), 'ticket-prices'))
      },
      async saveSheet(complexId, version, prices, glassesFeeCents) {
        const body = {
          version,
          glassesFee: M.money(glassesFeeCents),
          prices: prices.map(p => ({ roomType: p.roomType, projection: p.projection, ticketTypeId: p.ticketTypeId, price: M.money(p.priceCents), onlineFee: M.money(p.onlineFeeCents) }))
        }
        return M.toPriceSheet(M.parse(S.PriceSheetDto, await http.put(path('/complexes/{id}/ticket-prices', complexId), { body }), 'ticket-prices'))
      },
      history: (complexId, signal) => list(path('/complexes/{id}/ticket-price-history', complexId), S.TicketPriceHistoryDto, M.toTicketPriceHistory, 'ticket-price-history', { signal }),
      async applyGlassesFeeToAll(glassesFeeCents) {
        const result = M.parse(S.GlassesFeeResultDto, await http.put('/glasses-fee', { body: { glassesFee: M.money(glassesFeeCents) } }), 'glasses-fee')
        return { glassesFeeCents: result.glassesFee.amount, updated: result.updated, unchanged: result.unchanged }
      }
    },

    products: {
      listCategories: signal => list('/product-categories', z.object({ id: z.string(), name: z.string() }), c => c, 'product-categories', { signal }),
      async createCategory(name) {
        return M.parse(z.object({ id: z.string(), name: z.string() }), await http.post('/product-categories', { body: { name } }), 'product-category')
      },
      list: signal => list('/products', S.ProductDto, M.toProduct, 'products', { signal }),
      async create(input) {
        return M.toProduct(M.parse(S.ProductDto, await http.post('/products', { body: M.fromProduct(input) }), 'product'))
      },
      async update(id, input) {
        return M.toProduct(M.parse(S.ProductDto, await http.put(path('/products/{id}', id), { body: M.fromProduct(input) }), 'product'))
      },
      catalog: (complexId, signal) => list(path('/complexes/{id}/catalog', complexId), S.CatalogEntryDto, M.toCatalogEntry, 'catalog', { signal }),
      async saveCatalogEntry(complexId, productId, input) {
        const body = await http.put(path('/complexes/{id}/catalog/{productId}', complexId, productId), { body: M.fromCatalogEntry(input) })
        return M.toCatalogEntry(M.parse(S.CatalogEntryDto, body, 'catalog-entry'))
      },
      async removeCatalogEntry(complexId, productId, version) {
        await http.delete(path('/complexes/{id}/catalog/{productId}', complexId, productId), { query: { version } })
      },
      async setAvailability(complexId, productId, version, available) {
        const body = await http.put(path('/complexes/{id}/catalog/{productId}/availability', complexId, productId), { body: { version, available } })
        return M.toCatalogEntry(M.parse(S.CatalogEntryDto, body, 'catalog-entry'))
      },
      priceHistory: (complexId, signal) => list(path('/complexes/{id}/price-history', complexId), S.PriceChangeDto, M.toPriceChange, 'price-history', { signal })
    },

    promotions: {
      list: signal => list('/promotions', S.PromotionDto, M.toPromotion, 'promotions', { signal }),
      listKinds: signal => list('/promotion-kinds', S.PromotionKindDto, M.toPromotionKind, 'promotion-kinds', { signal }),
      async create(input) {
        return M.toPromotion(M.parse(S.PromotionDto, await http.post('/promotions', { body: M.fromPromotionInput(input) }), 'promotion'))
      },
      async update(id, { version, ...input }) {
        const body = { ...M.fromPromotionInput(input), version }
        return M.toPromotion(M.parse(S.PromotionDto, await http.put(path('/promotions/{id}', id), { body }), 'promotion'))
      },
      async listFolios(query, signal) {
        const body = await http.get('/folios', { query: { promotionId: query.promotionId, status: query.status, search: query.search }, signal })
        const parsed = M.parse(S.FolioListDto, body, 'folios')
        return { items: parsed.items.map(M.toFolio), total: parsed.total, shown: parsed.shown }
      },
      async createFolio({ maxUses, ...input }) {
        const body = await http.post('/folios', { body: { ...input, maxUses, unlimited: maxUses === null } })
        return M.toFolio(M.parse(S.FolioDto, body, 'folio'))
      },
      async createFolios({ maxUses, ...input }) {
        const body = await http.post('/folios/batch', { body: { ...input, maxUses, unlimited: maxUses === null } })
        return M.parse(z.object({ codes: z.array(z.string()) }), body, 'folios-batch').codes
      },
      async updateFolio(id, { maxUses, ...input }) {
        const body = await http.put(path('/folios/{id}', id), { body: { ...input, maxUses, unlimited: maxUses === null } })
        return M.toFolio(M.parse(S.FolioDto, body, 'folio'))
      },
      async cancelFolio(id, version) {
        return M.toFolio(M.parse(S.FolioDto, await http.put(path('/folios/{id}/cancel', id), { body: { version } }), 'folio'))
      },
      async setActive(id, active, version) {
        return M.toPromotion(M.parse(S.PromotionDto, await http.put(path('/promotions/{id}/active', id), { body: { version, active } }), 'promotion'))
      },
      listClubLevels: signal => list('/club-levels', S.ClubLevelDto, M.toClubLevel, 'club-levels', { signal }),
      async saveClubLevels(levels) {
        return M.parse(S.ListOf(S.ClubLevelDto), await http.put('/club-levels', { body: { levels } }), 'club-levels').items.map(M.toClubLevel)
      }
    },

    content: {
      listBanners: signal => list('/banners', S.BannerDto, M.toBanner, 'banners', { signal }),
      async createBanner(input) {
        return M.toBanner(M.parse(S.BannerDto, await http.post('/banners', { body: input }), 'banner'))
      },
      async updateBanner(id, input) {
        return M.toBanner(M.parse(S.BannerDto, await http.put(path('/banners/{id}', id), { body: input }), 'banner'))
      },
      async removeBanner(id, version) {
        await http.delete(path('/banners/{id}', id), { query: { version } })
      },
      async relinkBanners(fromPromotionId, toPromotionId) {
        const body = await http.post('/banners/relink', { body: { fromPromotionId, toPromotionId } })
        return M.parse(z.object({ moved: z.number().int() }), body, 'banners-relink').moved
      }
    },

    employees: {
      list: signal => list('/employees', S.EmployeeDto, M.toEmployee, 'employees', { signal }),
      async create(input) {
        return M.toEmployee(M.parse(S.EmployeeDto, await http.post('/employees', { body: M.fromEmployee(input) }), 'employee'))
      },
      async update(id, input) {
        return M.toEmployee(M.parse(S.EmployeeDto, await http.put(path('/employees/{id}', id), { body: M.fromEmployee(input) }), 'employee'))
      },
      async createAccount(id) {
        return M.toAccountIssued(M.parse(S.AccountIssuedDto, await http.post(path('/employees/{id}/account', id), { body: {} }), 'account'))
      },
      async setAccountActive(id, active) {
        return M.toEmployee(M.parse(S.EmployeeDto, await http.put(path('/employees/{id}/account', id), { body: { active } }), 'employee'))
      },
      async resetPassword(id) {
        return M.toAccountIssued(M.parse(S.AccountIssuedDto, await http.post(path('/employees/{id}/account/password', id), { body: {} }), 'account'))
      },
      listRoles: signal => list('/roles', S.RoleDto, M.toRole, 'roles', { signal }),
      async saveRole(role) {
        const { id, ...body } = role
        const response = id ? await http.put(path('/roles/{id}', id), { body }) : await http.post('/roles', { body })
        return M.toRole(M.parse(S.RoleDto, response, 'role'))
      }
    },

    activity: {
      list: (limit, signal, area) => list('/activity', S.ActivityDto, M.toActivity, 'activity', { signal, query: area ? { limit, area } : { limit } })
    },

    stats: {
      async get(query, signal) {
        const params = query.complexId ? { from: query.from, to: query.to, complexId: query.complexId } : { from: query.from, to: query.to }
        return M.toStats(M.parse(S.StatsDto, await http.get('/stats', { signal, query: params }), 'stats'))
      },
      async club(query, signal) {
        return M.toClubStats(M.parse(S.ClubStatsDto, await http.get('/club/stats', { signal, query: { from: query.from, to: query.to } }), 'club-stats'))
      }
    }
  }
}
