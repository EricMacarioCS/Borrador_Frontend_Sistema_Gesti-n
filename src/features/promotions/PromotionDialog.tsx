/**
 * Crear, editar o duplicar una promoción. Además del texto que se publica, captura las reglas estructuradas que el
 * motor de la página web aplica al cobro (contrato de promociones v1): beneficio, cuándo, dónde, para quién y límites.
 * A la derecha, «Así se aplica» resume en palabras lo que se está guardando. Gestión no calcula montos finales.
 */
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Gift, Info, Percent, Save, Tag, Ticket, TicketPercent } from 'lucide-react'
import ActionButton, { actionStatus, DONE_PAUSE_MS } from '@/shared/ui/ActionButton'
import { keys, useBanners, useClubLevels, useProducts, usePromotionKinds } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { Promotion, PromotionBenefit, PromotionInput, PromotionRules } from '@/domain/models'
import {
  BENEFITS, MAX_TICKETS, QUOTA_PERIODS, TARGETS, WEEKDAYS, benefitText, conditionsText, defaultRules, includesTickets, rulesProblem,
  suggestedRules, withBenefit
} from '@/domain/promotionRules'
import BaseDialog from '@/shared/ui/BaseDialog'
import MoneyInput from '@/shared/ui/MoneyInput'
import MultiSelect from '@/shared/ui/MultiSelect'
import { useDraft } from '@/shared/hooks/draft'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { clone } from '@/shared/lib/clone'
import { addDays } from '@/shared/lib/datetime'
import { formatMoney } from '@/shared/lib/money'

const durations = [{ label: '1 semana', days: 6 }, { label: '1 mes', days: 29 }, { label: '3 meses', days: 89 }, { label: 'Sin fin', days: null }]
const BENEFIT_ICONS: Record<string, typeof Info> = { none: Info, '2x1': Ticket, percent: Percent, 'fixed-amount': TicketPercent, 'fixed-price': Tag, 'free-product': Gift }

export type PromotionDialogMode = { promotion: Promotion | null; copy?: boolean }

/** Un número entero o vacío (`null`) desde un campo de texto. */
const intOrNull = (text: string) => (text.trim() === '' ? null : Number.parseInt(text, 10))

export default function PromotionDialog({ mode, onClose }: { mode: PromotionDialogMode | null; onClose: () => void }) {
  const store = useSession()
  const { promotions, content } = useServices()
  const banners = useBanners()
  const levels = useClubLevels()
  const kinds = usePromotionKinds()
  const queryClient = useQueryClient()
  const id = useId()
  const open = !!mode
  const editing = mode?.promotion && !mode.copy ? mode.promotion : null

  const { draft: d, update, dirty, touched, setTouched } = useDraft<PromotionInput>(open, () => {
    const today = store.today()
    const base: PromotionInput = {
      name: '', kind: '2x1', description: '', restrictions: 'No es acumulable.', validFrom: today, validTo: addDays(today, 29),
      appliesToAll: true, complexIds: [], clubLevelId: null, rules: { ...defaultRules(), ...suggestedRules('2x1', defaultRules()) }
    }
    if (!mode?.promotion) return base
    // Duplicar copia también las reglas y los formatos; solo cambia el nombre y la vigencia.
    const { id: _i, version: _v, active: _a, ...rest } = clone(mode.promotion)
    if (!mode.copy) return rest
    const length = rest.validTo ? Math.max(0, Math.round((Date.parse(rest.validTo) - Date.parse(rest.validFrom)) / 86_400_000)) : null
    return { ...rest, name: `${rest.name} (copia)`, validFrom: today, validTo: length === null ? null : addDays(today, length) }
  })
  const r = d.rules
  const setRules = (patch: Partial<PromotionRules>) => update({ rules: { ...r, ...patch } })
  // En una promoción nueva, elegir el tipo propone el beneficio que le corresponde hasta que se toque a mano.
  const [benefitTouched, setBenefitTouched] = useState(false)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) { setWasOpen(open); if (open) setBenefitTouched(false) }

  const products = useProducts(open && r.benefit === 'free-product')
  const roomTypeName = (code: string) => store.reference?.roomTypes.find(t => t.code === code)?.name ?? code
  const projectionName = (code: string) => store.reference?.projections.find(p => p.code === code)?.name ?? code
  const productName = (pid: string) => products.data?.find(p => p.id === pid)?.name ?? 'el producto elegido'
  const ctx = { roomTypeName, projectionName, productName, formatMoney }

  const kindOptions = (kinds.data ?? []).filter(k => k.active || k.code === d.kind)
  const problem = !d.name.trim() ? 'Escribe el nombre.'
    : !d.description.trim() ? 'Escribe qué ofrece la promoción.'
      : !d.restrictions.trim() ? 'Escribe las restricciones (por ejemplo, «No es acumulable.»).'
        : d.validTo && d.validTo < d.validFrom ? 'La vigencia termina antes de empezar.'
          : !d.appliesToAll && !d.complexIds.length ? 'Elige al menos un complejo.'
            : rulesProblem(r)

  const save = useMutation({
    mutationFn: () => {
      // Lo que no aplica al tipo de venta no se guarda: sala, formato y boletos solo cuentan en boletos.
      const rules: PromotionRules = includesTickets(r) ? r : { ...r, roomTypes: null, projections: [], minTickets: null, maxTickets: null }
      const input: PromotionInput = { ...d, name: d.name.trim(), complexIds: d.appliesToAll ? [] : d.complexIds, validTo: d.validTo || null, rules }
      return editing ? promotions.update(editing.id, { ...input, version: editing.version }) : promotions.create(input)
    },
    onSuccess: async saved => {
      void queryClient.invalidateQueries({ queryKey: keys.promotions() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(`${saved.name} se guardó.`)
      // Duplicar crea otro id: los banners de la original seguirían llevando a ella. Se ofrece pasarlos en el mismo paso.
      const original = mode?.copy ? mode.promotion : null
      const linked = original ? (banners.data ?? []).filter(b => b.promotionId === original.id) : []
      if (original && linked.length && await confirmAction({
        title: 'Pasar los banners a la copia',
        text: `${linked.length === 1 ? 'Un banner lleva' : `${linked.length} banners llevan`} a «${original.name}». La copia es otra promoción: si no los pasas, seguirán llevando a la original.`,
        confirmLabel: linked.length === 1 ? 'Sí, pasarlo' : 'Sí, pasarlos'
      })) {
        try {
          const moved = await content.relinkBanners(original.id, saved.id)
          void queryClient.invalidateQueries({ queryKey: keys.banners() })
          toast(`${moved === 1 ? 'Un banner ahora lleva' : `${moved} banners ahora llevan`} a ${saved.name}.`)
        } catch (error) { toastError(error) }
      }
      // Pide folio y todavía no tiene: nadie la podrá usar hasta dar de alta sus folios.
      if (saved.rules.requiresCode) {
        const folios = await promotions.listFolios({ promotionId: saved.id, status: 'active' }).catch(() => null)
        if (folios && folios.total === 0) toast(`${saved.name} pide folio y todavía no tiene ninguno activo: créalos en la pestaña Folios.`, 'info')
      }
      setTimeout(() => { onClose(); save.reset() }, DONE_PAUSE_MS)
    },
    onError: toastError
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (!problem) save.mutate()
  }

  function pickKind(kind: string) {
    if (editing || benefitTouched) return update({ kind })
    // Mientras el beneficio sea el propuesto, cambiar de tipo vuelve a proponerlo desde cero (sin arrastrar el «mínimo 2» del 2×1).
    const reset: PromotionRules = { ...r, benefit: null, percent: null, amountCents: null, giftProductId: null, appliesTo: 'tickets', minTickets: null }
    update({ kind, rules: { ...reset, ...suggestedRules(kind, reset) } })
  }
  function pickBenefit(benefit: PromotionBenefit | null) {
    setBenefitTouched(true)
    update({ rules: withBenefit(r, benefit) })
  }
  /**
   * Chips con «Todos»: desde «Todos», tocar uno deja solo ese; después se suman o quitan. Quitar el último o
   * llegar a todos vuelve a «Todos» (`null`), que es lo mismo que no restringir.
   */
  const toggle = <T,>(list: T[] | null, value: T, all: T[]): T[] | null => {
    if (list === null) return [value]
    const next = list.includes(value) ? list.filter(v => v !== value) : [...list, value]
    return next.length === 0 || next.length === all.length ? null : next
  }

  const activeDuration = durations.find(x => (x.days === null ? d.validTo === null : d.validTo === addDays(d.validFrom, x.days)))
  const complexOptions = store.complexes.map(c => ({ value: c.id, label: c.name, group: c.cityName }))
  const roomTypes = store.reference?.roomTypes ?? []
  const projections = store.reference?.projections ?? []
  const informative = r.benefit === null
  const tickets = includesTickets(r)
  const hasHours = r.startsFrom !== null || r.startsUntil !== null
  const hasQuota = r.quotaPerMember !== null || r.quotaPeriod !== null
  const level = levels.data?.find(l => l.id === d.clubLevelId)
  const where = d.appliesToAll ? 'Toda la cadena' : d.complexIds.length === 1 ? store.complexName(d.complexIds[0]!) : `${d.complexIds.length} complejos`
  const title = editing ? `Editar ${editing.name}` : mode?.copy ? 'Duplicar promoción' : 'Nueva promoción'

  return (
    <BaseDialog open={open} label={title} eyebrow="Promociones" size="wide" dirty={dirty} onClose={onClose}
      footer={<>
        {touched && problem && <p className="field-error pro-footer-problem" role="alert">{problem}</p>}
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <ActionButton type="submit" form={`${id}-form`} label="Guardar" pendingLabel="Guardando" doneLabel="Guardado" icon={<Save size={17} />} status={actionStatus(save)} />
      </>}>
      <div className="pro-editor">
        <form id={`${id}-form`} className="pro-form" noValidate onSubmit={submit}>
          <Section n={1} title="Lo que ve el cliente">
            <div className="field">
              <label htmlFor={`${id}-name`}>Nombre</label>
              <input id={`${id}-name`} value={d.name} onChange={e => update({ name: e.target.value })} className="input" maxLength={150} placeholder="Por ejemplo, 2×1 los martes" />
            </div>
            <div className="field">
              <span className="field-label" id={`${id}-kind`}>Tipo</span>
              <div className="chips" role="radiogroup" aria-labelledby={`${id}-kind`}>
                {kindOptions.map(k => (
                  <button key={k.code} type="button" role="radio" aria-checked={d.kind === k.code} className="chip" title={k.description || undefined}
                    onClick={() => pickKind(k.code)}>{d.kind === k.code && <Check size={14} aria-hidden="true" />}{k.name}</button>
                ))}
              </div>
            </div>
            <div className="field">
              <label htmlFor={`${id}-description`}>Qué ofrece</label>
              <textarea id={`${id}-description`} value={d.description} onChange={e => update({ description: e.target.value })} className="textarea" rows={2} maxLength={2000}
                placeholder="Dos boletos al precio de uno en salas tradicionales." />
            </div>
            <div className="field">
              <label htmlFor={`${id}-restrictions`}>Restricciones</label>
              <textarea id={`${id}-restrictions`} value={d.restrictions} onChange={e => update({ restrictions: e.target.value })} className="textarea" rows={2} maxLength={2000} />
              <p className="field-hint">Estos dos textos se publican tal cual en el sitio. Lo que se cobra lo deciden las reglas de abajo.</p>
            </div>
          </Section>

          <Section n={2} title="Cómo se aplica al cobrar">
            <div className="pro-benefits" role="radiogroup" aria-label="Beneficio">
              {BENEFITS.map(b => {
                const Icon = BENEFIT_ICONS[b.value ?? 'none']!
                return (
                  <button key={b.value ?? 'none'} type="button" role="radio" aria-checked={r.benefit === b.value} className="pro-benefit" onClick={() => pickBenefit(b.value)}>
                    <Icon size={18} aria-hidden="true" />
                    <strong>{b.label}</strong>
                    <small>{b.hint}</small>
                  </button>
                )
              })}
            </div>

            {r.benefit === 'percent' && (
              <div className="field pro-value">
                <label htmlFor={`${id}-percent`}>Porcentaje de descuento</label>
                <span className="pro-suffix">
                  <input id={`${id}-percent`} className="input" inputMode="decimal" value={r.percent ?? ''} placeholder="20"
                    onChange={e => { const v = e.target.value.replace(',', '.'); setRules({ percent: v.trim() === '' ? null : Number(v) }) }} />
                  <span aria-hidden="true">%</span>
                </span>
              </div>
            )}
            {(r.benefit === 'fixed-amount' || r.benefit === 'fixed-price') && (
              <div className="field pro-value">
                <label htmlFor={`${id}-amount`}>{r.benefit === 'fixed-amount' ? 'Pesos que se descuentan' : 'Precio especial'}</label>
                <MoneyInput id={`${id}-amount`} value={r.amountCents} onChange={amountCents => setRules({ amountCents })} />
                <p className="field-hint">{r.benefit === 'fixed-price'
                  ? 'Lo que se cobra por cada boleto o producto que califique. Conviene que sea menor que la tarifa.'
                  : 'Se resta del precio de cada boleto o producto que califique.'}</p>
              </div>
            )}
            {r.benefit === 'free-product' && (
              <div className="field pro-value">
                <label htmlFor={`${id}-gift`}>Producto que se regala</label>
                <select id={`${id}-gift`} className="select" value={r.giftProductId ?? ''} disabled={products.isPending}
                  onChange={e => setRules({ giftProductId: e.target.value || null })}>
                  <option value="">{products.isPending ? 'Cargando productos…' : 'Elige un producto'}</option>
                  {[...new Set((products.data ?? []).map(p => p.category.name))].sort((a, b) => a.localeCompare(b, 'es')).map(category => (
                    <optgroup key={category} label={category}>
                      {(products.data ?? []).filter(p => p.category.name === category).sort((a, b) => a.name.localeCompare(b.name, 'es'))
                        .map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </optgroup>
                  ))}
                </select>
              </div>
            )}

            {!informative && (
              <div className="field">
                <span className="field-label" id={`${id}-target`}>Se descuenta en</span>
                <div className="pro-segmented" role="radiogroup" aria-labelledby={`${id}-target`}>
                  {TARGETS.map(t => (
                    <button key={t.value} type="button" role="radio" aria-checked={r.appliesTo === t.value}
                      disabled={r.benefit === '2x1' && t.value !== 'tickets'} onClick={() => setRules({ appliesTo: t.value })}>{t.label}</button>
                  ))}
                </div>
                {r.benefit === '2x1' && <p className="field-hint">El 2×1 es solo para boletos.</p>}
              </div>
            )}
            {informative && <p className="notice small">Solo informativa: se publica en el sitio, pero la página web no la aplica al cobrar. Elige un beneficio para configurar cuándo y dónde se descuenta.</p>}
          </Section>

          {!informative && (
            <>
              <Section n={3} title="Cuándo">
                <div className="pro-row">
                  <div className="field">
                    <label htmlFor={`${id}-from`}>Vigente desde</label>
                    <input id={`${id}-from`} value={d.validFrom} className="input" type="date"
                      onChange={e => update({ validFrom: e.target.value, validTo: activeDuration && activeDuration.days !== null ? addDays(e.target.value, activeDuration.days) : d.validTo })} />
                  </div>
                  <div className="field">
                    <label htmlFor={`${id}-to`}>Hasta</label>
                    <input id={`${id}-to`} value={d.validTo ?? ''} onChange={e => update({ validTo: e.target.value || null })} className="input" type="date" min={d.validFrom} />
                  </div>
                  <div className="chips chips-small pro-quick" role="group" aria-label="Duración rápida">
                    {durations.map(x => (
                      <button key={x.label} type="button" aria-pressed={activeDuration === x} className="chip"
                        onClick={() => update({ validTo: x.days === null ? null : addDays(d.validFrom, x.days) })}>{x.label}</button>
                    ))}
                  </div>
                </div>

                <div className="field">
                  <span className="field-label" id={`${id}-days`}>Días</span>
                  <div className="pro-days" role="group" aria-labelledby={`${id}-days`}>
                    <button type="button" className="pro-day-all" aria-pressed={r.weekdays === null} onClick={() => setRules({ weekdays: null })}>Todos</button>
                    {WEEKDAYS.map(w => (
                      <button key={w.day} type="button" className="pro-day" aria-label={w.name} title={w.name}
                        aria-pressed={r.weekdays !== null && r.weekdays.includes(w.day)}
                        onClick={() => setRules({ weekdays: toggle(r.weekdays, w.day, WEEKDAYS.map(x => x.day)) })}>{w.short}</button>
                    ))}
                  </div>
                </div>

                <div className="field">
                  <span className="field-label" id={`${id}-hours`}>Hora de la función</span>
                  <div className="pro-segmented" role="radiogroup" aria-labelledby={`${id}-hours`}>
                    <button type="button" role="radio" aria-checked={!hasHours} onClick={() => setRules({ startsFrom: null, startsUntil: null })}>A cualquier hora</button>
                    <button type="button" role="radio" aria-checked={hasHours} onClick={() => !hasHours && setRules({ startsFrom: '12:00', startsUntil: '18:00' })}>Solo en un horario</button>
                  </div>
                  {hasHours && (
                    <>
                      <div className="pro-row">
                        <div className="field">
                          <label htmlFor={`${id}-start-from`}>Que empiece desde</label>
                          <input id={`${id}-start-from`} type="time" className="input" value={r.startsFrom ?? ''} onChange={e => setRules({ startsFrom: e.target.value || null })} />
                        </div>
                        <div className="field">
                          <label htmlFor={`${id}-start-until`}>Hasta las</label>
                          <input id={`${id}-start-until`} type="time" className="input" value={r.startsUntil ?? ''} onChange={e => setRules({ startsUntil: e.target.value || null })} />
                        </div>
                      </div>
                      <p className="field-hint">Cuenta la hora en que empieza la función. No puede cruzar la medianoche: para 22:00 a 01:00, crea dos promociones.</p>
                    </>
                  )}
                </div>
              </Section>

              <Section n={4} title="Dónde">
                <div className="field">
                  <span className="field-label" id={`${id}-where`}>Complejos</span>
                  <div className="pro-segmented" role="radiogroup" aria-labelledby={`${id}-where`}>
                    <button type="button" role="radio" aria-checked={d.appliesToAll} onClick={() => update({ appliesToAll: true })}>Toda la cadena</button>
                    <button type="button" role="radio" aria-checked={!d.appliesToAll} onClick={() => update({ appliesToAll: false })}>Algunos complejos</button>
                  </div>
                  {!d.appliesToAll && <MultiSelect value={d.complexIds} onChange={complexIds => update({ complexIds })} label="Complejos" options={complexOptions} placeholder="Elige los complejos" />}
                </div>
                {tickets ? (
                  <>
                    <ChipSet label="Tipos de sala" all="Todas" options={roomTypes.map(t => ({ value: t.code, label: t.name }))} value={r.roomTypes}
                      onAll={() => setRules({ roomTypes: null })} onToggle={code => setRules({ roomTypes: toggle(r.roomTypes, code, roomTypes.map(t => t.code)) })} />
                    <ChipSet label="Formatos" all="Todos" options={projections.map(p => ({ value: p.code, label: p.name }))} value={r.projections.length ? r.projections : null}
                      onAll={() => setRules({ projections: [] })} onToggle={code => setRules({ projections: toggle(r.projections.length ? r.projections : null, code, projections.map(p => p.code)) ?? [] })} />
                    <p className="field-hint">Una función califica si cumple las dos cosas: el tipo de sala y el formato.</p>
                  </>
                ) : <p className="field-hint">En dulcería no cuentan la sala ni el formato.</p>}
              </Section>

              <Section n={5} title="Para quién y cuántas veces">
                <div className="field">
                  <label htmlFor={`${id}-level`}>Para quién</label>
                  <select id={`${id}-level`} value={d.clubLevelId ?? ''} onChange={e => update({ clubLevelId: e.target.value || null })} className="select">
                    <option value="">Todo el público</option>
                    {levels.data?.map(l => <option key={l.id} value={l.id}>Socios {l.name} o superior</option>)}
                  </select>
                  {level && <p className="field-hint">Aplica a socios {level.name} y a los de nivel más alto.</p>}
                </div>
                {tickets && (
                  <div className="pro-row">
                    <NumberField id={`${id}-min`} label="Mínimo de boletos por compra" value={r.minTickets} placeholder="Sin mínimo" onChange={minTickets => setRules({ minTickets })} />
                    <NumberField id={`${id}-max`} label="Máximo con descuento" value={r.maxTickets} placeholder="Sin límite" onChange={maxTickets => setRules({ maxTickets })} />
                  </div>
                )}
                <div className="field">
                  <span className="field-label" id={`${id}-quota`}>Usos por socio</span>
                  <div className="pro-segmented" role="radiogroup" aria-labelledby={`${id}-quota`}>
                    <button type="button" role="radio" aria-checked={!hasQuota} onClick={() => setRules({ quotaPerMember: null, quotaPeriod: null })}>Sin límite</button>
                    <button type="button" role="radio" aria-checked={hasQuota} onClick={() => !hasQuota && setRules({ quotaPerMember: 1, quotaPeriod: 'week' })}>Limitar</button>
                  </div>
                  {hasQuota && (
                    <>
                      <div className="pro-row">
                        <NumberField id={`${id}-quota-n`} label="Veces" value={r.quotaPerMember} placeholder="1" onChange={quotaPerMember => setRules({ quotaPerMember })} max={1000} />
                        <div className="field">
                          <label htmlFor={`${id}-quota-period`}>Periodo</label>
                          <select id={`${id}-quota-period`} className="select" value={r.quotaPeriod ?? ''} onChange={e => setRules({ quotaPeriod: (e.target.value || null) as PromotionRules['quotaPeriod'] })}>
                            {QUOTA_PERIODS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
                          </select>
                        </div>
                      </div>
                      <p className="notice small warning">Con límite por socio solo la pueden usar socios con sesión iniciada: no aplica a invitados.</p>
                    </>
                  )}
                </div>
              </Section>

              <Section n={6} title="Opciones">
                <div className="pro-options">
                  <Toggle checked={r.stackable} onChange={stackable => setRules({ stackable })} label="Acumulable"
                    hint="Se puede combinar con otras promociones en la misma compra. Si no, el sistema elige la que más descuenta." />
                  <Toggle checked={r.online} onChange={online => setRules({ online })} label="Se puede usar en línea"
                    hint="El sitio web la cotiza y la aplica al pagar. Si no, solo en taquilla." />
                  <Toggle checked={r.requiresCode} onChange={requiresCode => setRules({ requiresCode })} label="Pide folio (cupón)"
                    hint="Solo se aplica si el cliente captura un folio válido." />
                </div>
                {r.requiresCode && <p className="notice small">Solo se aplica con un folio válido: dalos de alta en la pestaña Folios después de guardar.</p>}
              </Section>
            </>
          )}

          {informative && (
            <Section n={3} title="Vigencia y alcance">
              <div className="pro-row">
                <div className="field">
                  <label htmlFor={`${id}-from`}>Vigente desde</label>
                  <input id={`${id}-from`} value={d.validFrom} className="input" type="date" onChange={e => update({ validFrom: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor={`${id}-to`}>Hasta</label>
                  <input id={`${id}-to`} value={d.validTo ?? ''} onChange={e => update({ validTo: e.target.value || null })} className="input" type="date" min={d.validFrom} />
                </div>
              </div>
              <div className="pro-segmented" role="radiogroup" aria-label="Complejos">
                <button type="button" role="radio" aria-checked={d.appliesToAll} onClick={() => update({ appliesToAll: true })}>Toda la cadena</button>
                <button type="button" role="radio" aria-checked={!d.appliesToAll} onClick={() => update({ appliesToAll: false })}>Algunos complejos</button>
              </div>
              {!d.appliesToAll && <MultiSelect value={d.complexIds} onChange={complexIds => update({ complexIds })} label="Complejos" options={complexOptions} placeholder="Elige los complejos" />}
              <select aria-label="Para quién" value={d.clubLevelId ?? ''} onChange={e => update({ clubLevelId: e.target.value || null })} className="select">
                <option value="">Todo el público</option>
                {levels.data?.map(l => <option key={l.id} value={l.id}>Socios {l.name} o superior</option>)}
              </select>
            </Section>
          )}
        </form>

        <aside className="pro-summary" aria-label="Así se aplica" aria-live="polite">
          <p className="pro-summary-eyebrow">Así se aplica</p>
          <strong className={`pro-summary-benefit${informative ? ' is-informative' : ''}`}>{benefitText(r, ctx)}</strong>
          {!informative && (
            <ul>
              {conditionsText(r, ctx).map(line => <li key={line}><Check size={14} aria-hidden="true" />{line}</li>)}
              <li><Check size={14} aria-hidden="true" />{where} · {level ? `Socios ${level.name} o superior` : 'Todo el público'}</li>
            </ul>
          )}
          <p className="pro-summary-note">{informative
            ? 'Se muestra en el sitio con su texto; no cambia lo que se cobra.'
            : 'El monto final lo calcula la página web al cobrar, según el carrito de cada cliente.'}</p>
        </aside>
      </div>
    </BaseDialog>
  )
}

function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <fieldset className="pro-section">
      <legend><span className="pro-step" aria-hidden="true">{n}</span>{title}</legend>
      <div className="pro-section-body">{children}</div>
    </fieldset>
  )
}

/** Chips con «Todas»: sin elegir ninguna en particular, no se restringe. */
function ChipSet({ label, all, options, value, onAll, onToggle }: {
  label: string; all: string; options: { value: string; label: string }[]; value: string[] | null; onAll: () => void; onToggle: (value: string) => void
}) {
  const labelId = useId()
  return (
    <div className="field">
      <span className="field-label" id={labelId}>{label}</span>
      <div className="pro-chipset" role="group" aria-labelledby={labelId}>
        <button type="button" className="chip" aria-pressed={value === null} onClick={onAll}>{all}</button>
        {options.map(o => (
          <button key={o.value} type="button" className="chip" aria-pressed={value !== null && value.includes(o.value)} onClick={() => onToggle(o.value)}>{o.label}</button>
        ))}
      </div>
    </div>
  )
}

function NumberField({ id, label, value, placeholder, onChange, max = MAX_TICKETS }: {
  id: string; label: string; value: number | null; placeholder: string; onChange: (value: number | null) => void; max?: number
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input" type="number" inputMode="numeric" min={1} max={max} step={1} value={value ?? ''} placeholder={placeholder}
        onChange={e => onChange(intOrNull(e.target.value))} />
    </div>
  )
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (value: boolean) => void; label: string; hint: string }) {
  return (
    <label className="pro-toggle">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="pro-toggle-text"><strong>{label}</strong><small>{hint}</small></span>
    </label>
  )
}
