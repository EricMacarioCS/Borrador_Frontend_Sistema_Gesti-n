/**
 * Semana de cartelera y horarios automáticos. En México los estrenos llegan en jueves, así que la
 * semana de cartelera va de jueves a miércoles.
 */
import { addDays, formatDate } from '@/shared/lib/datetime'

const THURSDAY = 4
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()

/** Jueves con que empieza la semana de cartelera que contiene la fecha. */
export function weekStart(date: string): string {
  return addDays(date, -((weekday(date) - THURSDAY + 7) % 7))
}

/** Los siete días de la semana de cartelera, de jueves a miércoles. */
export function weekDates(start: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(start, i))
}

export function weekLabel(start: string): string {
  return `${formatDate(start, 'short')} – ${formatDate(addDays(start, 6), 'short')}`
}

/** Letra del día para los botones: J V S D L M M. */
export const DAY_LETTERS = ['D', 'L', 'M', 'M', 'J', 'V', 'S']
export const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
export const dayLetter = (date: string) => DAY_LETTERS[weekday(date)]!
export const dayName = (date: string) => DAY_NAMES[weekday(date)]!
/** Sábado y domingo. */
export const isWeekend = (date: string) => [0, 6].includes(weekday(date))

const toMinutes = (time: string) => {
  const [h, m] = time.split(':').map(Number)
  return h! * 60 + m!
}
const toTime = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/**
 * Horarios seguidos en una misma sala: cada función empieza cuando termina la anterior más la
 * limpieza, redondeado a los siguientes cinco minutos. La última empieza a más tardar en `last`.
 */
export function fillTimes(first: string, last: string, durationMinutes: number, cleaningMinutes: number, round = 5): string[] {
  const times: string[] = []
  const end = toMinutes(last)
  let start = toMinutes(first)
  const gap = Math.max(1, durationMinutes + cleaningMinutes)
  while (start <= end && start < 24 * 60) {
    times.push(toTime(start))
    start = Math.ceil((start + gap) / round) * round
  }
  return times
}
