/**
 * Crear, editar o duplicar una promoción en un solo formulario corto. Lo que casi nunca cambia ya viene lleno
 * (empieza hoy, dura un mes, toda la cadena, todo público, «No es acumulable.») y la vigencia se elige con un clic.
 */
import { useId, type FormEvent } from 'react'
import { Check, Save } from 'lucide-react'
import ActionButton, { actionStatus, DONE_PAUSE_MS } from '@/shared/ui/ActionButton'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { keys, useClubLevels } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import { PROMOTION_LABELS } from '@/domain/labels'
import type { Promotion, PromotionInput, PromotionKind } from '@/domain/models'
import BaseDialog from '@/shared/ui/BaseDialog'
import MultiSelect from '@/shared/ui/MultiSelect'
import { useDraft } from '@/shared/hooks/draft'
import { toast, toastError } from '@/shared/hooks/feedback'
import { clone } from '@/shared/lib/clone'
import { addDays } from '@/shared/lib/datetime'

const kinds = Object.entries(PROMOTION_LABELS) as [PromotionKind, string][]
const durations = [{ label: '1 semana', days: 6 }, { label: '1 mes', days: 29 }, { label: '3 meses', days: 89 }, { label: 'Sin fin', days: null }]

export type PromotionDialogMode = { promotion: Promotion | null; copy?: boolean }

export default function PromotionDialog({ mode, onClose }: { mode: PromotionDialogMode | null; onClose: () => void }) {
  const store = useSession()
  const { promotions } = useServices()
  const levels = useClubLevels()
  const queryClient = useQueryClient()
  const id = useId()
  const open = !!mode
  const editing = mode?.promotion && !mode.copy ? mode.promotion : null

  const { draft: d, update, dirty, touched, setTouched } = useDraft<PromotionInput>(open, () => {
    const today = store.today()
    const base: PromotionInput = {
      name: '', kind: '2x1', description: '', restrictions: 'No es acumulable.', validFrom: today, validTo: addDays(today, 29),
      appliesToAll: true, complexIds: [], clubLevelId: null
    }
    if (!mode?.promotion) return base
    const { id: _i, version: _v, ...rest } = clone(mode.promotion)
    if (!mode.copy) return rest
    // Duplicar: misma promoción, empieza hoy y dura lo mismo que la original.
    const length = rest.validTo ? Math.max(0, Math.round((Date.parse(rest.validTo) - Date.parse(rest.validFrom)) / 86_400_000)) : null
    return { ...rest, name: `${rest.name} (copia)`, validFrom: today, validTo: length === null ? null : addDays(today, length) }
  })

  const problem = !d.name.trim() ? 'Escribe el nombre.'
    : !d.description.trim() ? 'Escribe qué ofrece la promoción.'
      : !d.restrictions.trim() ? 'Escribe las restricciones (por ejemplo, «No es acumulable.»).'
        : d.validTo && d.validTo < d.validFrom ? 'La vigencia termina antes de empezar.'
          : !d.appliesToAll && !d.complexIds.length ? 'Elige al menos un complejo.' : null

  const save = useMutation({
    mutationFn: () => {
      const input: PromotionInput = { ...d, name: d.name.trim(), complexIds: d.appliesToAll ? [] : d.complexIds, validTo: d.validTo || null }
      return editing ? promotions.update(editing.id, { ...input, version: editing.version }) : promotions.create(input)
    },
    onSuccess: saved => {
      void queryClient.invalidateQueries({ queryKey: keys.promotions() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(`${saved.name} se guardó.`)
      setTimeout(() => { onClose(); save.reset() }, DONE_PAUSE_MS)
    },
    onError: toastError
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (!problem) save.mutate()
  }

  const activeDuration = durations.find(x => (x.days === null ? d.validTo === null : d.validTo === addDays(d.validFrom, x.days)))
  const complexOptions = store.complexes.map(c => ({ value: c.id, label: c.name, group: c.cityName }))
  const title = editing ? `Editar ${editing.name}` : mode?.copy ? 'Duplicar promoción' : 'Nueva promoción'

  return (
    <BaseDialog open={open} label={title} eyebrow="Promociones" size="large" dirty={dirty} onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <ActionButton type="submit" form={`${id}-form`} label="Guardar" pendingLabel="Guardando" doneLabel="Guardado" icon={<Save size={17} />} status={actionStatus(save)} />
      </>}>
      <form id={`${id}-form`} className="form-grid pro-form" noValidate onSubmit={submit}>
        <div className="field full">
          <label htmlFor={`${id}-name`}>Nombre</label>
          <input id={`${id}-name`} value={d.name} onChange={e => update({ name: e.target.value })} className="input" maxLength={150} placeholder="Por ejemplo, 2×1 los martes" />
        </div>

        <fieldset className="full pro-fieldset">
          <legend>Tipo</legend>
          <div className="pro-segments" role="radiogroup" aria-label="Tipo">
            {kinds.map(([value, label]) => (
              <button key={value} type="button" role="radio" aria-checked={d.kind === value} className="pro-segment" onClick={() => update({ kind: value })}>{d.kind === value && <Check size={14} aria-hidden="true" />}{label}</button>
            ))}
          </div>
        </fieldset>

        <div className="field full">
          <label htmlFor={`${id}-description`}>Qué ofrece</label>
          <textarea id={`${id}-description`} value={d.description} onChange={e => update({ description: e.target.value })} className="textarea" rows={2} maxLength={2000} placeholder="Dos boletos al precio de uno en salas tradicionales." />
        </div>

        <fieldset className="full pro-fieldset">
          <legend>Vigencia</legend>
          <div className="pro-dates">
            <div className="field">
              <label htmlFor={`${id}-from`}>Desde</label>
              <input id={`${id}-from`} value={d.validFrom} className="input" type="date"
                onChange={e => update({ validFrom: e.target.value, validTo: activeDuration && activeDuration.days !== null ? addDays(e.target.value, activeDuration.days) : d.validTo })} />
            </div>
            <div className="field">
              <label htmlFor={`${id}-to`}>Hasta</label>
              <input id={`${id}-to`} value={d.validTo ?? ''} onChange={e => update({ validTo: e.target.value || null })} className="input" type="date" min={d.validFrom} />
            </div>
            <div className="pro-segments pro-segments-small" role="group" aria-label="Duración rápida">
              {durations.map(x => (
                <button key={x.label} type="button" aria-pressed={activeDuration === x} className="pro-segment"
                  onClick={() => update({ validTo: x.days === null ? null : addDays(d.validFrom, x.days) })}>{activeDuration === x && <Check size={13} aria-hidden="true" />}{x.label}</button>
              ))}
            </div>
          </div>
        </fieldset>

        <fieldset className="full pro-fieldset">
          <legend>Dónde y para quién</legend>
          <div className="pro-dates">
            <div className="pro-segments" role="radiogroup" aria-label="Dónde">
              <button type="button" role="radio" aria-checked={d.appliesToAll} className="pro-segment" onClick={() => update({ appliesToAll: true })}>{d.appliesToAll && <Check size={14} aria-hidden="true" />}Toda la cadena</button>
              <button type="button" role="radio" aria-checked={!d.appliesToAll} className="pro-segment" onClick={() => update({ appliesToAll: false })}>{!d.appliesToAll && <Check size={14} aria-hidden="true" />}Algunos complejos</button>
            </div>
            <select aria-label="Para quién" value={d.clubLevelId ?? ''} onChange={e => update({ clubLevelId: e.target.value || null })} className="select">
              <option value="">Todo el público</option>
              {levels.data?.map(level => <option key={level.id} value={level.id}>Solo socios {level.name}</option>)}
            </select>
          </div>
          {!d.appliesToAll && <MultiSelect value={d.complexIds} onChange={complexIds => update({ complexIds })} label="Complejos" options={complexOptions} placeholder="Elige los complejos" />}
        </fieldset>

        <div className="field full">
          <label htmlFor={`${id}-restrictions`}>Restricciones</label>
          <textarea id={`${id}-restrictions`} value={d.restrictions} onChange={e => update({ restrictions: e.target.value })} className="textarea" rows={2} maxLength={2000} />
          <p className="field-hint">Se publican tal cual en el sitio web.</p>
        </div>

        {touched && problem && <p className="notice danger full" role="alert">{problem}</p>}
      </form>
    </BaseDialog>
  )
}
