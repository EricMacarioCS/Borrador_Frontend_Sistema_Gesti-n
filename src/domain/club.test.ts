import { describe, expect, it } from 'vitest'
import { ladderProblem } from './club'

const fan = { name: 'Fan', minVisits: 0, maxVisits: 3 }
const fanatico = { name: 'Fanático', minVisits: 4, maxVisits: 9 }
const super_ = { name: 'Súper', minVisits: 10, maxVisits: null }

describe('ladderProblem', () => {
  it('acepta una escalera continua, sin importar el orden', () => {
    expect(ladderProblem([super_, fan, fanatico])).toBeNull()
  })
  it('detecta huecos y niveles encimados', () => {
    expect(ladderProblem([fan, { ...fanatico, minVisits: 5 }, super_])).toMatch(/debe empezar en 4/)
    expect(ladderProblem([fan, { ...fanatico, minVisits: 3 }, super_])).toMatch(/debe empezar en 4/)
  })
  it('solo el último queda sin límite y el primero empieza en 0', () => {
    expect(ladderProblem([fan, fanatico, { ...super_, maxVisits: 20 }])).toMatch(/sin límite/)
    expect(ladderProblem([{ ...fan, minVisits: 1 }, fanatico, super_])).toMatch(/empezar en 0/)
  })
  it('pide nombres distintos', () => {
    expect(ladderProblem([fan, { ...fanatico, name: 'fan' }, super_])).toMatch(/mismo nombre/)
  })
})
