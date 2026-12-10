/** Sesión, datos de referencia, complejos, salas, películas y funciones. */
import type { ScheduleRequest } from '@/domain/models'
import { passwordProblem, slugify } from '@/domain/rules'
import { CITIES, CLEANING_MINUTES, GENRES, LANGUAGES, LOGIN_LOCK_ATTEMPTS, LOGIN_LOCK_MINUTES, MAX_BATCH, MOVIE_CATEGORIES, PROJECTIONS, RATINGS, ROOM_TYPES } from '../fixtures'
import { planScreenings, type PlanScreening } from '../planner'
import type { MovieRec, ScreeningRec } from '../store'
import {
  body, checkVersion, fail, idempotent, integer, invalid, isoDate, list, logActivity, nextId, noContent, nullableText, ok,
  inScope, randomToken, requireScope, route, sessionOf, strings, text, userById, type Context
} from './core'
import {
  capacityOf, complexJson, movieJson, nowLocal, projectionLabel, roomJson, roomTypeLabel, screeningJson, templateJson, templateOf,
  ticketsSold, upcoming
} from './views'

/* Sesión */

function sessionJson(ctx: Context) {
  const session = sessionOf(ctx.state, ctx.request.sid)
  const user = userById(ctx.state, session.userId)
  return {
    user: user ? { id: user.id, name: user.name, username: user.username, email: user.email, roleName: user.roleName } : null,
    permissions: user?.permissions ?? [],
    complexId: user?.complexId ?? null,
    csrfToken: session.csrf
  }
}

route('GET', '/session', null, ctx => ok(sessionJson(ctx)))

route('POST', '/session', null, ctx => {
  const input = body(ctx)
  // Se entra con el correo o con el nombre de usuario de `usuario_admin`.
  const login = typeof input.login === 'string' ? input.login.trim().toLowerCase() : ''
  const password = typeof input.password === 'string' ? input.password : ''
  const attempts = ctx.state.logins[login] ?? { failures: 0, lockedUntil: 0 }
  if (attempts.lockedUntil > ctx.now) fail(423, 'ACCOUNT_LOCKED', undefined, { retryAfter: Math.ceil((attempts.lockedUntil - ctx.now) / 1000) })
  const user = ctx.state.users.find(item => item.email === login || item.username === login)
  // Una cuenta desactivada responde igual que una contraseña incorrecta: no revela qué cuentas existen.
  if (!user || !user.active || user.password !== password) {
    attempts.failures++
    if (attempts.failures >= LOGIN_LOCK_ATTEMPTS) {
      attempts.failures = 0
      attempts.lockedUntil = ctx.now + LOGIN_LOCK_MINUTES * 60_000
    }
    ctx.state.logins[login] = attempts
    // El mismo mensaje para correo y contraseña: no revela qué cuentas existen.
    fail(401, 'INVALID_CREDENTIALS')
  }
  delete ctx.state.logins[login]
  user!.lastAccess = new Date(ctx.now).toISOString()
  // Sesión nueva al entrar: evita fijación de sesión.
  ctx.state.sessions[ctx.request.sid] = { csrf: randomToken(), userId: user!.id, startedAt: ctx.now }
  return ok(sessionJson(ctx))
})

route('PUT', '/session/password', 'any', ctx => {
  const input = body(ctx)
  const account = ctx.state.users.find(u => u.id === ctx.user.id) ?? fail(401, 'SESSION_REQUIRED')
  const key = `cambio:${account.id}`
  const attempts = ctx.state.logins[key] ?? { failures: 0, lockedUntil: 0 }
  if (attempts.lockedUntil > ctx.now) fail(423, 'ACCOUNT_LOCKED', undefined, { retryAfter: Math.ceil((attempts.lockedUntil - ctx.now) / 1000) })
  // Un error en la actual responde 422, no 401: no cierra la sesión del navegador.
  if (input.currentPassword !== account.password) {
    attempts.failures++
    if (attempts.failures >= LOGIN_LOCK_ATTEMPTS) Object.assign(attempts, { failures: 0, lockedUntil: ctx.now + LOGIN_LOCK_MINUTES * 60_000 })
    ctx.state.logins[key] = attempts
    invalid('La contraseña actual no es correcta.', 'currentPassword')
  }
  delete ctx.state.logins[key]
  const next = typeof input.newPassword === 'string' ? input.newPassword : ''
  const problem = passwordProblem(next, account.username, account.email)
  if (problem) invalid(problem, 'newPassword')
  if (next === account.password) invalid('La nueva contraseña debe ser distinta de la actual.', 'newPassword')
  account.password = next
  // Se cierran las demás sesiones de la cuenta; esta sigue abierta.
  for (const [sid, session] of Object.entries(ctx.state.sessions)) if (sid !== ctx.request.sid && session.userId === account.id) session.userId = null
  logActivity(ctx, 'Acceso', `${ctx.user.name} cambió su contraseña.`)
  return noContent()
})

route('DELETE', '/session', 'any', ctx => {
  ctx.state.sessions[ctx.request.sid] = { csrf: randomToken(), userId: null, startedAt: ctx.now }
  return ok(sessionJson(ctx))
})

/* Datos de referencia */

route('GET', '/reference-data', 'any', ctx => ok({
  serverNow: new Date(ctx.now).toISOString(),
  cities: CITIES,
  complexes: ctx.state.complexes.map(complex => complexJson(ctx.state, complex.id)),
  roomTypes: ROOM_TYPES.map(({ code, name }) => ({ code, name })),
  projections: PROJECTIONS.map(({ code, name }) => ({ code, name })),
  languages: LANGUAGES,
  ratings: RATINGS,
  movieCategories: MOVIE_CATEGORIES,
  genres: GENRES,
  limits: { maxScreeningsPerBatch: MAX_BATCH, cleaningMinutes: CLEANING_MINUTES }
}))

/* Complejos, salas y plano de asientos */

route('PUT', '/complexes/:id', 'complexes.manage', ctx => {
  const complex = ctx.state.complexes.find(c => c.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  requireScope(ctx, complex.id)
  const input = body(ctx)
  checkVersion(complex, input.version)
  const slug = slugify(text(input, 'slug', 'la URL amigable', { max: 80 }))
  if (ctx.state.complexes.some(c => c.id !== complex.id && c.slug === slug)) fail(409, 'DUPLICATE', 'Otro complejo ya usa esa URL amigable.')
  const cityId = text(input, 'cityId', 'la ciudad')
  if (!CITIES.some(city => city.id === cityId)) invalid('La ciudad no existe.', 'cityId')
  const postalCode = text(input, 'postalCode', 'el código postal', { max: 5 })
  if (!/^\d{5}$/.test(postalCode)) invalid('El código postal tiene 5 dígitos.', 'postalCode')
  Object.assign(complex, {
    name: text(input, 'name', 'el nombre comercial', { max: 120 }), slug, kind: input.kind === 'vip' ? 'vip' : 'traditional', cityId,
    address: text(input, 'address', 'la dirección', { max: 200 }), postalCode,
    openedOn: isoDate(input, 'openedOn', 'Fecha de apertura')!, imageUrl: nullableText(input, 'imageUrl', 'La imagen'),
    vistaId: nullableText(input, 'vistaId', 'El ID de Vista'), version: complex.version + 1
  })
  logActivity(ctx, 'Complejos', `Actualizó los datos de ${complex.name}.`)
  return ok(complexJson(ctx.state, complex.id))
})

route('GET', '/complexes/:id/rooms', 'any', ctx => {
  requireScope(ctx, ctx.params[0]!)
  const rooms = ctx.state.rooms.filter(room => room.complexId === ctx.params[0]).sort((a, b) => a.number - b.number)
  return ok({ items: rooms.map(room => roomJson(ctx.state, room)) })
})

route('POST', '/complexes/:id/rooms', 'complexes.manage', ctx => {
  const complex = ctx.state.complexes.find(c => c.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  requireScope(ctx, complex.id)
  const input = body(ctx)
  const number = integer(input, 'number', 'El número de sala', 1, 999)
  const type = text(input, 'type', 'el tipo de sala')
  if (!ROOM_TYPES.some(t => t.code === type)) invalid('Tipo de sala desconocido.', 'type')
  const projections = strings(input, 'projections')
  if (!projections.length) invalid('Una sala debe admitir al menos una proyección.', 'projections')
  if (projections.some(code => !PROJECTIONS.some(p => p.code === code))) invalid('Proyección desconocida.', 'projections')
  const rows = readRows(input)
  if (ctx.state.rooms.some(r => r.complexId === complex.id && r.number === number)) fail(409, 'DUPLICATE', `El complejo ya tiene una sala ${number}.`)
  const room = {
    id: nextId(ctx.state, `${complex.id}-r`), version: 1, complexId: complex.id, number,
    name: text(input, 'name', 'el nombre', { optional: true, max: 50 }) || `Sala ${number}`, type, projections: [...new Set(projections)]
  }
  ctx.state.rooms.push(room)
  ctx.state.templates[room.id] = { version: 1, rows }
  logActivity(ctx, 'Complejos', `Agregó la sala ${number} a ${complex.name} (${capacityOf(ctx.state.templates[room.id]!)} asientos).`)
  return ok(roomJson(ctx.state, room), 201)
})

route('PUT', '/rooms/:id', 'complexes.manage', ctx => {
  const room = ctx.state.rooms.find(r => r.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  requireScope(ctx, room.complexId)
  const input = body(ctx)
  checkVersion(room, input.version)
  const type = text(input, 'type', 'el tipo de sala')
  if (!ROOM_TYPES.some(t => t.code === type)) invalid('Tipo de sala desconocido.', 'type')
  const projections = strings(input, 'projections')
  if (!projections.length) invalid('Una sala debe admitir al menos una proyección.', 'projections')
  if (projections.some(code => !PROJECTIONS.some(p => p.code === code))) invalid('Proyección desconocida.', 'projections')
  const future = upcoming(ctx.state, ctx.now, s => s.roomId === room.id)
  if (type !== room.type && future.length) {
    fail(409, 'RESOURCE_IN_USE', `La sala tiene ${future.length} funciones programadas. Retíralas antes de cambiar su tipo.`)
  }
  const lost = future.find(s => !projections.includes(s.projection))
  if (lost) fail(409, 'RESOURCE_IN_USE', `Hay funciones en ${projectionLabel(lost.projection).name} programadas en esta sala, por ejemplo el ${lost.date} a las ${lost.startTime}.`)
  Object.assign(room, { name: text(input, 'name', 'el nombre', { max: 60 }), type, projections, version: room.version + 1 })
  logActivity(ctx, 'Complejos', `Actualizó la sala ${room.number} de ${ctx.state.complexes.find(c => c.id === room.complexId)?.name}.`)
  return ok(roomJson(ctx.state, room))
})

/** Valida el plano como el backend: filas A…AA sin repetir, columnas 1–40 sin repetir. */
function readRows(input: Record<string, unknown>) {
  const labels = new Set<string>()
  const rows = list(input, 'rows').map(raw => {
    const row = raw as { label?: unknown; seats?: unknown }
    const label = typeof row.label === 'string' ? row.label.trim().toUpperCase() : ''
    if (!/^[A-Z]{1,2}$/.test(label)) invalid('Cada fila necesita una letra (A, B… AA).', 'rows')
    if (labels.has(label)) invalid(`La fila ${label} está repetida.`, 'rows')
    labels.add(label)
    if (!Array.isArray(row.seats) || !row.seats.length) invalid(`La fila ${label} no tiene asientos.`, 'rows')
    const columns = new Set<number>()
    const seats = (row.seats as { column?: unknown; kind?: unknown }[]).map(seat => {
      if (typeof seat.column !== 'number' || !Number.isInteger(seat.column) || seat.column < 1 || seat.column > 40) invalid(`Fila ${label}: columna inválida.`, 'rows')
      if (columns.has(seat.column as number)) invalid(`Fila ${label}: la columna ${String(seat.column)} está repetida.`, 'rows')
      columns.add(seat.column as number)
      const kind = ['standard', 'accessible', 'companion', 'premium'].includes(String(seat.kind)) ? String(seat.kind) : 'standard'
      return { column: seat.column as number, kind }
    })
    return { label, seats: seats.sort((a, b) => a.column - b.column) }
  })
  if (!rows.length || rows.length > 30) invalid('La sala debe tener de 1 a 30 filas.', 'rows')
  return rows
}

route('GET', '/rooms/:id/seat-template', 'any', ctx => {
  const room = ctx.state.rooms.find(r => r.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  requireScope(ctx, room.complexId)
  return ok(templateJson(ctx.state, room))
})

route('PUT', '/rooms/:id/seat-template', 'complexes.manage', ctx => {
  const room = ctx.state.rooms.find(r => r.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  requireScope(ctx, room.complexId)
  const input = body(ctx)
  checkVersion(templateOf(ctx.state, room), input.version)
  const rows = readRows(input)
  // Igual que el disparador trg_generar_asientos: el plano solo afecta a las funciones que se creen después.
  ctx.state.templates[room.id] = { version: templateOf(ctx.state, room).version + 1, rows }
  logActivity(ctx, 'Complejos', `Actualizó el plano de la sala ${room.number}: ${capacityOf(ctx.state.templates[room.id]!)} asientos.`)
  return ok(templateJson(ctx.state, room))
})

/* Películas */

function readMovie(ctx: Context, current: MovieRec | null): Omit<MovieRec, 'id' | 'version'> {
  const input = body(ctx)
  const title = text(input, 'title', 'el título', { max: 150 })
  const slug = slugify(text(input, 'slug', 'la URL amigable', { optional: true, max: 80 }) || title)
  if (!slug) invalid('La URL amigable no es válida.', 'slug')
  if (ctx.state.movies.some(m => m.id !== current?.id && m.slug === slug)) fail(409, 'DUPLICATE', `Ya existe una película con la URL "${slug}".`)
  const rating = text(input, 'rating', 'la clasificación')
  if (!RATINGS.some(r => r.code === rating)) invalid('Clasificación desconocida.', 'rating')
  const genres = strings(input, 'genres')
  if (!genres.length) invalid('Elige al menos un género.', 'genres')
  const media = (input.media ?? {}) as Record<string, unknown>
  const category = text(input, 'category', 'la categoría')
  if (!MOVIE_CATEGORIES.some(c => c.code === category)) invalid('Categoría desconocida.', 'category')
  const cast = list(input, 'cast').map(raw => {
    const person = raw as { name?: unknown; role?: unknown }
    const name = typeof person.name === 'string' ? person.name.trim() : ''
    if (!name) invalid('Cada persona del reparto necesita nombre.', 'cast')
    return { name, role: person.role === 'director' ? 'director' : 'actor' }
  })
  return {
    title, slug, rating, genres, durationMinutes: integer(input, 'durationMinutes', 'La duración', 1, 600),
    synopsis: text(input, 'synopsis', 'la sinopsis', { max: 2000 }), category,
    isSpecialEvent: input.isSpecialEvent === true, posterUrl: nullableText(media, 'posterUrl', 'El póster'),
    bannerUrl: nullableText(media, 'bannerUrl', 'La imagen horizontal'), trailerUrl: nullableText(media, 'trailerUrl', 'El tráiler'),
    vistaId: nullableText(input, 'vistaId', 'El ID de Vista'), cast
  }
}

route('GET', '/movies', 'any', ctx => ok({ items: ctx.state.movies.map(movie => movieJson(ctx.state, movie, ctx.now)) }))

route('POST', '/movies', 'movies.manage', ctx => {
  const movie: MovieRec = { id: nextId(ctx.state, 'm'), version: 1, ...readMovie(ctx, null), addedOn: nowLocal(ctx.now).date }
  ctx.state.movies.unshift(movie)
  logActivity(ctx, 'Películas', `Registró ${movie.title}.`)
  return ok(movieJson(ctx.state, movie, ctx.now), 201)
})

route('PUT', '/movies/:id', 'movies.manage', ctx => {
  const movie = ctx.state.movies.find(m => m.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  checkVersion(movie, body(ctx).version)
  const next = readMovie(ctx, movie)
  const scheduled = upcoming(ctx.state, ctx.now, s => s.movieId === movie.id && s.active)
  if (scheduled.length && next.durationMinutes !== movie.durationMinutes) {
    fail(409, 'RESOURCE_IN_USE', `Tiene ${scheduled.length} funciones programadas. Retíralas para cambiar la duración.`)
  }
  Object.assign(movie, next, { version: movie.version + 1 })
  logActivity(ctx, 'Películas', `Actualizó ${movie.title}.`)
  return ok(movieJson(ctx.state, movie, ctx.now))
})

route('DELETE', '/movies/:id', 'movies.manage', ctx => {
  const movie = ctx.state.movies.find(m => m.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  checkVersion(movie, Number(ctx.request.query.get('version')))
  const scheduled = upcoming(ctx.state, ctx.now, s => s.movieId === movie.id && s.active)
  if (scheduled.length) fail(409, 'RESOURCE_IN_USE', `Tiene ${scheduled.length} funciones programadas. Retíralas primero en Funciones y horarios.`)
  if (ctx.state.screenings.some(s => s.movieId === movie.id)) {
    fail(409, 'RESOURCE_IN_USE', 'Tiene funciones pasadas o desactivadas: se conserva como historial. Las desactivadas sin ventas se pueden retirar en Funciones y horarios.')
  }
  ctx.state.movies = ctx.state.movies.filter(m => m.id !== movie.id)
  logActivity(ctx, 'Películas', `Retiró ${movie.title} del catálogo.`)
  return noContent()
})

/* Funciones */

route('GET', '/screenings', 'any', ctx => {
  const from = ctx.request.query.get('from') ?? fail(400, 'MALFORMED_REQUEST', 'Falta from.')
  const to = ctx.request.query.get('to') ?? fail(400, 'MALFORMED_REQUEST', 'Falta to.')
  const complexId = ctx.request.query.get('complexId')
  const movieId = ctx.request.query.get('movieId')
  const roomIds = new Set(ctx.state.rooms.filter(room =>
    (!complexId || room.complexId === complexId) && inScope(ctx, room.complexId)).map(room => room.id))
  const items = ctx.state.screenings
    .filter(s => s.date >= from && s.date <= to && roomIds.has(s.roomId) && (!movieId || s.movieId === movieId))
    .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`))
    .map(s => screeningJson(ctx.state, s))
  return ok({ items })
})

function readSchedule(ctx: Context): ScheduleRequest {
  const input = body(ctx)
  const request: ScheduleRequest = {
    movieIds: strings(input, 'movieIds'), languages: strings(input, 'languages'), complexIds: strings(input, 'complexIds'),
    roomTypes: strings(input, 'roomTypes'), projections: strings(input, 'projections'), roomIds: strings(input, 'roomIds'),
    dates: strings(input, 'dates'), times: strings(input, 'times')
  }
  if (!request.movieIds.length || !request.languages.length || !request.complexIds.length || !request.roomTypes.length ||
    !request.projections.length || !request.dates.length || !request.times.length) invalid('Completa los cuatro pasos.')
  if (request.times.some(time => !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) invalid('Hay un horario inválido.', 'times')
  if (request.dates.some(date => !/^\d{4}-\d{2}-\d{2}$/.test(date))) invalid('Hay una fecha inválida.', 'dates')
  request.complexIds.forEach(id => requireScope(ctx, id))
  return request
}

function plan(ctx: Context, request: ScheduleRequest, excluded?: Set<string>, alsoPlanned: PlanScreening[] = []) {
  const { state } = ctx
  return planScreenings({
    request, excluded, cleaningMinutes: CLEANING_MINUTES, maxBatch: MAX_BATCH, now: nowLocal(ctx.now),
    movies: state.movies, rooms: state.rooms,
    existing: state.screenings.filter(s => s.active).map((s): PlanScreening => {
      const movie = state.movies.find(m => m.id === s.movieId)
      return { ...s, durationMinutes: movie?.durationMinutes ?? 120, title: movie?.title ?? 'otra función' }
    }).concat(alsoPlanned),
    takenStarts: state.screenings.filter(s => !s.active).map(s => ({ ...s, replaceable: ticketsSold(state, s.id) === 0 })),
    names: { roomType: code => roomTypeLabel(code).name, projection: code => projectionLabel(code).name }
  })
}

function planJson(rows: ReturnType<typeof plan>['rows']) {
  return rows.map(row => ({
    key: row.key, movieId: row.movie.id, movieTitle: row.movie.title, complexId: row.complexId,
    room: row.room ? { id: row.room.id, number: row.room.number } : null,
    roomType: roomTypeLabel(row.roomType), projection: projectionLabel(row.projection),
    language: { code: row.language, name: LANGUAGES.find(l => l.code === row.language)?.name ?? row.language },
    date: row.date, startTime: row.startTime, endTime: row.endTime, endsNextDay: row.endsNextDay, problem: row.problem,
    replacesInactive: !row.problem && !!row.replaces
  }))
}

/** Como el servidor: al crear, se borran las desactivadas sin ventas que ocupaban esa hora de inicio. */
function replaceInactive(ctx: Context, ids: (string | undefined)[]) {
  const gone = new Set(ids.filter((id): id is string => !!id))
  if (!gone.size) return
  const titles = ctx.state.screenings.filter(s => gone.has(s.id)).map(s => `${ctx.state.movies.find(m => m.id === s.movieId)?.title ?? 'función'} a las ${s.startTime}`)
  ctx.state.screenings = ctx.state.screenings.filter(s => !gone.has(s.id))
  logActivity(ctx, 'Funciones', `Reemplazó ${gone.size === 1 ? 'la función desactivada' : `${gone.size} funciones desactivadas`}: ${titles.join(', ')}.`)
}

route('POST', '/screening-batches/preview', 'screenings.manage', ctx => {
  const result = plan(ctx, readSchedule(ctx))
  return ok({ tooMany: result.tooMany, rows: planJson(result.rows) })
})

route('POST', '/screening-batches', 'screenings.manage', ctx => ok(idempotent(ctx, 'screening-batch', () => {
  const request = readSchedule(ctx)
  const excluded = new Set(strings(body(ctx), 'excludedKeys'))
  // Se vuelve a planear: pudo pasar la hora o alguien más pudo programar en esas salas.
  const result = plan(ctx, request, excluded)
  if (result.tooMany) invalid(`El lote supera ${MAX_BATCH} funciones.`)
  const created: ScreeningRec[] = result.rows.filter(row => !row.problem && !excluded.has(row.key) && row.room).map(row => ({
    id: nextId(ctx.state, 's'), version: 1, movieId: row.movie.id, roomId: row.room!.id, date: row.date, startTime: row.startTime,
    projection: row.projection, language: row.language, active: true
  }))
  if (!created.length) invalid('No hay funciones válidas para crear.')
  replaceInactive(ctx, result.rows.filter(row => !row.problem && !excluded.has(row.key) && row.room).map(row => row.replaces))
  ctx.state.screenings.push(...created)
  const titles = [...new Set(created.map(s => ctx.state.movies.find(m => m.id === s.movieId)?.title))].join(', ')
  logActivity(ctx, 'Funciones', `Programó ${created.length} ${created.length === 1 ? 'función' : 'funciones'} de ${titles}.`)
  return { items: created.map(s => screeningJson(ctx.state, s)) }
}), 201))

/* Programación por día: lista exacta de funciones */

/** Si cada función de la lista es de preventa, en el mismo orden que `readItems`. */
function readPresale(ctx: Context): boolean[] {
  return list(body(ctx), 'items').map(raw => (raw as Record<string, unknown>).isPresale === true)
}

function readItems(ctx: Context): ScheduleRequest[] {
  const items = list(body(ctx), 'items')
  if (!items.length) invalid('Agrega al menos una función.', 'items')
  if (items.length > MAX_BATCH) invalid(`La lista supera ${MAX_BATCH} funciones.`, 'items')
  return items.map(raw => {
    const item = raw as Record<string, unknown>
    const complexId = text(item, 'complexId', 'el complejo')
    requireScope(ctx, complexId)
    const room = ctx.state.rooms.find(r => r.id === item.roomId && r.complexId === complexId) ?? invalid('La sala no existe en ese complejo.', 'items')
    const projection = text(item, 'projection', 'la proyección')
    if (!room.projections.includes(projection)) invalid(`La sala ${room.number} no proyecta en ${projectionLabel(projection).name}.`, 'items')
    const language = text(item, 'language', 'el idioma')
    if (!LANGUAGES.some(l => l.code === language)) invalid('Idioma desconocido.', 'items')
    const startTime = text(item, 'startTime', 'la hora')
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) invalid('Hay un horario inválido.', 'items')
    const date = text(item, 'date', 'la fecha')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) invalid('Hay una fecha inválida.', 'items')
    return {
      movieIds: [text(item, 'movieId', 'la película')], languages: [language], complexIds: [complexId], roomTypes: [room.type],
      projections: [projection], roomIds: [room.id], dates: [date], times: [startTime]
    }
  })
}

/** Igual que el backend: en orden, y lo aceptado ocupa su sala para las siguientes. */
function planList(ctx: Context, requests: ScheduleRequest[]) {
  const accepted: PlanScreening[] = []
  return requests.map(request => {
    const row = plan(ctx, request, undefined, accepted).rows[0]!
    if (!row.problem && row.room) {
      accepted.push({ movieId: row.movie.id, roomId: row.room.id, date: row.date, startTime: row.startTime, projection: row.projection,
        language: row.language, durationMinutes: row.movie.durationMinutes, title: row.movie.title })
    }
    return row
  })
}

route('POST', '/screening-lists/preview', 'screenings.manage', ctx => ok({ tooMany: false, rows: planJson(planList(ctx, readItems(ctx))) }))

route('POST', '/screening-lists', 'screenings.manage', ctx => ok(idempotent(ctx, 'screening-list', () => {
  const presale = readPresale(ctx)
  const rows = planList(ctx, readItems(ctx)).map((row, index) => ({ row, presale: presale[index]! })).filter(({ row }) => !row.problem && row.room)
  if (!rows.length) invalid('No hay funciones válidas para crear.')
  const created: ScreeningRec[] = rows.map(({ row, presale }) => ({
    id: nextId(ctx.state, 's'), version: 1, movieId: row.movie.id, roomId: row.room!.id, date: row.date, startTime: row.startTime,
    projection: row.projection, language: row.language, active: true, presale
  }))
  replaceInactive(ctx, rows.map(({ row }) => row.replaces))
  ctx.state.screenings.push(...created)
  const titles = [...new Set(created.map(s => ctx.state.movies.find(m => m.id === s.movieId)?.title))].join(', ')
  logActivity(ctx, 'Funciones', `Programó ${created.length} ${created.length === 1 ? 'función' : 'funciones'} de ${titles}.`)
  return { items: created.map(s => screeningJson(ctx.state, s)) }
}), 201))

route('PUT', '/screenings/:id', 'screenings.manage', ctx => {
  const screening = ctx.state.screenings.find(s => s.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  const input = body(ctx)
  checkVersion(screening, input.version)
  const room = ctx.state.rooms.find(r => r.id === text(input, 'roomId', 'la sala')) ?? invalid('La sala no existe.', 'roomId')
  requireScope(ctx, room.complexId)
  const sold = ticketsSold(ctx.state, screening.id)
  if (!upcoming(ctx.state, ctx.now, s => s.id === screening.id).length) fail(409, 'RESOURCE_IN_USE', 'La función ya empezó: no se puede modificar.')
  const next = {
    roomId: room.id, date: isoDate(input, 'date', 'Fecha')!, startTime: text(input, 'startTime', 'la hora'),
    projection: text(input, 'projection', 'la proyección'), language: text(input, 'language', 'el idioma'), active: input.active !== false
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(next.startTime)) invalid('Hora inválida.', 'startTime')
  const moves = next.roomId !== screening.roomId || next.date !== screening.date || next.startTime !== screening.startTime || !next.active
  if (sold && moves) fail(409, 'RESOURCE_IN_USE', 'La función ya tiene boletos vendidos: no se puede mover ni desactivar.')
  if (sold && (next.projection !== screening.projection || next.language !== screening.language))
    fail(409, 'RESOURCE_IN_USE', 'La función ya tiene boletos vendidos o apartados: no se puede cambiar la proyección ni el idioma.')
  if (!room.projections.includes(next.projection)) invalid(`La sala ${room.number} no proyecta en ${projectionLabel(next.projection).name}.`, 'projection')
  const movie = ctx.state.movies.find(m => m.id === screening.movieId)!
  const { date, time } = nowLocal(ctx.now)
  if (moves && (next.date < date || (next.date === date && next.startTime <= time))) invalid('El horario ya pasó.', 'startTime')
  if (next.active) {
    const start = Date.parse(`${next.date}T${next.startTime}:00Z`) / 60000
    const end = start + movie.durationMinutes + CLEANING_MINUTES
    const clash = ctx.state.screenings.find(other => {
      if (other.id === screening.id || other.roomId !== room.id || !other.active) return false
      const otherMovie = ctx.state.movies.find(m => m.id === other.movieId)
      const otherStart = Date.parse(`${other.date}T${other.startTime}:00Z`) / 60000
      return start < otherStart + (otherMovie?.durationMinutes ?? 120) + CLEANING_MINUTES && otherStart < end
    })
    if (clash) {
      const title = ctx.state.movies.find(m => m.id === clash.movieId)?.title ?? 'otra función'
      fail(409, 'SCHEDULE_CONFLICT', `La sala ${room.number} está ocupada por ${title} a las ${clash.startTime}.`)
    }
  }
  // La misma hora en la misma sala: una desactivada sin ventas se reemplaza; una cancelada con boletos estorba.
  const sameStart = ctx.state.screenings.filter(other => other.id !== screening.id && !other.active && other.roomId === next.roomId &&
    other.date === next.date && other.startTime === next.startTime)
  if (sameStart.some(other => ticketsSold(ctx.state, other.id) > 0))
    fail(409, 'SCHEDULE_CONFLICT', `En la sala ${room.number} hay una función cancelada con boletos vendidos que empezaba a las ${next.startTime}. Elige otra hora u otra sala.`)
  replaceInactive(ctx, sameStart.map(other => other.id))
  Object.assign(screening, next, { version: screening.version + 1 })
  logActivity(ctx, 'Funciones', `Modificó ${movie.title} del ${screening.date} a las ${screening.startTime}.`)
  return ok(screeningJson(ctx.state, screening))
})

/* Cancelación con boletos vendidos. Simulado: un boleto por venta a $80; el reembolso solo se registra. */
function cancellationTargets(ctx: Context) {
  const ids = strings(body(ctx), 'ids')
  if (!ids.length) invalid('Elige al menos una función.', 'ids')
  return ids.map(id => {
    const screening = ctx.state.screenings.find(s => s.id === id) ?? fail(404, 'NOT_FOUND')
    requireScope(ctx, ctx.state.rooms.find(r => r.id === screening.roomId)!.complexId)
    return screening
  })
}
function cancellationJson(ctx: Context, targets: ScreeningRec[]) {
  const tickets = targets.filter(s => !s.cancelled).reduce((sum, s) => sum + ticketsSold(ctx.state, s.id), 0)
  return { screenings: targets.length, tickets, sales: tickets, fullSales: tickets, partialSales: 0, refund: { amount: tickets * 8000, currency: 'MXN' } }
}
route('POST', '/screenings/cancellations/preview', 'screenings.manage', ctx => ok(cancellationJson(ctx, cancellationTargets(ctx))))
route('POST', '/screenings/cancellations', 'screenings.manage', ctx => ok(idempotent(ctx, 'screening-cancellation', () => {
  const reason = text(body(ctx), 'reason', 'el motivo')
  const targets = cancellationTargets(ctx)
  const summary = cancellationJson(ctx, targets)
  for (const s of targets) {
    s.active = false
    s.cancelled = ticketsSold(ctx.state, s.id) > 0 || !!s.cancelled
    s.version++
  }
  logActivity(ctx, 'Funciones', `Canceló ${targets.length} ${targets.length === 1 ? 'función' : 'funciones'} (${summary.tickets} boletos). Motivo: ${reason}`)
  return summary
})))

/** Igual que el servidor: activa o desactiva lo que no ha empezado en el rango; sin `apply` solo dice qué pasaría. */
route('POST', '/screenings/status', 'screenings.manage', ctx => {
  const input = body(ctx)
  const complexId = text(input, 'complexId', 'el complejo')
  requireScope(ctx, complexId)
  const from = isoDate(input, 'from', 'Desde')!
  const to = isoDate(input, 'to', 'Hasta')!
  if (to < from || Date.parse(to) - Date.parse(from) > 13 * 86_400_000) invalid('El rango debe ser de 1 a 14 días.', 'to')
  if (typeof input.active !== 'boolean') invalid('Indica si se activan o se desactivan.', 'active')
  const active = input.active as boolean
  const apply = input.apply === true
  const roomIds = ctx.state.rooms.filter(r => r.complexId === complexId).map(r => r.id)
  const abs = (date: string, time: string) => Date.parse(`${date}T${time}:00Z`) / 60000
  const span = (s: ScreeningRec) => {
    const start = abs(s.date, s.startTime)
    return { start, end: start + (ctx.state.movies.find(m => m.id === s.movieId)?.durationMinutes ?? 120) + CLEANING_MINUTES }
  }
  const targets = upcoming(ctx.state, ctx.now, s => roomIds.includes(s.roomId) && s.date >= from && s.date <= to && s.active !== active)
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))
  const skipped = new Map<string, number>()
  const skip = (reason: string) => skipped.set(reason, (skipped.get(reason) ?? 0) + 1)
  const changing: ScreeningRec[] = []
  const busy = ctx.state.screenings.filter(s => s.active && roomIds.includes(s.roomId)).map(s => ({ roomId: s.roomId, ...span(s) }))
  for (const s of targets) {
    if (!active) {
      if (ticketsSold(ctx.state, s.id)) skip('Tienen boletos vendidos o apartados: para quitarlas usa Cancelar.')
      else changing.push(s)
      continue
    }
    const { start, end } = span(s)
    if (s.cancelled) skip('Se cancelaron con reembolso: para volver a venderlas prográmalas de nuevo.')
    else if (busy.some(b => b.roomId === s.roomId && start < b.end && b.start < end)) skip('Su sala ya está ocupada por otra función a esa hora.')
    else { changing.push(s); busy.push({ roomId: s.roomId, start, end }) }
  }
  if (apply && changing.length) {
    for (const s of changing) Object.assign(s, { active, version: s.version + 1 })
    const days = from === to ? `del ${from}` : `del ${from} al ${to}`
    logActivity(ctx, 'Funciones', `${active ? 'Activó' : 'Desactivó'} ${changing.length} ${changing.length === 1 ? 'función' : 'funciones'} ${days}.`)
  }
  return ok({ active, applied: apply, changed: changing.length, skipped: [...skipped].map(([reason, count]) => ({ reason, count })) })
})

route('POST', '/screenings/removals', 'screenings.manage', ctx => {
  const ids = strings(body(ctx), 'ids')
  const targets = ids.map(id => ctx.state.screenings.find(s => s.id === id) ?? fail(404, 'NOT_FOUND'))
  for (const screening of targets) {
    requireScope(ctx, ctx.state.rooms.find(r => r.id === screening.roomId)!.complexId)
    const sold = ticketsSold(ctx.state, screening.id)
    if (sold) fail(409, 'RESOURCE_IN_USE', 'Una de las funciones ya tiene boletos vendidos: no se puede retirar.')
    if (!upcoming(ctx.state, ctx.now, s => s.id === screening.id).length) fail(409, 'RESOURCE_IN_USE', 'Una de las funciones ya empezó: se conserva como historial.')
  }
  ctx.state.screenings = ctx.state.screenings.filter(s => !ids.includes(s.id))
  logActivity(ctx, 'Funciones', `Retiró ${targets.length} ${targets.length === 1 ? 'función' : 'funciones'}.`)
  return noContent()
})
