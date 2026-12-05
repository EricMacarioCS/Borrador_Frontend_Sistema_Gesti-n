import { useId, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Check, Clapperboard, ExternalLink, Film, ImageIcon, Link2, Plus, Sparkles, Users, X } from 'lucide-react'
import { keys } from '@/app/queries'
import { useServices } from '@/app/services'
import { useSession } from '@/app/stores/session'
import { STAGE_LABELS } from '@/domain/labels'
import type { CastMember, Movie, MovieInput } from '@/domain/models'
import { movieDatesProblem, movieStage, slugify } from '@/domain/rules'
import BaseDialog from '@/shared/ui/BaseDialog'
import MultiSelect from '@/shared/ui/MultiSelect'
import { numberValue, useDraft } from '@/shared/hooks/draft'
import { toast, toastError } from '@/shared/hooks/feedback'
import { clone } from '@/shared/lib/clone'
import { formatDate } from '@/shared/lib/datetime'
import { hashHue } from '@/shared/lib/text'
import PosterImage from './PosterImage'
import './MovieDialog.css'

interface Props { open: boolean; movie: Movie | null; onClose: () => void }

const SYNOPSIS_MAX = 2000
const isUrl = (value: string | null) => !value?.trim() || /^https?:\/\/\S+$/i.test(value.trim())
const urlError = (value: string | null) => (isUrl(value) ? null : 'Debe ser una dirección completa: https://…')
const initials = (text: string) => text.split(/\s+/).filter(w => w.length > 2).slice(0, 2).map(w => w[0]).join('').toUpperCase() || text.slice(0, 2).toUpperCase()
const hoursText = (minutes: number) => (Number.isFinite(minutes) && minutes > 0 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min` : '—')

type SectionKey = 'general' | 'dates' | 'cast' | 'media'

export default function MovieDialog({ open, movie, onClose }: Props) {
  const store = useSession()
  const { movies } = useServices()
  const queryClient = useQueryClient()
  const id = useId()
  const body = useRef<HTMLDivElement>(null)

  const blank = (): MovieInput => ({
    title: '', slug: '', rating: 'B', genres: [], durationMinutes: 120, synopsis: '', category: 'cartelera', isSpecialEvent: false,
    posterUrl: null, bannerUrl: null, trailerUrl: null, vistaId: null, cast: [], releaseDate: store.today(), presaleFrom: null, lastDay: null
  })
  const { draft, update, dirty, touched, setTouched } = useDraft<MovieInput>(open, () => {
    const { id: _i, version: _v, upcomingScreenings: _u, ...rest } = movie ?? { id: '', version: 0, upcomingScreenings: 0, ...blank() }
    return clone(rest)
  })
  const [person, setPerson] = useState<{ name: string; role: CastMember['role'] }>({ name: '', role: 'actor' })

  const errors = {
    title: draft.title.trim() ? null : 'Escribe el título.',
    genres: draft.genres.length ? null : 'Elige al menos un género.',
    duration: Number.isInteger(draft.durationMinutes) && draft.durationMinutes > 0 && draft.durationMinutes <= 600 ? null : 'De 1 a 600 minutos.',
    synopsis: draft.synopsis.trim() ? null : 'Escribe la sinopsis.',
    dates: movieDatesProblem(draft),
    poster: urlError(draft.posterUrl),
    banner: urlError(draft.bannerUrl),
    trailer: urlError(draft.trailerUrl)
  }
  const valid = Object.values(errors).every(error => !error)
  const sectionErrors: Record<SectionKey, boolean> = {
    general: Boolean(errors.title || errors.genres || errors.duration || errors.synopsis),
    dates: Boolean(errors.dates),
    cast: false,
    media: Boolean(errors.poster || errors.banner || errors.trailer)
  }
  const scheduled = movie?.upcomingScreenings ?? 0
  const genreOptions = (store.reference?.genres ?? []).map(value => ({ value, label: value }))
  const ratings = store.reference?.ratings ?? []
  const categoryName = store.reference?.movieCategories.find(c => c.code === draft.category)?.name ?? draft.category
  const stage = movieStage(draft, store.today())
  const directors = draft.cast.map((p, i) => ({ ...p, i })).filter(p => p.role === 'director')
  const actors = draft.cast.map((p, i) => ({ ...p, i })).filter(p => p.role === 'actor')

  const save = useMutation({
    mutationFn: () => {
      const input: MovieInput = {
        ...draft, title: draft.title.trim(), slug: slugify(draft.slug || draft.title),
        posterUrl: draft.posterUrl?.trim() || null, bannerUrl: draft.bannerUrl?.trim() || null,
        trailerUrl: draft.trailerUrl?.trim() || null, vistaId: draft.vistaId?.trim() || null,
        releaseDate: draft.releaseDate || null, presaleFrom: draft.presaleFrom || null, lastDay: draft.lastDay || null
      }
      return movie ? movies.update(movie.id, { ...input, version: movie.version }) : movies.create(input)
    },
    onSuccess: saved => {
      void queryClient.invalidateQueries({ queryKey: keys.movies() })
      void queryClient.invalidateQueries({ queryKey: keys.activity() })
      toast(movie ? `${saved.title} se actualizó.` : `${saved.title} se registró.`)
      onClose()
    },
    onError: toastError
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (valid) save.mutate()
    // Los errores se marcan en el siguiente render: se espera un cuadro para llevar al primero.
    else requestAnimationFrame(() => body.current?.querySelector('[aria-invalid="true"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
  }
  function addPerson() {
    const name = person.name.trim()
    if (!name) return
    if (!draft.cast.some(p => p.role === person.role && p.name.toLowerCase() === name.toLowerCase())) {
      update({ cast: [...draft.cast, { name, role: person.role }] })
    }
    setPerson({ ...person, name: '' })
  }
  function removePerson(index: number) {
    update({ cast: draft.cast.filter((_, i) => i !== index) })
  }
  function goTo(section: SectionKey) {
    body.current?.querySelector(`[data-section="${section}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const show = (key: keyof typeof errors) => touched ? errors[key] : null
  const invalid = (key: keyof typeof errors) => (show(key) ? 'true' : undefined)

  const sections: { key: SectionKey; label: string; icon: ReactNode; done: boolean }[] = [
    { key: 'general', label: 'Información general', icon: <Film size={15} />, done: !sectionErrors.general },
    { key: 'dates', label: 'Fechas de cartelera', icon: <CalendarDays size={15} />, done: Boolean(draft.releaseDate) && !sectionErrors.dates },
    { key: 'cast', label: 'Reparto', icon: <Users size={15} />, done: draft.cast.length > 0 },
    { key: 'media', label: 'Medios e integración', icon: <ImageIcon size={15} />, done: Boolean(draft.posterUrl) && !sectionErrors.media }
  ]

  return (
    <BaseDialog open={open} label={movie ? `Editar ${movie.title}` : 'Agregar película'} eyebrow="Catálogo de películas" size="wide" dirty={dirty} onClose={onClose}
      footer={<>
        <span className={`movie-dialog-status${dirty ? ' dirty' : ''}`}>{dirty ? 'Cambios sin guardar' : movie ? 'Sin cambios' : ''}</span>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <button type="submit" form={`${id}-form`} className="btn btn-primary" disabled={save.isPending}>
          {save.isPending ? 'Guardando…' : movie ? 'Guardar cambios' : 'Registrar película'}
        </button>
      </>}>
      <div ref={body} className="movie-dialog">
        {/* Vista previa en vivo y navegación por secciones */}
        <aside className="preview" aria-label="Vista previa">
          <div className="preview-card">
            <div className="art" style={{ '--hue': hashHue(draft.title || 'película') } as CSSProperties}>
              <span className="initials" aria-hidden="true">{draft.title.trim() ? initials(draft.title) : <Clapperboard size={34} />}</span>
              {draft.posterUrl && isUrl(draft.posterUrl) && <PosterImage url={draft.posterUrl.trim()} lazy={false} />}
              <span className="rating">{draft.rating}</span>
            </div>
            <div className="preview-body">
              <strong className="preview-title">{draft.title.trim() || 'Sin título'}</strong>
              <span className="preview-meta">{hoursText(draft.durationMinutes)}{draft.genres.length > 0 && <> · {draft.genres.slice(0, 2).join(', ')}</>}</span>
              <div className="tags">
                <span className="pill muted">{categoryName}</span>
                <span className="pill info">{STAGE_LABELS[stage]}</span>
                {draft.isSpecialEvent && <span className="pill warning">Evento especial</span>}
              </div>
              {movie && (
                <span className="preview-meta">
                  <strong>{scheduled}</strong> {scheduled === 1 ? 'función programada' : 'funciones programadas'}
                </span>
              )}
            </div>
          </div>

          <nav className="section-nav" aria-label="Secciones del formulario">
            {sections.map(s => (
              <button key={s.key} type="button" onClick={() => goTo(s.key)}
                className={`${touched && sectionErrors[s.key] ? 'error' : s.done ? 'done' : ''}`}>
                <span className="nav-icon">{s.icon}</span>
                <span className="nav-label">{s.label}</span>
                <span className="nav-state" aria-hidden="true">{touched && sectionErrors[s.key] ? '!' : s.done ? <Check size={13} /> : null}</span>
              </button>
            ))}
          </nav>
        </aside>

        <form id={`${id}-form`} className="sections" noValidate onSubmit={submit}>
          {/* Información general */}
          <Section name="general" icon={<Film size={18} />} title="Información general" text="Lo que verá el público en el sitio y en taquilla.">
            <div className="form-grid">
              <div className="field full">
                <label htmlFor={`${id}-title`}>Título *</label>
                <input id={`${id}-title`} value={draft.title} onChange={e => update({ title: e.target.value })} className="input input-lg" maxLength={200}
                  placeholder="Ej. Horizonte infinito" aria-invalid={invalid('title')} data-autofocus />
                <p className="field-error">{show('title')}</p>
              </div>
              <div className="field full">
                <label htmlFor={`${id}-slug`}>URL amigable</label>
                <div className="affix">
                  <span className="prefix">/pelicula/</span>
                  <input id={`${id}-slug`} value={draft.slug} onChange={e => update({ slug: e.target.value })} className="input" placeholder={slugify(draft.title) || 'se-genera-del-titulo'} />
                </div>
                <p className="field-hint">Si la dejas vacía se genera a partir del título.</p>
              </div>

              <div className="field full">
                <span className="field-label" id={`${id}-rating-label`}>Clasificación</span>
                <div className="segmented" role="radiogroup" aria-labelledby={`${id}-rating-label`}>
                  {ratings.map(r => (
                    <button key={r.code} type="button" role="radio" aria-checked={draft.rating === r.code} title={r.description}
                      className={draft.rating === r.code ? 'on' : ''} onClick={() => update({ rating: r.code })}>{r.code}</button>
                  ))}
                </div>
                <p className="field-hint">{ratings.find(r => r.code === draft.rating)?.description}</p>
              </div>

              <MultiSelect value={draft.genres} onChange={genres => update({ genres })} label="Géneros *" options={genreOptions} placeholder="Elige uno o varios" error={show('genres')} />
              <div className="field">
                <label htmlFor={`${id}-duration`}>Duración *</label>
                <div className="affix">
                  <input id={`${id}-duration`} value={numberValue(draft.durationMinutes)} onChange={e => update({ durationMinutes: e.target.valueAsNumber })}
                    className="input" type="number" min={1} max={600} disabled={scheduled > 0} aria-invalid={invalid('duration')} />
                  <span className="suffix">min · {hoursText(draft.durationMinutes)}</span>
                </div>
                {scheduled > 0 && <p className="field-hint">Tiene {scheduled} funciones programadas: retíralas para cambiar la duración.</p>}
                <p className="field-error">{show('duration')}</p>
              </div>

              <div className="field">
                <label htmlFor={`${id}-category`}>Categoría</label>
                <select id={`${id}-category`} value={draft.category} onChange={e => update({ category: e.target.value })} className="select">
                  {store.reference?.movieCategories.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}
                </select>
              </div>
              <label className={`toggle-card${draft.isSpecialEvent ? ' on' : ''}`}>
                <input type="checkbox" checked={draft.isSpecialEvent} onChange={e => update({ isSpecialEvent: e.target.checked })} />
                <span className="switch" aria-hidden="true" />
                <span className="toggle-text">
                  <strong><Sparkles size={14} /> Evento especial</strong>
                  <small>Concierto, ópera, deporte o anime.</small>
                </span>
              </label>

              <div className="field full">
                <div className="label-row">
                  <label htmlFor={`${id}-synopsis`}>Sinopsis *</label>
                  <span className={`counter${draft.synopsis.length > SYNOPSIS_MAX * 0.9 ? ' near' : ''}`}>{draft.synopsis.length} / {SYNOPSIS_MAX}</span>
                </div>
                <textarea id={`${id}-synopsis`} value={draft.synopsis} onChange={e => update({ synopsis: e.target.value })} className="textarea" rows={5}
                  maxLength={SYNOPSIS_MAX} placeholder="De qué trata la película, en dos o tres frases." aria-invalid={invalid('synopsis')} />
                <p className="field-error">{show('synopsis')}</p>
              </div>
            </div>
          </Section>

          {/* Fechas */}
          <Section name="dates" icon={<CalendarDays size={18} />} title="Fechas de cartelera" text="Con ellas se calcula si la película está en Próximamente, Preventa, Estreno o En cartelera.">
            <div className="date-row">
              <div className="field">
                <label htmlFor={`${id}-presale`}>Inicio de preventa</label>
                <input id={`${id}-presale`} value={draft.presaleFrom ?? ''} onChange={e => update({ presaleFrom: e.target.value })} className="input" type="date" />
                <p className="field-hint">Opcional</p>
              </div>
              <div className="field">
                <label htmlFor={`${id}-release`}>Estreno</label>
                <input id={`${id}-release`} value={draft.releaseDate ?? ''} onChange={e => update({ releaseDate: e.target.value })} className="input" type="date" aria-invalid={invalid('dates')} />
              </div>
              <div className="field">
                <label htmlFor={`${id}-last`}>Último día</label>
                <input id={`${id}-last`} value={draft.lastDay ?? ''} onChange={e => update({ lastDay: e.target.value })} className="input" type="date" />
                <p className="field-hint">Opcional</p>
              </div>
            </div>
            <p className="field-error">{show('dates')}</p>
            {!errors.dates && draft.releaseDate && (
              <p className="timeline">
                {draft.presaleFrom && <>Preventa desde el <strong>{formatDate(draft.presaleFrom, 'short')}</strong> · </>}
                Estreno el <strong>{formatDate(draft.releaseDate, 'short')}</strong>
                {draft.lastDay ? <> · En cartelera hasta el <strong>{formatDate(draft.lastDay, 'short')}</strong></> : ' · Sin fecha de salida'}
              </p>
            )}
            <p className="notice small">Estas fechas todavía no tienen columnas en la tabla <code>pelicula</code>; se guardan aparte en el servidor.</p>
          </Section>

          {/* Reparto */}
          <Section name="cast" icon={<Users size={18} />} title="Reparto" text="Dirección y actores principales. Aparecen en la ficha de la película.">
            <div className="add-person">
              <input value={person.name} onChange={e => setPerson({ ...person, name: e.target.value })} className="input" placeholder="Nombre completo" aria-label="Nombre de la persona"
                maxLength={150} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addPerson() } }} />
              <div className="segmented small" role="radiogroup" aria-label="Rol">
                <button type="button" role="radio" aria-checked={person.role === 'actor'} className={person.role === 'actor' ? 'on' : ''} onClick={() => setPerson({ ...person, role: 'actor' })}>Actuación</button>
                <button type="button" role="radio" aria-checked={person.role === 'director'} className={person.role === 'director' ? 'on' : ''} onClick={() => setPerson({ ...person, role: 'director' })}>Dirección</button>
              </div>
              <button type="button" className="btn btn-secondary" onClick={addPerson} disabled={!person.name.trim()}><Plus size={16} /> Agregar</button>
            </div>
            {draft.cast.length === 0
              ? <p className="empty-cast">Todavía no hay personas. Escribe un nombre y presiona Enter.</p>
              : (
                <div className="cast-groups">
                  <CastGroup title="Dirección" people={directors} onRemove={removePerson} />
                  <CastGroup title="Actuación" people={actors} onRemove={removePerson} />
                </div>
              )}
          </Section>

          {/* Medios */}
          <Section name="media" icon={<ImageIcon size={18} />} title="Medios e integración" text="Imágenes y tráiler para el sitio web, y el enlace con Vista.">
            <div className="media-grid">
              <div className="media-thumb poster-thumb">
                {draft.posterUrl && isUrl(draft.posterUrl) ? <PosterImage url={draft.posterUrl.trim()} blur={6} lazy={false} /> : <span><ImageIcon size={20} />Póster 2:3</span>}
              </div>
              <div className="field">
                <label htmlFor={`${id}-poster`}>Póster vertical (2:3)</label>
                <UrlInput id={`${id}-poster`} value={draft.posterUrl} onChange={posterUrl => update({ posterUrl })} invalid={invalid('poster')} />
                <p className="field-error">{show('poster')}</p>
              </div>
              <div className="media-thumb banner-thumb">
                {draft.bannerUrl && isUrl(draft.bannerUrl) ? <PosterImage url={draft.bannerUrl.trim()} ratio={16 / 9} blur={6} lazy={false} /> : <span><ImageIcon size={20} />16:9</span>}
              </div>
              <div className="field">
                <label htmlFor={`${id}-banner`}>Imagen horizontal</label>
                <UrlInput id={`${id}-banner`} value={draft.bannerUrl} onChange={bannerUrl => update({ bannerUrl })} invalid={invalid('banner')} />
                <p className="field-error">{show('banner')}</p>
              </div>
            </div>
            <div className="form-grid">
              <div className="field">
                <label htmlFor={`${id}-trailer`}>Tráiler</label>
                <UrlInput id={`${id}-trailer`} value={draft.trailerUrl} onChange={trailerUrl => update({ trailerUrl })} invalid={invalid('trailer')} placeholder="https://youtube.com/…" />
                <p className="field-error">{show('trailer')}</p>
              </div>
              <div className="field">
                <label htmlFor={`${id}-vista`}>ID en Vista</label>
                <input id={`${id}-vista`} value={draft.vistaId ?? ''} onChange={e => update({ vistaId: e.target.value })} className="input mono" maxLength={50} placeholder="Ej. HO00001234" />
                <p className="field-hint">Opcional. Lo llena la integración con Vista.</p>
              </div>
            </div>
          </Section>
        </form>
      </div>
    </BaseDialog>
  )
}

function Section({ name, icon, title, text, children }: { name: SectionKey; icon: ReactNode; title: string; text: string; children: ReactNode }) {
  return (
    <section className="form-card" data-section={name} aria-labelledby={`sec-${name}`}>
      <header className="form-card-head">
        <span className="form-card-icon" aria-hidden="true">{icon}</span>
        <div>
          <h3 id={`sec-${name}`}>{title}</h3>
          <p>{text}</p>
        </div>
      </header>
      <div className="form-card-body">{children}</div>
    </section>
  )
}

function CastGroup({ title, people, onRemove }: { title: string; people: (CastMember & { i: number })[]; onRemove: (index: number) => void }) {
  if (!people.length) return null
  return (
    <div className="cast-group">
      <span className="cast-title">{title} <span className="count">{people.length}</span></span>
      <ul className="cast-list" role="list">
        {people.map(p => (
          <li key={`${p.name}-${p.i}`} className="person">
            <span className="avatar" style={{ '--hue': hashHue(p.name) } as CSSProperties} aria-hidden="true">{initials(p.name)}</span>
            <span className="person-name">{p.name}</span>
            <button type="button" aria-label={`Quitar a ${p.name}`} onClick={() => onRemove(p.i)}><X size={14} /></button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function UrlInput({ id, value, onChange, invalid, placeholder = 'https://…' }: {
  id: string; value: string | null; onChange: (value: string) => void; invalid?: 'true'; placeholder?: string
}) {
  const url = value?.trim() ?? ''
  return (
    <div className="affix">
      <span className="prefix icon"><Link2 size={15} /></span>
      <input id={id} value={value ?? ''} onChange={e => onChange(e.target.value)} className="input" type="url" maxLength={500} placeholder={placeholder} aria-invalid={invalid} />
      {url && isUrl(url) && (
        <a className="suffix link" href={url} target="_blank" rel="noreferrer noopener" title="Abrir en otra pestaña" aria-label="Abrir en otra pestaña"><ExternalLink size={15} /></a>
      )}
    </div>
  )
}
