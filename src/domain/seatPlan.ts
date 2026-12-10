/** Planos de ejemplo por tipo de sala. El simulador los usa como plano por defecto y el alta de salas como punto de partida. */
import type { SeatTemplateRow } from './models'

/** Filas, columnas, columnas de pasillo (las que faltan en la BD) y filas preferentes, contadas desde el fondo. */
export const SEAT_SHAPES: Record<string, { rows: number; columns: number; aisles: number[]; premiumRows: number }> = {
  'traditional': { rows: 11, columns: 16, aisles: [4, 13], premiumRows: 0 },
  'junior': { rows: 8, columns: 12, aisles: [6], premiumRows: 0 },
  'macro-xe': { rows: 13, columns: 20, aisles: [5, 16], premiumRows: 3 },
  'imax': { rows: 14, columns: 22, aisles: [6, 17], premiumRows: 4 },
  '4dx': { rows: 8, columns: 12, aisles: [4, 9], premiumRows: 0 },
  'vip': { rows: 6, columns: 10, aisles: [3, 8], premiumRows: 6 }
}

/** Letra de la fila: A…Z, luego AA, AB… */
export const rowLabel = (index: number) => index < 26 ? String.fromCharCode(65 + index) : `A${String.fromCharCode(65 + index - 26)}`

/** Plano de ejemplo del tipo: la última fila lleva dos sillas de ruedas y un acompañante. */
export function samplePlan(type: string): SeatTemplateRow[] {
  const shape = SEAT_SHAPES[type] ?? SEAT_SHAPES.traditional!
  return Array.from({ length: shape.rows }, (_, r) => ({
    label: rowLabel(r),
    seats: Array.from({ length: shape.columns }, (_, c) => c + 1)
      .filter(column => !shape.aisles.includes(column))
      .map(column => ({
        column,
        kind: (r === shape.rows - 1 && (column === 1 || column === 2) ? 'accessible'
          : r === shape.rows - 1 && column === 3 ? 'companion'
            : r >= shape.rows - shape.premiumRows ? 'premium' : 'standard')
      }))
  }))
}
