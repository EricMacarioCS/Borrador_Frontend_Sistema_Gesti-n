import { describe, expect, it } from 'vitest'
import { isSafeLink } from './rules'

describe('isSafeLink', () => {
  it('acepta rutas del sitio y direcciones https', () => {
    expect(isSafeLink('/promociones')).toBe(true)
    expect(isSafeLink('/banners/martes-2x1.jpg')).toBe(true)
    expect(isSafeLink('https://cdn.cinepolis.com/banner.jpg')).toBe(true)
  })

  it('rechaza lo que podría llevar fuera del sitio o ejecutar código', () => {
    expect(isSafeLink('')).toBe(false)
    expect(isSafeLink('//otro-sitio.com')).toBe(false)
    expect(isSafeLink('http://cinepolis.com')).toBe(false)
    expect(isSafeLink('javascript:alert(1)')).toBe(false)
    expect(isSafeLink('https://')).toBe(false)
    expect(isSafeLink('/con espacio')).toBe(false)
    expect(isSafeLink('promociones')).toBe(false)
  })
})
