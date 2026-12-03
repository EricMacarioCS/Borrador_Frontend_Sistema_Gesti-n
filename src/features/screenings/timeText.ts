/**
 * Lectura flexible de horas escritas a mano, para no depender del selector del navegador.
 * Acepta "2030", "20:30", "20.30", "830", "8:30 pm", "8p", "21" y devuelve "HH:MM" en 24 horas.
 */
const DAY = 24 * 60

export function parseTime(text: string): string | null {
  const clean = text.trim().toLowerCase().replace(/\s+/g, '').replace(/\./g, ':')
  const match = /^(\d{1,2})(?::?(\d{2}))?(a|am|a:m:|p|pm|p:m:)?$/.exec(clean)
  if (!match) return null
  let hours = Number(match[1])
  const minutes = match[2] === undefined ? 0 : Number(match[2])
  const suffix = match[3]?.[0]
  if (suffix) {
    if (hours < 1 || hours > 12) return null
    if (suffix === 'p' && hours < 12) hours += 12
    if (suffix === 'a' && hours === 12) hours = 0
  }
  if (hours > 23 || minutes > 59) return null
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

/** Suma minutos a una hora "HH:MM", dando la vuelta a la medianoche. */
export function shiftTime(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number)
  const total = (((h! * 60 + m! + minutes) % DAY) + DAY) % DAY
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}
