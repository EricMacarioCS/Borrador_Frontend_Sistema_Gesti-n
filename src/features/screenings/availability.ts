/**
 * Disponibilidad de salas para guiar al programar. Es solo una ayuda visual: el servidor vuelve a
 * revisar los traslapes al previsualizar y al crear.
 */
import type { Screening } from '@/domain/models'

const DAY = 1440

/** Minutos absolutos desde 1970 para comparar funciones que cruzan la medianoche. */
export function absoluteMinutes(date: string, time: string): number {
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  return Math.round(Date.UTC(y!, mo! - 1, d) / 60_000) + h! * 60 + mi!
}

export interface Clash {
  date: string
  time: string
  screening: Screening
}

export interface RoomAvailability {
  /** Combinaciones de fecha y horario en que la sala está libre. */
  free: number
  total: number
  clashes: Clash[]
}

/**
 * Revisa cada fecha y horario elegidos contra las funciones activas de la sala. La función nueva
 * ocupa la duración de la película más los minutos de limpieza, igual que en el planificador.
 */
export function roomAvailability(
  roomId: string, booked: Screening[], dates: string[], times: string[], durationMinutes: number, cleaningMinutes: number
): RoomAvailability {
  const busy = booked
    .filter(s => s.active && s.roomId === roomId)
    .map(s => {
      const start = absoluteMinutes(s.date, s.startTime)
      const end = absoluteMinutes(s.date, s.endTime) + (s.endsNextDay ? DAY : 0)
      return { start, end: end + cleaningMinutes, screening: s }
    })

  const clashes: Clash[] = []
  for (const date of dates) {
    for (const time of times) {
      const start = absoluteMinutes(date, time)
      const end = start + durationMinutes + cleaningMinutes
      const hit = busy.find(b => start < b.end && b.start < end)
      if (hit) clashes.push({ date, time, screening: hit.screening })
    }
  }
  const total = dates.length * times.length
  return { free: total - clashes.length, total, clashes }
}
