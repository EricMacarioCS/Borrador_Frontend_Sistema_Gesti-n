/**
 * Reglas del servidor, probadas a través de los adaptadores HTTP reales sobre el simulador.
 * Son la especificación ejecutable para el backend: el API de .NET debe pasar por los mismos casos
 * (sesión, permisos, CSRF, versiones, idempotencia, planeación sin traslapes, cancelación en cascada).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultRules } from '@/domain/promotionRules'
import { createMockBackend } from '@/mocks'
import { resetForTests } from '@/mocks/store'
import { createHttpAdapters } from '@/adapters/http/adapters'
import { ApiError } from '@/shared/lib/errors'
import { addDays, dateInZone, zonedInstant } from '@/shared/lib/datetime'
import type { ScheduleRequest } from '@/domain/models'

const SESSION_KEY = 'cp-admin-mock-session'
const ADMIN = { email: 'admin@cinepolis.test', password: 'Demo-2026' }
const MANAGER = { email: 'gerente.xalapa@cinepolis.test', password: 'Demo-2026' }

/** Un cliente con su propia "cookie" de sesión. */
function client(sid: string) {
  const backend = createMockBackend({ baseUrl: '/api/admin/v1', latencyMs: [0, 0], failureRate: 0 })
  const fetchImpl: typeof fetch = (input, init) => {
    sessionStorage.setItem(SESSION_KEY, sid)
    return backend.fetchImpl(input, init)
  }
  return { ...createHttpAdapters({ baseUrl: '/api/admin/v1', fetchImpl }), fetchImpl }
}

async function signedIn(sid: string, user = ADMIN) {
  const ports = client(sid)
  await ports.auth.getSession()
  await ports.auth.signIn(user.email, user.password)
  return ports
}

async function rejection(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof ApiError) return error
    throw error
  }
  throw new Error('Se esperaba un error')
}

const today = () => dateInZone(new Date())

beforeEach(() => {
  resetForTests()
  vi.useFakeTimers({ toFake: ['Date'] })
  // Siempre a mediodía de la Ciudad de México: las pruebas no dependen de la hora en que corren.
  vi.setSystemTime(zonedInstant(dateInZone(new Date()), '12:00'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('sesión y seguridad', () => {
  it('sin sesión no se puede leer nada del sistema', async () => {
    const error = await rejection(client('anonimo').movies.list())
    expect(error.status).toBe(401)
    expect(error.code).toBe('SESSION_REQUIRED')
  })

  it('credenciales incorrectas dan el mismo error, y tras 5 intentos la cuenta se bloquea', async () => {
    const ports = client('intruso')
    const unknown = await rejection(ports.auth.signIn('nadie@cinepolis.test', 'x'))
    expect(unknown.code).toBe('INVALID_CREDENTIALS')
    for (let i = 0; i < 5; i++) await rejection(ports.auth.signIn(ADMIN.email, 'incorrecta'))
    const locked = await rejection(ports.auth.signIn(ADMIN.email, ADMIN.password))
    expect(locked.code).toBe('ACCOUNT_LOCKED')
    vi.setSystemTime(new Date(Date.now() + 16 * 60_000))
    const session = await ports.auth.signIn(ADMIN.email, ADMIN.password)
    expect(session.user?.email).toBe(ADMIN.email)
  })

  it('el servidor rechaza escrituras sin el token CSRF de la sesión', async () => {
    const ports = await signedIn('admin-a')
    const response = await ports.fetchImpl('/api/admin/v1/product-categories', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Snacks' })
    })
    expect(response.status).toBe(403)
    expect(((await response.json()) as { code: string }).code).toBe('CSRF_INVALID')
  })

  it('cerrar sesión invalida el acceso', async () => {
    const ports = await signedIn('admin-b')
    await ports.auth.signOut()
    expect((await rejection(ports.movies.list())).code).toBe('SESSION_REQUIRED')
  })
})

describe('cuentas de acceso (usuario_admin)', () => {
  it('se entra con el correo o con el nombre de usuario', async () => {
    const byUsername = await client('por-usuario').auth.signIn('gerente.xalapa', MANAGER.password)
    expect(byUsername.user).toMatchObject({ username: 'gerente.xalapa', email: MANAGER.email, roleName: 'Gerente' })
    expect(byUsername.complexId).toBe('xal-centro')
    const byEmail = await client('por-correo').auth.signIn('ADMIN@cinepolis.test', ADMIN.password)
    expect(byEmail.user?.username).toBe('admin')
  })

  it('una cuenta desactivada no entra y responde igual que una contraseña incorrecta', async () => {
    const error = await rejection(client('inactiva').auth.signIn('supervisor.boulevard', 'Demo-2026'))
    expect(error.code).toBe('INVALID_CREDENTIALS')
  })

  it('el administrador no tiene complejo asignado y tiene todos los permisos', async () => {
    const session = await client('admin-sesion').auth.signIn(ADMIN.email, ADMIN.password)
    expect(session.complexId).toBeNull()
    expect(session.permissions).toEqual(expect.arrayContaining(['movies.manage', 'content.manage', 'promotions.manage', 'employees.manage']))
  })
})

describe('cambiar la contraseña propia', () => {
  it('pide la actual, aplica las reglas y cierra las demás sesiones', async () => {
    const laptop = await signedIn('clave-laptop', MANAGER)
    const phone = await signedIn('clave-telefono', MANAGER)
    expect((await rejection(laptop.auth.changePassword('no-es', 'faro-luna-verde-27'))).code).toBe('VALIDATION_FAILED')
    expect((await rejection(laptop.auth.changePassword(MANAGER.password, 'corta'))).detail).toMatch(/12 caracteres/)
    expect((await laptop.auth.getSession()).user).not.toBeNull()

    await laptop.auth.changePassword(MANAGER.password, 'faro-luna-verde-27')
    expect((await laptop.auth.getSession()).user).not.toBeNull()
    expect((await phone.auth.getSession()).user).toBeNull()
    expect((await rejection(client('clave-vieja').auth.signIn(MANAGER.email, MANAGER.password))).code).toBe('INVALID_CREDENTIALS')
    expect((await client('clave-nueva').auth.signIn(MANAGER.email, 'faro-luna-verde-27')).user).not.toBeNull()
  })
})

describe('bitácora', () => {
  it('el gerente solo ve lo que hizo el personal de su complejo y se filtra por área', async () => {
    const admin = await signedIn('admin-bitacora')
    const category = await admin.products.createCategory('Solo cadena')
    const manager = await signedIn('gerente-bitacora', MANAGER)
    const seen = await manager.activity.list(100)
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.some(a => a.summary.includes(category.name))).toBe(false)
    const filtered = await admin.activity.list(100, undefined, 'Dulcería')
    expect(filtered.every(a => a.area === 'Dulcería')).toBe(true)
  })
})

describe('alcance por complejo', () => {
  it('el administrador modifica cualquier complejo', async () => {
    const ports = await signedIn('admin-alcance')
    const entry = (await ports.products.catalog('ver-boulevard'))[0]!
    expect((await ports.products.setAvailability('ver-boulevard', entry.product.id, entry.version, !entry.available)).available).toBe(!entry.available)
  })

  it('una cuenta de complejo no toca lo que es de toda la cadena', async () => {
    const manager = await signedIn('gerente-a', MANAGER)
    expect((await rejection(manager.products.createCategory('Snacks'))).code).toBe('FORBIDDEN')
    const type = (await manager.prices.listTicketTypes())[0]!
    expect((await rejection(manager.prices.saveTicketType({ ...type, name: 'Otro' }))).code).toBe('FORBIDDEN')
    const role = (await manager.employees.listRoles())[0]!
    expect((await rejection(manager.employees.saveRole({ ...role, name: 'Otro' }))).code).toBe('FORBIDDEN')
    const movie = (await manager.movies.list())[0]!
    expect((await rejection(manager.movies.remove(movie.id, movie.version))).code).toBe('FORBIDDEN')
  })

  it('una cuenta de complejo solo ve y modifica su complejo', async () => {
    const manager = await signedIn('gerente-b', MANAGER)
    const screenings = await manager.screenings.list({ from: today(), to: addDays(today(), 2) })
    expect(screenings.length).toBeGreaterThan(0)
    expect(new Set(screenings.map(s => s.complexId))).toEqual(new Set(['xal-centro']))
    // Ni siquiera el VIP de la misma plaza: en la BD es otro complejo.
    expect((await rejection(manager.products.catalog('xal-centro-vip'))).code).toBe('FORBIDDEN')
    expect((await rejection(manager.complexes.listRooms('ver-boulevard'))).code).toBe('FORBIDDEN')
    expect((await rejection(manager.prices.getSheet('ver-boulevard'))).code).toBe('FORBIDDEN')
    const sheet = await manager.prices.getSheet('xal-centro')
    expect((await manager.prices.saveSheet('xal-centro', sheet.version, sheet.prices, sheet.glassesFeeCents)).version).toBe(sheet.version + 1)
    expect((await rejection(manager.prices.saveSheet('ver-boulevard', 1, sheet.prices, 0))).code).toBe('FORBIDDEN')
  })

  it('el cargo por lentes 3D se guarda con la tarifa, con tope y en el historial', async () => {
    const manager = await signedIn('gerente-b', MANAGER)
    const sheet = await manager.prices.getSheet('xal-centro')
    expect((await rejection(manager.prices.saveSheet('xal-centro', sheet.version, sheet.prices, 50_000))).code).toBe('VALIDATION_FAILED')
    const saved = await manager.prices.saveSheet('xal-centro', sheet.version, sheet.prices, 2000)
    expect(saved.glassesFeeCents).toBe(2000)
    expect((await manager.prices.getSheet('xal-centro')).glassesFeeCents).toBe(2000)
    const history = await manager.prices.history('xal-centro')
    expect(history[0]!.changes).toContainEqual(expect.objectContaining({ ticketType: 'Lentes 3D', afterCents: 2000 }))
  })

  it('aplicar los lentes 3D a todos solo toca los complejos de la cuenta y queda en cada historial', async () => {
    const manager = await signedIn('gerente-lentes', MANAGER)
    expect((await rejection(manager.prices.applyGlassesFeeToAll(50_000))).code).toBe('VALIDATION_FAILED')
    const mine = await manager.prices.applyGlassesFeeToAll(400)
    expect(mine).toMatchObject({ glassesFeeCents: 400, updated: 1 })
    expect((await manager.prices.getSheet('xal-centro')).glassesFeeCents).toBe(400)

    const admin = await signedIn('admin-lentes', ADMIN)
    expect((await admin.prices.getSheet('ver-boulevard')).glassesFeeCents).toBe(0)
    const all = await admin.prices.applyGlassesFeeToAll(400)
    expect(all.updated).toBeGreaterThan(1)
    // Otra vez el mismo monto: nada cambia ni se registra de nuevo.
    expect(await admin.prices.applyGlassesFeeToAll(400)).toMatchObject({ updated: 0, unchanged: all.updated + all.unchanged })
    expect((await admin.prices.getSheet('ver-boulevard')).glassesFeeCents).toBe(400)
    expect((await admin.prices.history('ver-boulevard'))[0]!.changes).toContainEqual(expect.objectContaining({ ticketType: 'Lentes 3D', afterCents: 400 }))
  })

  it('una cuenta de complejo solo administra al personal de su complejo', async () => {
    const manager = await signedIn('gerente-d', MANAGER)
    const staff = await manager.employees.list()
    expect(staff.length).toBeGreaterThan(0)
    expect(staff.every(e => e.complexId === 'xal-centro')).toBe(true)
    const { id: _id, version, ...input } = staff.find(e => e.id !== 'emp-1')!
    expect((await rejection(manager.employees.update(_id, { ...input, version, complexId: 'ver-boulevard' }))).code).toBe('FORBIDDEN')
    expect((await rejection(manager.employees.create({ ...input, email: null, complexId: 'ver-boulevard' }))).code).toBe('FORBIDDEN')
  })
})

describe('cuentas del personal', () => {
  it('solo los puestos de mando reciben cuenta, con una contraseña temporal que sirve para entrar', async () => {
    const manager = await signedIn('gerente-cuentas', MANAGER)
    const staff = await manager.employees.list()
    const cashier = staff.find(e => e.roleId === 'rol-taquilla' && e.status === 'active')!
    expect((await rejection(manager.employees.createAccount(cashier.id))).code).toBe('VALIDATION_FAILED')

    const supervisor = staff.find(e => e.roleId === 'rol-supervisor' && e.status === 'active' && !e.account)!
    const issued = await manager.employees.createAccount(supervisor.id)
    expect(issued.temporaryPassword).toMatch(/^[\w]{5}-[\w]{5}-[\w]{5}$/)
    expect(issued.employee.account).toMatchObject({ active: true, chainWide: false })
    const session = await client('supervisor-nuevo').auth.signIn(supervisor.email!, issued.temporaryPassword)
    expect(session.permissions).toEqual(['dashboard.view', 'screenings.manage'])
  })

  it('dar de baja a un mando le quita el acceso y cierra su sesión', async () => {
    const admin = await signedIn('admin-baja')
    const supervisor = (await admin.employees.list()).find(e => e.roleId === 'rol-supervisor' && e.status === 'active' && !e.account)!
    const { temporaryPassword, employee } = await admin.employees.createAccount(supervisor.id)
    const person = client('supervisor-baja')
    await person.auth.signIn(employee.email!, temporaryPassword)

    const { id, version, account: _account, ...input } = employee
    const saved = await admin.employees.update(id, { ...input, status: 'inactive', version })
    expect(saved.account?.active).toBe(false)
    expect((await person.auth.getSession()).user).toBeNull()
  })

  it('un gerente no da cuentas con más permisos que los suyos ni toca la cuenta del administrador', async () => {
    const manager = await signedIn('gerente-escala', MANAGER)
    const staff = await manager.employees.list()
    const admin = staff.find(e => e.account?.chainWide)!
    expect((await rejection(manager.employees.resetPassword(admin.id))).code).toBe('FORBIDDEN')
    const { id, version, account: _account, ...input } = staff.find(e => e.roleId === 'rol-taquilla' && e.status === 'active')!
    const promoted = await manager.employees.update(id, { ...input, roleId: 'rol-admin', version })
    expect((await rejection(manager.employees.createAccount(promoted.id))).code).toBe('FORBIDDEN')
  })

  it('nadie cambia los permisos de su propio puesto', async () => {
    const admin = await signedIn('admin-permisos')
    const role = (await admin.employees.listRoles()).find(r => r.id === 'rol-admin')!
    expect((await rejection(admin.employees.saveRole({ ...role, permissions: ['dashboard.view'] }))).code).toBe('FORBIDDEN')
    const supervisor = (await admin.employees.listRoles()).find(r => r.id === 'rol-supervisor')!
    expect((await admin.employees.saveRole({ ...supervisor, permissions: ['dashboard.view'] })).permissions).toEqual(['dashboard.view'])
  })
})

describe('películas', () => {
  it('concurrencia optimista: guardar sobre una versión vieja da VERSION_CONFLICT', async () => {
    const a = await signedIn('admin-c')
    const b = await signedIn('admin-d')
    const movie = (await a.movies.list()).find(m => m.id === 'm-105')!
    const { id: _id, version, upcomingScreenings: _u, inShowing: _s, lastScreeningDate: _l, ...input } = movie
    await a.movies.update(movie.id, { ...input, synopsis: 'Primera edición.', version })
    const error = await rejection(b.movies.update(movie.id, { ...input, synopsis: 'Edición sobre la versión vieja.', version }))
    expect(error.status).toBe(409)
    expect(error.code).toBe('VERSION_CONFLICT')
  })

  it('no se retira una película con funciones ni se repite una URL amigable', async () => {
    const ports = await signedIn('admin-e')
    const movie = (await ports.movies.list()).find(m => m.id === 'm-101')!
    expect((await rejection(ports.movies.remove(movie.id, movie.version))).code).toBe('RESOURCE_IN_USE')
    const { id: _id, version: _v, upcomingScreenings: _u, inShowing: _s, lastScreeningDate: _l, ...input } = movie
    expect((await rejection(ports.movies.create({ ...input, title: 'Otra' }))).code).toBe('DUPLICATE')
  })
})

describe('programación por lote', () => {
  const request = (date: string, times: string[]): ScheduleRequest => ({
    movieIds: ['m-101'], languages: ['es'], complexIds: ['xal-centro'], roomTypes: ['traditional'], projections: ['2d'],
    roomIds: [], dates: [date], times
  })

  it('asigna salas libres, respeta la limpieza y la creación es idempotente', async () => {
    const ports = await signedIn('admin-f')
    const date = addDays(today(), 9)
    const plan = await ports.screenings.preview(request(date, ['11:00', '13:00']))
    expect(plan.rows.every(row => row.problem === null)).toBe(true)
    // 138 min + 20 de limpieza: la de 13:00 no cabe en la misma sala que la de 11:00.
    expect(plan.rows[0]!.roomId).not.toBe(plan.rows[1]!.roomId)

    const key = crypto.randomUUID()
    const created = await ports.screenings.createBatch(request(date, ['11:00', '13:00']), [], key)
    const again = await ports.screenings.createBatch(request(date, ['11:00', '13:00']), [], key)
    expect(again.map(s => s.id)).toEqual(created.map(s => s.id))

    const repeated = await ports.screenings.preview(request(date, ['11:00']))
    expect(repeated.rows[0]!.problem).toBe('Esta función ya está programada')
  })

  it('el servidor vuelve a validar al crear: un horario pasado no se crea', async () => {
    const ports = await signedIn('admin-g')
    const error = await rejection(ports.screenings.createBatch(request(today(), ['09:00']), [], crypto.randomUUID()))
    expect(error.code).toBe('VALIDATION_FAILED')
  })

  it('copiar una lista exacta revisa en orden: la que choca con la anterior no se crea', async () => {
    const ports = await signedIn('admin-l')
    const date = addDays(today(), 10)
    const room = (await ports.complexes.listRooms('xal-centro')).find(r => r.projections.some(p => p.code === '2d'))!
    const item = (startTime: string) => ({ movieId: 'm-101', complexId: 'xal-centro', roomId: room.id, date, startTime, projection: '2d', language: 'sub' })
    const items = [item('11:00'), item('12:00'), item('14:00')]

    const plan = await ports.screenings.previewList(items)
    expect(plan.rows.map(row => row.problem === null)).toEqual([true, false, true])

    const created = await ports.screenings.createList(items, crypto.randomUUID())
    expect(created.map(s => s.startTime)).toEqual(['11:00', '14:00'])
    expect(created.every(s => s.roomId === room.id && s.language.code === 'sub')).toBe(true)
  })

  it('mover una función a una sala ocupada da SCHEDULE_CONFLICT', async () => {
    const ports = await signedIn('admin-h')
    const tomorrow = addDays(today(), 1)
    const list = (await ports.screenings.list({ from: tomorrow, to: tomorrow, complexId: 'xal-centro' })).filter(s => !s.hasTicketsSold)
    const [first, second] = [list.find(s => s.roomNumber === 4)!, list.find(s => s.roomNumber === 5)!]
    const error = await rejection(ports.screenings.update(first.id, {
      version: first.version, roomId: second.roomId, date: second.date, startTime: second.startTime,
      projection: '2d', language: first.language.code, active: true
    }))
    expect(error.code).toBe('SCHEDULE_CONFLICT')
  })

  it('desactivar el día no borra; la vista previa no cambia nada y las de boletos vendidos se quedan', async () => {
    const ports = await signedIn('admin-q')
    const day = addDays(today(), 2)
    const input = { complexId: 'xal-centro', from: day, to: day }
    const activeOf = async () => (await ports.screenings.list({ from: day, to: day, complexId: 'xal-centro' })).filter(s => s.active)
    const before = await activeOf()
    const sold = before.filter(s => s.hasTicketsSold).length

    const preview = await ports.screenings.setStatus({ ...input, active: false, apply: false })
    expect(preview).toMatchObject({ applied: false, changed: before.length - sold })
    expect(await activeOf()).toHaveLength(before.length)

    await ports.screenings.setStatus({ ...input, active: false, apply: true })
    expect(await activeOf()).toHaveLength(sold)
    const back = await ports.screenings.setStatus({ ...input, active: true, apply: true })
    expect(back.changed).toBe(before.length - sold)
    expect(await activeOf()).toHaveLength(before.length)
  })
})

describe('promociones con reglas', () => {
  it('guarda las reglas, rechaza un horario que cruza la medianoche y pausa sin tocar la vigencia', async () => {
    const ports = await signedIn('admin-r')
    const kinds = await ports.promotions.listKinds()
    expect(kinds.map(k => k.code)).toContain('beneficio_nivel')

    const rules = { ...defaultRules(), benefit: '2x1' as const, weekdays: [2], roomTypes: ['traditional'], projections: ['2d'], minTickets: 2 }
    const input = {
      name: 'Martes de prueba', kind: '2x1', description: 'Dos por uno.', restrictions: 'No es acumulable.', validFrom: today(), validTo: addDays(today(), 30),
      appliesToAll: true, complexIds: [], clubLevelId: null, rules
    }
    const created = await ports.promotions.create(input)
    expect(created).toMatchObject({ active: true, rules: { benefit: '2x1', weekdays: [2], roomTypes: ['traditional'], projections: ['2d'], minTickets: 2 } })

    const night = { ...rules, benefit: 'percent' as const, percent: 20, startsFrom: '22:00', startsUntil: '01:00' }
    expect((await rejection(ports.promotions.create({ ...input, rules: night }))).code).toBe('VALIDATION_FAILED')

    const paused = await ports.promotions.setActive(created.id, false, created.version)
    expect(paused).toMatchObject({ active: false, validTo: created.validTo })
    expect((await rejection(ports.promotions.setActive(created.id, true, created.version))).code).toBe('VERSION_CONFLICT')
  })
})

describe('folios y banners ligados', () => {
  it('un lote de folios da códigos únicos con prefijo; cancelar deja el folio vencido', async () => {
    const ports = await signedIn('admin-s')
    const before = await ports.promotions.listFolios({ promotionId: 'promo-imax' })
    const codes = await ports.promotions.createFolios({ count: 20, prefix: 'navi', kind: 'promotional', use: 'tickets', promotionId: 'promo-imax', expiresOn: null, maxUses: 1 })
    expect(new Set(codes).size).toBe(20)
    expect(codes.every(c => /^NAVI-[2-9A-HJKMNP-Z]{8}$/.test(c))).toBe(true)
    expect((await ports.promotions.listFolios({ promotionId: 'promo-imax' })).total).toBe(before.total + 20)
    expect((await rejection(ports.promotions.createFolio({ code: 'WEB-1234', kind: 'promotional', use: 'tickets', promotionId: 'promo-imax', expiresOn: null, maxUses: 1 }))).code)
      .toBe('VALIDATION_FAILED')

    const folio = await ports.promotions.createFolio({ code: null, kind: 'corporate', use: 'both', promotionId: 'promo-imax', expiresOn: null, maxUses: null })
    const cancelled = await ports.promotions.cancelFolio(folio.id, folio.version)
    expect(cancelled.status).toBe('expired')
    expect((await rejection(ports.promotions.cancelFolio(folio.id, cancelled.version))).code).toBe('RESOURCE_IN_USE')
    // Cancelado ya no se cambia.
    expect((await rejection(ports.promotions.updateFolio(folio.id, { version: cancelled.version, expiresOn: null, maxUses: 5 }))).code).toBe('RESOURCE_IN_USE')
  })

  it('un folio usado vuelve a activo al darle más usos; el vencimiento no puede ser pasado', async () => {
    const ports = await signedIn('admin-fu')
    const used = (await ports.promotions.listFolios({ promotionId: 'promo-imax', status: 'used' })).items[0]!
    const reopened = await ports.promotions.updateFolio(used.id, { version: used.version, expiresOn: null, maxUses: used.uses + 1 })
    expect(reopened.status).toBe('active')
    expect((await rejection(ports.promotions.updateFolio(used.id, { version: reopened.version, expiresOn: addDays(today(), -1), maxUses: 9 }))).code)
      .toBe('VALIDATION_FAILED')
  })

  it('un banner ligado lleva a la tarjeta de su promoción y pasa a la copia', async () => {
    const ports = await signedIn('admin-t')
    const banner = await ports.content.createBanner({
      title: 'Jueves IMAX', imageUrl: '/banners/imax.jpg', targetUrl: '/lo-que-sea', startsOn: today(), endsOn: null, active: true, appliesToAll: true,
      complexIds: [], promotionId: 'promo-imax'
    })
    expect(banner.targetUrl).toBe('/promociones#promo-promo-imax')
    expect(await ports.content.relinkBanners('promo-imax', 'promo-martes')).toBe(1)
    const moved = (await ports.content.listBanners()).find(b => b.id === banner.id)!
    expect(moved).toMatchObject({ promotionId: 'promo-martes', targetUrl: '/promociones#promo-promo-martes' })
  })

  it('las estadísticas reparten el descuento entre las promociones aplicadas', async () => {
    const admin = await signedIn('admin')
    const stats = await admin.stats.get({ from: addDays(today(), -6), to: today() })
    const d = stats.discounts
    expect(d.promotions.reduce((sum, p) => sum + p.discountCents, 0)).toBe(d.totalCents)
    expect(d.salesWithDiscount).toBeLessThanOrEqual(stats.sales.sales)
    expect(d.foliosUsed).toBeLessThanOrEqual(d.foliosIssued)
  })
})

describe('dulcería', () => {
  it('marcar un producto como no disponible solo cambia ese complejo y queda en la bitácora', async () => {
    const ports = await signedIn('admin-o')
    const entry = (await ports.products.catalog('xal-centro')).find(e => e.product.id === 'p-3')!
    expect(entry.available).toBe(true)
    const updated = await ports.products.setAvailability('xal-centro', 'p-3', entry.version, false)
    expect(updated).toMatchObject({ available: false, version: entry.version + 1, priceCents: entry.priceCents })
    expect((await ports.products.catalog('ver-boulevard')).find(e => e.product.id === 'p-3')!.available).toBe(true)
    expect((await ports.activity.list(1))[0]!.summary).toContain('no disponible')
    // Con la versión vieja se rechaza: alguien más ya lo cambió.
    expect((await rejection(ports.products.setAvailability('xal-centro', 'p-3', entry.version, true))).code).toBe('VERSION_CONFLICT')
  })

  it('un gerente no cambia la disponibilidad en un complejo ajeno', async () => {
    const manager = await signedIn('gerente-c', MANAGER)
    const own = (await manager.products.catalog('xal-centro'))[0]!
    expect((await manager.products.setAvailability('xal-centro', own.product.id, own.version, !own.available)).available).toBe(!own.available)
    const admin = await signedIn('admin-c')
    const other = (await admin.products.catalog('ver-boulevard'))[0]!
    expect((await rejection(manager.products.setAvailability('ver-boulevard', other.product.id, other.version, false))).code).toBe('FORBIDDEN')
  })

  it('cambiar el precio en un complejo queda en el historial y no afecta a otro', async () => {
    const ports = await signedIn('admin-i')
    const entry = (await ports.products.catalog('xal-centro')).find(e => e.product.id === 'p-3')!
    const other = (await ports.products.catalog('ver-boulevard')).find(e => e.product.id === 'p-3')!
    await ports.products.saveCatalogEntry('xal-centro', 'p-3', {
      version: entry.version, priceCents: entry.priceCents + 500, available: true, optionSettings: entry.optionSettings
    })
    const history = await ports.products.priceHistory('xal-centro')
    expect(history[0]).toMatchObject({ productName: 'Palomitas', previousCents: entry.priceCents, newCents: entry.priceCents + 500 })
    expect((await ports.products.catalog('ver-boulevard')).find(e => e.product.id === 'p-3')!.priceCents).toBe(other.priceCents)
  })

  it('el personal decide qué opciones se venden y la disponibilidad la marca a mano', async () => {
    const ports = await signedIn('admin-j')
    const entry = (await ports.products.catalog('xal-centro')).find(e => e.product.id === 'p-4')!
    const sizes = entry.product.rules.find(rule => rule.kind === 'size')!.options.map(o => o.id)
    const saved = await ports.products.saveCatalogEntry('xal-centro', 'p-4', {
      version: entry.version, priceCents: entry.priceCents, available: true,
      optionSettings: entry.optionSettings.map(s => sizes.includes(s.optionId) ? { ...s, active: false } : s)
    })
    expect(saved.available).toBe(true)
    expect(saved.optionSettings.filter(s => sizes.includes(s.optionId)).every(s => !s.active)).toBe(true)
    expect((await ports.products.setAvailability('xal-centro', 'p-4', saved.version, false)).available).toBe(false)
  })
})

describe('funciones con boletos vendidos', () => {
  async function soldScreening(ports: Awaited<ReturnType<typeof signedIn>>) {
    const list = await ports.screenings.list({ from: addDays(today(), 1), to: addDays(today(), 2) })
    return list.find(s => s.hasTicketsSold) ?? (() => { throw new Error('No hay funciones con boletos vendidos') })()
  }

  it('no se mueven, no se desactivan, no cambian de proyección ni de idioma y no se retiran', async () => {
    const ports = await signedIn('admin-k')
    const sold = await soldScreening(ports)
    const base = { version: sold.version, roomId: sold.roomId, date: sold.date, startTime: sold.startTime, projection: sold.projection.code, language: sold.language.code, active: true }
    expect((await rejection(ports.screenings.update(sold.id, { ...base, date: addDays(sold.date, 1) }))).code).toBe('RESOURCE_IN_USE')
    expect((await rejection(ports.screenings.update(sold.id, { ...base, active: false }))).code).toBe('RESOURCE_IN_USE')
    // Lo que pagó el comprador tampoco cambia: ni la proyección ni el idioma.
    expect((await rejection(ports.screenings.update(sold.id, { ...base, language: sold.language.code === 'es' ? 'sub' : 'es' }))).code).toBe('RESOURCE_IN_USE')
    expect((await rejection(ports.screenings.update(sold.id, { ...base, projection: sold.projection.code === '2d' ? '3d' : '2d' }))).code).toBe('RESOURCE_IN_USE')
    expect((await rejection(ports.screenings.remove([sold.id]))).code).toBe('RESOURCE_IN_USE')
  })

  it('se pueden cancelar: quedan inactivas, marcadas como canceladas y con el reembolso registrado', async () => {
    const ports = await signedIn('admin-m')
    const sold = await soldScreening(ports)
    const preview = await ports.screenings.previewCancellation([sold.id])
    expect(preview.tickets).toBeGreaterThan(0)
    expect(preview.refundCents).toBeGreaterThan(0)
    const done = await ports.screenings.cancel([sold.id], 'Corte de luz', crypto.randomUUID())
    expect(done.tickets).toBe(preview.tickets)
    const after = (await ports.screenings.list({ from: sold.date, to: sold.date })).find(s => s.id === sold.id)!
    expect(after.active).toBe(false)
    expect(after.isCancelled).toBe(true)
  })
})

describe('sesión vencida', () => {
  it('la sesión vence a las 12 horas aunque haya actividad', async () => {
    const ports = await signedIn('admin-n')
    vi.setSystemTime(new Date(Date.now() + 12 * 3600_000 + 60_000))
    expect((await rejection(ports.movies.list())).code).toBe('SESSION_EXPIRED')
  })
})

describe('salas', () => {
  it('el plano define la capacidad; las columnas repetidas se rechazan', async () => {
    const ports = await signedIn('admin-m')
    const template = await ports.complexes.getSeatTemplate('xal-centro-vip-r2')
    const rows = template.rows.map(row => ({ ...row, seats: row.seats.slice(0, 4) }))
    await ports.complexes.saveSeatTemplate({ ...template, rows })
    const rooms = await ports.complexes.listRooms('xal-centro-vip')
    expect(rooms.find(r => r.id === 'xal-centro-vip-r2')!.capacity).toBe(rows.length * 4)

    const current = await ports.complexes.getSeatTemplate('xal-centro-vip-r2')
    const duplicated = current.rows.map((row, i) => i === 0 ? { ...row, seats: [...row.seats, row.seats[0]!] } : row)
    expect((await rejection(ports.complexes.saveSeatTemplate({ ...current, rows: duplicated }))).code).toBe('VALIDATION_FAILED')
  })
  it('una sala nueva nace con su plano y no repite número', async () => {
    const ports = await signedIn('admin-m')
    const rows = [{ label: 'A', seats: [{ column: 1, kind: 'standard' as const }, { column: 3, kind: 'accessible' as const }] }]
    const room = await ports.complexes.createRoom({ complexId: 'xal-centro-vip', number: 40, name: '', type: 'vip', projections: ['2d'], rows })
    expect(room).toMatchObject({ number: 40, name: 'Sala 40', capacity: 2, hasSeatTemplate: true })
    expect((await ports.complexes.getSeatTemplate(room.id)).rows).toEqual(rows)
    expect((await ports.complexes.listRooms('xal-centro-vip')).some(r => r.id === room.id)).toBe(true)

    expect((await rejection(ports.complexes.createRoom({ complexId: 'xal-centro-vip', number: 40, name: '', type: 'vip', projections: ['2d'], rows }))).code).toBe('DUPLICATE')
    expect((await rejection(ports.complexes.createRoom({ complexId: 'xal-centro-vip', number: 41, name: '', type: 'vip', projections: [], rows }))).code).toBe('VALIDATION_FAILED')
  })
})

describe('estadísticas', () => {
  it('las partes del ingreso suman el total y el periodo anterior tiene el mismo largo', async () => {
    const admin = await signedIn('admin')
    const to = today()
    const stats = await admin.stats.get({ from: addDays(to, -6), to })
    expect(stats.daily).toHaveLength(7)
    expect(stats.period).toMatchObject({ previousFrom: addDays(to, -13), previousTo: addDays(to, -7), screeningsThrough: to })
    const s = stats.sales
    // A precio de lista, las partes menos descuentos y reembolsos dan el ingreso; «otros» no sale negativo.
    expect(s.ticketRevenueCents + s.extraChargesCents + s.concessionsCents + s.serviceFeesCents + s.otherCents - s.discountCents - s.refundsCents)
      .toBe(s.revenueCents)
    expect(s.otherCents).toBe(0)
    expect(stats.discounts.totalCents).toBe(s.discountCents)
    expect(stats.daily.reduce((sum, d) => sum + d.figures.revenueCents, 0)).toBe(s.revenueCents)
    expect(stats.screenings.sold).toBeLessThanOrEqual(stats.screenings.seats)
    // Mismo resultado en cada consulta.
    expect((await admin.stats.get({ from: addDays(to, -6), to })).sales).toEqual(s)
  })

  it('canales y formas de pago reparten las mismas ventas; el ranking de complejos suma el total', async () => {
    const admin = await signedIn('admin')
    const to = today()
    const stats = await admin.stats.get({ from: addDays(to, -6), to })
    expect(stats.channels.reduce((sum, c) => sum + c.sales, 0)).toBe(stats.sales.sales)
    expect(stats.payments.reduce((sum, c) => sum + c.sales, 0)).toBe(stats.sales.sales)
    const advance = stats.advance
    expect(advance.sameDay + advance.upToTwoDays + advance.upToSixDays + advance.weekOrMore).toBe(stats.sales.tickets)
    expect(stats.customers.buyers).toBeLessThanOrEqual(stats.sales.sales)
    expect(stats.complexes.length).toBeGreaterThan(1)
    expect(stats.complexes.reduce((sum, c) => sum + c.revenueCents, 0)).toBe(stats.sales.revenueCents)
    // Un solo complejo no tiene ranking.
    expect((await admin.stats.get({ from: addDays(to, -6), to, complexId: 'xal-centro' })).complexes).toEqual([])
  })

  it('cifras nuevas: tipos de sala e idiomas reparten las funciones; horas y días suman las ventas', async () => {
    const admin = await signedIn('admin')
    const to = today()
    const stats = await admin.stats.get({ from: addDays(to, -6), to })
    const screenings = (items: typeof stats.formats) => items.reduce((sum, f) => sum + f.figures.screenings, 0)
    expect(screenings(stats.roomTypes)).toBe(stats.screenings.screenings)
    expect(screenings(stats.languages)).toBe(stats.screenings.screenings)
    expect(stats.timing.hours).toHaveLength(24)
    expect(stats.timing.weekdays).toHaveLength(7)
    expect(stats.timing.hours.reduce((a, b) => a + b, 0)).toBe(stats.sales.sales)
    expect(stats.timing.weekdays.reduce((a, b) => a + b, 0)).toBe(stats.sales.sales)
    expect(stats.salesWithConcessions).toBeLessThanOrEqual(stats.sales.sales)
    const c = stats.carts
    expect(c.converted + c.abandoned + c.open).toBe(c.created)
  })

  it('estadísticas del Club: los niveles suman los socios y solo las ve el administrador de la cadena', async () => {
    const admin = await signedIn('admin')
    const to = today()
    const club = await admin.stats.club({ from: addDays(to, -29), to })
    expect(club.levels.reduce((sum, l) => sum + l.members, 0)).toBe(club.members)
    expect(club.activeMembers).toBeLessThanOrEqual(club.members)
    expect(club.points.redeemed).toBeLessThanOrEqual(club.points.earned)
    const manager = await signedIn('gerente-club', MANAGER)
    expect((await rejection(manager.stats.club({ from: addDays(to, -29), to }))).code).toBe('FORBIDDEN')
  })

  it('un periodo futuro no tiene ventas ni ocupación, y el rango tiene tope', async () => {
    const admin = await signedIn('admin')
    const future = await admin.stats.get({ from: addDays(today(), 3), to: addDays(today(), 5) })
    expect(future.sales.revenueCents).toBe(0)
    expect(future.period.screeningsThrough).toBeNull()
    const error = await rejection(admin.stats.get({ from: addDays(today(), -400), to: today() }))
    expect(error.code).toBe('VALIDATION_FAILED')
  })

  it('una cuenta de complejo solo ve su complejo', async () => {
    const manager = await signedIn('gerente', MANAGER)
    const own = await manager.stats.get({ from: today(), to: today() })
    const scoped = await manager.stats.get({ from: today(), to: today(), complexId: 'xal-centro' })
    expect(scoped.sales).toEqual(own.sales)
    expect((await rejection(manager.stats.get({ from: today(), to: today(), complexId: 'ver-boulevard' }))).status).toBe(403)
  })
})
