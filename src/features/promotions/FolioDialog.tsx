/**
 * Dar de alta folios (cupones) de una promoción: uno con un código propio o generado, o varios a la vez con códigos
 * generados (PREFIJO-XXXXXXXX). Al terminar, los códigos nuevos se pueden copiar o descargar para repartirlos.
 */
import { useId, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Copy, Download, Save } from 'lucide-react'
import { keys } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { FolioInput, FolioKind, FolioUse, Promotion } from '@/domain/models'
import BaseDialog from '@/shared/ui/BaseDialog'
import ActionButton, { actionStatus } from '@/shared/ui/ActionButton'
import { toast, toastError } from '@/shared/hooks/feedback'

export const FOLIO_KINDS: { value: FolioKind; label: string }[] = [
  { value: 'promotional', label: 'Promocional' },
  { value: 'corporate', label: 'Corporativo' },
  { value: 'cinepass', label: 'Cinepass' },
  { value: 'mastercard-2x1', label: '2×1 Mastercard' }
]
export const FOLIO_USES: { value: FolioUse; label: string }[] = [
  { value: 'tickets', label: 'Boletos' },
  { value: 'concessions', label: 'Dulcería' },
  { value: 'both', label: 'Boletos y dulcería' }
]
const MAX_BATCH = 1000

interface Draft {
  many: boolean
  promotionId: string
  kind: FolioKind
  use: FolioUse
  code: string
  count: string
  prefix: string
  unlimited: boolean
  maxUses: string
  expiresOn: string
}

/** Descarga los códigos como CSV (una columna), para repartirlos o imprimirlos. */
function downloadCsv(codes: string[], name: string) {
  const blob = new Blob([`codigo\n${codes.join('\n')}\n`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: `folios-${name}.csv` })
  link.click()
  URL.revokeObjectURL(url)
}

export default function FolioDialog({ open, promotions, initialPromotionId, onClose }: {
  open: boolean; promotions: Promotion[]; initialPromotionId: string | null; onClose: () => void
}) {
  const store = useSession()
  const { promotions: port } = useServices()
  const queryClient = useQueryClient()
  const id = useId()
  const today = store.today()
  // Solo las que no han terminado; primero las que piden folio.
  const options = promotions.filter(p => !p.validTo || p.validTo >= today)
    .sort((a, b) => Number(b.rules.requiresCode) - Number(a.rules.requiresCode) || a.name.localeCompare(b.name, 'es'))
  const blank = (): Draft => ({
    many: false, promotionId: initialPromotionId ?? options.find(p => p.rules.requiresCode)?.id ?? '', kind: 'promotional', use: 'tickets',
    code: '', count: '50', prefix: '', unlimited: false, maxUses: '1', expiresOn: ''
  })
  const [d, setD] = useState<Draft>(blank)
  const [created, setCreated] = useState<string[] | null>(null)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) { setWasOpen(open); if (open) { setD(blank()); setCreated(null) } }
  const set = (patch: Partial<Draft>) => setD(current => ({ ...current, ...patch }))

  const promotion = promotions.find(p => p.id === d.promotionId)
  const count = Number.parseInt(d.count, 10)
  const maxUses = Number.parseInt(d.maxUses, 10)
  const code = d.code.trim().toUpperCase()
  const prefix = d.prefix.trim().toUpperCase().replace(/-+$/, '')
  const problem = !d.promotionId ? 'Elige la promoción.'
    : d.many && !(count >= 1 && count <= MAX_BATCH) ? `La cantidad va de 1 a ${MAX_BATCH}.`
      : d.many && prefix && !/^[A-Z0-9]{1,12}$/.test(prefix) ? 'El prefijo lleva de 1 a 12 letras o números.'
        : d.many && prefix === 'WEB' ? 'El prefijo WEB es de las compras de la página web.'
          : !d.many && code && !/^[A-Z0-9-]{4,30}$/.test(code) ? 'El código lleva de 4 a 30 letras, números o guiones.'
            : !d.many && code.startsWith('WEB-') ? 'Los códigos WEB- son de las compras de la página web.'
              : !d.unlimited && !(maxUses >= 1) ? 'Los usos por folio van de 1 en adelante, o marca «Ilimitados».'
                : d.expiresOn && d.expiresOn < today ? 'El vencimiento ya pasó.'
                  : promotion?.validTo && d.expiresOn && d.expiresOn > promotion.validTo ? 'El folio no debería vencer después de la promoción.'
                    : null

  const save = useMutation({
    mutationFn: async () => {
      const input: FolioInput = { kind: d.kind, use: d.use, promotionId: d.promotionId, expiresOn: d.expiresOn || null, maxUses: d.unlimited ? null : maxUses }
      return d.many
        ? port.createFolios({ ...input, count, prefix: prefix || null })
        : [(await port.createFolio({ ...input, code: code || null })).code]
    },
    onSuccess: codes => {
      void queryClient.invalidateQueries({ queryKey: keys.folios() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(codes.length === 1 ? `Folio ${codes[0]} creado.` : `${codes.length} folios creados.`)
      setCreated(codes)
    },
    onError: toastError
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!problem) save.mutate()
  }

  const example = `${prefix ? `${prefix}-` : ''}7KQ2M9XP`

  return (
    <BaseDialog open={open} label={created ? 'Folios creados' : 'Dar de alta folios'} eyebrow="Folios" size="medium" onClose={onClose} dirty={!created && save.isPending}
      footer={created ? (
        <button type="button" className="btn btn-primary" onClick={onClose}>Listo</button>
      ) : <>
        {problem && <p className="field-error fol-footer-problem" role="status">{problem}</p>}
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <ActionButton type="submit" form={`${id}-form`} label={d.many ? `Crear ${Number.isFinite(count) ? count : ''} folios` : 'Crear folio'} pendingLabel="Creando"
          doneLabel="Creados" icon={<Save size={17} />} status={actionStatus(save)} disabled={!!problem} />
      </>}>
      {created ? (
        <div className="fol-created">
          <p>{created.length === 1 ? 'Este es el código para repartir:' : `Se crearon ${created.length} códigos. Cópialos o descárgalos para repartirlos.`}</p>
          <div className="fol-codes" tabIndex={0} aria-label="Códigos creados">{created.map(c => <code key={c}>{c}</code>)}</div>
          <div className="fol-created-actions">
            <button type="button" className="btn btn-secondary btn-small" onClick={() => void navigator.clipboard.writeText(created.join('\n')).then(() => toast('Códigos copiados.'))}>
              <Copy size={15} /> Copiar
            </button>
            <button type="button" className="btn btn-secondary btn-small" onClick={() => downloadCsv(created, promotion?.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') ?? 'promocion')}>
              <Download size={15} /> Descargar CSV
            </button>
          </div>
        </div>
      ) : (
        <form id={`${id}-form`} className="fol-form" noValidate onSubmit={submit}>
          <div className="fol-segmented" role="radiogroup" aria-label="Cuántos">
            <button type="button" role="radio" aria-checked={!d.many} onClick={() => set({ many: false })}>Uno</button>
            <button type="button" role="radio" aria-checked={d.many} onClick={() => set({ many: true })}>Varios a la vez</button>
          </div>

          <div className="field">
            <label htmlFor={`${id}-promo`}>Promoción</label>
            <select id={`${id}-promo`} className="select" value={d.promotionId} onChange={e => set({ promotionId: e.target.value })}>
              <option value="">Elige la promoción</option>
              {options.map(p => <option key={p.id} value={p.id}>{p.name}{p.rules.requiresCode ? ' · pide folio' : ''}</option>)}
            </select>
            {promotion && !promotion.rules.requiresCode && (
              <p className="notice small warning">Esta promoción no pide folio: se aplica sola, con o sin código. Para que el folio sea obligatorio, activa «Pide folio» en la promoción.</p>
            )}
          </div>

          {d.many ? (
            <div className="fol-row">
              <div className="field">
                <label htmlFor={`${id}-count`}>Cantidad</label>
                <input id={`${id}-count`} className="input" type="number" min={1} max={MAX_BATCH} value={d.count} onChange={e => set({ count: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor={`${id}-prefix`}>Prefijo (opcional)</label>
                <input id={`${id}-prefix`} className="input" value={d.prefix} maxLength={12} placeholder="NAVIDAD" onChange={e => set({ prefix: e.target.value })} />
              </div>
              <p className="field-hint fol-full">Los códigos se ven así: <code>{example}</code>. Sin 0, O, 1, I ni L, para que no se confundan al dictarlos.</p>
            </div>
          ) : (
            <div className="field">
              <label htmlFor={`${id}-code`}>Código (opcional)</label>
              <input id={`${id}-code`} className="input fol-code-input" value={d.code} maxLength={30} placeholder="Déjalo vacío y se genera uno" onChange={e => set({ code: e.target.value })} />
            </div>
          )}

          <div className="field">
            <span className="field-label" id={`${id}-kind`}>Tipo</span>
            <div className="chips" role="radiogroup" aria-labelledby={`${id}-kind`}>
              {FOLIO_KINDS.map(k => <button key={k.value} type="button" role="radio" className="chip" aria-checked={d.kind === k.value} onClick={() => set({ kind: k.value })}>{k.label}</button>)}
            </div>
          </div>
          <div className="field">
            <span className="field-label" id={`${id}-use`}>Sirve para</span>
            <div className="fol-segmented" role="radiogroup" aria-labelledby={`${id}-use`}>
              {FOLIO_USES.map(u => <button key={u.value} type="button" role="radio" aria-checked={d.use === u.value} onClick={() => set({ use: u.value })}>{u.label}</button>)}
            </div>
          </div>

          <div className="fol-row">
            <div className="field">
              <label htmlFor={`${id}-uses`}>Usos por folio</label>
              <input id={`${id}-uses`} className="input" type="number" min={1} value={d.unlimited ? '' : d.maxUses} disabled={d.unlimited}
                placeholder={d.unlimited ? 'Ilimitados' : '1'} onChange={e => set({ maxUses: e.target.value })} />
              <label className="check fol-check"><input type="checkbox" checked={d.unlimited} onChange={e => set({ unlimited: e.target.checked })} /> Ilimitados</label>
            </div>
            <div className="field">
              <label htmlFor={`${id}-expires`}>Vence (opcional)</label>
              <input id={`${id}-expires`} className="input" type="date" min={today} max={promotion?.validTo ?? undefined} value={d.expiresOn} onChange={e => set({ expiresOn: e.target.value })} />
              <p className="field-hint">Sin fecha, vale mientras la promoción esté vigente.</p>
            </div>
          </div>
        </form>
      )}
    </BaseDialog>
  )
}
