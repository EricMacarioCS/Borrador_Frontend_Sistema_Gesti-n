/** Banners, empleados, roles y bitácora. */
import { isSafeLink } from '@/domain/rules'
import { addDays } from '@/shared/lib/datetime'
import type { Permission } from '@/domain/models'
import { ADMIN_PERMISSIONS } from '../fixtures'
import type { BannerRec, EmployeeRec, RoleRec } from '../store'
import {
  body, cents, checkVersion, fail, invalid, inScope, isoDate, logActivity, nextId, noContent, nullableText, ok, requireChain, requireScope, route,
  strings, text, type Context
} from './core'
import { employeeJson } from './views'

/* Banners (banner_promo) */

route('GET', '/banners', 'any', ctx => ok({ items: ctx.state.banners }))

function readBanner(ctx: Context, current: BannerRec | null): Omit<BannerRec, 'id' | 'version'> {
  const input = body(ctx)
  const startsOn = isoDate(input, 'startsOn', 'Inicio')!
  const endsOn = isoDate(input, 'endsOn', 'Fin', true)
  if (endsOn && endsOn < startsOn) invalid('El banner termina antes de empezar.', 'endsOn')
  const appliesToAll = input.appliesToAll === true
  const complexIds = appliesToAll ? [] : strings(input, 'complexIds')
  if (!appliesToAll && !complexIds.length) invalid('Elige los complejos o márcalo para toda la cadena.', 'complexIds')
  // Igual que el servidor: ligado a una promoción, el enlace es el de su tarjeta y la promoción debe seguir vigente al ligarla.
  const promotionId = typeof input.promotionId === 'string' && input.promotionId ? input.promotionId : null
  if (promotionId) {
    const promotion = ctx.state.promotions.find(p => p.id === promotionId) ?? invalid('La promoción no existe.', 'promotionId')
    const today = new Date(ctx.now).toISOString().slice(0, 10)
    if (current?.promotionId !== promotionId && promotion.validTo && promotion.validTo < today) invalid(`La promoción ${promotion.name} ya terminó: elige una vigente.`, 'promotionId')
  }
  const targetUrl = promotionId ? `/promociones#promo-${promotionId}` : text(input, 'targetUrl', 'el enlace', { max: 500 })
  if (!isSafeLink(targetUrl)) invalid('El enlace debe empezar con / o https:// y no llevar espacios.', 'targetUrl')
  const imageUrl = text(input, 'imageUrl', 'la imagen', { max: 500 })
  if (!isSafeLink(imageUrl)) invalid('La imagen debe empezar con / o https:// y no llevar espacios.', 'imageUrl')
  return {
    title: text(input, 'title', 'el título', { max: 150 }), imageUrl, targetUrl,
    startsOn, endsOn, active: input.active !== false, appliesToAll, complexIds, promotionId
  }
}

route('POST', '/banners', 'content.manage', ctx => {
  requireChain(ctx, 'los banners')
  const banner: BannerRec = { id: nextId(ctx.state, 'ban'), version: 1, ...readBanner(ctx, null) }
  ctx.state.banners.unshift(banner)
  logActivity(ctx, 'Contenido', `Creó el banner ${banner.title}.`)
  return ok(banner, 201)
})

route('PUT', '/banners/:id', 'content.manage', ctx => {
  requireChain(ctx, 'los banners')
  const banner = ctx.state.banners.find(b => b.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  checkVersion(banner, body(ctx).version)
  Object.assign(banner, readBanner(ctx, banner), { version: banner.version + 1 })
  logActivity(ctx, 'Contenido', `Actualizó el banner ${banner.title}.`)
  return ok(banner)
})

/** Al duplicar una promoción: sus banners pasan a la copia con el enlace nuevo. */
route('POST', '/banners/relink', 'content.manage', ctx => {
  requireChain(ctx, 'los banners')
  const input = body(ctx)
  const from = text(input, 'fromPromotionId', 'la promoción original')
  const to = text(input, 'toPromotionId', 'la promoción nueva')
  if (from === to) invalid('Las dos promociones son la misma.', 'toPromotionId')
  const target = ctx.state.promotions.find(p => p.id === to) ?? invalid('La promoción nueva no existe.', 'toPromotionId')
  const moved = ctx.state.banners.filter(b => b.promotionId === from)
  for (const b of moved) Object.assign(b, { promotionId: to, targetUrl: `/promociones#promo-${to}`, version: b.version + 1 })
  if (moved.length) logActivity(ctx, 'Contenido', `Pasó ${moved.length} ${moved.length === 1 ? 'banner' : 'banners'} a la promoción ${target.name}.`)
  return ok({ moved: moved.length })
})

route('DELETE', '/banners/:id', 'content.manage', ctx => {
  requireChain(ctx, 'los banners')
  const banner = ctx.state.banners.find(b => b.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  checkVersion(banner, Number(ctx.request.query.get('version')))
  ctx.state.banners = ctx.state.banners.filter(b => b !== banner)
  logActivity(ctx, 'Contenido', `Eliminó el banner ${banner.title}.`)
  return noContent()
})

/* Empleados y roles */

route('GET', '/employees', 'employees.manage', ctx =>
  ok({ items: ctx.state.employees.filter(e => inScope(ctx, e.complexId)).map(e => employeeJson(ctx.state, e)) }))

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const accountOf = (ctx: Context, employeeId: string) => ctx.state.users.find(u => u.employeeId === employeeId) ?? null
const selfEmployeeId = (ctx: Context) => ctx.state.users.find(u => u.id === ctx.user.id)?.employeeId ?? null
const rolePermissions = (ctx: Context, roleId: string): Permission[] => ctx.state.roles.find(r => r.id === roleId)?.permissions ?? []
/** Cierra las sesiones abiertas de una cuenta. */
function revokeSessions(ctx: Context, userId: string) {
  for (const session of Object.values(ctx.state.sessions)) if (session.userId === userId) session.userId = null
}
/** Nadie puede dar acceso con permisos que él mismo no tiene. */
function requireGrantable(ctx: Context, roleId: string) {
  if (rolePermissions(ctx, roleId).some(p => !ctx.user.permissions.includes(p))) {
    fail(403, 'FORBIDDEN', 'Ese puesto tiene permisos que tú no tienes: solo el administrador puede darle cuenta.')
  }
}
/** Contraseña temporal al azar, sin letras que se confundan. En el simulador se guarda tal cual; el servidor guarda solo su huella. */
function temporaryPassword() {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const group = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), b => alphabet[b % alphabet.length]).join('')
  return `${group()}-${group()}-${group()}`
}

function readEmployee(ctx: Context, current: EmployeeRec | null): Omit<EmployeeRec, 'id' | 'version'> {
  const input = body(ctx)
  const email = nullableText(input, 'email', 'El correo')?.toLowerCase() ?? null
  if (email && !EMAIL.test(email)) invalid('Escribe un correo válido.', 'email')
  if (email && ctx.state.employees.some(e => e.id !== current?.id && e.email === email)) fail(409, 'DUPLICATE', 'Otro empleado ya usa ese correo.')
  const phone = nullableText(input, 'phone', 'El teléfono')
  if (phone && !/^\d{10}$/.test(phone)) invalid('El teléfono tiene 10 dígitos.', 'phone')
  const birthDate = isoDate(input, 'birthDate', 'Fecha de nacimiento')!
  const hiredOn = isoDate(input, 'hiredOn', 'Fecha de contratación')!
  // La edad mínima para trabajar en México es de 15 años; aquí se pide 16 como política interna de ejemplo.
  if (birthDate > addDays(hiredOn, -16 * 365)) invalid('La persona debe tener al menos 16 años al contratarse.', 'birthDate')
  const complexId = text(input, 'complexId', 'el complejo')
  if (!ctx.state.complexes.some(c => c.id === complexId)) invalid('El complejo no existe.', 'complexId')
  // No se puede registrar ni trasladar personal a un complejo ajeno.
  requireScope(ctx, complexId)
  const roleId = text(input, 'roleId', 'el puesto')
  if (!ctx.state.roles.some(r => r.id === roleId)) invalid('El puesto no existe.', 'roleId')
  const status = String(input.status)
  if (!['active', 'leave', 'inactive'].includes(status)) invalid('Estado desconocido.', 'status')
  return {
    firstName: text(input, 'firstName', 'el nombre', { max: 60 }), lastName: text(input, 'lastName', 'el apellido paterno', { max: 60 }),
    secondLastName: nullableText(input, 'secondLastName', 'El apellido materno'), email, phone, birthDate, hiredOn,
    salaryCents: cents(input.salary, 'El salario', 'salary', 1), status, complexId, roleId
  }
}

route('POST', '/employees', 'employees.manage', ctx => {
  const employee: EmployeeRec = { id: nextId(ctx.state, 'emp'), version: 1, ...readEmployee(ctx, null) }
  ctx.state.employees.unshift(employee)
  logActivity(ctx, 'Empleados', `Registró a ${employee.firstName} ${employee.lastName}.`)
  return ok(employeeJson(ctx.state, employee), 201)
})

route('PUT', '/employees/:id', 'employees.manage', ctx => {
  const employee = ctx.state.employees.find(e => e.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  requireScope(ctx, employee.complexId)
  const account = accountOf(ctx, employee.id)
  if (account?.complexId === null) requireChain(ctx, 'a quien administra toda la cadena')
  checkVersion(employee, body(ctx).version)
  const values = readEmployee(ctx, employee)
  if (account) {
    const changesAccess = values.status !== employee.status || values.roleId !== employee.roleId || values.complexId !== employee.complexId
    if (changesAccess && selfEmployeeId(ctx) === employee.id) fail(403, 'FORBIDDEN', 'No puedes cambiar tu propio puesto, complejo o estado: pídeselo a otro administrador.')
    if (values.roleId !== employee.roleId && account.active) requireGrantable(ctx, values.roleId)
    // La cuenta sigue al empleado: mismo puesto y complejo; con la baja o sin mando, se desactiva.
    account.roleId = values.roleId
    if (account.complexId !== null) account.complexId = values.complexId
    const isManager = ctx.state.roles.find(r => r.id === values.roleId)?.isManager === true
    if (values.status !== 'active' || !isManager) account.active = false
    if (changesAccess) revokeSessions(ctx, account.id)
  }
  Object.assign(employee, values, { version: employee.version + 1 })
  logActivity(ctx, 'Empleados', `Actualizó a ${employee.firstName} ${employee.lastName}.`)
  return ok(employeeJson(ctx.state, employee))
})

/* Cuenta de acceso: solo para puestos de mando con el empleado activo. */

function employeeForAccount(ctx: Context) {
  const employee = ctx.state.employees.find(e => e.id === ctx.params[0]) ?? fail(404, 'NOT_FOUND')
  requireScope(ctx, employee.complexId)
  return employee
}
function requireEligible(ctx: Context, employee: EmployeeRec) {
  if (employee.status !== 'active') invalid('Solo el personal activo puede tener cuenta.', 'status')
  const role = ctx.state.roles.find(r => r.id === employee.roleId)!
  if (!role.isManager) invalid(`El puesto ${role.name} no es de mando: no lleva cuenta de acceso.`, 'roleId')
  if (!rolePermissions(ctx, role.id).length) invalid(`El puesto ${role.name} no tiene permisos: pide al administrador que se los asigne.`, 'roleId')
  requireGrantable(ctx, role.id)
}
function existingAccount(ctx: Context, employee: EmployeeRec) {
  const account = accountOf(ctx, employee.id) ?? fail(404, 'NOT_FOUND', 'Esta persona no tiene cuenta.')
  if (account.complexId === null) requireChain(ctx, 'a quien administra toda la cadena')
  if (account.id === ctx.user.id) fail(403, 'FORBIDDEN', 'Tu propia cuenta se administra desde «Cambiar contraseña».')
  return account
}

route('POST', '/employees/:id/account', 'employees.manage', ctx => {
  const employee = employeeForAccount(ctx)
  if (accountOf(ctx, employee.id)) fail(409, 'DUPLICATE', 'Esta persona ya tiene cuenta.')
  requireEligible(ctx, employee)
  const email = employee.email ?? invalid('Registra el correo de la persona antes de darle cuenta.', 'email')
  const basis = email.split('@')[0]!.normalize('NFD').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 70) || 'usuario'
  let username = basis
  for (let n = 2; ctx.state.users.some(u => u.username === username || u.email === email); n++) {
    if (ctx.state.users.some(u => u.email === email)) fail(409, 'DUPLICATE', 'Ese correo ya tiene cuenta.')
    username = `${basis}${n}`
  }
  const password = temporaryPassword()
  ctx.state.users.push({
    id: nextId(ctx.state, 'u'), employeeId: employee.id, username, email, password, roleId: employee.roleId, complexId: employee.complexId,
    active: true, lastAccess: null, createdAt: new Date(ctx.now).toISOString()
  })
  logActivity(ctx, 'Acceso', `Dio cuenta de acceso a ${employee.firstName} ${employee.lastName} (${username}).`)
  return ok({ employee: employeeJson(ctx.state, employee), temporaryPassword: password }, 201)
})

route('PUT', '/employees/:id/account', 'employees.manage', ctx => {
  const employee = employeeForAccount(ctx)
  const account = existingAccount(ctx, employee)
  const active = body(ctx).active
  if (typeof active !== 'boolean') invalid('Indica si la cuenta queda activa.', 'active')
  if (active) requireEligible(ctx, employee)
  account.active = active as boolean
  if (!account.active) revokeSessions(ctx, account.id)
  logActivity(ctx, 'Acceso', `${account.active ? 'Reactivó' : 'Desactivó'} la cuenta de ${employee.firstName} ${employee.lastName} (${account.username}).`)
  return ok(employeeJson(ctx.state, employee))
})

route('POST', '/employees/:id/account/password', 'employees.manage', ctx => {
  const employee = employeeForAccount(ctx)
  const account = existingAccount(ctx, employee)
  if (!account.active) invalid('La cuenta está desactivada: actívala primero.', 'active')
  account.password = temporaryPassword()
  revokeSessions(ctx, account.id)
  logActivity(ctx, 'Acceso', `Generó una contraseña temporal para ${employee.firstName} ${employee.lastName} (${account.username}).`)
  return ok({ employee: employeeJson(ctx.state, employee), temporaryPassword: account.password })
})

/* Puestos y sus permisos */

const ROLE_JSON = (role: RoleRec) => ({ ...role, permissions: role.permissions ?? [] })
route('GET', '/roles', 'employees.manage', ctx => ok({ items: ctx.state.roles.map(ROLE_JSON) }))

function saveRole(ctx: Context, id: string | null) {
  requireChain(ctx, 'los puestos')
  const input = body(ctx)
  const name = text(input, 'name', 'el nombre del puesto', { max: 80 })
  if (ctx.state.roles.some(r => r.id !== id && r.name.toLowerCase() === name.toLowerCase())) fail(409, 'DUPLICATE', 'Ese puesto ya existe.')
  const isManager = input.isManager === true
  let permissions: Permission[] | undefined
  if (Array.isArray(input.permissions)) {
    permissions = [...new Set(input.permissions as string[])] as Permission[]
    if (permissions.some(p => !ADMIN_PERMISSIONS.includes(p))) invalid('Hay un permiso desconocido.', 'permissions')
    if (!isManager && permissions.length) invalid('Solo los puestos de mando tienen permisos: los demás no entran al sistema.', 'permissions')
  }
  const values = {
    name, isManager, responsibilities: text(input, 'responsibilities', 'las responsabilidades', { optional: true, max: 1000 }),
    area: text(input, 'area', 'el área', { optional: true, max: 80 })
  }
  if (id) {
    const role = ctx.state.roles.find(r => r.id === id) ?? fail(404, 'NOT_FOUND')
    checkVersion(role, input.version)
    const selfRoleId = ctx.state.users.find(u => u.id === ctx.user.id)?.roleId
    const before = role.permissions ?? []
    const permissionsChange = permissions !== undefined && [...permissions].sort().join() !== [...before].sort().join()
    if (id === selfRoleId && (permissionsChange || !isManager)) fail(403, 'FORBIDDEN', 'No puedes cambiar los permisos de tu propio puesto.')
    if (role.isManager && !isManager && ctx.state.users.some(u => u.roleId === id && u.active)) {
      fail(409, 'RESOURCE_IN_USE', 'Hay cuentas activas con este puesto: desactívalas antes de quitarle el mando.')
    }
    Object.assign(role, values, permissions ? { permissions } : {}, { version: role.version + 1 })
    logActivity(ctx, 'Empleados', `Actualizó el puesto ${name}.`)
    return ok(ROLE_JSON(role))
  }
  const role: RoleRec = { id: nextId(ctx.state, 'rol'), version: 1, ...values, permissions: permissions ?? [] }
  ctx.state.roles.push(role)
  logActivity(ctx, 'Empleados', `Creó el puesto ${name}.`)
  return ok(ROLE_JSON(role), 201)
}
route('POST', '/roles', 'employees.manage', ctx => saveRole(ctx, null))
route('PUT', '/roles/:id', 'employees.manage', ctx => saveRole(ctx, ctx.params[0]!))

/* Bitácora */

route('GET', '/activity', 'any', ctx => {
  const limit = Math.min(100, Math.max(1, Number(ctx.request.query.get('limit') ?? 20)))
  const area = ctx.request.query.get('area')
  // Una cuenta de complejo solo ve lo que hizo el personal de su complejo.
  const visible = ctx.state.activity.filter(a => (ctx.user.complexId === null || a.complexId === ctx.user.complexId) && (!area || a.area === area))
  return ok({ items: visible.slice(0, limit).map(({ complexId: _complexId, ...rest }) => rest) })
})
