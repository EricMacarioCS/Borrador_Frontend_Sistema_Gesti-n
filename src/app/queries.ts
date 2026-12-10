/**
 * Lecturas al servidor con caché (TanStack Query). Las vistas usan estos hooks y nunca leen
 * de los puertos directamente; las escrituras invalidan las claves de aquí.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { ScreeningQuery, StatsQuery } from '@/domain/ports'
import type { FolioQuery } from '@/domain/models'
import { useServices } from './services'

export const keys = {
  movies: () => ['movies'] as const,
  screenings: (query: ScreeningQuery) => ['screenings', query] as const,
  allScreenings: () => ['screenings'] as const,
  rooms: (complexId: string) => ['rooms', complexId] as const,
  allRooms: () => ['rooms'] as const,
  seatTemplate: (roomId: string) => ['seat-template', roomId] as const,
  ticketTypes: () => ['ticket-types'] as const,
  priceSheet: (complexId: string) => ['price-sheet', complexId] as const,
  ticketPriceHistory: (complexId: string) => ['ticket-price-history', complexId] as const,
  categories: () => ['product-categories'] as const,
  products: () => ['products'] as const,
  catalog: (complexId: string) => ['catalog', complexId] as const,
  priceHistory: (complexId: string) => ['price-history', complexId] as const,
  promotions: () => ['promotions'] as const,
  clubLevels: () => ['club-levels'] as const,
  promotionKinds: () => ['promotion-kinds'] as const,
  folios: (query?: FolioQuery) => (query ? ['folios', query] as const : ['folios'] as const),
  banners: () => ['content', 'banners'] as const,
  employees: () => ['employees'] as const,
  roles: () => ['roles'] as const,
  activity: () => ['activity'] as const,
  stats: (query: StatsQuery) => ['stats', query] as const,
  clubStats: (from: string, to: string) => ['club-stats', from, to] as const
}

export function useMovies(enabled = true) {
  const { movies } = useServices()
  return useQuery({ queryKey: keys.movies(), queryFn: ({ signal }) => movies.list(signal), enabled })
}

export function useScreenings(query: ScreeningQuery) {
  const { screenings } = useServices()
  return useQuery({
    queryKey: keys.screenings(query),
    queryFn: ({ signal }) => screenings.list(query, signal),
    placeholderData: keepPreviousData
  })
}

export function useRooms(complexId: string | null) {
  const { complexes } = useServices()
  return useQuery({
    queryKey: keys.rooms(complexId ?? ''),
    queryFn: ({ signal }) => complexes.listRooms(complexId!, signal),
    enabled: Boolean(complexId),
    staleTime: 5 * 60_000
  })
}

export function useSeatTemplate(roomId: string | null) {
  const { complexes } = useServices()
  return useQuery({
    queryKey: keys.seatTemplate(roomId ?? ''),
    queryFn: ({ signal }) => complexes.getSeatTemplate(roomId!, signal),
    enabled: Boolean(roomId),
    staleTime: 0
  })
}

export function useTicketTypes() {
  const { prices } = useServices()
  return useQuery({ queryKey: keys.ticketTypes(), queryFn: ({ signal }) => prices.listTicketTypes(signal), staleTime: 5 * 60_000 })
}

export function usePriceSheet(complexId: string | null) {
  const { prices } = useServices()
  return useQuery({
    queryKey: keys.priceSheet(complexId ?? ''),
    queryFn: ({ signal }) => prices.getSheet(complexId!, signal),
    enabled: Boolean(complexId),
    staleTime: 0,
    // Con cambios sin guardar no conviene reemplazar lo que se edita al volver a la pestaña.
    refetchOnWindowFocus: false
  })
}

export function useTicketPriceHistory(complexId: string | null, enabled: boolean) {
  const { prices } = useServices()
  return useQuery({
    queryKey: keys.ticketPriceHistory(complexId ?? ''),
    queryFn: ({ signal }) => prices.history(complexId!, signal),
    enabled: Boolean(complexId) && enabled
  })
}

export function useCategories() {
  const { products } = useServices()
  return useQuery({ queryKey: keys.categories(), queryFn: ({ signal }) => products.listCategories(signal), staleTime: 5 * 60_000 })
}

/** `enabled: false` evita pedir la lista (es pesada) hasta que de verdad se necesita. */
export function useProducts(enabled = true) {
  const { products } = useServices()
  return useQuery({ queryKey: keys.products(), queryFn: ({ signal }) => products.list(signal), enabled })
}

export function useCatalog(complexId: string | null) {
  const { products } = useServices()
  return useQuery({
    queryKey: keys.catalog(complexId ?? ''),
    queryFn: ({ signal }) => products.catalog(complexId!, signal),
    enabled: Boolean(complexId),
    placeholderData: keepPreviousData
  })
}

export function usePriceHistory(complexId: string | null, enabled: boolean) {
  const { products } = useServices()
  return useQuery({
    queryKey: keys.priceHistory(complexId ?? ''),
    queryFn: ({ signal }) => products.priceHistory(complexId!, signal),
    enabled: Boolean(complexId) && enabled
  })
}

export function usePromotions() {
  const { promotions } = useServices()
  return useQuery({ queryKey: keys.promotions(), queryFn: ({ signal }) => promotions.list(signal) })
}

export function useFolios(query: FolioQuery, enabled = true) {
  const { promotions } = useServices()
  return useQuery({ queryKey: keys.folios(query), queryFn: ({ signal }) => promotions.listFolios(query, signal), enabled, placeholderData: previous => previous })
}

/** Los tipos casi no cambian: se piden una vez por sesión. */
export function usePromotionKinds() {
  const { promotions } = useServices()
  return useQuery({ queryKey: keys.promotionKinds(), queryFn: ({ signal }) => promotions.listKinds(signal), staleTime: 30 * 60_000 })
}

export function useClubLevels() {
  const { promotions } = useServices()
  return useQuery({ queryKey: keys.clubLevels(), queryFn: ({ signal }) => promotions.listClubLevels(signal) })
}

export function useBanners() {
  const { content } = useServices()
  return useQuery({ queryKey: keys.banners(), queryFn: ({ signal }) => content.listBanners(signal) })
}
export function useEmployees() {
  const { employees } = useServices()
  return useQuery({ queryKey: keys.employees(), queryFn: ({ signal }) => employees.list(signal) })
}
export function useRoles() {
  const { employees } = useServices()
  return useQuery({ queryKey: keys.roles(), queryFn: ({ signal }) => employees.listRoles(signal), staleTime: 5 * 60_000 })
}

/** Bitácora. Cualquier guardado invalida `keys.activity()`, así que se refresca sola. */
export function useActivity(limit = 8, area = '') {
  const { activity } = useServices()
  return useQuery({ queryKey: [...keys.activity(), limit, area], queryFn: ({ signal }) => activity.list(limit, signal, area || undefined), staleTime: 0 })
}

/** Estadísticas del Club del rango. */
export function useClubStats(from: string, to: string, enabled = true) {
  const { stats } = useServices()
  return useQuery({
    queryKey: keys.clubStats(from, to),
    queryFn: ({ signal }) => stats.club({ from, to }, signal),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    enabled
  })
}

/** Estadísticas del rango. Se conserva la respuesta anterior mientras llega la nueva para que las gráficas no parpadeen. */
export function useStats(query: StatsQuery) {
  const { stats } = useServices()
  return useQuery({
    queryKey: keys.stats(query),
    queryFn: ({ signal }) => stats.get(query, signal),
    placeholderData: keepPreviousData,
    staleTime: 60_000
  })
}
