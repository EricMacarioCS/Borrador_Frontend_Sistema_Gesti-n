/**
 * Empleados y puestos. Casos de uso: registrar y editar personal de un complejo, darlo de baja, y dar o quitar
 * acceso al sistema solo a los puestos de mando (gerente, subgerente, supervisor). El resto del personal queda
 * registrado sin cuenta. El administrador define los puestos y qué puede hacer cada uno.
 */
import { useState } from 'react'
import { Check, KeyRound, Pencil, Plus, Search, ShieldCheck, ShieldOff, UserPlus } from 'lucide-react'
import EmployeeDialog from './EmployeeDialog'
import RoleDialog from './RoleDialog'
import TemporaryPasswordDialog from './TemporaryPasswordDialog'
import { accessProblem, accessState } from './access'
import { useAccountActions } from './useAccountActions'
import { useEmployees, useRoles } from '@/app/queries'
import { useSession } from '@/app/stores/session'
import { EMPLOYEE_STATUS_LABELS, PERMISSION_LABELS } from '@/domain/labels'
import type { Employee, EmployeeStatus, Role } from '@/domain/models'
import StateView from '@/shared/ui/StateView'
import ActionButton from '@/shared/ui/ActionButton'
import { normalizeText } from '@/shared/lib/text'
import './EmployeesView.css'

const fullName = (e: Employee) => [e.firstName, e.lastName, e.secondLastName].filter(Boolean).join(' ')
const initials = (e: Employee) => `${e.firstName[0] ?? ''}${e.lastName[0] ?? ''}`.toUpperCase()
const STATUSES = Object.entries(EMPLOYEE_STATUS_LABELS) as [EmployeeStatus, string][]
const FILTER_LABELS: Record<EmployeeStatus, string> = { active: 'Activos', leave: 'Con permiso', inactive: 'Baja' }

export default function EmployeesView() {
  const store = useSession()
  const employees = useEmployees()
  const roles = useRoles()
  const access = useAccountActions()
  const [tab, setTab] = useState<'staff' | 'roles'>('staff')
  const [search, setSearch] = useState('')
  const [complexId, setComplexId] = useState('')
  const [status, setStatus] = useState<EmployeeStatus>('active')
  const [onlyAccounts, setOnlyAccounts] = useState(false)
  const [editing, setEditing] = useState<{ employee: Employee | null } | null>(null)
  const [editingRole, setEditingRole] = useState<{ role: Role | null } | null>(null)

  const roleById = (id: string) => roles.data?.find(r => r.id === id)
  const all = (employees.data ?? []).filter(e => !complexId || e.complexId === complexId)
  const counts = { active: 0, leave: 0, inactive: 0 }
  for (const e of all) counts[e.status]++
  const shown = all
    .filter(e => e.status === status && (!onlyAccounts || e.account))
    .filter(e => normalizeText(`${fullName(e)} ${e.email ?? ''} ${roleById(e.roleId)?.name ?? ''} ${store.complexName(e.complexId)}`).includes(normalizeText(search)))
    .sort((a, b) => Number(!!b.account) - Number(!!a.account) || Number(!!roleById(b.roleId)?.isManager) - Number(!!roleById(a.roleId)?.isManager)
      || a.lastName.localeCompare(b.lastName))
  const isMe = (e: Employee) => !!e.account && e.account.username === store.session.user?.username
  const canTouchAccount = (e: Employee) => !isMe(e) && (!e.account?.chainWide || store.chainAdmin)
  const peopleWithRole = (id: string) => (employees.data ?? []).filter(e => e.roleId === id && e.status !== 'inactive')

  function renderAccess(e: Employee) {
    const role = roleById(e.roleId)
    const state = accessState(e, role)
    if (state === 'none') return <span className="emp-noaccess">Sin acceso</span>
    if (state === 'active' || state === 'disabled') {
      return (
        <span className="emp-access">
          <span className={`pill ${state === 'active' ? 'success' : 'muted'}`}>{state === 'active' ? 'Con acceso' : 'Acceso quitado'}</span>
          {canTouchAccount(e) && (
            <span className="emp-access-actions">
              {state === 'active' && <button type="button" className="icon-btn" title="Nueva contraseña temporal" aria-label={`Nueva contraseña para ${fullName(e)}`} disabled={access.pending} onClick={() => void access.reset(e)}><KeyRound size={15} /></button>}
              <button type="button" className="icon-btn" title={state === 'active' ? 'Quitar acceso' : 'Devolver acceso'} aria-label={`${state === 'active' ? 'Quitar' : 'Devolver'} acceso a ${fullName(e)}`} disabled={access.pending} onClick={() => void access.toggle(e)}>
                {state === 'active' ? <ShieldOff size={15} /> : <ShieldCheck size={15} />}
              </button>
            </span>
          )}
        </span>
      )
    }
    const problem = accessProblem(e, role, store.session.permissions)
    return problem
      ? <span className="emp-noaccess" title={problem}>Puede tener cuenta</span>
      : <button type="button" className="btn btn-secondary btn-small" disabled={access.pending} onClick={() => void access.give(e)}><UserPlus size={14} /> Dar acceso</button>
  }

  return (
    <section className="employees-view">
      <div className="page-head">
        <div>
          <p className="eyebrow emp-eyebrow">Operación</p>
          <h1 className="emp-title">{tab === 'staff' ? 'Empleados' : 'Puestos'}</h1>
        </div>
        <div className="page-actions">
          {tab === 'staff'
            ? <ActionButton label="Registrar empleado" icon={<Plus size={17} />} disabled={!roles.data?.length} onClick={() => setEditing({ employee: null })} />
            : store.chainAdmin && <ActionButton label="Nuevo puesto" icon={<Plus size={17} />} onClick={() => setEditingRole({ role: null })} />}
        </div>
      </div>

      <div className="tabs" role="tablist" aria-label="Secciones de personal">
        <button type="button" role="tab" aria-selected={tab === 'staff'} onClick={() => setTab('staff')}>Personal</button>
        <button type="button" role="tab" aria-selected={tab === 'roles'} onClick={() => setTab('roles')}>Puestos y permisos</button>
      </div>

      {tab === 'staff' ? (
        <>
          <div className="emp-toolbar">
            <div className="emp-chips" role="group" aria-label="Filtrar por estado">
              {STATUSES.map(([key]) => (
                <button key={key} type="button" className="emp-chip" aria-pressed={status === key} onClick={() => setStatus(key)}>
                  {status === key && <Check size={14} aria-hidden="true" />}{FILTER_LABELS[key]} <span>{counts[key]}</span>
                </button>
              ))}
              <button type="button" className="emp-chip" aria-pressed={onlyAccounts} onClick={() => setOnlyAccounts(v => !v)}>
                {onlyAccounts && <Check size={14} aria-hidden="true" />}Con cuenta
              </button>
            </div>
            <div className="emp-search">
              <Search size={17} aria-hidden="true" />
              <input aria-label="Buscar" value={search} onChange={e => setSearch(e.target.value)} className="input" type="search" placeholder="Nombre, correo o puesto" />
            </div>
            {store.chainAdmin && (
              <select aria-label="Complejo" value={complexId} onChange={e => setComplexId(e.target.value)} className="select emp-complex">
                <option value="">Todos los complejos</option>
                {store.complexes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
          </div>

          <StateView loading={employees.isPending} error={employees.error} empty={!shown.length} skeleton="rows" emptyTitle="Sin resultados" onRetry={() => void employees.refetch()}>
            <div className="panel table-wrap">
              <table className="data emp-table">
                <thead><tr><th>Empleado</th><th>Puesto</th>{store.chainAdmin && <th>Complejo</th>}<th>Acceso al sistema</th><th className="actions-col"><span className="visually-hidden">Acciones</span></th></tr></thead>
                <tbody>
                  {shown.map(e => (
                    <tr key={e.id} className={editing?.employee?.id === e.id ? 'emp-row-selected' : undefined} aria-current={editing?.employee?.id === e.id || undefined}>
                      <td>
                        <span className="person">
                          <span className={`avatar${e.account?.active ? ' avatar-access' : ''}`} aria-hidden="true">{initials(e)}</span>
                          <span className="stack"><strong>{fullName(e)}{isMe(e) && <span className="emp-me"> (tú)</span>}</strong><small>{e.email ?? 'Sin correo'}</small></span>
                        </span>
                      </td>
                      <td>{roleById(e.roleId)?.name ?? '—'}</td>
                      {store.chainAdmin && <td>{store.complexName(e.complexId)}</td>}
                      <td>{renderAccess(e)}</td>
                      <td className="actions-col">
                        {(!e.account?.chainWide || store.chainAdmin) && (
                          <button type="button" className="action" aria-label={`Editar a ${fullName(e)}`} onClick={() => setEditing({ employee: e })}><Pencil size={15} /> Editar</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </StateView>
        </>
      ) : (
        <>
          {!store.chainAdmin && <p className="notice small emp-spaced">Los puestos y sus permisos son de toda la cadena: solo el administrador los cambia.</p>}
          <StateView loading={roles.isPending} error={roles.error} skeleton="cards" onRetry={() => void roles.refetch()}>
            <ul className="emp-roles" role="list">
              {[...(roles.data ?? [])].sort((a, b) => Number(b.isManager) - Number(a.isManager) || a.name.localeCompare(b.name)).map(r => {
                const people = peopleWithRole(r.id)
                const accounts = people.filter(e => e.account?.active).length
                return (
                  <li key={r.id} className={`panel emp-role${r.isManager ? ' emp-role-manager' : ''}${editingRole?.role?.id === r.id ? ' emp-role-selected' : ''}`}>
                    <div className="emp-role-head">
                      <h3>{r.name}</h3>
                      {store.chainAdmin && <button type="button" className="icon-btn" aria-label={`Editar ${r.name}`} onClick={() => setEditingRole({ role: r })}><Pencil size={15} /></button>}
                    </div>
                    <p className="emp-role-meta">{r.area || 'Sin área'} · {people.length} {people.length === 1 ? 'persona' : 'personas'}{r.isManager && ` · ${accounts} con acceso`}</p>
                    {r.isManager ? (
                      r.permissions.length
                        ? <ul className="emp-perms" aria-label="Puede">{r.permissions.map(p => <li key={p}>{PERMISSION_LABELS[p]}</li>)}</ul>
                        : <p className="emp-noaccess">Mando sin permisos todavía.</p>
                    ) : <p className="emp-noaccess">No entra al sistema.</p>}
                  </li>
                )
              })}
            </ul>
          </StateView>
        </>
      )}

      <EmployeeDialog open={!!editing} employee={editing?.employee ?? null} access={access} canTouchAccount={editing?.employee ? canTouchAccount(editing.employee) : false} onClose={() => setEditing(null)} />
      <RoleDialog open={!!editingRole} role={editingRole?.role ?? null} accounts={editingRole?.role ? peopleWithRole(editingRole.role.id).filter(e => e.account?.active).length : 0} onClose={() => setEditingRole(null)} />
      <TemporaryPasswordDialog issued={access.issued} onClose={access.closeIssued} />
    </section>
  )
}
