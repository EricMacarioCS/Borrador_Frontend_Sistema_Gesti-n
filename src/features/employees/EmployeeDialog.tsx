/**
 * Registrar o editar a una persona en un solo formulario corto. Lo de siempre ya viene lleno (su complejo, hoy como
 * contratación, activo). Dar de baja pide confirmación porque también le quita el acceso al sistema.
 */
import { useId, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, KeyRound, Save, ShieldCheck, ShieldOff, UserPlus } from 'lucide-react'
import { accessProblem } from './access'
import type { useAccountActions } from './useAccountActions'
import { keys, useEmployees, useRoles } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import { EMPLOYEE_STATUS_LABELS } from '@/domain/labels'
import type { Employee, EmployeeStatus } from '@/domain/models'
import BaseDialog from '@/shared/ui/BaseDialog'
import MoneyInput from '@/shared/ui/MoneyInput'
import ActionButton, { actionStatus, DONE_PAUSE_MS } from '@/shared/ui/ActionButton'
import { useDraft } from '@/shared/hooks/draft'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { addDays, formatDateTime } from '@/shared/lib/datetime'

interface Draft {
  firstName: string; lastName: string; secondLastName: string; email: string; phone: string; birthDate: string; hiredOn: string
  salaryCents: number | null; status: EmployeeStatus; complexId: string; roleId: string
}
const STATUSES = Object.entries(EMPLOYEE_STATUS_LABELS) as [EmployeeStatus, string][]

interface Props {
  open: boolean
  employee: Employee | null
  access: ReturnType<typeof useAccountActions>
  canTouchAccount: boolean
  onClose: () => void
}

export default function EmployeeDialog({ open, employee: initial, access, canTouchAccount, onClose }: Props) {
  const store = useSession()
  const { employees } = useServices()
  const list = useEmployees()
  const roles = useRoles()
  const queryClient = useQueryClient()
  const id = useId()
  // La versión más reciente (por ejemplo, después de darle acceso desde esta misma ventana).
  const employee = initial ? list.data?.find(e => e.id === initial.id) ?? initial : null

  const { draft: d, update, dirty, touched, setTouched } = useDraft<Draft>(open, () => employee
    ? { firstName: employee.firstName, lastName: employee.lastName, secondLastName: employee.secondLastName ?? '', email: employee.email ?? '', phone: employee.phone ?? '',
        birthDate: employee.birthDate, hiredOn: employee.hiredOn, salaryCents: employee.salaryCents, status: employee.status, complexId: employee.complexId, roleId: employee.roleId }
    : { firstName: '', lastName: '', secondLastName: '', email: '', phone: '', birthDate: '', hiredOn: store.today(), salaryCents: null, status: 'active',
        complexId: store.complexes[0]?.id ?? '', roleId: roles.data?.find(r => !r.isManager)?.id ?? roles.data?.[0]?.id ?? '' })

  const errors = {
    name: d.firstName.trim() && d.lastName.trim() ? null : 'Escribe el nombre y el apellido paterno.',
    email: !d.email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim()) ? null : 'Escribe un correo válido.',
    phone: !d.phone.trim() || /^\d{10}$/.test(d.phone.trim()) ? null : 'El teléfono tiene 10 dígitos.',
    birth: d.birthDate && d.birthDate <= addDays(d.hiredOn || store.today(), -16 * 365) ? null : 'Debe tener al menos 16 años al contratarse.',
    salary: d.salaryCents !== null && d.salaryCents > 0 ? null : 'Escribe el salario mensual.',
    assignment: d.complexId && d.roleId ? null : 'Elige el complejo y el puesto.'
  }
  const firstError = Object.values(errors).find(Boolean) ?? null
  const role = roles.data?.find(r => r.id === d.roleId)
  const loses = !!employee?.account?.active && (d.status !== 'active' || !role?.isManager)

  const save = useMutation({
    mutationFn: () => {
      const input = {
        firstName: d.firstName.trim(), lastName: d.lastName.trim(), secondLastName: d.secondLastName.trim() || null, email: d.email.trim().toLowerCase() || null,
        phone: d.phone.trim() || null, birthDate: d.birthDate, hiredOn: d.hiredOn, salaryCents: d.salaryCents!, status: d.status, complexId: d.complexId, roleId: d.roleId
      }
      return employee ? employees.update(employee.id, { ...input, version: employee.version }) : employees.create(input)
    },
    onSuccess: saved => {
      void queryClient.invalidateQueries({ queryKey: keys.employees() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(`${saved.firstName} ${saved.lastName} se guardó.`)
      setTimeout(() => { onClose(); save.reset() }, DONE_PAUSE_MS)
    },
    onError: toastError
  })

  async function submit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (firstError) return
    if (employee && d.status === 'inactive' && employee.status !== 'inactive') {
      const ok = await confirmAction({
        title: 'Dar de baja',
        text: `${d.firstName} ${d.lastName} queda como baja${employee.account?.active ? ' y pierde el acceso al sistema' : ''}. Su historial no se borra. ¿Seguro?`,
        confirmLabel: 'Sí, dar de baja', danger: true
      })
      if (!ok) return
    } else if (loses) {
      const ok = await confirmAction({
        title: 'Pierde el acceso',
        text: `Con este cambio, ${d.firstName} ${d.lastName} ya no podrá entrar al sistema. ¿Seguro?`,
        confirmLabel: 'Sí, guardar', danger: true
      })
      if (!ok) return
    }
    save.mutate()
  }

  const problem = employee ? accessProblem(employee, roles.data?.find(r => r.id === employee.roleId), store.session.permissions) : null

  return (
    <BaseDialog open={open} label={employee ? `${employee.firstName} ${employee.lastName}` : 'Registrar empleado'} eyebrow={employee ? 'Editar empleado' : 'Personal'} size="large" dirty={dirty} onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <ActionButton type="submit" form={`${id}-form`} label="Guardar" pendingLabel="Guardando" doneLabel="Guardado" icon={<Save size={17} />} status={actionStatus(save)} />
      </>}>
      <form id={`${id}-form`} className="form-grid emp-form" noValidate onSubmit={e => void submit(e)}>
        <div className="field"><label htmlFor={`${id}-first`}>Nombre</label><input id={`${id}-first`} value={d.firstName} onChange={e => update({ firstName: e.target.value })} className="input" maxLength={60} autoComplete="off" /></div>
        <div className="field"><label htmlFor={`${id}-last`}>Apellido paterno</label><input id={`${id}-last`} value={d.lastName} onChange={e => update({ lastName: e.target.value })} className="input" maxLength={60} autoComplete="off" /></div>
        <div className="field"><label htmlFor={`${id}-second`}>Apellido materno <small>(opcional)</small></label><input id={`${id}-second`} value={d.secondLastName} onChange={e => update({ secondLastName: e.target.value })} className="input" maxLength={60} autoComplete="off" /></div>
        <div className="field"><label htmlFor={`${id}-birth`}>Fecha de nacimiento</label><input id={`${id}-birth`} value={d.birthDate} onChange={e => update({ birthDate: e.target.value })} className="input" type="date" /></div>
        <div className="field"><label htmlFor={`${id}-email`}>Correo <small>(lo usa para entrar, si tiene cuenta)</small></label><input id={`${id}-email`} value={d.email} onChange={e => update({ email: e.target.value })} className="input" type="email" autoComplete="off" /></div>
        <div className="field"><label htmlFor={`${id}-phone`}>Teléfono <small>(10 dígitos)</small></label><input id={`${id}-phone`} value={d.phone} onChange={e => update({ phone: e.target.value })} className="input" inputMode="tel" maxLength={10} autoComplete="off" /></div>

        <fieldset className="full emp-fieldset">
          <legend>Puesto</legend>
          <div className="emp-chips" role="radiogroup" aria-label="Puesto">
            {roles.data?.map(r => (
              <button key={r.id} type="button" role="radio" aria-checked={d.roleId === r.id} className="emp-chip" onClick={() => update({ roleId: r.id })}>
                {d.roleId === r.id && <Check size={14} aria-hidden="true" />}{r.name}
              </button>
            ))}
          </div>
          {role && <p className="field-hint">{role.isManager ? 'Puesto de mando: puede tener cuenta para entrar al sistema.' : 'No entra al sistema: queda registrado como personal.'}</p>}
        </fieldset>

        {store.complexes.length > 1 && (
          <div className="field">
            <label htmlFor={`${id}-complex`}>Complejo</label>
            <select id={`${id}-complex`} value={d.complexId} onChange={e => update({ complexId: e.target.value })} className="select">
              {store.complexes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        )}
        <div className="field"><label htmlFor={`${id}-hired`}>Contratación</label><input id={`${id}-hired`} value={d.hiredOn} onChange={e => update({ hiredOn: e.target.value })} className="input" type="date" /></div>
        <div className="field"><label htmlFor={`${id}-salary`}>Salario mensual</label><MoneyInput id={`${id}-salary`} value={d.salaryCents} onChange={salaryCents => update({ salaryCents })} /></div>

        {employee && (
          <fieldset className="full emp-fieldset">
            <legend>Estado</legend>
            <div className="emp-chips" role="radiogroup" aria-label="Estado">
              {STATUSES.map(([value, label]) => (
                <button key={value} type="button" role="radio" aria-checked={d.status === value} className={`emp-chip${value === 'inactive' ? ' emp-chip-danger' : ''}`} onClick={() => update({ status: value })}>
                  {d.status === value && <Check size={14} aria-hidden="true" />}{label}
                </button>
              ))}
            </div>
            <p className="field-hint">Los empleados no se borran: tienen turnos y ventas ligadas. Se dan de baja.</p>
          </fieldset>
        )}

        {employee && role?.isManager && (
          <div className="full emp-access-box">
            <strong>Acceso al sistema</strong>
            {employee.account ? (
              <>
                <p>
                  Usuario <code>{employee.account.username}</code> · {employee.account.active ? 'puede entrar' : 'acceso quitado'}
                  {employee.account.lastAccess && <> · último acceso {formatDateTime(employee.account.lastAccess)}</>}
                </p>
                {canTouchAccount ? (
                  <div className="emp-access-actions">
                    {employee.account.active && <button type="button" className="btn btn-secondary btn-small" disabled={access.pending || dirty} onClick={() => void access.reset(employee)}><KeyRound size={14} /> Nueva contraseña temporal</button>}
                    <button type="button" className={`btn btn-ghost btn-small${employee.account.active ? ' emp-danger' : ''}`} disabled={access.pending || dirty} onClick={() => void access.toggle(employee)}>
                      {employee.account.active ? <><ShieldOff size={14} /> Quitar acceso</> : <><ShieldCheck size={14} /> Devolver acceso</>}
                    </button>
                  </div>
                ) : <p className="field-hint">{employee.account.chainWide ? 'Administra toda la cadena.' : 'Es tu cuenta: cámbiala en «Cambiar contraseña».'}</p>}
              </>
            ) : problem ? <p className="field-hint">{problem}</p> : (
              <div className="emp-access-actions">
                <button type="button" className="btn btn-secondary btn-small" disabled={access.pending || dirty} onClick={() => void access.give(employee)}><UserPlus size={14} /> Dar acceso</button>
              </div>
            )}
            {dirty && <p className="field-hint">Guarda los cambios antes de modificar su acceso.</p>}
          </div>
        )}

        {touched && firstError && <p className="notice danger full" role="alert">{firstError}</p>}
      </form>
    </BaseDialog>
  )
}
