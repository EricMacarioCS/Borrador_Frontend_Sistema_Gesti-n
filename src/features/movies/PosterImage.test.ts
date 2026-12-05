import { describe, expect, it } from 'vitest'
import { fitFor } from './PosterImage'

describe('ajuste de pósters', () => {
  it('escala las imágenes casi 2:3 para llenar el recuadro', () => {
    expect(fitFor(780, 1170, 2 / 3)).toBe('cover') // 2:3 exacto
    expect(fitFor(270, 400, 2 / 3)).toBe('cover') // 27×40, la causa de la línea gris
    expect(fitFor(500, 800, 2 / 3)).toBe('cover') // un poco más angosto
  })

  it('muestra completas las que son muy distintas', () => {
    expect(fitFor(1280, 720, 2 / 3)).toBe('contain') // horizontal
    expect(fitFor(500, 500, 2 / 3)).toBe('contain') // cuadrada
  })

  it('para recuadros horizontales usa su propia proporción', () => {
    expect(fitFor(1280, 720, 16 / 9)).toBe('cover')
    expect(fitFor(780, 1170, 16 / 9)).toBe('contain')
  })
})
