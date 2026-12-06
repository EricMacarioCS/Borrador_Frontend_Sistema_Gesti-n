/**
 * Tema claro u oscuro. Se guarda en el navegador (solo la preferencia, nada sensible)
 * y se aplica como html[data-theme], que cambia las variables de tokens.css.
 */
import { useSyncExternalStore } from 'react'
import { local } from '@/shared/lib/storage'

export type Theme = 'light' | 'dark'

const KEY = 'cp-theme'
const listeners = new Set<() => void>()
let current: Theme = local.get<Theme | null>(KEY, null) === 'dark' ? 'dark' : 'light'

/** Pone el tema en <html>. Se llama al arrancar, antes de pintar, para que no parpadee. */
export function applyTheme() {
  document.documentElement.dataset.theme = current
}

export function setTheme(theme: Theme) {
  current = theme
  local.set(KEY, theme)
  applyTheme()
  listeners.forEach(listener => listener())
}

export function useTheme(): Theme {
  return useSyncExternalStore(listener => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }, () => current)
}
