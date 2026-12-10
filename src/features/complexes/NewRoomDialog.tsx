/**
 * Alta de una sala. Nace con su plano: la BD exige capacidad mayor que cero y una sala sin asientos
 * no se podría programar. El plano parte del ejemplo de su tipo de sala.
 */
import { useId, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { RotateCcw } from 'lucide-react'
import SeatPlanEditor, { capacityOf, planOf, type SeatPlan } from './SeatPlanEditor'
import { keys } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { Complex, Room } from '@/domain/models'
import { samplePlan } from '@/domain/seatPlan'
import BaseDialog from '@/shared/ui/BaseDialog'
import { toast, toastError } from '@/shared/hooks/feedback'

interface Draft { number: string; name: string; type: string; projections: string[] }

const sample = (type: string): SeatPlan => planOf(samplePlan(type))
const samePlan = (a: SeatPlan, b: SeatPlan) => a.columns === b.columns && JSON.stringify(a.rows) === JSON.stringify(b.rows)

export default function NewRoomDialog({ complex, rooms, open, onClose }: { complex: Complex; rooms: Room[]; open: boolean; onClose: () => void }) {
  const id = useId()
  const store = useSession()
  const { complexes } = useServices()
  const queryClient = useQueryClient()
  const nextNumber = Math.max(0, ...rooms.map(r => r.number)) + 1
  const initial = (): Draft => ({
    number: String(nextNumber), name: '', type: store.reference?.roomTypes[0]?.code ?? 'traditional',
    projections: store.reference?.projections.slice(0, 1).map(p => p.code) ?? []
  })
  const [draft, setDraft] = useState<Draft>(initial)
  const [plan, setPlan] = useState<SeatPlan>(() => sample(draft.type))
  const [wasOpen, setWasOpen] = useState(open)
  // Cada vez que se abre empieza limpio, con el siguiente número libre.
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) { const next = initial(); setDraft(next); setPlan(sample(next.type)) }
  }
  const set = (patch: Partial<Draft>) => setDraft(current => ({ ...current, ...patch }))
  const isSample = samePlan(plan, sample(draft.type))
  const typeName = store.reference?.roomTypes.find(t => t.code === draft.type)?.name ?? 'la sala'

  function changeType(type: string) {
    // Si el plano sigue siendo el de ejemplo, cambia con el tipo; si ya lo dibujaron, se respeta.
    if (isSample) setPlan(sample(type))
    set({ type })
  }

  const number = Number(draft.number)
  const capacity = capacityOf(plan.rows)
  const problem =
    !Number.isInteger(number) || number < 1 || number > 999 ? 'El número de sala va de 1 a 999.'
      : rooms.some(r => r.number === number) ? `El complejo ya tiene una sala ${number}.`
        : !draft.projections.length ? 'Elige al menos una proyección.'
          : !capacity ? 'El plano necesita al menos un asiento.'
            : null

  const create = useMutation({
    mutationFn: () => complexes.createRoom({
      complexId: complex.id, number, name: draft.name.trim(), type: draft.type, projections: draft.projections, rows: plan.rows
    }),
    onSuccess: async room => {
      void queryClient.invalidateQueries({ queryKey: keys.rooms(room.complexId) })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      await store.loadReference()
      toast(`Sala ${room.number} agregada con ${room.capacity} asientos.`)
      onClose()
    },
    onError: toastError
  })

  return (
    <BaseDialog open={open} label="Agregar sala" eyebrow={complex.name} size="wide" dirty onClose={onClose}
      footer={<>
        {problem && <p className="field-error new-room-problem" role="status">{problem}</p>}
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <button type="submit" form={`${id}-form`} className="btn btn-primary" disabled={!!problem || create.isPending}>Agregar sala</button>
      </>}>
      <form id={`${id}-form`} className="new-room" noValidate onSubmit={e => { e.preventDefault(); if (!problem) create.mutate() }}>
        <h3 className="form-section">Datos de la sala</h3>
        <div className="new-room-fields">
          <div className="field">
            <label htmlFor={`${id}-number`}>Número</label>
            <input id={`${id}-number`} value={draft.number} onChange={e => set({ number: e.target.value.replace(/\D/g, '') })} className="input" inputMode="numeric" maxLength={3} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-name`}>Nombre</label>
            <input id={`${id}-name`} value={draft.name} onChange={e => set({ name: e.target.value })} className="input" maxLength={50}
              placeholder={Number.isInteger(number) && number > 0 ? `Sala ${number}` : 'Sala'} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-type`}>Tipo de sala</label>
            <select id={`${id}-type`} value={draft.type} onChange={e => changeType(e.target.value)} className="select">
              {store.reference?.roomTypes.map(t => <option key={t.code} value={t.code}>{t.name}</option>)}
            </select>
          </div>
          <fieldset className="field">
            <legend className="field-label">Proyecciones</legend>
            <span className="projections">
              {store.reference?.projections.map(p => (
                <label key={p.code} className="check">
                  <input type="checkbox" checked={draft.projections.includes(p.code)}
                    onChange={e => set({ projections: e.target.checked ? [...draft.projections, p.code] : draft.projections.filter(code => code !== p.code) })} /> {p.name}
                </label>
              ))}
            </span>
          </fieldset>
        </div>
        <div className="new-room-plan-head">
          <h3 className="form-section">Plano de asientos</h3>
          {!isSample && (
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setPlan(sample(draft.type))}>
              <RotateCcw size={14} /> Volver al ejemplo de {typeName}
            </button>
          )}
        </div>
        <SeatPlanEditor plan={plan} onChange={setPlan}
          hint={`Parte del plano típico de una sala ${typeName}. Ajusta filas y columnas y marca pasillos o butacas especiales; después se puede cambiar desde «Plano».`} />
      </form>
    </BaseDialog>
  )
}
