import { Save } from 'lucide-react'
import { useId, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { keys } from '@/app/queries'
import { useServices } from '@/app/services'
import type { TicketType } from '@/domain/models'
import BaseDialog from '@/shared/ui/BaseDialog'
import ActionButton, { actionStatus, DONE_PAUSE_MS } from '@/shared/ui/ActionButton'
import MoneyInput from '@/shared/ui/MoneyInput'
import { useDraft } from '@/shared/hooks/draft'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { formatMoney } from '@/shared/lib/money'

export default function TicketTypeDialog({ open, type, onClose }: { open: boolean; type: TicketType | null; onClose: () => void }) {
  const { prices } = useServices()
  const queryClient = useQueryClient()
  const id = useId()
  const { draft, update, dirty } = useDraft(open, () => ({
    name: type?.name ?? '', description: type?.description ?? '', isPromotional: type?.isPromotional ?? false,
    fixed: type?.fixedPriceCents != null, fixedPriceCents: type?.fixedPriceCents ?? null
  }))
  const valid = Boolean(draft.name.trim()) && (!draft.fixed || (draft.fixedPriceCents ?? 0) > 0)

  const save = useMutation({
    mutationFn: () => prices.saveTicketType({
      id: type?.id ?? null, version: type?.version ?? 0, name: draft.name.trim(), description: draft.description.trim(),
      isPromotional: draft.isPromotional, fixedPriceCents: draft.fixed ? draft.fixedPriceCents : null
    }),
    onSuccess: saved => {
      void queryClient.invalidateQueries({ queryKey: keys.ticketTypes() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(`Tipo de boleto ${saved.name} guardado.`)
      setTimeout(() => { onClose(); save.reset() }, DONE_PAUSE_MS)
    },
    onError: toastError
  })

  /** Los tipos de boleto son de toda la cadena: antes de guardar se explica qué cambia en los complejos. */
  function consequence(): string | null {
    const wasFixed = type?.fixedPriceCents != null
    if (!type) return draft.fixed
      ? `Costará ${formatMoney(draft.fixedPriceCents ?? 0)} en todos los complejos. Ojo: el sitio solo lo ofrece donde el complejo tenga una fila de tarifa para este boleto (de ahí sale el cargo en línea).`
      : 'Aparecerá como columna nueva en la tarifa de cada complejo, sin precio: no se podrá vender hasta que cada complejo lo capture.'
    if (!wasFixed && draft.fixed) return `Dejará de usar la tarifa de cada complejo y costará ${formatMoney(draft.fixedPriceCents ?? 0)} en todos. Dejará de aparecer en la tarifa de cada complejo; sus filas se conservan porque de ahí sale el cargo en línea.`
    if (wasFixed && !draft.fixed) return 'Dejará de tener precio fijo. No se podrá vender en un complejo hasta que su tarifa tenga precio para este boleto.'
    if (wasFixed && draft.fixed && draft.fixedPriceCents !== type.fixedPriceCents) return `El precio fijo cambia de ${formatMoney(type.fixedPriceCents!)} a ${formatMoney(draft.fixedPriceCents ?? 0)} en todos los complejos.`
    if (draft.name.trim() !== type.name) return `Se renombra de «${type.name}» a «${draft.name.trim()}» en todos los complejos y en el sitio.`
    return null
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!valid) return
    const text = consequence()
    if (text && !await confirmAction({ title: type ? `Cambiar ${type.name}` : `Crear ${draft.name.trim()}`, text: `${text} ¿Quieres continuar?`, confirmLabel: type ? 'Sí, guardar' : 'Sí, crear' })) return
    save.mutate()
  }

  return (
    <BaseDialog open={open} label={type ? `Editar ${type.name}` : 'Nuevo tipo de boleto'} eyebrow="Tarifas" size="small" dirty={dirty} onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <ActionButton type="submit" form={`${id}-form`} label="Guardar" pendingLabel="Guardando" doneLabel="Guardado" icon={<Save size={17} />} status={actionStatus(save)} disabled={!valid} />
      </>}>
      <form id={`${id}-form`} className="form-grid" noValidate onSubmit={event => void submit(event)}>
        <div className="field full">
          <label htmlFor={`${id}-name`}>Nombre *</label>
          <input id={`${id}-name`} value={draft.name} onChange={e => update({ name: e.target.value })} className="input" maxLength={60} />
        </div>
        <div className="field full">
          <label htmlFor={`${id}-description`}>Descripción</label>
          <input id={`${id}-description`} value={draft.description} onChange={e => update({ description: e.target.value })} className="input" maxLength={200} placeholder="Ej. De 3 a 11 años" />
        </div>
        <label className="check full"><input checked={draft.isPromotional} onChange={e => update({ isPromotional: e.target.checked })} type="checkbox" /> Es promocional</label>
        <label className="check full"><input checked={draft.fixed} onChange={e => update({ fixed: e.target.checked })} type="checkbox" /> Precio fijo en todos los complejos (no usa la tarifa)</label>
        <p className="field-hint full">{draft.fixed ? 'Por ejemplo, funciones especiales con el mismo precio en toda la cadena.' : 'El precio lo define cada complejo en su tarifa, según la sala y la proyección.'}</p>
        {draft.fixed && (
          <div className="field full">
            <label htmlFor={`${id}-fixed`}>Precio fijo *</label>
            <MoneyInput id={`${id}-fixed`} value={draft.fixedPriceCents} onChange={fixedPriceCents => update({ fixedPriceCents })} />
          </div>
        )}
      </form>
    </BaseDialog>
  )
}
