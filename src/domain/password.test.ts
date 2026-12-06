import { describe, expect, it } from 'vitest'
import { passwordProblem } from './rules'

describe('passwordProblem', () => {
  const check = (password: string) => passwordProblem(password, 'carlos.martinez2', 'carlos.martinez2@cinepolis.test')

  it('acepta frases largas sin símbolos obligatorios', () => {
    expect(check('faro-luna-verde-27')).toBeNull()
    expect(check('mi gato duerme en la azotea')).toBeNull()
  })

  it('rechaza lo corto, lo repetido, lo obvio y el propio usuario', () => {
    expect(check('corta')).toMatch(/12 caracteres/)
    expect(check('aaaaaaaaaaaaaaa')).toMatch(/distintos/)
    expect(check('Cinépolis-2026!')).toMatch(/obvias/)
    expect(check('soy-carlos.martinez2-hoy')).toMatch(/usuario/)
  })
})
