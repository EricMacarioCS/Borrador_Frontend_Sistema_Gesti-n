import { describe, expect, it } from 'vitest'
import { parseTime, shiftTime } from './timeText'

describe('horas escritas a mano', () => {
  it('acepta las formas comunes en 24 horas', () => {
    expect(parseTime('20:30')).toBe('20:30')
    expect(parseTime('2030')).toBe('20:30')
    expect(parseTime('20.30')).toBe('20:30')
    expect(parseTime('830')).toBe('08:30')
    expect(parseTime('21')).toBe('21:00')
    expect(parseTime(' 9:05 ')).toBe('09:05')
    expect(parseTime('0:15')).toBe('00:15')
  })

  it('acepta a. m. y p. m.', () => {
    expect(parseTime('8:30 pm')).toBe('20:30')
    expect(parseTime('8p')).toBe('20:00')
    expect(parseTime('10:15 p. m.')).toBe('22:15')
    expect(parseTime('12am')).toBe('00:00')
    expect(parseTime('12 pm')).toBe('12:00')
    expect(parseTime('1:00 a. m.')).toBe('01:00')
  })

  it('rechaza lo que no es una hora', () => {
    expect(parseTime('')).toBeNull()
    expect(parseTime('25:00')).toBeNull()
    expect(parseTime('20:75')).toBeNull()
    expect(parseTime('13pm')).toBeNull()
    expect(parseTime('hola')).toBeNull()
  })

  it('suma minutos y da la vuelta a la medianoche', () => {
    expect(shiftTime('20:30', 5)).toBe('20:35')
    expect(shiftTime('23:55', 10)).toBe('00:05')
    expect(shiftTime('00:05', -15)).toBe('23:50')
  })
})
