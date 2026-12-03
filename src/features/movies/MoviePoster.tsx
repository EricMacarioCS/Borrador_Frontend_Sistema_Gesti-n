import { useState, type CSSProperties } from 'react'
import { Clapperboard, Drama, Ghost, Heart, Laugh, Mic2, Music, Mountain, Rocket, Search, Sparkles, Star, Swords, WandSparkles, type LucideIcon } from 'lucide-react'
import type { Movie } from '@/domain/models'
import { hashHue, normalizeText } from '@/shared/lib/text'

/** Dibujo y colores del cartel según el primer género, para las películas sin imagen. */
const GENRE_ART: Record<string, { Icon: LucideIcon; from: number; to: number }> = {
  'ciencia ficcion': { Icon: Rocket, from: 250, to: 195 },
  aventura: { Icon: Mountain, from: 28, to: 350 },
  accion: { Icon: Swords, from: 8, to: 320 },
  suspenso: { Icon: Search, from: 215, to: 265 },
  drama: { Icon: Drama, from: 330, to: 275 },
  terror: { Icon: Ghost, from: 280, to: 350 },
  comedia: { Icon: Laugh, from: 42, to: 12 },
  animacion: { Icon: WandSparkles, from: 175, to: 225 },
  musica: { Icon: Music, from: 300, to: 230 },
  opera: { Icon: Mic2, from: 345, to: 30 },
  romance: { Icon: Heart, from: 345, to: 300 }
}

export default function MoviePoster({ movie, wide = false }: { movie: Movie; wide?: boolean }) {
  const [failed, setFailed] = useState('')
  const url = wide ? movie.bannerUrl : movie.posterUrl
  if (url && failed !== url) {
    return <img className="poster-art" src={url} alt="" loading="lazy" onError={() => setFailed(url)} />
  }
  const hue = hashHue(movie.title)
  const art = GENRE_ART[normalizeText(movie.genres[0] ?? '')] ?? { Icon: Clapperboard, from: hue, to: (hue + 60) % 360 }
  return (
    <div className="poster-art drawn" style={{ '--from': art.from, '--to': art.to } as CSSProperties} aria-hidden="true">
      <span className="orb one" />
      <span className="orb two" />
      <Sparkles className="deco d1" />
      <Star className="deco d2" fill="currentColor" />
      <Star className="deco d3" fill="currentColor" />
      <art.Icon className="hero-icon" strokeWidth={1.25} />
      {!wide && <span className="poster-title">{movie.title}</span>}
    </div>
  )
}
