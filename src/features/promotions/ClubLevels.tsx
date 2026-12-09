/**
 * Niveles del Club editados en su lugar, sin abrir ventanas. Los niveles forman una escalera de visitas por semestre:
 * solo se escribe dónde termina cada nivel y el siguiente empieza solo una visita después, así nunca quedan huecos.
 * Se guarda todo junto y antes se confirma, porque el porcentaje de puntos cambia para todos los socios.
 */
import { useMemo } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { RotateCcw, Save } from 'lucide-react'
import ActionButton, { actionStatus, DONE_PAUSE_MS } from '@/shared/ui/ActionButton'
import { keys, useClubLevels } from '@/app/queries'
import { useServices } from '@/app/services'
import { ladderProblem } from '@/domain/club'
import type { ClubLevel } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import { useDirtyGuard } from '@/shared/hooks/dirty'
import { numberValue, useSyncedState } from '@/shared/hooks/draft'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { ApiError } from '@/shared/lib/errors'
import { plural } from '@/shared/lib/text'

/** El primer nivel empieza en 0 y cada uno empieza una visita después de donde termina el anterior. */
function chain(levels: ClubLevel[]): ClubLevel[] {
  return levels.map((level, i) => ({ ...level, minVisits: i === 0 ? 0 : (levels[i - 1]!.maxVisits ?? 0) + 1, maxVisits: i === levels.length - 1 ? null : level.maxVisits }))
}

function describe(before: ClubLevel, after: ClubLevel): string[] {
  const lines: string[] = []
  if (before.name !== after.name) lines.push(`se llamará ${after.name}`)
  if (before.minVisits !== after.minVisits || before.maxVisits !== after.maxVisits) lines.push(`de ${after.minVisits} a ${after.maxVisits ?? 'más'} visitas (antes ${before.minVisits} a ${before.maxVisits ?? 'más'})`)
  if (before.pointsPercent !== after.pointsPercent) lines.push(`${after.pointsPercent} % en puntos (antes ${before.pointsPercent} %)`)
  if (before.benefits !== after.benefits) lines.push('beneficios nuevos')
  return lines
}

export default function ClubLevels() {
  const { promotions } = useServices()
  const queryClient = useQueryClient()
  const levels = useClubLevels()
  const saved = useMemo(() => [...(levels.data ?? [])].sort((a, b) => a.minVisits - b.minVisits), [levels.data])
  const [rows, setRows] = useSyncedState([saved], () => saved)
  const edit = (index: number, patch: Partial<ClubLevel>) => setRows(current => chain(current.map((row, i) => (i === index ? { ...row, ...patch } : row))))

  const changes = rows.map((row, i) => ({ row, lines: saved[i] ? describe(saved[i], row) : [] })).filter(c => c.lines.length)
  const dirty = changes.length > 0
  useDirtyGuard(dirty)
  const problem = rows.find(r => !(r.pointsPercent > 0 && r.pointsPercent <= 100)) ? 'El porcentaje de puntos va de más de 0 a 100.'
    : rows.find((r, i) => i < rows.length - 1 && (r.maxVisits === null || !Number.isInteger(r.maxVisits) || r.maxVisits < r.minVisits)) ? 'Cada nivel debe terminar en un número de visitas igual o mayor al que empieza.'
      : ladderProblem(rows)

  const save = useMutation({
    mutationFn: () => promotions.saveClubLevels(rows.map(r => ({ ...r, name: r.name.trim(), benefits: r.benefits.trim() }))),
    onSuccess: result => {
      toast('Niveles del Club guardados.')
      setTimeout(() => {
        queryClient.setQueryData(keys.clubLevels(), result)
        void queryClient.invalidateQueries({ queryKey: keys.activity() })
        save.reset()
      }, DONE_PAUSE_MS)
    },
    onError: async error => {
      // Alguien cambió los niveles por fuera (otra persona o directo en la base, como al corregir los acentos):
      // se cargan los actuales para no quedarse guardando sobre una versión vieja.
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
        save.reset()
        await levels.refetch()
        toast('Los niveles cambiaron mientras los editabas (por ejemplo, desde la base). Ya se cargaron los actuales: revisa y vuelve a hacer tu cambio.', 'info')
        return
      }
      toastError(error)
    }
  })

  async function confirmSave() {
    const ok = await confirmAction({
      title: 'Guardar niveles del Club',
      text: `${changes.map(c => `${c.row.name}: ${c.lines.join(', ')}.`).join(' ')} Aplica a todos los socios desde su próxima compra. ¿Seguro?`,
      confirmLabel: `Sí, guardar ${plural(changes.length, 'nivel', 'niveles')}`
    })
    if (ok) save.mutate()
  }

  async function undo() {
    if (await confirmAction({ title: 'Deshacer los cambios', text: 'Los niveles regresan a como están guardados.', confirmLabel: 'Deshacer' })) setRows(saved)
  }

  return (
    <StateView loading={levels.isPending} error={levels.error} skeleton="cards" empty={!rows.length} emptyTitle="Sin niveles" onRetry={() => void levels.refetch()}>
      {dirty && (
        <div className="pro-savebar" role="region" aria-label="Cambios sin guardar">
          <span className="pro-savebar-text">
            <strong>{plural(changes.length, 'nivel con cambios', 'niveles con cambios')}</strong>
            <small>{problem ?? 'Se guardan todos juntos.'}</small>
          </span>
          <button type="button" className="btn btn-secondary" onClick={() => void undo()}><RotateCcw size={16} /> Deshacer</button>
          <ActionButton tone="blue" label="Guardar" pendingLabel="Guardando" doneLabel="Guardado" icon={<Save size={17} />} status={actionStatus(save)} disabled={!!problem} onClick={() => void confirmSave()} />
        </div>
      )}
      <ol className="pro-ladder" aria-label="Niveles del Club, de menos a más visitas">
        {rows.map((level, i) => {
          const last = i === rows.length - 1
          const changed = changes.some(c => c.row.id === level.id)
          return (
            <li key={level.id} className={`panel pro-level${changed ? ' pro-level-changed' : ''}`}>
              <span className="pro-level-step" aria-hidden="true">{i + 1}</span>
              <input className="pro-level-name" value={level.name} aria-label={`Nombre del nivel ${i + 1}`} maxLength={50} onChange={e => edit(i, { name: e.target.value })} />
              <p className="pro-level-visits">
                De <strong>{level.minVisits}</strong> {last
                  ? <>visitas <strong>o más</strong></>
                  : <>a <input type="number" className="input pro-mini" min={level.minVisits} max={365} aria-label={`Visitas máximas de ${level.name}`}
                      value={numberValue(level.maxVisits ?? NaN)} onChange={e => edit(i, { maxVisits: Number.isNaN(e.target.valueAsNumber) ? null : e.target.valueAsNumber })} /> visitas</>}
                <small>por semestre</small>
              </p>
              <label className="pro-level-points">
                <input type="number" className="input pro-mini" min={0.5} max={100} step={0.5} aria-label={`Porcentaje de puntos de ${level.name}`}
                  value={numberValue(level.pointsPercent)} onChange={e => edit(i, { pointsPercent: e.target.valueAsNumber })} />
                <span>% de lo que gasta vuelve en puntos</span>
              </label>
              <textarea className="textarea pro-level-benefits" rows={3} maxLength={2000} aria-label={`Beneficios de ${level.name}`} placeholder="Beneficios del nivel"
                value={level.benefits} onChange={e => edit(i, { benefits: e.target.value })} />
            </li>
          )
        })}
      </ol>
      <p className="field-hint pro-hint">Solo escribe dónde termina cada nivel: el siguiente empieza en la visita que sigue. Las cuentas de los socios no se administran aquí.</p>
    </StateView>
  )
}
