/**
 * Reglas puras que la interfaz usa para guiar al usuario. El servidor las vuelve a aplicar:
 * lo que valida el navegador se puede alterar.
 */
import type { Permission, Session } from './models'

/** URL amigable a partir del título: sin acentos, minúsculas y guiones. */
export function slugify(value: string): string {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
}

export function can(session: Session, permission: Permission): boolean {
  return session.permissions.includes(permission)
}

/** Administrador: sin complejo asignado, administra toda la cadena. */
export function isChainAdmin(session: Session): boolean {
  return session.user !== null && session.complexId === null
}

export function canManageComplex(session: Session, complexId: string): boolean {
  return session.user !== null && (session.complexId === null || session.complexId === complexId)
}

/** Hora de término de una función, con aviso si cruza la medianoche. */
export function endTime(startTime: string, durationMinutes: number): { time: string; nextDay: boolean } {
  const [h, m] = startTime.split(':').map(Number)
  const total = h! * 60 + m! + durationMinutes
  const minutes = total % 1440
  const pad = (n: number) => String(n).padStart(2, '0')
  return { time: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`, nextDay: total >= 1440 }
}

/** Convierte pesos escritos en un campo (por ejemplo "85.50") a centavos. `null` si no es válido. */
export function pesosToCents(value: string | number): number | null {
  const text = String(value).trim().replace(/[$,\s]/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null
  const [whole, decimals = ''] = text.split('.')
  return Number(whole) * 100 + Number(decimals.padEnd(2, '0'))
}

/** Por qué no se acepta un importe escrito, en palabras de quien captura. `null` si está bien o vacío. */
export function moneyProblem(text: string): string | null {
  const clean = text.trim().replace(/[$,\s]/g, '')
  if (!clean || pesosToCents(clean) !== null) return null
  if (clean.startsWith('-')) return 'No se aceptan cantidades negativas: el mínimo es $0. Si no cuesta extra, deja 0.'
  if (/^\d*\.\d{3,}$/.test(clean)) return 'Usa máximo dos decimales (por ejemplo, 15.50).'
  return 'Escribe solo el importe, por ejemplo 15 o 15.50.'
}

export function centsToPesos(cents: number): string {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)
}

/**
 * Enlaces e imágenes de los banners: una ruta del sitio (`/promociones`) o una dirección `https://` completa,
 * sin espacios. Se rechaza `//otro-sitio` (lleva a otro dominio) y `http://` o `javascript:`. El backend aplica la misma regla.
 */
export function isSafeLink(value: string): boolean {
  if (!value || /\s/.test(value)) return false
  if (value.startsWith('/')) return !value.startsWith('//')
  if (!value.startsWith('https://')) return false
  try {
    return new URL(value).host.length > 0
  } catch {
    return false
  }
}

export const PASSWORD_MIN = 12
const OBVIOUS = ['password', 'contrasena', 'cinepolis', '123456', 'qwerty', 'abcdef', 'admin', 'gerente', '12345678']
const plain = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

/**
 * Qué le falta a una contraseña elegida por la persona, o `null` si cumple. Largo antes que símbolos (NIST SP 800-63B):
 * al menos 12 caracteres, sin su usuario o correo y sin palabras obvias. El servidor aplica las mismas reglas.
 */
export function passwordProblem(password: string, username: string, email: string): string | null {
  if (password.length < PASSWORD_MIN) return `Usa al menos ${PASSWORD_MIN} caracteres.`
  if (password.length > 128) return 'Usa como máximo 128 caracteres.'
  const text = plain(password)
  if (new Set(text).size < 5) return 'Usa más caracteres distintos.'
  const local = plain(email.split('@')[0] ?? '')
  if ((username.length >= 3 && text.includes(plain(username))) || (local.length >= 3 && text.includes(local))) return 'No uses tu usuario ni tu correo.'
  if (OBVIOUS.some(word => text.includes(word))) return 'Evita palabras obvias como «contraseña», «cinepolis» o «123456».'
  return null
}
