import { describe, expect, it } from 'vitest'
import { initialComplex, initialListComplex, rememberComplex, rememberListComplex } from './lastComplex'

const memory = () => {
  const data = new Map<string, string>()
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) }
}
const ids = ['1', '2', '3']

describe('complejo recordado en Funciones', () => {
  it('sin nada recordado empieza en el primero, y la dirección manda', () => {
    const storage = memory()
    expect(initialComplex(null, ids, storage)).toBe('1')
    expect(initialComplex('3', ids, storage)).toBe('3')
    expect(initialListComplex(ids, storage)).toBe('')
  })

  it('el complejo del calendario se conserva al pasar a agregar o copiar', () => {
    const storage = memory()
    rememberComplex('2', storage)
    expect(initialComplex(null, ids, storage)).toBe('2')
    expect(initialListComplex(ids, storage)).toBe('2')
  })

  it('«Todos» en la lista no le quita el complejo a las demás pestañas', () => {
    const storage = memory()
    rememberComplex('2', storage)
    rememberListComplex('', storage)
    expect(initialListComplex(ids, storage)).toBe('')
    expect(initialComplex(null, ids, storage)).toBe('2')
    // Volver a abrir el mismo complejo no cambia la lista; cambiar a otro sí.
    rememberComplex('2', storage)
    expect(initialListComplex(ids, storage)).toBe('')
    rememberComplex('3', storage)
    expect(initialListComplex(ids, storage)).toBe('3')
  })

  it('un complejo que la cuenta ya no ve no se usa', () => {
    const storage = memory()
    rememberComplex('9', storage)
    expect(initialComplex(null, ids, storage)).toBe('1')
    expect(initialListComplex(ids, storage)).toBe('')
  })
})
