import '@fontsource-variable/inter'
import '@fontsource-variable/montserrat'
import '@fontsource/barlow-condensed/800.css'
import './styles/tokens.css'
import './styles/base.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import BootError from './app/BootError'
import BootLoading from './app/BootLoading'
import { applyTheme } from './app/theme/theme'
import { loadConfig } from './app/config'
import { setEnabledModules } from './app/navigation'
import { createAppRouter } from './app/router'
import { ConfigContext, createServices, ServicesContext } from './app/services'
import { useSessionStore } from './app/stores/session'
import { ApiError } from './shared/lib/errors'

applyTheme()
const root = createRoot(document.getElementById('root')!)
// Mientras se cargan la configuración, la sesión y los catálogos se ve la animación de carga, no una página en blanco.
root.render(<BootLoading />)

async function start() {
  const config = await loadConfig()
  const store = useSessionStore.getState()

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: true,
        // Los errores 4xx no se reintentan; los temporales ya los reintenta el cliente HTTP.
        retry: (count, error) => count < 1 && !(error instanceof ApiError && error.status >= 400 && error.status < 500)
      },
      mutations: { retry: false }
    }
  })

  setEnabledModules(config.modules)
  const router = createAppRouter()

  // Si el servidor da la sesión por terminada, se limpia todo y se pide acceso de nuevo.
  const services = await createServices(config, () => {
    useSessionStore.getState().expire()
    queryClient.clear()
    if (router.state.location.pathname !== '/acceso') void router.navigate('/acceso')
  })

  store.init(services, await services.auth.getSession())
  if (useSessionStore.getState().session.user) await store.loadReference()

  root.render(
    <StrictMode>
      <ConfigContext value={config}>
        <ServicesContext value={services}>
          <QueryClientProvider client={queryClient}>
            <RouterProvider router={router} />
          </QueryClientProvider>
        </ServicesContext>
      </ConfigContext>
    </StrictMode>
  )
  sessionStorage.removeItem('cp-admin-reloaded')
}

start().catch((error: unknown) => {
  console.error('No se pudo iniciar la aplicación', error)
  root.render(<BootError error={error} />)
})
