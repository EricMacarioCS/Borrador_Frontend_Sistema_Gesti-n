import { useEffect, useState } from 'react'

const WINK_MS = 900

/** Carita feliz que guiña al hacer click. Solo animación: no abre ningún menú. */
export default function WinkAvatar({ name }: { name: string }) {
  const [winking, setWinking] = useState(false)

  useEffect(() => {
    if (!winking) return
    const timer = setTimeout(() => setWinking(false), WINK_MS)
    return () => clearTimeout(timer)
  }, [winking])

  return (
    <button type="button" className={`wink-avatar${winking ? ' winking' : ''}`} aria-label={`Usuario: ${name}`} onClick={() => setWinking(true)}>
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <circle cx="8.5" cy="10" r="1.1" fill="currentColor" stroke="none" />
        {winking
          ? <path d="M14.2 10.4c.9-.8 1.9-.8 2.6 0" />
          : <circle cx="15.5" cy="10" r="1.1" fill="currentColor" stroke="none" />}
        <path d="M8 14.5c1 1.8 2.6 2.6 4 2.6s3-.8 4-2.6" />
      </svg>
    </button>
  )
}
