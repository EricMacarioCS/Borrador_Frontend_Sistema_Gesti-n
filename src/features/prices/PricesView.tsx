/**
 * Tarifas de boletos. Casos de uso: consultar las tarifas del complejo, editar la matriz de precios
 * (con la calculadora como ayuda para llenarla) y, solo el administrador, crear y editar tipos de boleto.
 * En la base cada precio es explícito (`precio_boleto`): complejo + tipo de sala + proyección + tipo de boleto.
 */
import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { BadgePercent, Calculator as CalculatorIcon, Check, History, Pencil, Plus, RotateCcw, Tag, Ticket } from 'lucide-react'
import GlassesFee from './GlassesFee'
import TicketTypeDialog from './TicketTypeDialog'
import SaveSheetDialog from './SaveSheetDialog'
import PriceHistory from './PriceHistory'
import { buildMatrix, calculate, diffSheets, MAX_GLASSES_FEE_CENTS, MAX_ONLINE_FEE_CENTS, MAX_TICKET_PRICE_CENTS, overCap, overwrittenBy, toPrices, type Calculator, type MatrixRow } from './priceMatrix'
import { keys, usePriceSheet, useRooms, useTicketTypes } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { TicketType } from '@/domain/models'
import MoneyInput from '@/shared/ui/MoneyInput'
import ActionButton, { actionStatus, DONE_PAUSE_MS } from '@/shared/ui/ActionButton'
import StateView from '@/shared/ui/StateView'
import { useDirtyGuard } from '@/shared/hooks/dirty'
import { numberValue, useSyncedState } from '@/shared/hooks/draft'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { formatMoney } from '@/shared/lib/money'
import { plural } from '@/shared/lib/text'
import './PricesView.css'

const defaultPercent = (type: TicketType) => type.name === 'General' ? 100 : type.name === 'Niño' ? 75 : type.name.startsWith('Adulto') ? 80 : 100

export default function PricesView() {
  const store = useSession()
  const { prices: port } = useServices()
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<'prices' | 'history' | 'types'>('prices')
  const [complexId, setComplexId] = useState(store.complexes[0]?.id ?? '')
  const complexName = store.complexName(complexId)
  const sheet = usePriceSheet(complexId)
  const rooms = useRooms(complexId)
  const ticketTypes = useTicketTypes()
  const rateTypes = useMemo(() => (ticketTypes.data ?? []).filter(type => type.fixedPriceCents === null), [ticketTypes.data])
  const fixedTypes = (ticketTypes.data ?? []).filter(type => type.fixedPriceCents !== null)
  const reference = store.reference
  const canManage = store.can('prices.manage')

  const built = useMemo<MatrixRow[]>(() => sheet.data && rooms.data && ticketTypes.data && reference
    ? buildMatrix(rooms.data, sheet.data.prices, rateTypes, reference.roomTypes, reference.projections)
    : [], [sheet.data, rooms.data, ticketTypes.data, reference, rateTypes])
  const [rows, setRows] = useSyncedState([built], () => built)
  const updateRow = (index: number, change: (row: MatrixRow) => MatrixRow) => setRows(current => current.map((row, i) => (i === index ? change(row) : row)))

  const savedGlasses = sheet.data?.glassesFeeCents ?? 0
  const [glasses, setGlasses] = useSyncedState<number | null>([savedGlasses, sheet.data], () => savedGlasses)
  const diff = useMemo(() => diffSheets(built, rows, rateTypes, { before: savedGlasses, after: glasses }), [built, rows, rateTypes, savedGlasses, glasses])
  const changedKeys = useMemo(() => new Set(diff.changes.map(change => change.key)), [diff])
  const dirty = diff.changes.length > 0
  useDirtyGuard(dirty)
  const missingFee = rows.some(row => row.onlineFeeCents === null && Object.values(row.prices).some(v => v !== null))
  const tooHigh = useMemo(() => overCap(rows), [rows])
  const glassesProblem = glasses === null ? 'Escribe el cargo por lentes 3D (0 si no se cobra).'
    : glasses > MAX_GLASSES_FEE_CENTS ? `El cargo por lentes 3D pasa del tope de ${formatMoney(MAX_GLASSES_FEE_CENTS)}.` : undefined
  const invalidCells = missingFee || tooHigh.size > 0 || !!glassesProblem
  const blockedReason = glassesProblem ?? (tooHigh.size > 0
    ? `${plural(tooHigh.size, 'precio pasa', 'precios pasan')} del tope (boleto ${formatMoney(MAX_TICKET_PRICE_CENTS)}, cargo en línea ${formatMoney(MAX_ONLINE_FEE_CENTS)}). ¿Un cero de más?`
    : missingFee ? 'Falta el cargo en línea en alguna fila con precios.' : undefined)
  /* Lentes 3D en todos los complejos: con otros precios sin guardar se perderían al recargar, así que se pide guardarlos antes. */
  const pricesDirty = diff.changes.some(change => change.key !== 'glasses')
  const applyAll = useMutation({
    mutationFn: (cents: number) => port.applyGlassesFeeToAll(cents),
    onSuccess: result => {
      const fee = result.glassesFeeCents === 0 ? 'sin cargo' : formatMoney(result.glassesFeeCents)
      toast(result.updated === 0
        ? `Todos tus complejos ya tenían lentes 3D ${fee}.`
        : `Lentes 3D ${fee} en ${plural(result.updated, 'complejo', 'complejos')}${result.unchanged ? ` (${result.unchanged} ya lo tenían)` : ''}.`)
      void queryClient.invalidateQueries({ queryKey: ['price-sheet'] })
      void queryClient.invalidateQueries({ queryKey: ['ticket-price-history'] })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
    },
    onError: toastError
  })
  async function confirmApplyAll() {
    if (glasses === null) return
    const fee = glasses === 0 ? 'sin cargo' : formatMoney(glasses)
    if (!await confirmAction({
      title: 'Aplicar a todos los complejos',
      text: `Los lentes 3D quedan en ${fee} en ${store.chainAdmin ? 'toda la cadena' : `tus ${store.complexes.length} complejos`}, incluido ${complexName}. Los precios de los boletos no cambian. Cada complejo que cambie queda en su historial.`,
      confirmLabel: 'Aplicar a todos'
    })) return
    applyAll.mutate(glasses)
  }

  const empty = rows.filter(row => row.inUse).reduce((n, row) => n + Object.values(row.prices).filter(v => v === null).length, 0)

  /** Filas agrupadas por tipo de sala, como secciones. */
  const sections = useMemo(() => {
    const groups = new Map<string, { name: string; rows: { row: MatrixRow; index: number }[] }>()
    rows.forEach((row, index) => {
      const group = groups.get(row.roomType.code) ?? { name: row.roomType.name, rows: [] }
      group.rows.push({ row, index })
      groups.set(row.roomType.code, group)
    })
    return [...groups].map(([code, group]) => ({ code, ...group }))
  }, [rows])

  async function changeComplex(next: string) {
    if (dirty && !await confirmAction({ title: 'Descartar cambios', text: `Hay ${plural(diff.changes.length, 'precio', 'precios')} sin guardar en ${complexName}. Si cambias de complejo, se pierden.`, confirmLabel: 'Descartar', danger: true })) return
    setComplexId(next)
  }

  async function undo() {
    if (await confirmAction({ title: 'Deshacer los cambios', text: `Se regresan ${plural(diff.changes.length, 'precio', 'precios')} a como están guardados.`, confirmLabel: 'Deshacer' })) {
      setRows(built)
      setGlasses(savedGlasses)
    }
  }

  /* Calculadora */
  const [calcOpen, setCalcOpen] = useState(false)
  const [calc, setCalc] = useState<{ base: number | null; fee: number | null }>({ base: 8500, fee: 600 })
  const [roomSurcharge, setRoomSurcharge] = useState<Record<string, number | null>>({ 'traditional': 0, 'junior': 1000, 'macro-xe': 3000, 'imax': 4500, '4dx': 6000, 'vip': 7000 })
  const [projectionSurcharge, setProjectionSurcharge] = useState<Record<string, number | null>>({ '2d': 0, '3d': 2500 })
  const [percentEdits, setPercentEdits] = useState<Record<string, number>>({})
  const percents = Object.fromEntries(rateTypes.map(type => [type.id, percentEdits[type.id] ?? defaultPercent(type)]))
  const calcValid = calc.base !== null && calc.base > 0 && calc.fee !== null &&
    Object.values(roomSurcharge).every(v => v !== null) && Object.values(projectionSurcharge).every(v => v !== null) &&
    Object.values(percents).every(v => Number.isFinite(v) && v > 0 && v <= 100)
  const example = calc.base !== null ? calc.base + (roomSurcharge['imax'] ?? 0) + (projectionSurcharge['3d'] ?? 0) : null

  async function applyCalculator() {
    const settings: Calculator = {
      baseCents: calc.base!, onlineFeeCents: calc.fee!, percents,
      roomSurcharges: Object.fromEntries(Object.entries(roomSurcharge).map(([k, v]) => [k, v ?? 0])),
      projectionSurcharges: Object.fromEntries(Object.entries(projectionSurcharge).map(([k, v]) => [k, v ?? 0]))
    }
    const filled = rows.map(row => row.inUse ? calculate(row, settings) : row)
    const replaced = overwrittenBy(rows, filled)
    if (replaced > 0 && !await confirmAction({
      title: 'Reemplazar precios capturados',
      text: `La calculadora va a reemplazar ${plural(replaced, 'precio que ya tiene valor', 'precios que ya tienen valor')} en la tabla de ${complexName}. Todavía no se guarda nada: podrás revisar y deshacer.`,
      confirmLabel: 'Llenar la tabla'
    })) return
    setRows(filled)
    setCalcOpen(false)
    toast('Se llenó la tabla. Los precios que cambiaron están resaltados; revisa y guarda.', 'info')
  }

  /* Guardar, siempre con confirmación */
  const [confirmOpen, setConfirmOpen] = useState(false)
  const save = useMutation({
    mutationFn: () => port.saveSheet(complexId, sheet.data!.version, toPrices(rows), glasses ?? savedGlasses),
    onSuccess: saved => {
      toast(`Tarifa de ${store.complexName(saved.complexId)} guardada.`)
      // Deja ver la palomita del botón antes de cerrar y mostrar la tarifa nueva.
      setTimeout(() => {
        queryClient.setQueryData(keys.priceSheet(saved.complexId), saved)
        void queryClient.invalidateQueries({ queryKey: keys.activity() })
        void queryClient.invalidateQueries({ queryKey: keys.ticketPriceHistory(saved.complexId) })
        setConfirmOpen(false)
        save.reset()
      }, DONE_PAUSE_MS)
    },
    onError: error => {
      setConfirmOpen(false)
      toastError(error)
    }
  })

  const [typeDialog, setTypeDialog] = useState<{ type: TicketType | null } | null>(null)

  return (
    <section className="prices-view">
      <div className="page-head">
        <div>
          <p className="eyebrow">Tarifas</p>
          <h1>{tab === 'prices' ? 'Precios del complejo' : tab === 'history' ? 'Historial de la tarifa' : 'Tipos de boleto'}</h1>
        </div>
        {tab === 'types' && store.chainAdmin && (
          <div className="page-actions">
            <ActionButton label="Nuevo tipo de boleto" icon={<Plus size={17} />} onClick={() => setTypeDialog({ type: null })} />
          </div>
        )}
      </div>

      <div className="tabs" role="tablist" aria-label="Secciones de tarifas">
        <button type="button" role="tab" aria-selected={tab === 'prices'} onClick={() => setTab('prices')}>Precios por complejo</button>
        {canManage && <button type="button" role="tab" aria-selected={tab === 'history'} onClick={() => setTab('history')}><History size={15} aria-hidden="true" /> Historial</button>}
        <button type="button" role="tab" aria-selected={tab === 'types'} onClick={() => setTab('types')}>Tipos de boleto</button>
      </div>

      {tab !== 'types' && (
        <div className="tar-bar">
          <div className="field tar-complex">
            <label htmlFor="tarifa-complejo">Complejo</label>
            <select id="tarifa-complejo" className="select" value={complexId} onChange={e => void changeComplex(e.target.value)}>
              {store.complexes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          {tab === 'prices' && (
            <button type="button" className={`btn ${calcOpen ? 'btn-primary' : 'btn-secondary'}`} aria-expanded={calcOpen} aria-controls="tar-calculadora" onClick={() => setCalcOpen(!calcOpen)}>
              <CalculatorIcon size={16} /> Llenar con la calculadora
            </button>
          )}
        </div>
      )}

      {tab === 'history' ? (
        <PriceHistory complexId={complexId} complexName={complexName} />
      ) : tab === 'prices' ? (
        <>
          {dirty && (
            <div className="tar-savebar" role="region" aria-label="Cambios sin guardar">
              <span className="tar-savebar-text">
                <strong>{plural(diff.changes.length, 'cambio', 'cambios')} sin guardar</strong>
                <small>{diff.up} suben · {diff.down} bajan{diff.added ? ` · ${diff.added} nuevos` : ''}{diff.removed ? ` · ${diff.removed} se quitan` : ''}</small>
              </span>
              <button type="button" className="btn btn-secondary" onClick={() => void undo()}><RotateCcw size={16} /> Deshacer</button>
              <ActionButton tone="blue" label="Revisar y guardar" icon={<Check size={17} />} disabled={invalidCells || save.isPending} onClick={() => setConfirmOpen(true)} />
            </div>
          )}
          {dirty && blockedReason && <p className="notice danger small tar-spaced" role="alert">{blockedReason} Corrige las celdas marcadas en rojo para poder guardar.</p>}
          {calcOpen && (
            <div id="tar-calculadora" className="panel panel-pad tar-calc">
              <div className="tar-calc-head">
                <h2>Calculadora de tarifa</h2>
                <p className="muted small">Precio completo = base + recargo del tipo de sala + recargo de la proyección. Cada tipo de boleto paga un porcentaje, redondeado al peso. Solo llena la tabla: nada se guarda hasta que confirmes.</p>
              </div>
              <div className="tar-calc-groups">
                <fieldset>
                  <legend>Base</legend>
                  <div className="field"><label htmlFor="calc-base">Precio General base</label><MoneyInput id="calc-base" value={calc.base} onChange={base => setCalc({ ...calc, base })} /></div>
                  <div className="field"><label htmlFor="calc-fee">Cargo en línea por boleto</label><MoneyInput id="calc-fee" value={calc.fee} onChange={fee => setCalc({ ...calc, fee })} /></div>
                </fieldset>
                <fieldset>
                  <legend>Recargo por sala</legend>
                  {reference?.roomTypes.map(t => (
                    <div key={t.code} className="field">
                      <label htmlFor={`calc-room-${t.code}`}>{t.name}</label>
                      <MoneyInput id={`calc-room-${t.code}`} value={roomSurcharge[t.code] ?? null} onChange={v => setRoomSurcharge({ ...roomSurcharge, [t.code]: v })} />
                    </div>
                  ))}
                </fieldset>
                <fieldset>
                  <legend>Recargo por proyección</legend>
                  {reference?.projections.map(p => (
                    <div key={p.code} className="field">
                      <label htmlFor={`calc-proj-${p.code}`}>{p.name}</label>
                      <MoneyInput id={`calc-proj-${p.code}`} value={projectionSurcharge[p.code] ?? null} onChange={v => setProjectionSurcharge({ ...projectionSurcharge, [p.code]: v })} />
                    </div>
                  ))}
                </fieldset>
                <fieldset>
                  <legend>Porcentaje que paga cada boleto</legend>
                  {rateTypes.map(type => (
                    <div key={type.id} className="field">
                      <label htmlFor={`calc-pct-${type.id}`}>{type.name} (%)</label>
                      <input id={`calc-pct-${type.id}`} value={numberValue(percents[type.id]!)} onChange={e => setPercentEdits({ ...percentEdits, [type.id]: e.target.valueAsNumber })} className="input" type="number" min={1} max={100} />
                    </div>
                  ))}
                </fieldset>
              </div>
              <div className="tar-calc-actions">
                {example !== null && <p className="muted small">Ejemplo: IMAX 3D General = {formatMoney(Math.round(example / 100) * 100)}</p>}
                <button type="button" className="btn btn-secondary" onClick={() => setCalcOpen(false)}>Cerrar</button>
                <button type="button" className="btn btn-primary" disabled={!calcValid} onClick={() => void applyCalculator()}>Llenar la tabla</button>
              </div>
            </div>
          )}

          <StateView loading={sheet.isPending || rooms.isPending || ticketTypes.isPending} error={sheet.error ?? rooms.error ?? ticketTypes.error}
            empty={!rows.length} emptyTitle="Este complejo no tiene salas" emptyText="Da de alta sus salas en Complejos y salas para poder ponerles precio."
            skeleton="rows" onRetry={() => { void sheet.refetch(); void rooms.refetch(); void ticketTypes.refetch() }}>
            <GlassesFee value={glasses} saved={savedGlasses} onChange={setGlasses} rows={rows} rateTypes={rateTypes} problem={glassesProblem}
              onApplyAll={canManage && store.complexes.length > 1 ? () => void confirmApplyAll() : undefined}
              applyAllBlocked={pricesDirty ? 'Guarda o deshaz primero los cambios de precios de este complejo.' : undefined}
              applyingAll={applyAll.isPending} scopeCount={store.complexes.length} />
            {empty > 0 && <p className="notice warning small tar-spaced">{plural(empty, 'precio vacío', 'precios vacíos')}: esas combinaciones no se podrán vender en este complejo.</p>}
            <div className="tar-sections">
              {sections.map(section => (
                <section key={section.code} aria-labelledby={`tarifa-${section.code}`}>
                  <h2 id={`tarifa-${section.code}`} className="tar-section-title">{section.name} <span>{plural(section.rows.length, 'proyección', 'proyecciones')}</span></h2>
                  <div className="panel table-wrap">
                    <table className="data tar-matrix">
                      <thead>
                        <tr><th>Proyección</th>{rateTypes.map(type => <th key={type.id}>{type.name}</th>)}<th>Cargo en línea</th></tr>
                      </thead>
                      <tbody>
                        {section.rows.map(({ row, index }) => {
                          const rowKey = `${row.roomType.code}|${row.projection.code}`
                          const original = built[index]
                          return (
                            <tr key={rowKey} className={row.inUse ? undefined : 'row-off'}>
                              <td><span className="stack"><strong className="tar-projection">{row.projection.name}</strong>{!row.inUse && <small>Ninguna sala la ofrece hoy</small>}</span></td>
                              {rateTypes.map(type => {
                                const changed = changedKeys.has(`${rowKey}|${type.id}`)
                                const before = original?.prices[type.id] ?? null
                                const over = tooHigh.has(`${rowKey}|${type.id}`)
                                return (
                                  <td key={type.id} className={changed ? 'tar-changed' : undefined}>
                                    <MoneyInput value={row.prices[type.id] ?? null} onChange={v => updateRow(index, r => ({ ...r, prices: { ...r.prices, [type.id]: v } }))}
                                      label={`${type.name}, ${row.roomType.name} ${row.projection.name}`} placeholder="Sin precio" invalid={over} />
                                    {over && <small className="tar-over">Pasa del tope</small>}
                                    {changed && <small className="tar-before">antes {before === null ? 'sin precio' : formatMoney(before)}</small>}
                                  </td>
                                )
                              })}
                              <td className={changedKeys.has(`${rowKey}|fee`) ? 'tar-changed' : undefined}>
                                <MoneyInput value={row.onlineFeeCents} onChange={v => updateRow(index, r => ({ ...r, onlineFeeCents: v }))}
                                  label={`Cargo en línea, ${row.roomType.name} ${row.projection.name}`} invalid={row.onlineFeeCents === null || tooHigh.has(`${rowKey}|fee`)} />
                                {tooHigh.has(`${rowKey}|fee`) && <small className="tar-over">Pasa del tope</small>}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              ))}
            </div>
            <p className="field-hint tar-spaced-top">
              {fixedTypes.length > 0 && <>{fixedTypes.map(t => `${t.name} (${formatMoney(t.fixedPriceCents!)})`).join(', ')} {fixedTypes.length === 1 ? 'tiene' : 'tienen'} precio fijo y no {fixedTypes.length === 1 ? 'aparece' : 'aparecen'} aquí. </>}
              La regla de no vender boleto de niño en clasificación B15, C y D la aplica el servidor.
            </p>
          </StateView>

          <SaveSheetDialog open={confirmOpen} complexName={complexName} diff={diff} status={actionStatus(save)}
            onConfirm={() => save.mutate()} onClose={() => setConfirmOpen(false)} />
        </>
      ) : (
        <>
          {!store.chainAdmin && <p className="notice small tar-spaced">Los tipos de boleto son de toda la cadena: solo el administrador los crea o modifica.</p>}
          <StateView loading={ticketTypes.isPending} error={ticketTypes.error} skeleton="cards" empty={!ticketTypes.data?.length} emptyTitle="Sin tipos de boleto" onRetry={() => void ticketTypes.refetch()}>
            <ul className="tar-types" role="list">
              {ticketTypes.data?.map(type => (
                <li key={type.id} className={`tar-type${typeDialog?.type?.id === type.id ? ' tar-type-selected' : ''}`}>
                  <div className="tar-type-icon" aria-hidden="true">{type.isPromotional ? <BadgePercent size={22} /> : <Ticket size={22} />}</div>
                  <div className="tar-type-copy">
                    <h3>{type.name}</h3>
                    <p>{type.description || 'Sin descripción'}</p>
                  </div>
                  <div className="tags">
                    {type.fixedPriceCents === null
                      ? <span className="tag">Según la tarifa de cada complejo</span>
                      : <span className="tag tar-tag-fixed"><Tag size={11} aria-hidden="true" /> {formatMoney(type.fixedPriceCents)} fijo</span>}
                    {type.isPromotional && <span className="tag tar-tag-promo">Promocional</span>}
                  </div>
                  {store.chainAdmin && (
                    <div className="tar-type-foot">
                      <button type="button" className="btn btn-secondary btn-small" aria-label={`Editar ${type.name}`} onClick={() => setTypeDialog({ type })}><Pencil size={14} /> Editar</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </StateView>
        </>
      )}

      <TicketTypeDialog open={!!typeDialog} type={typeDialog?.type ?? null} onClose={() => setTypeDialog(null)} />
    </section>
  )
}
