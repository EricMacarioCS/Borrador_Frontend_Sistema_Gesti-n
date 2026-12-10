/**
 * Tarifas de boletos. Casos de uso: consultar las tarifas del complejo, editar la matriz de precios
 * (con la calculadora como ayuda para llenarla) y, solo el administrador, crear y editar tipos de boleto.
 * En la base cada precio es explícito (`precio_boleto`): complejo + tipo de sala + proyección + tipo de boleto.
 */
import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Armchair, Baby, Film, BadgePercent, Calculator as CalculatorIcon, Check, Eye, EyeOff, Glasses, Globe, History, Pencil, Plus, RotateCcw, Tag, Ticket, UserRound,
  type LucideIcon
} from 'lucide-react'
import GlassesFee from './GlassesFee'
import TicketTypeDialog from './TicketTypeDialog'
import SaveSheetDialog from './SaveSheetDialog'
import PriceHistory from './PriceHistory'
import { baseName, buildMatrix, calculate, typesForRow, diffSheets, MAX_GLASSES_FEE_CENTS, MAX_ONLINE_FEE_CENTS, MAX_TICKET_PRICE_CENTS, overCap, overwrittenBy, toPrices, type Calculator, type MatrixRow } from './priceMatrix'
import { keys, usePriceSheet, useRooms, useTicketTypes } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { TicketType } from '@/domain/models'
import MoneyInput from '@/shared/ui/MoneyInput'
import ComplexPicker from '@/shared/ui/ComplexPicker'
import ActionButton, { actionStatus, DONE_PAUSE_MS } from '@/shared/ui/ActionButton'
import StateView from '@/shared/ui/StateView'
import { useDirtyGuard } from '@/shared/hooks/dirty'
import { numberValue, useSyncedState } from '@/shared/hooks/draft'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { formatMoney } from '@/shared/lib/money'
import { plural } from '@/shared/lib/text'
import './PricesView.css'

/** Tarifas o tipos que alguien dio de alta para probar: se esconden salvo que se pidan. Nada se borra. */
const TEST_NAME = /\b(prueb\w*|test\w*|demo|ejemplo)\b/i
const looksLikeTest = (...names: string[]) => names.some(name => TEST_NAME.test(name))

/** Ícono de cada tipo de boleto en la tarifa. */
/** Tipos con precio que se ven en una tarjeta cerrada. */
const PREVIEW = 3

const typeIcon = (type: TicketType): LucideIcon => type.name === 'Niño' ? Baby : type.name.startsWith('Adulto') ? UserRound : Ticket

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


  /* Se esconden los precios viejos que ninguna sala ofrece y lo que es de prueba; siguen guardados tal cual. */
  const [showHidden, setShowHidden] = useState(false)
  const isTestRow = (row: MatrixRow) => looksLikeTest(row.roomType.name, row.roomType.code, row.projection.name)
  const testTypes = rateTypes.filter(type => looksLikeTest(type.name, type.description))
  const shownTypes = showHidden ? rateTypes : rateTypes.filter(type => !testTypes.includes(type))
  const hiddenRows = rows.filter(row => !row.inUse || isTestRow(row)).length
  /** Precios vacíos solo entre los tipos que se ven en cada tarjeta (los repetidos ocultos no cuentan). */
  /** Combinaciones que se usan y no tienen ningún precio: no se podrían vender. */
  const empty = rows.filter(row => row.inUse && !isTestRow(row) && !typesForRow(row, shownTypes).some(type => row.prices[type.id] != null)).length
  const hiddenCount = hiddenRows + testTypes.length

  /* Filtros: por tipo de sala (Tradicional, VIP, IMAX…) y por proyección (2D, 3D). */
  const visible = rows.map((row, index) => ({ row, index })).filter(({ row }) => showHidden || (row.inUse && !isTestRow(row)))
  const roomOptions = [...new Map(visible.map(({ row }) => [row.roomType.code, row.roomType.name]))]
  const projectionOptions = [...new Map(visible.map(({ row }) => [row.projection.code, row.projection.name]))]
  const [roomTab, setRoomTab] = useState<string | null>(null)
  const [projectionTab, setProjectionTab] = useState('')
  // Por omisión se ven todas las salas a la vez, en tarjetas compactas.
  const roomFilter = roomTab ?? ''
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const toggleCard = (key: string) => setExpanded(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next })
  const [expandAll, setExpandAll] = useState(false)
  /** Tarjetas donde se abrieron «Otros»: los tipos de boleto sin precio, para ponerles uno. */
  const [withOthers, setWithOthers] = useState<Set<string>>(new Set())
  const toggleOthers = (key: string) => setWithOthers(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next })
  const pendingIn = (prefix: string, projection = '') => diff.changes.filter(change => change.key.startsWith(prefix) && (!projection || change.key.split('|')[1] === projection)).length
  const sections = useMemo(() => {
    const groups = new Map<string, { name: string; rows: { row: MatrixRow; index: number }[] }>()
    for (const item of visible) {
      if (roomFilter && item.row.roomType.code !== roomFilter) continue
      if (projectionTab && item.row.projection.code !== projectionTab) continue
      // Con «Todas», las tarjetas van juntas en una sola cuadrícula (cada una dice su sala).
      const code = roomFilter ? item.row.roomType.code : 'todas'
      const group = groups.get(code) ?? { name: item.row.roomType.name, rows: [] }
      group.rows.push(item)
      groups.set(code, group)
    }
    return [...groups].map(([code, group]) => ({ code, ...group }))
  }, [visible, roomFilter, projectionTab])
  /** Precio General de la misma sala en 2D, para decir cuánto más cuesta otra proyección. */
  const generalType = rateTypes.find(type => type.name === 'General') ?? rateTypes[0]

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
            <span className="field-label">Complejo</span>
            <ComplexPicker id="tarifa-complejo" value={complexId} onChange={next => void changeComplex(next)} />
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
            {empty > 0 && <p className="notice warning small tar-spaced">{plural(empty, 'combinación sin ningún precio', 'combinaciones sin ningún precio')}: no se podrán vender en este complejo.</p>}
            <div className="tar-filters">
              <div className="tar-filter" role="group" aria-label="Sala">
                <span className="tar-filter-label">Sala</span>
                <button type="button" className="tar-room" aria-pressed={roomFilter === ''} onClick={() => setRoomTab('')}>Todas</button>
                {roomOptions.map(([code, name]) => (
                  <button key={code} type="button" className="tar-room" aria-pressed={roomFilter === code} onClick={() => setRoomTab(code)}>
                    <Armchair size={15} aria-hidden="true" />{name}
                    {pendingIn(`${code}|`, projectionTab) > 0 && <span className="tar-room-dot" title="Cambios sin guardar" />}
                  </button>
                ))}
              </div>
              <div className="tar-filter" role="group" aria-label="Proyección">
                <span className="tar-filter-label">Proyección</span>
                <button type="button" className="tar-room" aria-pressed={projectionTab === ''} onClick={() => setProjectionTab('')}>2D y 3D</button>
                {projectionOptions.map(([code, name]) => (
                  <button key={code} type="button" className="tar-room" aria-pressed={projectionTab === code} onClick={() => setProjectionTab(code)}>
                    {code === '3d' ? <Glasses size={15} aria-hidden="true" /> : <Film size={15} aria-hidden="true" />}Solo {name}
                  </button>
                ))}
                <button type="button" className="btn btn-ghost btn-small tar-unused" aria-pressed={expandAll} onClick={() => setExpandAll(value => !value)}>
                  {expandAll ? 'Compactar tarjetas' : 'Abrir todas'}
                </button>
                {hiddenCount > 0 && (
                  <button type="button" className="btn btn-ghost btn-small" aria-pressed={showHidden} onClick={() => setShowHidden(value => !value)}>
                    {showHidden ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                    {showHidden ? 'Ocultar las de prueba y sin salas' : `Ver ocultas (${hiddenCount})`}
                  </button>
                )}
              </div>
            </div>

            {sections.length === 0 && <p className="notice small">No hay precios con ese filtro.</p>}
            {sections.map(section => (
              <section key={section.code} className="tar-group" aria-label={`Sala ${section.name}`}>
              <div className={`tar-cards${section.rows.length > 2 ? ' is-compact' : ''}`}>
                {section.rows.map(({ row, index }) => {
                  const rowKey = `${row.roomType.code}|${row.projection.code}`
                  const types = typesForRow(row, shownTypes)
                  const isChanged = (type: TicketType) => changedKeys.has(`${rowKey}|${type.id}`)
                  // Primero los que tienen precio (General al frente); los que no, en «Otros».
                  const priced = types.filter(type => row.prices[type.id] != null || isChanged(type))
                    .sort((a, b) => Number(baseName(b.name).includes('general')) - Number(baseName(a.name).includes('general')))
                  const others = types.filter(type => !priced.includes(type))
                  const main = priced[0]
                  const hasIssue = [...changedKeys].some(key => key.startsWith(`${rowKey}|`)) || [...tooHigh].some(key => key.startsWith(`${rowKey}|`)) || (priced.length > 0 && row.onlineFeeCents === null)
                  // Cerrada muestra los primeros 3 con precio; «Ver más» enseña todos los que tienen precio, el cargo en línea y los lentes.
                  const open = expandAll || expanded.has(rowKey) || hasIssue || (section.rows.length <= 2 && priced.length <= 6)
                  const showOthers = withOthers.has(rowKey)
                  const shown = [...(open ? priced : priced.slice(0, PREVIEW)), ...(showOthers ? others : [])]
                  const hiddenCount = open ? 0 : priced.length - Math.min(PREVIEW, priced.length) + 1 + (row.projection.code === '3d' ? 1 : 0)
                  const original = built[index]
                  const base = rows.find(other => other.roomType.code === row.roomType.code && other.projection.code === '2d')
                  const extra = generalType && base && base !== row && row.prices[generalType.id] != null && base.prices[generalType.id] != null
                    ? row.prices[generalType.id]! - base.prices[generalType.id]! : null
                  const is3d = row.projection.code === '3d'
                  return (
                    <article key={rowKey} className={`panel tar-card${row.inUse ? '' : ' is-off'}`}>
                      <header className="tar-card-head">
                        <span className="tar-card-badge">{row.projection.name}</span>
                        <div>
                          <h3>{row.roomType.name} {row.projection.name}</h3>
                          <p>{!row.inUse ? 'Ninguna sala la ofrece hoy: no se vende'
                            : extra !== null ? `${extra >= 0 ? '+' : '−'}${formatMoney(Math.abs(extra))} sobre 2D en General` : 'Precio de cada boleto'}</p>
                        </div>
                      </header>
                      <ul className="tar-lines">
                        {shown.map(type => {
                          const changed = changedKeys.has(`${rowKey}|${type.id}`)
                          const before = original?.prices[type.id] ?? null
                          const over = tooHigh.has(`${rowKey}|${type.id}`)
                          const Icon = typeIcon(type)
                          return (
                            <li key={type.id} className={`${changed ? 'tar-changed' : ''}${type === main ? ' is-main' : ''}${others.includes(type) ? ' is-other' : ''}`}>
                              <span className="tar-line-icon" aria-hidden="true"><Icon size={16} /></span>
                              <span className="tar-line-label">
                                {type.name}
                                {over ? <small className="tar-over">Pasa del tope</small>
                                  : changed ? <small className="tar-before">antes {before === null ? 'sin precio' : formatMoney(before)}</small>
                                  : type.description ? <small>{type.description}</small> : null}
                              </span>
                              <MoneyInput value={row.prices[type.id] ?? null} onChange={v => updateRow(index, r => ({ ...r, prices: { ...r.prices, [type.id]: v } }))}
                                label={`${type.name}, ${row.roomType.name} ${row.projection.name}`} placeholder="—" invalid={over} />
                            </li>
                          )
                        })}
                        {open && <li className={`tar-line-fee${changedKeys.has(`${rowKey}|fee`) ? ' tar-changed' : ''}`}>
                          <span className="tar-line-icon" aria-hidden="true"><Globe size={16} /></span>
                          <span className="tar-line-label">Cargo en línea<small>{tooHigh.has(`${rowKey}|fee`) ? 'Pasa del tope' : 'Por boleto en web o app'}</small></span>
                          <MoneyInput value={row.onlineFeeCents} onChange={v => updateRow(index, r => ({ ...r, onlineFeeCents: v }))}
                            label={`Cargo en línea, ${row.roomType.name} ${row.projection.name}`} invalid={row.onlineFeeCents === null || tooHigh.has(`${rowKey}|fee`)} />
                        </li>}
                        {open && is3d && (
                          <li className="tar-line-note">
                            <span className="tar-line-icon" aria-hidden="true"><Glasses size={16} /></span>
                            <span className="tar-line-label">Lentes 3D<small>Se suma aparte en el ticket</small></span>
                            <strong>{glasses ? formatMoney(glasses) : 'Sin cargo'}</strong>
                          </li>
                        )}
                        {!priced.length && !showOthers && <li className="tar-line-empty">Sin precios todavía.</li>}
                      </ul>
                      <div className="tar-card-foot">
                        {(hiddenCount > 0 || (open && expanded.has(rowKey))) && !expandAll && !hasIssue && (
                          <button type="button" className="tar-more" aria-expanded={open} onClick={() => toggleCard(rowKey)}>
                            {open ? 'Ver menos' : `Ver más (${hiddenCount})`}
                          </button>
                        )}
                        {others.length > 0 && (
                          <button type="button" className="tar-others" aria-pressed={showOthers} onClick={() => toggleOthers(rowKey)}>
                            {showOthers ? 'Ocultar otros' : `Otros sin precio (${others.length})`}
                          </button>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
              </section>
            ))}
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
          {(ticketTypes.data ?? []).some(type => looksLikeTest(type.name, type.description)) && (
            <button type="button" className="btn btn-ghost btn-small tar-spaced" aria-pressed={showHidden} onClick={() => setShowHidden(value => !value)}>
              {showHidden ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
              {showHidden ? 'Ocultar los de prueba' : 'Ver los de prueba'}
            </button>
          )}
          {!store.chainAdmin && <p className="notice small tar-spaced">Los tipos de boleto son de toda la cadena: solo el administrador los crea o modifica.</p>}
          <StateView loading={ticketTypes.isPending} error={ticketTypes.error} skeleton="cards" empty={!ticketTypes.data?.length} emptyTitle="Sin tipos de boleto" onRetry={() => void ticketTypes.refetch()}>
            <ul className="tar-types" role="list">
              {ticketTypes.data?.filter(type => showHidden || !looksLikeTest(type.name, type.description)).map(type => (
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
                    {type.active === false && <span className="tag">Inactivo</span>}
                    {type.fixedPriceCents === null && type.active !== false && (type.roomTypes || type.projections) && (
                      <span className="tag">Solo {[
                        type.roomTypes?.map(code => reference?.roomTypes.find(t => t.code === code)?.name ?? code).join(', '),
                        type.projections?.map(code => reference?.projections.find(p => p.code === code)?.name ?? code).join(', ')
                      ].filter(Boolean).join(' · ')}</span>
                    )}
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
