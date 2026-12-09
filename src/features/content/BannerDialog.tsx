/**
 * Crear o editar un banner en un formulario corto con vista previa en vivo. Lo común ya viene lleno
 * (empieza hoy, dura un mes, publicado, toda la cadena) y el enlace y la vigencia se eligen con un clic.
 * Puede llevar a una promoción: se liga por su id y el enlace a su tarjeta lo pone el servidor.
 */
import { useId, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Save } from 'lucide-react'
import BannerPreview from './BannerPreview'
import { pageInsteadOfImage } from './bannerImage'
import { keys, usePromotions } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import type { Banner, BannerInput } from '@/domain/models'
import { isSafeLink } from '@/domain/rules'
import BaseDialog from '@/shared/ui/BaseDialog'
import MultiSelect from '@/shared/ui/MultiSelect'
import ActionButton, { actionStatus, DONE_PAUSE_MS } from '@/shared/ui/ActionButton'
import { useDraft } from '@/shared/hooks/draft'
import { confirmAction, toast, toastError } from '@/shared/hooks/feedback'
import { addDays } from '@/shared/lib/datetime'

/** Secciones del sitio web a las que suele llevar un banner. */
const LINKS = [
  { label: 'Cartelera', url: '/cartelera' },
  { label: 'Promociones', url: '/promociones' },
  { label: 'Dulcería', url: '/dulceria' },
  { label: 'Club', url: '/club' }
]
const DURATIONS = [{ label: '1 semana', days: 6 }, { label: '1 mes', days: 29 }, { label: '3 meses', days: 89 }, { label: 'Sin fin', days: null }]

export default function BannerDialog({ open, banner, onClose }: { open: boolean; banner: Banner | null; onClose: () => void }) {
  const store = useSession()
  const { content } = useServices()
  const queryClient = useQueryClient()
  const id = useId()

  const promotions = usePromotions()
  const { draft: d, update, dirty, touched, setTouched } = useDraft<BannerInput>(open, () => {
    if (!banner) {
      const today = store.today()
      return { title: '', imageUrl: '', targetUrl: '/promociones', startsOn: today, endsOn: addDays(today, 29), active: true, appliesToAll: true, complexIds: [], promotionId: null }
    }
    const { id: _i, version: _v, ...rest } = banner
    return { ...rest, complexIds: [...rest.complexIds] }
  })

  // Lleva a una promoción o a otra página; al abrir, según lo que ya tenía.
  const today = store.today()
  const [linkToPromotion, setLinkToPromotion] = useState(false)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) { setWasOpen(open); if (open) setLinkToPromotion(!!banner?.promotionId) }

  const problem = !d.title.trim() ? 'Escribe el título.'
    : !isSafeLink(d.imageUrl.trim()) ? 'La imagen debe empezar con / o https:// y no llevar espacios.'
      : d.promotionId === null && !isSafeLink(d.targetUrl.trim()) ? 'El enlace debe empezar con / o https:// y no llevar espacios.'
        : linkToPromotion && !d.promotionId ? 'Elige la promoción a la que lleva.'
        : d.endsOn && d.endsOn < d.startsOn ? 'El banner termina antes de empezar.'
          : !d.appliesToAll && !d.complexIds.length ? 'Elige al menos un complejo.' : null

  /* Lleva a una promoción: se ofrecen las que no han terminado (y la que ya tenía, aunque haya terminado). */
  const promotionOptions = (promotions.data ?? [])
    .filter(p => !p.validTo || p.validTo >= today || p.id === d.promotionId)
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
  const linked = promotions.data?.find(p => p.id === d.promotionId)
  function pickPromotion(promotionId: string) {
    const promotion = promotions.data?.find(p => p.id === promotionId)
    // Sin título todavía, se propone el de la promoción.
    update({ promotionId: promotionId || null, ...(promotion && !d.title.trim() ? { title: promotion.name } : {}) })
  }

  /* La página web oculta los banners cuya imagen no carga: se avisa aquí, antes de guardar. */
  const [imageCheck, setImageCheck] = useState<{ src: string; loaded: boolean } | null>(null)
  const imageSrc = d.imageUrl.trim()
  const imageFailed = imageCheck?.src === imageSrc && !imageCheck.loaded
  const pageWarning = imageSrc ? pageInsteadOfImage(imageSrc) : null

  const save = useMutation({
    mutationFn: () => {
      const input: BannerInput = {
        ...d, title: d.title.trim(), imageUrl: d.imageUrl.trim(), targetUrl: d.targetUrl.trim(), promotionId: linkToPromotion ? d.promotionId : null,
        endsOn: d.endsOn || null, complexIds: d.appliesToAll ? [] : d.complexIds
      }
      return banner ? content.updateBanner(banner.id, { ...input, version: banner.version }) : content.createBanner(input)
    },
    onSuccess: saved => {
      void queryClient.invalidateQueries({ queryKey: keys.banners() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(`${saved.title} se guardó.`)
      setTimeout(() => { onClose(); save.reset() }, DONE_PAUSE_MS)
    },
    onError: toastError
  })

  async function submit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (problem) return
    if ((imageFailed || pageWarning) && !await confirmAction({
      title: 'La imagen no carga',
      text: 'En la página web este banner no se va a mostrar hasta que tenga una imagen que cargue. Puedes guardarlo así y cambiar la imagen después.',
      confirmLabel: 'Guardar de todos modos'
    })) return
    save.mutate()
  }

  const activeDuration = DURATIONS.find(x => (x.days === null ? d.endsOn === null : d.endsOn === addDays(d.startsOn, x.days)))
  const complexOptions = store.complexes.map(c => ({ value: c.id, label: c.name, group: c.cityName }))

  return (
    <BaseDialog open={open} label={banner ? `Editar ${banner.title}` : 'Nuevo banner'} eyebrow="Banners" size="large" dirty={dirty} onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <ActionButton type="submit" form={`${id}-form`} label="Guardar" pendingLabel="Guardando" doneLabel="Guardado" icon={<Save size={17} />} status={actionStatus(save)} />
      </>}>
      <form id={`${id}-form`} className="form-grid ban-form" noValidate onSubmit={e => void submit(e)}>
        <div className="full"><BannerPreview title={d.title} imageUrl={d.imageUrl} large onLoadChange={(src, loaded) => setImageCheck({ src, loaded })} /></div>

        <div className="field full">
          <label htmlFor={`${id}-title`}>Título</label>
          <input id={`${id}-title`} value={d.title} onChange={e => update({ title: e.target.value })} className="input" maxLength={150} placeholder="Por ejemplo, 2×1 los martes" />
        </div>
        <div className="field full">
          <label htmlFor={`${id}-image`}>Imagen</label>
          <input id={`${id}-image`} value={d.imageUrl} onChange={e => update({ imageUrl: e.target.value })} className="input" maxLength={500} placeholder="https://… o /banners/archivo.jpg" />
          <p className="field-hint">Horizontal, de preferencia 1200 × 500 px. Usa la dirección de la imagen (termina en .jpg, .png o .webp), no la de la página.</p>
          {(pageWarning ?? imageFailed) && (
            <p className="notice warning small" role="status">
              {pageWarning ?? 'La imagen no carga. Revisa que sea la dirección de la imagen: abre la foto, clic derecho → «Copiar dirección de imagen».'} Si no carga, el banner no se verá en la página web.
            </p>
          )}
        </div>

        <fieldset className="full ban-fieldset">
          <legend>Al pulsarlo lleva a</legend>
          <div className="ban-segmented" role="radiogroup" aria-label="A dónde lleva">
            <button type="button" role="radio" aria-checked={linkToPromotion} onClick={() => setLinkToPromotion(true)}>Una promoción</button>
            <button type="button" role="radio" aria-checked={!linkToPromotion} onClick={() => setLinkToPromotion(false)}>Otra página</button>
          </div>
          {linkToPromotion ? (
            <>
              <select aria-label="Promoción" className="select" value={d.promotionId ?? ''} onChange={e => pickPromotion(e.target.value)}>
                <option value="">{promotions.isPending ? 'Cargando promociones…' : 'Elige la promoción'}</option>
                {promotionOptions.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}{p.validTo && p.validTo < today ? ' (ya terminó)' : p.validFrom > today ? ' (próxima)' : !p.active ? ' (en pausa)' : ''}
                  </option>
                ))}
              </select>
              <p className="field-hint">
                {linked ? <>Lleva a la tarjeta de la promoción: <code>/promociones#promo-{linked.id}</code>.</> : 'El enlace a su tarjeta se pone solo.'}
                {linked && !linked.active && ' Está en pausa: no se verá en el sitio hasta reanudarla.'}
              </p>
            </>
          ) : (
            <>
              <div className="chips" role="group" aria-label="Enlaces rápidos">
                {LINKS.map(link => (
                  <button key={link.url} type="button" className="chip" aria-pressed={d.targetUrl === link.url} onClick={() => update({ targetUrl: link.url })}>
                    {d.targetUrl === link.url && <Check size={14} aria-hidden="true" />}{link.label}
                  </button>
                ))}
              </div>
              <input aria-label="Enlace" value={d.targetUrl} onChange={e => update({ targetUrl: e.target.value })} className="input" maxLength={500} placeholder="/peliculas/ciudad-de-sombras o https://…" />
            </>
          )}
        </fieldset>

        <fieldset className="full ban-fieldset">
          <legend>Vigencia</legend>
          <div className="ban-dates">
            <div className="field">
              <label htmlFor={`${id}-from`}>Desde</label>
              <input id={`${id}-from`} value={d.startsOn} className="input" type="date"
                onChange={e => update({ startsOn: e.target.value, endsOn: activeDuration && activeDuration.days !== null ? addDays(e.target.value, activeDuration.days) : d.endsOn })} />
            </div>
            <div className="field">
              <label htmlFor={`${id}-to`}>Hasta</label>
              <input id={`${id}-to`} value={d.endsOn ?? ''} onChange={e => update({ endsOn: e.target.value || null })} className="input" type="date" min={d.startsOn} />
            </div>
            <div className="chips chips-small" role="group" aria-label="Duración rápida">
              {DURATIONS.map(x => (
                <button key={x.label} type="button" aria-pressed={activeDuration === x} className="chip"
                  onClick={() => update({ endsOn: x.days === null ? null : addDays(d.startsOn, x.days) })}>{activeDuration === x && <Check size={13} aria-hidden="true" />}{x.label}</button>
              ))}
            </div>
          </div>
        </fieldset>

        <fieldset className="full ban-fieldset">
          <legend>Estado y dónde se ve</legend>
          <div className="ban-dates">
            <div className="chips" role="radiogroup" aria-label="Estado">
              <button type="button" role="radio" aria-checked={d.active} className="chip" onClick={() => update({ active: true })}>{d.active && <Check size={14} aria-hidden="true" />}Publicado</button>
              <button type="button" role="radio" aria-checked={!d.active} className="chip" onClick={() => update({ active: false })}>{!d.active && <Check size={14} aria-hidden="true" />}En pausa</button>
            </div>
            <div className="chips" role="radiogroup" aria-label="Dónde">
              <button type="button" role="radio" aria-checked={d.appliesToAll} className="chip" onClick={() => update({ appliesToAll: true })}>{d.appliesToAll && <Check size={14} aria-hidden="true" />}Toda la cadena</button>
              <button type="button" role="radio" aria-checked={!d.appliesToAll} className="chip" onClick={() => update({ appliesToAll: false })}>{!d.appliesToAll && <Check size={14} aria-hidden="true" />}Algunos complejos</button>
            </div>
          </div>
          {!d.appliesToAll && <MultiSelect value={d.complexIds} onChange={complexIds => update({ complexIds })} label="Complejos" options={complexOptions} placeholder="Elige los complejos" />}
        </fieldset>

        {touched && problem && <p className="notice danger full" role="alert">{problem}</p>}
      </form>
    </BaseDialog>
  )
}
