/** Anillo de avance (0 a 100 %) con la cifra al centro. */
import './ProgressRing.css'

interface Props {
  /** Valor y total; sin total, el anillo queda vacío y muestra «—». */
  value: number
  total: number
  label: string
  /** Detalle bajo la etiqueta, por ejemplo «12 de 40». */
  detail?: string
  tone?: 'blue' | 'peach' | 'lilac' | 'mint' | 'butter'
  /** Cifra del centro, si el porcentaje redondeado no basta (por ejemplo, «0.4 %»). */
  text?: string
}

const R = 30
const C = 2 * Math.PI * R

export default function ProgressRing({ value, total, label, detail, tone = 'blue', text }: Props) {
  const exact = total > 0 ? Math.min(value, total) / total * 100 : null
  const percent = exact === null ? null : Math.round(exact)
  const shown = text ?? (percent === null ? '—' : `${percent}%`)
  return (
    <figure className={`ring ring-${tone}`}>
      <svg viewBox="0 0 76 76" role="img" aria-label={`${label}: ${percent === null ? 'sin datos' : text ?? `${percent} %`}`}>
        <circle className="ring-track" cx="38" cy="38" r={R} />
        <circle className="ring-bar" cx="38" cy="38" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - (exact ?? 0) / 100)} />
        <text x="38" y="43" textAnchor="middle">{shown}</text>
      </svg>
      <figcaption>
        <strong>{label}</strong>
        {detail && <span>{detail}</span>}
      </figcaption>
    </figure>
  )
}
