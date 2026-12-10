import { describe, expect, it } from 'vitest'
import type { Product } from '@/domain/models'
import { findProducts } from './ProductFinder'

const product = (id: string, name: string, category: string, apiId = '1'): Product => ({
  id, version: 1, apiId, name, description: '', imageUrl: null, category: { id: category, name: category === 'a' ? 'Alimentos' : 'Combos' },
  structure: 'simple', rules: [], complexCount: 0
})
const all = [product('1', 'Salchipapas', 'a', '0000000122'), product('2', 'Combo Clásico', 'c'), product('3', 'Hot dog clásico', 'a')]

describe('buscar productos para el menú', () => {
  it('sin búsqueda muestra todos por nombre; con categoría, solo esa', () => {
    expect(findProducts(all, '', null).map(p => p.name)).toEqual(['Combo Clásico', 'Hot dog clásico', 'Salchipapas'])
    expect(findProducts(all, '', 'c').map(p => p.name)).toEqual(['Combo Clásico'])
  })

  it('busca sin acentos ni mayúsculas, con todas las palabras, también por categoría o ID de Vista', () => {
    expect(findProducts(all, 'clasico', null).map(p => p.name)).toEqual(['Combo Clásico', 'Hot dog clásico'])
    expect(findProducts(all, 'clasico alimentos', null).map(p => p.name)).toEqual(['Hot dog clásico'])
    expect(findProducts(all, 'SALCHI', null).map(p => p.name)).toEqual(['Salchipapas'])
    expect(findProducts(all, '122', null).map(p => p.name)).toEqual(['Salchipapas'])
    expect(findProducts(all, 'salchi', 'c')).toEqual([])
  })

  it('primero los que se llaman así; las marcas (®) y apóstrofos no estorban', () => {
    const drinks = [product('4', 'Combo ICEE® Pal Jumbo', 'c'), product('5', 'ICEE®', 'c'), product('6', "Hershey's® Cookies And Cream", 'a')]
    expect(findProducts(drinks, 'icee', null).map(p => p.name)).toEqual(['ICEE®', 'Combo ICEE® Pal Jumbo'])
    expect(findProducts(drinks, 'hersheys', null).map(p => p.name)).toEqual(["Hershey's® Cookies And Cream"])
    // Por categoría coincide, pero después de los que lo tienen en el nombre.
    expect(findProducts([...all, product('7', 'Nachos', 'a')], 'alimentos', null).map(p => p.name)).toEqual(['Hot dog clásico', 'Nachos', 'Salchipapas'])
  })
})
