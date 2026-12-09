/**
 * Puesto y lo que puede hacer en el sistema. Solo los puestos de mando tienen permisos; si el puesto ya tiene cuentas,
 * cambiar sus permisos pide confirmación porque cambia lo que esas personas pueden hacer.
 */
import { useId, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Save } from 'lucide-react'
import { keys } from '@/app/queries'
import { useServices } from '@/app/services'
import { PERMISSION_LABELS } from '@/domain/labels'
import type { Permission, Role } from '@/domain/models'
import BaseDialog from '@/shared/ui/BaseDialog'
import ActionButton, { actionStatus, DONE_PAUSE_MS } from '@/shared/ui/ActionButton'
import { useDraft } from '@/shared/hooks/draft'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'

const ALL = Object.keys(PERMISSION_LABELS) as Permission[]

export default function RoleDialog({ open, role, accounts, onClose }: { open: boolean; role: Role | null; accounts: number; onClose: () => void }) {
  const { employees } = useServices()
  const queryClient = useQueryClient()
  const id = useId()
  const { draft: d, update, dirty } = useDraft(open, () => ({
    name: role?.name ?? '', isManager: role?.isManager ?? false, responsibilities: role?.responsibilities ?? '', area: role?.area ?? '',
    permissions: [...(role?.permissions ?? [])]
  }))

  const save = useMutation({
    mutationFn: () => employees.saveRole({
      id: role?.id ?? null, version: role?.version ?? 0, ...d, name: d.name.trim(), permissions: d.isManager ? ALL.filter(p => d.permissions.includes(p)) : []
    }),
    onSuccess: saved => {
      void queryClient.invalidateQueries({ queryKey: keys.roles() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(`Puesto ${saved.name} guardado.`)
      setTimeout(() => { onClose(); save.reset() }, DONE_PAUSE_MS)
    },
    onError: toastError
  })

  const toggle = (p: Permission) => update({ permissions: d.permissions.includes(p) ? d.permissions.filter(x => x !== p) : [...d.permissions, p] })
  const before = role?.permissions ?? []
  const added = d.isManager ? d.permissions.filter(p => !before.includes(p)) : []
  const removed = before.filter(p => !d.isManager || !d.permissions.includes(p))

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!d.name.trim()) return
    if (role && accounts > 0 && (added.length || removed.length)) {
      const list = (items: Permission[]) => items.map(p => PERMISSION_LABELS[p]).join(', ')
      const ok = await confirmAction({
        title: 'Cambiar permisos',
        text: `Cambia lo que pueden hacer ${accounts} ${accounts === 1 ? 'cuenta' : 'cuentas'} con el puesto ${role.name}.` +
          (added.length ? ` Ahora podrán: ${list(added)}.` : '') + (removed.length ? ` Ya no podrán: ${list(removed)}.` : '') + ' ¿Seguro?',
        confirmLabel: 'Sí, cambiar', danger: removed.length > 0
      })
      if (!ok) return
    }
    save.mutate()
  }

  return (
    <BaseDialog open={open} label={role ? `Editar ${role.name}` : 'Nuevo puesto'} eyebrow="Puestos" size="medium" dirty={dirty} onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <ActionButton type="submit" form={`${id}-form`} label="Guardar" pendingLabel="Guardando" doneLabel="Guardado" icon={<Save size={17} />} status={actionStatus(save)} disabled={!d.name.trim()} />
      </>}>
      <form id={`${id}-form`} className="form-grid emp-form" noValidate onSubmit={e => void submit(e)}>
        <div className="field"><label htmlFor={`${id}-name`}>Nombre del puesto</label><input id={`${id}-name`} value={d.name} onChange={e => update({ name: e.target.value })} className="input" maxLength={80} /></div>
        <div className="field"><label htmlFor={`${id}-area`}>Área</label><input id={`${id}-area`} value={d.area} onChange={e => update({ area: e.target.value })} className="input" maxLength={80} placeholder="Ej. Dulcería" /></div>
        <div className="field full"><label htmlFor={`${id}-resp`}>Responsabilidades</label><textarea id={`${id}-resp`} value={d.responsibilities} onChange={e => update({ responsibilities: e.target.value })} className="textarea" rows={2} maxLength={1000} /></div>

        <fieldset className="full emp-fieldset">
          <legend>¿Tendrá usuario para entrar a este sistema de gestión?</legend>
          <div className="chips" role="radiogroup" aria-label="Tipo de puesto">
            <button type="button" role="radio" aria-checked={d.isManager} className="chip" onClick={() => update({ isManager: true })}>{d.isManager && <Check size={14} aria-hidden="true" />}Sí, tendrá usuario (puesto de mando)</button>
            <button type="button" role="radio" aria-checked={!d.isManager} className="chip" onClick={() => update({ isManager: false })}>{!d.isManager && <Check size={14} aria-hidden="true" />}No, solo queda registrado como personal</button>
          </div>
        </fieldset>

        {d.isManager && (
          <fieldset className="full emp-fieldset">
            <legend>Qué puede hacer</legend>
            <div className="chips" role="group" aria-label="Permisos">
              {ALL.map(p => (
                <button key={p} type="button" aria-pressed={d.permissions.includes(p)} className="chip" onClick={() => toggle(p)}>
                  {d.permissions.includes(p) && <Check size={14} aria-hidden="true" />}{PERMISSION_LABELS[p]}
                </button>
              ))}
            </div>
            <p className="field-hint">Una cuenta de complejo solo cambia lo de su complejo, aunque tenga el permiso.</p>
          </fieldset>
        )}
      </form>
    </BaseDialog>
  )
}
