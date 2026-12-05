/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "mock" usa el backend simulado del navegador; "http" usa la API real. */
  readonly VITE_API_MODE?: 'mock' | 'http'
  readonly VITE_API_BASE_URL?: string
  /** Módulos visibles separados por comas, o "all". Por omisión: dashboard,movies,screenings. */
  readonly VITE_MODULES?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

/** Versión de la compilación, inyectada por Vite. */
declare const __APP_VERSION__: string
