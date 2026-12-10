/**
 * Agregar funciones de una película en un complejo: cuántas en el día, cuántas de cada versión
 * (idioma, tipo de sala y proyección), un bloque sugerido que se edita a mano y se ve en el
 * calendario, y repetirlo en la semana. Sábado y domingo pueden tener otro plan, y cualquier día
 * puede cambiarse por separado. El servidor revisa cada función al previsualizar y al crear.
 */
import { useEffect, useEffectEvent, useRef, useState, type CSSProperties } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, CalendarPlus, Check, FilePlus2, Pencil, Plus, RotateCcw, Sparkles, Trash2, X } from 'lucide-react'
import ScheduleTabs, { ScheduleHead } from './ScheduleTabs'
import MoviePicker from './MoviePicker'
import TimeField from './TimeField'
import RoomDayGrid, { type GridBlock, type GridDrag } from './RoomDayGrid'
import { dayLetter, dayName, isWeekend, weekDates, weekLabel, weekStart } from './carteleraWeek'
import { blocksFor, clock, existingLook, inactiveStarts, minutesOf, moveProblem, movieHue } from './dayCalendar'
import { clashes, freeRoom, roomsFor, suggest, type Busy, type SuggestRoom } from './suggest'
import { draftBlocksOn, draftBusy, draftCount, draftKey, loadDraft, loadDraftDays, saveDraft, saveDraftDays, type DraftEntry } from './screeningDraft'
import { keys, useMovies, useRooms, useScreenings } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { ScreeningItem } from '@/domain/models'
import ActionButton from '@/shared/ui/ActionButton'
import StateView from '@/shared/ui/StateView'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { addDays, formatDate, isIsoDate } from '@/shared/lib/datetime'
import { newIdempotencyKey } from '@/shared/lib/ids'
import './ScheduleView.css'
import ComplexPicker from '@/shared/ui/ComplexPicker'
import { initialComplex, rememberComplex } from './lastComplex'

interface Version { id: string; language: string; roomType: string; projection: string; count: number }
interface Slot { id: string; versionId: string; roomId: string; start: number }
interface DayPlan { versions: Version[]; first: string; last: string; slots: Slot[] }
type PlanKey = 'weekday' | 'weekend'
/** Lo que se guarda de la pantalla para reabrir una película del borrador. */
interface EditorState {
  date: string
  days: string[]
  plans: Record<PlanKey, DayPlan>
  overrides: Record<string, Slot[]>
  weekendApart: boolean
  presalePick: string[] | null
}

let seq = 0
const uid = () => `n${Date.now().toString(36)}-${++seq}`
const toTime = (m: number) => clock(m).replace(' (+1)', '')

export default function AddScreeningsView() {
  const store = useSession()
  const { screenings: port } = useServices()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const today = store.today()
  const cleaning = store.reference?.limits.cleaningMinutes ?? 20
  const idempotencyKey = useRef<string | null>(null)

  /* Complejo, película y día */
  const complexParam = params.get('complejo')
  const dateParam = params.get('fecha') ?? ''
  const [complexId, setComplexId] = useState(() => initialComplex(complexParam, store.complexes.map(c => c.id)))
  useEffect(() => rememberComplex(complexId), [complexId])
  // Si hay borrador, sus días mandan: son los de todas sus películas.
  const [savedDays] = useState(() => {
    const key = draftKey(store.session.user?.id ?? 'anonimo', complexId)
    return loadDraft(key, today).length ? loadDraftDays(key, today) : null
  })
  const [date, setDate] = useState(savedDays?.date ?? (isIsoDate(dateParam) && dateParam >= today ? dateParam : addDays(today, 1)))
  const movies = useMovies()
  // La película se escribe y se elige de la lista. Sin escribir nada, vale la que venga en la dirección.
  const [moviePick, setMoviePick] = useState<string | null>(null)
  const movie = movies.data?.find(m => m.id === (moviePick ?? params.get('pelicula')))
  const categoryName = (code: string) => store.reference?.movieCategories.find(c => c.code === code)?.name ?? code
  const movieId = movie?.id ?? ''
  const duration = movie?.durationMinutes ?? 0
  const rooms = useRooms(complexId || null)
  // Las salas sin plano de asientos no se ofrecen: sus funciones quedarían sin asientos.
  const roomList = (rooms.data ?? []).filter(r => r.hasSeatTemplate !== false).sort((a, b) => a.number - b.number)
  const plain: SuggestRoom[] = roomList.map(r => ({ id: r.id, number: r.number, type: r.type.code, projections: r.projections.map(p => p.code) }))
  const roomNumber = (id: string) => roomList.find(r => r.id === id)?.number

  /* Versiones que existen en este complejo: tipo de sala + proyección con al menos una sala */
  const name = (list: { code: string; name: string }[] | undefined, code: string) => list?.find(x => x.code === code)?.name ?? code
  const languages = store.reference?.languages ?? []
  const roomTypes = [...new Set(plain.map(r => r.type))]
  const projectionsFor = (type: string) => [...new Set(plain.filter(r => r.type === type).flatMap(r => r.projections))]
  const newVersion = (count: number, language = languages[0]?.code ?? 'es'): Version => {
    const type = roomTypes.includes('traditional') ? 'traditional' : roomTypes[0] ?? ''
    const projections = projectionsFor(type)
    return { id: uid(), language, roomType: type, projection: projections.includes('2d') ? '2d' : projections[0] ?? '', count }
  }

  /* Planes: uno para todos los días y, si se pide, otro para sábado y domingo. Cada día puede cambiarse aparte. */
  const blankPlan = (): DayPlan => ({ versions: [], first: '10:00', last: '23:30', slots: [] })
  const [plans, setPlans] = useState<Record<PlanKey, DayPlan>>({ weekday: blankPlan(), weekend: blankPlan() })
  const [overrides, setOverrides] = useState<Record<string, Slot[]>>({})
  const [weekendApart, setWeekendApart] = useState(false)
  const [editing, setEditing] = useState<PlanKey>('weekday')
  const planKey: PlanKey = weekendApart ? editing : 'weekday'
  const plan = plans[planKey]
  // Sin versiones todavía: una de 4 funciones en Español 2D tradicional. El total es la suma de las versiones.
  const versions = plan.versions.length || !roomTypes.length ? plan.versions : [{ ...newVersion(4), id: 'v-inicial' }]
  const total = versions.reduce((sum, v) => sum + v.count, 0)

  /* Días: el elegido y, si se repite, otros de su semana de cartelera */
  const [days, setDays] = useState<string[]>(savedDays?.days ?? [date])
  const chosenDays = [...new Set([date, ...days])].filter(d => d >= today).sort()
  const week = weekDates(weekStart(date))
  const hasWeekend = chosenDays.some(isWeekend)
  const planOf = (day: string): PlanKey => weekendApart && isWeekend(day) ? 'weekend' : 'weekday'
  const planDays = chosenDays.filter(d => planOf(d) === planKey)
  // null: se edita el plan de todos los días; una fecha: solo ese día.
  const [targetPick, setTarget] = useState<string | null>(null)
  const target = targetPick && planDays.includes(targetPick) ? targetPick : null
  const viewDate = target ?? planDays[0] ?? date
  const slotsOf = (day: string) => overrides[day] ?? plans[planOf(day)].slots

  /* Preventa (funcion.es_preventa): por día. Viene marcada si la película está en Preventa; se puede cambiar. */
  const movieInPresale = movie?.category === 'preventa'
  const [presalePick, setPresalePick] = useState<string[] | null>(null)
  const presaleDays = (presalePick ?? (movieInPresale ? chosenDays : [])).filter(d => chosenDays.includes(d))

  /* Borrador: películas ya acomodadas que aún no se crean. Por usuario y complejo; se guarda en el navegador. */
  const storageKey = draftKey(store.session.user?.id ?? 'anonimo', complexId)
  const [draftState, setDraftState] = useState(() => ({ key: storageKey, entries: loadDraft<EditorState>(storageKey, today) }))
  if (draftState.key !== storageKey) setDraftState({ key: storageKey, entries: loadDraft<EditorState>(storageKey, today) })
  const entries = draftState.key === storageKey ? draftState.entries : []
  const updateDraft = (next: DraftEntry<EditorState>[]) => {
    setDraftState({ key: storageKey, entries: next })
    saveDraft(storageKey, next)
  }
  // La película que se está corrigiendo no cuenta como ocupada: sus funciones están en la pantalla.
  const [editingEntry, setEditingEntry] = useState<string | null>(null)
  const pendingOthers = entries.filter(e => e.id !== editingEntry)

  /** Cambios al plan: las versiones o la sugerencia descartan los cambios por día de ese plan. */
  const setPlan = (changes: Partial<DayPlan>, keepDays = false) => {
    setPlans(all => ({ ...all, [planKey]: { ...all[planKey], ...changes } }))
    if (!keepDays) setOverrides(all => Object.fromEntries(Object.entries(all).filter(([day]) => planOf(day) !== planKey)))
  }
  const updateVersion = (id: string, changes: Partial<Version>) => setPlan({
    versions: versions.map(v => {
      if (v.id !== id) return v
      const next = { ...v, ...changes }
      // Al cambiar el tipo de sala, la proyección debe existir en ese tipo.
      if (changes.roomType && !projectionsFor(next.roomType).includes(next.projection)) next.projection = projectionsFor(next.roomType)[0] ?? ''
      return next
    }),
    slots: []
  })

  /* Ocupación */
  const from = addDays(chosenDays[0] ?? date, -1)
  const to = chosenDays.at(-1) ?? date
  const booked = useScreenings({ from, to, complexId })
  /** Funciones nuevas del día anterior (si también se programa) que pasan de la medianoche. */
  const carriedNew = (day: string) => {
    const previous = addDays(day, -1)
    return chosenDays.includes(previous) ? slotsOf(previous).filter(s => s.start + duration + cleaning > 1440) : []
  }
  /** Lo ya programado ese día (funciones activas), con su limpieza, y las horas de inicio de las inactivas. */
  const bookedBusy = (day: string): Busy[] => [
    ...roomList.flatMap(room => blocksFor(room.id, (booked.data ?? []).filter(s => s.active), day, cleaning)
      .map(b => ({ roomId: room.id, start: b.start, end: b.cleanEnd }))),
    ...inactiveStarts(booked.data ?? [], day)
  ]
  /**
   * Los días elegidos aplican a todo el borrador: las funciones de cada película se vuelven a armar con sus
   * horarios guardados en los días de ahora. Donde su sala esté ocupada (lo programado o las películas anteriores
   * del borrador), pasa a otra compatible y libre; si no hay, se queda y la revisión la marcará.
   */
  const draftClashes = new Map<string, number>()
  function deriveDraft(list: DraftEntry<EditorState>[]): DraftEntry<EditorState>[] {
    const done: DraftEntry<EditorState>[] = []
    const nowMinutes = minutesOf(store.nowTime())
    for (const entry of list) {
      const e = entry.editor
      if (!e?.plans) { done.push(entry); continue }
      const inPresale = movies.data?.find(m => m.id === entry.movieId)?.category === 'preventa'
      const own: ScreeningItem[] = []
      for (const day of chosenDays) {
        const dayPlan = e.plans[e.weekendApart && isWeekend(day) ? 'weekend' : 'weekday']
        const busy = [...bookedBusy(day), ...draftBusy([...done, { ...entry, items: own }], day, cleaning)]
        const placed: Slot[] = []
        for (const slot of [...(e.overrides[day] ?? dayPlan.slots)].sort((a, b) => a.start - b.start)) {
          const v = dayPlan.versions.find(x => x.id === slot.versionId)
          // Hoy, lo que ya pasó no se puede crear: no se incluye.
          if (!v || (day === today && slot.start <= nowMinutes)) continue
          const free = freeRoom(roomsFor(plain, v.roomType, v.projection), slot.roomId, slot.start, placed, busy, entry.durationMinutes, cleaning)
          if (!free) draftClashes.set(entry.id, (draftClashes.get(entry.id) ?? 0) + 1)
          const roomId = free ?? slot.roomId
          placed.push({ ...slot, roomId })
          own.push({ movieId: entry.movieId, complexId, roomId, date: day, startTime: toTime(slot.start), projection: v.projection, language: v.language,
            isPresale: e.presalePick ? e.presalePick.includes(day) : inPresale })
        }
      }
      done.push({ ...entry, items: own })
    }
    return done
  }
  const others = deriveDraft(pendingOthers)
  // Lo que muestra el panel: las películas con sus funciones en los días de ahora.
  const shownEntries = entries.map(e => others.find(d => d.id === e.id) ?? e)
  const busyOn = (day: string): Busy[] => [
    ...bookedBusy(day),
    ...carriedNew(day).map(s => ({ roomId: s.roomId, start: s.start - 1440, end: s.start + duration + cleaning - 1440 })),
    ...draftBusy(others, day, cleaning)
  ]

  /* Bloque sugerido */
  function suggestPlan() {
    if (!movie) return toast('Elige la película.', 'error')
    if (!total) return toast('Indica cuántas funciones de cada versión.', 'error')
    const day = planDays[0] ?? date
    const nowFloor = day === today ? minutesOf(store.nowTime()) + 5 : 0
    const result = suggest({
      versions, rooms: plain, busy: busyOn(day), durationMinutes: duration, cleaningMinutes: cleaning,
      first: Math.max(minutesOf(plan.first), nowFloor), last: minutesOf(plan.last)
    })
    const fresh = result.placements.map(p => ({ id: uid(), ...p }))
    setPlan({ versions, slots: fresh })
    // Los demás días pueden tener otras funciones: donde choque, se cambia de sala ese día.
    const fitted = fitDays(() => fresh, planDays.filter(d => d !== day))
    setOverrides(all => ({ ...all, ...fitted }))
    setTarget(null)
    const missing = Object.values(result.unplaced).reduce((a, b) => a + b, 0)
    if (missing) toast(`No ${missing === 1 ? 'cupo' : 'cupieron'} ${missing} ${missing === 1 ? 'función' : 'funciones'}. Revisa las versiones o amplía el horario.`, 'error')
  }

  /* Edición a mano: del plan o de un solo día */
  // Por sala y, dentro de cada sala, por hora.
  const slots = [...(target ? slotsOf(target) : plan.slots)].sort((a, b) => (roomNumber(a.roomId) ?? 0) - (roomNumber(b.roomId) ?? 0) || a.start - b.start)
  const setSlots = (next: Slot[]) => target ? setOverrides(all => ({ ...all, [target]: next })) : setPlan({ versions, slots: next }, true)
  const bad = clashes(slots, busyOn(viewDate), duration, cleaning)
  const [moved, setMoved] = useState<Record<string, string>>({})
  const versionOf = (id: string) => versions.find(v => v.id === id)
  const versionLabel = (v: Version | undefined) => v ? `${name(languages, v.language)} · ${name(store.reference?.roomTypes, v.roomType)} ${name(store.reference?.projections, v.projection)}` : ''
  const matchingFor = (versionId: string) => {
    const v = versionOf(versionId)
    return v ? roomsFor(plain, v.roomType, v.projection) : []
  }
  /** Cambiar la hora: si choca en su sala, pasa sola a otra compatible y libre. */
  function changeTime(slot: Slot, start: number) {
    const others = slots.filter(s => s.id !== slot.id)
    const room = freeRoom(matchingFor(slot.versionId), slot.roomId, start, others, busyOn(viewDate), duration, cleaning)
    setSlots(slots.map(s => s.id === slot.id ? { ...s, start, roomId: room ?? s.roomId } : s))
    setMoved(all => {
      const { [slot.id]: _, ...rest } = all
      return room && room !== slot.roomId ? { ...rest, [slot.id]: `Pasó a la sala ${roomNumber(room)}: la ${roomNumber(slot.roomId)} estaba ocupada` } : rest
    })
  }
  const changeRoom = (slot: Slot, roomId: string) => {
    setSlots(slots.map(s => s.id === slot.id ? { ...s, roomId } : s))
    setMoved(({ [slot.id]: _, ...rest }) => rest)
  }
  const removeSlot = (id: string) => setSlots(slots.filter(s => s.id !== id))
  function addSlot(versionId: string) {
    const matching = matchingFor(versionId)
    if (!matching.length) return
    const latest = Math.max(minutesOf(plan.first), ...slots.map(s => s.start + duration + cleaning))
    const start = Math.ceil(Math.min(latest, minutesOf(plan.last)) / 5) * 5
    const room = freeRoom(matching, matching[0]!.id, start, slots, busyOn(viewDate), duration, cleaning) ?? matching[0]!.id
    setSlots([...slots, { id: uid(), versionId, roomId: room, start }])
  }
  // Choques por día, para saber qué día hay que ajustar.
  const dayClashes = (day: string) => clashes(slotsOf(day), busyOn(day), duration, cleaning).size
  /** En los días donde algo choca, cada función pasa a otra sala compatible libre ese día, si la hay. */
  function fitDays(base: (day: string) => Slot[], days: string[]): Record<string, Slot[]> {
    const fitted: Record<string, Slot[]> = {}
    for (const day of days) {
      const busy = busyOn(day)
      const daySlots = [...base(day)].sort((a, b) => a.start - b.start)
      if (!clashes(daySlots, busy, duration, cleaning).size) continue
      const placed: Slot[] = []
      for (const s of daySlots) {
        const room = freeRoom(matchingFor(s.versionId), s.roomId, s.start, placed, busy, duration, cleaning)
        placed.push({ ...s, roomId: room ?? s.roomId })
      }
      fitted[day] = placed
    }
    return fitted
  }
  const clashingDays = planDays.filter(day => dayClashes(day) > 0)
  function fitClashingDays() {
    const fitted = fitDays(slotsOf, clashingDays)
    setOverrides(all => ({ ...all, ...fitted }))
    const still = Object.entries(fitted).filter(([day, s]) => clashes(s, busyOn(day), duration, cleaning).size > 0).length
    toast(still
      ? `Se reacomodaron las salas. En ${still} ${still === 1 ? 'día' : 'días'} hay funciones sin ninguna sala libre: cambia la hora o quítalas.`
      : 'Se reacomodaron las salas de los días que chocaban.', still ? 'error' : 'success')
  }

  /* Calendario */
  const gridBlocks: GridBlock[] = [
    ...roomList.flatMap(room => blocksFor(room.id, booked.data ?? [], viewDate, cleaning).map(b => {
      const { kind, note } = existingLook(b.screening)
      return {
        id: b.screening.id, roomId: room.id, start: b.start, end: b.end, cleanEnd: b.cleanEnd, hue: movieHue(b.screening.movieId), carried: b.carried,
        title: b.screening.movieTitle, detail: `${b.carried ? 'Del día anterior · ' : ''}${b.screening.startTime}–${b.screening.endTime} · ${note}`,
        kind, label: `${b.screening.movieTitle}, ${note}, a las ${b.screening.startTime}`
      }
    })),
    ...slots.map(s => {
      const v = versionOf(s.versionId)
      return {
        id: s.id, roomId: s.roomId, start: s.start, end: s.start + duration, cleanEnd: s.start + duration + cleaning, hue: movieHue(movieId),
        title: movie?.title ?? '', detail: `${presaleDays.includes(viewDate) ? 'Preventa · ' : ''}${toTime(s.start)}–${clock(s.start + duration)} · ${versionLabel(v)}`,
        kind: bad.has(s.id) ? 'conflict' as const : 'proposed' as const, movable: true,
        label: `Nueva: ${movie?.title}, ${toTime(s.start)}, ${versionLabel(v)}${bad.has(s.id) ? ', choca con otra función' : ''}`
      }
    }),
    // Las nuevas de la noche anterior que pasan de la medianoche.
    ...carriedNew(viewDate).map(s => ({
      id: `anterior-${s.id}`, roomId: s.roomId, start: s.start - 1440, end: s.start + duration - 1440, cleanEnd: s.start + duration + cleaning - 1440,
      hue: movieHue(movieId), carried: true, title: movie?.title ?? '', kind: 'proposed' as const,
      detail: `Del día anterior · ${toTime(s.start)}–${clock(s.start + duration).replace(' (+1)', '')}`,
      label: `Nueva del día anterior: ${movie?.title}, ${toTime(s.start)}`
    })),
    // Las otras películas del borrador: aún no existen, pero ya apartan su sala.
    ...draftBlocksOn(others, viewDate, cleaning).map(b => ({
      id: `borrador-${b.entry.id}-${b.index}`, roomId: b.item.roomId, start: b.start, end: b.end, cleanEnd: b.cleanEnd,
      hue: movieHue(b.entry.movieId), carried: b.carried, title: b.entry.movieTitle, kind: 'draft' as const,
      detail: `${b.carried ? 'Del día anterior · ' : ''}${b.item.startTime}–${clock(minutesOf(b.item.startTime) + b.entry.durationMinutes).replace(' (+1)', '')} · en el borrador`,
      label: `${b.entry.movieTitle} del borrador, ${b.item.startTime}`,
      // Clic: se abre esa película para editarla.
      action: 'Editar', onClick: () => void openEntry(b.entry)
    }))
  ]

  /* Arrastrar las funciones nuevas: solo cambian la propuesta; nada se guarda hasta «Crear funciones». */
  const drag: GridDrag = {
    canHost: (id, roomId) => {
      const slot = slots.find(s => s.id === id)
      return !!slot && matchingFor(slot.versionId).some(r => r.id === roomId)
    },
    check: (id, roomId, start) => {
      const slot = slots.find(s => s.id === id)
      if (!slot) return 'Esta función ya no está en la propuesta.'
      const v = versionOf(slot.versionId)
      // Lo que ya se dibuja en esa sala: programadas activas, las demás nuevas y las de la noche anterior.
      const occupied = gridBlocks.filter(b => b.roomId === roomId && b.kind !== 'inactive' && b.kind !== 'cancelled')
        .map(b => ({ id: b.id, start: b.start, cleanEnd: b.cleanEnd, title: b.title }))
      return moveProblem({
        start, length: duration + cleaning, occupied, movingId: id,
        earliest: viewDate === today ? minutesOf(store.nowTime()) : -1,
        projects: matchingFor(slot.versionId).some(r => r.id === roomId),
        roomNumber: roomNumber(roomId) ?? 0, projectionName: v ? name(store.reference?.projections, v.projection) : ''
      })
    },
    onDrop: (id, roomId, start, problem) => {
      if (problem) return toast(problem, 'error')
      change(() => {
        setSlots(slots.map(s => s.id === id ? { ...s, roomId, start } : s))
        setMoved(({ [id]: _, ...rest }) => rest)
      })
    }
  }

  /* Revisar y crear: cada día con su plan o con sus cambios */
  const items: ScreeningItem[] = chosenDays.flatMap(day => [...slotsOf(day)].sort((a, b) => a.start - b.start).flatMap(s => {
    const v = plans[planOf(day)].versions.find(x => x.id === s.versionId) ?? (s.versionId === 'v-inicial' ? versions[0] : undefined)
    return v ? [{ movieId, complexId, roomId: s.roomId, date: day, startTime: toTime(s.start), projection: v.projection, language: v.language,
      isPresale: presaleDays.includes(day) }] : []
  }))
  // Se revisa y se crea todo junto: las películas del borrador y la que está en pantalla.
  const allItems = [...others.flatMap(e => e.items), ...items]
  const movieCount = new Set(allItems.map(i => i.movieId)).size
  const maxBatch = store.reference?.limits.maxScreeningsPerBatch ?? 1000
  const [reviewing, setReviewing] = useState(false)
  const [excluded, setExcluded] = useState<number[]>([])
  const preview = useQuery({
    queryKey: ['screening-list-preview', allItems],
    queryFn: ({ signal }) => port.previewList(allItems, signal),
    enabled: reviewing && allItems.length > 0,
    staleTime: 0,
    refetchOnWindowFocus: false
  })
  const rows = preview.data?.rows ?? []
  const chosen = rows.map((row, index) => ({ row, index })).filter(({ row, index }) => !row.problem && !excluded.includes(index))
  const problems = rows.filter(row => row.problem).length

  const create = useMutation({
    mutationFn: () => {
      idempotencyKey.current ??= newIdempotencyKey()
      return port.createList(chosen.map(({ index }) => allItems[index]!), idempotencyKey.current)
    },
    onSuccess: created => {
      idempotencyKey.current = null
      // Ya existen: el borrador se vacía (lo desmarcado o con problema no se conserva).
      updateDraft([])
      void queryClient.invalidateQueries({ queryKey: keys.allScreenings() })
      void queryClient.invalidateQueries({ queryKey: keys.movies() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      const ids = created.map(s => s.id)
      toast(`Se programaron ${created.length} ${created.length === 1 ? 'función' : 'funciones'}.`, 'success', {
        label: 'Deshacer',
        run: () => void port.remove(ids).then(() => {
          void queryClient.invalidateQueries({ queryKey: keys.allScreenings() })
          toast('Se deshizo la programación.', 'info')
        }).catch(toastError)
      })
      void navigate(`/funciones/programar?modo=calendario&complejo=${encodeURIComponent(complexId)}&fecha=${[...new Set(allItems.map(i => i.date))].sort()[0] ?? date}`)
    },
    onError: error => {
      toastError(error)
      void preview.refetch()
    }
  })

  function change(apply: () => void) {
    apply()
    setReviewing(false)
    setExcluded([])
  }
  const clearAll = () => {
    setPlans(all => ({ weekday: { ...all.weekday, slots: [] }, weekend: { ...all.weekend, slots: [] } }))
    setOverrides({})
    setTarget(null)
  }
  const lastAuto = useRef<string | null>(null)
  /** Otro cine: todo empieza de nuevo (película, días, versiones, horarios y preventa); solo se conserva el día. */
  const switchComplex = (next: string) => {
    setComplexId(next)
    setMoviePick('')
    setDays([date])
    setPlans({ weekday: blankPlan(), weekend: blankPlan() })
    setOverrides({})
    setTarget(null)
    setMoved({})
    setWeekendApart(false)
    setEditing('weekday')
    setPresalePick(null)
    setExcluded([])
    setReviewing(false)
    lastAuto.current = null
  }
  /** Cambia los días. Si de varios días se vuelve a uno solo, la programación empieza de nuevo. */
  /** Cambia los días de todo el borrador. Los horarios se conservan: se repiten en los días que queden. */
  const pickDays = (next: string[]) => {
    setDays(next)
    if (![...new Set([date, ...next])].some(d => d >= today && isWeekend(d))) setEditing('weekday')
  }
  /** Deja la pantalla lista para la siguiente película; conserva el complejo y los días. */
  function resetEditor() {
    setMoviePick('')
    setPlans({ weekday: blankPlan(), weekend: blankPlan() })
    setOverrides({})
    setTarget(null)
    setMoved({})
    setWeekendApart(false)
    setEditing('weekday')
    setPresalePick(null)
    setEditingEntry(null)
    setReviewing(false)
    setExcluded([])
    lastAuto.current = null
  }
  /** La película en pantalla como entrada del borrador. */
  const currentEntry = (id: string): DraftEntry<EditorState> | null => movie ? {
    id, movieId, movieTitle: movie.title, durationMinutes: duration, items,
    editor: { date, days, plans: { ...plans, [planKey]: { ...plan, versions } }, overrides, weekendApart, presalePick }
  } : null
  /** El borrador con la película que se edita tal como está en pantalla. */
  const withEditing = () => {
    const current = editingEntry ? currentEntry(editingEntry) : null
    return current ? shownEntries.map(e => e.id === editingEntry ? current : e) : shownEntries
  }
  // Lo que se cambia en una película del borrador se guarda solo: al recargar o cambiar de película no se pierde.
  const editingSnapshot = editingEntry ? JSON.stringify(currentEntry(editingEntry)) : null
  const persistEditing = useEffectEvent(() => saveDraft(storageKey, withEditing()))
  // Los días también se guardan mientras haya borrador, para encontrarlo igual al volver.
  const daysSnapshot = entries.length ? JSON.stringify({ date, days: chosenDays }) : null
  useEffect(() => { saveDraftDays(storageKey, daysSnapshot ? JSON.parse(daysSnapshot) as { date: string; days: string[] } : null) }, [storageKey, daysSnapshot])
  useEffect(() => { if (editingSnapshot) persistEditing() }, [editingSnapshot])
  /** Cómo estaba la película al abrirla, para «Deshacer cambios». */
  const openedAs = useRef<DraftEntry<EditorState> | null>(null)

  function addToDraft() {
    const entry = currentEntry(uid())
    if (!entry || !items.length) return
    updateDraft([...shownEntries, entry])
    toast(`${entry.movieTitle} quedó en el borrador con ${items.length} ${items.length === 1 ? 'función' : 'funciones'}. Elige la siguiente película.`, 'success')
    resetEditor()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  /** Termina de editar: lo de pantalla ya está en el borrador. */
  function finishEditing() {
    updateDraft(withEditing())
    resetEditor()
  }
  function undoEditing() {
    const before = openedAs.current
    if (before) updateDraft(shownEntries.map(e => e.id === before.id ? before : e))
    resetEditor()
    toast('Se deshicieron los cambios de la película.', 'info')
  }
  /** Lo que hay en pantalla y aún no está en el borrador. */
  const unsaved = !!movie && items.length > 0 && !editingEntry
  async function openEntry(entry: DraftEntry<EditorState>) {
    if (entry.id === editingEntry) return
    if (unsaved && !await confirmAction({
      title: 'Cambiar de película', text: `Los horarios de ${movie?.title} no están en el borrador y se perderán.`, confirmLabel: 'Descartar', danger: true
    })) return
    // La que se estaba editando ya queda guardada tal como está.
    if (editingEntry) updateDraft(withEditing())
    openedAs.current = entry
    const e = entry.editor
    resetEditor()
    setMoviePick(entry.movieId)
    // Los días no cambian: son los de todo el borrador.
    if (e) {
      setPlans(e.plans)
      setOverrides(e.overrides)
      setWeekendApart(e.weekendApart)
      setPresalePick(e.presalePick)
    }
    setEditingEntry(entry.id)
  }
  function removeEntry(entry: DraftEntry<EditorState>) {
    const before = entries
    updateDraft(entries.filter(e => e.id !== entry.id))
    if (editingEntry === entry.id) resetEditor()
    toast(`Se quitó ${entry.movieTitle} del borrador.`, 'info', { label: 'Deshacer', run: () => updateDraft(before) })
  }
  async function clearDraft() {
    if (!await confirmAction({ title: 'Vaciar el borrador', text: `Se quitarán ${entries.length} ${entries.length === 1 ? 'película' : 'películas'} con ${draftCount(entries)} funciones sin crear.`, confirmLabel: 'Vaciar', danger: true })) return
    updateDraft([])
    if (editingEntry) setEditingEntry(null)
  }
  const daysText = (entry: DraftEntry) => {
    const dates = [...new Set(entry.items.map(i => i.date))].sort()
    return dates.length === 1 ? `${dayName(dates[0]!)} ${formatDate(dates[0]!, 'short')}` : `${dates.length} días, ${formatDate(dates[0]!, 'short')} – ${formatDate(dates.at(-1)!, 'short')}`
  }

  /*
   * Sugerencia automática: en cuanto hay película y alguna versión con funciones
   * (y ya se sabe qué está ocupado), se proponen los horarios sin pulsar nada. Solo cuando no hay
   * horarios todavía y una sola vez por configuración: si se borran a mano, no vuelven solos.
   */
  const autoKey = movie && total > 0 && !plan.slots.length && roomList.length > 0 && booked.isSuccess && !booked.isFetching
    ? JSON.stringify([movieId, complexId, planKey, plan.first, plan.last, chosenDays, versions.map(v => [v.language, v.roomType, v.projection, v.count])])
    : null
  const autoSuggest = useEffectEvent(() => change(suggestPlan))
  useEffect(() => {
    if (!autoKey || lastAuto.current === autoKey) return
    lastAuto.current = autoKey
    autoSuggest()
  }, [autoKey])
  const anyClash = chosenDays.some(day => dayClashes(day) > 0)
  // Se puede revisar aunque algo choque: el servidor lo marca y no lo crea; lo demás sí.
  const ready = allItems.length > 0 && allItems.length <= maxBatch

  return (
    <section className="schedule-view add-view">
      <ScheduleHead title="Agregar funciones" />
      <ScheduleTabs current="agregar" />

      <div className="panel panel-pad main">
        {entries.length > 0 && (
          <section className="draft-panel" aria-label="Borrador">
            <div className="draft-head">
              <span className="draft-icon" aria-hidden="true"><FilePlus2 size={18} /></span>
              <p>
                <strong>Borrador: {draftCount(shownEntries)} {draftCount(shownEntries) === 1 ? 'función' : 'funciones'} de {entries.length} {entries.length === 1 ? 'película' : 'películas'}</strong>
                <span>Todavía no aparecen en la página. Da clic en una película para cambiarla; se guarda sola. Los días aplican a todas.</span>
              </p>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => void clearDraft()}>Vaciar</button>
            </div>
            <ul className="draft-list">
              {shownEntries.map(e => (
                <li key={e.id} className={e.id === editingEntry ? 'editing' : undefined} style={{ '--hue': movieHue(e.movieId) } as CSSProperties}>
                  <button type="button" className="draft-open" aria-current={e.id === editingEntry || undefined}
                    aria-label={`${e.id === editingEntry ? 'Editando' : 'Editar'} ${e.movieTitle}`} onClick={() => void openEntry(e)}>
                  <i className="draft-swatch" aria-hidden="true" />
                  <span className="draft-what"><strong>{e.movieTitle}</strong><small>{e.items.length} {e.items.length === 1 ? 'función' : 'funciones'}{e.items.length ? ` · ${daysText(e)}` : ''}</small></span>
                  {!!draftClashes.get(e.id) && (
                    <span className="pill warning" title="En esos días no queda ninguna sala compatible libre a esa hora. Ábrela para cambiar la hora o quitarlas; si no, la revisión las marcará y no se crearán.">
                      {draftClashes.get(e.id)} sin sala libre
                    </span>
                  )}
                  {e.id === editingEntry
                    ? <span className="pill info">Editando</span>
                    : <span className="draft-edit" aria-hidden="true"><Pencil size={14} /> Editar</span>}
                  </button>
                  <button type="button" className="icon-btn" aria-label={`Quitar ${e.movieTitle} del borrador`} onClick={() => removeEntry(e)}><X size={16} /></button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* 1. Qué, dónde y cuándo */}
        <div className="form-grid three">
          <div className="field">
            <span className="field-label">Complejo *</span>
            <ComplexPicker value={complexId} onChange={next => change(() => switchComplex(next))} block />
          </div>
          <MoviePicker movies={movies.data ?? []} value={movieId} categoryName={categoryName}
            onChange={next => {
              const inDraft = entries.find(e => e.movieId === next && e.id !== editingEntry)
              if (inDraft) return void openEntry(inDraft)
              if (next !== movieId) {
                // Otra película: la que se editaba queda guardada como está.
                if (editingEntry) updateDraft(withEditing())
                change(clearAll)
                setPresalePick(null)
                setEditingEntry(null)
              }
              setMoviePick(next)
            }} />
          <label className="field">
            <span className="field-label">Día *</span>
            <input className="input" type="date" min={today} value={date} onChange={e => e.target.value && change(() => { setDate(e.target.value); setDays([e.target.value]); setOverrides({}); setTarget(null) })} />
          </label>
        </div>
        {movie && <p className="field-hint">{duration} min + {cleaning} de limpieza</p>}

        <StateView loading={rooms.isPending} error={rooms.error} skeleton="rows" onRetry={() => void rooms.refetch()}>
          {/* 2. Repetir en la semana */}
          <fieldset className="cartelera">
            <legend className="field-label">Repetir en la semana de cartelera ({weekLabel(weekStart(date))})</legend>
            <div className="days" role="group" aria-label="Días">
              {week.map(day => {
                const on = chosenDays.includes(day)
                return (
                  <button key={day} type="button" className={`day${on ? ' on' : ''}`} disabled={day < today || day === date} aria-pressed={on}
                    aria-label={`${dayName(day)} ${formatDate(day, 'short')}`} onClick={() => change(() => pickDays(on ? days.filter(d => d !== day) : [...days, day]))}>
                    <strong>{dayLetter(day)}</strong><small>{formatDate(day, 'short')}</small>
                  </button>
                )
              })}
            </div>
            <div className="presets">
              <button type="button" className="btn btn-secondary btn-small" onClick={() => change(() => pickDays(week))}>Toda la semana</button>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => change(() => pickDays([date]))}>Solo {dayName(date)}</button>
              {movie && <label className="check">
                <input type="checkbox" checked={weekendApart} disabled={!hasWeekend} onChange={e => change(() => {
                  setWeekendApart(e.target.checked)
                  if (e.target.checked) setPlans(all => ({ ...all, weekend: { ...all.weekday, versions: versions.map(v => ({ ...v })) } }))
                  setOverrides({})
                  setTarget(null)
                  setEditing(e.target.checked ? 'weekend' : 'weekday')
                })} />
                Sábado y domingo con otra programación
              </label>}
            </div>
          </fieldset>

          {/* Lo demás es de una película: sin película elegida no hay nada que configurar. */}
          {!movie ? (
            <p className="notice">
              {entries.length
                ? 'Elige otra película para agregarla, o da clic en una del borrador para cambiar sus horarios, versiones o su programación de fin de semana.'
                : 'Elige la película para ver sus versiones y proponer horarios.'}
            </p>
          ) : (
          // Una caja por película: al cambiar de película entra con una transición en lugar de reemplazarse de golpe.
          <div className="movie-editor" key={editingEntry ?? movieId}>
          {/* Preventa */}
          <fieldset className="cartelera presale">
            <legend className="field-label">Preventa</legend>
            <label className="check">
              <input type="checkbox" checked={presaleDays.length > 0} onChange={e => change(() => setPresalePick(e.target.checked ? chosenDays : []))} />
              Funciones de preventa
              {movieInPresale && <span className="pill info">La película está en Preventa</span>}
            </label>
            {presaleDays.length > 0 && chosenDays.length > 1 && (
              <div className="days" role="group" aria-label="Días de preventa">
                {chosenDays.map(day => {
                  const on = presaleDays.includes(day)
                  return (
                    <button key={day} type="button" className={`day${on ? ' on' : ''}`} aria-pressed={on} aria-label={`Preventa ${dayName(day)} ${formatDate(day, 'short')}`}
                      onClick={() => change(() => setPresalePick(on ? presaleDays.filter(d => d !== day) : [...presaleDays, day]))}>
                      <strong>{dayLetter(day)}</strong><small>{formatDate(day, 'short')}</small>
                    </button>
                  )
                })}
              </div>
            )}
          </fieldset>

          {weekendApart && (
            <div className="segmented" role="tablist" aria-label="Plan que se edita">
              {(['weekday', 'weekend'] as const).map(key => (
                <button key={key} type="button" role="tab" aria-selected={editing === key} className={editing === key ? 'on' : undefined} onClick={() => { setEditing(key); setTarget(null) }}>
                  <strong>{key === 'weekday' ? 'Entre semana' : 'Sábado y domingo'}</strong>
                  <small>{plans[key].slots.length} funciones por día</small>
                </button>
              ))}
            </div>
          )}

          {/* 3. Cuántas y de qué versión */}
          <fieldset className="cartelera">
            <legend className="field-label">{weekendApart ? (planKey === 'weekend' ? 'Sábado y domingo' : 'Entre semana') : 'Funciones por día'}</legend>
            <p className="split-total" aria-live="polite">{total} {total === 1 ? 'función' : 'funciones'} en total</p>
            {!roomTypes.length && <p className="notice">Este complejo no tiene salas registradas.</p>}
            <div className="table-wrap">
              <table className="data versions">
                <thead><tr><th>Cuántas</th><th>Idioma</th><th>Tipo de sala</th><th>Proyección</th><th>Salas que sirven</th><th /></tr></thead>
                <tbody>
                  {versions.map(v => {
                    const matching = roomsFor(plain, v.roomType, v.projection)
                    return (
                      <tr key={v.id}>
                        <td><input className="input count" type="number" min={0} max={60} value={v.count} aria-label="Cuántas" onChange={e => change(() => updateVersion(v.id, { count: Math.max(0, Math.min(60, Number(e.target.value) || 0)) }))} /></td>
                        <td><select className="input" value={v.language} aria-label="Idioma" onChange={e => change(() => updateVersion(v.id, { language: e.target.value }))}>
                          {languages.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
                        </select></td>
                        <td><select className="input" value={v.roomType} aria-label="Tipo de sala" onChange={e => change(() => updateVersion(v.id, { roomType: e.target.value }))}>
                          {roomTypes.map(t => <option key={t} value={t}>{name(store.reference?.roomTypes, t)}</option>)}
                        </select></td>
                        <td><select className="input" value={v.projection} aria-label="Proyección" onChange={e => change(() => updateVersion(v.id, { projection: e.target.value }))}>
                          {projectionsFor(v.roomType).map(p => <option key={p} value={p}>{name(store.reference?.projections, p)}</option>)}
                        </select></td>
                        <td>{matching.length ? <small>{matching.map(r => `Sala ${r.number}`).join(', ')}</small> : <span className="problem">Ninguna sala compatible</span>}</td>
                        <td>{versions.length > 1 && <button type="button" className="icon-btn" aria-label="Quitar versión" onClick={() => change(() => setPlan({ versions: versions.filter(x => x.id !== v.id), slots: [] }))}><Trash2 size={16} /></button>}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <div className="presets">
              <button type="button" className="btn btn-secondary btn-small" disabled={!roomTypes.length} onClick={() => change(() => setPlan({ versions: [...versions, newVersion(1, languages.find(l => !versions.some(v => v.language === l.code))?.code)], slots: [] }))}>
                <Plus size={15} /> Agregar versión
              </button>
            </div>

            <div className="autofill-row">
              <div className="field"><span className="field-label">Primera función</span><TimeField label="Primera función" value={plan.first} step={15} onChange={first => setPlan({ first }, true)} /></div>
              <div className="field"><span className="field-label">Última a más tardar</span><TimeField label="Última a más tardar" value={plan.last} step={15} onChange={last => setPlan({ last }, true)} /></div>
              <button type="button" className="btn btn-primary" disabled={!movie || !total} onClick={() => change(suggestPlan)}>
                <Sparkles size={16} /> {plan.slots.length ? 'Volver a sugerir' : 'Sugerir horarios'}
              </button>
            </div>
          </fieldset>

          {/* 4. Ajuste a mano, para todos los días o para uno solo */}
          {plan.slots.length > 0 && (
            <fieldset className="cartelera">
              <legend className="field-label">Horarios</legend>
              {planDays.length > 1 && (
                <div className="day-tabs" role="tablist" aria-label="Qué se edita">
                  <button type="button" role="tab" aria-selected={!target} className={!target ? 'on' : undefined} onClick={() => setTarget(null)}>
                    Todos los días
                  </button>
                  {planDays.map(day => {
                    const n = dayClashes(day)
                    return (
                      <button key={day} type="button" role="tab" aria-selected={target === day} className={target === day ? 'on' : undefined} onClick={() => setTarget(day)}>
                        {dayLetter(day)} {formatDate(day, 'short')}
                        {overrides[day] && <span className="tag">cambiado</span>}
                        {n > 0 && <span className="pill warning">{n} {n === 1 ? 'choca' : 'chocan'}</span>}
                      </button>
                    )
                  })}
                </div>
              )}
              {!target && clashingDays.length > 0 && (
                <p className="notice warning">
                  {clashingDays.length === 1 ? 'Un día tiene' : `${clashingDays.length} días tienen`} funciones que chocan con lo ya programado
                  ({clashingDays.map(d => `${dayLetter(d)} ${formatDate(d, 'short')}`).join(', ')}).{' '}
                  <button type="button" className="btn btn-secondary btn-small" onClick={() => change(fitClashingDays)}>Reacomodar salas en esos días</button>
                </p>
              )}
              {target && overrides[target] && (
                <button type="button" className="btn btn-ghost btn-small" onClick={() => change(() => setOverrides(({ [target]: _, ...rest }) => rest))}>
                  <RotateCcw size={15} /> Volver a los horarios de todos los días
                </button>
              )}
              <div className="table-wrap">
                <table className="data slots">
                  <thead><tr><th>Sala</th><th>Hora</th><th>Termina</th><th>Versión</th><th>Estado</th><th /></tr></thead>
                  <tbody>
                    {slots.map((s, i) => (
                      <tr key={s.id} className={[bad.has(s.id) && 'row-bad', i > 0 && slots[i - 1]!.roomId !== s.roomId && 'room-start'].filter(Boolean).join(' ') || undefined}>
                        <td><select className="input" value={s.roomId} aria-label="Sala" onChange={e => change(() => changeRoom(s, e.target.value))}>
                          {matchingFor(s.versionId).map(r => <option key={r.id} value={r.id}>Sala {r.number}</option>)}
                        </select></td>
                        <td><TimeField label="Hora de inicio" value={toTime(s.start)} onChange={time => change(() => changeTime(s, minutesOf(time)))} /></td>
                        <td>{clock(s.start + duration)}</td>
                        <td>{versionLabel(versionOf(s.versionId))}</td>
                        <td>
                          {bad.has(s.id)
                            ? <span className="problem">Choca y no hay otra sala libre a esa hora</span>
                            : <span className="stack"><span className="pill success">Libre</span>{moved[s.id] && <small className="moved">{moved[s.id]}</small>}</span>}
                        </td>
                        <td><button type="button" className="icon-btn" aria-label={`Quitar la de las ${toTime(s.start)}`} onClick={() => change(() => removeSlot(s.id))}><Trash2 size={16} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="presets">
                {versions.filter(v => roomsFor(plain, v.roomType, v.projection).length).map(v => (
                  <button key={v.id} type="button" className="btn btn-secondary btn-small" onClick={() => change(() => addSlot(v.id))}><Plus size={15} /> {versionLabel(v)}</button>
                ))}
              </div>
            </fieldset>
          )}
          </div>
          )}

          <section className={`day-preview${slots.length ? ' focused' : ''}`} aria-label="Calendario del día">
            <div className="day-preview-head">
              <h3 className="field-label">Así queda {dayName(viewDate)} {formatDate(viewDate, 'short')}</h3>
              {!slots.length && others.length > 0 && <p className="field-hint">Da clic en una función del borrador para editar su película.</p>}
              {slots.length > 0 && <p className="field-hint">Arrastra las funciones nuevas para cambiarles la hora o la sala. Las ya programadas no se mueven{others.length ? '; a las del borrador dales clic para editar su película' : ''}.</p>}
            </div>
            {roomList.length > 0 && <RoomDayGrid rooms={roomList} blocks={gridBlocks} busy={booked.isFetching} drag={drag} />}
          </section>

          {/* 5. Revisar y crear */}
          {reviewing && allItems.length > 0 && (
            <StateView loading={preview.isPending} error={preview.error} skeleton="rows" onRetry={() => void preview.refetch()}>
              <div className="preview-summary" aria-live="polite">
                <span className="pill success">{chosen.length} por crear</span>
                {problems > 0 && <span className="pill warning">{problems} con problema: no se crearán</span>}
                {excluded.length > 0 && <span className="pill muted">{excluded.length} desmarcadas</span>}
              </div>
              <div className="table-wrap preview">
                <table className="data">
                  <thead><tr><th>Crear</th>{movieCount > 1 && <th>Película</th>}<th>Día y horario</th><th>Sala</th><th>Versión</th><th>Resultado</th></tr></thead>
                  <tbody>
                    {rows.map((row, index) => {
                      const off = excluded.includes(index)
                      return (
                        <tr key={index} className={off || row.problem ? 'row-off' : undefined}>
                          <td><input type="checkbox" checked={!row.problem && !off} disabled={!!row.problem} aria-label={`Crear ${row.date} ${row.startTime}`}
                            onChange={() => setExcluded(off ? excluded.filter(i => i !== index) : [...excluded, index])} /></td>
                          {movieCount > 1 && <td>{row.movieTitle}</td>}
                          <td><span className="stack"><span>{dayName(row.date)} {formatDate(row.date, 'short')}</span><small>{row.startTime}–{row.endTime}{row.endsNextDay ? ' (+1 día)' : ''}</small></span></td>
                          <td>Sala {row.roomNumber ?? roomNumber(allItems[index]!.roomId)}</td>
                          <td>{row.language.name} · {row.roomType.name} {row.projection.name}{allItems[index]?.isPresale && <> <span className="pill info">Preventa</span></>}</td>
                          <td>{row.problem ? <span className="problem">{row.problem}</span> : <><span className={`pill ${off ? 'muted' : 'success'}`}>{off ? 'No se creará' : 'Lista'}</span>{row.replacesInactive && !off && <small className="replaces">Reemplaza una desactivada</small>}</>}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </StateView>
          )}

          <div className="footer">
            {!reviewing ? (
              <>
                {editingEntry ? (
                  <>
                    <button type="button" className="btn btn-ghost" onClick={undoEditing}><RotateCcw size={15} /> Deshacer cambios</button>
                    <button type="button" className="btn btn-secondary" onClick={finishEditing}><Check size={16} /> Listo, elegir otra película</button>
                  </>
                ) : movie && items.length > 0 && (
                  <button type="button" className="btn btn-secondary" onClick={addToDraft}>
                    <FilePlus2 size={16} /> Agregar al borrador y elegir otra película
                  </button>
                )}
                <span className="next">
                  <ActionButton label={movieCount > 1
                    ? `Revisar ${allItems.length} funciones de ${movieCount} películas`
                    : `Revisar ${allItems.length} ${allItems.length === 1 ? 'función' : 'funciones'}${chosenDays.length > 1 && !others.length ? ` en ${chosenDays.length} días` : ''}`}
                    icon={<Check size={17} />} disabled={!ready} onClick={() => setReviewing(true)} />
                </span>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-secondary" onClick={() => change(() => undefined)}><ArrowLeft size={16} /> Seguir editando</button>
                <span className="next">
                  <ActionButton tone="blue" label={`Crear ${chosen.length} ${chosen.length === 1 ? 'función' : 'funciones'}`} pendingLabel="Creando…"
                    icon={<CalendarPlus size={17} />} status={create.isPending ? 'pending' : 'idle'} disabled={!chosen.length} onClick={() => create.mutate()} />
                </span>
              </>
            )}
            {allItems.length > maxBatch && <span className="problem">Son {allItems.length} funciones y el límite por vez es {maxBatch}. Crea una parte y después el resto.</span>}
            {!reviewing && anyClash && <span className="problem">Hay funciones que chocan: al revisar se marcarán y no se crearán. Puedes reacomodar las salas en Horarios.</span>}
          </div>
        </StateView>
      </div>
    </section>
  )
}
